/**
 * DG-543 J1: the pure part of a whiteboard merge (server/managed/whiteboard-merge-plan.mjs). A
 * source whose IDs and geometry collide with the target's lands to the right of the target's
 * content inside one frame named after it; the target keeps every own ID and place; the ID map is
 * total for objects, frames, layouts, cells, areas and steps; scopes and consumer texts are
 * rewritten exactly where the source is named; the stage plan is in order with typed blockers.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  MERGE_BLOCKERS,
  MERGE_FRAME_PAD,
  MERGE_GAP,
  MERGE_STAGES,
  forwardBoardScope,
  forwardLinkScope,
  mergeBoards,
  mergeStages,
  moveAnchor,
  rewriteBoard,
  rewriteConsumer,
  rewriteDocument,
  rewriteStory,
} from "../../server/managed/whiteboard-merge-plan.mjs";
import { loadWhiteboard } from "../../src/spec/whiteboard-source.mjs";

const SOURCE_ID = "11111111-1111-4111-8111-111111111111";
const TARGET_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_ID = "33333333-3333-4333-8333-333333333333";

const board = (title, lines, { steps = [], areas = [] } = {}) =>
  [
    "whiteboard: 1",
    `title: ${title}`,
    "objects:",
    ...lines.map((line) => `  - ${line}`),
    ...(areas.length ? ["areas:", ...areas.map((line) => `  - ${line}`)] : []),
    ...(steps.length ? ["steps:", ...steps.map((line) => `  - ${line}`)] : []),
    "",
  ].join("\n");

/** wb-src: a layout, a picture, a group, an internal connector, 3 steps, colliding IDs. */
const SOURCE = board(
  "Ingest",
  [
    "{ id: a, type: shape, shape: rect, box: { x: 20, y: 40, w: 100, h: 60 } }",
    "{ id: b, type: shape, shape: rect, box: { x: 200, y: 40, w: 100, h: 60 } }",
    "{ id: g1, type: group, members: [a, b] }",
    "{ id: ab, type: connector, from: { object: a, anchor: right }, to: { object: b, anchor: left } }",
    "{ id: l1, type: layout, layout: grid, box: { x: 0, y: 140, w: 216, h: 100 }, columns: [1, 1], rows: [1], cells: [{ id: l1c1, column: 1, row: 1, members: [n2] }, { id: l1c2, column: 2, row: 1, members: [] }] }",
    "{ id: n2, type: sticky, box: { x: 0, y: 140, w: 100, h: 100 }, text: Cell }",
    "{ id: im1, type: image, media: old-media, box: { x: 300, y: 140, w: 100, h: 100 } }",
    "{ id: f1, type: frame, box: { x: -10, y: 0, w: 440, h: 260 }, members: [g1, l1], title: Inside }",
  ],
  {
    areas: ["{ id: ar1, name: Later, rect: { x: 0, y: 300, w: 200, h: 100 } }"],
    steps: [
      "{ id: st1, title: The frame, view: { frame: f1 } }",
      "{ id: st2, title: Later, view: { area: ar1 } }",
      "{ id: st3, title: A corner, view: { rect: { x: 0, y: 0, w: 50, h: 50 } } }",
    ],
  },
);

/** wb-dst: uses every source ID, overlaps the source's geometry, has an area named alike. */
const TARGET = board(
  "Platform",
  [
    ...["a", "b", "g1", "ab", "l1", "n2", "im1", "f1"].map(
      (id, index) =>
        `{ id: ${id}, type: sticky, box: { x: ${index * 120}, y: 0, w: 100, h: 100 } }`,
    ),
    "{ id: l1c1, type: shape, shape: rect, box: { x: 0, y: 200, w: 50, h: 50 } }",
  ],
  {
    areas: ["{ id: ar1, name: Later, rect: { x: 0, y: 400, w: 100, h: 100 } }"],
    steps: ["{ id: st1, title: Own, view: { objects: [a] } }"],
  },
);

const read = (text) => {
  const { board: loaded, diagnostics } = loadWhiteboard(text);
  assert.deepEqual(diagnostics, []);
  return loaded;
};
const byId = (loaded, id) => loaded.objects.find((o) => o.id === id);

test("J1: the source lands right of the target's content in one frame; the target keeps every own ID and place", () => {
  const before = read(TARGET);
  const merged = mergeBoards(SOURCE, TARGET, {
    title: "Ingest",
    media: { "old-media": "new-media" },
  });
  assert.equal(merged.ok, true, merged.detail);
  const after = read(merged.text);

  // The target's own objects, areas and steps are untouched and first.
  for (const object of before.objects)
    assert.deepEqual(byId(after, object.id), object, object.id);
  assert.deepEqual(after.steps[0].id, "st1");
  assert.equal(after.steps[0].title, "Own");
  assert.equal(after.areas[0].name, "Later");

  // The frame: titled after the source, right of the target's content by the gap, top aligned.
  const frame = byId(after, merged.frameId);
  assert.equal(frame.type, "frame");
  assert.equal(frame.title, "Ingest");
  const right = Math.max(...before.objects.map((o) => o.box.x + o.box.w));
  assert.equal(frame.box.x, right + MERGE_GAP);
  assert.equal(frame.box.y, 0);
  // Its members are the imported top-level objects: the source frame, the free picture, the connector.
  const ids = merged.map.ids;
  assert.deepEqual(new Set(frame.members), new Set([ids.f1, ids.im1, ids.ab]));

  // One exact offset: the content's box starts one pad inside the frame.
  const { dx, dy } = merged.offset;
  assert.equal(dx, frame.box.x + MERGE_FRAME_PAD - -10);
  assert.equal(dy, frame.box.y + MERGE_FRAME_PAD - 0);
  assert.deepEqual(byId(after, ids.a).box, {
    x: 20 + dx,
    y: 40 + dy,
    w: 100,
    h: 60,
  });
  assert.deepEqual(byId(after, ids.f1).box, {
    x: -10 + dx,
    y: dy,
    w: 440,
    h: 260,
  });
});

test("J1: the ID map is total for objects, frames, layouts, cells, areas and steps, and every new ID is new", () => {
  const merged = mergeBoards(SOURCE, TARGET, { title: "Ingest" });
  assert.equal(merged.ok, true, merged.detail);
  const { ids, areas } = merged.map;
  const sourceIds = [
    "a",
    "b",
    "g1",
    "ab",
    "l1",
    "l1c1",
    "l1c2",
    "n2",
    "im1",
    "f1",
    "ar1",
    "st1",
    "st2",
    "st3",
  ];
  assert.deepEqual(Object.keys(ids).sort(), [...sourceIds].sort());
  const before = read(TARGET);
  const own = new Set([
    ...before.objects.map((o) => o.id),
    ...before.areas.map((a) => a.id),
    ...before.steps.map((s) => s.id),
  ]);
  const values = Object.values(ids);
  assert.equal(new Set(values).size, values.length, "every new ID is distinct");
  for (const id of values) assert.equal(own.has(id), false, `${id} is new`);
  assert.equal(own.has(merged.frameId), false);
  // An area name the target already has gets the source's title.
  assert.deepEqual(areas, { Later: "Later (Ingest)" });
});

test("J1: groups, layouts, connectors, pictures and steps name the new IDs", () => {
  const merged = mergeBoards(SOURCE, TARGET, {
    title: "Ingest",
    media: { "old-media": "new-media" },
  });
  const after = read(merged.text);
  const { ids } = merged.map;
  const { dx, dy } = merged.offset;
  assert.deepEqual(byId(after, ids.g1).members, [ids.a, ids.b]);
  const connector = byId(after, ids.ab);
  assert.equal(connector.from.object, ids.a);
  assert.equal(connector.to.object, ids.b);
  const layout = byId(after, ids.l1);
  assert.deepEqual(
    layout.cells.map((c) => [c.id, c.members]),
    [
      [ids.l1c1, [ids.n2]],
      [ids.l1c2, []],
    ],
  );
  assert.equal(byId(after, ids.im1).media, "new-media");
  assert.deepEqual(byId(after, ids.f1).members, [ids.g1, ids.l1]);
  const area = after.areas.find((a) => a.id === ids.ar1);
  assert.deepEqual(area.rect, { x: dx, y: 300 + dy, w: 200, h: 100 });
  const steps = after.steps.slice(1);
  assert.deepEqual(
    steps.map((s) => [s.id, s.title, s.view]),
    [
      [ids.st1, "The frame", { frame: ids.f1 }],
      [ids.st2, "Later", { area: ids.ar1 }],
      [ids.st3, "A corner", { rect: { x: dx, y: dy, w: 50, h: 50 } }],
    ],
  );
});

test("J1: into an empty board the source keeps its place inside the frame", () => {
  const empty = "whiteboard: 1\ntitle: Empty\nobjects: []\n";
  const merged = mergeBoards(SOURCE, empty, { title: "Ingest" });
  assert.equal(merged.ok, true, merged.detail);
  assert.deepEqual(merged.offset, { dx: 0, dy: 0 });
  const after = read(merged.text);
  assert.deepEqual(byId(after, merged.map.ids.a).box, {
    x: 20,
    y: 40,
    w: 100,
    h: 60,
  });
});

test("J1: an empty source becomes an empty frame", () => {
  const merged = mergeBoards(
    "whiteboard: 1\ntitle: Nothing\nobjects: []\n",
    TARGET,
    { title: "Nothing" },
  );
  assert.equal(merged.ok, true, merged.detail);
  const frame = byId(read(merged.text), merged.frameId);
  assert.deepEqual(frame.members, []);
  assert.deepEqual(merged.map.ids, {});
});

test("J1: a board that is not readable is refused, nothing is written", () => {
  const merged = mergeBoards("not: a board\n", TARGET, { title: "X" });
  assert.equal(merged.ok, false);
  assert.equal(merged.reason, "invalid");
});

const PLAN = {
  frameId: "f9",
  map: {
    ids: { f1: "f12", a: "s30", st1: "st7", st3: "st9" },
    areas: { Later: "Later (Ingest)" },
  },
  offset: { dx: 1000, dy: 40 },
};

test("J1: scopes forward to the same part on the target", () => {
  assert.deepEqual(forwardBoardScope(null, PLAN), { type: "frame", id: "f9" });
  assert.deepEqual(forwardBoardScope({ type: "frame", id: "f1" }, PLAN), {
    type: "frame",
    id: "f12",
  });
  assert.deepEqual(forwardBoardScope({ type: "frame", id: "gone" }, PLAN), {
    type: "frame",
    id: "f9",
  });
  assert.deepEqual(forwardBoardScope({ type: "area", name: "Later" }, PLAN), {
    type: "area",
    name: "Later (Ingest)",
  });
  assert.deepEqual(
    forwardBoardScope({ type: "rect", rect: { x: 1, y: 2, w: 3, h: 4 } }, PLAN),
    { type: "rect", rect: { x: 1001, y: 42, w: 3, h: 4 } },
  );
  assert.deepEqual(
    forwardBoardScope({ type: "steps", ids: ["st1", "st3"] }, PLAN),
    { type: "steps", ids: ["st7", "st9"] },
  );
  assert.deepEqual(forwardLinkScope({ type: "board" }, PLAN), {
    type: "frame",
    id: "f9",
  });
  assert.deepEqual(forwardLinkScope({ type: "object", id: "a" }, PLAN), {
    type: "object",
    id: "s30",
  });
  assert.deepEqual(forwardLinkScope({ type: "step", id: "st3" }, PLAN), {
    type: "step",
    id: "st9",
  });
});

test("J1: a document's figures of the source show the same part of the target; every other byte stays", () => {
  const text = [
    "# Plan",
    "",
    `::whiteboard{ref="ws/${SOURCE_ID}" caption="All of it"}`,
    "",
    `::whiteboard{ref="ws/${SOURCE_ID}" scope="frame:f1"}`,
    "",
    `::whiteboard{ref=ws/${SOURCE_ID} scope=rect:1,2,3,4}`,
    "",
    `::whiteboard{ref="ws/${SOURCE_ID}" scope="steps:st1,st3"}`,
    "",
    `::whiteboard{ref="ws/${OTHER_ID}" scope="frame:f1"}`,
    "",
  ].join("\n");
  const out = rewriteDocument(text, SOURCE_ID, TARGET_ID, PLAN);
  assert.equal(out.count, 4);
  assert.equal(
    out.text,
    [
      "# Plan",
      "",
      `::whiteboard{ref="ws/${TARGET_ID}" scope="frame:f9" caption="All of it"}`,
      "",
      `::whiteboard{ref="ws/${TARGET_ID}" scope="frame:f12"}`,
      "",
      `::whiteboard{ref=ws/${TARGET_ID} scope="rect:1001,42,3,4"}`,
      "",
      `::whiteboard{ref="ws/${TARGET_ID}" scope="steps:st7,st9"}`,
      "",
      `::whiteboard{ref="ws/${OTHER_ID}" scope="frame:f1"}`,
      "",
    ].join("\n"),
  );
  assert.deepEqual(rewriteDocument("# None\n", SOURCE_ID, TARGET_ID, PLAN), {
    text: "# None\n",
    count: 0,
  });
});

test("J1: a story's scenes and a board's placements of the source name the target", () => {
  const story = [
    "story: 1",
    "scenes:",
    `  - { id: s1, type: whiteboard, ref: ws/${SOURCE_ID} }`,
    `  - { id: s2, type: whiteboard, ref: "ws/${OTHER_ID}" }`,
    "",
  ].join("\n");
  const out = rewriteStory(story, SOURCE_ID, TARGET_ID);
  assert.equal(out.count, 1);
  assert.equal(out.text, story.replace(SOURCE_ID, TARGET_ID));

  const placing = board("Host", [
    `{ id: p1, type: placement, asset: "${SOURCE_ID}", box: { x: 0, y: 0, w: 200, h: 100 } }`,
  ]);
  const placed = rewriteBoard(placing, SOURCE_ID, TARGET_ID);
  assert.equal(placed.count, 1);
  assert.equal(placed.text, placing.replace(SOURCE_ID, TARGET_ID));
  assert.equal(
    rewriteConsumer("diagram", "x", SOURCE_ID, TARGET_ID, PLAN),
    null,
  );
});

test("J1: the stage plan is in order and every blocker is typed", () => {
  const plan = mergeStages({
    consumers: [
      { documentId: "d1", kind: "doc", title: "Whole", editable: true },
      { documentId: "d2", kind: "story", title: "Tour", editable: true },
      {
        documentId: "d3",
        kind: "doc",
        title: "Held",
        editable: true,
        approvalPending: true,
      },
      { documentId: "d4", kind: "doc", title: "Theirs", editable: false },
      { documentId: "d5", kind: "diagram", title: "Odd", editable: true },
    ],
    unreadable: 1,
  });
  assert.deepEqual(
    plan.stages.map((s) => s.stage),
    MERGE_STAGES,
  );
  assert.deepEqual(MERGE_STAGES, ["transfer", "references", "check", "retire"]);
  assert.deepEqual(
    plan.updates.map((u) => u.documentId),
    ["d1", "d2"],
  );
  assert.deepEqual(
    plan.blockers.map((b) => [b.type, b.documentId ?? b.count]),
    [
      ["approval-pending", "d3"],
      ["cannot-edit", "d4"],
      ["unsupported", "d5"],
      ["unreadable", 1],
    ],
  );
  for (const blocker of plan.blockers)
    assert.ok(MERGE_BLOCKERS.includes(blocker.type), blocker.type);
  assert.equal(plan.retireable, false);
  assert.equal(
    mergeStages({
      consumers: [
        { documentId: "d1", kind: "doc", title: "W", editable: true },
      ],
    }).retireable,
    true,
  );
});

test("J1: a document that shows the source only through one of its charts is unsupported, never rewritten", () => {
  const plan = mergeStages({
    consumers: [
      {
        documentId: "d6",
        kind: "doc",
        title: "Chart user",
        editable: false,
        unsupported: true,
      },
    ],
  });
  assert.deepEqual(plan.updates, []);
  assert.deepEqual(
    plan.blockers.map((b) => [b.type, b.documentId]),
    [["unsupported", "d6"]],
  );
  assert.equal(plan.retireable, false);
});

test("J7: a comment's anchor moves with what it is pinned to", () => {
  const plan = {
    frameId: "merged",
    offset: { dx: 100, dy: 20 },
    map: { ids: { a: "a-2", f: "f-2" }, areas: {} },
  };
  const box = { x: 1, y: 2, w: 3, h: 4 };
  const moved = { x: 101, y: 22, w: 3, h: 4 };
  assert.deepEqual(moveAnchor({ kind: "whiteboard", object: "a", box }, plan), {
    kind: "whiteboard",
    object: "a-2",
    box: moved,
  });
  assert.deepEqual(moveAnchor({ kind: "whiteboard", frame: "f" }, plan), {
    kind: "whiteboard",
    frame: "f-2",
  });
  assert.deepEqual(moveAnchor({ kind: "whiteboard", rect: box }, plan), {
    kind: "whiteboard",
    rect: moved,
  });
  // An object gone before the merge keeps its last place as an area.
  assert.deepEqual(
    moveAnchor({ kind: "whiteboard", object: "gone", box }, plan),
    { kind: "whiteboard", rect: moved },
  );
  // Without a place, or not a board anchor, it goes to the imported frame.
  for (const anchor of [
    { kind: "whiteboard", object: "gone" },
    { kind: "text", start: 1 },
    null,
  ])
    assert.deepEqual(moveAnchor(anchor, plan), {
      kind: "whiteboard",
      frame: "merged",
    });
});
