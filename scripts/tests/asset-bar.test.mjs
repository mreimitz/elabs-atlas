/**
 * DG-454 (owner request 2026-11-24): one asset bar for every asset view. A document, a diagram,
 * a story (and any asset kind added later) render their bar through `src/shell/asset-bar.tsx`,
 * and that bar holds the controls rule's three button kinds only (`.claude/rules/ui-controls.md`):
 * bare icons, gray plates and the one accent. No outline button, no bordered toggle, no bordered
 * badge and no key chip.
 *
 * - The source: only `asset-bar.tsx` draws the bar's `<header data-slot="diagram-toolbar">`;
 *   `top-bar.tsx` fills its slots and draws no header of its own.
 * - The rendered bar, for a diagram, a Markdown document, a template and a story, reading and
 *   editing: one asset bar with its slots, the actions in the shared order (Edit, Comments,
 *   Present, Export, More), at most one accent, and none of the banned styles.
 *
 * Static rendering, no browser.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import {
  documentBody,
  folder,
  managedSession,
  revision,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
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

// Static rendering reads the client snapshot of `useSyncExternalStore`.
const SHIM = "/@asset-bar-react-shim";
const plugins = [
  {
    name: "asset-bar-react-shim",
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
  await runnerImport(`${root}scripts/tests/helpers/asset-bar-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
    plugins,
  })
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

// Public/Templates, found by its slot (DG-127): a document there is a template.
const publicRoot = folder({ name: "Public", slot: "public-root" });
const templates = folder({
  name: "Templates",
  parentId: publicRoot.id,
  slot: "public-templates",
});
const examples = folder({
  name: "Examples",
  parentId: publicRoot.id,
  slot: "public-examples",
});
ui.managedNavStore.set({
  personal: { status: "idle", area: null, error: null },
  shared: { status: "ready", error: null, folders: [], cursor: null },
  public: {
    status: "ready",
    area: {
      status: "ready",
      root: publicRoot,
      folders: [templates, examples],
      cursor: null,
    },
    error: null,
  },
  index: { status: "ready", error: null, folders: [] },
  expanded: new Set(),
  documents: {},
});
const SESSION = managedSession({
  "copy.create": { allowed: true, reason: "allowed" },
});

let next = 900;
/** The whole top bar for one asset, as the page renders it. */
function render(
  kind,
  mode,
  {
    template = false,
    folderId = null,
    storyPage = false,
    invalid = false,
  } = {},
) {
  const document = documentBody({
    id: uuid(next++),
    kind,
    title: "Payments platform",
    visibility: template ? "shared" : "private",
    ...(template
      ? { folderId: templates.id, publicationId: uuid(next++) }
      : {}),
    ...(folderId ? { folderId } : {}),
  });
  const path = ui.managedPath(document.id);
  ui.diagramStore.set({ path, text: "", loadedText: "" });
  ui.managedDocumentActions.show({
    path,
    document,
    head: revision({
      id: document.headRevisionId,
      documentId: document.id,
      ...(invalid ? { valid: false } : {}),
    }),
    publication: null,
    permissions: PERMISSIONS,
    settled: true,
  });
  ui.updateExternalDocument(path, { title: document.title, kind });
  ui.markdownTextStore.set({
    text: "",
    path: kind === "diagram" ? null : path,
    loadCount: 0,
  });
  // `storyPage`: the story page route (`#story/<id>`), the page a story opens on.
  window.location.hash = storyPage
    ? ui.toHash({ kind: "story", id: document.id })
    : ui.toHash({ kind: "doc", path });
  ui.storyEditorActions.setView("page");
  ui.modeActions.setMode(mode, { confirmed: true });
  return renderToStaticMarkup(
    h(
      ui.GateSessionProvider,
      { value: SESSION },
      h(
        ui.ThemeProvider,
        { themes: ui.appThemes, defaultTheme: ui.LIGHT_THEME, storageKey: "t" },
        h(ui.SidebarProvider, null, h(ui.TopBar)),
      ),
    ),
  );
}

/** The bar's own markup, from its header to the header's end. */
function barOf(markup) {
  const start = markup.lastIndexOf("<header", markup.indexOf("data-asset-bar"));
  assert.ok(start >= 0, "an asset bar");
  return markup.slice(start, markup.indexOf("</header>", start) + 9);
}

/** Every opening tag in `markup` whose class list holds `token`. */
function tagsWith(markup, token) {
  return [...markup.matchAll(/<[a-z][^>]*>/g)]
    .map(([tag]) => tag)
    .filter((tag) =>
      (/class="([^"]*)"/.exec(tag)?.[1] ?? "").split(/\s+/).includes(token),
    );
}

/** The bar's action names, in order, as `story-document-bar.test.mjs` reads them. */
function actions(markup) {
  const at = markup.indexOf('data-slot="diagram-toolbar-actions"');
  const names = [];
  for (const match of markup.slice(at).matchAll(/<(button|a)\b([^>]*)>/g)) {
    const label = /aria-label="([^"]+)"/.exec(match[2])?.[1];
    const slot = /data-slot="([^"]+)"/.exec(match[2])?.[1];
    if (/feedback|inbox|theme/i.test(`${slot ?? ""} ${label ?? ""}`)) continue;
    names.push(label ?? slot ?? "?");
  }
  return names;
}

const SHARED_ORDER = [
  "Edit",
  "Edit story",
  "Comments",
  "Present",
  "Export",
  "More",
];

/**
 * Each asset, reading and editing, with the actions its bar had before DG-454: none added or
 * dropped. DG-164 S2 (owner decision 2026-12-19): editing a diagram, Visual layout went into the
 * Layout menu, Source into the lens switch, and Undo and Redo came to sit before Done.
 */
const CASES = [
  ["diagram", "view", {}, ["Edit", "Present", "Export", "More"]],
  [
    "diagram",
    "edit",
    {},
    ["Inspector", "Undo", "Redo", "Done", "Present", "Export", "More"],
  ],
  ["doc", "view", {}, ["Edit", "Export", "More"]],
  ["doc", "edit", {}, ["Done", "Export", "More"]],
  ["story", "view", {}, ["Edit story", "Export", "More"]],
  ["story", "edit", {}, ["Undo", "Redo", "Done", "More"]],
  ["doc", "view", { template: true }, ["Edit", "Export", "More"]],
];

/** The banned looks: an outline or outline-subtle button, a bordered toggle, a dashed one. */
const BANNED = [
  ["an outline button", /border-button-outline-border/],
  ["an outline-subtle button", /\bborder border-border bg-background\b/],
  ["a bordered toggle", /(?<![-:\w])border-input(?![-\w])/],
  ["a dashed button", /(?<![-:\w])border-dashed(?![-\w])/],
  ["a key chip", /<kbd[\s>]/],
];

for (const [kind, mode, opts, expected] of CASES) {
  const name = `${opts.template ? "a template" : `a ${kind}`} (${mode})`;
  test(`${name} renders its bar through the one asset bar, with its slots`, () => {
    const markup = render(kind, mode, opts);
    assert.equal((markup.match(/data-asset-bar=""/g) ?? []).length, 1);
    assert.equal(
      (markup.match(/data-slot="diagram-toolbar"/g) ?? []).length,
      1,
      "no second bar",
    );
    const bar = barOf(markup);
    for (const slot of [
      "diagram-toolbar-location",
      "asset-bar-state",
      "diagram-view-controls",
      "diagram-toolbar-actions",
    ])
      assert.ok(bar.includes(`data-slot="${slot}"`), slot);
  });

  test(`${name}'s bar holds bare icons, gray plates and one accent only: no outline, no border, no key chip`, () => {
    const bar = barOf(render(kind, mode, opts));
    for (const [what, pattern] of BANNED)
      assert.doesNotMatch(bar, pattern, `no ${what} in the bar`);
    for (const tag of tagsWith(bar, "rounded-badge"))
      assert.match(tag, /border-transparent/, `a filled badge: ${tag}`);
    assert.ok(
      (bar.match(/(?<![-:\w])bg-primary(?![-/\w])/g) ?? []).length <= 1,
      "at most one accent",
    );
    assert.deepEqual(actions(bar), expected, "the same actions as before");
    const order = actions(bar).filter((n) => SHARED_ORDER.includes(n));
    assert.deepEqual(
      order,
      [...order].sort(
        (a, b) => SHARED_ORDER.indexOf(a) - SHARED_ORDER.indexOf(b),
      ),
      `the shared order: ${order.join(", ")}`,
    );
  });
}

test("reading a diagram, View options is one bare icon holding the detail level and flow animation (DG-164 S1)", () => {
  const bar = barOf(render("diagram", "view"));
  const views = bar.slice(
    bar.indexOf('data-slot="diagram-view-controls"'),
    bar.indexOf('data-slot="diagram-toolbar-actions"'),
  );
  const at = views.indexOf('data-slot="view-options"');
  assert.ok(at >= 0, "View options sits among the view switches");
  const trigger = views.slice(
    views.lastIndexOf("<", at),
    views.indexOf(">", at) + 1,
  );
  assert.match(
    trigger,
    /aria-label="View options"/,
    "its name, in the tooltip",
  );
  assert.doesNotMatch(
    trigger,
    /(?<![-:\w])bg-(secondary|primary)(?![-/\w])/,
    "a bare icon",
  );
  assert.ok(
    !views.slice(at).includes(">View options<"),
    "no label on the button",
  );
  // Owner decision 2026-12-19: the segmented detail level and the flow icon left the bar.
  assert.ok(
    !views.includes('data-slot="detail-level-control"'),
    "no detail-level group",
  );
  assert.doesNotMatch(
    views,
    /aria-label="(Pause|Resume) flow animation"/,
    "no flow icon",
  );
  assert.ok(!views.includes(">Your view<"), "no override text");
});

/** The bar's view switches: from the views slot to the actions slot. */
function viewsOf(bar) {
  return bar.slice(
    bar.indexOf('data-slot="diagram-view-controls"'),
    bar.indexOf('data-slot="diagram-toolbar-actions"'),
  );
}

/** The opening tag of the element holding `attribute`. */
function tagAt(markup, attribute) {
  const at = markup.indexOf(attribute);
  assert.ok(at >= 0, attribute);
  return markup.slice(markup.lastIndexOf("<", at), markup.indexOf(">", at) + 1);
}

test("editing a diagram, Layout is one bare icon among the view switches: no Auto | Manual group, no Re-layout or Visual layout icon (DG-164 S2)", () => {
  const bar = barOf(render("diagram", "edit"));
  const views = viewsOf(bar);
  const trigger = tagAt(views, 'data-slot="layout-menu"');
  assert.match(trigger, /aria-label="Layout"/, "its name, in the tooltip");
  assert.match(trigger, /aria-haspopup="menu"/, "it opens a menu");
  assert.doesNotMatch(
    trigger,
    /(?<![-:\w])bg-(secondary|primary)(?![-/\w])/,
    "a bare icon",
  );
  // Owner decision 2026-12-19: the segmented Auto | Manual and the two icons left the bar.
  assert.doesNotMatch(
    bar,
    /role="group" aria-label="Layout"/,
    "no Auto | Manual group",
  );
  assert.doesNotMatch(
    bar,
    /aria-label="(Auto layout mode|Manual layout mode|Re-layout|Auto layout|Visual layout)"/,
    "no layout icon of its own",
  );
  // Reading, the Layout menu does not show: it changes the file.
  assert.ok(
    !barOf(render("diagram", "view")).includes('data-slot="layout-menu"'),
  );
});

test("editing a diagram, Source is the lens switch's third choice, not a toggle of its own (DG-164 S2)", () => {
  const bar = barOf(render("diagram", "edit"));
  const lens = bar.slice(
    bar.indexOf('data-slot="lens-control"'),
    bar.indexOf("</div></div>", bar.indexOf('data-slot="lens-control"')),
  );
  assert.match(lens, /grid-cols-3/, "three choices");
  const source = tagAt(lens, 'data-slot="diagram-source-toggle"');
  assert.match(source, /role="radio"/, "a choice of the switch");
  assert.match(
    source,
    /aria-checked="true"/,
    "Edit opens with the source shown",
  );
  assert.equal(
    (bar.match(/data-slot="diagram-source-toggle"/g) ?? []).length,
    1,
    "one Source",
  );
  assert.match(lens, /<span class="sr-only">Source<\/span>/);
  // Reading, the switch keeps its two lenses.
  const read = barOf(render("diagram", "view"));
  assert.match(read, /grid-cols-2/);
  assert.ok(!read.includes('data-slot="diagram-source-toggle"'));
});

test("editing a diagram, Undo and Redo show once, directly before Done (DG-164 S2)", () => {
  const bar = barOf(render("diagram", "edit"));
  assert.equal((bar.match(/aria-label="Undo"/g) ?? []).length, 1);
  assert.equal((bar.match(/aria-label="Redo"/g) ?? []).length, 1);
  const names = actions(bar);
  assert.deepEqual(
    names.slice(names.indexOf("Done") - 2, names.indexOf("Done") + 1),
    ["Undo", "Redo", "Done"],
  );
  assert.ok(!actions(barOf(render("diagram", "view"))).includes("Undo"));
});

test("a diagram's problems show once: the badge while reading, Done's sign while editing (DG-164 S2)", () => {
  const state = (bar) =>
    bar.slice(
      bar.indexOf('data-slot="asset-bar-state"'),
      bar.indexOf('data-slot="diagram-view-controls"'),
    );
  assert.match(
    state(barOf(render("diagram", "view", { invalid: true }))),
    />Has problems</,
  );
  assert.doesNotMatch(
    state(barOf(render("diagram", "edit", { invalid: true }))),
    /Has problems/,
  );
  // A Markdown document has no Done sign: its badge stays in Edit.
  assert.match(
    state(barOf(render("doc", "edit", { invalid: true }))),
    />Has problems</,
  );
});

test("reading, Edit is the same bare pencil on a diagram, a document and a story, its key in the tooltip", () => {
  for (const kind of ["diagram", "doc", "story"]) {
    const bar = barOf(render(kind, "view"));
    const at = bar.indexOf('data-slot="managed-document-edit"');
    const tag = bar.slice(bar.lastIndexOf("<", at), bar.indexOf(">", at) + 1);
    assert.match(tag, /aria-keyshortcuts="E"/, kind);
    assert.match(tag, /hover:bg-accent/, `${kind}: a ghost button`);
    assert.match(tag, /size-control-sm/, `${kind}: icon-sm`);
    assert.match(
      bar.slice(at, bar.indexOf("</button>", at)),
      /lucide-pencil/,
      `${kind}: the pencil`,
    );
  }
});

test("editing, Done is the one accent on a diagram, a document and a story", () => {
  for (const kind of ["diagram", "doc", "story"]) {
    const bar = barOf(render(kind, "edit"));
    const at = bar.indexOf('data-slot="managed-document-edit"');
    const tag = bar.slice(bar.lastIndexOf("<", at), bar.indexOf(">", at) + 1);
    assert.match(tag, /aria-label="Done"/, kind);
    assert.match(tag, /(?<![-:\w])bg-primary(?![-/\w])/, `${kind}: the accent`);
  }
});

test("a template says so in a filled badge; Use this template is in More, not the bar (DG-164 S1)", () => {
  const bar = barOf(render("doc", "view", { template: true }));
  const state = bar.slice(
    bar.indexOf('data-slot="asset-bar-state"'),
    bar.indexOf('data-slot="diagram-view-controls"'),
  );
  const badge = tagsWith(state, "rounded-badge").find((tag) =>
    tag.includes('data-slot="template-badge"'),
  );
  assert.ok(badge, "the Template badge sits in the state slot");
  assert.match(badge, /border-transparent bg-secondary/);
  // Owner decision 2026-12-19: the gray plate left the bar; More's copy entry carries it
  // (`managedFileMenuEntries`, managed-document-chrome.test.mjs).
  assert.ok(
    !bar.includes('data-slot="use-template"'),
    "no Use this template control in the bar",
  );
  assert.ok(!bar.includes(">Use this template<"));
});

/** The folder crumbs of a bar's breadcrumb, in order, and what follows the breadcrumb. */
function crumbs(bar) {
  const location = bar.slice(
    bar.indexOf('data-slot="diagram-toolbar-location"'),
    bar.indexOf('data-slot="diagram-view-controls"'),
  );
  const nav = location.slice(0, location.indexOf("</nav>"));
  const folders = [
    // A folder crumb is a list item holding its name as plain text (the name is in an `h1`).
    ...nav.matchAll(/<li class="[^"]*">([^<]+)<\/li>/g),
  ].map(([, text]) => text);
  const state = location.slice(location.indexOf('data-slot="asset-bar-state"'));
  return { folders, state, location };
}

test("a story's bar shows the same folder breadcrumb as a diagram's, then its state badge", () => {
  const story = crumbs(
    barOf(render("story", "view", { folderId: examples.id, storyPage: true })),
  );
  const diagram = crumbs(
    barOf(render("diagram", "view", { folderId: examples.id })),
  );
  assert.deepEqual(story.folders, ["Public", "Examples"]);
  assert.deepEqual(diagram.folders, story.folders, "the same trail");
  // The breadcrumb comes first, the state slot after it: Private draft sits there.
  assert.ok(
    story.location.indexOf("</nav>") <
      story.location.indexOf('data-slot="asset-bar-state"'),
  );
  assert.match(story.state, /Private draft/);
});

/** Every source file under `src/`. */
function sources(dir = join(root, "src")) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

test("only the asset bar draws the bar: no view renders its own", () => {
  const drawing = sources()
    .filter((path) =>
      /data-slot="diagram-toolbar"/.test(readFileSync(path, "utf8")),
    )
    .map((path) => relative(root, path));
  assert.deepEqual(drawing, ["src/shell/asset-bar.tsx"]);
  const topBar = readFileSync(join(root, "src/shell/top-bar.tsx"), "utf8");
  assert.doesNotMatch(topBar, /<header\b/, "the top bar draws no header");
  assert.match(topBar, /<AssetBar\b/, "the top bar renders the asset bar");
});

test("DG-534: a whiteboard that is still loading shows a whiteboard's bar, not a diagram's", () => {
  const id = uuid(next++);
  const path = ui.managedPath(id);
  const nav = ui.managedNavStore.get();
  const loading = (kind) => {
    ui.managedNavStore.set({
      ...nav,
      documents: {
        [examples.id]: {
          status: "ready",
          error: null,
          cursor: null,
          items: [{ id, kind, title: "Plan", folderId: examples.id }],
        },
      },
    });
    // The page has the path; the document itself has not come yet.
    ui.diagramStore.set({ path, text: "", loadedText: "" });
    ui.markdownTextStore.set({ text: "", path: null, loadCount: 0 });
    window.location.hash = ui.toHash({ kind: "doc", path });
    ui.modeActions.setMode("view", { confirmed: true });
    return barOf(
      renderToStaticMarkup(
        h(
          ui.GateSessionProvider,
          { value: SESSION },
          h(
            ui.ThemeProvider,
            {
              themes: ui.appThemes,
              defaultTheme: ui.LIGHT_THEME,
              storageKey: "t",
            },
            h(ui.SidebarProvider, null, h(ui.TopBar)),
          ),
        ),
      ),
    );
  };
  try {
    const board = loading("whiteboard");
    assert.match(board, /data-slot="asset-bar-slot-views"/);
    assert.match(board, /data-slot="asset-bar-slot-actions"/);
    assert.ok(!actions(board).includes("Present"), "no diagram control");
    // Another kind's loading bar stays as it was.
    assert.doesNotMatch(loading("diagram"), /data-slot="asset-bar-slot-/);
  } finally {
    ui.managedNavStore.set(nav);
  }
});

/** The `aria-keyshortcuts` of the bar's control named `name` (its `aria-label`). */
function keysOf(markup, name) {
  const tag = [...markup.matchAll(/<(button|a)\b([^>]*)>/g)]
    .map((match) => match[2])
    .find((attributes) => attributes.includes(`aria-label="${name}"`));
  assert.ok(tag, `a control named ${name}`);
  return /aria-keyshortcuts="([^"]*)"/.exec(tag)?.[1];
}

test("DG-164 S4: the diagram bar's tools take their names and keys from the diagram tool table", () => {
  const tools = ui.DIAGRAM_TOOLS;
  const view = barOf(render("diagram", "view"));
  // Present's name is a name: its key is in the tooltip and in aria-keyshortcuts, never in it.
  assert.ok(actions(view).includes(tools.present.label));
  assert.equal(keysOf(view, tools.present.label), ui.toolAriaKeys("present"));
  assert.equal(keysOf(view, tools.edit.label), ui.toolAriaKeys("edit"));
  assert.ok(
    !actions(view).some((name) => name.endsWith(")")),
    "no key in a name",
  );
  const edit = barOf(render("diagram", "edit"));
  for (const id of ["undo", "redo", "present"])
    assert.equal(keysOf(edit, tools[id].label), ui.toolAriaKeys(id), id);
  assert.equal(keysOf(edit, "Done"), ui.toolAriaKeys("edit"));
});

/**
 * The bar's controls a person counts, from the view switches to the end: each button or link is
 * one, a switch's choices are one together, and the app's own Feedback, Inbox and Theme (in
 * every bar, not the diagram's) are not counted.
 */
function controlsOf(bar) {
  const tail = bar.slice(bar.indexOf('data-slot="diagram-view-controls"'));
  const names = [];
  let inSwitch = false;
  for (const match of tail.matchAll(/<(button|a)\b([^>]*)>/g)) {
    const label = /aria-label="([^"]+)"/.exec(match[2])?.[1] ?? "";
    const slot = /data-slot="([^"]+)"/.exec(match[2])?.[1] ?? "";
    if (/feedback|inbox|theme/i.test(`${slot} ${label}`)) continue;
    const choice = /role="radio"/.test(match[2]);
    if (choice && inSwitch) continue;
    inSwitch = choice;
    names.push(choice ? "Lens" : label || slot || "?");
  }
  return names;
}

test("DG-164 S5 (RS-12 proposal §5, criterion 1): a diagram's bar holds at most 8 controls reading and 12 editing", () => {
  // Comments draws only where the hosted page has comments; the static bar leaves it out, so
  // one place is kept for it. The hosted walk counts the live bar with it.
  const view = controlsOf(barOf(render("diagram", "view")));
  assert.ok(view.length + 1 <= 8, `reading: ${view.join(", ")} and Comments`);
  const edit = controlsOf(barOf(render("diagram", "edit")));
  assert.ok(edit.length + 1 <= 12, `editing: ${edit.join(", ")} and Comments`);
  assert.equal(
    edit.filter((name) => name === "Lens").length,
    1,
    "one lens switch",
  );
});
