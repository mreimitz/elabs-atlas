/**
 * DG-534: a run of edit commands sharing one `session` (src/spec/whiteboard-edit.mjs) reads the
 * board once, and answers exactly what the same commands answer one by one: the same bytes, the
 * same refusals.
 *
 * The one-by-one side runs in a second instance of the module, because the module remembers the
 * last text it printed and the two sides must not share that.
 */
import assert from "node:assert/strict";
import test from "node:test";
import * as together from "../../src/spec/whiteboard-edit.mjs";
import * as single from "../../src/spec/whiteboard-edit.mjs?one-by-one";
import {
  WHITEBOARD_REREAD_CHARACTERS,
  applyWhiteboardOperations,
} from "../../server/managed/whiteboard-operations.mjs";
import { loadWhiteboard } from "../../src/spec/whiteboard-source.mjs";

const TEXTS = [
  "One",
  "a: b",
  "yes",
  "a\nb",
  "a\n\n",
  " x",
  "",
  'it\'s "q"',
  "- l",
  "x #y",
  "\n\na",
  "a\r\nb",
];

/** A repeatable source of numbers in [0, 1). */
function random(seed) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/** A small valid board in one of many layouts: spacing, comments, blank lines, line ends. */
function boardText(next, pick) {
  const comments = pick([0, 0, 0.1, 0.5]);
  const blanks = pick([0, 0, 0.2]);
  const tight = next() < 0.4;
  const flow = (line) =>
    tight ? line.replace(/([{[]) /g, "$1").replace(/ ([}\]])/g, "$1") : line;
  const lines = ["title: T", "whiteboard: 1", "objects:"];
  const between = (indent) => {
    if (next() < blanks) lines.push("");
    if (next() < comments) lines.push(`${indent}# note`);
  };
  const count = 2 + Math.floor(next() * 6);
  for (let i = 1; i <= count; i += 1) {
    between("  ");
    lines.push(
      `  - id: n${i}${next() < comments ? " # first" : ""}`,
      "    type: sticky",
      flow(`    box: { x: ${i * 10}, y: 0, w: 80, h: 80 }`),
    );
    if (next() < 0.1) lines.push("    locked: true");
    if (next() < 0.2)
      lines.push(
        `    text: ${pick(["|", "|-", "|+"])}`,
        "      one",
        "      two",
      );
    else lines.push(`    text: ${JSON.stringify(pick(TEXTS))}`);
  }
  if (next() < 0.6)
    lines.push(
      "  - id: g1",
      "    type: group",
      flow("    members: [ n1, n2 ]"),
    );
  if (next() < 0.5)
    lines.push(
      "  - id: f1",
      "    type: frame",
      "    title: Area",
      flow("    box: { x: 0, y: 0, w: 900, h: 400 }"),
      flow("    members: [ n1 ]"),
    );
  if (next() < 0.5) {
    between("");
    lines.push(
      "steps:",
      "  - id: st1",
      "    title: S",
      flow("    view: { objects: [ n1 ] }"),
    );
  }
  return lines.join(next() < 0.15 ? "\r\n" : "\n") + "\n";
}

/** One command, as `[name, ...arguments]`, on the board `value`. */
function command(value, next, pick) {
  const ids = value.objects.map((object) => object.id);
  const some = () => [...new Set([pick(ids), pick(ids)])];
  const of = (type) =>
    value.objects.filter((o) => o.type === type).map((o) => o.id);
  const box = { x: Math.floor(next() * 500), y: 5, w: 50, h: 50 };
  return pick([
    () => ["arrange", some(), pick(single.ARRANGE_TARGETS)],
    () => ["arrange", some(), pick(single.ARRANGE_TARGETS)],
    () => ["insertObjects", [{ type: "sticky", box, text: pick(TEXTS) }]],
    () => ["group", some()],
    () => ["ungroup", of("group").slice(0, 1)],
    () => ["frame", { title: pick(TEXTS), box, members: some() }],
    () => ["frame", { id: of("frame")[0] ?? "none", members: some() }],
    () => ["connect", { from: pick(ids), to: { point: { x: 1, y: 2 } } }],
    () => ["updateObjects", [{ id: pick(ids), set: { locked: next() < 0.5 } }]],
  ])();
}

test("commands sharing a session answer what they answer one by one", () => {
  let held = 0;
  let refused = 0;
  for (let seed = 1; seed <= 250; seed += 1) {
    const next = random(seed * 7919);
    const pick = (list) => list[Math.floor(next() * list.length)];
    let text = boardText(next, pick);
    assert.deepEqual(loadWhiteboard(text).diagnostics, [], text);
    const session = {};
    for (let step = 0; step < 8; step += 1) {
      const [name, ...args] = command(loadWhiteboard(text).board, next, pick);
      if (session.held?.text === text) held += 1;
      const expected = single[name](text, ...structuredClone(args), {});
      const actual = together[name](text, ...structuredClone(args), {
        session,
      });
      assert.deepEqual(
        actual,
        expected,
        `seed ${seed}, step ${step}: ${name} ${JSON.stringify(args)}\n${text}`,
      );
      if (expected.ok) text = expected.text;
      else refused += 1;
    }
  }
  // The comparison means something: boards were held, and refusals were compared.
  assert.ok(held > 300, `held ${held}`);
  assert.ok(refused > 50, `refused ${refused}`);
});

const stickies = (count) =>
  `title: Big\nwhiteboard: 1\nobjects:\n${Array.from(
    { length: count },
    (_, i) =>
      `  - id: n${i + 1}\n    type: sticky\n    box: { x: ${i}, y: 0, w: 80, h: 80 }\n    text: Note ${i}\n`,
  ).join("")}`;

test("a session keeps the board it read from one command to the next", () => {
  const session = {};
  let text = stickies(20);
  let document = null;
  for (let i = 1; i <= 6; i += 1) {
    const result = together.arrange(text, [`n${i}`], "front", { session });
    assert.equal(result.ok, true, JSON.stringify(result));
    text = result.text;
    assert.equal(session.held?.text, text, `held after command ${i}`);
    if (document)
      assert.equal(session.held.document, document, "not read again");
    document = session.held.document;
  }
});

test("a run of typed operations answers what one call for each answers, and the refusal names its operation", () => {
  const text = stickies(12);
  const operations = [
    { op: "arrange", ids: ["n1"], to: "front" },
    {
      op: "insert",
      type: "sticky",
      box: { x: 1, y: 2, w: 3, h: 4 },
      text: "a: b",
    },
    { op: "group", ids: ["n2", "n3"] },
    { op: "update", id: "n5", set: { locked: true } },
    { op: "connect", from: "n4", to: "n5" },
    {
      op: "frame",
      title: "Area",
      box: { x: 0, y: 0, w: 900, h: 90 },
      members: ["n6"],
    },
    { op: "ungroup", ids: ["g1"] },
  ];
  let expected = text;
  for (const operation of operations) {
    const one = applyWhiteboardOperations(expected, [operation]);
    assert.equal(one.ok, true, JSON.stringify(one));
    expected = one.text;
  }
  const all = applyWhiteboardOperations(text, operations);
  assert.equal(all.ok, true, JSON.stringify(all));
  assert.equal(all.text, expected);
  const refused = applyWhiteboardOperations(text, [
    ...operations,
    { op: "arrange", ids: ["n5"], to: "back" },
    { op: "arrange", ids: ["n1"], to: "back" },
  ]);
  assert.equal(refused.ok, false);
  assert.equal(refused.index, operations.length);
  assert.equal(refused.reason, "locked");
});

/** One operation of either kind on the board `value`; new IDs come from `fresh`. */
function operation(value, next, pick, fresh) {
  const ids = value.objects.map((object) => object.id);
  const elements = [...ids, ...(value.steps ?? []).map((step) => step.id)];
  const box = { x: Math.floor(next() * 500), y: 5, w: 50, h: 50 };
  const generic = next() < 0.5;
  return pick(
    generic
      ? [
          () => ({
            op: "add",
            list: "objects",
            item: { id: fresh(), type: "sticky", box, text: pick(TEXTS) },
            ...(next() < 0.5 ? { index: Math.floor(next() * 3) } : {}),
          }),
          () => ({
            op: "add",
            list: "steps",
            item: { id: fresh(), title: "S", view: { objects: [pick(ids)] } },
          }),
          () => ({ op: "update", id: pick(ids), set: { box } }),
          () => ({ op: "update", id: pick(ids), set: { text: pick(TEXTS) } }),
          () => ({ op: "remove", id: pick(elements) }),
          () => ({ op: "reorder", id: pick(elements), index: 0 }),
          () => ({ op: "reorder", id: pick(ids), index: ids.length - 1 }),
        ]
      : [
          () => ({
            op: "arrange",
            ids: [pick(ids)],
            to: pick(single.ARRANGE_TARGETS),
          }),
          () => ({ op: "insert", type: "sticky", box, text: pick(TEXTS) }),
          () => ({ op: "group", ids: [...new Set([pick(ids), pick(ids)])] }),
          () => ({ op: "connect", from: pick(ids), to: { point: box } }),
          () => ({
            op: "frame",
            title: pick(TEXTS),
            box,
            members: [pick(ids)],
          }),
        ],
  )();
}

test("generic and typed operations carry one board: their text is the one that reading it at every switch gives (a comment below one item and above the next may move otherwise)", () => {
  let carried = 0;
  let switches = 0;
  for (let seed = 1; seed <= 250; seed += 1) {
    const next = random(seed * 6133);
    const pick = (list) => list[Math.floor(next() * list.length)];
    let count = 0;
    const fresh = () => `q${(count += 1)}`;
    const text = boardText(next, pick);
    // Alternating runs of one kind; `expected` is one call for each run, so each is read anew.
    const operations = [];
    let runs = [];
    let expected = text;
    const seen = new Set();
    for (let step = 0; step < 8; step += 1) {
      const board = loadWhiteboard(expected).board;
      if (!board?.objects.length) break;
      for (const id of together.declaredIds(board)) seen.add(id);
      const one = operation(board, next, pick, fresh);
      const typed = !["add", "update", "remove", "reorder"].includes(one.op);
      const last = runs.at(-1);
      const tried =
        last?.typed === typed
          ? [
              ...runs.slice(0, -1),
              { ...last, operations: [...last.operations, one] },
            ]
          : [
              ...runs,
              { typed, operations: [one], from: expected, avoidIds: [...seen] },
            ];
      const result = applyWhiteboardOperations(
        tried.at(-1).from,
        tried.at(-1).operations,
        { avoidIds: tried.at(-1).avoidIds },
      );
      if (!result.ok) continue;
      runs = tried;
      expected = result.text;
      operations.push(one);
    }
    if (operations.length === 0) continue;
    const session = {};
    const all = applyWhiteboardOperations(text, operations, { session });
    assert.equal(all.ok, true, `${JSON.stringify(all)}\n${text}`);
    assert.equal(
      all.text,
      expected,
      `seed ${seed}: ${JSON.stringify(operations)}\n${text}`,
    );
    switches += runs.length - 1;
    carried += Math.max(0, runs.length - 1 - (session.reads ?? 0));
  }
  assert.ok(switches > 400, `switches ${switches}`);
  assert.ok(carried > 200, `carried ${carried}`);
});

const alternating = (count) =>
  Array.from({ length: count }, (_, i) =>
    i % 2
      ? { op: "insert", type: "sticky", box: { x: i, y: 9, w: 9, h: 9 } }
      : { op: "update", id: `n${i + 1}`, set: { text: `Changed ${i}` } },
  );

test("64 alternating operations read the board no second time, with comments, blank lines and tight spacing", () => {
  const plain = stickies(300);
  const boards = {
    plain,
    commented: plain.replace(/ {2}- id: n(\d*5)\n/g, "\n  # note $1\n$&"),
    tight: plain.replace(/\{ /g, "{").replace(/ \}/g, "}"),
  };
  for (const [name, text] of Object.entries(boards)) {
    const session = {};
    const result = applyWhiteboardOperations(text, alternating(64), {
      session,
    });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(session.reads ?? 0, 0, `${name}: whole reads`);
    // Only the changed and new items are read again.
    assert.ok(session.characters > 0, name);
    assert.ok(
      session.characters < 64 * 150,
      `${name}: ${session.characters} characters read again`,
    );
  }
});

test("a call that would read too much again is refused, and names the way out", () => {
  // One box indented further than the printer does: each command's text is read back to check it.
  const long = "word ".repeat(1000);
  const text = stickies(200)
    .replace(/text: Note/g, `text: ${long}`)
    .replace(
      "box: { x: 199, y: 0, w: 80, h: 80 }",
      "box:\n            x: 199\n            y: 0\n            w: 80\n            h: 80",
    );
  const typed = (count) =>
    Array.from({ length: count }, (_, i) => ({
      op: "arrange",
      ids: [`n${i + 1}`],
      to: "front",
    }));
  const session = {};
  const few = applyWhiteboardOperations(text, typed(5), { session });
  assert.equal(few.ok, true, JSON.stringify(few));
  assert.equal(session.reads, 5);
  const many = {};
  const refused = applyWhiteboardOperations(text, typed(64), { session: many });
  assert.equal(refused.ok, false);
  assert.equal(refused.reason, "bad-argument");
  assert.match(refused.message, /smaller calls/);
  assert.equal(many.reads, refused.index);
  assert.ok(many.reads * text.length <= WHITEBOARD_REREAD_CHARACTERS);
});
