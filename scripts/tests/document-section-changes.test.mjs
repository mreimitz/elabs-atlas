import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  changedSections,
  sectionTexts,
} from "../../server/managed/document-section-changes.mjs";

// DG-379 (RS-33 contract 3 section 4): the heading ids whose sections differ.
const OUTLINE = readFileSync(
  new URL(
    "../../tests/fixtures/document-reader/outline/outline.md",
    import.meta.url,
  ),
  "utf8",
);
const EXPECTED = JSON.parse(
  readFileSync(
    new URL(
      "../../tests/fixtures/document-reader/outline/outline.expected.json",
      import.meta.url,
    ),
    "utf8",
  ),
);

test("every heading id of the outline fixture is a section, in document order", () => {
  assert.deepEqual(
    [...sectionTexts(OUTLINE).keys()],
    [
      "approaches",
      "fragmented",
      "detail",
      "federated",
      "introducing",
      "anatomy",
      "internal",
      "catalog",
    ],
  );
});

test("the same text changes nothing", () => {
  assert.deepEqual(changedSections(OUTLINE, OUTLINE), []);
});

test("the outline fixture's changed input: a chapter's own text and one of its sections", () => {
  const after = OUTLINE.replace(
    "# Introducing data products {#introducing}\n",
    "# Introducing data products {#introducing}\n\nA new opening line.\n",
  ).replace("Six parts are always present.", "Seven parts are always present.");
  assert.deepEqual(changedSections(OUTLINE, after), EXPECTED.changed.input);
});

test("a section is its heading to the next heading of any level, not its subsections", () => {
  const after = OUTLINE.replace(
    "Deeper than a section: not in the outline.",
    "Deeper still.",
  );
  // Only the h4's own section, never the h2 or h1 above it.
  assert.deepEqual(changedSections(OUTLINE, after), ["detail"]);
});

test("a retitled heading is changed; its id stays the link", () => {
  const after = OUTLINE.replace(
    "# Catalog {#catalog}",
    "# The catalog {#catalog}",
  );
  assert.deepEqual(changedSections(OUTLINE, after), ["catalog"]);
});

test("an added heading is changed, a removed one is left out", () => {
  const added = OUTLINE.replace(
    "# Catalog {#catalog}",
    "## Pricing {#pricing}\n\nNew.\n\n# Catalog {#catalog}",
  );
  // The section before it loses nothing: "internal" still ends with its text.
  assert.deepEqual(changedSections(OUTLINE, added), ["pricing"]);
  const removed = OUTLINE.replace(
    "## Internal notes {#internal}\n::menu{hide=true}\n\nNot listed.\n\n",
    "",
  );
  assert.deepEqual(changedSections(OUTLINE, removed), []);
});

test("line endings and whitespace at a section's end are no change", () => {
  const crlf = OUTLINE.replace(/\n/g, "\r\n");
  assert.deepEqual(changedSections(OUTLINE, crlf), []);
  const spaced = OUTLINE.replace("Not listed.\n", "Not listed.\n\n\n   \n");
  assert.deepEqual(changedSections(OUTLINE, spaced), []);
  // Whitespace inside a section is a change.
  const inner = OUTLINE.replace(
    "Each team gathers its own data.",
    "Each team  gathers its own data.",
  );
  assert.deepEqual(changedSections(OUTLINE, inner), ["fragmented"]);
});

test("a change in front matter or before the first heading names no heading", () => {
  const front = OUTLINE.replace(
    'title: "Maximizing Data Value"',
    'title: "Maximizing Data"',
  );
  assert.deepEqual(changedSections(OUTLINE, front), []);
  const opening = OUTLINE.replace(
    "---\n# Shifting",
    "---\nAn opening paragraph.\n\n# Shifting",
  );
  assert.deepEqual(changedSections(OUTLINE, opening), []);
});

test("a heading without an id ends the section before it and starts none", () => {
  const before = "# One {#one}\n\nA.\n\n## Loose\n\nB.\n";
  const after = "# One {#one}\n\nA.\n\n## Loose\n\nC.\n";
  assert.deepEqual(changedSections(before, after), []);
  // Adding an id-less heading inside a section shortens that section.
  assert.deepEqual(
    changedSections(
      "# One {#one}\n\nA.\n\nB.\n",
      "# One {#one}\n\nA.\n\n## Loose\n\nB.\n",
    ),
    ["one"],
  );
});

test("a heading inside a code fence is not a section", () => {
  const before = "# One {#one}\n\n```\n# Two {#two}\n```\n";
  assert.deepEqual([...sectionTexts(before).keys()], ["one"]);
  assert.deepEqual(
    changedSections(before, before.replace("# Two {#two}", "# Two {#two} x")),
    ["one"],
  );
});

test("a duplicated id counts at its first heading", () => {
  const before = "# A {#a}\n\nx\n\n# B {#a}\n\ny\n";
  assert.deepEqual([...sectionTexts(before).keys()], ["a"]);
  assert.deepEqual(changedSections(before, before.replace("y", "z")), []);
  assert.deepEqual(changedSections(before, before.replace("x", "w")), ["a"]);
});

test("no previous text: every section is changed; a non-string after names nothing", () => {
  assert.deepEqual(changedSections(undefined, "# A {#a}\n"), ["a"]);
  assert.deepEqual(changedSections("# A {#a}\n", null), []);
});

test("whitespace inside a large section is compared in linear time", () => {
  // A trailing-whitespace pattern that backtracks would take seconds per
  // section here; a revision may be 2 MB and any reader may ask.
  const lines = " \n".repeat(100000);
  const spaces = " ".repeat(200000);
  const before = `# A {#a}\n\n${lines}x\n\n## B {#b}\n\n${spaces}y\n`;
  const after = before.replace("y\n", "z\n");
  const started = performance.now();
  assert.deepEqual(changedSections(before, after), ["b"]);
  assert.deepEqual(changedSections(after, after), []);
  const took = performance.now() - started;
  assert.ok(took < 1000, `took ${Math.round(took)} ms`);
});

test("a part boundary ends a section: a part's front matter is never the section before it", () => {
  const bundle = (sourceTitle, tail = "") =>
    [
      "---",
      "kind: research",
      "title: Payments research",
      "---",
      "# Scope {#scope}",
      "",
      "Topic words.",
      "",
      '::part{path="sources/survey"}',
      "---",
      "type: Research Source",
      `title: ${sourceTitle}`,
      "---",
      "Opening words of the part.",
      "",
      "# Survey {#survey}",
      "",
      "Survey words.",
      tail,
    ].join("\n");
  // The part's front matter and its opening text name no heading.
  assert.deepEqual(changedSections(bundle("Survey"), bundle("The survey")), []);
  assert.deepEqual(
    changedSections(
      bundle("Survey"),
      bundle("Survey").replace("Opening words", "New opening words"),
    ),
    [],
  );
  // The section before the marker ends there: its text is only its own.
  assert.equal(
    sectionTexts(bundle("Survey")).get("scope"),
    "# Scope {#scope}\n\nTopic words.",
  );
  // A section inside a part still changes with its text.
  assert.deepEqual(
    changedSections(bundle("Survey"), bundle("Survey", "More.")),
    ["survey"],
  );
  // The marker line is the boundary, not part of the section before it...
  const moved = (text) => text.replace("sources/survey", "sources/poll");
  assert.deepEqual(
    changedSections(bundle("Survey"), moved(bundle("Survey"))),
    [],
  );
  // ...but outside a research document it is no marker: it is that section's text.
  const plain = bundle("Survey").replace("kind: research\n", "");
  assert.deepEqual(changedSections(plain, moved(plain)), ["scope"]);
});
