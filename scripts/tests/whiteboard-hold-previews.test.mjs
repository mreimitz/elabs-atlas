// DG-532 S3: `whiteboard-timing.mjs --hold-previews <n>` holds the preview reads of the board's
// first n placements unresolved. Its argument parsing and the choice of held reads, without a
// browser.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  fixtureBoard,
  heldAssets,
  isHeldPreviewRead,
  parseHoldPreviews,
  withUuidAssets,
} from "./helpers/whiteboard-hold-previews.mjs";
import { whiteboardYaml } from "./fixtures/whiteboard-boards.mjs";
import { loadWhiteboard } from "../../src/spec/whiteboard-source.mjs";

test("--hold-previews takes a whole number, 0 or more", () => {
  assert.equal(parseHoldPreviews("0"), 0);
  assert.equal(parseHoldPreviews("20"), 20);
  for (const bad of ["", "-1", "2.5", "twenty", "1e400"])
    assert.throws(() => parseHoldPreviews(bad), /--hold-previews/, bad);
});

test("the representative board's 20 placements are held, each asset once", () => {
  const board = fixtureBoard("representative-v2");
  const held = heldAssets(board, 20);
  assert.equal(held.size, 20);
  const placements = board.objects.filter((o) => o.type === "placement");
  assert.equal(placements.length, 20);
  for (const p of placements) assert.ok(held.has(p.asset), p.asset);
  // Fewer than asked for is refused, never a silent partial hold.
  assert.throws(() => heldAssets(board, 21), /only 20 placements/);
  assert.throws(() => heldAssets(fixtureBoard("wb-small"), 1), /only 0/);
  // The first n in board order.
  assert.deepEqual(
    [...heldAssets(board, 2)],
    [placements[0].asset, placements[1].asset],
  );
});

test("only the GET document read of a held asset is held", () => {
  const held = new Set(["asset-diagram-1", "a b"]);
  assert.ok(
    isHeldPreviewRead("GET", "/api/v1/documents/asset-diagram-1", held),
  );
  assert.ok(isHeldPreviewRead("GET", "/api/v1/documents/a%20b", held));
  assert.ok(
    !isHeldPreviewRead("POST", "/api/v1/documents/asset-diagram-1", held),
  );
  assert.ok(
    !isHeldPreviewRead("GET", "/api/v1/documents/asset-diagram-2", held),
  );
  assert.ok(
    !isHeldPreviewRead(
      "GET",
      "/api/v1/documents/asset-diagram-1/revisions",
      held,
    ),
  );
  assert.ok(!isHeldPreviewRead("GET", "/api/v1/documents", held));
});

test("the held board's assets are UUIDs the client sends; the board still loads", () => {
  const UUID =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  const board = fixtureBoard("representative-v2");
  const held = withUuidAssets(board);
  const placements = held.objects.filter((o) => o.type === "placement");
  assert.equal(placements.length, 20);
  for (const p of placements) assert.match(p.asset, UUID);
  assert.equal(new Set(placements.map((p) => p.asset)).size, 20);
  // Everything but the asset IDs is the fixture.
  assert.deepEqual(
    held.objects.map((o) => (o.type === "placement" ? { ...o, asset: "" } : o)),
    board.objects.map((o) =>
      o.type === "placement" ? { ...o, asset: "" } : o,
    ),
  );
  assert.deepEqual(loadWhiteboard(whiteboardYaml(held)).diagnostics, []);
  assert.equal(heldAssets(held, 20).size, 20);
});
