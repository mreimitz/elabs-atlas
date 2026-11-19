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
      if (id.startsWith(`${root}src/io/export-menu.tsx`))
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
function show(kind) {
  const document = documentBody({ id: uuid(800), kind, title: "Notes" });
  const path = ui.managedPath(document.id);
  ui.diagramStore.set({ path, text: "" });
  ui.managedDocumentActions.show({
    path,
    document,
    head: revision({ id: document.headRevisionId, documentId: document.id }),
    permissions: PERMISSIONS,
    settled: true,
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
// The diagram's entries before DG-141 (Copy as PNG is disabled: Node has no clipboard).
const DIAGRAM_ENTRIES = [
  "PNG 1×",
  "PNG 2×",
  "PNG 3×",
  "SVG",
  "Interactive HTML",
  "Copy as PNG",
  "Transparent background",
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
  // The compact bar's diagram entries are in its options menu only.
  const compact = render(h(ui.ExportMenu, { compact: true }));
  assert.ok(!compact.includes("data-test-menu"));

  const sub = render(h(ui.ExportMenuItems));
  assert.deepEqual(entries(sub, "sub-trigger"), ["Export"]);
  assert.deepEqual(entries(sub), DIAGRAM_ENTRIES);

  globalThis.__exportMenuPhone = true;
  const phone = render(h(ui.ExportMenuItems));
  // The group's label, then the diagram's own privacy line.
  assert.deepEqual(entries(phone, "label"), [
    "Export",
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
