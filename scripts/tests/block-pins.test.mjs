import test from "node:test";
import assert from "node:assert/strict";
import {
  blockIdsOf,
  chooseBlockPins,
} from "../../server/managed/block-pins.mjs";
import {
  revisionHookNames,
  runAfterRevision,
} from "../../server/managed/revision-hooks.mjs";
import { BLOCK_LIMITS } from "../../server/managed/block-kinds.mjs";

// DG-165 part 8: read as a namespace, so this file loads on code without them.
const { pinnedBlockFacts, revisionBlockViews } =
  await import("../../server/managed/block-pins.mjs");

/**
 * DG-165: which block revision a document revision pins (block-pins.mjs):
 * the restored revision's pin first, else the live head, else the parent's
 * pin; one pin per distinct block in order of first use; none for a block
 * nobody pinned and that is not live. A revision built from a reviewed or
 * published one (`pinsFromRevisionId`) pins exactly what that one pinned,
 * filed into its own Blocks when it is of another document.
 */
const A = "0b7c2a7e-3f4d-4c3a-9a51-1f2e3d4c5b6a";
const B = "9d8c7b6a-5f4e-4d3c-8b2a-1a2b3c4d5e6f";
const C = "11111111-2222-4333-8444-555555555555";
const pin = (blockId, blockRevisionId) => ({ blockId, blockRevisionId });

test("the hook is registered as blocks.pins", () => {
  assert.ok(revisionHookNames().includes("blocks.pins"));
});

test("a save pins the live head, else keeps the parent's pin", () => {
  assert.deepEqual(
    chooseBlockPins({
      referenced: [A, B, C],
      heads: [pin(A, "a2")],
      carried: [],
      parent: [pin(A, "a1"), pin(B, "b1")],
    }),
    [pin(A, "a2"), pin(B, "b1")],
  );
});

test("a restore pins what the restored revision pinned, before the head", () => {
  assert.deepEqual(
    chooseBlockPins({
      referenced: [B, A],
      heads: [pin(A, "a3"), pin(B, "b3")],
      carried: [pin(A, "a1")],
      parent: [pin(B, "b2")],
    }),
    [pin(B, "b3"), pin(A, "a1")],
  );
});

test("the block ids of a body: distinct, in order of first use, only ::block", () => {
  const text = `# Guide\n\n::block{ref="blk/${B}"}\n\n::block{ref="blk/${A}"}\n\n::block{ref="blk/${B}"}\n\n::diagram{ref="ws/${C}"}\n`;
  assert.deepEqual(blockIdsOf(text), [B, A]);
  assert.deepEqual(blockIdsOf("# Guide\n\nNo blocks.\n"), []);
  // A malformed reference names no block.
  assert.deepEqual(blockIdsOf('::block{ref="blk/not-a-uuid"}\n'), []);
  assert.deepEqual(blockIdsOf(undefined), []);
});

test("at most maxBlocks distinct blocks are pinned", () => {
  const ids = Array.from(
    { length: BLOCK_LIMITS.maxBlocks + 3 },
    (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
  );
  const text = ids.map((id) => `::block{ref="blk/${id}"}`).join("\n\n");
  assert.deepEqual(blockIdsOf(text), ids.slice(0, BLOCK_LIMITS.maxBlocks));
});

test("a revision built from a reviewed one pins only what that one pinned", () => {
  // Neither a newer head (a block edited after review) nor the target's own
  // parent pin, and no block the reviewed revision did not pin.
  assert.deepEqual(
    chooseBlockPins({
      referenced: [B, A, C],
      heads: [pin(A, "a9"), pin(B, "b9"), pin(C, "c9")],
      carried: [],
      parent: [pin(C, "c1")],
      reviewed: [pin(A, "a1"), pin(B, "b1")],
    }),
    [pin(B, "b1"), pin(A, "a1")],
  );
  assert.deepEqual(
    chooseBlockPins({
      referenced: [A],
      heads: [pin(A, "a9")],
      carried: [],
      parent: [],
      reviewed: [],
    }),
    [],
  );
});

/** A stand-in transaction recording what the hook asks of the blocks repository. */
function fakeTx({ pins = {}, heads = [], definitions = [] }) {
  const calls = [];
  const documentBlocks = {
    async pins(revisionId) {
      calls.push(["pins", revisionId]);
      return pins[revisionId] ?? [];
    },
    async heads(documentId, ids) {
      calls.push(["heads", documentId, ids]);
      return heads;
    },
    async adopt(documentId, sources, options) {
      calls.push(["adopt", documentId, sources, options]);
      return sources.map((s) => pin(s.blockId, `${s.blockRevisionId}-copy`));
    },
    async rewriteViews(documentId, chosen, options) {
      calls.push(["rewriteViews", documentId, chosen, options]);
      return chosen.map((s) => pin(s.blockId, `${s.blockRevisionId}-view`));
    },
    async pin(revisionId, documentId, chosen) {
      calls.push(["pin", revisionId, documentId, chosen]);
    },
    async definitions(documentId, revisionIds) {
      calls.push(["definitions", documentId, revisionIds]);
      return definitions.filter((d) => revisionIds.includes(d.blockRevisionId));
    },
  };
  return { tx: { documentBlocks }, calls };
}
const D = "aaaaaaaa-0000-4000-8000-000000000001";
const E = "aaaaaaaa-0000-4000-8000-000000000002";
// DG-414: the write's own audit (content.mjs `insertRevision`), here by
// another person than the revision's actor, so the test sees which is used.
const AUDIT = Object.freeze({
  actorId: "aaaaaaaa-0000-4000-8000-0000000000ad",
  requestId: "req-approve",
});
const event = (documentId, more) => ({
  documentId,
  kind: "doc",
  actorId: "aaaaaaaa-0000-4000-8000-0000000000ac",
  audit: AUDIT,
  parentRevisionId: "parent",
  restoredFromRevisionId: null,
  revisionId: "new",
  sourceBytes: Buffer.from(
    `# Guide\n\n::block{ref="blk/${A}"}\n\n::block{ref="blk/${B}"}\n`,
  ),
  ...more,
});

test("the hook: a publication of the same document pins the reviewed revision's pins, not the live heads", async () => {
  const { tx, calls } = fakeTx({
    pins: {
      reviewed: [{ ...pin(A, "a1"), documentId: D }],
      parent: [{ ...pin(B, "b1"), documentId: D }],
    },
    heads: [pin(A, "a2"), pin(B, "b2")],
  });
  await runAfterRevision(tx, event(D, { pinsFromRevisionId: "reviewed" }));
  assert.deepEqual(calls.at(-1), ["pin", "new", D, [pin(A, "a1")]]);
  assert.equal(
    calls.some(([name]) => name === "heads" || name === "adopt"),
    false,
  );
});

test("the hook: a revision built from another document's revision files its blocks first", async () => {
  const { tx, calls } = fakeTx({
    pins: {
      reviewed: [
        { ...pin(A, "a1"), documentId: E },
        { ...pin(B, "b1"), documentId: E },
      ],
    },
    heads: [pin(A, "a2")],
  });
  await runAfterRevision(tx, event(D, { pinsFromRevisionId: "reviewed" }));
  assert.deepEqual(
    calls.filter(([name]) => name !== "pins"),
    [
      [
        "adopt",
        D,
        [pin(A, "a1"), pin(B, "b1")],
        {
          actorId: "aaaaaaaa-0000-4000-8000-0000000000ac",
          refIds: null,
          audit: AUDIT,
        },
      ],
      ["pin", "new", D, [pin(A, "a1-copy"), pin(B, "b1-copy")]],
    ],
  );
});

test("the hook: a publication that rewrote the text's ws/ ids files its blocks with the same ids switched", async () => {
  const { tx, calls } = fakeTx({
    pins: { reviewed: [{ ...pin(A, "a1"), documentId: E }] },
  });
  const refIds = Object.freeze({ [E]: D });
  await runAfterRevision(
    tx,
    event(D, { pinsFromRevisionId: "reviewed", pinsRefIds: refIds }),
  );
  const adopted = calls.find(([name]) => name === "adopt");
  assert.deepEqual(adopted[3], {
    actorId: "aaaaaaaa-0000-4000-8000-0000000000ac",
    refIds,
    audit: AUDIT,
  });
});

test("the hook: the same document's revision whose ws/ ids were rewritten rewrites its diagram views, never adopting", async () => {
  const { tx, calls } = fakeTx({
    pins: { reviewed: [{ ...pin(A, "a1"), documentId: D }] },
  });
  const refIds = Object.freeze({ [E]: C });
  await runAfterRevision(
    tx,
    event(D, { pinsFromRevisionId: "reviewed", pinsRefIds: refIds }),
  );
  assert.deepEqual(
    calls.filter(([name]) => name !== "pins"),
    [
      ["rewriteViews", D, [pin(A, "a1")], { refIds }],
      ["pin", "new", D, [pin(A, "a1-view")]],
    ],
  );
  // Without a rewrite, the reviewed pins as they are.
  const plain = fakeTx({
    pins: { reviewed: [{ ...pin(A, "a1"), documentId: D }] },
  });
  await runAfterRevision(
    plain.tx,
    event(D, { pinsFromRevisionId: "reviewed", pinsRefIds: null }),
  );
  assert.deepEqual(plain.calls.at(-1), ["pin", "new", D, [pin(A, "a1")]]);
  assert.equal(
    plain.calls.some(([name]) => name === "rewriteViews"),
    false,
  );
});

test("the hook: an ordinary save still pins the live heads", async () => {
  const { tx, calls } = fakeTx({ heads: [pin(A, "a2"), pin(B, "b2")] });
  await runAfterRevision(tx, event(D, { pinsFromRevisionId: null }));
  assert.deepEqual(calls.at(-1), [
    "pin",
    "new",
    D,
    [pin(A, "a2"), pin(B, "b2")],
  ]);
});

const T1 = "cccccccc-0000-4000-8000-000000000001";
const T2 = "cccccccc-0000-4000-8000-000000000002";
const view = (blockRevisionId, target) => ({
  blockRevisionId,
  kind: "diagram-view",
  definition: `ref: ws/${target}\n`,
});

test("pinnedBlockFacts: the documents the pinned diagram views draw, in order of first use", async () => {
  assert.equal(typeof pinnedBlockFacts, "function");
  const { tx } = fakeTx({
    heads: [pin(B, "b2"), pin(A, "a2")],
    definitions: [
      view("a2", T1),
      view("b2", T2),
      { blockRevisionId: "c2", kind: "hero", definition: "title: Hi\n" },
    ],
  });
  const facts = await pinnedBlockFacts(tx, {
    documentId: D,
    text: `::block{ref="blk/${B}"}\n\n::block{ref="blk/${A}"}\n`,
    parentRevisionId: null,
  });
  assert.deepEqual(facts, {
    imageIds: [],
    viewTargets: [
      { blockId: B, blockRevisionId: "b2", documentId: T2 },
      { blockId: A, blockRevisionId: "a2", documentId: T1 },
    ],
  });
});

test("pinnedBlockFacts: an invalid view, another kind or no ::block names no target", async () => {
  assert.equal(typeof pinnedBlockFacts, "function");
  const { tx, calls } = fakeTx({
    heads: [pin(A, "a2"), pin(B, "b2")],
    definitions: [
      { blockRevisionId: "a2", kind: "diagram-view", definition: "lens: x\n" },
      { blockRevisionId: "b2", kind: "hero", definition: "title: Hi\n" },
    ],
  });
  assert.deepEqual(
    (
      await pinnedBlockFacts(tx, {
        documentId: D,
        text: `::block{ref="blk/${A}"}\n::block{ref="blk/${B}"}\n`,
        parentRevisionId: null,
      })
    ).viewTargets,
    [],
  );
  calls.length = 0;
  assert.deepEqual(
    await pinnedBlockFacts(tx, {
      documentId: D,
      text: "# No blocks\n",
      parentRevisionId: null,
    }),
    { imageIds: [], viewTargets: [] },
  );
  assert.deepEqual(calls, []);
});

test("revisionBlockViews: what a stored revision pinned, not the live head", async () => {
  assert.equal(typeof revisionBlockViews, "function");
  const { tx } = fakeTx({
    pins: {
      stored: [
        { ...pin(A, "a1"), documentId: D },
        { ...pin(B, "b1"), documentId: D },
      ],
    },
    heads: [pin(A, "a9"), pin(B, "b9")],
    definitions: [view("a1", T1), view("b1", T2), view("a9", T2)],
  });
  assert.deepEqual(
    await revisionBlockViews(tx, {
      revisionId: "stored",
      text: `::block{ref="blk/${B}"}\n::block{ref="blk/${A}"}\n`,
    }),
    [
      { blockId: B, blockRevisionId: "b1", documentId: T2 },
      { blockId: A, blockRevisionId: "a1", documentId: T1 },
    ],
  );
  assert.deepEqual(
    await revisionBlockViews({}, { revisionId: "x", text: "::block" }),
    [],
  );
  assert.deepEqual(
    await revisionBlockViews(tx, {
      revisionId: "none",
      text: `::block{ref="blk/${A}"}\n`,
    }),
    [],
  );
});
