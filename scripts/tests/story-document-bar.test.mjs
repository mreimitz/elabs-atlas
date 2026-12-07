/**
 * DG-411 (owner ruling 2026-11-22, RS-32 v2 targets 01, 06 and 08): a story's document bar draws
 * exactly the target's controls, and every other kind keeps the bar it had.
 *
 * - Reading: the location and Private draft on the left; a bare pencil (Edit story, key E in its
 *   tooltip), a bare download icon (the Export menu) and More on the right. No labelled Edit, no
 *   key chip, no Present.
 * - Edit: Private draft and "Saved" on the left; Story / Slides / Source in words, with no Map
 *   switch; Undo and Redo as bare icons, Done as the one accent with no key chip, and More. No
 *   Export and no Present.
 * - Reviewer finding 6: the bar's Undo and Redo show on the Story view only; the Slides view and
 *   the map draw their own pair, so one action has one entry.
 * - DG-454 (owner request 2026-11-24): a diagram's bar draws the same buttons as the story's:
 *   Edit, Present, Export and More as bare icons in reading (the key E in Edit's tooltip, no
 *   chip), Done as the one accent in Edit, and its Undo/Redo.
 *
 * Static rendering, no browser.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import {
  documentBody,
  managedSession,
  revision,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";
import { publication } from "./helpers/managed-ui-collab-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
// A real DOM (jsdom), so the bar's More menu can be opened; static rendering ignores it.
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://x/#home",
});
const { window } = dom;
for (const key of Object.getOwnPropertyNames(window)) {
  if (key in globalThis) continue;
  try {
    globalThis[key] = window[key];
  } catch {
    // A read-only global Node already owns.
  }
}
globalThis.window = window;
globalThis.document = window.document;
globalThis.HTMLElement = window.HTMLElement;
globalThis.Element = window.Element;
globalThis.Node = window.Node;
globalThis.Event = window.Event;
globalThis.CustomEvent = window.CustomEvent;
globalThis.KeyboardEvent = window.KeyboardEvent;
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.AbortController = window.AbortController;
globalThis.AbortSignal = window.AbortSignal;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.matchMedia = () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
});
globalThis.matchMedia = window.matchMedia;
window.HTMLElement.prototype.scrollIntoView ??= () => undefined;
window.HTMLElement.prototype.hasPointerCapture ??= () => false;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// Static rendering reads the client snapshot of `useSyncExternalStore`.
const SHIM = "/@story-document-bar-react-shim";
const plugins = [
  {
    name: "story-document-bar-react-shim",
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
    `${root}scripts/tests/helpers/story-document-bar-entry.ts`,
    { root, configFile: false, logLevel: "error", plugins },
  )
).module;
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

let next = 800;
function bar(
  kind,
  mode,
  {
    visibility = "private",
    view = "page",
    storyPage = null,
    published = false,
    // `readsHead`: a published story whose page shows its saved head (`view=revision-live`):
    // the document names its publication, but the page shows none (the real app's state).
    readsHead = false,
    // `issues`: problems the page publishes for Done's list (owner ruling 3), by severity.
    issues = [],
    // `sceneDiagram`: the story page shows a diagram scene, which draws its own diagram in the
    // diagram store while the story's text stays in the Markdown store.
    sceneDiagram = false,
    // `saveStatus`: the browser's editing session holds this document with this save status.
    saveStatus = null,
  } = {},
) {
  const document = documentBody({
    id: uuid(next++),
    kind,
    title: "From nightly batch to streaming",
    visibility,
    ...(published || readsHead ? { publicationId: uuid(next++) } : {}),
  });
  const path = ui.managedPath(document.id);
  ui.diagramStore.set({ path, text: "", loadedText: "" });
  ui.managedDocumentActions.show({
    path,
    document,
    head: revision({ id: document.headRevisionId, documentId: document.id }),
    // `published`: the story has a publication, so its page opens at `publication-live`.
    publication:
      published && !readsHead
        ? publication({
            id: document.publicationId,
            documentId: document.id,
            kind,
            title: document.title,
          })
        : null,
    permissions: PERMISSIONS,
    settled: true,
  });
  ui.updateExternalDocument(path, { title: document.title, kind });
  ui.managedEditing().store.set(
    saveStatus
      ? { documentId: document.id, status: saveStatus }
      : { documentId: null, status: { kind: "saved" } },
  );
  ui.markdownTextStore.set({
    text: "",
    path: sceneDiagram ? path : null,
    loadCount: 0,
  });
  if (sceneDiagram)
    ui.diagramStore.set({
      path: ui.managedPath(uuid(next++)),
      text: "",
      loadedText: "",
    });
  // `storyPage`: the story page route (`#story/<id>`), with its `view` when it names a version.
  window.location.hash = storyPage
    ? ui.toHash({ kind: "story", id: document.id, ...storyPage })
    : ui.toHash({ kind: "doc", path });
  ui.storyEditorActions.setView(view);
  ui.modeActions.setMode(mode, { confirmed: true });
  const withdraw = ui.publishEditProblems({
    path,
    issues: issues.map((severity, line) => ({
      stage: "dialect",
      path: "",
      code: "test",
      message: `A ${severity}`,
      severity,
      range: {
        start: { line: line + 1, col: 1 },
        end: { line: line + 1, col: 2 },
        offset: [0, 1],
      },
    })),
    reveal() {},
  });
  try {
    return renderToStaticMarkup(tree());
  } finally {
    withdraw();
  }
}

function tree() {
  return h(
    ui.GateSessionProvider,
    { value: managedSession() },
    h(
      ui.ThemeProvider,
      { themes: ui.appThemes, defaultTheme: ui.LIGHT_THEME, storageKey: "t" },
      h(ui.SidebarProvider, null, h(ui.TopBar)),
    ),
  );
}

/** The bar's More menu, opened in the DOM: its lines' words, and the map line when present. */
async function moreMenu(kind, mode) {
  bar(kind, mode);
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  try {
    await act(async () => reactRoot.render(tree()));
    const trigger = host.querySelector('[data-slot="document-file-menu"]');
    assert.ok(trigger, "the bar has its More menu");
    await act(async () => {
      trigger.dispatchEvent(
        new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });
    const items = [...document.querySelectorAll('[role="menuitem"]')];
    assert.ok(items.length > 0, "More opened");
    const map = document.querySelector(
      '[role="menuitem"][data-story-view="map"]',
    );
    return {
      lines: items.map((item) => item.textContent.trim()),
      map: map
        ? {
            text: map.textContent.trim(),
            icon: Boolean(map.querySelector("svg.lucide-workflow")),
            chip: Boolean(map.querySelector("kbd")),
          }
        : null,
      // The bar itself, closed menu aside: no visible Map switch.
      barSwitch: host.querySelectorAll(
        '[data-slot="diagram-toolbar"] [data-story-view="map"]',
      ).length,
    };
  } finally {
    await act(async () => reactRoot.unmount());
    host.remove();
  }
}

/** The markup from one `data-slot` to the next `until` slot (or the end). */
function region(markup, slot, until) {
  const start = markup.indexOf(`data-slot="${slot}"`);
  assert.ok(start >= 0, `${slot} region`);
  const end = until ? markup.indexOf(`data-slot="${until}"`, start) : -1;
  return markup.slice(start, end >= 0 ? end : undefined);
}

/** The document's own controls in the bar's right group, by name, in order. */
function actions(markup) {
  const right = region(markup, "diagram-toolbar-actions");
  const names = [];
  for (const match of right.matchAll(/<(button|a)\b([^>]*)>/g)) {
    const attrs = match[2];
    const slot = /data-slot="([^"]+)"/.exec(attrs)?.[1];
    const label = /aria-label="([^"]+)"/.exec(attrs)?.[1];
    // The account and theme controls sit in the tab row once tabs are open; not the document's.
    if (/feedback|inbox|theme/i.test(`${slot ?? ""} ${label ?? ""}`)) continue;
    names.push(label ?? slot ?? match[0]);
  }
  return names;
}

/** The opening tag of the element carrying `marker`. */
function tagOf(markup, marker) {
  const at = markup.indexOf(marker);
  assert.ok(at >= 0, marker);
  const start = markup.lastIndexOf("<", at);
  return markup.slice(start, markup.indexOf(">", at) + 1);
}

const KEY_CHIP = /<kbd[^>]*>E<\/kbd>/;
/** A class list's own `border` (not `border-color` in a transition list). */
const BORDER = /[\s"]border[\s"]/;

test("a story's bar in reading: Private draft, then Edit, Export and More as bare icons", () => {
  const markup = bar("story", "view");
  const left = region(
    markup,
    "diagram-toolbar-location",
    "diagram-view-controls",
  );
  assert.match(left, /Private draft/);
  assert.doesNotMatch(left, /data-slot="managed-save-status"/);
  assert.deepEqual(actions(markup), ["Edit story", "Export", "More"]);
  assert.match(
    tagOf(markup, 'data-slot="managed-document-edit"'),
    /aria-keyshortcuts="E"/,
  );
  const right = region(markup, "diagram-toolbar-actions");
  assert.doesNotMatch(right, /<kbd/, "no key chip");
  assert.doesNotMatch(right, /data-story-action="present"/, "no Present");
  assert.doesNotMatch(right, />Edit story<|>Export</, "no labelled button");
  for (const slot of [
    "managed-document-edit",
    "story-export",
    "document-file-menu",
  ])
    assert.doesNotMatch(
      tagOf(markup, `data-slot="${slot}"`),
      new RegExp(`${BORDER.source}|bg-primary(?![-/\\w])`),
      `${slot} is a bare icon`,
    );
  assert.doesNotMatch(markup, /data-slot="story-view-controls"/);
});

test("a story page showing a diagram scene keeps its bar usable: the scene's diagram is not the page loading (DG-412 fallout)", () => {
  const markup = bar("story", "view", { storyPage: {}, sceneDiagram: true });
  const header = tagOf(markup, 'data-slot="diagram-toolbar"');
  assert.doesNotMatch(header, /\sinert(=|\s|>)/, "the bar takes clicks");
  assert.doesNotMatch(header, /aria-busy="true"/, "the bar is not busy");
});

test("back on the story page from a diagram scene, Edit opens the story, not the scene's diagram (DG-412 fallout)", () => {
  const markup = bar("story", "view", { storyPage: {}, sceneDiagram: true });
  const story = ui.markdownTextStore.get().path;
  const scene = ui.diagramStore.get().path;
  assert.notEqual(scene, story, "the scene's diagram is in the diagram store");
  assert.deepEqual(actions(markup), ["Edit story", "Export", "More"]);
  ui.modeActions.toggleMode();
  const { modes } = ui.modeStore.get();
  assert.equal(modes[story], "edit", "the story goes into Edit");
  assert.notEqual(modes[scene], "edit", "the scene's diagram stays as it was");
});

test("a shared story's bar has no Private draft badge", () => {
  const markup = bar("story", "view", { visibility: "shared" });
  assert.doesNotMatch(markup, /Private draft/);
  assert.deepEqual(actions(markup), ["Edit story", "Export", "More"]);
});

test("a story's bar in Edit: Saved, Story / Slides / Source, Undo, Redo, Done and More", () => {
  const markup = bar("story", "edit");
  const left = region(
    markup,
    "diagram-toolbar-location",
    "diagram-view-controls",
  );
  assert.match(left, /Private draft/);
  assert.match(
    tagOf(left, 'data-slot="managed-save-status"'),
    /data-status="saved"/,
  );
  assert.match(left, /<\/svg>Saved</);
  const centre = region(
    markup,
    "story-view-controls",
    "diagram-toolbar-actions",
  );
  const words = [
    ...centre.matchAll(/data-story-view="([^"]+)"[^>]*>([^<]*)</g),
  ].map(([, id, word]) => [id, word]);
  assert.deepEqual(words, [
    ["page", "Story"],
    ["slides", "Slides"],
    ["source", "Source"],
  ]);
  assert.doesNotMatch(markup, /data-story-view="map"/, "no Map switch");
  assert.deepEqual(actions(markup), ["Undo", "Redo", "Done", "More"]);
  for (const slot of ["story-undo", "story-redo"])
    assert.match(
      tagOf(markup, `data-slot="${slot}"`),
      /data-variant="ghost"|hover:bg-accent/,
      `${slot} is a bare icon`,
    );
  const done = region(markup, "managed-document-edit", "document-file-menu");
  assert.doesNotMatch(done, /<kbd/, "Done has no key chip");
  assert.match(
    tagOf(markup, 'data-slot="managed-document-edit"'),
    /bg-primary(?![-/\w])/,
  );
  assert.equal(
    (markup.match(/bg-primary(?![-/\w])/g) ?? []).length,
    1,
    "Done is the bar's one accent",
  );
  assert.doesNotMatch(markup, /data-slot="story-export"/, "no Export in Edit");
  assert.doesNotMatch(markup, /data-story-action="present"/, "no Present");
});

test("Done's problem sign takes the accent's ink, its shape naming the severity (contrast on the fill)", () => {
  for (const [severity, icon] of [
    ["warning", "lucide-triangle-alert"],
    ["error", "lucide-circle-x"],
  ]) {
    const markup = bar("story", "edit", { issues: [severity] });
    const sign = tagOf(markup, 'data-slot="edit-problems-sign"');
    assert.match(
      region(markup, "managed-document-edit", "document-file-menu"),
      /data-slot="edit-problems-sign"/,
      `the ${severity} sign sits in Done`,
    );
    assert.match(sign, /text-current/, `the ${severity} sign uses Done's ink`);
    assert.doesNotMatch(
      sign,
      /text-warning-text|text-destructive/,
      `no amber or red on the accent fill (${severity})`,
    );
    assert.match(sign, new RegExp(icon), `the ${severity} sign's own shape`);
  }
});

test("in the story map, the bar's Story segment leads back to the story page (the bar has no Map switch)", async () => {
  bar("story", "edit", { view: "map" });
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  const setView = ui.storyEditorActions.setView;
  const views = [];
  ui.storyEditorActions.setView = (view) => {
    views.push(view);
    setView(view);
  };
  try {
    await act(async () => reactRoot.render(tree()));
    const story = host.querySelector(
      '[data-slot="story-view-controls"] [data-story-view="page"]',
    );
    assert.ok(story, "the bar's Story segment");
    await act(async () => {
      story.dispatchEvent(
        new window.MouseEvent("click", { bubbles: true, cancelable: true }),
      );
    });
    assert.deepEqual(views, ["page"], "Story opens the story page");
  } finally {
    ui.storyEditorActions.setView = setView;
    await act(async () => reactRoot.unmount());
    host.remove();
    ui.storyEditorActions.setView("page");
  }
});

test("the bar's Undo and Redo show on the Story view only (reviewer finding 6)", () => {
  const count = (markup, slot) =>
    (markup.match(new RegExp(`data-slot="${slot}"`, "g")) ?? []).length;
  const page = bar("story", "edit", { view: "page" });
  assert.equal(count(page, "story-undo"), 1);
  assert.equal(count(page, "story-redo"), 1);
  for (const view of ["slides", "source", "map"]) {
    const markup = bar("story", "edit", { view });
    assert.equal(count(markup, "story-undo"), 0, view);
    assert.equal(count(markup, "story-redo"), 0, view);
    assert.deepEqual(actions(markup), ["Done", "More"], view);
  }
});

test("a diagram's bar draws the story bar's buttons: Edit, Present, Export and More as bare icons, Done the accent (DG-454)", () => {
  const view = bar("diagram", "view");
  assert.deepEqual(actions(view), ["Edit", "Present (P)", "Export", "More"]);
  const right = region(view, "diagram-toolbar-actions");
  assert.doesNotMatch(right, KEY_CHIP, "no key chip");
  assert.doesNotMatch(right, />Edit<|>Export</, "no labelled button");
  const editTag = tagOf(view, 'data-slot="managed-document-edit"');
  assert.match(editTag, /aria-keyshortcuts="E"/, "the key is named");
  assert.match(editTag, /aria-label="Edit"/);
  for (const name of ["Edit", "Present (P)", "Export", "More"])
    assert.doesNotMatch(
      tagOf(right, `aria-label="${name}"`),
      new RegExp(`${BORDER.source}|bg-primary(?![-/\\w])`),
      `${name} is a bare icon`,
    );
  // The same Export icon as the story's (owner walk-through 2026-10-19: not the share arrow).
  const exportAt = right.indexOf('aria-label="Export"');
  assert.match(
    right.slice(exportAt, right.indexOf("</button>", exportAt)),
    /lucide-download/,
  );
  const edit = bar("diagram", "edit");
  assert.ok(edit.includes('aria-label="Undo"'));
  assert.ok(edit.includes('aria-label="Redo"'));
  assert.ok(actions(edit).includes("Present (P)"));
  assert.ok(actions(edit).includes("Export"));
  const done = region(edit, "managed-document-edit", "document-file-menu");
  assert.doesNotMatch(done, KEY_CHIP, "Done has no key chip");
  assert.match(
    tagOf(edit, 'data-slot="managed-document-edit"'),
    /bg-primary(?![-/\w])/,
    "Done is the accent",
  );
  assert.equal(
    (edit.match(/bg-primary(?![-/\w])/g) ?? []).length,
    1,
    "Done is the bar's one accent",
  );
  assert.doesNotMatch(
    edit,
    /data-slot="story-undo"|data-slot="story-view-controls"/,
  );
});

test("a whiteboard's bar offers no Web or Pages view switch, as an image's does not (DG-533)", () => {
  const VIEW_SWITCH = 'data-slot="document-view-controls"';
  // The control row: a Markdown document draws the switch in this same harness.
  assert.ok(
    bar("doc", "view").includes(VIEW_SWITCH),
    "a document draws its view switch",
  );
  // DG-554: nor does a chart's.
  for (const kind of ["image", "whiteboard", "chart"])
    for (const mode of ["view", "edit"])
      assert.ok(
        !bar(kind, mode).includes(VIEW_SWITCH),
        `a ${kind} in ${mode} draws no view switch`,
      );
});

test("a whiteboard in Edit shows its save state the whole time, as a story does (DG-534)", () => {
  const stateOf = (markup) =>
    tagOf(
      region(markup, "diagram-toolbar-location", "diagram-toolbar-actions"),
      'data-slot="managed-save-status"',
    );
  const saved = bar("whiteboard", "edit", { saveStatus: { kind: "saved" } });
  assert.match(stateOf(saved), /data-status="saved"/);
  assert.match(stateOf(saved), /title="All changes saved"/);
  assert.match(saved, /<span class="sr-only"> All changes saved<\/span>/);
  const saving = bar("whiteboard", "edit", { saveStatus: { kind: "pending" } });
  assert.match(stateOf(saving), /data-status="saving"/);
  assert.match(stateOf(saving), /title="Saving…"/);
  const failed = bar("whiteboard", "edit", {
    saveStatus: {
      kind: "failed",
      message: "Atlas could not reach the server.",
    },
  });
  assert.match(stateOf(failed), /data-status="failed"/);
  assert.equal(
    (saved.match(/data-slot="managed-save-status"/g) ?? []).length,
    1,
    "the state is shown once",
  );
  // In reading, only a state that needs action shows, as for every other kind.
  assert.doesNotMatch(
    bar("whiteboard", "view", { saveStatus: { kind: "saved" } }),
    /data-slot="managed-save-status"/,
  );
});

test("a story page opened at a named version says which one in the bar, and only there", () => {
  // The version is named only when it is not the one the page opens by default: the saved head
  // of a published story, or the publication (live or approved) of any story.
  for (const [view, published, label] of [
    ["revision-live", true, "Current saved version"],
    ["publication-live", false, "Published version"],
    // The real app: a published story read at its saved head shows no publication; the document
    // still names one, so the head is not the page's default (walk storyWorkflowWalk).
    ["revision-live", "head", "Current saved version"],
  ]) {
    const markup = bar("story", "view", {
      storyPage: { view },
      published: published === true,
      readsHead: published === "head",
    });
    const left = region(
      markup,
      "diagram-toolbar-location",
      "diagram-view-controls",
    );
    assert.match(
      left,
      new RegExp(`data-slot="story-version"[^>]*>${label}<`),
      view,
    );
    assert.equal(
      (markup.match(/data-slot="story-version"/g) ?? []).length,
      1,
      `${view}: shown once`,
    );
    // A badge has a fill, as Private draft beside it does (its border is transparent).
    assert.match(
      tagOf(markup, 'data-slot="story-version"'),
      /border-transparent bg-secondary(?![-/\w])/,
    );
  }
  // Visual review 2026-11-22: the page records its default view in the address on every open
  // (`#story/<id>&view=revision-live`), and the target (target-01) draws no version badge, so a
  // story read at its default version has none: the saved head of an unpublished story, the
  // publication of a published one.
  for (const [view, published] of [
    ["revision-live", false],
    ["publication-live", true],
  ])
    assert.doesNotMatch(
      bar("story", "view", { storyPage: { view }, published }),
      /data-slot="story-version"/,
      `${view}, published ${published}: the default version is not named`,
    );
  // The hosted document page (the targets) and a story page at no named version have none.
  for (const markup of [
    bar("story", "view"),
    bar("story", "view", { storyPage: {} }),
    bar("story", "edit"),
  ])
    assert.doesNotMatch(markup, /data-slot="story-version"/);
});

test("a story's More holds no Story map line: the map is the Flow tab (DG-413 milestone 8)", async () => {
  const edit = await moreMenu("story", "edit");
  assert.equal(edit.map, null, "edit: no map line");
  assert.ok(!edit.lines.includes("Story map"));
  assert.equal(edit.barSwitch, 0, "the bar draws no Map switch");
  const reading = await moreMenu("story", "view");
  assert.equal(reading.map, null, "reading: no map line");
  assert.ok(!reading.lines.includes("Story map"));
  for (const mode of ["view", "edit"]) {
    const diagram = await moreMenu("diagram", mode);
    assert.equal(diagram.map, null, `a diagram (${mode}) has no map line`);
    assert.ok(!diagram.lines.includes("Story map"));
  }
});
