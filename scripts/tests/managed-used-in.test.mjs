/**
 * DG-143 step 5: "Used in" in the hosted UI. The model, the strict parser and client call, the File
 * menu entry, the sheet body and the hover-card lines. Static rendering, no browser, no server.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import {
  page,
  respond,
  revision,
  scriptedFetch,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
};
globalThis.window = {
  location: {
    hash: "#home",
    pathname: "/",
    search: "",
    origin: "http://x",
    replace(hash) {
      this.hash = hash;
    },
  },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }),
  localStorage: globalThis.localStorage,
};

// Static rendering reads the client snapshot of `useSyncExternalStore`.
const SHIM = "/@managed-used-in-react-shim";
const plugins = [
  {
    name: "managed-used-in-react-shim",
    enforce: "pre",
    transform(code, id) {
      if (!id.startsWith(`${root}src/`)) return;
      const next = code.replace(/from "react";/g, `from "${SHIM}";`);
      return next === code ? undefined : { code: next, map: null };
    },
    resolveId(id) {
      if (id === SHIM) return `\0${SHIM}`;
    },
    load(id) {
      if (id !== `\0${SHIM}`) return;
      return [
        'import * as React from "react";',
        'export * from "react";',
        "export default React.default ?? React;",
        "export function useSyncExternalStore(subscribe, get, server) {",
        "  return React.useSyncExternalStore(subscribe, get, server ?? get);",
        "}",
      ].join("\n");
    },
  },
];
const ui = (
  await runnerImport(`${root}scripts/tests/helpers/managed-used-in-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
    plugins,
  })
).module;

const entry = (n, over = {}) => ({
  documentId: uuid(n),
  kind: "diagram",
  title: `Diagram ${n}`,
  latest: true,
  published: false,
  ...over,
});
const PERMISSIONS = {
  edit: true,
  readOnlyReason: null,
  history: true,
  submit: true,
  publish: false,
  move: true,
  delete: true,
  copy: true,
  create: true,
};
const parsed = (items, next = null) => ui.parseUsedInPage(page(items, next));

test("a row says which versions use the document and where the title links", () => {
  const [latest, published, both] = [
    entry(1),
    entry(2, { latest: false, published: true, kind: "doc" }),
    entry(3, { published: true, kind: "component" }),
  ].map((e) => ui.usedInRow(parsed([e]).items[0]));
  assert.equal(latest.versions, "Latest version");
  assert.equal(published.versions, "Published version");
  assert.equal(published.kind, "Document");
  assert.equal(both.versions, "Latest version and Published version");
  assert.equal(both.kind, "Component");
  assert.equal(latest.href, `#m/doc/${uuid(1)}`);
});

test("DG-256: a product that pins the document lists as a Product row", () => {
  const [product] = parsed([
    entry(4, { kind: "product", title: "Acme Cloud", published: true }),
  ]).items;
  assert.equal(product.kind, "product");
  const row = ui.usedInRow(product);
  assert.equal(row.kind, "Product");
  assert.equal(row.title, "Acme Cloud");
  assert.equal(row.href, `#m/doc/${uuid(4)}`);
});

test("DG-554: a story whose slide pins the document lists as a Story row", () => {
  const [story] = parsed([
    entry(5, { kind: "story", title: "Quarterly review", latest: true }),
  ]).items;
  assert.equal(story.kind, "story");
  const row = ui.usedInRow(story);
  assert.equal(row.kind, "Story");
  assert.equal(row.title, "Quarterly review");
  assert.equal(row.href, `#m/doc/${uuid(5)}`);
});

test("Load more through the pager keeps each document once and hands the cursor on", async () => {
  const seen = [];
  const pages = {
    null: parsed([entry(1), entry(2)], "c1"),
    c1: parsed([entry(2), entry(3)], null),
  };
  const pager = ui.createPager(async (cursor) => {
    seen.push(cursor);
    return pages[String(cursor)];
  });
  await pager.load();
  assert.equal(pager.store.get().cursor, "c1");
  await pager.load(true);
  const state = pager.store.get();
  assert.deepEqual(
    state.items.map((e) => e.documentId),
    [uuid(1), uuid(2), uuid(3)],
  );
  assert.deepEqual(seen, [null, "c1"]);
  assert.equal(state.cursor, null);
});

test("the card lists five uses and ends with All uses only when more exist", () => {
  const six = parsed(Array.from({ length: 6 }, (_, i) => entry(i + 1))).items;
  const cut = ui.usedInCardCut(uuid(99), six, null);
  assert.equal(cut.rows.length, 5);
  assert.equal(cut.more, true);
  assert.equal(cut.allUsesHref, `#m/doc/${uuid(99)}`);
  assert.equal(ui.usedInCardCut(uuid(99), six.slice(0, 5), null).more, false);
  assert.equal(ui.usedInCardCut(uuid(99), six.slice(0, 2), "c").more, true);
  assert.equal(ui.usedInCardCut(uuid(99), [], null).rows.length, 0);
});

test("the parser accepts the contract and refuses other shapes", () => {
  const ok = parsed([entry(1, { kind: "component", published: true })], "c");
  assert.equal(ok.nextCursor, "c");
  assert.equal(ok.items[0].documentId, uuid(1));
  assert.deepEqual(parsed([]).items, []);
  const bad = [
    page([entry(1, { kind: "catalog-entry" })]),
    page([entry(1, { latest: "yes" })]),
    page([entry(1, { documentId: "nope" })]),
    page([{ ...entry(1), extra: 1 }]),
    page([{ ...entry(1), title: undefined }]),
    page([entry(1, { title: "" })]),
    page([entry(1)], ""),
    { items: [] },
    page(Array.from({ length: 101 }, (_, i) => entry(i + 1))),
  ];
  for (const body of bad)
    assert.throws(
      () => ui.parseUsedInPage(body),
      undefined,
      JSON.stringify(body).slice(0, 60),
    );
});

test("the client asks for the page and refuses a malformed answer", async () => {
  const id = uuid(7);
  const { fetcher, calls } = scriptedFetch({
    [`GET /api/v1/documents/${id}/used-in?cursor=abc&limit=5`]: () =>
      respond(200, page([entry(1)], null)),
    [`GET /api/v1/documents/${id}/used-in`]: () => respond(200, { items: 1 }),
  });
  const client = ui.createManagedClient(fetcher);
  const result = await client.usedIn(id, { cursor: "abc", limit: 5 });
  assert.equal(result.items.length, 1);
  assert.equal(calls.length, 1);
  await assert.rejects(client.usedIn(id));
});

test("the File menu offers Used in for diagrams, components and documents, not catalog entries", () => {
  const ids = (kind) =>
    ui
      .managedFileMenuEntries({
        document: { publicationId: null, kind },
        head: revision(),
        permissions: PERMISSIONS,
        settled: true,
      })
      .map((e) => e.id);
  for (const kind of ["diagram", "component", "doc"]) {
    const list = ids(kind);
    assert.ok(list.includes("used-in"), kind);
    assert.ok(list.includes("publications"), kind);
    // The menu keeps the item-actions order (DG-187): Used in after Published versions, Move
    // and History, before Move to Trash.
    assert.deepEqual(ui.menuOrderProblems("item", list), [], kind);
  }
  assert.ok(!ids("catalog-entry").includes("used-in"));
});

const body = (over) =>
  renderToStaticMarkup(
    h(ui.UsedInBody, {
      items: [],
      cursor: undefined,
      status: "ready",
      error: null,
      onRetry() {},
      onMore() {},
      ...over,
    }),
  );

test("the Used in tab shows rows, the empty state, loading, an error and Load more", () => {
  const items = parsed([entry(1, { title: "Alpha", published: true })]).items;
  const rows = body({ items, cursor: "c" });
  assert.match(rows, /Alpha/);
  assert.match(rows, new RegExp(`href="#m/doc/${uuid(1)}"`));
  assert.match(rows, /Latest version and Published version/);
  assert.match(rows, /Load more/);
  assert.doesNotMatch(body({ items }), /Load more/);
  assert.match(body({}), /Not used in any diagram or document you can see\./);
  assert.doesNotMatch(body({ status: "loading" }), /Not used in any/);
  // DG-541: a whiteboard's uses that may not be opened are counted, never named.
  assert.match(body({ items, hidden: 2 }), /2 more that you cannot open/);
  const onlyHidden = body({ hidden: 1 });
  assert.match(onlyHidden, /Used in 1 place that you cannot open/);
  assert.doesNotMatch(onlyHidden, /Not used in any/);
  assert.match(body({ status: "loading" }), /Loading uses/);
  const failed = body({ status: "error", error: "Server said no" });
  // DG-190: every loader in the Details panel fails as "Could not load" with Retry.
  assert.match(failed, /Could not load/);
  assert.match(failed, /Server said no/);
  assert.match(failed, />Retry</);
  assert.doesNotMatch(failed, /Loading uses/);
});

test("an empty page that continues is not an empty state", () => {
  const html = body({
    items: [],
    cursor: "c",
    status: "ready",
    emptyContinuation: true,
  });
  assert.doesNotMatch(html, /Not used in any/);
  assert.match(html, /Load more/);
  assert.match(html, /Atlas stopped looking/);
});

test("the card section exists only for a hosted component with a workspace document", () => {
  const withSource = { text: "", mtime: 0, source: { documentId: uuid(5) } };
  const plain = { text: "", mtime: 0 };
  const id = (managed, previewOnly, file) =>
    ui.usedInCardComponentId({ managed, previewOnly, file });
  assert.equal(id(true, false, withSource), uuid(5));
  assert.equal(id(false, false, withSource), null, "no hosted document");
  assert.equal(id(true, true, withSource), null, "embedded preview");
  assert.equal(id(true, false, plain), null, "catalog or unreadable source");
  assert.equal(id(true, false, undefined), null);
});

test("the card lines link each use and end with All uses", () => {
  const six = parsed(Array.from({ length: 6 }, (_, i) => entry(i + 1))).items;
  const html = renderToStaticMarkup(
    h(ui.UsedInCardLines, { cut: ui.usedInCardCut(uuid(99), six, "c") }),
  );
  assert.equal((html.match(/Diagram \d/g) ?? []).length, 5);
  assert.match(html, new RegExp(`href="#m/doc/${uuid(99)}"[^>]*>All uses`));
  assert.equal(
    renderToStaticMarkup(
      h(ui.UsedInCardLines, { cut: ui.usedInCardCut(uuid(99), [], null) }),
    ),
    "",
  );
});

test("the card still offers All uses when the first page held no rows but continues", () => {
  const html = renderToStaticMarkup(
    h(ui.UsedInCardLines, { cut: ui.usedInCardCut(uuid(99), [], "c") }),
  );
  assert.match(html, /All uses/);
  // The card that says when nothing uses it says nothing of the kind here.
  const detail = renderToStaticMarkup(
    h(ui.UsedInCardLines, {
      cut: ui.usedInCardCut(uuid(99), [], "c"),
      empty: "Nothing uses it.",
    }),
  );
  assert.doesNotMatch(detail, /Nothing uses it/);
});
