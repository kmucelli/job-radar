/**
 * CV keyword selection. Every keyword is appended to every scrape and costs a
 * call per portal per location, so the list must hold distinct, searchable
 * titles — not one title plus its tech-prefixed clones.
 *
 *   bun test dashboard/cv-keywords.test.ts
 */
import { expect, test } from "bun:test";
import { combineSearchTerms, keywordsFromText, parseCMaps } from "./cv-keywords.ts";

test("derives titles across broken PDF lines without borrowing a previous CV's profession", () => {
  // Given a geospatial CV with word boundaries split by PDF text runs.
  const cv = "Surveyor experienced in field surveying. Seeking work as Land\nSurveyor, Geoinformatics Specialist, or Geospatial Data Analyst.\nExperience: Assistant Surveyor";
  // When titles are mined.
  const terms = keywordsFromText(cv).map((k) => k.term);
  // Then every search title belongs to this CV, not the previously shipped network profile.
  expect(terms).toContain("land surveyor");
  expect(terms).toContain("geoinformatics specialist");
  expect(terms).toContain("geospatial data analyst");
  expect(terms).not.toContain("network engineer");
});

test("changing the CV changes the titles without a keyword cache", () => {
  // Given unrelated CVs.
  const survey = "Surveyor. Assistant Surveyor. Land Surveyor.";
  const network = "Network Engineer. Network Engineer.";
  // When each is parsed.
  const first = keywordsFromText(survey).map((k) => k.term);
  const second = keywordsFromText(network).map((k) => k.term);
  // Then each reflects only its own text.
  expect(first).toContain("land surveyor");
  expect(second).toContain("network engineer");
  expect(second).not.toContain("surveyor");
});

test("searches CV-proven networking skills as well as roles without inventing web development", () => {
  const cv = "Senior Network Engineer. Cisco ACI, VXLAN EVPN, BGP, Python, IXIA. Cisco UCS Manager. " +
    "WORK EXPERIENCE: Network Automation Engineer at a data center.";
  const terms = keywordsFromText(cv).map((k) => k.term);
  expect(terms).toContain("network engineer");
  expect(terms).toContain("aci");
  expect(terms).toContain("evpn");
  expect(terms).not.toContain("ucs manager");
  expect(terms).not.toContain("c++");
  expect(terms).not.toContain("css");
});

test("typed search terms and CV skills run together without losing either", () => {
  const cv = keywordsFromText("Network Engineer. Cisco ACI, VXLAN EVPN, BGP.");
  const terms = combineSearchTerms(["C++ Software Engineer", "Network Engineer"], cv);
  expect(terms[0]).toBe("c++ software engineer");
  expect(terms.filter((term) => term === "network engineer")).toHaveLength(1);
  expect(terms).toContain("aci");
  expect(terms).not.toContain("css");
});

test("bfrange arrays are read whole, not as ranges of their own values", () => {
  // Given a Word-style ToUnicode CMap (excerpt of the real CV's Calibri map).
  const cmap = parseCMaps([
    "3 beginbfrange\n" +
      "<0000> <0003> [<0020> <004B> <0072> <0061>]\n" +
      "<0019> <001A> <002E>\n" +
      "<001B> <001D> [<002D> <00740069> <0063>]\n" +
      "endbfrange",
  ]);
  // Then array entries map one to one, ligatures stay two letters, and a
  // plain range still counts up from its start.
  expect([0, 1, 2, 3].map((c) => cmap.get(c)).join("")).toBe(" Kra");
  expect(cmap.get(0x19)).toBe(".");
  expect(cmap.get(0x1a)).toBe("/");
  expect(cmap.get(0x1c)).toBe("ti");
  expect(cmap.get(0x1d)).toBe("c");
  // And values inside an array never become codes of their own.
  expect(cmap.has(0x20)).toBe(false);
});
