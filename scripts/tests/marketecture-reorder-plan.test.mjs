// DG-93 D2c - the planner: where a drag lands among siblings, and which weights put a boundary
// where the pointer is. Read from the real compiled scene (the starters), not from stubs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(join(root, path), {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const edit = await load("src/spec/dialect/marketecture-edit.ts");
const { compileText } = await load("src/state/compile-text.ts");
const plan = await load("src/layout/marketecture-plan.ts");

const starter = (name) =>
  readFileSync(
    join(root, `workspace/starters/marketecture/${name}.yaml`),
    "utf8",
  );
const regionsOf = (text) => {
  const compiled = compileText(text);
  assert.equal(compiled.ok, true);
  return plan.planRegions(compiled.graph.nodes);
};
/** What the canvas hook passes: each child's intrinsic floor along the region's axis. */
const minimaOf = (text, region) => {
  const compiled = compileText(text);
  return plan.intrinsicMinima(region, compiled.graph);
};
const ok = (result) => {
  assert.ok("text" in result, result.error);
  return result.text;
};
const centre = (r) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });

test("planInsert: the dragged centre picks the index and the bar sits between siblings", () => {
  const pillars = regionsOf(starter("pillars")).get("pillars");
  assert.deepEqual(
    pillars.items.map((i) => i.id),
    ["first", "second", "third"],
  );
  assert.equal(pillars.direction, "row");
  const [first, second, third] = pillars.items;
  // past the second pillar's centre: after it
  const past = plan.planInsert(pillars, "first", {
    x: centre(second.rect).x + 5,
    y: centre(second.rect).y,
  });
  assert.deepEqual(past.order, ["second", "first", "third"]);
  assert.equal(past.index, 1);
  assert.ok(
    past.guide.x > second.rect.x + second.rect.width - 4 &&
      past.guide.x < third.rect.x,
  );
  // back over its own slot: unchanged
  assert.deepEqual(
    plan.planInsert(pillars, "first", centre(first.rect)).order,
    ["first", "second", "third"],
  );
  // before everything
  assert.deepEqual(
    plan.planInsert(pillars, "third", { x: pillars.content.x, y: 0 }).order,
    ["third", "first", "second"],
  );
  assert.equal(plan.planInsert(pillars, "nope", { x: 0, y: 0 }), null);
  // keyboard
  assert.deepEqual(plan.nudgeOrder(pillars, "first", 1), [
    "second",
    "first",
    "third",
  ]);
  assert.equal(plan.nudgeOrder(pillars, "first", -1), null);
  assert.equal(
    plan.moveAnnouncement(pillars, ["second", "first", "third"], "first"),
    "First pillar moved to position 2 of 3, after Second pillar.",
  );
});

test("planInsert in a column compares heights", () => {
  const regions = regionsOf(starter("pillars"));
  const column = regions.get("first");
  assert.equal(column.direction, "column");
  const [one, two] = column.items;
  const past = plan.planInsert(column, one.id, {
    x: centre(two.rect).x,
    y: centre(two.rect).y + 4,
  });
  assert.deepEqual(past.order, [two.id, one.id]);
  assert.ok(past.guide.width > past.guide.height, "a horizontal bar");
});

test("planWeights: the two neighbours trade size, and the layout agrees with the plan", () => {
  // `classic` leaves the pillars a little slack above their intrinsic width (the base band is
  // wider); the compact icon-led default lays them out at exactly that width, with none to trade.
  const text = starter("pillars").replace(
    "kind: marketecture",
    "kind: marketecture\nitems: classic",
  );
  const pillars = regionsOf(text).get("pillars");
  const [first, second, third] = pillars.items;
  const minima = minimaOf(text, pillars);
  const move = plan.planWeights(pillars, 0, 60, minima);
  assert.ok(move);
  assert.deepEqual(Object.keys(move.weights), ["first", "second"]);
  const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
  assert.ok(
    Math.abs(sum(move.sizes) - (first.rect.width + second.rect.width)) < 0.01,
  );
  assert.ok(move.weights.first > move.weights.second);
  // write the weights and draw again: the pillars have the planned widths
  const written = ok(
    edit.setWeight(
      ok(edit.setWeight(text, "first", move.weights.first)),
      "second",
      move.weights.second,
    ),
  );
  const after = regionsOf(written).get("pillars");
  for (const item of after.items.slice(0, 2))
    assert.ok(
      Math.abs(item.rect.width - move.sizes[item.id]) < 1.5,
      `${item.id}: ${item.rect.width} vs ${move.sizes[item.id]}`,
    );
  assert.ok(Math.abs(after.items[2].rect.width - third.rect.width) < 1.5);
  // never below the intrinsic floor, and nothing to do when nothing would change
  const floor = new Map([["second", second.rect.width - 10]]);
  const clamped = plan.planWeights(pillars, 0, 500, floor);
  assert.ok(Math.abs(clamped.sizes.second - (second.rect.width - 10)) < 0.01);
  assert.equal(plan.planWeights(pillars, 0, 0), null);
  // a keyboard step grows the focused child against its neighbour (the last: its previous one)
  const grown = plan.nudgeWeight(pillars, "third", 1, 24);
  assert.equal(grown.gap, 1);
  assert.ok(grown.plan.sizes.third > third.rect.width);
});

test("children with no weight get one on their first resize, and the others stay put", () => {
  const text = `diagram: "2"
kind: marketecture
regions:
  - id: row
    type: row
    children:
      - { id: a, label: Alpha }
      - { id: b, label: Bravo }
      - { id: c, label: Charlie }
`;
  const row = regionsOf(text).get("row");
  const move = plan.planWeights(row, 0, 30);
  assert.ok(move);
  const written = ok(
    edit.setWeight(
      ok(edit.setWeight(text, "a", move.weights.a)),
      "b",
      move.weights.b,
    ),
  );
  assert.ok(!/id: c[^\n]*weight/.test(written), "c is untouched");
  const after = regionsOf(written).get("row");
  assert.ok(
    Math.abs(after.items[2].rect.width - row.items[2].rect.width) < 1.5,
    "c keeps its width",
  );
});

test("a grid takes no weights; a hub of three or more neither", () => {
  const capability = regionsOf(starter("capability-map"));
  assert.ok([...capability.values()].some((r) => r.grid && !r.weighted));
  const hub = regionsOf(starter("hub"));
  assert.ok(
    [...hub.values()].some((r) => r.items.length >= 3 && !r.weighted),
    "a hub with three children has no weight",
  );
});
