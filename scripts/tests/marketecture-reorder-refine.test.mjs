// DG-93 D2c refine round 1: the first resize with spare room, labels that need quoting, and one
// announcement through one live region.
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ReactFlowProvider } from "@xyflow/react";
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
const store = await load("src/nodes/marketecture/reorder-store.ts");
const { ReorderOverlay } = await load(
  "src/nodes/marketecture/reorder-overlay.tsx",
);

const regionsOf = (text) => {
  const compiled = compileText(text);
  assert.equal(compiled.ok, true);
  return plan.planRegions(compiled.graph.nodes);
};
const minimaOf = (text, region) =>
  plan.intrinsicMinima(region, compileText(text).graph);
const ok = (result) => {
  assert.ok("text" in result, result.error);
  return result.text;
};

const SPARE = `diagram: "2"
kind: marketecture
regions:
  - id: wide
    type: band
    children:
      - { id: w1, label: A long capability name here, size: chip }
      - { id: w2, label: Another long capability name, size: chip }
      - { id: w3, label: And one more long name too, size: chip }
      - { id: w4, label: Plus a fourth long one, size: chip }
  - id: row
    type: row
    children:
      - { id: a, label: Alpha, size: card, caption: One }
      - { id: b, label: Bravo, size: card, caption: Two }
      - { id: c, label: Charlie, size: card, caption: Three }
`;

const widthOf = (region, id) =>
  region.items.find((i) => i.id === id).rect.width;
const applied = (text, weights) => {
  let next = text;
  for (const [id, weight] of Object.entries(weights))
    next = ok(edit.setWeight(next, id, weight));
  return next;
};

test("the first resize in a row with spare room: siblings keep their size, the preview matches the layout", () => {
  const before = regionsOf(SPARE).get("row");
  const spare =
    before.content.width -
    before.items.reduce((sum, i) => sum + i.rect.width, 0) -
    before.gaps.reduce((sum, g) => sum + g.width, 0);
  assert.ok(spare > 20, `the row has spare room (${spare})`);
  for (const gap of [0, 1]) {
    const move = plan.planWeights(before, gap, 30, minimaOf(SPARE, before));
    assert.ok(move, `gap ${gap}`);
    const ids = Object.keys(move.weights);
    const after = regionsOf(applied(SPARE, move.weights)).get("row");
    for (const id of ids)
      assert.ok(
        Math.abs(widthOf(after, id) - move.sizes[id]) < 1.5,
        `gap ${gap} ${id}: ${widthOf(after, id)} vs planned ${move.sizes[id]}`,
      );
    for (const item of before.items.filter((i) => !ids.includes(i.id)))
      assert.ok(
        Math.abs(widthOf(after, item.id) - item.rect.width) < 1.5,
        `gap ${gap}: ${item.id} keeps its width`,
      );
    const [first, second] = after.items.filter((i) => ids.includes(i.id));
    assert.ok(
      Math.abs(
        (first.rect.x + first.rect.width + second.rect.x) / 2 - move.boundary,
      ) < 2,
      `gap ${gap}: the boundary is where the preview put it`,
    );
  }
  // The last two: nothing follows them, so the first child does not move at all.
  const last = plan.planWeights(before, 1, 20, minimaOf(SPARE, before));
  const after = regionsOf(applied(SPARE, last.weights)).get("row");
  assert.ok(Math.abs(after.items[0].rect.x - before.items[0].rect.x) < 1.5);
  assert.ok(Math.abs(widthOf(after, "a") - widthOf(before, "a")) < 1.5);
});

test("with no spare room and no weights nothing can be resized (every child is at its floor)", () => {
  // `sheet: free`: under the default 16:9 sheet the regions take the grown frame's room (DG-121).
  const text = `diagram: "2"
kind: marketecture
sheet: free
regions:
  - id: row
    type: row
    children:
      - { id: a, label: Alpha, size: card, caption: One }
      - { id: b, label: Bravo, size: card, caption: Two }
`;
  const row = regionsOf(text).get("row");
  assert.equal(plan.planWeights(row, 0, 12, minimaOf(text, row)), null);
});

const LABELS = [
  "Sales, Marketing",
  "It's here",
  "Café Zürich ☕",
  'Say "hi"',
  "Ratio: 3 to 1",
  "Rev #1",
  "- dash first",
  "[brackets], too",
  "{braces}, too",
  "a: b, c: d",
];

test("a bare string label with a comma, colon, hash, quote or unicode survives a weight and an id pin", () => {
  for (const label of LABELS) {
    const spellings = [
      // plain, where YAML reads it back as the same string
      label,
      JSON.stringify(label),
      `'${label.replaceAll("'", "''")}'`,
    ];
    for (const spelled of spellings) {
      const text = `diagram: "2"
kind: marketecture
regions:
  - id: row
    type: row
    children:
      - ${spelled}
      - Other
      - ${spelled}
`;
      let items;
      try {
        items = regionsOf(text).get("row").items;
      } catch {
        continue; // this spelling is not valid YAML: nothing to test
      }
      if (items.length !== 3 || items[0].title !== label) continue;
      const [first, , third] = items;
      const weighted = ok(edit.setWeight(text, first.id, 2));
      const after = regionsOf(weighted).get("row").items;
      assert.equal(after[0].title, label, `${spelled}: weight keeps the label`);
      assert.equal(after[0].id, first.id, `${spelled}: and the id`);
      // swapping the two equal labels pins both ids
      const swapped = ok(
        edit.reorderChildren(text, "row", [third.id, "other", first.id]),
      );
      const now = regionsOf(swapped).get("row").items;
      assert.deepEqual(
        now.map((i) => i.id),
        [third.id, "other", first.id],
        `${spelled}: ids survive a reorder`,
      );
      assert.equal(now[0].title, label);
      assert.equal(now[2].title, label);
    }
  }
});

test("one change is announced through exactly one live region", () => {
  const ids = ["pillars", "first", "second", "@marketecture"];
  const state = {
    enabled: true,
    guide: null,
    announcement: { host: "pillars", text: "Act widened: weight 1.1." },
  };
  assert.deepEqual(ids.map((id) => store.liveText(state, id)).filter(Boolean), [
    "Act widened: weight 1.1.",
  ]);
  // every region mounts a live region; server markup has the idle state
  const box = { x: 0, y: 0, width: 10, height: 10 };
  const html = renderToStaticMarkup(
    createElement(
      ReactFlowProvider,
      null,
      ...ids.map((id) =>
        createElement(ReorderOverlay, {
          key: id,
          id,
          geometry: { id, type: "row", direction: "row", rect: box, gaps: [] },
        }),
      ),
    ),
  );
  assert.equal(html.split('role="status"').length - 1, ids.length);
});
