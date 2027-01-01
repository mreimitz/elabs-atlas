/**
 * A picker says when its list is cut: the one rule, the reference completion's and picker's
 * lists, the story chooser's assets and a table link column's tables. The line is drawn here by
 * the real table field and picker panel (the chooser's in story-studio-chooser.test.mjs); the
 * reads are fakes.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/list-cut.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { installDom } from "./helpers/story-studio-dom.mjs";

installDom();
window.matchMedia ??= () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
});
globalThis.matchMedia = window.matchMedia;
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}src/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const rule = await load("managed/list-cut.ts");
const items = await load("managed/authoring/items.ts");
const model = await load("managed/reference-picker/model.ts");
const sections = await load("managed/story-section-library.ts");
const card = await load("managed/tables/table-column-links.tsx");

const LINE = "Not everything is listed. Type a name to find the rest.";
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const doc = (n, kind = "diagram", updatedAt = "2026-12-01T00:00:00.000Z") => ({
  id: id(n),
  title: `Item ${n}`,
  kind,
  updatedAt,
});
const docs = (count, kind) =>
  Array.from({ length: count }, (_, n) => doc(n + 1, kind));
const recentRow = (n, kind, at = "2026-12-31T00:00:00.000Z") => ({
  documentId: id(n),
  kind,
  title: `Opened ${n}`,
  lastAction: "opened",
  at,
});
const page = (list = [], nextCursor = null) => ({ items: list, nextCursor });
const never = new AbortController().signal;

/** A client whose `mine` list holds `mine`, with a next page for as long as `endless`. */
const clientOf = ({ mine = [], endless = false, recent = [] } = {}) => ({
  listDocuments: async ({ view }) =>
    view === "mine" ? page(mine, endless ? "next" : null) : page(),
  listLibrary: async () => page(),
  listRecent: async () => page(recent),
  searchDocuments: async () => page(mine, endless ? "next" : null),
});
const readsOf = (options, catalog = []) => ({
  client: clientOf(options),
  catalog: () => catalog,
});

test("the reference lists are cut by pages or by their limit, never at the limit, never with typed text", async () => {
  const cut = async (options, query = "") =>
    (await items.loadCandidates(readsOf(options), "diagram", query, never)).cut;
  assert.equal(await cut({ mine: docs(3), endless: true }), true, "pages");
  assert.equal(await cut({ mine: docs(items.ITEM_LIMIT + 1) }), true, "limit");
  assert.equal(await cut({ mine: docs(items.ITEM_LIMIT) }), undefined);
  assert.equal(await cut({ mine: docs(3) }), undefined);
  assert.equal(
    await cut({ mine: docs(items.ITEM_LIMIT + 1), endless: true }, "item"),
    undefined,
    "typed",
  );
  // The document being edited is never offered, so it does not count.
  const own = await items.loadCandidates(
    readsOf({ mine: docs(items.ITEM_LIMIT + 1) }),
    "diagram",
    "",
    never,
    id(1),
  );
  assert.equal(own.cut, undefined);
});

test("the picker's kind and catalog views keep the mark", async () => {
  const kind = await model.listPicks(
    readsOf({ mine: docs(3), endless: true }),
    "diagram",
    never,
  );
  assert.equal(kind.cut, true);
  const entries = Array.from({ length: items.ITEM_LIMIT + 1 }, (_, n) => ({
    name: `aws/part-${n}`,
    label: `Part ${n}`,
    vendor: "aws",
  }));
  assert.equal(model.catalogPicks(entries, "").cut, true);
  assert.equal(model.catalogPicks(entries.slice(1), "").cut, undefined);
  assert.equal(model.catalogPicks(entries, "part").cut, undefined);
});

test("the story chooser offers what was opened last and says when a list had a next page", async () => {
  const reads = clientOf({
    mine: [doc(1), doc(2)],
    endless: true,
    // 2 was opened since it was changed; 3 is on no list read; a table is no scene.
    recent: [
      recentRow(3, "chart", "2026-12-31T02:00:00.000Z"),
      recentRow(2, "diagram", "2026-12-31T01:00:00.000Z"),
      recentRow(4, "table"),
    ],
  });
  const found = await sections.findStudioAssets(reads, "", never);
  assert.deepEqual(
    found.map((a) => a.id),
    [id(3), id(2), id(1)],
  );
  assert.equal(found.cut, true);
  const typed = await sections.findStudioAssets(reads, "item", never);
  assert.equal(typed.cut, undefined);
  const whole = await sections.findStudioAssets(
    clientOf({ mine: [doc(1)] }),
    "",
    never,
  );
  assert.equal(whole.cut, undefined);
  // Recent work that cannot be read takes nothing from the lists.
  const without = await sections.findStudioAssets(
    {
      ...clientOf({ mine: [doc(1)] }),
      listRecent: async () => {
        throw new Error("refused");
      },
    },
    "",
    never,
  );
  assert.equal(without.length, 1);
});

const depsOf = (near, { recent = [], asked = [], folderId = null } = {}) => ({
  client: () => ({
    listDocuments: async () => near,
    listRecent: async (options) => {
      asked.push(options);
      return page(recent);
    },
    searchReferences: async () => page([doc(9, "table")], "next"),
  }),
  editing: () => ({
    store: {
      get: () => ({
        documentId: folderId ? "t-own" : null,
        loaded: { document: { folderId } },
      }),
    },
  }),
});
const find = (deps, q = "") =>
  card.findTables("t-own", q, new Map(), deps, never);

test("a table link column offers tables opened last and says when it was cut", async () => {
  const asked = [];
  const recent = [recentRow(7, "table")];
  // One page of the list holds no table at all; the recent one is offered all the same.
  const missed = await find(depsOf(page(docs(3), "next"), { recent, asked }));
  assert.deepEqual(
    missed.map((t) => t.id),
    [id(7)],
  );
  assert.equal(asked[0].kind, "table");
  assert.equal(missed.cut, true);
  assert.equal((await find(depsOf(page(docs(20, "table"))))).cut, undefined);
  const over = await find(depsOf(page(docs(21, "table"))));
  assert.equal(over.length, 20);
  assert.equal(over.cut, true);
  assert.equal(
    (await find(depsOf(page(docs(3), "next")), "sup")).cut,
    undefined,
    "typed",
  );
});

test("a table's folder keeps its tables ahead of those opened elsewhere", async () => {
  const recent = Array.from({ length: 20 }, (_, n) =>
    recentRow(n + 101, "table"),
  );
  const found = await find(
    depsOf(page(docs(5, "table")), { recent, folderId: "folder-1" }),
  );
  assert.deepEqual(
    found.slice(0, 5).map((t) => t.id),
    docs(5).map((d) => d.id),
  );
  assert.equal(found.length, 20);
  assert.equal(found.cut, true);
});

test("the line is quiet text in a status region, there only for a cut list", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const view = createRoot(host);
  // The render's effects run when its `act` ends, so the read is waited for in a second one.
  const show = async (near) => {
    await act(async () =>
      view.render(
        h(card.ColumnLinkFields, {
          key: near.nextCursor ?? "whole",
          tableId: "t-own",
          draft: { label: "Supplier", type: "link" },
          tables: new Map(),
          deps: depsOf(near),
          onDraft: () => {},
          readFit: async () => null,
        }),
      ),
    );
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  };
  await show(page(docs(2, "table"), "next"));
  const line = () => host.querySelector('[data-slot="list-cut"]');
  assert.equal(line().textContent, LINE);
  assert.equal(line().getAttribute("role"), "status");
  await show(page(docs(2, "table")));
  assert.equal(line().textContent, "");
  // A cut list with no table on it never also says that none matches.
  await show(page([], "cursor"));
  assert.equal(line().textContent, LINE);
  assert.ok(!host.textContent.includes("No table matches."));
  await show(page([]));
  assert.ok(host.textContent.includes("No table matches."));
  await act(async () => view.unmount());
  host.remove();
  assert.equal(rule.LIST_CUT_LINE, LINE);
});

test("the picker panel shows the line under a cut kind view and drops it for typed text", async () => {
  // Every document list has a next page; nothing else answers.
  globalThis.fetch = window.fetch = async (input) => {
    const url = new URL(String(input.url ?? input), "http://localhost/");
    const list = url.pathname === "/api/v1/documents";
    return new Response(
      JSON.stringify(
        list ? { items: [], nextCursor: "next" } : { error: "offline" },
      ),
      {
        status: list ? 200 : 503,
        headers: { "content-type": "application/json" },
      },
    );
  };
  const { ReferencePickerPanel, PICKER_LABELS } = await load(
    "managed/reference-picker/reference-picker-dialog.tsx",
  );
  const host = document.createElement("div");
  document.body.append(host);
  const view = createRoot(host);
  const wait = (ms) =>
    act(() => new Promise((resolve) => setTimeout(resolve, ms)));
  const click = (filter) =>
    act(async () => host.querySelector(`[data-filter="${filter}"]`).click());
  const type = (text) =>
    act(async () => {
      const input = host.querySelector('[data-slot="reference-search"]');
      Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      ).set.call(input, text);
      input.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
  await act(async () =>
    view.render(h(ReferencePickerPanel, { selfId: null, onChoice() {} })),
  );
  const line = () => host.querySelector('[data-slot="list-cut"]');
  await wait(20);
  assert.equal(line().textContent, "", "the tree of areas is not a cut list");
  await click("diagram");
  await wait(400);
  assert.equal(line().textContent, LINE);
  assert.ok(!host.textContent.includes(PICKER_LABELS.noResults));
  await click("any");
  await wait(20);
  assert.equal(line().textContent, "");
  // The bundled catalog holds more entries than a picker lists.
  await click("catalog");
  await wait(400);
  assert.equal(line().textContent, LINE);
  await type("glue");
  assert.equal(line().textContent, "", "typed text, before the search answers");
  // An identity picker filters its kind view's list and keeps the mark.
  await act(async () =>
    view.render(
      h(ReferencePickerPanel, {
        key: "identity",
        selfId: null,
        onChoice() {},
        identity: {},
      }),
    ),
  );
  await click("diagram");
  await wait(400);
  assert.equal(line().textContent, LINE);
  await act(async () => view.unmount());
  host.remove();
});
