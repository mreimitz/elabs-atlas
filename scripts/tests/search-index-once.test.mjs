/**
 * DG-479: the search writer reads a source once. `searchIndexOfText` (src/spec/search-parts.ts)
 * parses a revision's source once and answers both what the search row stores from it: the
 * body text (`searchIndexText`, src/spec/search-fields.ts) and the part rows
 * (`searchPartRowsOfText`). It must answer exactly what the two answer apart, for every corpus
 * source and for the sources each reader tolerates (R5): unreadable YAML, a scalar or list root,
 * a story without front matter or with a broken one, an empty text, and a kind without its own
 * reader.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}/${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { searchIndexOfText, searchPartRowsOfText } = await load(
  "src/spec/search-parts.ts",
);
const { searchIndexText } = await load("src/spec/search-fields.ts");

const corpus = JSON.parse(
  readFileSync(`${root}/tests/fixtures/search/corpus.json`, "utf8"),
);
const sourcesDir = `${root}/tests/fixtures/search/sources`;

const apart = (text, kind) => ({
  bodyText: searchIndexText(text, kind),
  ...searchPartRowsOfText(text, kind),
});

test("one read answers the body text and the part rows the two readers answer apart", () => {
  const kinds = new Map(corpus.documents.map((doc) => [doc.id, doc.kind]));
  const files = readdirSync(sourcesDir).filter((name) => name !== "README.md");
  assert.ok(files.length >= 18);
  for (const file of files) {
    const kind = kinds.get(file.split(".")[0]);
    assert.ok(kind, `a corpus kind for ${file}`);
    const text = readFileSync(`${sourcesDir}/${file}`, "utf8");
    const once = searchIndexOfText(text, kind);
    assert.deepEqual(once, apart(text, kind), file);
    assert.ok(once.bodyText.length > 0, `${file} has body text`);
  }
});

test("the tolerated sources read the same once as apart", () => {
  const cases = [
    ["nodes: [unclosed", "diagram"],
    ["a: *missing", "diagram"],
    ["just a scalar", "diagram"],
    ["- one\n- two", "component"],
    ["", "diagram"],
    ["", "doc"],
    ["", "story"],
    ["", "product"],
    ["title: Lake\ndescription: The lake.\n", "image"],
    ["name: Shop\nslug: shop\ndescription: Sells.\n", "product"],
    ["name: Atlas\nslug: atlas\ndescription: Maps.\n", "project"],
    ["# Only a heading {#only}\n", "doc"],
    ["No front matter.\n\n---\n\n# Second slide\n", "story"],
    ["---\nstory: [broken\n---\n# Slide\n", "story"],
    [
      "---\nstory:\n  scenes:\n    - id: s1\n      title: One\n      explanation: Why.\n---\n# Slide\n",
      "story",
    ],
    ["title: Any\nnodes:\n  - id: a\n    title: A\n", undefined],
    ["title: Any\nnodes:\n  - id: a\n    title: A\n", "unknown-kind"],
  ];
  for (const [text, kind] of cases)
    assert.deepEqual(
      searchIndexOfText(text, kind),
      apart(text, kind),
      `${kind}: ${JSON.stringify(text)}`,
    );
});
