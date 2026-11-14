/**
 * The comparison views draw the server's exact YAML difference in the side-by-side diff editor.
 * The server writes one whole-file unified hunk (docs/managed-storage.md), so both texts are
 * rebuilt from it: every case here goes through the server's own writer and must come back
 * byte for byte.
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
