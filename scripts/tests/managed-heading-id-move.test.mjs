/**
 * DG-137 (owner decision 2026-10-15, "move the id to the end"): a save moves a heading's id that
 * has text typed after it (`## Risks {#s-k2p} and mitigations`) back to the end of the heading,
 * only in the safe cases, and leaves every other text exactly as typed. Pure: no session, no DOM.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { moveHeadingIdsToEnd, saveCodec } = (
  await runnerImport(`${root}/src/managed/editing/managed-editing.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

test("move to end: a generated id with text typed after it goes back to the end", () => {
  const head = "# Plan {#s-top1}\n\n## Risks {#s-k2p}\n";
  const typed = "# Plan {#s-top1}\n\n## Risks {#s-k2p} and mitigations\n";
  const moved = "# Plan {#s-top1}\n\n## Risks and mitigations {#s-k2p}\n";
  assert.equal(moveHeadingIdsToEnd(typed, head), moved);
  assert.equal(
    moveHeadingIdsToEnd(typed),
    moved,
    "generated-looking: no head needed",
  );
  assert.equal(saveCodec("doc").prepare(typed, head), moved);
  // The blank rule: one adjacent blank leaves with the token, never a double space.
  assert.equal(
    moveHeadingIdsToEnd("## Risks{#s-k2p} and\n"),
    "## Risks and {#s-k2p}\n",
  );
  assert.equal(
    moveHeadingIdsToEnd("## Risks {#s-k2p}and\n"),
    "## Risks and {#s-k2p}\n",
  );
  assert.equal(
    moveHeadingIdsToEnd("## {#s-k2p} Risks\n"),
    "## Risks {#s-k2p}\n",
  );
  // Typed right after the id: the token leaves alone (editor-write-back.test.mjs keeps the
  // cursor after the typed text for these).
  for (const [typed, saved] of [
    ["## Risks {#s-k2p}?\n", "## Risks ? {#s-k2p}\n"],
    ["## Risks {#s-k2p}more\n", "## Risks more {#s-k2p}\n"],
  ])
    assert.equal(saveCodec("doc").prepare(typed, "## Risks {#s-k2p}\n"), saved);
  assert.equal(
    moveHeadingIdsToEnd(
      "---\ntitle: T\n---\n## A {#s-abc} b\n\nText {#s-zzz} x\n",
    ),
    "---\ntitle: T\n---\n## A b {#s-abc}\n\nText {#s-zzz} x\n",
    "front matter and body text stay",
  );
});

test("move to end: the heading's id in the head moves even when it is hand-written", () => {
  const head = "## Risks {#risks}\n";
  const typed = "## Risks {#risks} and mitigations\n";
  assert.equal(
    moveHeadingIdsToEnd(typed, head),
    "## Risks and mitigations {#risks}\n",
  );
  assert.equal(
    saveCodec("doc").prepare(typed, head),
    "## Risks and mitigations {#risks}\n",
  );
});

test("move to end: every unsafe case stays exactly as typed", () => {
  const head = "## Risks {#risks}\n\n## Other {#s-k2p}\n";
  const cases = [
    ["two tokens", "## A {#s-abc} b {#s-def} c\n"],
    ["an invalid id", "## A {#Bad id} b\n"],
    ["an invalid id (digit first)", "## A {#9abc} b\n"],
    ["another heading's id", "## A {#s-k2p} b\n\n## Other {#s-k2p}\n"],
    ["a hand-written id not in the head", "## A {#todo} b\n"],
    ["in a code span", "## A `{#s-abc}` b\n"],
    ["in a double-backtick code span", "## A ``x {#s-abc} y`` b\n"],
    ["after a backslash", "## A \\{#s-abc} b\n"],
    ["the same id in two headings", "## A {#s-abc} b\n\n## C {#s-abc} d\n"],
    [
      "written in a heading that has another id",
      "## A {#s-abc} b\n\n## C {#s-abc} d {#s-def}\n",
    ],
    [
      "written in a code span of another heading",
      "## A {#s-abc} b\n\n## C `{#s-abc}` d\n",
    ],
    ["a trailing id already", "## A {#s-abc} b {#s-def}\n"],
    ["a token in body text", "Text {#s-abc} more\n"],
    ["a setext heading over two lines", "A {#s-abc}\nb\n===\n"],
  ];
  for (const [name, typed] of cases) {
    assert.equal(moveHeadingIdsToEnd(typed, head), typed, name);
    assert.equal(moveHeadingIdsToEnd(typed), typed, `${name} (no head)`);
  }
  // A hand-written id from the head moves with its heading, renamed around it.
  assert.equal(
    moveHeadingIdsToEnd("## A {#todo} b\n", "## Todo {#todo}\n"),
    "## A b {#todo}\n",
  );
});
