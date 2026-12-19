/**
 * DG-543: the words and stage rows of "Merge into another whiteboard…"
 * (src/managed/whiteboard-merge/merge-model.ts), and the guard of the merge responses
 * (merge-guards.ts): every row state, the blocker reasons and the exact answer shapes.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;

let model;
let guards;
before(async () => {
  model = await load("src/managed/whiteboard-merge/merge-model.ts");
  guards = await load("src/managed/whiteboard-merge/merge-guards.ts");
});

const states = (rows) => rows.map((row) => row.state);
const record = (status, done) => ({
  status,
  stages: ["transfer", "references", "check", "retire"].map((stage) => ({
    stage,
    state: done.includes(stage) ? "done" : "waiting",
  })),
});

test("before a record every row waits; the request marks the first running or failed", () => {
  assert.deepEqual(states(model.stageRows(null, "idle")), [
    "waiting",
    "waiting",
    "waiting",
    "waiting",
  ]);
  assert.deepEqual(states(model.stageRows(null, "running")), [
    "running",
    "waiting",
    "waiting",
    "waiting",
  ]);
  assert.deepEqual(states(model.stageRows(null, "failed")), [
    "failed",
    "waiting",
    "waiting",
    "waiting",
  ]);
  assert.deepEqual(
    model.stageRows(null, "idle").map((row) => row.label),
    ["Move content", "Update references", "Check", "Retire original"],
  );
});

test("a waiting merge needs attention on its first stage not done; done marks all done", () => {
  const waiting = record("waiting", ["transfer", "references"]);
  assert.deepEqual(states(model.stageRows(waiting, "idle")), [
    "done",
    "done",
    "attention",
    "waiting",
  ]);
  // Resume under way: the same row runs.
  assert.deepEqual(states(model.stageRows(waiting, "running")), [
    "done",
    "done",
    "running",
    "waiting",
  ]);
  assert.deepEqual(states(model.stageRows(record("done", []), "idle")), [
    "done",
    "done",
    "done",
    "done",
  ]);
});

test("the focus goes to the row now in front", () => {
  const before = model.stageRows(null, "running");
  const after = model.stageRows(
    record("waiting", ["transfer", "references"]),
    "idle",
  );
  assert.equal(model.changedRow(before, after), "check");
  assert.equal(model.changedRow(after, after), null);
});

test("summary, primary button, banner and toast words", () => {
  assert.equal(model.summaryLine(1, "Plan"), "1 item will move into Plan.");
  assert.equal(model.summaryLine(12, "Plan"), "12 items will move into Plan.");
  assert.equal(model.primaryLabel([]), "Merge");
  assert.equal(
    model.primaryLabel([{ type: "approval-pending" }]),
    "Merge and wait",
  );
  assert.equal(
    model.bannerText("source", "Plan"),
    "This whiteboard is being merged into Plan.",
  );
  assert.equal(
    model.bannerText("target", "Sketch"),
    "Content from Sketch was merged in. The original is not retired yet.",
  );
  assert.equal(
    model.doneToast("Sketch"),
    "Merge complete. Sketch was moved to the trash.",
  );
});

test("each blocker gives its reason; what cannot be opened is counted, never named", () => {
  assert.equal(
    model.blockerReason({ type: "approval-pending" }),
    "Waiting for approval",
  );
  assert.equal(
    model.blockerReason({ type: "cannot-edit" }),
    "You cannot edit this document",
  );
  assert.equal(
    model.blockerReason({ type: "unreadable", count: 1 }),
    "1 place you cannot open",
  );
  assert.equal(
    model.blockerReason({ type: "unreadable", count: 3 }),
    "3 places you cannot open",
  );
  assert.equal(model.blockerTitle({ type: "unreadable", count: 3 }), null);
  assert.equal(
    model.blockerTitle({ type: "cannot-edit", title: "Report" }),
    "Report",
  );
  for (const type of guards.MERGE_BLOCKER_TYPES)
    assert.ok(model.blockerReason({ type, count: 2 }).length > 0, type);
});

test("the board's saved text counts its objects", () => {
  const small = readFileSync(
    new URL("./fixtures/whiteboards/wb-small.yaml", import.meta.url),
    "utf8",
  );
  // wb-small holds 12 objects (DG-541 fixture, the delivery plan's cast).
  assert.equal(model.boardItemCount(small), 12);
  assert.equal(model.boardItemCount("not: [a board"), 0);
});

const ID = "11111111-1111-4111-8111-111111111111";
const ID2 = "22222222-2222-4222-8222-222222222222";
const merge = {
  id: ID,
  status: "waiting",
  sourceDocumentId: ID,
  targetDocumentId: ID2,
  frameId: "f1",
  stages: [{ stage: "transfer", state: "done" }],
  blockers: [{ type: "unreadable", count: 1 }],
  updated: [
    { documentId: ID2, kind: "doc", title: "Report", outcome: "updated" },
  ],
  mine: true,
  createdAt: "2026-12-19T10:00:00.000Z",
  updatedAt: "2026-12-19T10:00:01.000Z",
};

test("the guards read the exact answers and refuse anything else", () => {
  assert.deepEqual(guards.parseWhiteboardMerge(merge), merge);
  assert.throws(() => guards.parseWhiteboardMerge({ ...merge, extra: 1 }));
  assert.throws(() =>
    guards.parseWhiteboardMerge({ ...merge, status: "lost" }),
  );
  assert.deepEqual(guards.parseWhiteboardMergeList({ items: [merge] }), [
    merge,
  ]);
  const preview = {
    source: { id: ID, title: "Sketch" },
    target: { id: ID2, title: "Plan" },
    placeable: true,
    comments: 0,
    updates: [],
    stays: [{ documentId: ID2, kind: "doc", title: "Pinned" }],
    blockers: [],
    retireable: true,
    activeMergeId: null,
  };
  assert.deepEqual(guards.parseMergePreview(preview), preview);
  assert.throws(() =>
    guards.parseMergePreview({ ...preview, blockers: [{ type: "x" }] }),
  );
  assert.deepEqual(
    guards.parseMergedInto({
      documentId: ID2,
      scope: { type: "frame", id: "f1" },
    }),
    { documentId: ID2, scope: { type: "frame", id: "f1" } },
  );
  assert.throws(() =>
    guards.parseMergedInto({ documentId: ID2, scope: { path: 1 } }),
  );
});

test("an old link's spot reaches the address only as a scope the address can carry", () => {
  assert.equal(model.routeScope(undefined), null);
  assert.deepEqual(model.routeScope({ type: "frame", id: "f1" }), {
    type: "frame",
    id: "f1",
  });
  assert.deepEqual(model.routeScope({ type: "area", name: "Top" }), {
    type: "area",
    name: "Top",
  });
  assert.deepEqual(
    model.routeScope({ type: "rect", rect: { x: 1, y: 2, w: 3, h: 4 } }),
    { type: "rect", rect: { x: 1, y: 2, w: 3, h: 4 } },
  );
  // The whole board and a set of steps open the board without a spot.
  assert.equal(model.routeScope({ type: "board" }), null);
  assert.equal(model.routeScope({ type: "steps", ids: ["s1"] }), null);
  assert.equal(model.routeScope({ type: "rect", rect: { x: 1 } }), null);
  assert.equal(model.routeScope({ type: "object" }), null);
});
