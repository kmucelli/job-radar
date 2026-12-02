/**
 * CV keyword selection. Every keyword is appended to every scrape and costs a
 * call per portal per location, so the list must hold distinct, searchable
 * titles — not one title plus its tech-prefixed clones.
 *
 *   bun test dashboard/cv-keywords.test.ts
 */
import { expect, test } from "bun:test";
import { keywordsFromText } from "./cv-keywords.ts";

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
