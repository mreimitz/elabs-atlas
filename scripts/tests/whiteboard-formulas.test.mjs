/**
 * DG-596 (M6): named values and calculations on a whiteboard.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  calcNames,
  calculateBoard,
  drawnText,
  findCalcs,
  replaceCalc,
} from "../../src/spec/whiteboard-formulas.mjs";

const sticky = (id, name, text) => ({ id, type: "sticky", name, text });
const board = (teamA = "12") => [
  sticky("a", "Team A", teamA),
  sticky("b", "Team B", "8"),
  { id: "t", type: "text", text: "Total :calc[{Team A} + {Team B}]" },
];

test("the acceptance example: Total 20, then 23 after Team A changes", () => {
  const first = calculateBoard(board());
  assert.equal(drawnText(first, "t", ""), "Total 20");
  const next = calculateBoard(board("15"), { previous: first });
  assert.equal(drawnText(next, "t", ""), "Total 23");
});

test("only what depends on a changed object is calculated again", () => {
  const objects = [
    ...board(),
    sticky("c", "Other", "5"),
    { id: "u", type: "text", text: "Other :calc[{Other} * 2]" },
  ];
  const first = calculateBoard(objects);
  assert.deepEqual([...first.recalculated].sort(), ["t", "u"]);
  const changed = objects.map((o) => (o.id === "a" ? { ...o, text: "15" } : o));
  const next = calculateBoard(changed, { previous: first });
  assert.deepEqual([...next.recalculated], ["t"]);
  assert.equal(drawnText(next, "u", ""), "Other 10");
  assert.equal(drawnText(next, "t", ""), "Total 23");
});

test("a change reaches a calculation that reads a calculation", () => {
  const objects = [
    sticky("a", "A", "2"),
    sticky("b", "B", ":calc[{A} * 10]"),
    { id: "t", type: "text", text: ":calc[{B} + 1]" },
  ];
  const first = calculateBoard(objects);
  assert.equal(drawnText(first, "t", ""), "21");
  const next = calculateBoard(
    objects.map((o) => (o.id === "a" ? { ...o, text: "3" } : o)),
    { previous: first },
  );
  assert.equal(drawnText(next, "t", ""), "31");
  assert.equal(drawnText(next, "b", ""), "30");
});

test("a calculation that needs itself is drawn as a dash and says so", () => {
  const model = calculateBoard([
    sticky("a", "A", ":calc[{B} + 1]"),
    sticky("b", "B", ":calc[{A} + 1]"),
    { id: "t", type: "text", text: "Sum :calc[{A}]" },
  ]);
  assert.equal(drawnText(model, "a", ""), "—");
  assert.equal(drawnText(model, "b", ""), "—");
  assert.equal(drawnText(model, "t", ""), "Sum —");
  assert.equal(
    model.drawn.get("a").calcs[0].note,
    "This calculation uses itself",
  );
});

test("a calculation reading its own object is a circle", () => {
  const model = calculateBoard([
    { id: "t", type: "text", name: "Total", text: "x :calc[{Total} + 1]" },
  ]);
  assert.equal(drawnText(model, "t", ""), "x —");
});

test("a sticky that is not one number or date is not a value", () => {
  const objects = [
    sticky("n", "Note", "hello"),
    sticky("m", "Mixed", "12 apples"),
    { id: "t", type: "text", text: "A :calc[{Note} + 1]" },
  ];
  assert.deepEqual(calcNames(objects), []);
  const model = calculateBoard(objects);
  assert.equal(model.valueOf("Note").value.error, "#VALUE!");
  assert.equal(
    model.drawn.get("t").calcs[0].note,
    "“Note” is not a number or a date",
  );
  assert.equal(model.valueOf("Mixed").value.error, "#VALUE!");
});

test("an unknown name is an error in words, not a crash", () => {
  const model = calculateBoard([
    { id: "t", type: "text", text: ":calc[{Nobody}]" },
  ]);
  assert.match(model.drawn.get("t").calcs[0].note, /no value named “Nobody”/u);
});

test("calc spans: quotes, settings and an unclosed one", () => {
  const [one, two] = findCalcs(
    'a :calc[IF(1, "]", 2)]{format=percent decimals=1} b :calc[2]',
  );
  assert.equal(one.formula, 'IF(1, "]", 2)');
  assert.equal(one.format, "percent");
  assert.equal(one.decimals, 1);
  assert.equal(two.formula, "2");
  assert.deepEqual(findCalcs("x :calc[1 + "), []);
});

test("replaceCalc changes one calculation and keeps its settings", () => {
  assert.equal(
    replaceCalc("a :calc[1]{format=percent} b :calc[2]", 0, "3"),
    "a :calc[3]{format=percent} b :calc[2]",
  );
});

test("names for the editor: values only", () => {
  assert.deepEqual(
    calcNames(board()).map((n) => n.key),
    ["Team A", "Team B"],
  );
});
