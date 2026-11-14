/**
 * The story outline's pure helpers (DG-293, groups fix round 2):
 * - `outlinePick`: a Shift pick takes the rows from the anchor to the row, a Cmd/Ctrl pick toggles
 *   one row, Shift+Arrow extends from the anchor (the same range pick on the neighbour), and
 *   an empty pick clears; a group row never joins a pick.
 * - `outlineMoveOperations`: the outline's Move earlier / Move later writes the bytes a map drop
 *   writes (the main line's continues follow), and moving back restores the original bytes.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const { outlinePick, outlineMoveOperations } = await server.ssrLoadModule(
  "/src/story-studio/studio-outline.tsx",
);
const { slotDrop } = await server.ssrLoadModule(
  "/src/story-studio/map-drop.ts",
);
const { readStudio } = await server.ssrLoadModule(
  "/src/story-studio/studio-model.ts",
);
const { applyStoryOperations } = await server.ssrLoadModule(
  "/src/spec/story-ops/story-ops.ts",
);

const MIXED = readFileSync(
  new URL("../../tests/fixtures/stories/minimal-mixed.md", import.meta.url),
  "utf8",
);

const ROWS = ["a", ":group:route", "b", "c", "d", ":group:other", "e"];

test("a Shift pick takes every scene row from the anchor to the row, either way round, and skips group rows", () => {
  assert.deepEqual(outlinePick(ROWS, [], "a", "c", "range"), ["a", "b", "c"]);
  assert.deepEqual(outlinePick(ROWS, ["a"], "d", "b", "range"), [
    "b",
    "c",
    "d",
  ]);
  assert.deepEqual(outlinePick(ROWS, [], "c", "e", "range"), ["c", "d", "e"]);
});

test("a Shift pick without a usable anchor picks the row alone; on an unknown row it keeps the pick", () => {
  assert.deepEqual(outlinePick(ROWS, [], null, "c", "range"), ["c"]);
  assert.deepEqual(outlinePick(ROWS, ["b"], "gone", "c", "range"), ["c"]);
  assert.deepEqual(outlinePick(ROWS, ["a", "b"], "a", "nope", "range"), [
    "a",
    "b",
  ]);
});

test("Cmd/Ctrl toggles one row in or out and leaves the others", () => {
  assert.deepEqual(outlinePick(ROWS, ["a"], "a", "c", "toggle"), ["a", "c"]);
  assert.deepEqual(outlinePick(ROWS, ["a", "c", "d"], "a", "c", "toggle"), [
    "a",
    "d",
  ]);
  assert.deepEqual(outlinePick(ROWS, ["c"], "c", "c", "toggle"), []);
});

test("Shift+Arrow extends the pick from the anchor one scene row at a time, past a group row, and shrinks it back", () => {
  let pick = ["b"];
  const visible = ROWS.filter((r) => !r.startsWith(":group:"));
  // Shift+ArrowDown from b: the neighbour is the next scene row.
  pick = outlinePick(
    ROWS,
    pick,
    "b",
    visible[visible.indexOf("b") + 1],
    "range",
  );
  assert.deepEqual(pick, ["b", "c"]);
  pick = outlinePick(ROWS, pick, "b", "d", "range");
  assert.deepEqual(pick, ["b", "c", "d"]);
  // Shift+ArrowUp shrinks it back toward the anchor.
  pick = outlinePick(ROWS, pick, "b", "c", "range");
  assert.deepEqual(pick, ["b", "c"]);
  // Across the group row between a and b.
  assert.deepEqual(outlinePick(ROWS, ["b"], "b", "a", "range"), ["a", "b"]);
});

test("toggling the only picked row clears the pick", () => {
  assert.deepEqual(outlinePick(ROWS, ["b"], "b", "b", "toggle"), []);
});

test("the outline's Move earlier writes the bytes a map drop writes, and Move later puts the original bytes back", () => {
  const m = readStudio(MIXED);
  const drop = slotDrop(m, MIXED, "sc-demo", 1);
  assert.equal(drop.kind, "propose");
  const viaMap = applyStoryOperations(MIXED, drop.operations);
  assert.equal(viaMap.ok, true);
  // "The live app" is stop 3 (index 2); Move earlier is to index 1.
  const earlier = applyStoryOperations(
    MIXED,
    outlineMoveOperations(MIXED, "sc-demo", 1),
  );
  assert.equal(earlier.ok, true);
  assert.equal(earlier.text, viaMap.text);
  assert.notEqual(earlier.text, MIXED);
  // The plain move would leave the continues as they were; the main line followed instead.
  const plain = applyStoryOperations(MIXED, [
    { op: "moveStop", route: undefined, stop: "sc-demo", to: 1 },
  ]);
  if (plain.ok) assert.notEqual(plain.text, earlier.text);
  // Move later: back to index 2.
  const back = applyStoryOperations(
    earlier.text,
    outlineMoveOperations(earlier.text, "sc-demo", 2),
  );
  assert.equal(back.ok, true);
  assert.equal(back.text, MIXED);
});
