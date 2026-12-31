/**
 * Smart search for the Job Radar job list (the "Search" box above the jobs).
 *
 * Plain JavaScript with no build step: index.html loads it as a classic script
 * (window.SmartFilter) and the bun tests require() it.
 *
 * Accent- and case-insensitive throughout. A query like
 *
 *     sr network eng wroclaw -security
 *
 * means: a job whose title has "senior"/"sr", "network" and "engineer"/"eng" in
 * any order, located in Wrocław, with no "security" in title/company/location.
 *
 *   network engineer        a recognised job title is matched in the job TITLE,
 *                           its words in any order
 *   network / senior        other job-title words: title or company name
 *   kubernetes / wroclaw    any other word - technology, city, company - in
 *                           title, company, location, technologies or skills
 *   sr / dc / k8s / eng     abbreviations from keyword-map.json, both directions
 *   netwrok                 typos, fixed against the words present in the list
 *   network administrator   a known job title also matches the other titles of
 *                           its role family (network engineer, ...) in the
 *                           job title, including PL/DE/NL ones
 *   "network engineer"      quotes: exact phrase in title/company/location -
 *                           no synonyms, no typo fixes
 *   -security               minus: exclude jobs whose title, company or
 *                           location contains the word or "phrase"
 *
 * Words match from their start, and inside longer words for 4+ letters, so
 * "administrator" still finds "Netzwerkadministrator" as the old box did.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SmartFilter = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // Same folding as foldDiacritics() in keyword-expand.ts, so the job list and
  // Smart Search agree on what "wroclaw" or "inzynier" means.
  const SPECIAL = {
    'ł': 'l', 'Ł': 'L', 'ß': 'ss', 'æ': 'ae', 'Æ': 'AE', 'ø': 'o', 'Ø': 'O',
    'đ': 'd', 'Đ': 'D', 'œ': 'oe', 'Œ': 'OE', 'ı': 'i', 'þ': 'th', 'Þ': 'TH',
  };
  const fold = (s) => String(s == null ? '' : s)
    .replace(/[łŁßæÆøØđĐœŒıþÞ]/g, (c) => SPECIAL[c] || c)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  /** "Sr. Network Engineer (m/w/d)" -> ["sr", "network", "engineer", "m", "w", "d"] */
  const words = (s) => fold(s).split(/[^a-z0-9+#]+/).filter(Boolean);
  const key = (seq) => seq.join(' ');

  // Common English <-> local city names across the European boards we scrape,
  // so typing "warsaw" also finds "Warszawa" and "munich" finds "München".
  const CITY_GROUPS = [
    ['warsaw', 'warszawa'],
    ['krakow', 'cracow'],
    ['munich', 'munchen', 'muenchen'],
    ['cologne', 'koln', 'koeln'],
    ['nuremberg', 'nurnberg', 'nuernberg'],
    ['vienna', 'wien'],
    ['prague', 'praha'],
    ['brussels', 'brussel', 'bruxelles'],
    ['hague', 'haag'],
    ['hanover', 'hannover'],
    ['florence', 'firenze'],
    ['milan', 'milano'],
    ['rome', 'roma'],
  ];
  const cityAliases = new Map();
  for (const grp of CITY_GROUPS) {
    for (const c of grp) cityAliases.set(c, grp.filter((x) => x !== c));
  }

  let vocab = null;

  /** Load keyword-map.json. Without it the box still does accents, word order,
   *  prefixes, typos, quotes and exclusions; it just knows no abbreviations or
   *  role families. */
  function setVocabulary(map) {
    if (!map || typeof map !== 'object') { vocab = null; return; }

    // word -> phrases it can stand for, both directions for one-word pairs
    // (sr <-> senior, admin <-> administrator, k8s <-> kubernetes). `long` is the
    // one-way short -> long subset, used to recognise titles and to explain.
    // `phraseExpand` holds multi-word abbreviation keys like "sd-wan" -> ["sd", "wan"].
    const expand = new Map();
    const long = new Map();
    const phraseExpand = new Map();
    const add = (word, seq) => {
      if (!word || !seq.length || key([word]) === key(seq)) return;
      const list = expand.get(word) || [];
      if (!list.some((p) => key(p) === key(seq))) list.push(seq);
      expand.set(word, list);
    };
    const addPhrase = (fromSeq, toSeq) => {
      const k = key(fromSeq);
      if (!k || !toSeq.length || k === key(toSeq)) return;
      const list = phraseExpand.get(k) || [];
      if (!list.some((p) => key(p) === key(toSeq))) list.push(toSeq);
      phraseExpand.set(k, list);
    };
    for (const [abbr, full] of Object.entries(map.abbreviations || {})) {
      const a = words(abbr);
      const f = words(full);
      if (!a.length || !f.length) continue;
      if (a.length === 1) {
        add(a[0], f);
        if (!long.has(a[0])) long.set(a[0], f);
        if (f.length === 1) add(f[0], a);
      } else {
        addPhrase(a, f);
      }
    }
    for (const [full, abbr] of Object.entries(map.contractions || {})) {
      const a = words(abbr);
      const f = words(full);
      if (a.length === 1 && f.length) add(a[0], f);
      if (f.length === 1 && a.length) add(f[0], a);
      if (a.length > 1 && f.length) addPhrase(a, f);
      if (f.length > 1 && a.length) addPhrase(f, a);
    }

    // Spelling classes ("data center", "data centre", "datacenter", ...), plus
    // an O(1) lookup map and the single-word swaps they imply (center <-> centre).
    const spellings = Object.entries(map.spellings || {})
      .map(([canonical, variants]) => [canonical, ...variants].map(words).filter((p) => p.length));
    const spellingIndex = new Map();
    const swaps = new Map();
    for (const cls of spellings) {
      for (const a of cls) {
        const ak = key(a);
        const others = cls.filter((m) => key(m) !== ak);
        if (others.length) {
          const prev = spellingIndex.get(ak) || [];
          for (const o of others) {
            if (!prev.some((x) => key(x) === key(o))) prev.push(o);
          }
          spellingIndex.set(ak, prev);
        }
        for (const b of cls) {
          if (a.length !== b.length || ak === key(b)) continue;
          const diff = a.map((w, i) => (w === b[i] ? -1 : i)).filter((i) => i >= 0);
          if (diff.length !== 1) continue;
          const list = swaps.get(a[diff[0]]) || [];
          if (!list.includes(b[diff[0]])) list.push(b[diff[0]]);
          swaps.set(a[diff[0]], list);
        }
      }
    }

    const families = (map.synonyms || []).map((g) => ({
      name: g._group,
      members: [...(g.terms || []), ...(g.pl || []), ...(g.de || []), ...(g.nl || [])]
        .map(words)
        .filter((p) => p.length),
    }));

    // Words that describe a job title role/seniority (engineer, architect,
    // senior, ...) plus broad domain words ("network", "networking") that appear
    // in matched-skill lists on almost every job. Specific skill/topic words
    // ("firewall", "routing", "cloud", "security", "sd-wan", ...) are NOT put
    // here so searching for them finds jobs that list them in technologies or
    // matched skills, not only in the title.
    const roleWords = new Set();
    for (const s of map.roleNouns || []) words(s).forEach((w) => roleWords.add(w));
    const longRoleWords = [...roleWords].filter((w) => w.length >= 6);
    const titleWords = new Set(['network', 'networking']);
    for (const w of roleWords) titleWords.add(w);
    for (const s of map.modifiers || []) words(s).forEach((w) => titleWords.add(w));
    const familyWords = new Set();
    for (const fam of families) {
      for (const m of fam.members) {
        for (const w of m) {
          familyWords.add(w);
          if (longRoleWords.some((r) => w.endsWith(r))) titleWords.add(w);
        }
      }
    }

    vocab = { expand, long, phraseExpand, spellings, spellingIndex, swaps, families, familyWords, titleWords, titleList: [...titleWords] };
  }

  function spellingVariants(seq) {
    if (!vocab) return [];
    return vocab.spellingIndex.get(key(seq)) || [];
  }

  // ---- job index -----------------------------------------------------------

  const indexCache = new WeakMap();

  function indexJob(job) {
    let ix = indexCache.get(job);
    if (!ix) {
      const title = words(job.title);
      const company = words(job.company);
      const location = words(job.location);
      const named = title.concat(company);
      const basic = named.concat(location);
      const all = basic.concat(
        words((job.technologies || []).join(' ')),
        words((job.matched || []).join(' ')),
        words((job.workModes || []).join(' ')),
        words((job.contractTypes || []).join(' ')),
        words(job.portal || ''),
        words((job.sources || []).map((s) => (typeof s === 'string' ? s : s && s.portal) || '').join(' ')),
        words(job.country || ''),
        job.remote ? ['remote'] : [],
      );
      // Precompute Sets for O(1) exact lookups and padded strings for fast native C++ indexOf pre-checks.
      ix = {
        title,
        company,
        location,
        named,
        basic,
        all,
        sets: {
          title: new Set(title),
          company: new Set(company),
          location: new Set(location),
          named: new Set(named),
          basic: new Set(basic),
          all: new Set(all),
        },
        strs: {
          title: title.length ? ' ' + title.join(' ') + ' ' : '',
          company: company.length ? ' ' + company.join(' ') + ' ' : '',
          location: location.length ? ' ' + location.join(' ') + ' ' : '',
          named: named.length ? ' ' + named.join(' ') + ' ' : '',
          basic: basic.length ? ' ' + basic.join(' ') + ' ' : '',
          all: all.length ? ' ' + all.join(' ') + ' ' : '',
        },
      };
      indexCache.set(job, ix);
    }
    return ix;
  }

  const corpusCache = new WeakMap();
  const bucketCache = new WeakMap();
  const typoCache = new WeakMap();

  /** Every word present in a list of jobs - the dictionary for typo fixes. */
  function corpus(jobs) {
    let set = corpusCache.get(jobs);
    if (!set) {
      set = new Set();
      for (const job of jobs || []) for (const w of indexJob(job).all) set.add(w);
      corpusCache.set(jobs, set);
    }
    return set;
  }

  /** Words of `dict` grouped by first letter, so typo lookup scans ~1/20th of the corpus. */
  function bucketsFor(dict) {
    let byFirst = bucketCache.get(dict);
    if (!byFirst) {
      byFirst = new Map();
      for (const w of dict) {
        if (!/^[a-z]+$/.test(w)) continue;
        const c = w[0];
        let arr = byFirst.get(c);
        if (!arr) { arr = []; byFirst.set(c, arr); }
        arr.push(w);
      }
      bucketCache.set(dict, byFirst);
    }
    return byFirst;
  }

  // ---- matching ------------------------------------------------------------

  /** `loose`: what the user typed - matches a word's start, or its inside for
   *  4+ letters. Derived alternatives (abbreviations, typo fixes) match whole words. */
  const wordHit = (w, t, loose) => (loose ? w.startsWith(t) || (t.length >= 4 && w.includes(t)) : w === t);

  /** Fast sequence check using precomputed Sets & padded strings before array scan. */
  function seqInField(ix, field, seq, loose) {
    const len = seq.length;
    if (!len) return false;
    const str = ix.strs[field];
    if (!str) return false;

    if (len === 1) {
      const t = seq[0];
      if (!loose) return ix.sets[field].has(t);
      if (ix.sets[field].has(t)) return true;
      // Fast native C++ substring reject: if `t` isn't anywhere in the joined string,
      // neither startsWith nor includes can ever match!
      if (t.length >= 4) return str.includes(t);
      return str.includes(' ' + t);
    }

    if (!loose) {
      return str.includes(' ' + seq.join(' ') + ' ');
    }

    // Multi-word loose: all words except last are exact, last is loose
    if (!str.includes(' ' + seq[0] + ' ')) return false;
    const hay = ix[field];
    outer: for (let i = 0; i + len <= hay.length; i++) {
      for (let j = 0; j < len; j++) {
        if (!wordHit(hay[i + j], seq[j], j === len - 1)) continue outer;
      }
      return true;
    }
    return false;
  }

  /** Reusable typed-array buffers for zero-GC editDistance. */
  let _edPrev2 = new Int32Array(64);
  let _edPrev = new Int32Array(64);
  let _edCur = new Int32Array(64);

  /** Optimal-string-alignment distance with early exit (zero per-row allocations). */
  function editDistance(a, b, max) {
    const alen = a.length;
    const blen = b.length;
    if (Math.abs(alen - blen) > max) return max + 1;
    if (blen + 1 > _edPrev.length) {
      const sz = Math.max(blen + 1, _edPrev.length * 2);
      _edPrev2 = new Int32Array(sz);
      _edPrev = new Int32Array(sz);
      _edCur = new Int32Array(sz);
    }
    let prev2 = _edPrev2;
    let prev = _edPrev;
    let cur = _edCur;
    for (let j = 0; j <= blen; j++) prev[j] = j;
    for (let i = 1; i <= alen; i++) {
      cur[0] = i;
      let rowMin = i;
      const ca = a.charCodeAt(i - 1);
      for (let j = 1; j <= blen; j++) {
        const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
        let v = prev[j] + 1;
        const ins = cur[j - 1] + 1;
        const sub = prev[j - 1] + cost;
        if (ins < v) v = ins;
        if (sub < v) v = sub;
        if (i > 1 && j > 1 && ca === b.charCodeAt(j - 2) && a.charCodeAt(i - 2) === b.charCodeAt(j - 1)) {
          const tr = prev2[j - 2] + 1;
          if (tr < v) v = tr;
        }
        cur[j] = v;
        if (v < rowMin) rowMin = v;
      }
      if (rowMin > max) return max + 1;
      const tmp = prev2;
      prev2 = prev;
      prev = cur;
      cur = tmp;
    }
    return prev[blen];
  }

  /** Closest words in the list for a word that matches nothing (max 3), memoized per dict. */
  function typoFixes(word, dict) {
    if (word.length < 5 || !/^[a-z]+$/.test(word) || !dict) return [];
    if (dict.has(word)) return [];
    let cache = typoCache.get(dict);
    if (!cache) { cache = new Map(); typoCache.set(dict, cache); }
    const hit = cache.get(word);
    if (hit !== undefined) return hit;

    for (const w of dict) {
      if (wordHit(w, word, true)) {
        cache.set(word, []);
        return [];
      }
    }
    const max = word.length >= 9 ? 2 : 1;
    const found = [];
    const candidates = bucketsFor(dict).get(word[0]) || [];
    for (const w of candidates) {
      const d = editDistance(word, w, max);
      if (d <= max) found.push([d, w]);
    }
    const titled = found.filter((x) => isTitleWord(x[1]));
    const result = (titled.length ? titled : found)
      .sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1]))
      .slice(0, 3)
      .map((x) => x[1]);
    cache.set(word, result);
    return result;
  }

  const isTitleWord = (w) => !!vocab &&
    (vocab.titleWords.has(w) || (w.length > 4 && w.endsWith('s') && vocab.titleWords.has(w.slice(0, -1))));
  /** A title word, or the start of one while it is being typed ("engin"), so the
   *  result set does not jump when the word is completed. Require 3+ chars so
   *  short acronyms ("it", "ip", "qa", "dc", "ai") stay full-field searches. */
  const isTitleish = (w) => isTitleWord(w) || (w.length >= 3 && !!vocab && vocab.titleList.some((t) => t.startsWith(w)));

  /**
   * One typed word: the word itself plus everything it can stand for. Words of
   * a recognised job title are looked up in the job title; other title words
   * (or abbreviations/typos of one) in title and company, so a company called
   * "Cloud Solutions" is still found; anything else - a technology, a city -
   * in every indexed field.
   */
  function wordClause(word, dict, explain, titleOnly) {
    const alts = [{ seq: [word], loose: true }];
    if (word.length > 4 && word.endsWith('s')) alts.push({ seq: [word.slice(0, -1)], loose: true });
    for (const c of cityAliases.get(word) || []) alts.push({ seq: [c], loose: true });
    const spelled = vocab ? vocab.long.get(word) : null;
    if (vocab) {
      for (const v of spellingVariants([word])) alts.push({ seq: v, loose: false });
      for (const p of vocab.expand.get(word) || []) {
        alts.push({ seq: p, loose: false });
        for (const v of spellingVariants(p)) alts.push({ seq: v, loose: false });
      }
      for (const s of vocab.swaps.get(word) || []) alts.push({ seq: [s], loose: true });
      if (spelled) explain.push(word + ' = ' + key(spelled));
    }
    const fixes = typoFixes(word, dict);
    if (fixes.length) {
      fixes.forEach((f) => alts.push({ seq: [f], loose: false }));
      explain.push(word + ' → ' + fixes.join(' / '));
    }
    const titleish = isTitleish(word) || (spelled && spelled.every(isTitleWord)) || fixes.some(isTitleWord);
    const field = titleOnly ? 'title' : titleish ? 'named' : 'all';
    const fn = (ix) => alts.some((a) => seqInField(ix, field, a.seq, a.loose));
    fn._alts = alts;
    fn._field = field;
    return fn;
  }

  /**
   * Find the longest known job title in the typed words, after spelling out
   * abbreviations, plurals and typos ("sr netwrok eng" -> "network engineer").
   * Returns the typed-word indexes it covers and the families it belongs to.
   */
  function findTitle(typed, dict) {
    if (!vocab) return null;
    const flat = [];
    const origin = [];
    typed.forEach((w, i) => {
      const singular = w.length > 4 && w.endsWith('s') ? w.slice(0, -1) : null;
      const exp = vocab.long.get(w) || (singular && vocab.long.get(singular));
      let seq = exp;
      if (!seq) {
        const known = (x) => vocab.familyWords.has(x);
        if (singular && known(singular)) seq = [singular];
        else if (known(w)) seq = [w];
        else {
          const fix = typoFixes(w, dict).find((f) => known(f));
          seq = [fix || w];
        }
      }
      seq.forEach((x) => { flat.push(x); origin.push(i); });
    });
    let best = null;
    for (const fam of vocab.families) {
      for (const m of fam.members) {
        if (best && m.length < best.member.length) continue;
        for (let i = 0; i + m.length <= flat.length; i++) {
          if (!m.every((w, j) => flat[i + j] === w)) continue;
          if (!best || m.length > best.member.length) best = { member: m, start: i, families: [] };
          if (m.length === best.member.length && key(m) === key(best.member) && !best.families.includes(fam)) best.families.push(fam);
          break;
        }
      }
    }
    if (!best) return null;
    const covered = new Set(origin.slice(best.start, best.start + best.member.length));
    return { member: best.member, families: best.families, covered };
  }

  /**
   * Compile a single AND-branch (no top-level OR). Returns { must, mustNot, explain, scoreClauses }.
   */
  function compileBranch(text, dict) {
    const explain = [];
    const must = [];
    const mustNot = [];
    const typed = [];
    const scoreClauses = [];

    const re = /(-?)"([^"]*)"|(\S+)/g;
    let m;
    while ((m = re.exec(text))) {
      if (m[2] !== undefined) {
        const seq = words(m[2]);
        if (!seq.length) continue;
        if (m[1]) mustNot.push(seq);
        else {
          must.push((ix) => seqInField(ix, 'basic', seq, false));
          scoreClauses.push((ix) => (seqInField(ix, 'title', seq, false) ? 45 : seqInField(ix, 'company', seq, false) ? 25 : 15));
        }
        continue;
      }
      const raw = m[3];
      if (raw.startsWith('-') && raw.length > 1) {
        const seq = words(raw.slice(1));
        if (seq.length) mustNot.push(seq);
        continue;
      }
      typed.push(...words(raw));
    }

    const title = findTitle(typed, dict);
    const covered = new Set(title ? title.covered : []);
    if (title) {
      const spanClauses = [];
      typed.forEach((w, i) => { if (title.covered.has(i)) spanClauses.push(wordClause(w, dict, explain, true)); });
      const phrases = [];
      const seenPhrases = new Set();
      for (const fam of title.families) {
        for (const member of fam.members) {
          for (const p of [member, ...spellingVariants(member)]) {
            const pk = key(p);
            if (!seenPhrases.has(pk)) { seenPhrases.add(pk); phrases.push(p); }
          }
        }
      }
      must.push((ix) => spanClauses.every((c) => c(ix)) || phrases.some((p) => seqInField(ix, 'title', p, false)));
      scoreClauses.push((ix) => (seqInField(ix, 'title', title.member, false) ? 50 : spanClauses.every((c) => c(ix)) ? 35 : 22));
      const others = phrases.filter((p) => key(p) !== key(title.member)).map(key);
      if (others.length) {
        explain.push('"' + key(title.member) + '" also matches ' + others.slice(0, 3).join(', ') +
          (others.length > 3 ? ' +' + (others.length - 3) + ' more' : '') + ' (use quotes for exact)');
      }
    }

    // Recognise multi-word spelling / abbreviation phrases among remaining words
    // ("data center" <-> "datacenter", "pre-sales" <-> "presales", "sd-wan" <-> "sdwan").
    if (vocab) {
      for (let i = 0; i < typed.length; i++) {
        if (covered.has(i)) continue;
        let matchedSpan = null;
        for (let len = Math.min(3, typed.length - i); len >= 2; len--) {
          let free = true;
          for (let j = i; j < i + len; j++) if (covered.has(j)) { free = false; break; }
          if (!free) continue;
          const seq = typed.slice(i, i + len);
          const variants = [
            ...spellingVariants(seq),
            ...(vocab.phraseExpand.get(key(seq)) || []),
          ];
          if (variants.length) {
            matchedSpan = { len, seq, variants };
            break;
          }
        }
        if (matchedSpan) {
          const alts = [{ seq: matchedSpan.seq, loose: true }];
          const seen = new Set([key(matchedSpan.seq)]);
          for (const v of matchedSpan.variants) {
            const vk = key(v);
            if (seen.has(vk)) continue;
            seen.add(vk);
            alts.push({ seq: v, loose: false });
          }
          must.push((ix) => alts.some((a) => seqInField(ix, 'all', a.seq, a.loose)));
          scoreClauses.push((ix) => (alts.some((a) => seqInField(ix, 'title', a.seq, a.loose)) ? 30 : 12));
          for (let j = i; j < i + matchedSpan.len; j++) covered.add(j);
        }
      }
    }

    typed.forEach((w, i) => {
      if (!covered.has(i)) {
        const clause = wordClause(w, dict, explain, false);
        must.push(clause);
        scoreClauses.push((ix) => {
          const alts = clause._alts;
          if (alts.some((a) => seqInField(ix, 'title', a.seq, a.loose))) return 25;
          if (alts.some((a) => seqInField(ix, 'company', a.seq, a.loose))) return 18;
          if (alts.some((a) => seqInField(ix, 'location', a.seq, a.loose))) return 14;
          return 8;
        });
      }
    });

    return { must, mustNot, explain, scoreClauses };
  }

  /** Split top-level OR / | operators outside quotes: `cisco OR arista -junior`. */
  function splitOrBranches(text) {
    const parts = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (ch === '"') { inQuotes = !inQuotes; cur += ch; continue; }
      if (!inQuotes && ch === '|') {
        if (cur.trim()) parts.push(cur.trim());
        cur = '';
        continue;
      }
      if (!inQuotes && text.slice(i, i + 4) === ' OR ') {
        if (cur.trim()) parts.push(cur.trim());
        cur = '';
        i += 3;
        continue;
      }
      cur += ch;
    }
    if (cur.trim()) parts.push(cur.trim());
    return parts.length ? parts : [text];
  }

  /**
   * Compile a query once; test and score it against many jobs.
   * Supports `OR` / `|` union queries, `"exact phrases"`, `-exclusions`,
   * abbreviations, typos, accents, and role families.
   * Returns { active, test(job) -> boolean, score(job) -> number, explain: string[] }.
   */
  function compile(query, jobs) {
    const text = String(query == null ? '' : query).trim();
    if (!text) return { active: false, test: () => true, score: () => 0, explain: [] };

    const dict = jobs ? corpus(jobs) : null;
    const rawBranches = splitOrBranches(text);

    // Extract global trailing exclusions on OR queries (e.g. "cisco OR arista -security")
    // while keeping per-branch exclusions intact.
    const branches = rawBranches.map((b) => compileBranch(b, dict));
    const explain = [];
    const seenExplain = new Set();
    for (const b of branches) {
      for (const e of b.explain) {
        if (!seenExplain.has(e)) { seenExplain.add(e); explain.push(e); }
      }
    }

    const matchBranch = (b, ix) => {
      if (b.mustNot.some((seq) => seqInField(ix, 'basic', seq, true))) return false;
      return b.must.every((clause) => clause(ix));
    };

    const scoreBranch = (b, ix) => {
      let s = 0;
      for (const sc of b.scoreClauses) s += sc(ix);
      return s;
    };

    if (branches.length === 1) {
      const b = branches[0];
      return {
        active: true,
        explain,
        test(job) {
          return matchBranch(b, indexJob(job));
        },
        score(job) {
          const ix = indexJob(job);
          return matchBranch(b, ix) ? scoreBranch(b, ix) : 0;
        },
      };
    }

    return {
      active: true,
      explain,
      test(job) {
        const ix = indexJob(job);
        return branches.some((b) => matchBranch(b, ix));
      },
      score(job) {
        const ix = indexJob(job);
        let best = 0;
        for (const b of branches) {
          if (matchBranch(b, ix)) {
            const s = scoreBranch(b, ix);
            if (s > best) best = s;
          }
        }
        return best;
      },
    };
  }

  return { setVocabulary, compile, corpus, fold, words };
});
