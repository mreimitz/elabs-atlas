/**
 * DG-376 (RS-33 decision D8): a band over 120 words is a tinted section (DG-568: on the text track); the
 * opening band and a band that opens with a heading keep the band form. `bandForm` runs over the
 * contract's cases, and the `long` mark `readWebBody` gives a band follows the same rule on real
 * documents. It fails if the 120-word limit moves, if the opening band or an opener becomes
 * tinted, or if the mark is missing from a long band.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;
const cases = JSON.parse(
  readFileSync(
    `${root}tests/fixtures/document-reader/bands/band-form.cases.json`,
    "utf8",
  ),
);
const words = (n) => Array.from({ length: n }, (_, i) => `w${i}`).join(" ");
const marksOf = async (text) => {
  const { readWebBody } = await load("src/managed/document-web/web-blocks.ts");
  return readWebBody(text).blocks.filter((b) => b.role === "band");
};

test("bandForm passes every case of band-form.cases.json", async () => {
  const { bandForm } = await load("src/managed/document-web/band-form.ts");
  assert.ok(cases.length >= 6);
  for (const c of cases) assert.deepEqual(bandForm(c.band), c.expected, c.name);
});

test("readWebBody marks a band over 120 words long, and only that", async () => {
  const text = [
    `:::band{tone=dark}\n${words(120)}\n:::`,
    `:::band{tone=dark}\n${words(121)}\n:::`,
  ].join("\n\n");
  const [atLimit, over] = await marksOf(text);
  assert.equal(atLimit.facts.words, 120);
  assert.ok(!atLimit.marks.includes("long"), "120 words stays a band");
  assert.equal(over.facts.words, 121);
  assert.ok(over.marks.includes("long"), "121 words is a tinted section");
});

test("the opening band and a band that opens with a heading are never long", async () => {
  const text = [
    `:::band{tone=dark}\n:::lead\n${words(300)}\n:::\n:::`,
    `# A chapter {#c1}`,
    `:::band{tone=dark}\n## Closing {#c2}\n${words(300)}\n:::`,
  ].join("\n\n");
  const [opening, closing] = await marksOf(text);
  assert.ok(opening.marks.includes("heroDek"));
  assert.ok(!opening.marks.includes("long"), "the opening band keeps its form");
  assert.ok(closing.marks.includes("opener"));
  assert.ok(!closing.marks.includes("long"), "an opener keeps its form");
});

test("the whitepaper fixture draws no band as a tinted section", async () => {
  const text = readFileSync(
    `${root}scripts/tests/fixtures/web-document-contract/05-tracks-whitepaper.md`,
    "utf8",
  );
  const bands = await marksOf(text);
  assert.equal(bands.length, 3);
  for (const band of bands)
    assert.ok(!band.marks.includes("long"), `${band.id} is short`);
});
