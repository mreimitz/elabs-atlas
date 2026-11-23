/**
 * DG-317: the ids every server write gives a Markdown document's headings (REST create and save,
 * a Markdown folder import, a copy, a starter): the editor's id rules (`addHeadingIds`), every
 * other character as sent, the head's ids given back in order, refused-write diagnostics mapped
 * back to the sent text and a copy's diagnostics forward into its text. Pure: no store.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addMissingHeadingIds,
  diagnosticsInSent,
  diagnosticsInStored,
  headingIdsOf,
} from "../../server/managed/document-heading-ids.mjs";
import { addHeadingIds } from "../../server/managed/document-references.mjs";
import { storedHeadingIds } from "../../server/managed/content-services.mjs";
import {
  findStarterInFolder,
  storedAsShipped,
} from "../../server/managed/starter-seed.mjs";
import { assertStoredWithIds } from "./helpers/stored-heading-ids.mjs";
import { copyHeadingIds } from "../../server/managed/public-copies.mjs";

/** A deterministic randomId: "aa0", "aa1", … of the asked length. */
function counter() {
  let n = 0;
  return (length) => (n++).toString(36).padStart(length, "a").slice(-length);
}

const SENT =
  "---\r\ntitle: Runbook\r\n---\r\n# Runbook\r\n\nText.\n\n## Steps {#steps}\n\n## Notes ##\n\nSetext\n------\n\n```\n# not a heading\n```\n\n## Notes\n";

test("every id-less heading gets an id after its text; nothing else changes", () => {
  const { text, insertions } = addMissingHeadingIds(SENT, undefined, {
    randomId: counter(),
  });
  assert.equal(
    text,
    "---\r\ntitle: Runbook\r\n---\r\n# Runbook {#s-aa0}\r\n\nText.\n\n## Steps {#steps}\n\n## Notes {#s-aa1} ##\n\nSetext {#s-aa2}\n------\n\n```\n# not a heading\n```\n\n## Notes {#s-aa3}\n",
  );
  assert.equal(insertions.length, 4);
  // Removing the runs gives back the sent text exactly.
  let back = text;
  let shift = insertions.reduce((n, [, length]) => n + length, 0);
  for (const [offset, length] of [...insertions].reverse()) {
    shift -= length;
    back = back.slice(0, offset + shift) + back.slice(offset + shift + length);
  }
  assert.equal(back, SENT);
  assertStoredWithIds(text, SENT);
});

test("the ids are the editor's: same text as addHeadingIds with the same random source", () => {
  assert.equal(
    addMissingHeadingIds(SENT, undefined, { randomId: counter() }).text,
    addHeadingIds(SENT, { randomId: counter() }).text,
  );
});

test("a text whose headings all have ids, or that has none, is stored exactly as sent", () => {
  for (const sent of ["", "Plain text.\n", "# A {#a}\n\n## B {#b}\n"]) {
    const result = addMissingHeadingIds(sent);
    assert.equal(result.text, sent);
    assert.deepEqual(result.insertions, []);
  }
});

test("a save gives back the head's ids in order, repeated headings included", () => {
  const stored = addMissingHeadingIds(SENT).text;
  // The same text sent again without its ids is stored exactly as before.
  assert.equal(addMissingHeadingIds(SENT, stored).text, stored);
  // An edited text keeps the ids of the headings it still has.
  const edited = SENT.replace("Text.", "Other text.");
  assert.deepEqual(
    headingIdsOf(addMissingHeadingIds(edited, stored).text),
    headingIdsOf(stored),
  );
  // A new heading never takes an id the head had.
  const added = addMissingHeadingIds(`${SENT}\n## Added\n`, stored).text;
  const ids = headingIdsOf(added);
  assert.deepEqual(ids.slice(0, -1), headingIdsOf(stored));
  assert.ok(!headingIdsOf(stored).includes(ids.at(-1)));
  // Unequal counts of a repeated heading: fresh ids, never a head id twice.
  const fewer = SENT.replace("\n## Notes\n", "\n");
  const three = `${SENT}\n## Notes\n`;
  for (const text of [fewer, three]) {
    const out = headingIdsOf(addMissingHeadingIds(text, stored).text);
    assert.equal(new Set(out).size, out.length);
  }
});

test("the diagnostics of the stored text map back to the sent text", () => {
  const { text, insertions } = addMissingHeadingIds(SENT);
  const at = (t, s) => [t.indexOf(s), t.indexOf(s) + s.length];
  const diagnostics = [
    { code: "x", range: at(text, "Text.") },
    { code: "y", range: at(text, "Setext") },
    { code: "z", range: at(text, "# not a heading") },
    { code: "none" },
  ];
  const mapped = diagnosticsInSent(diagnostics, insertions);
  assert.deepEqual(
    mapped.map((d) => d.range && SENT.slice(...d.range)),
    ["Text.", "Setext", "# not a heading", undefined],
  );
  // An offset inside an inserted run lands where the run was inserted.
  const run = text.indexOf(" {#", text.indexOf("# Runbook"));
  assert.deepEqual(
    diagnosticsInSent([{ range: [run + 2, run + 4] }], insertions),
    [{ range: [SENT.indexOf("\r\n\nText."), SENT.indexOf("\r\n\nText.")] }],
  );
  // Without insertions the list is the same list.
  assert.equal(diagnosticsInSent(diagnostics, []), diagnostics);
});

test("a copy's diagnostics move forward with the ids", () => {
  const { text, insertions } = addMissingHeadingIds(SENT);
  const at = (s) => [SENT.indexOf(s), SENT.indexOf(s) + s.length];
  const mapped = diagnosticsInStored(
    [
      { range: at("Runbook\r\n\nText.") },
      { range: at("## Notes\n") },
      { range: [0, 3] },
    ],
    insertions,
  );
  assert.match(
    text.slice(...mapped[1].range),
    /^## Notes \{#s-[a-z0-9]{3,8}\}\n$/,
  );
  assert.equal(text.slice(...mapped[2].range), "---");
  // A range that ends at a heading's text end still ends there.
  const heading = at("# Runbook");
  const [end] = diagnosticsInStored([{ range: heading }], insertions);
  assert.equal(text.slice(...end.range), "# Runbook");
  // Round trip.
  assert.deepEqual(diagnosticsInSent(mapped, insertions)[2].range, [0, 3]);
});

test("only a Markdown document gets ids; YAML keeps its bytes, and the size limit holds", () => {
  const yaml = "# a comment\nnodes: []\n";
  for (const kind of ["diagram", "catalog-entry", "theme", "story", "project"])
    assert.deepEqual(storedHeadingIds(kind, yaml), {
      text: yaml,
      insertions: [],
    });
  assert.match(
    storedHeadingIds("doc", "# Title\n").text,
    /^# Title \{#s-[a-z0-9]{3,8}\}\n$/,
  );
  // A text the ids would take past the kind's limit stays as sent.
  const full = `# T\n${"x".repeat(2_000_000 - 4)}`;
  assert.deepEqual(storedHeadingIds("doc", full), {
    text: full,
    insertions: [],
  });
});

test("linear on many headings and many repeated headings", () => {
  const many = "## Parameters\n\nx\n\n".repeat(9_000);
  const started = performance.now();
  const first = addMissingHeadingIds(many);
  const again = addMissingHeadingIds(many, first.text);
  const elapsed = performance.now() - started;
  assert.equal(first.insertions.length, 9_000);
  assert.equal(again.text, first.text);
  assert.ok(elapsed < 5000, `took ${elapsed} ms`);
});

test("a seeded starter document stored with its ids is still the shipped text; an edited one is not", () => {
  const shipped = "# Solution design\n\n## Context\n\n## Context\n";
  const doc = { kind: "doc" };
  const stored = storedHeadingIds("doc", shipped).text;
  assert.notEqual(stored, shipped);
  assert.equal(storedAsShipped(doc, shipped, stored), true);
  assert.equal(storedAsShipped(doc, shipped, shipped), true);
  assert.equal(
    storedAsShipped(doc, shipped, stored.replace("## Context {", "## Scope {")),
    false,
  );
  assert.equal(storedAsShipped(doc, shipped, `${stored}More.\n`), false);
  // A YAML starter compares exactly, as before.
  const yaml = "# comment\nnodes: []\n";
  assert.equal(
    storedAsShipped(
      { kind: "diagram" },
      yaml,
      storedHeadingIds("doc", yaml).text,
    ),
    false,
  );
});

test("DG-425: a folder publication's copy ids are a function of the copy and the heading", () => {
  const COPY = "5f0c6c3e-8d1f-4b8e-9a35-2f6f5d0a7c11";
  const OTHER = "9a1d2b3c-4e5f-4a6b-8c7d-0e1f2a3b4c5d";
  const stored = (text, copy = COPY) =>
    storedHeadingIds("doc", text, undefined, copyHeadingIds(copy));
  const ids = (text) =>
    [...text.matchAll(/ \{#(s-[a-z0-9]+)\}$/gm)].map((m) => m[1]);
  const first = stored("# Old\n\nOne.\n\n## Later\n\n## Later\n");
  // Every id-less heading gets one, every other character as sent.
  assert.equal(
    first.text.replace(/ \{#s-[a-z0-9]+\}$/gm, ""),
    "# Old\n\nOne.\n\n## Later\n\n## Later\n",
  );
  assert.equal(first.insertions.length, 3);
  const [old, later1, later2] = ids(first.text);
  assert.equal(new Set([old, later1, later2]).size, 3);
  // Planned again (the snapshot is hashed outside and under the lock, shown, then copied): the same text.
  assert.equal(
    stored("# Old\n\nOne.\n\n## Later\n\n## Later\n").text,
    first.text,
  );
  // Changed text keeps the ids of the headings that kept their level and text, in order.
  const next = ids(
    stored("# Old\n\nOne more.\n\n## Later\n\n## New\n\n## Later\n").text,
  );
  assert.deepEqual([next[0], next[1], next[3]], [old, later1, later2]);
  assert.ok(![old, later1, later2].includes(next[2]));
  // Another copy gets other ids.
  assert.notDeepEqual(ids(stored("# Old\n", OTHER).text), [old]);
  // An id the document already has is never given twice.
  const taken = stored(`# Old\n\n## Kept {#${old}}\n`);
  const [given, kept] = ids(taken.text);
  assert.equal(kept, old);
  assert.notEqual(given, old);
  assert.equal(stored(`# Old\n\n## Kept {#${old}}\n`).text, taken.text);
  // A YAML document stays as sent.
  assert.deepEqual(
    storedHeadingIds("diagram", "# x\n", undefined, copyHeadingIds(COPY))
      .insertions,
    [],
  );
});

test("DG-425: the head's lost ids come before a caller's reuseId", () => {
  const head = "# A {#s-aaa}\n\n# B {#s-bbb}\n";
  const { text } = addMissingHeadingIds("# A\n\n# B\n\n# C\n", head, {
    reuseId: () => "s-zzz",
    randomId: counter(),
  });
  assert.equal(text, "# A {#s-aaa}\n\n# B {#s-bbb}\n\n# C {#s-zzz}\n");
});

test("a renamed starter document an older seed stored with its ids is found again; an edited one is not", () => {
  const shipped = "# Solution design\n\n## Context\n";
  const stored = storedHeadingIds("doc", shipped).text;
  const want = { title: "Solution design", source: shipped };
  const row = (id, title, kind, firstText) => ({ id, title, kind, firstText });
  assert.equal(
    findStarterInFolder(
      [
        row("a", "Other", "doc", "# Other {#s-aaa}\n"),
        row("b", "Customer solution design", "doc", stored),
      ],
      want,
    ),
    "b",
  );
  // The title still wins, oldest first; the exact shipped text still matches.
  assert.equal(
    findStarterInFolder(
      [
        row("c", "Solution design", "diagram", "x"),
        row("b", "Renamed", "doc", stored),
      ],
      want,
    ),
    "c",
  );
  assert.equal(
    findStarterInFolder([row("d", "Renamed", "diagram", shipped)], want),
    "d",
  );
  // A first revision with other text is a person's document, not the starter.
  assert.equal(
    findStarterInFolder(
      [row("e", "Renamed", "doc", stored.replace("Context", "Scope"))],
      want,
    ),
    null,
  );
  assert.equal(findStarterInFolder([], want), null);
});
