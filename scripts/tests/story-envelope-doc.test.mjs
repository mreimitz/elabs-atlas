import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { expectedTextOf, storyFixtures } from "./helpers/story-fixtures.mjs";

// DG-287 acceptance 4: the envelope grammar is documented in docs/story-envelope.md and every
// example in that document is also a passing fixture of the story fixture runner. A `markdown`
// block must equal a fixture source byte for byte, a `json` block an expected result; no other
// fenced block may appear, so an example cannot drift from what the compiler does.
const docPath = fileURLToPath(
  new URL("../../docs/story-envelope.md", import.meta.url),
);
const doc = await readFile(docPath, "utf8");
const fixtures = await storyFixtures();
const sources = await Promise.all(
  fixtures.map(async (f) => ({
    ...f,
    text: await readFile(f.path, "utf8"),
    expected: await readFile(f.expectedPath, "utf8"),
  })),
);

/** The fenced blocks of a Markdown text: `{ lang, body, line }`, `body` ending in a line break. */
function fencedBlocks(text) {
  const blocks = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const open = /^```(\S*)\s*$/.exec(lines[i]);
    if (!open) continue;
    const start = i;
    const body = [];
    for (i++; i < lines.length && lines[i] !== "```"; i++) body.push(lines[i]);
    assert.ok(i < lines.length, `unclosed block at line ${start + 1}`);
    blocks.push({
      lang: open[1],
      body: `${body.join("\n")}\n`,
      line: start + 1,
    });
  }
  return blocks;
}

test("every example in the envelope document is a passing fixture", () => {
  const blocks = fencedBlocks(doc);
  const markdown = blocks.filter((b) => b.lang === "markdown");
  const json = blocks.filter((b) => b.lang === "json");
  assert.deepEqual(
    blocks.filter((b) => b.lang !== "markdown" && b.lang !== "json"),
    [],
    "only markdown and json examples, each tied to a fixture",
  );
  assert.ok(markdown.length >= 3, `${markdown.length} markdown examples`);
  assert.ok(json.length >= 1, `${json.length} json examples`);
  for (const block of markdown) {
    const fixture = sources.find((s) => s.text === block.body);
    assert.ok(fixture, `the example at line ${block.line} is a fixture`);
    // The fixture passes: its compilation is its expected file.
    assert.equal(
      expectedTextOf(fixture.folder, fixture.text),
      fixture.expected,
      fixture.name,
    );
  }
  for (const block of json) {
    const fixture = sources.find((s) => s.expected === block.body);
    assert.ok(
      fixture,
      `the result at line ${block.line} is a fixture's expected result`,
    );
    assert.equal(expectedTextOf(fixture.folder, fixture.text), block.body);
  }
});

test("the document separates the story envelope from a diagram's story.steps walkthrough", () => {
  assert.match(doc, /`story\.steps`/);
  assert.match(doc, /\*\*Not the diagram walkthrough\.\*\*/);
  assert.match(doc, /docs\/dialect-v1\.md/);
});

test("the document's code table lists exactly the story stage's codes", async () => {
  const { STORY_CODES } =
    await import("../../server/managed/story-diagnostics.mjs");
  const listed = [...doc.matchAll(/^\| (L-4\d\d) \| (error|warn) /gm)].map(
    (m) => [m[1], m[2]],
  );
  assert.deepEqual(
    listed,
    Object.entries(STORY_CODES).map(([code, { severity }]) => [code, severity]),
  );
});
