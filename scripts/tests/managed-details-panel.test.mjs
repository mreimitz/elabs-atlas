/**
 * DG-190 milestone 2: History, Published versions and Used in, chosen from the title menu, open
 * the one Details panel on the matching tab instead of a sheet. The panel is docked beside the
 * canvas or document with no scrim, closing it hands focus back to where it was opened from,
 * and `openDetails(documentId, tab)` is the one entry point the Explorer row and the Home card
 * use. Static rendering, no browser (the walk checks the live panel).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { documentBody, revision } from "./helpers/managed-ui-fixtures.mjs";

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
const SHIM = "/@managed-details-panel-react-shim";
const plugins = [
  {
    name: "managed-details-panel-react-shim",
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
    `${root}scripts/tests/helpers/managed-details-panel-entry.ts`,
    { root, configFile: false, logLevel: "error", plugins },
  )
).module;
globalThis.document = {
  getElementById: () => ({ isConnected: true, focus() {} }),
  querySelector: () => null,
  querySelectorAll: () => [],
};
ui.setManagedRoutes(true);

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

function reset() {
  ui.detailsPanelStore.set({
    documentId: null,
    tab: "details",
    onClosed: null,
  });
  ui.managedDocumentActions.closeDialog();
}

test("History, Published versions and Used in from the title menu open the Details panel on their tab, not a dialog", () => {
  const document = documentBody({ title: "Payments platform" });
  const entries = ui.managedFileMenuEntries(
    {
      document,
      head: revision(),
      permissions: PERMISSIONS,
      settled: true,
    },
    true,
  );
  const expected = {
    history: "versions",
    publications: "published",
    "used-in": "used-in",
  };
  for (const [id, tab] of Object.entries(expected)) {
    reset();
    const entry = entries.find((candidate) => candidate.id === id);
    assert.ok(entry, `the title menu offers ${id}`);
    entry.run();
    const state = ui.detailsPanelStore.get();
    assert.equal(state.documentId, document.id, id);
    assert.equal(state.tab, tab, id);
    // No sheet or dialog opens for it: the panel is the only place these show now.
    assert.equal(ui.managedDocumentStore.get().dialog, null, id);
    // Closing the panel hands focus back to the File menu it was chosen from
    // (`focusFileMenu`, which needs the mounted menu button; the walk checks the focus).
    assert.equal(typeof state.onClosed, "function", id);
    ui.detailsPanelActions.close();
    assert.equal(ui.detailsPanelStore.get().documentId, null, id);
    assert.equal(ui.detailsPanelStore.get().onClosed, null, id);
  }
});

test("openDetails is the one entry point: it names the document and tab, and onClosed runs once on close", () => {
  reset();
  let closed = 0;
  const before = ui.detailsPanelStore.get().opened;
  ui.openDetails("doc-1", "used-in", { onClosed: () => (closed += 1) });
  assert.deepEqual(
    {
      documentId: ui.detailsPanelStore.get().documentId,
      tab: ui.detailsPanelStore.get().tab,
    },
    { documentId: "doc-1", tab: "used-in" },
  );
  // Asking again for the same tab counts as a new open, so the panel focuses the tab again.
  ui.openDetails("doc-1", "used-in", { onClosed: () => (closed += 1) });
  assert.equal(ui.detailsPanelStore.get().opened, before + 2);
  ui.detailsPanelActions.setTab("access");
  assert.equal(ui.detailsPanelStore.get().tab, "access");
  ui.detailsPanelActions.close();
  ui.detailsPanelActions.close();
  assert.equal(closed, 1, "a closed panel does not close again");
});

test("a page that leaves closes only its own panel, and moves no focus", () => {
  reset();
  let closed = 0;
  ui.openDetails("doc-1", "versions", { onClosed: () => (closed += 1) });
  ui.detailsPanelActions.closeFor("doc-2");
  assert.equal(ui.detailsPanelStore.get().documentId, "doc-1");
  ui.detailsPanelActions.closeFor("doc-1");
  assert.equal(ui.detailsPanelStore.get().documentId, null);
  assert.equal(closed, 0);
});

test("a panel opened just before its page shows survives React's development double mount, and closes when the page leaves", async () => {
  reset();
  // A Home card's History opens the panel, then navigates to the page.
  ui.openDetails("doc-1", "versions");
  // StrictMode mounts the page, runs its cleanup at once, and mounts it again.
  const first = ui.detailsPanelActions.shownOn("doc-1");
  first();
  const leave = ui.detailsPanelActions.shownOn("doc-1");
  await Promise.resolve();
  assert.equal(ui.detailsPanelStore.get().documentId, "doc-1");
  assert.equal(ui.detailsPanelStore.get().tab, "versions");
  // The page really leaves: its panel closes.
  leave();
  await Promise.resolve();
  assert.equal(ui.detailsPanelStore.get().documentId, null);
});

test("the tabs follow the title menu's rules: Versions where history may be read, Used in for the indexed kinds, Activity for every kind", () => {
  assert.deepEqual(ui.DETAILS_TABS, [
    "details",
    "versions",
    "published",
    "used-in",
    "activity",
    "access",
  ]);
  assert.deepEqual(ui.detailsTabsFor({ kind: "diagram", history: true }), [
    "details",
    "versions",
    "published",
    "used-in",
    "activity",
    "access",
  ]);
  assert.deepEqual(
    ui.detailsTabsFor({ kind: "catalog-entry", history: false }),
    ["details", "published", "activity", "access"],
  );
  for (const kind of ["component", "doc", "image"])
    assert.ok(ui.detailsTabsFor({ kind, history: false }).includes("used-in"));
  // DG-217: every kind has views, so every kind offers Activity.
  for (const kind of ["diagram", "component", "doc", "image", "catalog-entry"])
    assert.ok(ui.detailsTabsFor({ kind, history: false }).includes("activity"));
  // A tab asked for but not offered falls back to the first one.
  assert.equal(ui.shownTab("versions", ["details", "published"]), "details");
  assert.equal(ui.shownTab("published", ["details", "published"]), "published");
});

function panel(document, overrides = {}) {
  return renderToStaticMarkup(
    h(ui.DetailsPanel, {
      document,
      history: true,
      etag: '"4"',
      canRestore: true,
      subjectId: null,
      onRestored() {},
      overlay: false,
      ...overrides,
    }),
  );
}

test("the open panel is docked beside the page with the Inspector's chrome: no scrim, no modal dialog", () => {
  reset();
  const document = documentBody({ title: "Payments platform" });
  ui.openDetails(document.id, "versions");
  const html = panel(document);
  assert.match(html, /data-slot="details-panel"[^>]*data-state="open"/);
  assert.match(html, /aria-label="Details"/);
  assert.match(html, /Payments platform/);
  // The title is one line, cut with an ellipsis: the header's height is fixed.
  assert.match(
    html,
    /<span[^>]*data-slot="panel-title"[^>]*class="[^"]*\btruncate\b[^"]*"[^>]*>Payments platform<\/span>/,
  );
  // The Versions tab is the one shown, with the history timeline in it.
  assert.match(
    html,
    /aria-selected="true"[^>]*data-details-tab="versions"|data-details-tab="versions"[^>]*aria-selected="true"/,
  );
  assert.match(html, /data-slot="managed-history"/);
  for (const tab of [
    "Details",
    "Saved versions",
    "Published versions",
    "Used in",
    "Activity",
    "Access",
  ])
    assert.match(html, new RegExp(`>${tab}</button>`), tab);
  // Not a sheet: no overlay to dim the page, no modal dialog to trap it.
  assert.doesNotMatch(html, /sheet-overlay/);
  assert.doesNotMatch(html, /role="dialog"/);
  assert.doesNotMatch(html, /aria-modal/);
});

test("the panel for another document, or a closed one, renders no tabs", () => {
  reset();
  const document = documentBody();
  ui.openDetails("someone-else", "versions");
  const html = panel(document);
  assert.match(html, /data-slot="details-panel"[^>]*data-state="closed"/);
  assert.match(html, /aria-hidden="true"/);
  assert.doesNotMatch(html, /data-details-tab/);
  assert.doesNotMatch(html, /data-slot="managed-history"/);
});

test("a reader's page (no history) opened on Versions shows Details instead", () => {
  reset();
  const document = documentBody();
  ui.openDetails(document.id, "versions");
  const html = panel(document, { history: false, etag: null });
  assert.doesNotMatch(html, /data-details-tab="versions"/);
  assert.match(html, /data-slot="details-facts"/);
  assert.doesNotMatch(html, /data-slot="managed-history"/);
});
