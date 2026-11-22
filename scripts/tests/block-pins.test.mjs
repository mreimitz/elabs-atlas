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
function fakeTx({ pins = {}, heads = [] }) {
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
    async pin(revisionId, documentId, chosen) {
      calls.push(["pin", revisionId, documentId, chosen]);
    },
  };
  return { tx: { documentBlocks }, calls };
}
const D = "aaaaaaaa-0000-4000-8000-000000000001";
const E = "aaaaaaaa-0000-4000-8000-000000000002";
const event = (documentId, more) => ({
  documentId,
  kind: "doc",
  actorId: "aaaaaaaa-0000-4000-8000-0000000000ac",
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
        { actorId: "aaaaaaaa-0000-4000-8000-0000000000ac" },
      ],
      ["pin", "new", D, [pin(A, "a1-copy"), pin(B, "b1-copy")]],
    ],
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
