import assert from "node:assert/strict";
import test from "node:test";
import {
  WHITEBOARD_OPERATIONS_MAX,
  applyWhiteboardOperations,
  pictureAlt,
  placedSource,
  placementSize,
  unnamedPicture,
} from "../../server/managed/whiteboard-operations.mjs";
import { addLayout, fillCell } from "../../src/spec/whiteboard-layout-edit.mjs";
import { loadWhiteboard } from "../../src/spec/whiteboard-source.mjs";

// DG-533 (MCP slice): structured board changes edit the text in place.
const BOARD = `title: Review
whiteboard: 1
# the team's notes
objects:
  - id: n1 # first note
    type: sticky
    box: { x: 0, y: 0, w: 160, h: 120 }
    text: One
  - id: n2
    type: sticky
    box: { x: 200, y: 0, w: 160, h: 120 }
    text: Two
`;

test("add, update, remove and reorder change only what they name and keep comments", () => {
  const result = applyWhiteboardOperations(BOARD, [
    {
      op: "add",
      list: "objects",
      item: {
        id: "n3",
        type: "sticky",
        box: { x: 400, y: 0, w: 160, h: 120 },
        text: "Three",
      },
    },
    { op: "update", id: "n2", set: { text: "Two, changed" } },
    { op: "reorder", id: "n3", index: 0 },
    { op: "remove", id: "n1" },
  ]);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.match(result.text, /# the team's notes/);
  const { board, diagnostics } = loadWhiteboard(result.text);
  assert.deepEqual(
    diagnostics.filter((d) => d.severity === "error"),
    [],
  );
  assert.deepEqual(
    board.objects.map((o) => [o.id, o.text]),
    [
      ["n3", "Three"],
      ["n2", "Two, changed"],
    ],
  );
});

test("the first operation that cannot be applied refuses the whole list, by index and reason", () => {
  const cases = [
    [[{ op: "paint" }], "unknown-op"],
    [[{ op: "remove", id: "nope" }], "not-found"],
    [
      [{ op: "add", list: "objects", item: { id: "n1", type: "sticky" } }],
      "duplicate-id",
    ],
    [[{ op: "update", id: "n1", set: { type: "shape" } }], "bad-argument"],
    [[{ op: "reorder", id: "n1", index: 9 }], "bad-argument"],
  ];
  for (const [operations, reason] of cases) {
    const result = applyWhiteboardOperations(BOARD, [
      { op: "update", id: "n2", set: { text: "kept?" } },
      ...operations,
    ]);
    assert.equal(result.ok, false);
    assert.equal(result.index, 1, reason);
    assert.equal(result.reason, reason);
    assert.match(result.message, /^Operation 1: /);
  }
  const tooMany = Array.from({ length: WHITEBOARD_OPERATIONS_MAX + 1 }, () => ({
    op: "remove",
    id: "n1",
  }));
  assert.equal(applyWhiteboardOperations(BOARD, tooMany).ok, false);
  assert.equal(
    applyWhiteboardOperations("objects: [", [{ op: "x" }]).reason,
    "unreadable",
  );
});

// DG-534 (MCP slice): the typed operations run the browser editor's edit commands
// (src/spec/whiteboard-edit.mjs), so MCP and the browser store the same board.
const edit = await import("../../src/spec/whiteboard-edit.mjs");

test("DG-534: typed operations store what the browser's edit commands store, refs naming the new objects", () => {
  const ops = [
    {
      op: "insert",
      type: "sticky",
      box: { x: 0, y: 200, w: 160, h: 120 },
      text: "Three",
      style: { color: "note-2" },
      ref: "three",
    },
    {
      op: "connect",
      from: { object: "n1", anchor: "bottom" },
      to: "three",
      style: { arrow: "end" },
      ref: "link",
    },
    { op: "group", ids: ["n1", "three"], ref: "pair" },
    { op: "arrange", ids: ["n2"], to: "back" },
    {
      op: "frame",
      title: "Later",
      box: { x: 180, y: -20, w: 220, h: 180 },
      members: ["n2"],
      ref: "later",
    },
  ];
  const result = applyWhiteboardOperations(BOARD, ops);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(result.refs, {
    three: "n3",
    link: "c1",
    pair: "g1",
    later: "f1",
  });
  // The same edits through the shared commands, in order.
  let text = BOARD;
  const step = (r) => {
    assert.equal(r.ok, true, JSON.stringify(r));
    text = r.text;
  };
  step(
    edit.insertObjects(text, [
      {
        type: "sticky",
        box: { x: 0, y: 200, w: 160, h: 120 },
        text: "Three",
        color: "note-2",
      },
    ]),
  );
  step(
    edit.connect(text, {
      arrow: "end",
      from: { object: "n1", anchor: "bottom" },
      to: "n3",
    }),
  );
  step(edit.group(text, ["n1", "n3"]));
  step(edit.arrange(text, ["n2"], "back"));
  step(
    edit.frame(text, {
      title: "Later",
      box: { x: 180, y: -20, w: 220, h: 180 },
      members: ["n2"],
    }),
  );
  assert.equal(result.text, text);
  const { board, diagnostics } = loadWhiteboard(result.text);
  assert.deepEqual(diagnostics, []);
  const byId = new Map(board.objects.map((o) => [o.id, o]));
  assert.deepEqual(byId.get("n3").box, { x: 0, y: 200, w: 160, h: 120 });
  // connect picks the facing anchor, as the browser does.
  assert.deepEqual(byId.get("c1").to, { object: "n3", anchor: "top" });
  assert.deepEqual(byId.get("g1").members, ["n1", "n3"]);
  assert.deepEqual(byId.get("f1").members, ["n2"]);
  // The comments the generic operations keep, the typed ones keep too.
  assert.match(result.text, /# the team's notes/);
  assert.match(result.text, /- id: n1 # first note/);
});

test("DG-534: a typed operation's new ID is never a retired one, nor one an earlier operation used", () => {
  const insert = {
    op: "insert",
    type: "sticky",
    box: { x: 0, y: 300, w: 80, h: 80 },
  };
  const fresh = applyWhiteboardOperations(BOARD, [{ ...insert, ref: "a" }]);
  assert.deepEqual(fresh.refs, { a: "n3" });
  const retired = applyWhiteboardOperations(BOARD, [{ ...insert, ref: "a" }], {
    avoidIds: ["n3", "n7"],
  });
  assert.equal(retired.ok, true, JSON.stringify(retired));
  assert.deepEqual(retired.refs, { a: "n8" });
  // A generic remove in the same call retires its ID too: the insert after it skips n2.
  const removed = applyWhiteboardOperations(BOARD, [
    { op: "remove", id: "n2" },
    { ...insert, ref: "a" },
  ]);
  assert.equal(removed.ok, true, JSON.stringify(removed));
  assert.deepEqual(removed.refs, { a: "n3" });
  assert.doesNotMatch(removed.text, /id: n2\b/);
});

test("DG-534: typed operations refuse what the browser refuses, and update locks", () => {
  const locked = applyWhiteboardOperations(BOARD, [
    { op: "update", id: "n2", set: { locked: true } },
  ]);
  assert.equal(locked.ok, true, JSON.stringify(locked));
  assert.equal(loadWhiteboard(locked.text).board.objects[1].locked, true);
  const cases = [
    [{ op: "arrange", ids: ["n2"], to: "front" }, "locked"],
    [{ op: "arrange", ids: ["n1"], to: "top" }, "bad-argument"],
    [
      { op: "insert", type: "frame", box: { x: 0, y: 0, w: 9, h: 9 } },
      "bad-argument",
    ],
    [
      {
        op: "insert",
        type: "sticky",
        box: { x: 0, y: 0, w: 9, h: 9 },
        id: "n9",
      },
      "bad-argument",
    ],
    [
      {
        op: "insert",
        type: "sticky",
        box: { x: 0, y: 0, w: 9, h: 9 },
        ref: "n1",
      },
      "duplicate-id",
    ],
    [{ op: "frame", id: "nope", title: "X" }, "not-found"],
    [{ op: "connect", from: "n1", to: "ghost" }, "not-found"],
  ];
  // A lock covers the box and the paint order; ungrouping a locked group is refused.
  const grouped = applyWhiteboardOperations(BOARD, [
    { op: "group", ids: ["n1", "n2"], ref: "g" },
    { op: "update", id: "g", set: { locked: true } },
  ]);
  assert.equal(
    grouped.ok,
    false,
    "refs name objects for typed operations only",
  );
  const lockedGroup = applyWhiteboardOperations(BOARD, [
    { op: "group", ids: ["n1", "n2"] },
    { op: "update", id: "g1", set: { locked: true } },
    { op: "ungroup", ids: ["g1"] },
  ]);
  assert.equal(lockedGroup.ok, false);
  assert.equal(lockedGroup.reason, "locked");
  assert.equal(lockedGroup.index, 2);
  for (const [op, reason] of cases) {
    const result = applyWhiteboardOperations(locked.text, [op]);
    assert.equal(result.ok, false, JSON.stringify(op));
    assert.equal(result.reason, reason, JSON.stringify([op, result]));
    assert.equal(result.index, 0);
  }
});

const STICKY = {
  op: "insert",
  type: "sticky",
  box: { x: 0, y: 300, w: 80, h: 80 },
};

test("DG-534: a ref is reserved for its call: no new ID and no added element takes it", () => {
  // The refs look like the next IDs: the IDs made skip them, a later operation's ref included.
  const result = applyWhiteboardOperations(BOARD, [
    { ...STICKY, text: "A", ref: "n4" },
    { ...STICKY, text: "B", ref: "n3" },
    { op: "arrange", ids: ["n3"], to: "back" },
  ]);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(result.refs, { n4: "n5", n3: "n6" });
  // `n3` means the object its ref named.
  assert.equal(loadWhiteboard(result.text).board.objects[0].text, "B");
  const item = {
    id: "new",
    type: "sticky",
    box: { x: 0, y: 0, w: 9, h: 9 },
  };
  const layout = {
    id: "l1",
    type: "layout",
    layout: "grid",
    box: { x: 0, y: 0, w: 90, h: 90 },
    cells: [{ id: "new" }],
  };
  for (const added of [item, layout]) {
    const refused = applyWhiteboardOperations(BOARD, [
      { ...STICKY, ref: "new" },
      { op: "add", list: "objects", item: added },
    ]);
    assert.equal(refused.ok, false, JSON.stringify(refused));
    assert.equal(refused.reason, "duplicate-id");
    assert.equal(refused.index, 1);
    assert.match(refused.message, /"new" is a ref of this call/);
  }
});

test("DG-534: style refuses the keys the operation's own arguments write, and __proto__", () => {
  const proto = JSON.parse('{"__proto__": {"color": "blue"}}');
  const shape = { ...STICKY, type: "shape" };
  const cases = [
    [{ ...STICKY, text: "Mine", style: { text: "Other" } }, "text"],
    [{ ...STICKY, style: { text: "Other" } }, "text"],
    [
      { ...shape, text: "Mine", style: { shape: "rect", label: "Other" } },
      "label",
    ],
    [{ ...STICKY, style: { id: "n9" } }, "id"],
    [{ ...STICKY, style: { type: "text" } }, "type"],
    [{ ...STICKY, style: { box: { x: 1, y: 1, w: 1, h: 1 } } }, "box"],
    [{ ...STICKY, style: proto }, "__proto__"],
    [{ op: "connect", from: "n1", to: "n2", style: { from: "n2" } }, "from"],
    [{ op: "connect", from: "n1", to: "n2", style: { to: "n1" } }, "to"],
    [{ op: "connect", from: "n1", to: "n2", style: { id: "c9" } }, "id"],
    [{ op: "connect", from: "n1", to: "n2", style: proto }, "__proto__"],
  ];
  for (const [op, key] of cases) {
    const result = applyWhiteboardOperations(BOARD, [op]);
    const told = JSON.stringify([op, result]);
    assert.equal(result.ok, false, told);
    assert.equal(result.reason, "bad-argument", told);
    assert.match(result.message, new RegExp(`\\b_*${key}\\b`), told);
    assert.match(result.message, /style/, told);
  }
  // The type's other keys still pass.
  const styled = applyWhiteboardOperations(BOARD, [
    { ...shape, text: "API", style: { shape: "rect" } },
  ]);
  assert.equal(styled.ok, true, JSON.stringify(styled));
  assert.equal(loadWhiteboard(styled.text).board.objects.at(-1).label, "API");
});

test("DG-534: a locked frame keeps its members; a frame may hold a locked object and a connector attach to one", () => {
  const box = { x: 0, y: 0, w: 900, h: 400 };
  const made = applyWhiteboardOperations(BOARD, [
    { op: "frame", title: "Kept", box, members: ["n1"] },
    { op: "update", id: "f1", set: { locked: true } },
    { op: "update", id: "n2", set: { locked: true } },
  ]);
  assert.equal(made.ok, true, JSON.stringify(made));
  const taken = applyWhiteboardOperations(made.text, [
    { op: "frame", title: "Other", box, members: ["n1"] },
  ]);
  assert.equal(taken.ok, false, JSON.stringify(taken));
  assert.equal(taken.reason, "locked");
  assert.match(taken.message, /"f1" is locked/);
  const allowed = applyWhiteboardOperations(made.text, [
    { op: "frame", title: "Other", box, members: ["n2"] },
    { op: "connect", from: "n1", to: "n2" },
  ]);
  assert.equal(allowed.ok, true, JSON.stringify(allowed));
  // The generic operations do not check locks, as before.
  const generic = applyWhiteboardOperations(made.text, [
    { op: "update", id: "n2", set: { text: "Changed" } },
    { op: "reorder", id: "n2", index: 0 },
    { op: "update", id: "f1", set: { members: [] } },
    { op: "remove", id: "n2" },
  ]);
  assert.equal(generic.ok, true, JSON.stringify(generic));
});

test("DG-534: insert takes no member out of a locked group or frame, by style, argument or layout cell", () => {
  const box = { x: 0, y: 0, w: 900, h: 400 };
  const made = applyWhiteboardOperations(BOARD, [
    { op: "group", ids: ["n1", "n2"], ref: "pair" },
    { op: "frame", title: "Kept", box, members: ["n1"] },
    { op: "update", id: "g1", set: { locked: true } },
    { op: "update", id: "f1", set: { locked: true } },
  ]);
  assert.equal(made.ok, true, JSON.stringify(made));
  const layout = { op: "insert", type: "layout", box };
  const cells = [{ id: "c1", box, members: ["n1"] }];
  for (const operation of [
    { ...layout, style: { layout: "grid", cells, members: ["n1"] } },
    { ...layout, style: { layout: "grid", cells }, members: ["n1"] },
    { op: "insert", type: "group", style: { members: ["n1", "n2"] } },
  ]) {
    const result = applyWhiteboardOperations(made.text, [operation]);
    assert.equal(result.ok, false, JSON.stringify(result));
    assert.equal(result.reason, "bad-argument");
  }
  // A cell is a membership of its own: the group and the frame still list the object.
  const placed = applyWhiteboardOperations(made.text, [
    { ...layout, style: { layout: "grid", cells } },
  ]);
  assert.equal(placed.ok, true, JSON.stringify(placed));
  const { objects } = loadWhiteboard(placed.text).board;
  const membersOf = (id) => objects.find((o) => o.id === id).members;
  assert.deepEqual(membersOf("g1"), ["n1", "n2"]);
  assert.deepEqual(membersOf("f1"), ["n1"]);
});

test("DG-534: an element's ID that came and went in the call is not given again, a layout cell's included", () => {
  const box = { x: 0, y: 400, w: 300, h: 200 };
  const cells = [{ id: "n5", box: { ...box, y: 0 }, members: [] }];
  const layout = { type: "layout", layout: "card-grid", box };
  const insert = { op: "insert", type: "sticky", box, ref: "late" };
  const empty = { ...layout, id: "l1", cells: [{ ...cells[0], id: "x1" }] };
  for (const [name, operations] of Object.entries({
    "an added layout": [
      { op: "add", list: "objects", item: { ...layout, id: "l1", cells } },
      { op: "remove", id: "l1" },
    ],
    "an update's cells": [
      { op: "add", list: "objects", item: empty },
      { op: "update", id: "l1", set: { cells } },
      { op: "remove", id: "l1" },
    ],
    "an inserted layout": [
      {
        op: "insert",
        type: "layout",
        box,
        style: { layout: "card-grid", cells },
      },
      { op: "remove", id: "l1" },
    ],
  })) {
    const result = applyWhiteboardOperations(BOARD, [...operations, insert]);
    assert.equal(result.ok, true, `${name}: ${JSON.stringify(result)}`);
    assert.deepEqual(result.refs, { late: "n6" }, name);
  }
});

test("DG-534: a generic operation after one that took the board past its size is refused, not failed", () => {
  const text = BOARD.replace("Two", "x".repeat(1_999_500));
  assert.deepEqual(loadWhiteboard(text).diagnostics, []);
  const result = applyWhiteboardOperations(text, [
    {
      op: "insert",
      type: "sticky",
      box: { x: 0, y: 0, w: 9, h: 9 },
      text: "y".repeat(1000),
    },
    { op: "update", id: "n1", set: { text: "One, changed" } },
  ]);
  assert.equal(result.ok, false);
  assert.equal(result.index, 1);
  assert.equal(result.reason, "invalid");
  assert.match(result.message, /the limit is 2,000,000 bytes/);
});

test("DG-534: a typed operation after a generic one that printed the board past its size says it is too large", () => {
  // Tight flow lists grow when the generic operation prints the board.
  const points = Array.from({ length: 180_000 }, () => "[1,2]").join(",");
  const text = `title: T\nwhiteboard: 1\nobjects:\n  - {id: n1, type: sticky, box: {x: 0, y: 0, w: 9, h: 9}, text: ${"x".repeat(800_000)}}\n  - {id: i1, type: ink, at: {x: 0, y: 0}, points: [${points}], width: 2}\n`;
  assert.ok(text.length < 2_000_000);
  const result = applyWhiteboardOperations(text, [
    { op: "update", id: "n1", set: { locked: true } },
    { op: "arrange", ids: ["i1"], to: "front" },
  ]);
  assert.equal(result.ok, false);
  assert.equal(result.index, 1);
  assert.equal(result.reason, "invalid");
  assert.match(
    result.message,
    /^Operation 1: The board is too large\. The source is [\d,]+ bytes; /,
  );
  assert.match(result.message, /the limit is 2,000,000 bytes/);
});

test("DG-534: frame with an id on a board whose objects are no list is refused, not failed", () => {
  for (const objects of ["{ a: 1 }", "word", "3"]) {
    const result = applyWhiteboardOperations(
      `title: B\nwhiteboard: 1\nobjects: ${objects}\n`,
      [{ op: "frame", id: "f1", title: "T" }],
    );
    assert.equal(result.ok, false);
    assert.equal(result.reason, "not-found", objects);
  }
});

const ASSET = "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30";

test("DG-537: place stores a live placement, with box as given or at with the kind's default size", () => {
  const box = { x: 10, y: 20, w: 300, h: 200 };
  const framed = `${BOARD}  - id: f1\n    type: frame\n    box: { x: 0, y: 0, w: 900, h: 900 }\n    members: [n1]\n`;
  const result = applyWhiteboardOperations(
    framed,
    [
      { op: "place", assetId: ASSET.toUpperCase(), box, ref: "tile" },
      { op: "place", assetId: ASSET, part: "opening", at: { x: -5, y: 7 } },
      { op: "place", assetId: ASSET, part: null, box, frameId: "f1" },
      { op: "connect", from: "n1", to: "tile" },
    ],
    { kinds: new Map([[ASSET, "story"]]) },
  );
  assert.equal(result.ok, true, JSON.stringify(result));
  const { board, diagnostics } = loadWhiteboard(result.text);
  assert.deepEqual(diagnostics, []);
  const placed = board.objects.filter((o) => o.type === "placement");
  const common = {
    type: "placement",
    asset: ASSET,
    part: null,
    resolution: "live",
    locked: false,
  };
  assert.deepEqual(
    placed.map(({ id: _id, ...rest }) => ({ ...rest })),
    [
      { ...common, box },
      { ...common, part: "opening", box: { x: -5, y: 7, w: 320, h: 200 } },
      { ...common, box },
    ],
  );
  assert.equal(result.refs.tile, placed[0].id);
  assert.deepEqual(board.objects.find((o) => o.id === "f1").members, [
    "n1",
    placed[2].id,
  ]);
});

test("DG-537: each kind has its default size; a kind without a preview is a card", () => {
  assert.deepEqual(
    ["diagram", "chart", "doc", "image", "story", "story-template", "toString"]
      .map(placementSize)
      .map(({ w, h }) => `${w}x${h}`),
    ["480x320", "720x480", "360x240", "480x360", "320x200", "280x96", "280x96"],
  );
});

test("DG-537: place refuses a wrong shape by index and reason, and a resolution that is neither live nor approved", () => {
  const box = { x: 0, y: 0, w: 10, h: 10 };
  for (const op of [
    { box },
    { assetId: "", box },
    { assetId: 7, box },
    { assetId: ASSET },
    { assetId: ASSET, box, at: { x: 0, y: 0 } },
    { assetId: ASSET, at: { x: 0 } },
    { assetId: ASSET, at: { x: 0, y: "1" } },
    { assetId: ASSET, at: { x: 0, y: 1, w: 5 } },
    { assetId: ASSET, part: 3, box },
    { assetId: ASSET, part: "", box },
    { assetId: ASSET, box, resolution: "pinned" },
    { assetId: ASSET, box, resolution: "" },
    { assetId: ASSET, box, resolution: null },
    { assetId: ASSET, box, resolution: ["approved"] },
  ]) {
    const result = applyWhiteboardOperations(BOARD, [
      { op: "remove", id: "n1" },
      { op: "place", ...op },
    ]);
    assert.deepEqual(
      [result.ok, result.index, result.op, result.reason],
      [false, 1, "place", "bad-argument"],
      JSON.stringify(op),
    );
  }
});

test("DG-537: placedSource names what a typed operation places; the generic add is not checked", () => {
  assert.deepEqual(placedSource({ op: "place", assetId: "a" }), {
    asset: "a",
    part: null,
    resolution: "live",
  });
  assert.deepEqual(
    placedSource({ op: "place", assetId: "a", resolution: "approved" }),
    { asset: "a", part: null, resolution: "approved" },
  );
  for (const resolution of ["live", "approved"])
    assert.deepEqual(
      placedSource({
        op: "insert",
        type: "placement",
        style: { asset: "a", part: "s", resolution },
      }),
      { asset: "a", part: "s", resolution },
    );
  for (const op of [
    null,
    { op: "place" },
    { op: "insert", type: "sticky", style: { asset: "a" } },
    { op: "insert", type: "placement" },
    { op: "add", list: "objects", item: { type: "placement", asset: "a" } },
  ])
    assert.equal(placedSource(op), null, JSON.stringify(op));
});

test("DG-537: place stores the resolution it names, and live without one", () => {
  const place = { op: "place", assetId: ASSET, at: { x: 0, y: 0 } };
  const result = applyWhiteboardOperations(BOARD, [
    place,
    { ...place, resolution: "live" },
    { ...place, resolution: "approved", part: "opening" },
  ]);
  assert.equal(result.ok, true, JSON.stringify(result));
  const { board, diagnostics } = loadWhiteboard(result.text);
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(
    board.objects
      .filter((o) => o.type === "placement")
      .map(({ part, resolution }) => [part, resolution]),
    [
      [null, "live"],
      [null, "live"],
      ["opening", "approved"],
    ],
  );
  assert.deepEqual(result.approvals, []);
});

test("DG-537: update changes a placement's resolution alone, keeps it when it is not set, and names each one set to approved", () => {
  const line = (id, rest) =>
    `  - { id: ${id}, type: placement, asset: ${ASSET}, ${rest}, box: { x: 0, y: 0, w: 10, h: 10 } } # kept\n`;
  const text =
    BOARD +
    line("p1", "part: opening, resolution: live") +
    line("p2", "resolution: approved");
  const update = (id, set) => ({ op: "update", id, set });
  const run = (...operations) => {
    const result = applyWhiteboardOperations(text, operations);
    assert.equal(result.ok, true, JSON.stringify(result));
    return result;
  };
  const approved = run(
    update("n1", { text: "Other" }),
    update("p1", { resolution: "approved" }),
  );
  assert.equal(
    approved.text.includes(line("p1", "part: opening, resolution: approved")),
    true,
    approved.text,
  );
  assert.deepEqual(approved.approvals, [
    {
      asset: ASSET,
      part: "opening",
      resolution: "approved",
      op: "update",
      index: 1,
    },
  ]);
  const live = run(update("p2", { resolution: "live" }));
  assert.equal(
    live.text,
    text.replace("resolution: approved", "resolution: live"),
  );
  assert.deepEqual(live.approvals, []);
  // Not set: kept, and nothing to check.
  const moved = run(update("p2", { box: { x: 5, y: 5, w: 10, h: 10 } }));
  const { board } = loadWhiteboard(moved.text);
  const p2 = board.objects.find((o) => o.id === "p2");
  assert.deepEqual([p2.resolution, p2.box.x], ["approved", 5]);
  assert.deepEqual(moved.approvals, []);
  // Another type has no version to show: the save refuses the key, no document is named.
  assert.deepEqual(run(update("n1", { resolution: "approved" })).approvals, []);
});

test("DG-537: approvals names each placement an update touched by what it shows after the last operation, with the last update that set it", () => {
  const second = "eeeeeeee-0000-4000-8000-00000000000e";
  const line = (id, rest) =>
    `  - { id: ${id}, type: placement, asset: ${ASSET}, ${rest}, box: { x: 0, y: 0, w: 10, h: 10 } }\n`;
  const text =
    BOARD +
    line("live", "part: opening, resolution: live") +
    line("done", "part: opening, resolution: approved");
  const update = (id, set) => ({ op: "update", id, set });
  const remove = (id) => ({ op: "remove", id });
  const approve = { resolution: "approved" };
  const move = { box: { x: 5, y: 5, w: 10, h: 10 } };
  const typed = { op: "arrange", ids: ["n1"], to: "front" };
  for (const [operations, expected] of [
    // One of the three keys alone, on a placement that is approved already.
    [[update("done", { asset: second })], [[second, "opening", 0]]],
    [[update("done", { part: "closing" })], [[ASSET, "closing", 0]]],
    [[update("done", { part: null })], [[ASSET, null, 0]]],
    [[update("done", approve)], [[ASSET, "opening", 0]]],
    // The final values and the last update that set one, in either order, over a typed
    // operation, a reorder and an update of another key.
    [
      [update("live", approve), update("live", { asset: second })],
      [[second, "opening", 1]],
    ],
    [
      [
        update("live", { asset: second }),
        typed,
        update("live", approve),
        update("live", { part: "closing" }),
        typed,
        update("live", move),
        { op: "reorder", id: "live", index: 0 },
      ],
      [[second, "closing", 3]],
    ],
    // Lowest index first, by the update that is named.
    [
      [
        update("done", { part: "closing" }),
        update("live", approve),
        update("done", { asset: second }),
      ],
      [
        [ASSET, "opening", 1],
        [second, "closing", 2],
      ],
    ],
    // Nothing is left to check: live again, removed, live all along, or only moved.
    [[update("live", approve), update("live", { resolution: "live" })], []],
    [[update("live", approve), remove("live")], []],
    [[update("done", { asset: second }), remove("done")], []],
    [[update("live", { asset: second, part: "closing" })], []],
    [[update("done", move)], []],
  ]) {
    const result = applyWhiteboardOperations(text, operations);
    const named = JSON.stringify(operations);
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.deepEqual(loadWhiteboard(result.text).diagnostics, [], named);
    assert.deepEqual(
      result.approvals,
      expected.map(([asset, part, index]) => ({
        asset,
        part,
        resolution: "approved",
        op: "update",
        index,
      })),
      named,
    );
  }
});

const PICTURE = "cccccccc-0000-4000-8000-00000000000c";
const OTHER = "dddddddd-0000-4000-8000-00000000000d";

test("DG-536: image adds a picture on top, with box as given or 480x360 at a point", () => {
  const box = { x: 10, y: 20, w: 300, h: 200 };
  const framed = `${BOARD}  - id: f1\n    type: frame\n    box: { x: 0, y: 0, w: 900, h: 900 }\n    members: [n1]\n`;
  const result = applyWhiteboardOperations(
    framed,
    [
      { op: "image", mediaId: PICTURE.toUpperCase(), box, ref: "shot" },
      { op: "image", mediaId: PICTURE, at: { x: -5, y: 7 }, frameId: "f1" },
      { op: "image", mediaId: OTHER, at: { x: 0, y: 0 }, alt: "The team" },
      { op: "connect", from: "n1", to: "shot" },
    ],
    {
      alts: new Map([[PICTURE, "Checkout"]]),
    },
  );
  assert.equal(result.ok, true, JSON.stringify(result));
  const { board, diagnostics } = loadWhiteboard(result.text);
  assert.deepEqual(diagnostics, []);
  const images = board.objects.filter((o) => o.type === "image");
  const common = { type: "image", media: PICTURE, alt: "Checkout" };
  assert.deepEqual(
    images.map(({ id: _id, locked: _locked, ...rest }) => ({ ...rest })),
    [
      { ...common, box },
      { ...common, box: { x: -5, y: 7, w: 480, h: 360 } },
      {
        ...common,
        media: OTHER,
        alt: "The team",
        box: { x: 0, y: 0, w: 480, h: 360 },
      },
    ],
  );
  assert.equal(result.refs.shot, images[0].id);
  assert.deepEqual(board.objects.find((o) => o.id === "f1").members, [
    "n1",
    images[1].id,
  ]);
});

test("DG-536: image with replace changes the picture only: ID, box, layer, comments and alt text stay", () => {
  const withImages = `${BOARD}  - id: im1 # the old shot
    type: image
    media: ${PICTURE}
    box: { x: 1, y: 2, w: 30, h: 40 }
    alt: Before
  - id: top
    type: sticky
    box: { x: 0, y: 0, w: 100, h: 100 }
    text: On top
`;
  const replaced = applyWhiteboardOperations(withImages, [
    { op: "image", mediaId: OTHER, replace: "im1" },
  ]);
  assert.equal(replaced.ok, true, JSON.stringify(replaced));
  assert.equal(replaced.text, withImages.replace(PICTURE, OTHER));
  assert.deepEqual(replaced.refs, {});
  const renamed = applyWhiteboardOperations(withImages, [
    { op: "image", mediaId: OTHER, replace: "im1", alt: "After" },
  ]);
  assert.equal(
    renamed.text,
    withImages.replace(PICTURE, OTHER).replace("Before", "After"),
  );
  // A ref of the same call names the object too.
  const chained = applyWhiteboardOperations(BOARD, [
    { op: "image", mediaId: PICTURE, at: { x: 0, y: 0 }, ref: "new" },
    { op: "image", mediaId: OTHER, replace: "new" },
  ]);
  assert.equal(chained.ok, true, JSON.stringify(chained));
  assert.deepEqual(
    loadWhiteboard(chained.text)
      .board.objects.filter((o) => o.type === "image")
      .map((o) => [o.id, o.media]),
    [[chained.refs.new, OTHER]],
  );
  for (const [text, replace, reason] of [
    [withImages, "n1", "wrong-type"],
    [withImages, "gone", "not-found"],
    [withImages, "not an ID", "bad-argument"],
    [
      withImages.replace("alt: Before", "alt: Before\n    locked: true"),
      "im1",
      "locked",
    ],
  ]) {
    const refused = applyWhiteboardOperations(text, [
      { op: "image", mediaId: OTHER, replace },
    ]);
    assert.deepEqual(
      [refused.ok, refused.index, refused.op, refused.reason],
      [false, 0, "image", reason],
      JSON.stringify(refused),
    );
  }
});

test("DG-536: image stores a crop as the browser does, in a box, in a cell and on a replaced picture", () => {
  const crop = { x: 0.25, y: 0, w: 0.5, h: 0.75 };
  const at = { x: 0, y: 0 };
  const box = { x: 0, y: 0, w: 200, h: 100 };
  const imagesIn = (result) => {
    assert.equal(result.ok, true, JSON.stringify(result));
    const { board, diagnostics } = loadWhiteboard(result.text);
    assert.deepEqual(diagnostics, []);
    return board.objects.filter((o) => o.type === "image");
  };
  const made = applyWhiteboardOperations(BOARD, [
    { op: "image", mediaId: PICTURE, box, crop },
    { op: "image", mediaId: PICTURE, box, crop: null },
    { op: "layout", preset: "grid", at: { x: 900, y: 0 }, ref: "grid" },
    {
      op: "image",
      mediaId: PICTURE,
      crop,
      cell: { layoutId: "grid", cellId: 1 },
    },
  ]);
  const images = imagesIn(made);
  assert.deepEqual(
    images.map((image) => image.crop && { ...image.crop }),
    [crop, undefined, crop],
  );
  assert.equal(made.text.match(/crop:/g).length, 2);
  // The old crop was a part of the old picture; a new one can come with the new picture.
  const [first, , last] = images;
  const replaced = applyWhiteboardOperations(made.text, [
    { op: "image", mediaId: OTHER, replace: first.id },
    { op: "image", mediaId: OTHER, replace: last.id, crop: { ...crop, x: 0 } },
  ]);
  assert.deepEqual(
    imagesIn(replaced).map(({ media, crop }) => [media, crop && { ...crop }]),
    [
      [OTHER, undefined],
      [PICTURE, undefined],
      [OTHER, { ...crop, x: 0 }],
    ],
  );
  // Crop and resize an image that is there: the generic update.
  const resized = applyWhiteboardOperations(made.text, [
    { op: "update", id: images[1].id, set: { crop, box } },
  ]);
  assert.deepEqual({ ...imagesIn(resized)[1].crop }, crop);
  for (const wrong of [{ x: 0.6, y: 0, w: 0.5, h: 1 }, { w: 1 }, "left"]) {
    const refused = applyWhiteboardOperations(BOARD, [
      { op: "image", mediaId: PICTURE, at, crop: wrong },
    ]);
    assert.deepEqual(
      [refused.ok, refused.index, refused.op, refused.reason],
      [false, 0, "image", "invalid"],
      JSON.stringify(refused),
    );
  }
});

test("DG-536 M12: stickies makes the notes the browser pastes, in order, and answers their boxes", async () => {
  const { insertObjects } = await import("../../src/spec/whiteboard-edit.mjs");
  const { splitStickies, stickyObjects } =
    await import("../../src/spec/whiteboard-stickies.mjs");
  const lines = Array.from({ length: 10 }, (_, i) => `Note ${i + 1}`);
  const text = `${lines.join("\n\n")}\n`;
  const at = { x: 1000, y: -40 };
  const made = applyWhiteboardOperations(BOARD, [{ op: "stickies", text, at }]);
  assert.equal(made.ok, true, JSON.stringify(made));
  const pasted = insertObjects(
    BOARD,
    stickyObjects(splitStickies(text).notes, at),
  );
  assert.equal(made.text, pasted.text);
  assert.deepEqual(made.preview, { ids: pasted.ids, lockedIds: [] });
  assert.equal(made.preview.ids.length, 10);

  // A table keeps its columns; `lines` takes the same text line by line; `columns` sets the grid.
  const boxesOf = (op) => {
    const result = applyWhiteboardOperations(BOARD, [
      { op: "stickies", at: { x: 0, y: 0 }, ...op },
    ]);
    assert.equal(result.ok, true, JSON.stringify(result));
    const { board } = loadWhiteboard(result.text);
    return result.preview.ids.map((id) => {
      const { text: words, box } = board.objects.find((o) => o.id === id);
      return [words, box.x, box.y];
    });
  };
  const table = "a\tb\nc\td";
  assert.deepEqual(boxesOf({ text: table }), [
    ["a", 0, 0],
    ["b", 176, 0],
    ["c", 0, 176],
    ["d", 176, 176],
  ]);
  assert.deepEqual(boxesOf({ text: table, split: "lines", columns: 1 }), [
    ["a\tb", 0, 0],
    ["c\td", 0, 176],
  ]);

  // In a frame, and refused where the text or the arguments are wrong.
  const framed = `${BOARD}  - id: f1\n    type: frame\n    box: { x: 0, y: 0, w: 900, h: 900 }\n    members: [n1]\n`;
  const inFrame = applyWhiteboardOperations(framed, [
    { op: "stickies", text: "x\ny", at: { x: 0, y: 0 }, frameId: "f1" },
  ]);
  assert.deepEqual(
    loadWhiteboard(inFrame.text).board.objects.find((o) => o.id === "f1")
      .members,
    ["n1", ...inFrame.preview.ids],
  );
  for (const [op, reason, pattern] of [
    [{ text: "a" }, "bad-argument", /top-left/],
    [{ text: "a", at: { x: 1 } }, "bad-argument", /top-left/],
    [{ text: 7, at }, "bad-argument", /text/],
    [{ text: " \n", at }, "bad-argument", /no words/],
    [{ text: "a", at, split: "words" }, "bad-argument", /lines, cells/],
    [{ text: "a", at, columns: 0 }, "bad-argument", /columns/],
    [{ text: "a", at, box: { x: 0, y: 0, w: 1, h: 1 } }, "bad-argument", /box/],
    [{ text: "a\n".repeat(101), at }, "invalid", /at most 100 .* 101/],
  ]) {
    const refused = applyWhiteboardOperations(BOARD, [
      { op: "stickies", ...op },
    ]);
    assert.deepEqual(
      [refused.ok, refused.op, refused.reason],
      [false, "stickies", reason],
      JSON.stringify([op, refused]),
    );
    assert.match(refused.message, pattern);
  }
});

test("DG-536: image refuses a wrong shape by index and reason", () => {
  const box = { x: 0, y: 0, w: 10, h: 10 };
  const at = { x: 0, y: 0 };
  for (const op of [
    { box },
    { mediaId: "", box },
    { mediaId: 7, box },
    { mediaId: "asset-1", box },
    { mediaId: `${PICTURE}0`, box },
    { mediaId: PICTURE },
    { mediaId: PICTURE, box, at },
    { mediaId: PICTURE, at: { x: 0 } },
    { mediaId: PICTURE, box, alt: 3 },
    { mediaId: PICTURE, box, alt: null },
    { mediaId: PICTURE, box, split: "lines" },
    { mediaId: PICTURE, box, replace: "n1" },
    { mediaId: PICTURE, at, replace: "n1" },
    { mediaId: PICTURE, frameId: "f1", replace: "n1" },
    { mediaId: PICTURE, ref: "r1", replace: "n1" },
  ]) {
    const result = applyWhiteboardOperations(BOARD, [
      { op: "remove", id: "n2" },
      { op: "image", ...op },
    ]);
    assert.deepEqual(
      [result.ok, result.index, result.op, result.reason],
      [false, 1, "image", "bad-argument"],
      JSON.stringify(op),
    );
  }
});

test("DG-536: a new image object's alt text is the browser's", () => {
  for (const [name, alt] of [
    ["Checkout flow", "Checkout flow"],
    ["v1.2 final (2)", "v1.2 final 2"],
    ["[a]\\\u0007b", "ab"],
    ["()", "image"],
    [undefined, "image"],
    ["\u{1f600}".repeat(90), "\u{1f600}".repeat(80)],
  ])
    assert.equal(pictureAlt(name), alt);
});

test("DG-536: unnamedPicture names the picture whose name an image operation needs", () => {
  const op = { op: "image", mediaId: PICTURE.toUpperCase(), at: {} };
  assert.equal(unnamedPicture(op), PICTURE);
  for (const other of [
    null,
    { ...op, alt: "A" },
    { ...op, alt: "" },
    { ...op, replace: "im1" },
    { ...op, mediaId: "x" },
    { op: "place", assetId: PICTURE, at: {} },
  ])
    assert.equal(unnamedPicture(other), null, JSON.stringify(other));
});

test("precision operations refuse invalid inputs by operation and never return a partial write", () => {
  const cases = [
    [
      { op: "arrange", ids: ["n1", "n2"], to: "front", align: "left" },
      "bad-argument",
    ],
    [{ op: "tidy", ids: ["n1", "missing"], layout: "row" }, "not-found"],
    [
      { op: "tidy", ids: ["n1", "n2"], layout: "row", columns: 2 },
      "bad-argument",
    ],
    [{ op: "connected", from: "n1", direction: "right" }, "wrong-type"],
    [{ op: "style", ids: ["n1"], line: "sketch" }, "wrong-type"],
    [
      { op: "style", ids: ["n1"], follow: true, pattern: "solid" },
      "bad-argument",
    ],
    [{ op: "guide", action: "add", axis: "y", at: 1.234 }, "bad-argument"],
    [{ op: "guide", action: "remove", axis: "y", at: 1 }, "bad-argument"],
    [{ op: "guide", action: "remove", id: "r99" }, "not-found"],
  ];
  for (const [operation, reason] of cases) {
    const result = applyWhiteboardOperations(BOARD, [
      { op: "update", id: "n1", set: { text: "Earlier valid edit" } },
      operation,
    ]);
    assert.equal(result.ok, false);
    assert.equal(result.index, 1);
    assert.equal(result.op, operation.op);
    assert.equal(result.reason, reason);
    assert.equal(Object.hasOwn(result, "text"), false);
    if (operation.op === "arrange")
      assert.match(result.message, /exactly one of to, align or distribute/);
  }
});

for (const [command, operation, minimum] of [
  ["tidy", { op: "tidy", layout: "row", ids: ["n1", "n1"] }, 2],
  ["align", { op: "arrange", align: "left", ids: [] }, 2],
  [
    "distribute",
    { op: "arrange", distribute: "horizontal", ids: ["n1", "n1", "n2"] },
    3,
  ],
]) {
  test(`${command} requires ${minimum} distinct named objects`, () => {
    const result = applyWhiteboardOperations(BOARD, [operation]);
    assert.equal(result.ok, false);
    assert.equal(result.reason, "bad-argument");
    assert.match(
      result.message,
      new RegExp(`${command} needs at least ${minimum} distinct object IDs`),
    );
  });
}

test("generic add shares guide IDs, including guides removed earlier in the same call", () => {
  const start = applyWhiteboardOperations(BOARD, [
    { op: "guide", action: "add", axis: "x", at: -18.25 },
    { op: "guide", action: "add", axis: "x", at: -18.25 },
  ]);
  assert.equal(start.ok, true);
  assert.deepEqual(loadWhiteboard(start.text).board.guides, [
    { id: "r1", axis: "x", at: -18.25 },
    { id: "r2", axis: "x", at: -18.25 },
  ]);
  const reused = {
    op: "add",
    list: "areas",
    item: { id: "r1", name: "Taken", rect: { x: 1, y: 1, w: 10, h: 10 } },
  };
  assert.equal(
    applyWhiteboardOperations(start.text, [reused]).reason,
    "duplicate-id",
  );
  assert.equal(
    applyWhiteboardOperations(start.text, [
      {
        op: "insert",
        type: "sticky",
        box: { x: 0, y: 0, w: 40, h: 40 },
        ref: "r1",
      },
    ]).reason,
    "duplicate-id",
  );
  assert.equal(
    applyWhiteboardOperations(start.text, [
      { op: "guide", action: "remove", id: "r1" },
      reused,
    ]).reason,
    "duplicate-id",
  );
  const one = applyWhiteboardOperations(start.text, [
    { op: "guide", action: "remove", id: "r1" },
  ]);
  assert.deepEqual(loadWhiteboard(one.text).board.guides, [
    { id: "r2", axis: "x", at: -18.25 },
  ]);
  const none = applyWhiteboardOperations(one.text, [
    { op: "guide", action: "remove", id: "r2" },
  ]);
  assert.equal(none.text, BOARD);
});

test("coordinate arrangement distributes only eligible boxes and keeps the original z-order", () => {
  const start = edit.insertObjects(BOARD, [
    { type: "sticky", id: "n3", box: { x: 500, y: 70, w: 100, h: 60 } },
  ]).text;
  const result = applyWhiteboardOperations(start, [
    { op: "arrange", ids: ["n3", "n2", "n1"], distribute: "horizontal" },
  ]);
  assert.equal(result.ok, true, JSON.stringify(result));
  const { objects } = loadWhiteboard(result.text).board;
  assert.deepEqual(
    objects.map(({ id, box }) => [id, box.x]),
    [
      ["n1", 0],
      ["n2", 250],
      ["n3", 500],
    ],
  );
  assert.deepEqual(result.preview.ids, ["n1", "n2", "n3"]);
});

test("Tidy carries a selected nested group once, with its original internal spacing", () => {
  const text = `title: Nested groups
whiteboard: 1
objects:
  - { id: s-a, type: shape, shape: rect, box: { x: 180, y: 40, w: 40, h: 40 } }
  - { id: s-b, type: shape, shape: rect, box: { x: 235, y: 67, w: 40, h: 40 } }
  - { id: s-c, type: shape, shape: rect, box: { x: 293, y: 45, w: 40, h: 40 } }
  - { id: g-inner, type: group, members: [s-a, s-b] }
  - { id: g-outer, type: group, members: [g-inner, s-c] }
  - { id: s-anchor, type: shape, shape: rect, box: { x: -60, y: 0, w: 40, h: 40 } }
`;
  const result = applyWhiteboardOperations(text, [
    { op: "tidy", ids: ["g-inner", "g-outer", "s-anchor"], layout: "row" },
  ]);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(result.preview.ids, ["s-anchor", "g-outer"]);
  const boxes = Object.fromEntries(
    loadWhiteboard(result.text)
      .board.objects.filter((object) => "box" in object)
      .map(({ id, box }) => [id, [box.x, box.y]]),
  );
  assert.deepEqual(boxes, {
    "s-a": [-4, 0],
    "s-b": [51, 27],
    "s-c": [109, 5],
    "s-anchor": [-60, 0],
  });
});

// DG-535: freehand ink through the commands of the browser's pen and eraser.
const SQUARE = [
  ...Array.from({ length: 20 }, (_, i) => [500 + i * 5, 500]),
  ...Array.from({ length: 20 }, (_, i) => [600, 500 + i * 5]),
  ...Array.from({ length: 20 }, (_, i) => [600 - i * 5, 600]),
  ...Array.from({ length: 21 }, (_, i) => [500, 600 - i * 5]),
];

test("ink takes the pen's first settings, a ref and Smart assist; a fitted shape never reuses the stroke's ID", () => {
  const result = applyWhiteboardOperations(BOARD, [
    {
      op: "ink",
      points: [
        [10, 20, 0.5],
        [40, 60, 0.9],
      ],
      ref: "mark",
    },
    { op: "connect", from: "mark", to: "n2" },
    { op: "ink", points: SQUARE, assist: true },
    { op: "ink", points: [[0, 300]], brush: "highlighter", width: 12 },
  ]);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.match(result.text, /# first note/);
  const { board, diagnostics } = loadWhiteboard(result.text);
  assert.deepEqual(diagnostics, []);
  const mark = board.objects.find(({ id }) => id === result.refs.mark);
  assert.deepEqual(
    [mark.type, mark.brush, mark.width, mark.color, mark.at],
    ["ink", "pen", 3, "ink-1", { x: 10, y: 20 }],
  );
  const [{ index, id, fitted }] = result.assist;
  assert.deepEqual([index, fitted.shape], [2, "rect"]);
  assert.equal(board.objects.find((o) => o.id === id).type, "shape");
  assert.equal(new Set(board.objects.map((o) => o.id)).size, 6);
});

test("erase removes whole strokes by ID or rectangle, keeps locked ones and everything that is no ink", () => {
  const ink = (id, x, rest = "") =>
    `  - { id: ${id}, type: ink, at: { x: ${x}, y: 300 }, points: [[0, 0], [40, 40]], brush: pen, width: 3, color: ink-1${rest} }\n`;
  const text = `${BOARD}${ink("k1", 0)}${ink("k2", 100)}${ink("k3", 10, ", locked: true")}`;
  const ids = (result) =>
    loadWhiteboard(result.text).board.objects.map(({ id }) => id);
  const erase = (op) =>
    applyWhiteboardOperations(text, [{ op: "erase", ...op }]);

  const touching = erase({ rect: { x: -10, y: 290, w: 130, h: 60 } });
  assert.deepEqual(touching.erased, ["k1", "k2"]);
  assert.deepEqual(ids(touching), ["n1", "n2", "k3"]);
  const enclosing = erase({
    rect: { x: -10, y: 290, w: 130, h: 60 },
    mode: "enclosing",
  });
  assert.deepEqual(enclosing.erased, ["k1"]);
  const none = erase({ rect: { x: 5000, y: 0, w: 1, h: 1 } });
  assert.deepEqual([none.text, none.erased], [text, []]);
  // The notes lie in this rectangle too.
  assert.deepEqual(ids(erase({ rect: { x: -10, y: -10, w: 900, h: 900 } })), [
    "n1",
    "n2",
    "k3",
  ]);
  for (const [op, reason] of [
    [{ ids: ["k3"] }, "locked"],
    [{ ids: ["n1"] }, "wrong-type"],
    [{ ids: ["gone"] }, "not-found"],
    [{}, "bad-argument"],
    [{ ids: ["k1"], mode: "touching" }, "bad-argument"],
    [{ ids: ["k1"], rect: { x: 0, y: 0, w: 1, h: 1 } }, "bad-argument"],
    [{ rect: { x: 0, y: 0, w: 0, h: 1 } }, "bad-argument"],
    [{ rect: { x: 0, y: 0, w: 1, h: 1 }, mode: "part" }, "bad-argument"],
  ])
    assert.equal(erase(op).reason, reason, JSON.stringify(op));
});

test("ink refuses malformed points, styles and a stroke over the limit, and the batch with it", () => {
  const points = [
    [0, 0],
    [10, 10],
  ];
  for (const op of [
    {},
    { points: [] },
    { points: [[0]] },
    { points: [[0, "1"]] },
    { points: [[0, 0, 1.5]] },
    { points: [[0, 0, 0, 0]] },
    { points, brush: "chalk" },
    { points, color: "red" },
    { points, width: 0 },
    { points, assist: "yes" },
  ]) {
    const result = applyWhiteboardOperations(BOARD, [
      { op: "update", id: "n1", set: { text: "Earlier valid edit" } },
      { op: "ink", ...op },
    ]);
    assert.deepEqual(
      [result.ok, result.index, result.reason, result.text],
      [false, 1, "bad-argument", undefined],
      JSON.stringify(op),
    );
  }
  const over = applyWhiteboardOperations(BOARD, [
    { op: "ink", points: Array.from({ length: 2_001 }, (_, i) => [i, 0]) },
  ]);
  assert.equal(over.diagnostics[0].limit, "inkPoints");
  const full = {
    op: "ink",
    points: Array.from({ length: 2_000 }, (_, i) => [i, 0]),
  };
  assert.equal(applyWhiteboardOperations(BOARD, Array(10).fill(full)).ok, true);
  const many = applyWhiteboardOperations(BOARD, [
    ...Array(10).fill(full),
    { op: "ink", points: [[0, 0]] },
  ]);
  assert.deepEqual(
    [many.ok, many.index, many.reason],
    [false, 10, "bad-argument"],
  );
  assert.match(many.message, /at most 20000 ink points/);
});

// ── DG-538: layouts ─────────────────────────────────────────────────────────

const apply = (text, ...operations) => {
  const result = applyWhiteboardOperations(text, operations);
  assert.equal(result.ok, true, JSON.stringify(result));
  const { board, diagnostics } = loadWhiteboard(result.text);
  assert.deepEqual(diagnostics, []);
  const byId = (id) => board.objects.find((object) => object.id === id);
  return { ...result, board, byId };
};
const refusal = (text, ...operations) => {
  const result = applyWhiteboardOperations(text, operations);
  assert.equal(result.ok, false, JSON.stringify(operations));
  assert.equal(result.text, undefined);
  return result;
};

test("DG-538: one call makes a layout under a ref and fills its cells, as the editor's commands do", () => {
  const { text, refs, board, byId, layoutIds } = apply(
    BOARD,
    { op: "layout", preset: "bento", at: { x: 600, y: 0 }, ref: "plan" },
    { op: "cell", layoutId: "plan", cellId: 1, content: "n1" },
    {
      op: "cell",
      layoutId: "plan",
      cellId: 2,
      content: { type: "text", text: "Why" },
      ref: "why",
    },
    {
      op: "place",
      assetId: ASSET.toUpperCase(),
      cell: { layoutId: "plan", cellId: 3 },
      ref: "tile",
    },
    { op: "connect", from: "why", to: "tile" },
  );
  const made = addLayout(BOARD, {
    preset: "bento",
    box: { x: 600, y: 0 },
  });
  const filled = fillCell(made.text, made.ids[0], made.cells[0], "n1");
  const same = loadWhiteboard(filled.text).board;
  const layout = byId(refs.plan);
  assert.deepEqual(layoutIds, [refs.plan]);
  assert.deepEqual(
    layout.cells.map(({ id, box }) => ({ id, box })),
    same.objects
      .find(({ id }) => id === made.ids[0])
      .cells.map(({ id, box }) => ({ id, box })),
  );
  assert.deepEqual(
    byId("n1").box,
    same.objects.find(({ id }) => id === "n1").box,
  );
  assert.deepEqual(
    layout.cells.slice(0, 4).map(({ members }) => members),
    [["n1"], [refs.why], [refs.tile], []],
  );
  assert.deepEqual(
    [byId(refs.tile).asset, byId(refs.tile).resolution],
    [ASSET, "live"],
  );
  assert.equal(board.objects.at(-1).type, "connector");
  assert.match(text, /# the team's notes/);
});

test("DG-538: explicit tracks and spans make the cells the caller names; a change of them refits the content", () => {
  const start = apply(
    BOARD,
    {
      op: "layout",
      box: { x: 0, y: 300, w: 600, h: 300 },
      columns: [2, 1],
      rows: [1, 1],
      gap: 0,
      title: "Plan",
      cells: [
        { id: "hero", column: 1, row: 1, rowSpan: 2 },
        { id: "top", column: 2, row: 1 },
        { id: "end", column: 2, row: 2 },
      ],
      ref: "plan",
    },
    { op: "cell", layoutId: "plan", cellId: "hero", content: "n1" },
    { op: "cell", layoutId: "plan", cellId: "end", content: "n2" },
    { op: "connect", from: "top", to: "n1" },
  );
  const id = start.refs.plan;
  assert.deepEqual(
    start.byId(id).cells.map(({ id, box }) => [id, box]),
    [
      ["hero", { x: 0, y: 0, w: 400, h: 300 }],
      ["top", { x: 400, y: 0, w: 200, h: 150 }],
      ["end", { x: 400, y: 150, w: 200, h: 150 }],
    ],
  );
  const wide = apply(start.text, {
    op: "layout",
    id,
    columns: [1, 2],
    box: { x: 0, y: 300, w: 900, h: 300 },
  });
  assert.deepEqual(wide.layoutIds, [id]);
  assert.deepEqual(
    wide.byId(id).cells.map((cell) => cell.id),
    ["hero", "top", "end"],
  );
  const end = wide.byId(id).cells[2].box;
  assert.deepEqual(end, { x: 300, y: 150, w: 600, h: 150 });
  const { box } = wide.byId("n2");
  assert.ok(box.x >= 300 && box.x + box.w <= 900 && box.y >= 450);
  // A cell that goes leaves its content on the board and takes its connectors with it.
  const less = apply(wide.text, {
    op: "layout",
    id,
    cells: [{ id: "hero", column: 1, row: 1, rowSpan: 2 }],
  });
  assert.deepEqual(less.byId("n2").box, box);
  assert.equal(
    less.board.objects.some(({ type }) => type === "connector"),
    false,
  );
  // null takes the content out, where it is.
  const out = apply(less.text, {
    op: "cell",
    layoutId: id,
    cellId: "hero",
    content: null,
  });
  assert.deepEqual(out.byId(id).cells[0].members, []);
  assert.deepEqual(out.byId("n1").box, less.byId("n1").box);
});

test("DG-538: remove with keepContent removes a layout as the browser does; without it remove stays generic", () => {
  const { text, refs } = apply(
    BOARD,
    { op: "layout", at: { x: 600, y: 0 }, ref: "plan" },
    { op: "cell", layoutId: "plan", cellId: 1, content: "n1" },
    {
      op: "place",
      assetId: ASSET,
      cell: { layoutId: "plan", cellId: 2 },
      ref: "tile",
    },
  );
  const id = refs.plan;
  const ids = ({ board }) => board.objects.map((object) => object.id);
  const kept = apply(text, { op: "remove", id, keepContent: true });
  assert.deepEqual(ids(kept).sort(), ["n1", "n2", refs.tile].sort());
  const all = applyWhiteboardOperations(text, [
    { op: "update", id: refs.tile, set: { resolution: "approved" } },
    { op: "remove", id, keepContent: false },
  ]);
  assert.deepEqual(ids(loadWhiteboard(all.text)), ["n2"]);
  // A placement that went with the layout is not checked for its approved version.
  assert.deepEqual(all.approvals, []);
  assert.deepEqual(ids(apply(text, { op: "remove", id })), ids(kept));
  assert.equal(
    refusal(text, { op: "remove", id: "n2", keepContent: true }).reason,
    "wrong-type",
  );
  assert.equal(
    refusal(text, { op: "remove", id, keepContent: "yes" }).reason,
    "bad-argument",
  );
});

test("DG-538: a new layout or cell never takes an ID the board, a ref or the call already uses", () => {
  const cells = (...ids) => ids.map((id, i) => ({ id, column: i + 1, row: 1 }));
  const layout = (more) => ({
    op: "layout",
    at: { x: 600, y: 0 },
    columns: [1, 1],
    rows: [1],
    ...more,
  });
  const cases = [
    [layout({ cells: cells("n1", "free") })],
    [layout({ cells: cells("same", "same") })],
    [layout({ cells: cells("plan", "free"), ref: "plan" })],
    // A later operation's ref counts too.
    [
      layout({ cells: cells("later", "free") }),
      { op: "insert", type: "text", text: "x", box: {}, ref: "later" },
    ],
    [
      layout({ ref: "plan", cells: cells("a", "b") }),
      {
        op: "cell",
        layoutId: "plan",
        cellId: "a",
        content: { type: "text", id: "b", text: "x" },
      },
    ],
    [
      layout({ cells: cells("a", "b") }),
      { op: "add", list: "areas", item: { id: "a", name: "A" } },
    ],
  ];
  for (const operations of cases)
    assert.equal(
      refusal(BOARD, ...operations).reason,
      "duplicate-id",
      JSON.stringify(operations),
    );
});

test("DG-538: layout and cell refuse what the editor refuses, by index and reason", () => {
  const { text, refs } = apply(
    BOARD,
    { op: "layout", at: { x: 600, y: 0 }, ref: "plan" },
    { op: "cell", layoutId: "plan", cellId: 1, content: "n1" },
    {
      op: "insert",
      type: "layout",
      box: { x: 0, y: 900, w: 200, h: 100 },
      style: {
        layout: "grid",
        cells: [
          { id: "old", box: { x: 0, y: 0, w: 200, h: 100 }, members: [] },
        ],
      },
      ref: "boxes",
    },
  );
  const plan = refs.plan;
  const cell = (more) => ({ op: "cell", layoutId: plan, cellId: 2, ...more });
  for (const [op, reason, says] of [
    [{ op: "layout" }, "bad-argument", /exactly one of box or at/],
    [{ op: "layout", at: { x: 0, y: 0 }, kind: "grid" }, "bad-argument"],
    [{ op: "layout", at: { x: 0, y: 0 }, preset: "masonry" }, "bad-argument"],
    [{ op: "layout", id: "ghost", gap: 8 }, "not-found"],
    [{ op: "layout", id: "n2", gap: 8 }, "wrong-type"],
    [{ op: "layout", id: plan, frameId: "f" }, "bad-argument", /frameId/],
    [{ op: "layout", id: refs.boxes, gap: 8 }, "bad-argument", /no tracks/],
    [
      { op: "layout", id: plan, cells: [{ column: 1, row: 1, members: [] }] },
      "bad-argument",
      /not members/,
    ],
    [cell({ cellId: 1, content: "n2" }), "bad-argument", /already has content/],
    [cell({ cellId: 99, content: "n2" }), "not-found"],
    [cell({ cellId: "old", content: "n2" }), "not-found"],
    [cell({ layoutId: "n2", content: "n2" }), "wrong-type"],
    [cell({ content: "ghost" }), "not-found"],
    [cell({ content: plan }), "wrong-type"],
    [cell({}), "bad-argument", /content must be/],
    [cell({ content: { type: "frame" } }), "bad-argument"],
    [cell({ content: "n2", ref: "two" }), "bad-argument", /ref/],
    [{ op: "place", assetId: ASSET, cell: { layoutId: plan } }, "bad-argument"],
    [
      {
        op: "place",
        assetId: ASSET,
        at: { x: 0, y: 0 },
        cell: { layoutId: plan, cellId: 2 },
      },
      "bad-argument",
      /exactly one/,
    ],
  ]) {
    const result = refusal(text, op);
    assert.equal(result.reason, reason, JSON.stringify([op, result]));
    if (says) assert.match(result.message, says);
  }
  const locked = apply(text, { op: "update", id: plan, set: { locked: true } });
  for (const op of [
    { op: "layout", id: plan, gap: 8 },
    cell({ content: "n2" }),
    { op: "remove", id: plan, keepContent: true },
  ])
    assert.equal(refusal(locked.text, op).reason, "locked");
});

test("DG-538 L6: 49 cells and a 21st layout are refused with the limit's own diagnostic", () => {
  const layout = (more) => ({ op: "layout", at: { x: 0, y: 900 }, ...more });
  const sizes = (count) => Array.from({ length: count }, () => 1);
  for (const more of [
    { columns: sizes(7), rows: sizes(7) },
    { columns: sizes(49), rows: [1] },
  ]) {
    const { diagnostics } = refusal(BOARD, layout(more));
    assert.deepEqual(
      diagnostics.map(({ code, limit }) => [code, limit]),
      [["capacity-exceeded", "cells"]],
    );
  }
  const twenty = Array.from({ length: 20 }, () => layout());
  const result = refusal(BOARD, ...twenty, layout());
  assert.equal(result.index, 20);
  assert.ok(
    result.diagnostics.some(
      ({ code, limit }) => code === "capacity-exceeded" && limit === "layouts",
    ),
  );
  assert.equal(
    apply(BOARD, ...twenty).board.objects.filter((o) => o.type === "layout")
      .length,
    20,
  );
});

test("DG-538: placedSource names a document that goes into a cell", () => {
  const source = { asset: ASSET, part: null, resolution: "live" };
  const cell = { layoutId: "l", cellId: 1 };
  assert.deepEqual(placedSource({ op: "place", assetId: ASSET, cell }), source);
  assert.deepEqual(
    placedSource({
      op: "cell",
      ...cell,
      content: { type: "placement", asset: ASSET },
    }),
    source,
  );
  assert.equal(placedSource({ op: "cell", ...cell, content: "n1" }), null);
});
