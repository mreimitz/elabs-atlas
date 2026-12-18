/**
 * DG-534: the whiteboard edit commands (src/spec/whiteboard-edit.mjs) every board edit goes
 * through, from the browser and from MCP. Each command keeps the authored text (comments, key
 * order, flow mappings, CRLF and every untouched line), refuses unknown IDs, locked objects and
 * IDs of the wrong type with one plain line, and never writes an invalid board. Acceptance: the
 * unit halves of E3 (one of each object, edited, grouped, framed and reordered, reloads object for
 * object) and E6 (twelve commands, each one text-to-text step whose before-text is the prior
 * text; undo through a real history is the history deliverable's proof), and the product calls
 * P5 (remove), P6 (duplicate), P7 (move) and P8 (arrange).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  ARRANGE_TARGETS,
  DUPLICATE_OFFSET,
  ID_PREFIXES,
  arrange,
  connect,
  duplicate,
  frame,
  group,
  insertObjects,
  matchLines,
  newObjectId,
  removeObjects,
  setBoxes,
  translate,
  ungroup,
  updateObjects,
} from "../../src/spec/whiteboard-edit.mjs";
import {
  loadWhiteboard,
  normalizeWhiteboard,
  parseWhiteboard,
} from "../../src/spec/whiteboard-source.mjs";

const FIXTURES = new URL("./fixtures/whiteboards/", import.meta.url);
const read = (name) => readFileSync(new URL(name, FIXTURES), "utf8");
const small = read("wb-small.yaml");
const everyType = read("wb-every-type.yaml");

/** The board a text loads as; fails the test when it does not load. */
function boardOf(text) {
  const { board, diagnostics } = loadWhiteboard(text);
  assert.deepEqual(diagnostics, [], "the result is a valid board");
  return board;
}
const objectOf = (text, id) =>
  boardOf(text).objects.find((object) => object.id === id);
const idsOf = (text) => boardOf(text).objects.map((object) => object.id);

/** The lines removed from `before` and added in `after` (a longest-common-subsequence diff). */
function lineDiff(before, after) {
  const a = before.split("\n");
  const b = after.split("\n");
  const table = Array.from({ length: a.length + 1 }, () =>
    new Array(b.length + 1).fill(0),
  );
  for (let i = a.length - 1; i >= 0; i -= 1)
    for (let j = b.length - 1; j >= 0; j -= 1)
      table[i][j] =
        a[i] === b[j]
          ? table[i + 1][j + 1] + 1
          : Math.max(table[i + 1][j], table[i][j + 1]);
  const removed = [];
  const added = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      i += 1;
      j += 1;
    } else if (
      j < b.length &&
      (i >= a.length || table[i][j + 1] >= table[i + 1][j])
    )
      added.push(b[j++]);
    else removed.push(a[i++]);
  }
  return { removed, added };
}

/** A successful result's text; fails the test on a refusal. */
function ok(result) {
  assert.equal(
    result.ok,
    true,
    `expected success, got ${result.reason}: ${result.detail}`,
  );
  return result.text;
}

/** A refusal with `reason` and a plain one-line detail. */
function refused(result, reason, pattern) {
  assert.equal(result.ok, false, "the command is refused");
  assert.equal(result.reason, reason, result.detail);
  assert.equal(typeof result.detail, "string");
  assert.ok(result.detail.length > 0, "the refusal says why");
  assert.doesNotMatch(result.detail, /\n/, "the detail is one line");
  if (pattern) assert.match(result.detail, pattern);
}

const STICKIES = [
  "whiteboard: 1",
  "title: Order",
  "objects:",
  ...["n1", "n2", "n3", "n4", "n5"].map(
    (id, index) =>
      `  - { id: ${id}, type: sticky, box: { x: ${index * 200}, y: 0, w: 160, h: 160 } }`,
  ),
  "",
].join("\n");

test("new IDs take the type's prefix and the next number, skipping retired and taken IDs", () => {
  assert.equal(ID_PREFIXES.sticky, "n");
  assert.equal(ID_PREFIXES.group, "g");
  assert.equal(DUPLICATE_OFFSET, 16);
  assert.deepEqual(ARRANGE_TARGETS, ["front", "back", "forward", "backward"]);
  const { value } = parseWhiteboard(small);
  assert.equal(newObjectId(value, "sticky"), "n4");
  assert.equal(newObjectId(value, "sticky", ["n4", "n5"]), "n6");
  assert.equal(newObjectId(value, "sticky", ["n9"]), "n10");
  // s-api and s-db carry no number, so the first shape is s1.
  assert.equal(newObjectId(value, "shape"), "s1");
  assert.equal(newObjectId(value, "frame"), "f1");
  // Layout cells, areas and steps count as used IDs too.
  assert.equal(newObjectId({ steps: [{ id: "c3" }] }, "connector"), "c4");
  // A retired ID is never handed out again.
  const result = insertObjects(
    small,
    [{ type: "sticky", box: { x: 0, y: 0, w: 10, h: 10 } }],
    { retiredIds: ["n4"] },
  );
  assert.deepEqual(result.ids, ["n5"]);
  // IDs are never reused: after n4 is removed, avoidIds (the head's IDs and the server's retired
  // IDs) keeps the allocator off n4, without the result being checked against them.
  const withN4 = ok(
    insertObjects(small, [
      { type: "sticky", box: { x: 0, y: 0, w: 10, h: 10 } },
    ]),
  );
  const removed = ok(removeObjects(withN4, ["n4"]));
  const sticky = [{ type: "sticky", box: { x: 0, y: 0, w: 10, h: 10 } }];
  assert.deepEqual(insertObjects(removed, sticky).ids, ["n4"]);
  assert.deepEqual(insertObjects(removed, sticky, { avoidIds: ["n4"] }).ids, [
    "n5",
  ]);
  // Allocation only: an avoided ID still on the board is no validation error.
  assert.equal(
    updateObjects(small, [{ id: "n1", set: { text: "x" } }], {
      avoidIds: ["n1"],
    }).ok,
    true,
  );
  // Within one command, an ID the board had when it started is never handed out again.
  assert.deepEqual(
    duplicate(
      `whiteboard: 1\ntitle: L\nobjects:\n  - { id: l1, type: layout, layout: grid, box: { x: 0, y: 0, w: 100, h: 100 }, cells: [{ id: l2c1, box: { x: 0, y: 0, w: 50, h: 50 }, members: [] }] }\n`,
      ["l1"],
    ).copies,
    { l1: "l2" },
  );
});

test("insert puts new objects on top, after a named object or at the bottom, keeping every other line", () => {
  const sticky = { type: "sticky", box: { x: 0, y: 600, w: 160, h: 160 } };
  const top = insertObjects(small, [sticky, { ...sticky, text: "Second" }]);
  assert.deepEqual(top.ids, ["n4", "n5"]);
  assert.equal(top.changed, true);
  const diff = lineDiff(small, ok(top));
  assert.deepEqual(diff.removed, [], "no authored line changes");
  assert.deepEqual(diff.added, [
    "  - id: n4",
    "    type: sticky",
    "    box: { x: 0, y: 600, w: 160, h: 160 }",
    "  - id: n5",
    "    type: sticky",
    "    box: { x: 0, y: 600, w: 160, h: 160 }",
    "    text: Second",
  ]);
  assert.deepEqual(idsOf(top.text).slice(-2), ["n4", "n5"]);
  const bottom = ok(insertObjects(small, [sticky], { after: null }));
  assert.equal(idsOf(bottom)[0], "n4");
  const afterN1 = ok(insertObjects(small, [sticky], { after: "n1" }));
  assert.deepEqual(idsOf(afterN1).slice(2, 4), ["n1", "n4"]);
  // Joining a frame changes only that frame's member line.
  const framed = ok(
    insertObjects(small, [{ ...sticky, id: "n-new" }], { frame: "f-store" }),
  );
  assert.ok(framed.includes("    members: [ s-db, p-schema, n3, n-new ]"));
  assert.equal(lineDiff(small, framed).removed.length, 1);
  refused(
    insertObjects(small, [{ ...sticky, id: "n1" }]),
    "duplicate-id",
    /n1/,
  );
  refused(
    insertObjects(small, [{ ...sticky, id: "n7" }], { retiredIds: ["n7"] }),
    "duplicate-id",
  );
  refused(insertObjects(small, [sticky], { after: "zz" }), "not-found", /zz/);
  refused(
    insertObjects(small, [sticky], { frame: "n1" }),
    "wrong-type",
    /sticky/,
  );
  refused(insertObjects(small, [{ box: sticky.box }]), "bad-argument");
});

test("update changes one line per key; null removes a key; id and type never change", () => {
  const text = ok(
    updateObjects(small, [{ id: "n1", set: { text: "Budget is 150 ms" } }]),
  );
  assert.deepEqual(lineDiff(small, text), {
    removed: ["    text: Latency budget is 200 ms"],
    added: ["    text: Budget is 150 ms"],
  });
  const cleared = ok(
    updateObjects(small, [{ id: "n1", set: { color: null } }]),
  );
  assert.deepEqual(lineDiff(small, cleared), {
    removed: ["    color: note-2"],
    added: [],
  });
  assert.equal(objectOf(cleared, "n1").color, "note-1", "the default returns");
  // Setting what is already there changes nothing.
  const same = updateObjects(small, [{ id: "n3", set: { color: "note-4" } }]);
  assert.equal(same.changed, false);
  assert.equal(same.text, small);
  refused(
    updateObjects(small, [{ id: "zz", set: { text: "x" } }]),
    "not-found",
  );
  refused(
    updateObjects(small, [{ id: "n1", set: { id: "n9" } }]),
    "bad-argument",
  );
  refused(
    updateObjects(small, [{ id: "n1", set: { type: "text" } }]),
    "bad-argument",
  );
});

test("a change that would make the board invalid is refused and nothing is written", () => {
  const literal = updateObjects(small, [
    { id: "n1", set: { color: "#ff0000" } },
  ]);
  refused(literal, "invalid", /invalid/);
  assert.equal(literal.diagnostics[0].code, "literal-color");
  refused(
    updateObjects(small, [{ id: "s-api", set: { shape: "star" } }]),
    "invalid",
  );
  refused(
    insertObjects(small, [{ type: "connector", from: { object: "zz" } }]),
    "invalid",
  );
  // A board that is not valid before the change is refused as it stands.
  refused(
    updateObjects(`${small}bogus: 1\n`, [{ id: "n1", set: { text: "x" } }]),
    "invalid",
    /before/,
  );
  refused(updateObjects("whiteboard: [", [{ id: "n1", set: {} }]), "invalid");
});

test("a locked object refuses move, resize, remove, arrange and every update but unlocking", () => {
  const locked = ok(
    updateObjects(small, [{ id: "n1", set: { locked: true } }]),
  );
  assert.deepEqual(lineDiff(small, locked), {
    removed: [],
    added: ["    locked: true"],
  });
  assert.equal(objectOf(locked, "n1").locked, true);
  refused(translate(locked, ["n1"], 10, 0), "locked", /"n1" is locked/);
  refused(
    setBoxes(locked, { n1: { x: 0, y: 0, w: 10, h: 10 } }),
    "locked",
    /resize/,
  );
  refused(removeObjects(locked, ["n1"]), "locked", /remove/);
  refused(arrange(locked, ["n1"], "front"), "locked");
  refused(
    updateObjects(locked, [{ id: "n1", set: { text: "x" } }]),
    "locked",
    /unlock it/,
  );
  refused(
    updateObjects(locked, [{ id: "n1", set: { text: "x", locked: false } }]),
    "locked",
  );
  // A container brings its locked member: moving or removing the frame is refused.
  refused(translate(locked, ["f-ingest"], 10, 0), "locked", /"n1"/);
  refused(removeObjects(locked, ["f-ingest"]), "locked");
  // Other objects still edit; unlocking removes the key and restores the text exactly.
  ok(translate(locked, ["n2"], 10, 0));
  const unlocked = ok(
    updateObjects(locked, [{ id: "n1", set: { locked: false } }]),
  );
  assert.equal(unlocked, small);
});

test("a locked group keeps its members: a remove that would take one out is refused at any nesting level", () => {
  const lock = (text, id) =>
    ok(updateObjects(text, [{ id, set: { locked: true } }]));
  // g-in (n1, n2) sits in g-out beside t-note; the line c-calls runs from s-api to s-db.
  const nested = ok(
    group(ok(group(small, ["n1", "n2"], { id: "g-in" })), ["g-in", "t-note"], {
      id: "g-out",
    }),
  );
  const line = /^"g-out" is locked; unlock it before you change it\.$/;
  const outer = lock(nested, "g-out");
  refused(removeObjects(outer, ["t-note"]), "locked", line);
  refused(removeObjects(outer, ["n1"]), "locked", line);
  refused(removeObjects(outer, ["n1", "n2"]), "locked", line);
  refused(removeObjects(outer, ["g-in"]), "locked", line);
  refused(
    removeObjects(outer, ["g-out"]),
    "locked",
    /^"g-out" is locked; unlock it before you remove it\.$/,
  );
  // A locked inner group holds its own members, and only those.
  const inner = lock(nested, "g-in");
  refused(removeObjects(inner, ["n1"]), "locked", /^"g-in" is locked/);
  assert.ok(!idsOf(ok(removeObjects(inner, ["t-note"]))).includes("t-note"));
  // Objects outside the locked group still go.
  assert.ok(!idsOf(ok(removeObjects(outer, ["n3"]))).includes("n3"));
  // A connector that goes with the object it is bound to counts as a member taken out.
  const tied = lock(
    ok(group(small, ["c-calls", "t-note"], { id: "g-tied" })),
    "g-tied",
  );
  refused(removeObjects(tied, ["s-db"]), "locked", /^"g-tied" is locked/);
  // Unlocked, each of them goes, and a group removed whole takes its members.
  ok(removeObjects(nested, ["n1"]));
  ok(removeObjects(nested, ["g-out"]));
});

test("ungroup refuses a group inside a locked group, at any nesting level, and writes nothing", () => {
  const set = (text, id, locked) =>
    ok(updateObjects(text, [{ id, set: { locked } }]));
  const nest = (text, ids, id) => ok(group(text, ids, { id }));
  const line = /^"g-out" is locked; unlock it before you change it\.$/;
  const two = nest(
    nest(small, ["n1", "n2"], "g-in"),
    ["g-in", "t-note"],
    "g-out",
  );
  const locked = set(two, "g-out", true);
  const result = ungroup(locked, ["g-in"]);
  refused(result, "locked", line);
  assert.equal(result.text, undefined, "no text to write");
  // Unlocked again, the same ungroup gives g-out the members of g-in.
  const free = boardOf(ok(ungroup(set(locked, "g-out", false), ["g-in"])));
  assert.deepEqual(
    free.objects.find((object) => object.id === "g-out").members,
    ["n1", "n2", "t-note"],
  );
  // The locked group itself keeps its own words, also named with the group inside it.
  for (const ids of [["g-out"], ["g-in", "g-out"]])
    refused(
      ungroup(locked, ids),
      "locked",
      /^"g-out" is locked; unlock it before you ungroup it\.$/,
    );
  // Two levels up, with the group between them named or not.
  const three = set(
    nest(
      nest(nest(small, ["n1", "n2"], "g-in"), ["g-in", "t-note"], "g-mid"),
      ["g-mid", "n3"],
      "g-out",
    ),
    "g-out",
    true,
  );
  refused(ungroup(three, ["g-in"]), "locked", line);
  refused(ungroup(three, ["g-in", "g-mid"]), "locked", line);
});

test("an update cannot set members, so nothing leaves a locked group through the group inside it", () => {
  const nested = ok(
    group(
      ok(group(small, ["n1", "n2", "n3"], { id: "g-in" })),
      ["g-in", "t-note"],
      { id: "g-out" },
    ),
  );
  const locked = ok(
    updateObjects(nested, [{ id: "g-out", set: { locked: true } }]),
  );
  const result = updateObjects(locked, [
    { id: "g-in", set: { members: ["n1", "n2"] } },
  ]);
  refused(
    result,
    "bad-argument",
    /^An update cannot set the members of "g-in"; use group, ungroup or frame\.$/,
  );
  assert.equal(result.text, undefined, "no text to write");
  // Also a frame's list, also to remove the key, and also beside other keys.
  for (const set of [{ members: [] }, { members: null, title: "x" }])
    refused(updateObjects(small, [{ id: "f-store", set }]), "bad-argument");
});

test("a locked frame's contents stay free: an object in it is deleted, a group in it ungrouped", () => {
  const membersOf = (text) => objectOf(text, "f-store").members;
  const locked = ok(
    updateObjects(small, [{ id: "f-store", set: { locked: true } }]),
  );
  assert.deepEqual(membersOf(locked), ["s-db", "p-schema", "n3"]);
  const removed = ok(removeObjects(locked, ["n3"]));
  assert.ok(!idsOf(removed).includes("n3"));
  assert.deepEqual(membersOf(removed), ["s-db", "p-schema"]);
  // The frame lists the group; ungrouped, its members take the group's place in the frame.
  const grouped = ok(
    frame(ok(group(small, ["s-db", "n3"], { id: "g-in" })), {
      id: "f-store",
      members: ["p-schema", "g-in"],
    }),
  );
  const backdrop = ok(
    updateObjects(grouped, [{ id: "f-store", set: { locked: true } }]),
  );
  const free = ok(ungroup(backdrop, ["g-in"]));
  assert.ok(!idsOf(free).includes("g-in"));
  assert.deepEqual(membersOf(free), ["p-schema", "s-db", "n3"]);
  assert.equal(objectOf(free, "f-store").locked, true);
  // A copy of an object in it stays beside its original, in the frame.
  const copied = duplicate(locked, ["n3"]);
  assert.deepEqual(membersOf(ok(copied)), [
    "s-db",
    "p-schema",
    "n3",
    copied.copies.n3,
  ]);
});

test("group refuses a locked object, named first or last", () => {
  const locked = ok(
    updateObjects(small, [{ id: "n1", set: { locked: true } }]),
  );
  const line = /^"n1" is locked; unlock it before you group it\.$/;
  refused(group(locked, ["n1", "n2"]), "locked", line);
  refused(group(locked, ["n2", "n1"]), "locked", line);
  ok(group(locked, ["n2", "t-note"]));
});

test("P5: remove takes bound connectors, leaves member lists and rewrites step views to a rect", () => {
  const result = removeObjects(small, ["s-db"]);
  assert.deepEqual(result.ids.sort(), ["c-calls", "s-db"]);
  const text = ok(result);
  const board = boardOf(text);
  assert.ok(!idsOf(text).includes("c-calls"), "the bound connector goes");
  assert.deepEqual(
    board.objects.find((object) => object.id === "f-store").members,
    ["p-schema", "n3"],
  );
  assert.deepEqual(
    board.objects.find((object) => object.id === "f-ingest").members,
    ["n1", "n2", "s-api", "t-note"],
  );
  // st-3 showed s-db and n3: it now shows the rect around both, as they were.
  assert.deepEqual(board.steps.find((step) => step.id === "st-3").view, {
    rect: { x: 700, y: 20, w: 380, h: 160 },
    was: "objects",
  });
  assert.deepEqual(board.steps.find((step) => step.id === "st-1").view, {
    frame: "f-ingest",
  });
  // The comments and every untouched line survive.
  assert.ok(text.startsWith(small.split("objects:")[0]));
  assert.ok(text.includes("  - type: frame # frames sit at the bottom"));
  assert.ok(
    lineDiff(small, text).added.every((line) => /members|view/.test(line)),
  );
});

test("P5: a group left with one member dissolves; a removed container takes its members", () => {
  const result = removeObjects(everyType, ["n1"]);
  assert.deepEqual(result.ids.sort(), ["g1", "n1"]);
  const board = boardOf(ok(result));
  assert.ok(!board.objects.some((object) => object.id === "g1"));
  // The survivor s1 takes the dissolved group's place in frame f1.
  assert.deepEqual(board.objects.find((object) => object.id === "f1").members, [
    "s1",
    "l1",
  ]);
  // st4 showed n1 and c1 (from a point at -3.5, -4 to the centre of s1 at 180, 100).
  assert.deepEqual(board.steps.find((step) => step.id === "st4").view, {
    rect: { x: -120, y: -4, w: 300, h: 204 },
    was: "objects",
  });
  // A step showing the dissolved group shows its survivor; one that also showed the removed
  // object becomes the rect around the whole group, as it was before the remove.
  const withSteps = everyType.replace(
    "  - { id: st5,",
    "  - { id: st6, view: { objects: [g1] } }\n  - { id: st7, view: { objects: [g1, t1] } }\n  - { id: st8, view: { objects: [g1, n1] } }\n  - { id: st5,",
  );
  const stepsAfter = boardOf(ok(removeObjects(withSteps, ["n1"]))).steps;
  const viewOf = (id) => stepsAfter.find((step) => step.id === id).view;
  assert.deepEqual(viewOf("st6"), { objects: ["s1"] });
  assert.deepEqual(viewOf("st7"), { objects: ["s1", "t1"] });
  // g1 was n1 (-120, 40, 160 by 160) and s1 (80, 40, 200 by 120).
  assert.deepEqual(viewOf("st8"), {
    rect: { x: -120, y: 40, w: 400, h: 160 },
    was: "objects",
  });
  // Removing both members dissolves the group with no survivor: its step shows where it was.
  const bothGone = removeObjects(withSteps, ["n1", "s1"]);
  assert.deepEqual(bothGone.ids.sort(), ["c1", "g1", "n1", "s1"]);
  assert.deepEqual(
    boardOf(bothGone.text).steps.find((step) => step.id === "st6").view,
    { rect: { x: -120, y: 40, w: 400, h: 160 }, was: "objects" },
  );
  // Removing a frame removes its members and the connectors bound to them.
  const frameGone = removeObjects(small, ["f-store"]);
  assert.deepEqual(frameGone.ids.sort(), [
    "c-calls",
    "c-free",
    "f-store",
    "n3",
    "p-schema",
    "s-db",
  ]);
  assert.deepEqual(
    boardOf(frameGone.text).steps.find((step) => step.id === "st-3").view,
    { rect: { x: 700, y: 20, w: 380, h: 160 }, was: "objects" },
  );
  // A layout's cells go with it; a removed layout's step view becomes its box.
  const layoutGone = boardOf(ok(removeObjects(everyType, ["l1"])));
  assert.ok(!layoutGone.objects.some((object) => object.id === "p1"));
  assert.deepEqual(layoutGone.steps.find((step) => step.id === "st2").view, {
    rect: { x: 600, y: 300, w: 600, h: 400 },
    was: "layout",
  });
  refused(removeObjects(small, ["zz"]), "not-found", /"zz"/);
  refused(removeObjects(small, []), "bad-argument");
});

test("P8: front and back keep the set's order; forward and backward pass one drawn neighbour", () => {
  const order = (to, ids) => idsOf(ok(arrange(STICKIES, ids, to)));
  assert.deepEqual(order("front", ["n2", "n4"]), [
    "n1",
    "n3",
    "n5",
    "n2",
    "n4",
  ]);
  assert.deepEqual(order("back", ["n4", "n2"]), ["n2", "n4", "n1", "n3", "n5"]);
  assert.deepEqual(order("forward", ["n2"]), ["n1", "n3", "n2", "n4", "n5"]);
  assert.deepEqual(order("forward", ["n2", "n3"]), [
    "n1",
    "n4",
    "n2",
    "n3",
    "n5",
  ]);
  assert.deepEqual(order("backward", ["n3"]), ["n1", "n3", "n2", "n4", "n5"]);
  assert.deepEqual(order("backward", ["n3", "n4"]), [
    "n1",
    "n3",
    "n4",
    "n2",
    "n5",
  ]);
  // Already on top (or at the bottom): nothing changes.
  const top = arrange(STICKIES, ["n4", "n5"], "forward");
  assert.equal(top.changed, false);
  assert.equal(top.text, STICKIES);
  assert.equal(arrange(STICKIES, ["n1"], "backward").changed, false);
  // A group draws nothing, so it is no neighbour.
  const grouped = ok(group(STICKIES, ["n4", "n5"]));
  assert.deepEqual(idsOf(grouped), ["n1", "n2", "n3", "n4", "n5", "g1"]);
  const past = ok(arrange(grouped, ["n1"], "front"));
  assert.deepEqual(idsOf(past), ["n2", "n3", "n4", "n5", "g1", "n1"]);
  assert.deepEqual(idsOf(ok(arrange(past, ["n1"], "backward"))), [
    "n2",
    "n3",
    "n4",
    "n1",
    "n5",
    "g1",
  ]);
  // A group brings its members.
  assert.deepEqual(idsOf(ok(arrange(grouped, ["g1"], "back"))), [
    "n4",
    "n5",
    "g1",
    "n1",
    "n2",
    "n3",
  ]);
  refused(arrange(STICKIES, ["n1"], "up"), "bad-argument", /front/);
  refused(arrange(STICKIES, ["n9"], "front"), "not-found");
});

test("group and ungroup: a group sits above its topmost member; ungrouping gives members its place", () => {
  const grouped = group(small, ["n2", "n1"]);
  assert.deepEqual(grouped.ids, ["g1"]);
  const text = ok(grouped);
  assert.deepEqual(lineDiff(small, text), {
    removed: [],
    added: ["  - id: g1", "    type: group", "    members: [ n2, n1 ]"],
  });
  assert.deepEqual(idsOf(text).slice(2, 5), ["n1", "n2", "g1"]);
  refused(group(text, ["n1", "s-api"]), "bad-argument", /already in the group/);
  refused(group(small, ["n1"]), "bad-argument", /two/);
  refused(group(small, ["n1", "zz"]), "not-found");
  refused(group(small, ["n1", "n2"], { id: "n3" }), "duplicate-id");
  assert.deepEqual(
    ok(group(small, ["n1", "n2"], { id: "g-two" })).match(/id: g-two/)?.length,
    1,
  );
  // Ungrouping restores the start byte for byte.
  const back = ungroup(text, ["g1"]);
  assert.deepEqual(back.ids, ["n2", "n1"]);
  assert.equal(ok(back), small);
  refused(
    ungroup(small, ["n1"]),
    "wrong-type",
    /"n1" is a sticky; ungroup needs a group/,
  );
  refused(ungroup(small, ["g9"]), "not-found");
  // A nested group's members join its parent group, and its frame.
  const nested = ok(group(everyType, ["g1", "t1"]));
  const released = boardOf(ok(ungroup(nested, ["g1"])));
  assert.deepEqual(
    released.objects.find((object) => object.id === "g2").members,
    ["n1", "s1", "t1"],
  );
  assert.deepEqual(
    released.objects.find((object) => object.id === "f1").members,
    ["n1", "s1", "l1"],
  );
});

test("frame creates a frame below its lowest member and renames or refits one", () => {
  const created = frame(small, {
    title: "Notes",
    box: { x: -200, y: -100, w: 400, h: 500 },
    members: ["n1", "n2"],
  });
  assert.deepEqual(created.ids, ["f1"]);
  const text = ok(created);
  assert.deepEqual(idsOf(text).slice(0, 4), [
    "f-ingest",
    "f-store",
    "f1",
    "n1",
  ]);
  const board = boardOf(text);
  assert.deepEqual(board.objects.find((o) => o.id === "f1").members, [
    "n1",
    "n2",
  ]);
  assert.deepEqual(
    board.objects.find((o) => o.id === "f-ingest").members,
    ["s-api", "c-calls", "t-note"],
    "a member moves from its old frame",
  );
  assert.ok(text.includes("  - id: f1\n    type: frame\n    title: Notes\n"));
  const renamed = ok(frame(small, { id: "f-store", title: "Event storage" }));
  assert.deepEqual(lineDiff(small, renamed), {
    removed: ["    title: Storage"],
    added: ["    title: Event storage"],
  });
  // A grouped member counts with its own members: the frame never covers them.
  const below = ok(
    frame(ok(group(STICKIES, ["n2", "n3"])), {
      box: { x: 0, y: 0, w: 900, h: 200 },
      members: ["g1", "n4"],
    }),
  );
  assert.deepEqual(idsOf(below), ["n1", "f1", "n2", "n3", "g1", "n4", "n5"]);
  refused(
    frame(small, { id: "n1", title: "x" }),
    "wrong-type",
    /needs a frame/,
  );
  refused(
    frame(small, { title: "No box", members: [] }),
    "bad-argument",
    /box/,
  );
  refused(frame(small, { id: "f-store", members: ["zz"] }), "not-found");
  refused(
    frame(small, { id: "f-store", members: ["f-store"] }),
    "bad-argument",
  );
});

test("connect binds to the sides that face each other, or to a free point", () => {
  const result = connect(small, { from: "n1", to: "n2", label: "asks" });
  assert.deepEqual(result.ids, ["c1"]);
  const text = ok(result);
  assert.deepEqual(lineDiff(small, text).removed, []);
  const connector = objectOf(text, "c1");
  assert.deepEqual(connector.from, { object: "n1", anchor: "bottom" });
  assert.deepEqual(connector.to, { object: "n2", anchor: "top" });
  assert.equal(connector.label, "asks");
  assert.equal(idsOf(text).at(-1), "c1", "a new connector is on top");
  const free = objectOf(
    ok(
      connect(small, {
        from: { object: "s-api", anchor: "left" },
        to: { x: 0.004, y: 5 },
      }),
    ),
    "c1",
  );
  assert.deepEqual(free.from, { object: "s-api", anchor: "left" });
  assert.deepEqual(free.to, { point: { x: 0, y: 5 } });
  refused(
    connect(small, { from: "n1", to: "c-calls" }),
    "wrong-type",
    /connector/,
  );
  refused(connect(everyType, { from: "g1", to: "t1" }), "wrong-type", /group/);
  refused(connect(small, { from: "n1", to: "zz" }), "not-found");
  refused(connect(small, { from: "n1", to: 4 }), "bad-argument");
});

test("P6: duplicate offsets copies by 16, rebinds connectors among them and keeps frames", () => {
  const result = duplicate(small, ["s-api", "s-db"]);
  assert.deepEqual(result.ids, ["s1", "s2"]);
  assert.deepEqual(result.copies, {
    "s-api": "s1",
    "c-calls": "c1",
    "s-db": "s2",
  });
  const text = ok(result);
  assert.deepEqual(lineDiff(small, text).removed.length, 2, "two member lines");
  const board = boardOf(text);
  const byId = Object.fromEntries(board.objects.map((o) => [o.id, o]));
  assert.deepEqual(byId.s1.box, { x: 96, y: 56, w: 200, h: 120 });
  assert.deepEqual(byId.s2.box, { x: 716, y: 56, w: 180, h: 120 });
  assert.equal(byId.s1.label, "Ingest API");
  assert.deepEqual(byId.c1.from, { object: "s1", anchor: "right" });
  assert.deepEqual(byId.c1.to, { object: "s2", anchor: "left" });
  assert.deepEqual(idsOf(text).slice(4, 8), ["s-api", "s1", "c-calls", "c1"]);
  assert.deepEqual(byId["f-ingest"].members, [
    "n1",
    "n2",
    "s-api",
    "c-calls",
    "t-note",
    "s1",
    "c1",
  ]);
  assert.deepEqual(byId["f-store"].members, ["s-db", "p-schema", "n3", "s2"]);
  // A connector with one end outside the set stays single; a free point moves with its copy.
  const one = duplicate(small, ["n3", "c-free"], { offset: 10 });
  assert.deepEqual(one.copies, { n3: "n4", "c-free": "c1" });
  const copied = objectOf(ok(one), "c1");
  assert.deepEqual(copied.from, { object: "n4", anchor: "bottom" });
  assert.deepEqual(copied.to, { point: { x: 1010.5, y: 470.25 } });
  // A duplicated group becomes a new group of the copies; a frame brings its members.
  const groupCopy = boardOf(ok(duplicate(everyType, ["g1"])));
  assert.deepEqual(groupCopy.objects.find((o) => o.id === "g2").members, [
    "n2",
    "s2",
  ]);
  const frameCopy = duplicate(small, ["f-store"]);
  assert.deepEqual(Object.keys(frameCopy.copies).sort(), [
    "f-store",
    "n3",
    "p-schema",
    "s-db",
  ]);
  assert.deepEqual(objectOf(ok(frameCopy), "f1").members, ["s1", "p1", "n4"]);
  refused(duplicate(small, ["zz"]), "not-found");
});

test("P7: translate moves boxes, ink and free connector points; bound ends are never written", () => {
  const moved = ok(translate(small, ["f-store"], 10, -5));
  const byId = Object.fromEntries(boardOf(moved).objects.map((o) => [o.id, o]));
  assert.deepEqual(byId["f-store"].box, { x: 650, y: -105, w: 520, h: 520 });
  assert.deepEqual(byId["s-db"].box, { x: 710, y: 35, w: 180, h: 120 });
  assert.deepEqual(byId.n3.box, { x: 930, y: 15, w: 160, h: 160 });
  // c-calls is bound to the moved s-db but not in the set: its text stays.
  const diff = lineDiff(small, moved);
  assert.ok(diff.removed.every((line) => line.includes("box:")));
  assert.equal(diff.removed.length, 4);
  // A connector in the set moves its free point only; ink moves its origin.
  const free = ok(translate(small, ["c-free", "i-mark"], 1.004, 2));
  assert.deepEqual(lineDiff(small, free), {
    removed: [
      "    to: { point: { x: 1000.5, y: 460.25 } }",
      "    at: { x: -180, y: 380 }",
    ],
    added: [
      "    to: { point: { x: 1001.5, y: 462.25 } }",
      "    at: { x: -179, y: 382 }",
    ],
  });
  // A group moves its members; a layout moves as one box with its cells' members.
  const layout = boardOf(ok(translate(everyType, ["l1"], 0, 100)));
  assert.deepEqual(layout.objects.find((o) => o.id === "l1").box.y, 400);
  assert.deepEqual(layout.objects.find((o) => o.id === "l1").cells[1].box, {
    x: 300,
    y: 200,
    w: 300,
    h: 200,
  });
  assert.equal(layout.objects.find((o) => o.id === "p1").box.y, 100);
  const groupMoved = boardOf(ok(translate(everyType, ["g1"], 5, 0)));
  assert.equal(groupMoved.objects.find((o) => o.id === "n1").box.x, -115);
  assert.equal(groupMoved.objects.find((o) => o.id === "s1").box.x, 85);
  refused(translate(small, ["zz"], 1, 1), "not-found");
  refused(translate(small, ["n1"], "1", 1), "bad-argument");
});

test("setBoxes moves and resizes boxed objects in place, keeping the box's key order", () => {
  const text = ok(
    setBoxes(small, {
      "f-store": { x: 640, y: -100, w: 600.004, h: 520 },
      n1: { x: -150, y: -40, w: 160, h: 160 },
    }),
  );
  assert.deepEqual(lineDiff(small, text), {
    removed: [
      "    box: { y: -100, x: 640, w: 520, h: 520 }",
      "    box: { x: -160, y: -40, w: 160, h: 160 }",
    ],
    added: [
      "    box: { y: -100, x: 640, w: 600, h: 520 }",
      "    box: { x: -150, y: -40, w: 160, h: 160 }",
    ],
  });
  refused(
    setBoxes(small, { "c-calls": { x: 0, y: 0, w: 1, h: 1 } }),
    "wrong-type",
    /"c-calls" is a connector/,
  );
  refused(
    setBoxes(small, { "i-mark": { x: 0, y: 0, w: 1, h: 1 } }),
    "wrong-type",
  );
  refused(setBoxes(small, { zz: { x: 0, y: 0, w: 1, h: 1 } }), "not-found");
  refused(setBoxes(small, { n1: { x: 0, y: 0 } }), "bad-argument");
  refused(setBoxes(small, { n1: { x: 0, y: 0, w: 0, h: 10 } }), "invalid");
});

test("comments, CRLF line ends and untouched lines survive a command", () => {
  const crlf = small.replace(/\n/g, "\r\n");
  const text = ok(
    updateObjects(crlf, [{ id: "n2", set: { text: "Who retries?" } }]),
  );
  assert.ok(!/[^\r]\n/.test(text), "every line ends in CRLF");
  assert.deepEqual(lineDiff(crlf, text), {
    removed: ["    text: Who owns retries?\r"],
    added: ["    text: Who retries?\r"],
  });
  // Hand spacing of untouched flow lines stays as written.
  const tight = small.replace(
    "members: [s-db, p-schema, n3]",
    "members: [s-db,p-schema,n3]",
  );
  const kept = ok(
    updateObjects(tight, [{ id: "n3", set: { text: "Keep 30 days" } }]),
  );
  assert.ok(kept.includes("members: [s-db,p-schema,n3]"));
  assert.ok(kept.startsWith("# Atlas whiteboard: the shared small fixture"));
  // A file without a final newline keeps that, and its author spacing.
  const open = tight.replace(/\n$/, "");
  const openKept = ok(
    updateObjects(open, [{ id: "n3", set: { text: "Keep 30 days" } }]),
  );
  assert.ok(!openKept.endsWith("\n"), "still no final newline");
  assert.deepEqual(lineDiff(open, openKept), {
    removed: ["    text: Retention 30 days"],
    added: ["    text: Keep 30 days"],
  });
  const openCrlf = ok(
    updateObjects(open.replace(/\n/g, "\r\n"), [
      { id: "n3", set: { text: "Keep 30 days" } },
    ]),
  );
  assert.equal(openCrlf, openKept.replace(/\n/g, "\r\n"));
  // A command on the result of a command (the printed form cached) writes what a fresh read
  // of the same text writes.
  const chained = ok(translate(kept, ["s-db"], 4, 0));
  assert.ok(chained.includes("members: [s-db,p-schema,n3]"));
  ok(updateObjects(small, [{ id: "n1", set: { text: "Other text" } }]));
  assert.equal(ok(translate(kept, ["s-db"], 4, 0)), chained);
  // Indentation other than 2 spaces is reprinted whole, comments kept.
  const wide = [
    "# A board indented by 4 spaces.",
    "whiteboard: 1",
    "title: Wide",
    "objects:",
    "    - id: n1 # the first note",
    "      type: sticky",
    "      box: {x: 0, y: 0, w: 160, h: 160}",
    "    - id: n3",
    "      type: sticky",
    "      box: {x: 200, y: 0, w: 160, h: 160}",
    "",
  ].join("\n");
  assert.deepEqual(loadWhiteboard(wide).diagnostics, []);
  const reprinted = ok(
    updateObjects(wide, [{ id: "n3", set: { text: "Keep 30 days" } }]),
  );
  assert.ok(reprinted.includes("\n  - id: n1 # the first note\n"));
  assert.ok(reprinted.startsWith("# A board indented by 4 spaces.\n"));
  assert.equal(objectOf(reprinted, "n3").text, "Keep 30 days");
});

test("E3: one object of each type, edited, grouped, framed and reordered, reloads object for object", () => {
  let text = "whiteboard: 1\ntitle: E3\nobjects: []\n";
  const box = (x, y, w = 100, h = 80) => ({ x, y, w, h });
  text = ok(
    insertObjects(text, [
      { type: "sticky", box: box(0, 0), text: "Idea" },
      { type: "text", box: box(200, 0), text: "Heading" },
      { type: "shape", shape: "cylinder", box: box(400, 0), label: "Store" },
      {
        type: "ink",
        at: { x: 0, y: 200 },
        points: [
          [0, 0],
          [10, 5, 0.5],
        ],
      },
      { type: "image", media: "media-01", box: box(200, 200), alt: "Photo" },
      {
        type: "placement",
        asset: "doc-1",
        resolution: "live",
        box: box(400, 200),
      },
      {
        type: "layout",
        layout: "grid",
        box: box(0, 400, 400, 200),
        cells: [{ id: "l1c1", box: box(0, 0, 200, 200), members: [] }],
      },
    ]),
  );
  text = ok(connect(text, { from: "n1", to: "s1", arrow: "end" }));
  text = ok(updateObjects(text, [{ id: "n1", set: { text: "Better idea" } }]));
  text = ok(group(text, ["n1", "t1"]));
  text = ok(
    frame(text, {
      title: "Draft",
      box: box(-50, -50, 700, 400),
      members: ["g1", "s1"],
    }),
  );
  text = ok(frame(text, { id: "f1", title: "Reviewed" }));
  text = ok(arrange(text, ["im1"], "front"));
  text = ok(setBoxes(text, { s1: box(420, 10, 120, 90) }));
  const expected = normalizeWhiteboard({
    whiteboard: 1,
    title: "E3",
    objects: [
      {
        id: "f1",
        type: "frame",
        title: "Reviewed",
        box: box(-50, -50, 700, 400),
        members: ["g1", "s1"],
      },
      { id: "n1", type: "sticky", box: box(0, 0), text: "Better idea" },
      { id: "t1", type: "text", box: box(200, 0), text: "Heading" },
      { id: "g1", type: "group", members: ["n1", "t1"] },
      {
        id: "s1",
        type: "shape",
        shape: "cylinder",
        box: box(420, 10, 120, 90),
        label: "Store",
      },
      {
        id: "i1",
        type: "ink",
        at: { x: 0, y: 200 },
        points: [
          [0, 0],
          [10, 5, 0.5],
        ],
      },
      {
        id: "p1",
        type: "placement",
        asset: "doc-1",
        resolution: "live",
        box: box(400, 200),
      },
      {
        id: "l1",
        type: "layout",
        layout: "grid",
        box: box(0, 400, 400, 200),
        cells: [{ id: "l1c1", box: box(0, 0, 200, 200), members: [] }],
      },
      {
        id: "c1",
        type: "connector",
        from: { object: "n1", anchor: "right" },
        to: { object: "s1", anchor: "left" },
        arrow: "end",
      },
      {
        id: "im1",
        type: "image",
        media: "media-01",
        box: box(200, 200),
        alt: "Photo",
      },
    ],
  });
  assert.deepEqual(boardOf(text), expected);
  // Every object type appears once.
  assert.equal(new Set(expected.objects.map((o) => o.type)).size, 10);
});

test("E6: twelve commands, each one text-to-text step whose before-text is the prior text", () => {
  const steps = [
    (t) =>
      insertObjects(t, [
        { type: "sticky", box: { x: 0, y: 600, w: 160, h: 160 } },
      ]),
    (t) => updateObjects(t, [{ id: "n4", set: { text: "Added" } }]),
    (t) => translate(t, ["n4"], 40, 0),
    (t) => setBoxes(t, { n4: { x: 40, y: 600, w: 200, h: 160 } }),
    (t) => connect(t, { from: "n4", to: "n2" }),
    (t) => group(t, ["n4", "n2"]),
    (t) => arrange(t, ["g1"], "back"),
    (t) => duplicate(t, ["t-note"]),
    (t) => frame(t, { id: "f-store", title: "Store" }),
    (t) => ungroup(t, ["g1"]),
    (t) => updateObjects(t, [{ id: "s-api", set: { locked: true } }]),
    (t) => removeObjects(t, ["n4"]),
  ];
  const before = [];
  let text = small;
  for (const [index, step] of steps.entries()) {
    const result = step(text);
    assert.equal(result.ok, true, `command ${index + 1}: ${result.detail}`);
    assert.equal(result.changed, true, `command ${index + 1} changes the text`);
    assert.notEqual(result.text, text);
    boardOf(result.text);
    before.push(text);
    text = result.text;
  }
  assert.equal(before.length, 12);
  // Each command is one text-to-text step whose before-text is the prior text: the chain starts
  // at the start byte for byte and every step's before-text is the text the step before wrote.
  // (Undo through a real history is the history deliverable's proof.)
  assert.equal(before[0], small);
  for (let i = 1; i < before.length; i += 1)
    assert.notEqual(before[i], before[i - 1]);
  // The comments of the start survive all twelve commands.
  assert.ok(text.includes("# frames sit at the bottom of the z-order"));
  assert.ok(text.startsWith("# Atlas whiteboard: the shared small fixture"));
});

/** Two blocks of `count` different lines that change places. */
const swapped = (count) => {
  const one = Array.from({ length: count }, (_, i) => `a${i}`);
  const two = Array.from({ length: count }, (_, i) => `b${i}`);
  return [
    [...one, ...two],
    [...two, ...one],
  ];
};

test("comparing lines takes bounded steps and memory, and every match is an equal line in order", () => {
  for (const [a, b] of [
    swapped(20),
    swapped(5_000),
    swapped(75_000),
    // Nothing in common, and nothing but repeated lines.
    [swapped(50_000)[0], swapped(50_000)[0].map((line) => `${line}x`)],
    [
      Array.from({ length: 60_000 }, (_, i) => `${(i * 7) % 5}`),
      Array.from({ length: 60_000 }, (_, i) => `${(i * 3) % 5}`),
    ],
  ]) {
    const work = { steps: 0, cells: 0 };
    const from = matchLines(a, b, work);
    let last = -1;
    for (const [j, i] of from.entries()) {
      if (i < 0) continue;
      assert.ok(i > last && a[i] === b[j], `line ${j} stands for ${i}`);
      last = i;
    }
    const lines = a.length + b.length;
    // Fixed numbers, not `LINE_MATCH_LIMITS`: raising the limits must fail here.
    assert.ok(work.steps > 0 && work.cells > 0);
    assert.ok(
      work.cells <= 1_010_000 + 10 * lines,
      `${lines} lines: ${work.cells} cells`,
    );
    assert.ok(
      work.steps <= 10_001_000 + 40 * lines,
      `${lines} lines: ${work.steps} steps`,
    );
  }
  // A moved block of lines that occur once is still found beyond the limits.
  const [a, b] = swapped(5_000);
  assert.equal(matchLines(a, b).filter((i) => i >= 0).length, 5_000);
});

test("a change beyond the line comparison's bound stores the right board and keeps every comment", () => {
  const count = 4_000;
  const block = (id) =>
    `  # above ${id}\n  - id: ${id} # beside ${id}\n    type: text\n    box: {x: 0, y: 0, w: 100, h: 100}\n    text: |-\n${Array.from(
      { length: count },
      (_, i) => `      ${id} ${i}`,
    ).join("\n")}\n`;
  const text = `title: B\nwhiteboard: 1\nobjects:\n  - id: n1\n    type: sticky\n    box: {x: 0, y: 0, w: 10, h: 10}\n${block("a")}${block("b")}`;
  const before = loadWhiteboard(text).board.objects;
  const result = arrange(text, ["a"], "front");
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 300));
  assert.deepEqual(loadWhiteboard(result.text).board.objects, [
    before[0],
    before[2],
    before[1],
  ]);
  for (const comment of ["# above a", "# beside a", "# above b", "# beside b"])
    assert.ok(result.text.includes(comment), comment);
  assert.ok(result.text.includes("box: {x: 0, y: 0, w: 10, h: 10}"));
});

test("a connector attaches to an ink stroke of 130,000 points", () => {
  const points = Array.from(
    { length: 130_000 },
    (_, i) => `[${i % 97},${i % 89}]`,
  ).join(",");
  const text = `title: B\nwhiteboard: 1\nobjects:\n  - id: i1\n    type: ink\n    at: { x: 0, y: 0 }\n    points: [${points}]\n`;
  const result = connect(text, {
    from: "i1",
    to: { point: { x: 400, y: 40 } },
  });
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 300));
  assert.match(result.text, /from: \{ object: i1, anchor: right \}/);
});
