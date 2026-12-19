/**
 * DG-422 (RS-32 v2 target-10, target-11): a phone shows one document bar. It starts with a
 * Menu control that opens the sidebar sheet, shows the document's name in bold with no folder
 * crumb, keeps Edit and More (Export moves into More), and leaves out the tab strip and the
 * feedback, notifications and theme controls; the sheet holds the open tabs and those three
 * instead. A wider window keeps today's bar and strip. Menus render inline
 * (`helpers/phone-shell-ui.ts`), so static rendering shows what each one offers.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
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

// Static rendering reads the client snapshot of `useSyncExternalStore`; the shell's bar, tabs
// and menus read the UI package through the inline menu parts.
const REACT = "/@phone-shell-react-shim";
const UI = `${root}scripts/tests/helpers/phone-shell-ui.ts`;
const plugins = [
  {
    name: "phone-shell-shims",
    enforce: "pre",
    transform(code, id) {
      if (!id.startsWith(`${root}src/`)) return;
      let next = code.replace(/from "react";/g, `from "${REACT}";`);
      // Every menu on the bar renders inline, including the items other modules add to it.
      next = next.replace(/from "@elabs-ai\/components-ui";/g, `from "${UI}";`);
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
  await runnerImport(`${root}scripts/tests/helpers/phone-shell-entry.ts`, {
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

afterEach(() => {
  globalThis.__exportMenuPhone = false;
});

/** Opens a managed Markdown document `title` in a tab and shows it; returns its path. */
function open(title, n) {
  const document = documentBody({ id: uuid(900 + n), kind: "doc", title });
  const path = ui.managedPath(document.id);
  ui.updateExternalDocument(path, { title, kind: "doc" });
  ui.modeActions.addTab(path);
  return { path, document };
}

function show({ path, document }) {
  ui.diagramStore.set({ path, text: "", loadedText: "" });
  ui.managedDocumentActions.show({
    path,
    document,
    head: revision({ id: document.headRevisionId, documentId: document.id }),
    permissions: PERMISSIONS,
    settled: true,
  });
  window.location.hash = ui.toHash({ kind: "doc", path });
}

function render(element) {
  return renderToStaticMarkup(
    h(
      ui.GateSessionProvider,
      { value: managedSession() },
      h(
        ui.ThemeProvider,
        { themes: ui.appThemes, defaultTheme: ui.LIGHT_THEME, storageKey: "t" },
        h(ui.SidebarProvider, null, element),
      ),
    ),
  );
}

ui.modeActions.addTab(ui.HOME_TAB);
const notes = open("Notes", 1);
const plan = open("Plan", 2);
const planCopy = open("Plan", 3);
show(notes);

/** The `aria-label`s of the bar's buttons outside its menus. */
function barButtons(markup) {
  const outside = markup.replace(
    /<div data-test-menu="content"[\s\S]*?<\/div><\/div><\/div>/g,
    "",
  );
  return [...outside.matchAll(/<button[^>]*aria-label="([^"]+)"/g)].map(
    (match) => match[1],
  );
}

/** The More menu's contents: what follows the "Document options" trigger. */
function moreMenu(markup) {
  const at = markup.indexOf('data-slot="document-file-menu"');
  assert.ok(at >= 0, "the bar has a More menu");
  return markup.slice(at);
}

test("a phone's bar starts with Menu and the document's name in bold, with no crumb", () => {
  globalThis.__exportMenuPhone = true;
  const bar = render(h(ui.TopBar));
  assert.match(bar, /data-slot="phone-menu"[^>]*/);
  assert.match(
    bar,
    /<button[^>]*aria-label="Menu"[^>]*data-slot="phone-menu"|<button[^>]*data-slot="phone-menu"[^>]*aria-label="Menu"/,
  );
  assert.ok(!bar.includes("Toggle Sidebar"), "the library's opener is gone");
  // DG-616: Menu starts inside the bar's 4 px padding, not 4 px off the screen's edge.
  const menu = bar.match(/<button[^>]*data-slot="phone-menu"[^>]*>/)?.[0];
  assert.ok(menu, "the Menu control renders");
  assert.ok(!/class="(?:[^"]*\s)?-m[sx]-/.test(menu), menu);
  // The name is the bar's one strong line.
  assert.match(
    bar,
    /<h1[^>]*class="[^"]*font-semibold[^"]*"[^>]*>[\s\S]*?Notes/,
  );
  // Feedback, notifications and theme are in the sheet, not the bar.
  assert.ok(!barButtons(bar).includes("Send feedback"));
  // The name takes the bar's free room: no three-column grid that halves it.
  const header = bar.match(
    /<header[^>]*data-slot="diagram-toolbar"[^>]*>/,
  )?.[0];
  assert.ok(header, "the bar renders");
  assert.ok(!/class="[^"]*\bgrid\b/.test(header), header);
  // Menu and More sit near the edges, as in target-10/11: 4 px side padding, not 16.
  assert.match(header, /class="[^"]*\bpx-1\b/);
  assert.ok(!/class="[^"]*\bpx-4\b/.test(header), header);
});

test("a phone's Edit is a bare pencil on a document, as on a story page", () => {
  globalThis.__exportMenuPhone = true;
  const bar = render(h(ui.TopBar));
  const edit = bar.match(
    /<button[^>]*data-slot="managed-document-edit"[^>]*>[\s\S]*?<\/button>/,
  )?.[0];
  assert.ok(edit, "the bar has Edit");
  assert.match(edit, /aria-keyshortcuts="E"/);
  assert.match(edit, /lucide-pencil/);
  // No visible word and no key chip: the name and key are in its tooltip.
  assert.ok(!/<kbd/.test(edit), edit);
  assert.ok(!/>Edit</.test(edit), edit);
});

test("a phone's bar keeps Export in More, and offers it once", () => {
  globalThis.__exportMenuPhone = true;
  const bar = render(h(ui.TopBar));
  const exportTriggers = [...bar.matchAll(/<button[^>]*aria-label="Export"/g)]
    .length;
  assert.equal(exportTriggers, 0, "no Export button beside More");
  const more = moreMenu(bar);
  assert.match(more, /role="group" aria-label="Export"/);
  assert.equal(
    [...bar.matchAll(/role="group" aria-label="Export"/g)].length,
    1,
    "one Export entry on the screen",
  );
});

test("a wider window keeps its bar: no Menu, Export beside More, feedback in the bar", () => {
  globalThis.__exportMenuPhone = false;
  ui.modeActions.closeTab(plan.path, { discard: true });
  ui.modeActions.closeTab(planCopy.path, { discard: true });
  ui.modeActions.closeTab(ui.HOME_TAB, { discard: true });
  ui.modeActions.closeTab(notes.path, { discard: true });
  show(notes);
  try {
    const bar = render(h(ui.TopBar));
    assert.ok(!bar.includes('data-slot="phone-menu"'));
    assert.match(bar, /<button[^>]*aria-label="Export"/);
    assert.ok(!moreMenu(bar).includes('aria-label="Export"'));
    assert.ok(barButtons(bar).includes("Send feedback"));
  } finally {
    ui.modeActions.addTab(ui.HOME_TAB);
    ui.modeActions.addTab(notes.path);
    ui.modeActions.addTab(plan.path);
    ui.modeActions.addTab(planCopy.path);
    show(notes);
  }
});

test("on a phone the sheet lists the open tabs in order, without Home, the shown one current", () => {
  globalThis.__exportMenuPhone = true;
  const sheet = render(h(ui.PhoneOpenTabs));
  assert.match(sheet, /data-slot="phone-open-tabs"/);
  assert.match(sheet, /aria-label="Open tabs"/);
  const rows = sheet.split('data-slot="phone-open-tab"').slice(1);
  assert.equal(
    rows.length,
    3,
    "Notes, Plan and Plan; Home is the sheet's own entry",
  );
  assert.ok(rows[0].includes("Notes") && rows[1].includes("Plan"));
  assert.ok(!sheet.includes(">Home<"));
  const current = rows.filter((row) => row.includes('aria-current="page"'));
  assert.equal(current.length, 1);
  assert.ok(current[0].includes("Notes"));
  // Each row closes on its own, by name. (Where two same-titled tabs live is the walk's check:
  // it needs the folder index.)
  assert.match(rows[1], /aria-label="Close “Plan”"/);
  // The tab strip itself draws nothing on a phone.
  const strip = render(h(ui.DocTabs));
  assert.ok(!strip.includes('data-slot="doc-tabs"'));
});

test("on a phone the sheet holds feedback and theme; a wider window's sheet does not", () => {
  globalThis.__exportMenuPhone = true;
  const tools = render(h(ui.PhoneShellTools));
  assert.match(tools, /data-slot="phone-shell-tools"/);
  assert.match(tools, /aria-label="Feedback, notifications and theme"/);
  assert.match(tools, /aria-label="Send feedback"/);
  globalThis.__exportMenuPhone = false;
  assert.ok(!render(h(ui.PhoneShellTools)).includes("phone-shell-tools"));
  assert.ok(!render(h(ui.PhoneOpenTabs)).includes("phone-open-tab"));
  assert.equal(render(h(ui.PhoneMenuButton)).includes("Menu"), true);
});
