/**
 * DG-593: which other tables a column shows (`shows` in table-links.mjs, what a publication asks
 * about), also where it only names their rows, and that a save is limited by the tables a column
 * reads (`reach`) alone.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  checkTableGraph,
  configureTableGraph,
} from "../../server/managed/table-graph.mjs";
import { createTableGraph } from "../../server/managed/table-links.mjs";
import { TABLE_LIMIT_DEFAULTS } from "../../server/managed/table-rows.mjs";

const id = (n) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const [TOP, LINES, SOURCE, CODES, RATES] = [1, 2, 3, 4, 5].map(id);
const column = (key, type, more = {}) => ({ key, label: key, type, ...more });
const link = (key, of) => column(key, "link", { table: `ws/${of}` });
const name = column("name", "text");
const tag = column("tag", "formula", { formula: '{sup} & "!"' });

const stored = (title, columns) =>
  JSON.stringify({
    table: 1,
    title,
    one: "row",
    columns,
    views: [{ id: "all", name: "All", kind: "grid" }],
  });

const TABLES = {
  [SOURCE]: [name, column("rate", "number")],
  [RATES]: [name, column("rate", "number")],
  [LINES]: [name, link("sup", SOURCE), link("top", TOP), tag],
  // No plain column: its rows are named by the formula.
  [CODES]: [link("sup", SOURCE), tag],
};
const top = [
  name,
  link("line", LINES),
  link("code", CODES),
  column("plain", "lookup", { via: "line", column: "name" }),
  column("sup", "lookup", { via: "line", column: "sup" }),
  column("tag", "lookup", { via: "line", column: "tag" }),
  column("again", "formula", { formula: '{sup} & "?"' }),
  column("count", "rollup", {
    table: `ws/${LINES}`,
    link: "top",
    agg: "count",
    where: { key: "sup", value: "North" },
  }),
];

test("a column shows the tables it reads and those it only names rows of", async () => {
  const graph = createTableGraph({
    tx: {},
    today: 0,
    limits: TABLE_LIMIT_DEFAULTS,
    icuReady: async () => false,
    open: async (documentId) =>
      TABLES[documentId]
        ? {
            documentId,
            storeId: null,
            table: { title: documentId, columns: TABLES[documentId] },
          }
        : null,
  });
  const node = graph.top({
    documentId: TOP,
    storeId: null,
    table: { title: "Top", columns: top },
  });
  const found = {};
  for (const { key } of top) {
    const source = await graph.sourceOf(node, key);
    assert.equal(source.error, null, key);
    found[key] = [[...source.reach].sort(), [...source.shows].sort()];
  }
  assert.deepEqual(found, {
    name: [[], []],
    line: [[], [LINES]],
    code: [[], [SOURCE, CODES]],
    plain: [[LINES], [LINES]],
    sup: [[LINES], [LINES, SOURCE]],
    tag: [[LINES], [LINES, SOURCE]],
    again: [[LINES], [LINES, SOURCE]],
    count: [[LINES], [LINES, SOURCE]],
  });
});

test("a table that reads as many tables as it may, and names one more, is saved", async (t) => {
  t.after(() => configureTableGraph(null));
  const tx = {
    query: async (_, [documentId] = []) => ({
      rows: TABLES[documentId]
        ? [
            {
              title: "Lines",
              source_bytes: Buffer.from(stored("Lines", TABLES[documentId])),
            },
          ]
        : [],
    }),
  };
  const save = (tablesPerChain) => {
    configureTableGraph({ ...TABLE_LIMIT_DEFAULTS, tablesPerChain });
    return checkTableGraph(tx, {
      kind: "table",
      documentId: TOP,
      title: "Top",
      parentRevisionId: null,
      sourceBytes: Buffer.from(
        stored("Top", [
          name,
          link("line", LINES),
          link("at", RATES),
          column("rate", "lookup", { via: "at", column: "rate" }),
          column("sup", "lookup", { via: "line", column: "sup" }),
          column("both", "formula", { formula: '{rate} & "" & {sup}' }),
        ]),
      ),
    });
  };
  // `both` reads the rates and the lines, and names rows of the source.
  await save(2);
  await assert.rejects(save(1), (error) => {
    assert.equal(error.storyProblems[0].code, "too-many-tables");
    return true;
  });
});
