/**
 * DG-534: which earlier revisions a whiteboard save names (src/whiteboard/returned-things.ts): the
 * fewest heads of the session that declare what comes back, and no text read that the editor read.
 * The whole path, with the editor and the server's ID check: whiteboard-save-states.test.mjs.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { createReturnLedger, noteThings, thingsOf, MAX_RETURNED_FROM } = (
  await runnerImport(`${root}src/whiteboard/returned-things.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

/** A text no parser reads as a board: its things are known only because they were noted. */
let count = 0;
function noted(...ids) {
  const text = `: not a board ${(count += 1)}`;
  noteThings(text, new Set(ids.map((id) => `${id} object/sticky`)));
  return text;
}
const board = (...ids) =>
  `title: T\nwhiteboard: 1\nobjects: [${ids
    .map((id) => `{ id: ${id}, type: sticky }`)
    .join(", ")}]\n`;

test("H: no text the editor has read is read again, and a save that brings nothing back names nothing", () => {
  const ledger = createReturnLedger();
  ledger.reset();
  ledger.head("r1", noted("n1", "n2"));
  for (let save = 2; save < 40; save += 1) {
    const text = noted("n1", "n2", `n${save + 1}`);
    ledger.catchUp();
    assert.deepEqual(ledger.returnedFrom(text), []);
    ledger.head(`r${save}`, text);
  }
  ledger.head("r40", noted("n1"));
  // The things come from the notes: the texts themselves declare nothing.
  assert.deepEqual(ledger.returnedFrom(noted("n1", "n2")), ["r39"]);
  assert.deepEqual([...thingsOf(": never noted")], []);
});

test("the fewest heads cover what comes back, the same ones every time", () => {
  const ledger = createReturnLedger();
  ledger.head("r1", noted("a", "b", "c"));
  ledger.head("r2", noted("b", "c"));
  ledger.head("r3", noted("c", "d"));
  ledger.head("r4", noted("e"));
  const ask = (...ids) => ledger.returnedFrom(noted(...ids));
  assert.deepEqual(ask("a", "b", "c", "e"), ["r1"]);
  assert.deepEqual(ask("b", "c"), ["r2"]);
  assert.deepEqual(ask("c", "d"), ["r3"]);
  assert.deepEqual(ask("a", "b", "c", "d"), ["r1", "r3"]);
  assert.deepEqual(ask("d", "c", "b", "a"), ["r1", "r3"]);
  assert.deepEqual(ask("e", "new"), []);
  // Another document starts again.
  ledger.reset();
  assert.deepEqual(ask("a"), []);
  ledger.head("x1", noted("e"));
  assert.deepEqual(ask("a"), []);
});

test("more than the contract's limit names the first ones, so the server's refusal names what is left", () => {
  const ledger = createReturnLedger();
  const ids = Array.from({ length: 10 }, (_, i) => `n${i + 1}`);
  ids.forEach((id, i) => ledger.head(`r${i + 1}`, noted(id)));
  ledger.head("last", noted("z"));
  const named = ledger.returnedFrom(noted(...ids));
  assert.equal(MAX_RETURNED_FROM, 8);
  assert.deepEqual(
    named,
    ids.slice(0, 8).map((_, i) => `r${i + 1}`),
  );
});

test("a head no editor read is read once a save needs it; a recovered draft names its own revisions", () => {
  const ledger = createReturnLedger();
  ledger.reset(["r0", "base"]);
  ledger.head("theirs", board("n1"));
  assert.deepEqual(ledger.returnedFrom(board("n1")), []);
  assert.deepEqual(ledger.returnedFrom(board("n1", "n2")), ["r0", "base"]);
  ledger.head("mine", board("n1", "n2"));
  ledger.catchUp();
  ledger.head("deleted", board("n1"));
  assert.deepEqual(ledger.returnedFrom(board("n1", "n2")), ["mine"]);
});
