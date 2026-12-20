/**
 * DG-585 (slice: the table page shell): the table opens on its own page with its views as tabs, a
 * tools bar that is a slot, a read-only grid fed page by page from the rows API, and a footer
 * with the row count. The words are fixed, a reader gets `canEdit === false`, and an offline
 * refusal hands the typed value back.
 *
 * Static rendering and pure functions, no browser; the browser proof comes with the editing slice.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const read = (file) => readFileSync(`${root}${file}`, "utf8");

const labels = await load("src/managed/tables/labels.ts");
const client = await load("src/managed/tables/table-client.ts");
const footer = await load("src/managed/tables/table-footer.tsx");
const tabs = await load("src/managed/tables/table-tabs.tsx");
const toolbar = await load("src/managed/tables/table-toolbar.tsx");

const TABLE = `table: 1
title: Orders
one: order
columns:
  - { key: no, label: Order, type: text }
  - { key: days, label: Days, type: number }
views:
  - { id: all, name: All orders, kind: grid }
  - { id: open, name: Open, kind: grid }
`;

test("the words are the spec's and none of the banned ones is shown", () => {
  assert.equal(
    labels.TABLE_LABELS.empty,
    "No rows yet. Type below, or paste from a spreadsheet.",
  );
  assert.equal(labels.TABLE_LABELS.saving, "Saving");
  assert.equal(labels.TABLE_LABELS.saved, "Saved");
  const shown = JSON.stringify(labels.TABLE_LABELS).toLowerCase();
  for (const word of ["relation", "lookup", "rollup", "field"])
    assert.ok(!shown.includes(word), word);
  assert.equal(labels.rowCountLabel(1, 1), "1 row");
  assert.equal(labels.rowCountLabel(12, 12), "12 rows");
  assert.equal(labels.rowCountLabel(100, 2400), "100 of 2,400 rows");
});

test("the definition's columns and views are read for the grid and the tabs", () => {
  const definition = client.readTableDefinition(TABLE);
  assert.equal(definition.title, "Orders");
  assert.deepEqual(
    definition.columns.map((c) => [c.key, c.label, c.type]),
    [
      ["no", "Order", "text"],
      ["days", "Days", "number"],
    ],
  );
  assert.deepEqual(
    definition.views.map((v) => v.id),
    ["all", "open"],
  );
  assert.equal(client.readTableDefinition("not: a table"), null);
});

test("rows are fetched one page at a time, from the cursor the server gave", async () => {
  const asked = [];
  const pages = [
    {
      rows: [{ id: "a", version: 1, cells: { no: "1" } }],
      nextCursor: "c1",
      marked: 0,
    },
    {
      rows: [{ id: "b", version: 1, cells: { no: "2" } }],
      nextCursor: null,
      marked: 0,
    },
  ];
  const fetcher = async (address) => {
    asked.push(address);
    return new Response(JSON.stringify(pages[asked.length - 1]), {
      status: 200,
    });
  };
  const first = await client.fetchRowsPage("t-1", {
    view: "open",
    after: null,
    fetcher,
  });
  const second = await client.fetchRowsPage("t-1", {
    view: "open",
    after: first.nextCursor,
    fetcher,
  });
  assert.equal(first.nextCursor, "c1");
  assert.equal(second.nextCursor, null);
  assert.equal(asked[0], "/api/v1/tables/t-1/rows?limit=100&view=open");
  assert.equal(
    asked[1],
    "/api/v1/tables/t-1/rows?limit=100&view=open&after=c1",
  );
  assert.ok(client.ROWS_PAGE_SIZE <= 200);
  await assert.rejects(
    client.fetchRowsPage("t-1", {
      view: null,
      after: null,
      fetcher: async () => new Response("{}", { status: 404 }),
    }),
  );
});

test("a reader gets canEdit false, and so does a published or phone view", () => {
  const base = { readOnlyReason: null, published: false, phone: false };
  assert.equal(
    client.tableCanEdit({ ...base, permissions: { edit: true } }),
    true,
  );
  assert.equal(
    client.tableCanEdit({ ...base, permissions: { edit: false } }),
    false,
  );
  assert.equal(client.tableCanEdit({ ...base, permissions: null }), false);
  assert.equal(
    client.tableCanEdit({
      ...base,
      readOnlyReason: "reader",
      permissions: { edit: true },
    }),
    false,
  );
  assert.equal(
    client.tableCanEdit({
      ...base,
      published: true,
      permissions: { edit: true },
    }),
    false,
  );
  assert.equal(
    client.tableCanEdit({
      ...base,
      phone: true,
      permissions: { edit: true },
    }),
    false,
  );
});

test("an offline refusal shows the toast and hands the typed value back", () => {
  const said = [];
  const kept = client.refuseOffline("Acme GmbH", (m) => said.push(m));
  assert.equal(kept, "Acme GmbH");
  assert.deepEqual(said, [labels.TABLE_LABELS.offline]);
});

test("the footer counts rows and the saving indicator shows nothing until something is written", () => {
  assert.match(
    renderToStaticMarkup(h(footer.TableFooter, { loaded: 12, total: 12 })),
    /12 rows/,
  );
  assert.equal(
    renderToStaticMarkup(h(footer.SavingIndicator, { state: "idle" })),
    "",
  );
  assert.match(
    renderToStaticMarkup(h(footer.SavingIndicator, { state: "saving" })),
    /Saving/,
  );
  const saved = renderToStaticMarkup(
    h(footer.SavingIndicator, { state: "saved" }),
  );
  assert.match(saved, /Saved/);
  assert.doesNotMatch(saved, /Saving/);
});

test("the tabs show the views; the tools bar is an empty slot that shows no button", () => {
  const definition = client.readTableDefinition(TABLE);
  const markup = renderToStaticMarkup(
    h(tabs.TableTabs, {
      views: definition.views,
      selected: "all",
      onSelect() {},
    }),
  );
  assert.match(markup, /All orders/);
  assert.match(markup, /Open/);
  assert.equal(renderToStaticMarkup(h(toolbar.TableToolbar)), "");
  const filled = renderToStaticMarkup(
    h(toolbar.TableToolbar, null, h("span", null, "Find")),
  );
  assert.match(filled, /data-slot="table-toolbar"[^>]*>.*Find/);
  assert.doesNotMatch(
    read("src/managed/tables/table-toolbar.tsx"),
    /disabled=|<button|<Button|<IconButton/,
  );
});

test("the page is wired as the chart's is, the table kind stays not creatable, and no colour is hard-coded", () => {
  const view = read("src/managed/document-view.tsx");
  assert.match(view, /=== "table"/);
  assert.match(view, /<TableAssetView/);
  assert.match(view, /tableCanEdit\(/);
  const kinds = read("src/managed/asset-kinds.ts");
  assert.match(kinds, /id: "table",[\s\S]*?creatable: false,/);
  const dir = "src/managed/tables";
  for (const name of readdirSync(`${root}${dir}`)) {
    const source = read(`${dir}/${name}`);
    assert.doesNotMatch(source, /#[0-9a-fA-F]{3,8}\b/, name);
    assert.doesNotMatch(source, /\b(?:rgb|hsl|oklch)a?\(/, name);
    assert.doesNotMatch(source, /\[#|-\[(?:rgb|hsl)/, name);
  }
});
