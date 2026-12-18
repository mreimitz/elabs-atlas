import assert from "node:assert/strict";
import { test } from "node:test";
import {
  chartAnchorMover,
  convertedAnchorFinder,
} from "../../server/managed/chart-comment-anchors.mjs";
import { inventoryCharts } from "../../server/managed/chart-conversion.mjs";
import {
  anchorExists,
  readSource,
  validateAnchor,
} from "../../server/managed/comment-anchors.mjs";
import "../../server/managed/comment-anchors-document.mjs";

/**
 * DG-557: a comment on a chart written in a document's text, once that chart is
 * a chart of its own. Without a database; managed-chart-conversion-copies
 * (scripts/integration) proves it through the real conversion.
 */

const ids = [1, 2, 3, 4].map((n) => `0b3a8a52-6a43-4c55-9a0b-1fb8e0b2e7a${n}`);
const ref = (n) => `ws/${ids[n - 1]}`;
const chart = (attributes, ...lines) =>
  [`:::chart{${attributes}}`, ...lines, ":::"].join("\n");
const section = (id, ...parts) =>
  [`# Part {#${id}}`, ...parts].join("\n\n") + "\n";

/** The text converted, and where each anchor of the old text goes. */
function convert(text) {
  const inventory = inventoryCharts({
    kind: "doc",
    text,
    chartId: (n) => ids[n - 1],
  });
  const converted = new Map(
    inventory.charts.flatMap((c) =>
      c.asset ? [[c.index, ids[c.index - 1]]] : [],
    ),
  );
  return {
    inventory,
    rewritten: inventory.rewritten,
    move: chartAnchorMover({ text, inventory, converted }),
  };
}
const at = (blockId, rest = {}) => ({ kind: "chart", blockId, ...rest });
const on = (blockId, n, rest = {}) => ({
  kind: "embed",
  blockId,
  ref: ref(n),
  ...rest,
});

const SALES = chart(
  'type=bar title="Sales" id=chart-sales',
  "Region,Sales,Cost",
  "North,10,4",
  "South,7,3",
);

test("a comment on a chart, a series, a category or one value stays on it", async () => {
  const { move, rewritten } = convert(section("data", "Words.", SALES));
  const source = await readSource("doc", Buffer.from(rewritten));
  for (const part of [
    {},
    { series: "Cost" },
    { category: "South" },
    { series: "Cost", category: "South" },
  ])
    for (const name of [{ chartId: "chart-sales" }, { chartIndex: 1 }, {}]) {
      const moved = move(at("data", { ...name, ...part }));
      assert.deepEqual(moved, on("data", 1, part));
      assert.deepEqual(validateAnchor(moved), moved);
      assert.ok(anchorExists(source, moved));
    }
});

test("the chart is found by its name in another section, else by its place in its own", () => {
  const west = chart("type=bar", "Region,Sales", "West,1");
  const { move } = convert(
    section("data", west) + "\n" + section("notes", SALES, west),
  );
  assert.deepEqual(
    move(at("data", { chartId: "chart-sales", series: "Sales" })),
    on("notes", 2, { series: "Sales" }),
  );
  assert.deepEqual(move(at("notes", { chartIndex: 2 })), on("notes", 3));
  // Neither name nor place: the first chart of the section that has the part.
  assert.deepEqual(
    move(at("notes", { category: "West" })),
    on("notes", 3, { category: "West" }),
  );
  assert.equal(move(at("notes", { chartId: "chart-gone" })), null);
  assert.equal(move(at("nowhere", { chartIndex: 1 })), null);
});

test("a part goes by its new name, and to the whole chart when it is not one thing", () => {
  const named = convert(
    section(
      "data",
      chart(
        "type=bar",
        "series:",
        "  - { key: s1, label: Revenue }",
        "  - { key: s2, label: Costs }",
        "---",
        "Quarter,s1,s2",
        "Q1,1,2",
        "Q2,3,4",
        "Q1,5,6",
      ),
    ),
  );
  const move = (part) => named.move(at("data", { chartIndex: 1, ...part }));
  assert.deepEqual(move({ series: "s2" }), on("data", 1, { series: "Costs" }));
  assert.deepEqual(
    move({ series: "s2", category: "Q2" }),
    on("data", 1, { series: "Costs", category: "Q2" }),
  );
  // Two bars are named Q1, and a part the data lost is none.
  assert.deepEqual(move({ category: "Q1" }), on("data", 1));
  assert.deepEqual(move({ series: "s2", category: "Q1" }), on("data", 1));
  assert.deepEqual(move({ category: "Q9" }), on("data", 1));
  assert.deepEqual(move({ series: "s9", category: "Q2" }), on("data", 1));
  // Two series with one name cannot be told apart.
  const same = convert(
    section(
      "data",
      chart(
        "type=bar",
        "series:",
        "  - { key: s1, label: Same }",
        "  - { key: s2, label: Same }",
        "---",
        "Quarter,s1,s2",
        "Q1,1,2",
      ),
    ),
  );
  assert.deepEqual(
    same.move(at("data", { chartIndex: 1, series: "s1" })),
    on("data", 1),
  );
});

test("a number on the x axis keeps its point", () => {
  const { move } = convert(
    section("data", chart("type=scatter", "Size,Cost", "1.50,4", "2,5")),
  );
  assert.deepEqual(
    move(at("data", { chartIndex: 1, category: "1.50" })),
    on("data", 1, { category: "1.5" }),
  );
});

test("a chart that does not convert keeps its comments, at its new place in the section", () => {
  const refused = chart("type=bar", "Name,Word", "a,b");
  const { inventory, move, rewritten } = convert(
    section("data", SALES, refused, SALES.replace("chart-sales", "chart-two")),
  );
  assert.deepEqual(
    inventory.charts.map((c) => c.asset !== null),
    [true, false, true],
  );
  assert.deepEqual(
    move(at("data", { chartIndex: 2 })),
    at("data", { chartIndex: 1 }),
  );
  assert.deepEqual(move(at("data", { chartIndex: 3 })), on("data", 3));
  const only = convert(section("data", refused, SALES));
  assert.equal(only.move(at("data", { chartIndex: 1 })), null);
  assert.ok(rewritten.includes(":::chart{type=bar}"));
});

/** A transaction that knows these conversion records and version texts. */
const finderFor = async ({ records, copies = {}, texts, now }) => {
  const reads = [];
  const find = convertedAnchorFinder(
    {
      chartConversions: {
        list: async (id) => (id === "doc" ? records : (copies[id] ?? [])),
        counterparts: async () => Object.keys(copies),
      },
      comments: {
        revisionSource: async (_id, revisionId) => {
          reads.push(revisionId);
          return texts[revisionId] ? Buffer.from(texts[revisionId]) : null;
        },
      },
    },
    { documentId: "doc", source: await readSource("doc", Buffer.from(now)) },
  );
  return { find, reads };
};
const record = (c, chartId, more = {}) => ({
  chartId,
  blockId: null,
  sourceName: c.source.name,
  sourceTitle: c.source.title,
  sourceHash: c.source.hash,
  occurrence: c.source.occurrence,
  publishedAs: null,
  ...more,
});

test("a comment made on an older version finds the chart converted since", async () => {
  const old = section("data", SALES);
  const { inventory } = convert(old);
  // The draft placed the chart in another section since.
  const now =
    section("data", "Words.") +
    `\n# More {#more}\n\n::chart-asset{ref="${ref(1)}"}\n`;
  const { find, reads } = await finderFor({
    records: [record(inventory.charts[0], ids[0])],
    texts: { r1: old, r2: now },
    now,
  });
  const anchor = at("data", { chartId: "chart-sales", series: "Cost" });
  const moved = on("more", 1, { series: "Cost" });
  assert.deepEqual(await find(anchor, ["r2", "r1"]), moved);
  assert.deepEqual(await find(anchor, ["r1"]), moved);
  assert.deepEqual(reads, ["r2", "r1"], "each version is read once");
  assert.equal(await find(anchor, [null, "gone"]), null);
  assert.equal(await find({ kind: "block", blockId: "data" }, ["r1"]), null);
});

test("an original that receives a converted copy finds its own charts; a chart no longer placed is none", async () => {
  const old = section("data", SALES);
  const { inventory } = convert(old);
  const copies = {
    copy: [record(inventory.charts[0], ids[1], { publishedAs: ids[0] })],
  };
  const placed = section("data", `::chart-asset{ref="${ref(1)}"}`);
  const anchor = at("data", { chartIndex: 1 });
  const received = await finderFor({
    records: [],
    copies,
    texts: { r1: old },
    now: placed,
  });
  assert.deepEqual(await received.find(anchor, ["r1"]), on("data", 1));
  const removed = await finderFor({
    records: [],
    copies,
    texts: { r1: old },
    now: section("data", "Words."),
  });
  assert.equal(await removed.find(anchor, ["r1"]), null);
});
