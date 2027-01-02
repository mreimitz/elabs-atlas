/**
 * DG-141 step 7: the Export menu's entries on a hosted Markdown document and on a diagram. A
 * document offers exactly "PDF" and "Markdown (zip)", in the wide bar's menu, the compact
 * bar's submenu and the phone's group; a diagram's entries are unchanged; the restricted-parts
 * warning names its two buttons. The menu parts render inline here
 * (`helpers/document-export-menu-ui.ts`), so static rendering shows each menu's entries.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import {
  documentBody,
  managedSession,
  revision,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";
import { TABLE_CHART } from "./helpers/table-chart.mjs";
import { ROWS_NO_DOWNLOAD } from "../../src/chart/chart-unloaded.ts";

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

// Static rendering reads the client snapshot of `useSyncExternalStore`; the export menu reads
// the UI package through the inline menu parts.
const REACT = "/@document-export-menu-react-shim";
const UI = `${root}scripts/tests/helpers/document-export-menu-ui.ts`;
const plugins = [
  {
    name: "document-export-menu-shims",
    enforce: "pre",
    transform(code, id) {
      if (!id.startsWith(`${root}src/`)) return;
      let next = code.replace(/from "react";/g, `from "${REACT}";`);
      if (
        id.startsWith(`${root}src/io/export-menu.tsx`) ||
        id.startsWith(`${root}src/managed/charts/chart-export-menu.tsx`)
      )
        next = next.replace(
          /from "@elabs-ai\/components-ui";/g,
          `from "${UI}";`,
        );
      return next === code ? undefined : { code: next, map: null };
    },
    resolveId(id) {
      if (id === REACT) return `\0${REACT}`;
    },
    load(id) {
      if (id !== `\0${REACT}`) return;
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
    `${root}scripts/tests/helpers/document-export-menu-entry.ts`,
    { root, configFile: false, logLevel: "error", plugins },
  )
).module;
// The active pack's app themes, from the module the app reads them from.
const { appThemes, LIGHT_THEME } = (
  await runnerImport(`${root}src/themes/app-theme.ts`, {
    root,
    configFile: false,
    logLevel: "error",
    plugins,
  })
).module;
globalThis.document = {
  getElementById: () => ({ isConnected: true, focus() {} }),
  querySelector: () => null,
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

/** Shows a managed document of `kind` the way the page does; returns its path. */
function show(kind, settled = true, yaml = undefined) {
  const document = documentBody({ id: uuid(800), kind, title: "Notes" });
  const path = ui.managedPath(document.id);
  ui.diagramStore.set({ path, text: "" });
  ui.managedDocumentActions.show({
    path,
    document,
    head: revision({
      id: document.headRevisionId,
      documentId: document.id,
      ...(yaml === undefined ? {} : { yaml }),
    }),
    permissions: PERMISSIONS,
    settled,
  });
  ui.updateExternalDocument(path, { title: "Notes", kind });
  window.location.hash = ui.toHash({ kind: "doc", path });
  return { path, document };
}

function render(element) {
  return renderToStaticMarkup(
    h(
      ui.GateSessionProvider,
      { value: managedSession() },
      h(
        ui.ThemeProvider,
        { themes: appThemes, defaultTheme: LIGHT_THEME, storageKey: "t" },
        h(ui.SidebarProvider, null, element),
      ),
    ),
  );
}

const text = (html) =>
  html
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .trim();

/** The labels of every entry of `slot` in the markup, in order. */
function entries(markup, slot = "item") {
  const found = [];
  const open = new RegExp(`<div data-test-menu="${slot}"[^>]*>`, "g");
  for (const match of markup.matchAll(open)) {
    // The entry's own text: up to its closing tag (entries hold no nested div).
    const start = match.index + match[0].length;
    found.push(text(markup.slice(start, markup.indexOf("</div>", start))));
  }
  return found;
}

const disabledEntries = (markup) =>
  [
    ...markup.matchAll(
      /<div data-test-menu="item" role="menuitem" data-disabled=""[^>]*>/g,
    ),
  ].length;

const DOCUMENT_ENTRIES = ["PDF", "Markdown (zip)"];
// The diagram's entries before DG-141 (Copy as PNG is disabled: Node has no clipboard), in
// DG-164 S1's two groups: the picture, then the page.
const DIAGRAM_ENTRIES = [
  "PNG 1×",
  "PNG 2×",
  "PNG 3×",
  "SVG",
  "Copy as PNG",
  "Transparent background",
  "Interactive HTML",
];

const CHART_ENTRIES = [
  "PNG",
  "SVG",
  "PDF",
  "Interactive HTML",
  "Data (CSV)",
  "Copy as PNG",
];

function publish(path, document) {
  return ui.publishExportView({
    path,
    view: { revisionId: document.headRevisionId, partsView: "live" },
    references: { embeds: [], changedSinceApproval: 0 },
    text: "# Notes\n",
  });
}

test("only a Markdown document offers the document's exports; the bar's groups are unchanged", () => {
  for (const kind of ["diagram", "component", "catalog-entry", null, undefined])
    assert.equal(ui.documentExports(kind), false, String(kind));
  assert.equal(ui.documentExports("doc"), true);
  // The diagram groups (and the File menu's Export YAML) stay off on a document.
  assert.deepEqual(
    { ...ui.barControls("doc") },
    {
      diagram: false,
      export: false,
      history: false,
      canvasView: false,
      sidePanels: false,
    },
  );
});

test("a diagram's Export menu and submenu keep their entries", () => {
  show("diagram");
  globalThis.__exportMenuPhone = false;
  const wide = render(h(ui.ExportMenu, { compact: false }));
  assert.match(wide, /aria-label="Export"/);
  assert.deepEqual(entries(wide), DIAGRAM_ENTRIES);
  // DG-164 S1 (owner decision 2026-12-19): two named groups, the page's privacy note last.
  assert.deepEqual(entries(wide, "label"), [
    "Picture",
    "Page",
    "Notes and metrics are excluded.",
  ]);
  // The compact bar's diagram entries are in its options menu only.
  const compact = render(h(ui.ExportMenu, { compact: true }));
  assert.ok(!compact.includes("data-test-menu"));

  const sub = render(h(ui.ExportMenuItems));
  assert.deepEqual(entries(sub, "sub-trigger"), ["Export"]);
  assert.deepEqual(entries(sub), DIAGRAM_ENTRIES);

  globalThis.__exportMenuPhone = true;
  const phone = render(h(ui.ExportMenuItems));
  // The group's label, the picture's and the page's, then the diagram's own privacy line.
  assert.deepEqual(entries(phone, "label"), [
    "Export",
    "Picture",
    "Page",
    "Notes and metrics are excluded.",
  ]);
  assert.match(phone, /role="group" aria-label="Export"/);
  assert.deepEqual(entries(phone), DIAGRAM_ENTRIES);
  globalThis.__exportMenuPhone = false;
});

test("a document's Export menu offers exactly PDF and Markdown (zip)", () => {
  const { path, document } = show("doc");
  // Before the page shows its view the entries are there but disabled.
  const waiting = render(h(ui.ExportMenu, { compact: false, document: path }));
  assert.deepEqual(entries(waiting), DOCUMENT_ENTRIES);
  assert.equal(disabledEntries(waiting), 2);

  const withdraw = publish(path, document);
  try {
    const wide = render(h(ui.ExportMenu, { compact: false, document: path }));
    assert.match(wide, /aria-label="Export"/);
    assert.deepEqual(entries(wide), DOCUMENT_ENTRIES);
    assert.equal(disabledEntries(wide), 0);
    assert.ok(!wide.includes("PNG") && !wide.includes("SVG"));

    globalThis.__exportMenuPhone = false;
    const sub = render(h(ui.ExportMenuItems, { document: path }));
    assert.deepEqual(entries(sub, "sub-trigger"), ["Export"]);
    assert.deepEqual(entries(sub), DOCUMENT_ENTRIES);

    globalThis.__exportMenuPhone = true;
    const phone = render(h(ui.ExportMenuItems, { document: path }));
    assert.deepEqual(entries(phone, "label"), ["Export"]);
    assert.match(phone, /role="group" aria-label="Export"/);
    assert.deepEqual(entries(phone), DOCUMENT_ENTRIES);
  } finally {
    globalThis.__exportMenuPhone = false;
    withdraw();
  }
  // Another page's view does not enable this page's entries.
  const other = ui.publishExportView({
    path: "managed/other",
    view: { revisionId: uuid(801), partsView: "live" },
    references: null,
    text: "",
  });
  try {
    const markup = render(h(ui.ExportMenu, { compact: false, document: path }));
    assert.equal(disabledEntries(markup), 2);
  } finally {
    other();
  }
});

test("the restricted-parts warning shows only when asked, with Cancel and Export", async () => {
  const { path } = show("doc");
  const closed = render(h(ui.ExportMenu, { compact: true, document: path }));
  assert.ok(!closed.includes("alertdialog"));
  const answer = ui.askRestrictedExport(path);
  // It opens one task later, once the menu that asked has closed.
  await new Promise((resolve) => setTimeout(resolve, 0));
  try {
    for (const compact of [true, false]) {
      const markup = render(h(ui.ExportMenu, { compact, document: path }));
      assert.match(markup, /role="alertdialog"/);
      assert.match(markup, /<h2>Some parts cannot be shown<\/h2>/);
      assert.match(
        markup,
        /<p>Some parts of this document cannot be shown in the export\. Each appears as a one-line note instead\.<\/p>/,
      );
      assert.match(markup, /<button>Cancel<\/button><button>Export<\/button>/);
    }
  } finally {
    ui.answerRestrictedExport(false);
  }
  assert.equal(await answer, false);
});

test("another page never shows a warning its export left open", async () => {
  const { path } = show("doc");
  const answer = ui.askRestrictedExport("managed/elsewhere");
  await new Promise((resolve) => setTimeout(resolve, 0));
  try {
    for (const compact of [true, false]) {
      const markup = render(h(ui.ExportMenu, { compact, document: path }));
      assert.ok(!markup.includes("alertdialog"), String(compact));
    }
  } finally {
    // What the page's unmount does (`DocumentExportMenu`'s effect).
    ui.cancelRestrictedExport("managed/elsewhere");
  }
  assert.equal(await answer, false);
});

test("closing the warning returns focus to the control that opened the export", async () => {
  const focused = [];
  const control = (name) => ({
    isConnected: true,
    focus() {
      focused.push(name);
    },
  });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 60));
  try {
    for (const [go, name] of [
      [false, "export-button"],
      [true, "options-menu"],
    ]) {
      ui.documentExportTrigger(control(name));
      const answer = ui.askRestrictedExport("managed/a");
      await new Promise((resolve) => setTimeout(resolve, 0));
      ui.closeDocumentExportWarning(go);
      // The dialog's own close (`onOpenChange(false)` after Export) changes nothing more.
      ui.closeDocumentExportWarning(false);
      assert.equal(await answer, go);
      await settle();
    }
    assert.deepEqual(focused, ["export-button", "options-menu"]);
    // A control no longer on the page is not focused.
    ui.documentExportTrigger({ ...control("gone"), isConnected: false });
    const answer = ui.askRestrictedExport("managed/a");
    await new Promise((resolve) => setTimeout(resolve, 0));
    ui.closeDocumentExportWarning(false);
    assert.equal(await answer, false);
    await settle();
    assert.deepEqual(focused, ["export-button", "options-menu"]);
  } finally {
    ui.documentExportTrigger(null);
    ui.cancelRestrictedExport();
  }
});

test("the bar of a document shows the document's Export menu and no diagram control", () => {
  const { path, document } = show("doc");
  ui.modeActions.setMode("view", { confirmed: true });
  const withdraw = publish(path, document);
  try {
    const markup = render(h(ui.TopBar));
    assert.match(markup, /aria-label="Export"/);
    assert.deepEqual(entries(markup), DOCUMENT_ENTRIES);
    for (const marker of ['aria-label="Undo"', 'aria-label="Redo"', "Present"])
      assert.ok(!markup.includes(marker), marker);
  } finally {
    withdraw();
  }
  // A diagram's bar keeps the diagram's Export menu.
  show("diagram");
  const diagram = render(h(ui.TopBar));
  assert.deepEqual(entries(diagram), DIAGRAM_ENTRIES);
});

test("DG-560: a chart's Export offers its width, its theme and its files in every bar", () => {
  const { path } = show("chart");
  ui.chartReaderActions.attach(path);
  try {
    globalThis.__exportMenuPhone = false;
    const wide = render(h(ui.ExportMenu, { compact: false, chart: path }));
    assert.match(wide, /aria-label="Export"/);
    const sub = render(h(ui.ExportMenuItems, { chart: path }));
    assert.deepEqual(entries(sub, "sub-trigger"), ["Export"]);
    globalThis.__exportMenuPhone = true;
    const phone = render(h(ui.ExportMenuItems, { chart: path }));
    assert.match(phone, /role="group" aria-label="Export"/);
    for (const menu of [wide, sub, phone]) {
      assert.deepEqual(entries(menu), CHART_ENTRIES);
      assert.deepEqual(entries(menu, "radio"), [
        "Full page",
        "Text column",
        "Phone",
        "Light",
        "Dark",
      ]);
      // Copy as PNG alone: Node has no clipboard.
      assert.equal(disabledEntries(menu), 1);
    }
    assert.ok(
      !render(h(ui.ExportMenu, { compact: true, chart: path })).includes(
        "data-test-menu",
      ),
    );
    // A chart still being saved or loaded has no revision to name yet.
    show("chart", false);
    const waiting = render(h(ui.ExportMenuItems, { chart: path }));
    assert.equal(disabledEntries(waiting), CHART_ENTRIES.length);
  } finally {
    globalThis.__exportMenuPhone = false;
    ui.chartReaderActions.detach(path);
  }
});

test("DG-593: a chart that reads a table offers no file, and the menu says why", () => {
  const { path } = show("chart", true, TABLE_CHART);
  ui.chartReaderActions.attach(path);
  try {
    const menu = render(h(ui.ExportMenuItems, { chart: path }));
    assert.equal(disabledEntries(menu), CHART_ENTRIES.length);
    assert.ok(menu.includes(ROWS_NO_DOWNLOAD));
    const own = show("chart");
    ui.chartReaderActions.attach(own.path);
    const other = render(h(ui.ExportMenuItems, { chart: own.path }));
    assert.ok(!other.includes(ROWS_NO_DOWNLOAD));
    assert.ok(disabledEntries(other) < CHART_ENTRIES.length);
    ui.chartReaderActions.detach(own.path);
    show("chart", true, TABLE_CHART);
    ui.chartReaderActions.attach(path);
    // A screen reader hears the reason with every entry, and with what holds them.
    const bar = render(h(ui.ExportMenu, { compact: false, chart: path }));
    for (const [markup, holder] of [
      [menu, "sub-content"],
      [bar, "content"],
    ]) {
      const [, id] = new RegExp(`id="([^"]+)"[^>]*>${ROWS_NO_DOWNLOAD}<`).exec(
        markup,
      );
      const tied = [
        ...markup.matchAll(
          new RegExp(
            `data-test-menu="([^"]+)"[^>]*aria-describedby="${id}"`,
            "g",
          ),
        ),
      ].map((found) => found[1]);
      assert.deepEqual(tied, [holder, ...CHART_ENTRIES.map(() => "item")]);
    }
  } finally {
    ui.chartReaderActions.detach(path);
  }
});

test("DG-560: one screen never shows two ways to a chart's data", () => {
  const { path } = show("chart");
  const offers = () =>
    entries(render(h(ui.ExportMenuItems, { chart: path }))).includes(
      "Data (CSV)",
    );
  ui.chartReaderActions.attach(path);
  try {
    assert.equal(offers(), true);
    ui.chartReaderActions.setDataLink(true);
    assert.equal(offers(), false, "the drawing's own link is on screen");
    ui.chartReaderActions.setView("data");
    assert.equal(offers(), true, "the table has no such link");
  } finally {
    ui.chartReaderActions.detach(path);
  }
});

test("DG-560: the bar offers a chart's Export while it is read, and none in Edit", () => {
  const { path } = show("chart");
  ui.modeActions.setMode("view", { confirmed: true });
  // Not before the page shows a chart it can draw.
  assert.ok(!render(h(ui.TopBar)).includes('aria-label="Export"'));
  ui.chartReaderActions.attach(path);
  try {
    const reading = render(h(ui.TopBar));
    assert.equal(reading.split('aria-label="Export"').length - 1, 1);
    assert.deepEqual(entries(reading), CHART_ENTRIES);
    ui.modeActions.setMode("edit", { confirmed: true });
    assert.ok(!render(h(ui.TopBar)).includes('aria-label="Export"'));
  } finally {
    ui.modeActions.setMode("view", { confirmed: true });
    ui.chartReaderActions.detach(path);
  }
});
