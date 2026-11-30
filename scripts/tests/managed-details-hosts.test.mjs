/**
 * DG-190 milestones 2, 4 and 5: the Details panel's other hosts. A Home card's History and Used
 * in open the document with the panel on that tab (owner 2026-10-25); the Explorer shows the
 * same tabs for the selected item and its menu's History and Used in pick one; a catalog entry's
 * panel has Create component as the primary action and the rest in its "..." menu. Static
 * rendering, no browser (the walk checks the live panels).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";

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
const SHIM = "/@managed-details-hosts-react-shim";
const plugins = [
  {
    name: "managed-details-hosts-react-shim",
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
  await runnerImport(
    `${root}scripts/tests/helpers/managed-details-hosts-entry.ts`,
    { root, configFile: false, logLevel: "error", plugins },
  )
).module;
globalThis.document = {
  getElementById: () => ({ isConnected: true, focus() {} }),
  querySelector: () => null,
  querySelectorAll: () => [],
};
ui.setManagedRoutes(true);

test("a Home card's History and Used in open the document, with the Details panel on that tab", () => {
  for (const [section, tab] of [
    ["history", "versions"],
    ["used-in", "used-in"],
  ]) {
    ui.detailsPanelStore.set({
      documentId: null,
      tab: "details",
      onClosed: null,
    });
    const id = `home-doc-${section}`;
    ui.homeMenuHandlers().showSection(id, section);
    assert.equal(ui.detailsPanelStore.get().documentId, id, section);
    assert.equal(ui.detailsPanelStore.get().tab, tab, section);
    assert.match(globalThis.window.location.hash, new RegExp(id), section);
  }
});

test("the Explorer's History and Used in select the item and pick the panel's tab for that item only", () => {
  ui.explorerStore.set({ selection: null, detailTab: null });
  ui.explorerActions.showTab("doc-a", "versions");
  assert.equal(ui.explorerStore.get().selection, "doc-a");
  assert.deepEqual(ui.explorerStore.get().detailTab, {
    for: "doc-a",
    tab: "versions",
  });
  // The person picks another tab of the same item.
  ui.explorerActions.setDetailTab("access");
  assert.deepEqual(ui.explorerStore.get().detailTab, {
    for: "doc-a",
    tab: "access",
  });
  // Another item is selected: the tab asked for the first no longer applies to it.
  ui.explorerActions.select("doc-b");
  assert.notEqual(ui.explorerStore.get().detailTab?.for, "doc-b");
  // Nothing selected: choosing a tab has nothing to apply to.
  ui.explorerActions.select(null);
  ui.explorerActions.setDetailTab("published");
  assert.notEqual(ui.explorerStore.get().detailTab?.tab, "published");
});

const DOCUMENT = {
  id: "doc-a",
  folderId: "f-1",
  kind: "diagram",
  title: "Payments platform",
  visibility: "private",
  headRevisionId: "rev-1",
  publicationId: null,
  ownerId: "u-1",
  createdAt: "2026-10-01T00:00:00Z",
  updatedAt: "2026-10-02T00:00:00Z",
};
const TABS = ["details", "versions", "published", "used-in", "access"];
const tabs = (props) =>
  renderToStaticMarkup(
    h(ui.DetailsTabs, {
      document: DOCUMENT,
      offered: TABS,
      tab: "details",
      etag: '"1"',
      canRestore: false,
      subjectId: null,
      onRestored() {},
      ...props,
    }),
  );

test("the tabs render outside a document page: the host's own facts fill the Details tab, and the asked tab shows", () => {
  const details = tabs({
    facts: h("p", { "data-mark": "explorer-facts" }, "x"),
  });
  assert.match(details, /data-mark="explorer-facts"/);
  assert.doesNotMatch(details, /data-slot="details-facts"/);
  for (const tab of [
    "Details",
    "Saved versions",
    "Published versions",
    "Used in",
    "Access",
  ])
    assert.match(details, new RegExp(`>${tab}</button>`), tab);
  // No chrome of its own: no aside, no scrim, no dialog.
  assert.doesNotMatch(details, /<aside|sheet-overlay|role="dialog"/);
  // Without a host's facts the document's own facts show.
  assert.match(tabs({}), /data-slot="details-facts"/);
  // The Versions tab is the history timeline, as on a document page.
  assert.match(tabs({ tab: "versions" }), /data-slot="managed-history"/);
});

// Create component, the primary button beside this menu, needs a hosted session and its
// Personal area: `hosted-home-collections.test.mjs` (DG-190) checks it there. DG-113 slice 7b
// removed the local button this test used to find without a session.
test("the catalog entry's panel actions: everything but Create component is in the menu", () => {
  assert.deepEqual(
    ui.entryMenuIds({ docs: true, clone: false, file: false, edit: true }),
    ["copy-reference", "open-docs", "edit", "delete"],
  );
  assert.deepEqual(
    ui.entryMenuIds({ docs: false, clone: false, file: false, edit: false }),
    ["copy-reference"],
  );
  const entry = {
    name: "aws/dynamodb",
    vendor: "aws",
    slug: "dynamodb",
    label: "DynamoDB",
    icon: "aws:dynamodb",
    docs: "https://example.com/docs",
    aliases: [],
    tags: [],
  };
  const html = renderToStaticMarkup(
    h(ui.CatalogEntryActions, { entry, readOnly: false }),
  );
  assert.match(html, /data-slot="entry-actions"/);
  // The menu button names its entries; Delete entry and Open docs are among them.
  assert.match(
    html,
    /aria-label="More actions for DynamoDB"[^>]*data-menu-items="copy-reference open-docs edit delete"/,
  );
  // Not a row of buttons any more: Copy reference, Open docs and Delete entry wait in the menu.
  assert.doesNotMatch(html, />Copy reference</);
  assert.doesNotMatch(html, />Open docs</);
  assert.doesNotMatch(html, />Delete entry</);
  const readOnly = renderToStaticMarkup(
    h(ui.CatalogEntryActions, { entry, readOnly: true }),
  );
  assert.match(readOnly, /data-menu-items="copy-reference open-docs"/);
});

test("the Explorer's revisions read gives up at 8 seconds with the loader's timeout, and aborts the request", async () => {
  let aborted = false;
  ui.configureManaged({
    client: {
      listRevisions: (_id, options) =>
        new Promise((_resolve, reject) => {
          options.signal.addEventListener("abort", () => {
            aborted = true;
            reject(new DOMException("aborted", "AbortError"));
          });
        }),
    },
  });
  const timers = [];
  const clock = {
    setTimeout: (run, ms) => timers.push({ run, ms }) - 1,
    clearTimeout() {},
  };
  const outcome = ui.readRecentRevisions("doc-a", { clock }).then(
    () => "answered",
    (error) => (ui.isLoaderTimeout(error) ? "timeout" : "other"),
  );
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 8000);
  timers[0].run();
  assert.equal(await outcome, "timeout");
  assert.ok(aborted, "the held request is aborted");
});

test("the Explorer's version history is read through readRecentRevisions, never straight from the client", async () => {
  const source = await readFile(
    `${root}src/explorer/explorer-panel.tsx`,
    "utf8",
  );
  const hook = source.slice(source.indexOf("function useRevisions"));
  assert.match(hook, /readRecentRevisions\(/);
  assert.doesNotMatch(hook, /\.listRevisions\(/);
});
