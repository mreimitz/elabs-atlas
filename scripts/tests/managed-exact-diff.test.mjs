/**
 * The comparison views draw the server's exact YAML difference in the side-by-side diff editor.
 * The server writes one whole-file unified hunk (docs/managed-storage.md), so both texts are
 * rebuilt from it: every case here goes through the server's own writer and must come back
 * byte for byte. DG-362: unchanged lines are context in that hunk, so a one-line change reads
 * as one line; the edit script is bounded (server/managed/line-diff.mjs, whose own cases are in
 * managed-line-diff.test.mjs). Every case here goes through compareExactTexts only.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { compareExactTexts } from "../../server/managed/snapshot-assembly.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { exactDiffTexts } = (
  await runnerImport(`${root}/src/managed/exact-diff.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const CASES = [
  ["a new document", null, 'diagram: "2"\ntitle: TLS\n'],
  ["one changed line", "a: 1\nb: 2\nc: 3\n", "a: 1\nb: 20\nc: 3\n"],
  ["everything removed", "a: 1\n", ""],
  ["no final newline before", "a: 1", "a: 1\n"],
  ["no final newline after", "a: 1\n", "a: 2"],
  ["no final newline on either side", "a: 1", "a: 2"],
  ["CRLF line ends", "a: 1\r\nb: 2\r\n", "a: 1\r\nb: 3\r\n"],
  ["a lone trailing CR", "a: 1\r", "a: 1\n"],
  ["a byte order mark", "﻿a: 1\n", "a: 1\n"],
  ["blank lines", "\n\n", "\n\n\n"],
  [
    "lines that look like diff markers",
    "- item\n+ item\n\\ No newline at end of file\n",
    "--- before.yaml\n@@ -1 +1 @@\n",
  ],
  ["non-ASCII text", "title: Überblick\n", "title: 概要 🚀\n"],
];

for (const [name, before, after] of CASES) {
  test(`the server's exact diff rebuilds both texts: ${name}`, () => {
    const { exactYamlDiff } = compareExactTexts({ before, after });
    assert.notEqual(exactYamlDiff, "");
    assert.deepEqual(exactDiffTexts(exactYamlDiff), {
      before: before ?? "",
      after,
    });
  });
}

test("a hand-written whole-file hunk with context lines rebuilds both texts", () => {
  assert.deepEqual(
    exactDiffTexts(
      '--- base\n+++ target\n@@ -1,2 +1,2 @@\n diagram: "1"\n-title: "Old"\n+title: "New"\n',
    ),
    {
      before: 'diagram: "1"\ntitle: "Old"\n',
      after: 'diagram: "1"\ntitle: "New"\n',
    },
  );
});

test("anything that is not one whole-file hunk is refused, never guessed", () => {
  for (const diff of [
    "",
    "not a diff",
    // Starts past line 1: the lines before it are unknown.
    "--- a\n+++ b\n@@ -3,1 +3,1 @@\n-x\n+y\n",
    // Two hunks: the lines between them are unknown.
    "--- a\n+++ b\n@@ -1,1 +1,1 @@\n-x\n+y\n@@ -5,1 +5,1 @@\n-p\n+q\n",
    // Counts that do not match the body.
    "--- a\n+++ b\n@@ -1,2 +1,1 @@\n-x\n+y\n",
    "--- a\n+++ b\n@@ -1,1 +1,1 @@\n-x\n+y\n+z\n",
    // A newline marker with no line before it.
    "--- a\n+++ b\n@@ -0,0 +1,1 @@\n\\ No newline at end of file\n+y\n",
    // No final newline: the diff itself was cut short.
    "--- a\n+++ b\n@@ -1,1 +1,1 @@\n-x\n+y",
  ])
    assert.equal(exactDiffTexts(diff), null, JSON.stringify(diff));
});

/** The changed lines of a server diff (its two file lines excluded) and its context lines. */
function shape(diff) {
  const body = diff.split("\n").slice(3, -1);
  return {
    removed: body.filter((line) => line.startsWith("-")),
    added: body.filter((line) => line.startsWith("+")),
    context: body.filter((line) => line.startsWith(" ")).length,
  };
}

test("DG-362: a one-line change in a 32-line file is one changed line, the rest context", () => {
  const lines = Array.from({ length: 32 }, (_, i) => `  line${i}: ${i}`);
  const before = `${lines.join("\n")}\n`;
  lines[17] = "  line17: moved";
  const after = `${lines.join("\n")}\n`;
  for (const kind of ["diagram", "doc"]) {
    const { exactYamlDiff } = compareExactTexts({ before, after, kind });
    assert.deepEqual(
      shape(exactYamlDiff),
      { removed: ["-  line17: 17"], added: ["+  line17: moved"], context: 31 },
      kind,
    );
    assert.match(exactYamlDiff, /\n@@ -1,32 \+1,32 @@\n/);
    assert.deepEqual(exactDiffTexts(exactYamlDiff), { before, after }, kind);
  }
});

test("DG-362: the line-level hunk, exactly", () => {
  assert.equal(
    compareExactTexts({
      before: "a: 1\nb: 2\nc: 3\n",
      after: "a: 1\nb: 20\nc: 3\nd: 4",
    }).exactYamlDiff,
    [
      "--- before.yaml",
      "+++ after.yaml",
      "@@ -1,3 +1,4 @@",
      " a: 1",
      "-b: 2",
      "+b: 20",
      " c: 3",
      "+d: 4",
      "\\ No newline at end of file",
      "",
    ].join("\n"),
  );
  // An open last line equal on both sides is context, its marker for both texts.
  const both = compareExactTexts({ before: "a\nz", after: "b\nz" });
  assert.equal(
    both.exactYamlDiff,
    "--- before.yaml\n+++ after.yaml\n@@ -1,2 +1,2 @@\n-a\n+b\n z\n\\ No newline at end of file\n",
  );
  assert.deepEqual(exactDiffTexts(both.exactYamlDiff), {
    before: "a\nz",
    after: "b\nz",
  });
  // A final newline gained or lost changes that line, never only the marker.
  assert.deepEqual(
    shape(compareExactTexts({ before: "a\nz", after: "a\nz\n" }).exactYamlDiff),
    {
      removed: ["-z"],
      added: ["+z"],
      context: 1,
    },
  );
});

/** A small deterministic generator (mulberry32). */
function random(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The longest common subsequence of two line lists (small inputs only). */
function lcs(a, b) {
  const row = new Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = 0;
    for (let j = 1; j <= b.length; j++) {
      const up = row[j];
      row[j] =
        a[i - 1] === b[j - 1] ? diagonal + 1 : Math.max(row[j], row[j - 1]);
      diagonal = up;
    }
  }
  return row[b.length];
}

test("DG-362: random texts round-trip byte for byte, with a minimal number of changed lines", () => {
  const next = random(362);
  const pieces = [
    "a",
    "b",
    "",
    "\r",
    "c\r",
    "\uFEFFd",
    "- x",
    "+ y",
    " z",
    "\\ No newline at end of file",
    "@@ -1 +1 @@",
    "é🚀",
  ];
  const text = () => {
    const count = Math.floor(next() * 12);
    const lines = Array.from(
      { length: count },
      () => pieces[Math.floor(next() * pieces.length)],
    );
    const joined = lines.join("\n");
    return next() < 0.5 && count > 0 ? joined : count > 0 ? `${joined}\n` : "";
  };
  /** Line tokens as the server frames them: an open last line is a token of its own. */
  const tokens = (s) => {
    if (s === "") return [];
    const lines = s.split("\n");
    if (s.endsWith("\n")) lines.pop();
    else lines[lines.length - 1] = `\n${lines.at(-1)}`;
    return lines;
  };
  for (let n = 0; n < 2000; n++) {
    const before = text(),
      after = text();
    const { exactYamlDiff } = compareExactTexts({ before, after, kind: "doc" });
    if (before === after) {
      assert.equal(exactYamlDiff, "");
      continue;
    }
    const where = JSON.stringify({ before, after });
    assert.deepEqual(exactDiffTexts(exactYamlDiff), { before, after }, where);
    const a = tokens(before),
      b = tokens(after),
      { removed, added } = shape(exactYamlDiff);
    const common = lcs(a, b);
    assert.equal(removed.length, a.length - common, where);
    assert.equal(added.length, b.length - common, where);
  }
});

test("DG-362: past the edit cap the changed middle is replaced, between the common head and tail, exactly", () => {
  // 1,200 edits: past the edit cap (MAX_EDIT_DISTANCE, 1000, in server/managed/line-diff.mjs).
  const lines = (tag, count) =>
    Array.from({ length: count }, (_, i) => `${tag}${i}\n`).join("");
  const before = `head\n${lines("a", 600)}tail\n`,
    after = `head\n${lines("b", 600)}tail\n`;
  const { exactYamlDiff } = compareExactTexts({ before, after });
  const { removed, added, context } = shape(exactYamlDiff);
  assert.equal(context, 2);
  assert.equal(removed.length, 600);
  assert.equal(added.length, 600);
  assert.deepEqual(exactDiffTexts(exactYamlDiff), { before, after });
});

test("DG-362: large adversarial inputs compare fast, line by line", () => {
  const next = random(7);
  // Up to ~1.8 MB a side (within the 4,000,000-byte output bound), every line from a two-line
  // alphabet (many equal lines, no long common run) or all distinct.
  const wide = (c) => `${c.repeat(90)}\n`;
  const binary = () =>
    Array.from({ length: 20000 }, () => wide(next() < 0.5 ? "a" : "b"));
  const distinct = (tag) =>
    Array.from(
      { length: 20000 },
      (_, i) => `${tag}${String(i).padStart(90, "0")}\n`,
    ).join("");
  const original = binary();
  const flipped = original.slice();
  for (let i = 0; i < 400; i++) {
    const at = Math.floor(next() * flipped.length);
    flipped[at] = flipped[at] === wide("a") ? wide("b") : wide("a");
  }
  const timed = (before, after) => {
    assert.ok(Buffer.byteLength(before) <= 2000000);
    const started = performance.now();
    const { exactYamlDiff } = compareExactTexts({ before, after, kind: "doc" });
    const elapsed = performance.now() - started;
    assert.ok(elapsed < 3000, `compare took ${elapsed} ms`);
    assert.deepEqual(exactDiffTexts(exactYamlDiff), { before, after });
    return shape(exactYamlDiff);
  };
  // At most 400 lines flipped in 20,000 from a two-line alphabet: the rest is context.
  const near = timed(original.join(""), flipped.join(""));
  assert.ok(near.context >= 19600, `${near.context} context lines`);
  assert.ok(near.context > 0);
  assert.ok(near.removed.length <= 400, `${near.removed.length} removed`);
  assert.equal(near.removed.length, near.added.length);
  // Two unrelated texts of the same alphabet (past the caps): exact, and fast.
  timed(binary().join(""), binary().join(""));
  // No line in common: every line changes.
  const apart = timed(distinct("a"), distinct("b"));
  assert.deepEqual(
    [apart.removed.length, apart.added.length, apart.context],
    [20000, 20000, 0],
  );
  // 600,000 copies of one line against a shifted copy: one line removed, one added.
  assert.deepEqual(
    timed(`${"x\n".repeat(600000)}p\n`, `q\n${"x\n".repeat(600000)}`),
    { removed: ["-p"], added: ["+q"], context: 600000 },
  );
});
