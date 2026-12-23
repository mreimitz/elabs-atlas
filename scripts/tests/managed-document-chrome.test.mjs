/**
 * DG-136 step 6b: the hosted top bar and the proposal review treat a Markdown document (kind
 * `doc`) as a document. The bar offers only what applies to a document (title, save state,
 * Edit/Done, the File menu, the account controls) and keeps every diagram control for a
 * diagram, component and catalog entry; the review draws a document as rendered Markdown with
 * no canvas and never hands Markdown to the compiler. Static rendering, no browser.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
import { reviewProposal } from "./helpers/managed-ui-collab-fixtures.mjs";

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
const SHIM = "/@managed-document-chrome-react-shim";
const plugins = [
  {
    name: "managed-document-chrome-react-shim",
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
    `${root}scripts/tests/helpers/managed-document-chrome-entry.ts`,
    { root, configFile: false, logLevel: "error", plugins },
  )
).module;
globalThis.document = {
  getElementById: () => ({ isConnected: true, focus() {} }),
  querySelector: () => null,
};

ui.setManagedRoutes(true);
// DG-158: these tests read the source pane; Edit opens the visual editor by default.
ui.editorModeActions.setEditor("source");
const KINDS = ["diagram", "component", "catalog-entry", "doc"];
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

// ── The bar's control groups, per kind ─────────────────────────────────────────────────────

test("a document offers no diagram control group; every other kind keeps them all", () => {
  for (const kind of KINDS) {
    const bar = ui.barControls(kind);
    const diagramLike = kind !== "doc";
    assert.deepEqual(
      { ...bar },
      {
        diagram: diagramLike,
        export: diagramLike,
        history: diagramLike,
        canvasView: diagramLike,
        sidePanels: diagramLike,
      },
      kind,
    );
  }
  // A page whose kind is not known yet keeps today's bar.
  for (const unknown of [null, undefined])
    assert.equal(ui.barControls(unknown).diagram, true);
});

// DG-533: a whiteboard draws its own read-only board: no diagram control applies to it.
test("a whiteboard offers no diagram control group", () => {
  assert.deepEqual(
    { ...ui.barControls("whiteboard") },
    {
      diagram: false,
      export: false,
      history: false,
      canvasView: false,
      sidePanels: false,
    },
  );
});

// DG-554: a chart draws its own sheet: no diagram control applies to it.
test("a chart offers no diagram control group", () => {
  assert.deepEqual(
    { ...ui.barControls("chart") },
    {
      diagram: false,
      export: false,
      history: false,
      canvasView: false,
      sidePanels: false,
    },
  );
});

test("the File menu leaves out Export YAML for a document and keeps it for every other kind", () => {
  const ids = (kind, yaml = "# Notes for {{customer}}\n") =>
    ui
      .managedFileMenuEntries({
        document: { publicationId: null, kind },
        head: revision({ yaml }),
        permissions: PERMISSIONS,
        settled: true,
      })
      .map((entry) => entry.id);
  assert.ok(!ids("doc").includes("export"));
  for (const kind of ["diagram", "component", "catalog-entry", undefined])
    assert.ok(ids(kind).includes("export"), String(kind));
  // "Properties…" sits right after Rename, as the shared item menu orders it (DG-187). DG-329:
  // a story, document and diagram always have it, with or without a field to fill in: their
  // Design or Theme lives there.
  const NO_FIELD = "# Notes\n\nNothing to fill in.\n";
  for (const kind of ["doc", "story", "diagram"])
    for (const yaml of [undefined, NO_FIELD])
      assert.deepEqual(ids(kind, yaml).slice(0, 3), [
        "copy-link",
        "rename",
        "properties",
      ]);
  // No other kind has it here, with a field in the text or not.
  for (const kind of ["component", "catalog-entry", "image", undefined])
    for (const yaml of [undefined, NO_FIELD])
      assert.ok(!ids(kind, yaml).includes("properties"), String(kind));
  // DG-199: another plain-text kind has it only when its text holds a field to fill in.
  assert.ok(ids("story-template").includes("properties"));
  assert.ok(!ids("story-template", NO_FIELD).includes("properties"));
  // The rest of the menu is the same for a document (which has no Replace content…: no YAML;
  // it has Replace from Markdown… instead, DG-201).
  assert.deepEqual(
    ids("doc").filter((id) => id !== "replace-markdown"),
    ids("diagram").filter((id) => id !== "export" && id !== "replace-content"),
  );
  assert.ok(ids("doc").includes("replace-markdown"));
  assert.ok(!ids("diagram").includes("replace-markdown"));
});

test("DG-574: a chart of a document offers Move to library and no Access; a library chart the reverse", () => {
  const ids = (document, permissions = {}) =>
    ui
      .managedFileMenuEntries({
        document: { publicationId: null, kind: "chart", ...document },
        head: revision(),
        permissions: { ...PERMISSIONS, ...permissions },
        settled: true,
      })
      .map((entry) => entry.id);
  const owned = { parentDocumentId: "11111111-1111-4111-8111-111111111111" };
  assert.ok(ids(owned).includes("move-to-library"));
  assert.ok(!ids(owned).includes("access"));
  assert.ok(!ids(owned, { edit: false }).includes("move-to-library"));
  assert.ok(!ids({}).includes("move-to-library"));
  assert.ok(ids({}).includes("access"));
});

test("DG-588: Save as a template is offered only where the version shown is the one the server copies", () => {
  const offered = (publication, permissions = {}) =>
    ui
      .managedFileMenuEntries({
        document: { publicationId: null, kind: "table", headRevisionId: "r2" },
        head: revision({ yaml: "table: 1\ntitle: T\none: Row\n" }),
        publication,
        permissions: { ...PERMISSIONS, ...permissions },
        settled: true,
      })
      .some((entry) => entry.id === "save-template");
  assert.ok(offered(null));
  assert.ok(offered({ revisionId: "r2" }), "a reader of the current version");
  assert.ok(!offered({ revisionId: "r1" }), "a reader of an older version");
  assert.ok(!offered(null, { create: false }));
});

test("the File menu offers Copy Markdown after Copy link for a document only (owner 2026-11-29)", () => {
  let copied = 0;
  const entries = (kind, copy) =>
    ui.managedFileMenuEntries(
      {
        document: { publicationId: null, kind },
        head: revision(),
        permissions: PERMISSIONS,
        settled: true,
      },
      true,
      false,
      null,
      { inPersonal: false, suggest: false },
      copy,
    );
  const doc = entries("doc", () => (copied += 1));
  assert.deepEqual(
    doc.slice(0, 2).map((entry) => [entry.id, entry.label]),
    [
      ["copy-link", "Copy link"],
      ["copy-markdown", "Copy Markdown"],
    ],
  );
  doc.find((entry) => entry.id === "copy-markdown").run(null);
  assert.equal(copied, 1, "the entry runs the page's copy");
  // Without the page's copy, and for every other kind, it is not offered.
  assert.ok(!entries("doc").some((entry) => entry.id === "copy-markdown"));
  for (const kind of ["diagram", "story", "component"])
    assert.ok(
      !entries(kind, () => {}).some((entry) => entry.id === "copy-markdown"),
      kind,
    );
});

test("on a template, More offers Use this template in the copy entry's place (DG-164 S1)", () => {
  // Owner decision 2026-12-19: Use this template left the bar for More, replacing Make a copy.
  const copyEntries = (place, permissions = PERMISSIONS) =>
    ui
      .managedFileMenuEntries(
        {
          document: { publicationId: "pub-1", kind: "diagram" },
          head: revision(),
          permissions,
          settled: true,
        },
        true,
        false,
        null,
        place,
      )
      .filter((entry) => entry.id === "copy")
      .map((entry) => entry.label);
  assert.deepEqual(
    copyEntries({ inPersonal: false, suggest: false, template: true }),
    ["Use this template"],
    "one entry, named for the template",
  );
  assert.deepEqual(
    copyEntries({ inPersonal: true, suggest: false }),
    ["Make a copy"],
    "not a template: the copy entry keeps its own words",
  );
  // A template the person may copy (`canMakeCopy`) offers it even without the copy right.
  assert.deepEqual(
    copyEntries(
      { inPersonal: false, suggest: false, template: true },
      { ...PERMISSIONS, copy: false },
    ),
    ["Use this template"],
  );
});

test("the File menu offers Watch and Mute once the state is known, each toggling its own", () => {
  // DG-210: the state is read when the menu first opens; until then neither entry shows.
  const entries = (watch) =>
    ui
      .managedFileMenuEntries(
        {
          document: { publicationId: null, kind: "diagram" },
          head: revision(),
          permissions: PERMISSIONS,
          settled: true,
        },
        true,
        false,
        watch,
      )
      .filter((entry) => entry.id === "watch" || entry.id === "mute")
      .map((entry) => [entry.id, entry.label]);
  assert.deepEqual(entries(undefined), []);
  assert.deepEqual(entries(null), []);
  assert.deepEqual(entries("default"), [
    ["watch", "Watch"],
    ["mute", "Mute"],
  ]);
  assert.deepEqual(entries("watch"), [
    ["watch", "Unwatch"],
    ["mute", "Mute"],
  ]);
  assert.deepEqual(entries("mute"), [
    ["watch", "Watch"],
    ["mute", "Unmute"],
  ]);
});

// ── The rendered bar ───────────────────────────────────────────────────────────────────────

function bar(kind, mode = "view", { externalOnly = false, issues = [] } = {}) {
  const document = documentBody({ id: uuid(700), kind, title: "Notes" });
  const path = ui.managedPath(document.id);
  // Text as loaded: an unsaved edit would hold the bar in Edit (`setMode` waits for the save).
  ui.diagramStore.set({ path, text: "", loadedText: "" });
  ui.managedDocumentActions.show({
    path,
    document,
    head: revision({ id: document.headRevisionId, documentId: document.id }),
    permissions: PERMISSIONS,
    settled: true,
  });
  // The tab entry is written before the path flips, as the page does.
  ui.updateExternalDocument(path, { title: "Notes", kind });
  // The ready render before the shown-document effect: only the tab entry knows the kind.
  if (externalOnly) ui.managedDocumentActions.clear(path);
  window.location.hash = ui.toHash({ kind: "doc", path });
  ui.modeActions.setMode(mode, { confirmed: true });
  const { compiled } = ui.diagramStore.get();
  ui.diagramStore.set({ compiled: { ...compiled, issues } });
  return renderToStaticMarkup(
    h(
      ui.GateSessionProvider,
      { value: managedSession() },
      h(
        ui.ThemeProvider,
        { themes: ui.appThemes, defaultTheme: ui.LIGHT_THEME, storageKey: "t" },
        h(ui.SidebarProvider, null, h(ui.TopBar)),
      ),
    ),
  );
}

const DIAGRAM_ONLY = [
  'aria-label="Undo"',
  'aria-label="Redo"',
  // DG-141 step 7: a document has its own Export menu (PDF, Markdown (zip)), so the trigger
  // shows on both; document-export-menu.test.mjs checks which entries each one offers.
  "Present",
];

test("the bar of a document in Edit shows its own controls and none of a diagram's", () => {
  const markup = bar("doc", "edit");
  assert.match(markup, /data-slot="managed-document-edit"/);
  for (const marker of DIAGRAM_ONLY)
    assert.ok(
      !markup.includes(marker),
      `${marker} must not show on a document`,
    );
});

test("a document's bar has no diagram control before its shown-document entry exists", () => {
  const markup = bar("doc", "edit", { externalOnly: true });
  assert.match(markup, /data-slot="managed-document-edit"/);
  for (const marker of DIAGRAM_ONLY)
    assert.ok(
      !markup.includes(marker),
      `${marker} must not show on a document`,
    );
});

test("the bar of a document in View shows no diagram control either", () => {
  const markup = bar("doc", "view");
  assert.match(markup, /data-slot="managed-document-edit"/);
  for (const marker of DIAGRAM_ONLY)
    assert.ok(
      !markup.includes(marker),
      `${marker} must not show on a document`,
    );
});

// DG-375 (RS-33 contract 3 §1): "In the Web presentation the document's title is the one h1".
test("the bar's crumb is the page's h1 unless the Web masthead draws the document's title", () => {
  const headings = (markup) => markup.match(/<h1[\s>]/g)?.length ?? 0;
  const plain = bar("doc", "view");
  assert.equal(headings(plain), 1, "the bar names the document as the h1");
  const release = ui.claimPageTitle();
  try {
    const titled = bar("doc", "view");
    assert.equal(headings(titled), 0, "the masthead's title is the one h1");
    assert.match(titled, /data-crumb-name=""/);
    assert.match(titled, /<span aria-current="page">Notes<\/span>/);
  } finally {
    release();
  }
  release();
  assert.equal(headings(bar("doc", "view")), 1, "released, the h1 is back");
});

test("the bar of a diagram, component and catalog entry is unchanged", () => {
  for (const kind of ["diagram", "component", "catalog-entry"]) {
    const markup = bar(kind, "edit");
    assert.match(markup, /data-slot="managed-document-edit"/, kind);
    assert.ok(markup.includes('aria-label="Undo"'), kind);
  }
});

// ── Done carries the problems (owner report 2026-10-18) ───────────────────────────────────

const ISSUE = (severity, line) => ({
  stage: "dialect",
  path: "",
  code: "test",
  message: `A ${severity}`,
  severity,
  range: {
    start: { line, col: 1 },
    end: { line, col: 2 },
    offset: [0, 1],
  },
});

/** The Done button's markup, from its `data-slot` to the end of the button. */
function doneButton(markup) {
  const start = markup.lastIndexOf(
    "<button",
    markup.indexOf('data-slot="managed-document-edit"'),
  );
  return markup.slice(start, markup.indexOf("</button>", start));
}

test("Done is its word alone while the document has no errors or warnings: the key E is named, never a chip (DG-454)", () => {
  for (const issues of [[], [ISSUE("info", 1)]]) {
    const done = doneButton(bar("diagram", "edit", { issues }));
    assert.ok(!done.includes("data-problems"));
    assert.ok(!done.includes("<kbd"));
    assert.ok(!done.includes('data-slot="edit-problems-sign"'));
    assert.match(done, /aria-keyshortcuts="E"/);
    assert.match(done, />Done</);
  }
});

test("Done shows the error sign beside its word while a diagram has errors", () => {
  const done = doneButton(
    bar("diagram", "edit", {
      issues: [ISSUE("warning", 2), ISSUE("error", 4)],
    }),
  );
  assert.match(done, /data-problems="error"/);
  assert.match(done, /data-slot="edit-problems-sign"/);
  assert.ok(!/>E<\/kbd>/.test(done));
  assert.match(done, /aria-label="Done"/);
});

test("Done shows the warning sign while a diagram has only warnings, and nothing in View", () => {
  const issues = [ISSUE("warning", 2)];
  assert.ok(
    !doneButton(bar("diagram", "view", { issues })).includes("data-problems"),
  );
  assert.match(
    doneButton(bar("diagram", "edit", { issues })),
    /data-problems="warning"/,
  );
});

test("Done shows a document's published problems, and only for that document", () => {
  const path = ui.managedPath(uuid(700));
  const withdraw = ui.publishEditProblems({
    path,
    issues: [ISSUE("error", 1)],
    reveal: () => {},
  });
  try {
    assert.match(doneButton(bar("doc", "edit")), /data-problems="error"/);
  } finally {
    withdraw();
  }
  assert.ok(!doneButton(bar("doc", "edit")).includes("data-problems"));
  const other = ui.publishEditProblems({
    path: ui.managedPath(uuid(701)),
    issues: [ISSUE("error", 1)],
    reveal: () => {},
  });
  try {
    assert.ok(!doneButton(bar("doc", "edit")).includes("data-problems"));
  } finally {
    other();
  }
});

// ── The proposal review ────────────────────────────────────────────────────────────────────

const MARKDOWN = "# Runbook\n\nRestart the **gateway** first.\n";

// DG-145: the review draws the proposal's own frozen kind; it never guesses from the compare
// or asks a target document (a proposal into a Public folder has none).
const IMAGE_PROPOSAL = uuid(801);
const IMAGE_OBJECT = uuid(802);
const BASE_PUBLICATION = uuid(803);
const DESCRIPTOR = `asset: sha256:${"c".repeat(64)}\ntitle: Gateway\nalt: The gateway sketch\n`;
const imageObject = (scope) => ({
  id: IMAGE_OBJECT,
  contentType: "image/png",
  byteLength: 68,
  contentHash: `sha256:${"c".repeat(64)}`,
  contentUrl: `/api/v1/${scope}/assets/${IMAGE_OBJECT}/content`,
});
const snapshotOf = (yaml, assets) => ({ root: { yaml }, assets });
function imageReview(proposal = {}, submitted = undefined, base = null) {
  return {
    proposal: reviewProposal({
      id: IMAGE_PROPOSAL,
      kind: "image",
      targetDocumentId: null,
      targetFolderId: uuid(804),
      expectedPublicationId: null,
      ...proposal,
    }),
    submitted:
      submitted ??
      snapshotOf(DESCRIPTOR, [imageObject(`proposals/${IMAGE_PROPOSAL}`)]),
    base,
  };
}
const reviewPicture = (source) =>
  renderToStaticMarkup(
    h(
      ui.ThemeProvider,
      { themes: ui.appThemes, defaultTheme: ui.LIGHT_THEME, storageKey: "t" },
      h(ui.ImageReviewSnapshot, { title: "Gateway", text: DESCRIPTOR, source }),
    ),
  );

test("DG-145: an Image asset proposed into a Public folder is reviewed as its picture and descriptor, never as a diagram", () => {
  const review = imageReview();
  const submitted = ui.reviewSnapshotView(review, "submitted");
  assert.deepEqual(submitted, {
    kind: "image",
    text: DESCRIPTOR,
    picture: {
      kind: "proposal",
      proposalId: IMAGE_PROPOSAL,
      assets: review.submitted.assets,
    },
  });
  assert.deepEqual(ui.reviewSnapshotView(review, "base"), {
    kind: "unpublished",
  });
  // The picture comes from the snapshot the review holds, at the proposal route, at once.
  const markup = reviewPicture(submitted.picture);
  assert.ok(
    markup.includes(
      `src="/api/v1/proposals/${IMAGE_PROPOSAL}/assets/${IMAGE_OBJECT}/content"`,
    ),
  );
  assert.match(markup, /data-slot="image-asset-descriptor"/);
  assert.ok(!markup.includes("Loading the picture"));
  assert.ok(
    !markup.includes("cannot be drawn") && !markup.includes(">Diagram<"),
  );
  // An address of another scope is never followed.
  const foreign = ui.reviewSnapshotView(
    imageReview(
      {},
      snapshotOf(DESCRIPTOR, [imageObject(`publications/${BASE_PUBLICATION}`)]),
    ),
    "submitted",
  );
  const refused = reviewPicture(foreign.picture);
  assert.ok(!refused.includes("<img"));
  assert.match(refused, /This version links no picture/);
});

test("DG-145: a published image's base is the base publication's picture; every other kind takes RevisionBody", () => {
  const base = snapshotOf(DESCRIPTOR, [
    imageObject(`publications/${BASE_PUBLICATION}`),
  ]);
  const review = imageReview(
    {
      targetDocumentId: uuid(805),
      targetFolderId: null,
      expectedPublicationId: BASE_PUBLICATION,
    },
    undefined,
    base,
  );
  const view = ui.reviewSnapshotView(review, "base");
  assert.equal(view.kind, "image");
  assert.deepEqual(view.picture, {
    kind: "publication",
    publicationId: BASE_PUBLICATION,
    assets: base.assets,
  });
  assert.ok(
    reviewPicture(view.picture).includes(
      `src="/api/v1/publications/${BASE_PUBLICATION}/assets/${IMAGE_OBJECT}/content"`,
    ),
  );
  for (const kind of ["diagram", "component", "catalog-entry", "doc"]) {
    const other = imageReview({ kind, targetDocumentId: null }, undefined);
    assert.deepEqual(ui.reviewSnapshotView(other, "submitted"), {
      kind: "revision",
      documentKind: kind,
    });
    const published = { ...review, proposal: { ...review.proposal, kind } };
    assert.deepEqual(ui.reviewSnapshotView(published, "base"), {
      kind: "revision",
      documentKind: kind,
    });
  }
});

function body(kind, yaml) {
  return renderToStaticMarkup(
    h(
      ui.ThemeProvider,
      { themes: ui.appThemes, defaultTheme: ui.LIGHT_THEME, storageKey: "t" },
      h(ui.RevisionBody, {
        title: "Runbook",
        revision: { yaml, diagnostics: [] },
        kind,
      }),
    ),
  );
}

test("a document revision is rendered Markdown with no diagram picture", () => {
  const markup = body("doc", MARKDOWN);
  assert.match(markup, /data-preview="markdown"/);
  assert.match(markup, /data-slot="markdown-preview"/);
  assert.match(markup, /<strong[^>]*>gateway<\/strong>/);
  assert.ok(markup.includes(">Document<") && markup.includes(">Markdown<"));
  assert.ok(!markup.includes(">Diagram<"));
  assert.ok(!markup.includes("This revision cannot be drawn"));
  assert.ok(!markup.includes("react-flow"));
});

test("Markdown never reaches the compiler: text that is not a diagram is not reported as one", () => {
  // The compiler reports this text as not drawable; the document path must not ask it.
  const text = "# Not a diagram: [\n\n- just notes\n";
  assert.ok(!body("doc", text).includes("cannot be drawn"));
  assert.ok(body("diagram", text).includes("This revision cannot be drawn."));
  assert.ok(body(undefined, text).includes("This revision cannot be drawn."));
});

test("a diagram revision keeps its picture and YAML tabs", () => {
  const markup = body("diagram", "diagram: '2'\ntitle: A\n");
  assert.ok(markup.includes(">Diagram<") && markup.includes(">YAML<"));
  assert.ok(!markup.includes('data-preview="markdown"'));
});

test("the review page hands the proposal's kind to both the submitted and the published snapshot", () => {
  const view = readFileSync(`${root}src/managed/reviews-view.tsx`, "utf8");
  assert.equal(view.match(/<RevisionBody[^>]*?kind=\{kind\}/gs)?.length, 2);
  assert.match(view, /const kind = review\.proposal\.kind;/);
  assert.ok(
    !view.includes("getDocument("),
    "the review asks no target document",
  );
  assert.match(view, /submittedView\.kind === "image"/);
  assert.match(view, /baseView\.kind === "image"/);
});

// ── A refused save of a document ───────────────────────────────────────────────────────────

function sourcePane(kind, status, picture = null) {
  const document = documentBody({ id: uuid(710), kind, title: "Notes" });
  const path = ui.managedPath(document.id);
  const head = revision({
    id: document.headRevisionId,
    documentId: document.id,
  });
  ui.managedDocumentActions.show({
    path,
    document,
    head,
    permissions: PERMISSIONS,
    settled: true,
  });
  ui.diagramStore.set({ path, text: "" });
  window.location.hash = ui.toHash({ kind: "doc", path });
  ui.modeActions.setMode("edit", { confirmed: true });
  // Last: changing the text store above would otherwise have made the status `pending`.
  ui.managedEditing().store.set({
    documentId: document.id,
    loaded: { document, etag: '"e"', head },
    savedText: "# Notes\n",
    status,
  });
  return renderToStaticMarkup(
    h(
      ui.ThemeProvider,
      { themes: ui.appThemes, defaultTheme: ui.LIGHT_THEME, storageKey: "t" },
      h(ui.MarkdownDocumentWorkspace, {
        path,
        editable: true,
        diagnostics: [],
        savedText: "# Notes\n",
        picture,
      }),
    ),
  );
}

test("a refused save of a document shows no panel under the source editor: Done's list says it", () => {
  const refused = sourcePane("doc", {
    kind: "invalid",
    message: "front matter",
  });
  assert.ok(!refused.includes('data-slot="managed-invalid-note"'));
  assert.ok(!refused.includes('data-slot="issues-panel"'));
  assert.ok(!refused.includes(">Problems<"));
});

test("the source editor's Tab hint is for screen readers only, not a line under the editor", () => {
  const markup = sourcePane("doc", { kind: "saved" });
  const hint = markup.lastIndexOf("<p", markup.indexOf("switches Tab between"));
  assert.ok(hint >= 0);
  assert.match(
    markup.slice(hint, markup.indexOf(">", hint)),
    /class="sr-only"/,
  );
});

test("DG-145: an Image asset's source pane is the YAML editor with no authoring aids, fields panel or directive inspector", () => {
  assert.deepEqual(ui.sourceEditing(true), {
    language: "yaml",
    extension: "yaml",
    label: "Image description (YAML)",
    aids: false,
  });
  assert.deepEqual(ui.sourceEditing(false), {
    language: "markdown",
    extension: "md",
    label: "Markdown source",
    aids: true,
  });
  // The fields panel (which also holds the directive inspector) is a document's only.
  const FIELDS = "max-h-[40%] shrink-0 overflow-y-auto border-t";
  const doc = sourcePane("doc", { kind: "saved" });
  assert.ok(doc.includes(FIELDS));
  const image = sourcePane(
    "image",
    { kind: "saved" },
    { kind: "revision", documentId: uuid(710), revisionId: uuid(711) },
  );
  assert.match(image, /data-slot="markdown-source"/);
  assert.match(image, /data-slot="image-asset-preview"/);
  assert.ok(!image.includes(FIELDS));
});

test("DG-327: a new theme's draft offers one Suggest changes…, into Themes, and never in place", () => {
  const entries = (document, inPersonal = true) =>
    ui
      .managedFileMenuEntries(
        {
          document: { publicationId: null, ...document },
          head: revision({
            yaml: "theme: acme\nversion: 1.0.0\nextends: base\nlabel: Acme\n",
          }),
          permissions: { ...PERMISSIONS, submit: true, publish: true },
          settled: true,
        },
        true,
        false,
        null,
        { inPersonal, suggest: false },
      )
      .filter((entry) => entry.id === "submit" || entry.id === "publish")
      .map((entry) => [entry.id, entry.label]);
  assert.deepEqual(entries({ kind: "theme", lineage: null }), [
    ["submit", "Suggest changes…"],
  ]);
  // A draft of a published theme (a copy) proposes to its source, as before.
  const lineage = {
    sourceDocumentId: "a",
    sourcePublicationId: "b",
    sourceRevisionId: "c",
  };
  assert.deepEqual(
    entries({ kind: "theme", lineage }).map(([id]) => id),
    ["submit", "publish"],
  );
  // DG-548: a new story design and a new document design go to Design the same way; a new theme
  // package is submitted from its own page.
  for (const kind of ["story-template", "document-design"])
    assert.deepEqual(
      entries({ kind, lineage: null }),
      [["submit", "Suggest changes…"]],
      kind,
    );
  assert.deepEqual(entries({ kind: "design-package", lineage: null }), []);
  // Another kind in Personal keeps Suggest changes and Publish to Public.
  assert.deepEqual(
    entries({ kind: "diagram", lineage: null }).map(([id]) => id),
    ["submit", "publish"],
  );
});

test("DG-327, DG-548: a new design's draft says Draft, and which Design section it is not in yet", () => {
  // Only an unlinked design in Personal that was not published yet is a new design's draft.
  for (const kind of [
    "theme",
    "story-template",
    "document-design",
    "design-package",
  ]) {
    assert.equal(ui.isNewDesignDraft({ kind, lineage: null }, true), true);
    assert.equal(ui.isNewDesignDraft({ kind }, true), true);
    assert.equal(ui.isNewDesignDraft({ kind, lineage: null }, false), false);
    assert.equal(
      ui.isNewDesignDraft({ kind, lineage: null, publishedAs: "a" }, true),
      false,
    );
    assert.equal(
      ui.isNewDesignDraft(
        {
          kind,
          lineage: {
            sourceDocumentId: "a",
            sourcePublicationId: "b",
            sourceRevisionId: "c",
          },
        },
        true,
      ),
      false,
    );
  }
  assert.equal(
    ui.isNewDesignDraft({ kind: "diagram", lineage: null }, true),
    false,
  );
  for (const [kind, section] of [
    ["theme", "Themes"],
    ["story-template", "Story designs"],
    ["document-design", "Document designs"],
    ["design-package", "Themes"],
  ]) {
    const badge = renderToStaticMarkup(h(ui.NewDesignDraftBadge, { kind }));
    assert.match(badge, /data-slot="new-design-draft-badge"/);
    const hint = `Not in Design › ${section} until a design owner approves it.`;
    assert.ok(badge.includes(`title="${hint}"`), badge);
    // The words: "Draft" in sight, the reason for a screen reader; never "private".
    assert.ok(badge.includes(`>Draft<span class="sr-only">: ${hint}`), badge);
    assert.doesNotMatch(badge, /private/i);
  }
});
