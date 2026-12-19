// DG-567: combining a stale whiteboard proposal with the board Public holds now.
import assert from "node:assert/strict";
import { test } from "node:test";
import { parse } from "yaml";

import { combineBoards } from "../../src/spec/whiteboard-combine.mjs";
import { loadWhiteboard } from "../../src/spec/whiteboard-source.mjs";

const BASE = `whiteboard: 1
title: Review
objects:
  - { id: n1, type: sticky, box: { x: 0, y: 0, w: 100, h: 80 }, text: First }
  - { id: n2, type: sticky, box: { x: 200, y: 0, w: 100, h: 80 }, text: Second }
  - { id: n3, type: sticky, box: { x: 400, y: 0, w: 100, h: 80 }, text: Third }
  - id: c1
    type: connector
    from: { object: n1, anchor: right }
    to: { object: n2, anchor: left }
  - { id: f1, type: frame, box: { x: -20, y: -20, w: 600, h: 200 }, members: [n1, n2, n3], title: All }
`;

/** BASE with `replace` pairs applied, failing loudly when one does not match. */
function edit(text, ...pairs) {
  let out = text;
  for (const [from, to] of pairs) {
    assert.ok(out.includes(from), `fixture has ${from}`);
    out = out.replace(from, to);
  }
  return out;
}

const board = (text) => parse(text);
const object = (text, id) => board(text).objects.find((o) => o.id === id);
const valid = (text) => assert.deepEqual(loadWhiteboard(text).diagnostics, []);

test("changes to different properties of one object combine with no conflict", () => {
  const ours = edit(BASE, [
    "{ id: n1, type: sticky, box: { x: 0, y: 0, w: 100, h: 80 }, text: First }",
    "{ id: n1, type: sticky, box: { x: 10, y: 0, w: 100, h: 80 }, text: First }",
  ]);
  const theirs = edit(BASE, [
    "{ id: n1, type: sticky, box: { x: 0, y: 0, w: 100, h: 80 }, text: First }",
    "{ id: n1, type: sticky, box: { x: 0, y: 0, w: 100, h: 80 }, text: First, color: note-2 }",
  ]);
  const result = combineBoards({ base: BASE, ours, theirs });
  assert.equal(result.outcome, "clean");
  assert.deepEqual(result.conflicts, []);
  valid(result.text);
  const n1 = object(result.text, "n1");
  assert.equal(n1.box.x, 10);
  assert.equal(n1.color, "note-2");
});

test("what either side added is kept, and Public's text keeps its comments", () => {
  const ours = edit(BASE, [
    "  - id: c1\n",
    "  - { id: n5, type: sticky, box: { x: 0, y: 300, w: 100, h: 80 }, text: Mine }\n  - id: c1\n",
  ]);
  const theirs = edit(
    BASE,
    ["title: Review\n", "title: Review\n# kept by Public\n"],
    [
      "  - id: c1\n",
      "  - { id: n4, type: sticky, box: { x: 0, y: 500, w: 100, h: 80 }, text: Theirs }\n  - id: c1\n",
    ],
  );
  const result = combineBoards({ base: BASE, ours, theirs });
  assert.equal(result.outcome, "clean");
  valid(result.text);
  assert.ok(result.text.includes("# kept by Public"));
  const ids = board(result.text).objects.map((o) => o.id);
  assert.deepEqual(ids, ["n1", "n2", "n3", "n5", "n4", "c1", "f1"]);
});

test("geometry is one property: a move on one side and a resize on the other conflict", () => {
  const ours = edit(BASE, [
    "box: { x: 200, y: 0, w: 100, h: 80 }",
    "box: { x: 250, y: 0, w: 100, h: 80 }",
  ]);
  const theirs = edit(BASE, [
    "box: { x: 200, y: 0, w: 100, h: 80 }",
    "box: { x: 200, y: 0, w: 160, h: 80 }",
  ]);
  const open = combineBoards({ base: BASE, ours, theirs });
  assert.equal(open.outcome, "conflicts");
  assert.deepEqual(
    open.conflicts.map(({ id, item, kind, properties, choice }) => ({
      id,
      item,
      kind,
      properties,
      choice,
    })),
    [
      {
        id: "n2",
        item: "object",
        kind: "both-changed",
        properties: ["geometry"],
        choice: null,
      },
    ],
  );
  assert.equal(open.text, undefined);
  const yours = combineBoards({
    base: BASE,
    ours,
    theirs,
    resolutions: { n2: "yours" },
  });
  assert.equal(yours.outcome, "clean");
  assert.deepEqual(object(yours.text, "n2").box, {
    x: 250,
    y: 0,
    w: 100,
    h: 80,
  });
  const published = combineBoards({
    base: BASE,
    ours,
    theirs,
    resolutions: { n2: "published" },
  });
  assert.deepEqual(object(published.text, "n2").box, {
    x: 200,
    y: 0,
    w: 160,
    h: 80,
  });
});

test("a text both sides changed is a conflict, never merged inside", () => {
  const ours = edit(BASE, ["text: Third", "text: Third ours"]);
  const theirs = edit(BASE, ["text: Third", "text: Third theirs"]);
  const open = combineBoards({ base: BASE, ours, theirs });
  assert.equal(open.outcome, "conflicts");
  assert.deepEqual(open.conflicts[0].properties, ["text"]);
  const done = combineBoards({
    base: BASE,
    ours,
    theirs,
    resolutions: { n3: "yours" },
  });
  assert.equal(object(done.text, "n3").text, "Third ours");
});

test("an object Public deleted and the proposal changed: keeping it gives it a new ID", () => {
  const ours = edit(BASE, ["text: Third", "text: Third kept"]);
  const theirs = edit(
    BASE,
    [
      "  - { id: n3, type: sticky, box: { x: 400, y: 0, w: 100, h: 80 }, text: Third }\n",
      "",
    ],
    ["members: [n1, n2, n3]", "members: [n1, n2]"],
  );
  const open = combineBoards({ base: BASE, ours, theirs, retiredIds: ["n3"] });
  assert.equal(open.outcome, "conflicts");
  assert.equal(open.conflicts[0].kind, "deleted-in-published");
  const published = combineBoards({
    base: BASE,
    ours,
    theirs,
    retiredIds: ["n3"],
    resolutions: { n3: "published" },
  });
  assert.equal(published.outcome, "clean");
  assert.equal(object(published.text, "n3"), undefined);
  const yours = combineBoards({
    base: BASE,
    ours,
    theirs,
    retiredIds: ["n3"],
    resolutions: { n3: "yours" },
  });
  assert.equal(yours.outcome, "clean");
  assert.equal(object(yours.text, "n3"), undefined);
  const kept = board(yours.text).objects.find((o) => o.text === "Third kept");
  assert.ok(kept && kept.id !== "n3", "kept under a new ID");
  assert.deepEqual(yours.renamed, [{ from: "n3", to: kept.id }]);
  // It stays in the frame the proposal had it in.
  assert.ok(object(yours.text, "f1").members.includes(kept.id));
});

test("an object the proposal deleted and Public changed is a conflict too", () => {
  const ours = edit(
    BASE,
    [
      "  - { id: n3, type: sticky, box: { x: 400, y: 0, w: 100, h: 80 }, text: Third }\n",
      "",
    ],
    ["members: [n1, n2, n3]", "members: [n1, n2]"],
  );
  const theirs = edit(BASE, ["text: Third", "text: Third changed"]);
  const open = combineBoards({ base: BASE, ours, theirs });
  assert.equal(open.conflicts[0].kind, "deleted-in-yours");
  const yours = combineBoards({
    base: BASE,
    ours,
    theirs,
    resolutions: { n3: "yours" },
  });
  assert.equal(object(yours.text, "n3"), undefined);
  assert.deepEqual(object(yours.text, "f1").members, ["n1", "n2"]);
  const published = combineBoards({
    base: BASE,
    ours,
    theirs,
    resolutions: { n3: "published" },
  });
  assert.equal(object(published.text, "n3").text, "Third changed");
});

test("an unchanged object one side deleted is gone with no conflict", () => {
  const theirs = edit(
    BASE,
    [
      "  - { id: n3, type: sticky, box: { x: 400, y: 0, w: 100, h: 80 }, text: Third }\n",
      "",
    ],
    ["members: [n1, n2, n3]", "members: [n1, n2]"],
  );
  const ours = edit(BASE, ["text: First", "text: First ours"]);
  const result = combineBoards({
    base: BASE,
    ours,
    theirs,
    retiredIds: ["n3"],
  });
  assert.equal(result.outcome, "clean");
  assert.equal(object(result.text, "n3"), undefined);
  assert.equal(object(result.text, "n1").text, "First ours");
});

test("an ID both added for different things: the proposal's takes a new ID, and its connector follows", () => {
  const ours = edit(BASE, [
    "  - id: c1\n",
    "  - { id: n4, type: sticky, box: { x: 0, y: 300, w: 100, h: 80 }, text: Mine }\n  - { id: c2, type: connector, from: { object: n1, anchor: bottom }, to: { object: n4, anchor: top } }\n  - id: c1\n",
  ]);
  const theirs = edit(BASE, [
    "  - id: c1\n",
    "  - { id: n4, type: sticky, box: { x: 0, y: 500, w: 100, h: 80 }, text: Theirs }\n  - id: c1\n",
  ]);
  const result = combineBoards({ base: BASE, ours, theirs });
  assert.equal(result.outcome, "clean");
  valid(result.text);
  assert.equal(object(result.text, "n4").text, "Theirs");
  const mine = board(result.text).objects.find((o) => o.text === "Mine");
  assert.notEqual(mine.id, "n4");
  const c2 = board(result.text).objects.find(
    (o) => o.type === "connector" && o.id !== "c1",
  );
  assert.equal(c2.to.object, mine.id);
  assert.ok(result.notes.some((n) => n.code === "renamed" && n.was === "n4"));
});

test("an ID Public retired never comes back for something the proposal added", () => {
  const ours = edit(BASE, [
    "  - id: c1\n",
    "  - { id: n9, type: sticky, box: { x: 0, y: 300, w: 100, h: 80 }, text: Mine }\n  - id: c1\n",
  ]);
  const result = combineBoards({
    base: BASE,
    ours,
    theirs: BASE,
    retiredIds: ["n9"],
  });
  assert.equal(result.outcome, "clean");
  assert.equal(object(result.text, "n9"), undefined);
  assert.ok(board(result.text).objects.some((o) => o.text === "Mine"));
});

test("a connector end whose object Public deleted becomes a free point where it was drawn", () => {
  const ours = edit(BASE, [
    "  - id: c1\n",
    "  - { id: c2, type: connector, from: { object: n1, anchor: bottom }, to: { object: n3, anchor: bottom } }\n  - id: c1\n",
  ]);
  const theirs = edit(
    BASE,
    [
      "  - { id: n3, type: sticky, box: { x: 400, y: 0, w: 100, h: 80 }, text: Third }\n",
      "",
    ],
    ["members: [n1, n2, n3]", "members: [n1, n2]"],
  );
  const result = combineBoards({
    base: BASE,
    ours,
    theirs,
    retiredIds: ["n3"],
  });
  assert.equal(result.outcome, "clean");
  valid(result.text);
  assert.deepEqual(object(result.text, "c2").to, { point: { x: 450, y: 80 } });
  assert.deepEqual(result.notes, [{ code: "unbound", id: "c2", end: "to" }]);
});

test("a group left with one member dissolves, and a step showing what is gone keeps its place", () => {
  const ours = edit(
    BASE,
    [
      "  - id: c1\n",
      "  - { id: g1, type: group, members: [n2, n3] }\n  - id: c1\n",
    ],
    [
      "members: [n1, n2, n3], title: All }\n",
      "members: [n1, n2, n3], title: All }\nsteps:\n  - { id: st1, title: Third, view: { objects: [n3] } }\n",
    ],
  );
  const theirs = edit(
    BASE,
    [
      "  - { id: n3, type: sticky, box: { x: 400, y: 0, w: 100, h: 80 }, text: Third }\n",
      "",
    ],
    ["members: [n1, n2, n3]", "members: [n1, n2]"],
  );
  const result = combineBoards({
    base: BASE,
    ours,
    theirs,
    retiredIds: ["n3"],
  });
  assert.equal(result.outcome, "clean");
  valid(result.text);
  assert.equal(object(result.text, "g1"), undefined);
  assert.deepEqual(board(result.text).steps[0].view, {
    rect: { x: 400, y: 0, w: 100, h: 80 },
    was: "objects",
  });
  assert.deepEqual(
    result.notes.map((n) => n.code),
    ["group-dissolved", "step-kept"],
  );
});

test("an object both sides moved into different frames keeps Public's frame", () => {
  const withFrames = edit(BASE, [
    "members: [n1, n2, n3], title: All }\n",
    "members: [n1, n2], title: All }\n  - { id: f2, type: frame, box: { x: 0, y: 300, w: 200, h: 200 }, members: [], title: A }\n  - { id: f3, type: frame, box: { x: 300, y: 300, w: 200, h: 200 }, members: [], title: B }\n",
  ]);
  const ours = edit(withFrames, [
    "members: [], title: A",
    "members: [n3], title: A",
  ]);
  const theirs = edit(withFrames, [
    "members: [], title: B",
    "members: [n3], title: B",
  ]);
  const result = combineBoards({ base: withFrames, ours, theirs });
  assert.equal(result.outcome, "clean");
  valid(result.text);
  assert.deepEqual(object(result.text, "f2").members, []);
  assert.deepEqual(object(result.text, "f3").members, ["n3"]);
  assert.deepEqual(result.notes, [
    { code: "membership-published", id: "n3", container: "f3" },
  ]);
});

test("members combine as sets", () => {
  const ours = edit(BASE, ["members: [n1, n2, n3]", "members: [n1, n2]"]);
  const theirs = edit(
    BASE,
    [
      "  - id: c1\n",
      "  - { id: n4, type: sticky, box: { x: 0, y: 500, w: 100, h: 80 }, text: Theirs }\n  - id: c1\n",
    ],
    ["members: [n1, n2, n3]", "members: [n1, n2, n3, n4]"],
  );
  const result = combineBoards({ base: BASE, ours, theirs });
  assert.equal(result.outcome, "clean");
  assert.deepEqual(object(result.text, "f1").members, ["n1", "n2", "n4"]);
});

test("the order is Public's unless only the proposal reordered", () => {
  const front = edit(
    BASE,
    [
      "  - { id: n1, type: sticky, box: { x: 0, y: 0, w: 100, h: 80 }, text: First }\n",
      "",
    ],
    [
      "  - id: c1\n",
      "  - { id: n1, type: sticky, box: { x: 0, y: 0, w: 100, h: 80 }, text: First }\n  - id: c1\n",
    ],
  );
  const theirs = edit(BASE, ["text: Second", "text: Second theirs"]);
  const result = combineBoards({ base: BASE, ours: front, theirs });
  assert.deepEqual(
    board(result.text).objects.map((o) => o.id),
    ["n2", "n3", "n1", "c1", "f1"],
  );
  const back = edit(
    BASE,
    [
      "  - { id: n3, type: sticky, box: { x: 400, y: 0, w: 100, h: 80 }, text: Third }\n",
      "",
    ],
    [
      "  - { id: n1, type: sticky",
      "  - { id: n3, type: sticky, box: { x: 400, y: 0, w: 100, h: 80 }, text: Third }\n  - { id: n1, type: sticky",
    ],
  );
  const both = combineBoards({ base: BASE, ours: front, theirs: back });
  assert.deepEqual(
    board(both.text).objects.map((o) => o.id),
    ["n3", "n1", "n2", "c1", "f1"],
  );
});

test("the board's own title is a conflict under board.title", () => {
  const ours = edit(BASE, ["title: Review", "title: Ours"]);
  const theirs = edit(BASE, ["title: Review", "title: Theirs"]);
  const open = combineBoards({ base: BASE, ours, theirs });
  assert.equal(open.conflicts[0].id, "board.title");
  const done = combineBoards({
    base: BASE,
    ours,
    theirs,
    resolutions: { "board.title": "yours" },
  });
  assert.equal(board(done.text).title, "Ours");
});

test("a proposal with no change since its base answers Public's board as it is", () => {
  const theirs = edit(BASE, ["text: Second", "text: Second theirs"]);
  const result = combineBoards({ base: BASE, ours: BASE, theirs });
  assert.equal(result.outcome, "clean");
  assert.equal(result.text, theirs);
});

test("an unreadable board is invalid, not thrown", () => {
  const result = combineBoards({
    base: BASE,
    ours: "whiteboard: [",
    theirs: BASE,
  });
  assert.equal(result.outcome, "invalid");
  assert.match(result.detail, /proposed board/);
});
