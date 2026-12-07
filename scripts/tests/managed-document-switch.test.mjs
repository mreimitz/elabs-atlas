/**
 * DG-136 step 6c: one managed editing session that moves between a Markdown document and a
 * diagram (either order), a save that answers after such a move, the unload guard and the
 * diagram store's placeholder for a document, the editor's text round trip, and the wording of
 * the pages. Driven through the real managed client over a scripted fetch; no browser.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import {
  CSRF,
  documentBody,
  respond,
  revision,
} from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { createManagedClient } = await load("src/managed/client.ts");
const { createManagedEditing, managedPath } = await load(
  "src/managed/editing/managed-editing.ts",
);
const { editorText, storedText, sourceProps } = await load(
  "src/managed/markdown-document-workspace.tsx",
);
const { statusWords, SAVE_LABELS, DOCUMENT_SAVE_LABELS } = await load(
  "src/managed/editing/save-status.tsx",
);
const { documentLabels, DOCUMENT_LABELS, MARKDOWN_DOCUMENT_LABELS } =
  await load("src/managed/document-labels.ts");

// The stores read the location and storage when they load.
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
};
globalThis.window = {
  location: { hash: "#home", pathname: "/", search: "" },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }),
  localStorage: globalThis.localStorage,
};

const entry = await load(
  "scripts/tests/helpers/managed-document-page-entry.ts",
);
const DELAY = 800;
const LEGACY = `diagram: "2"
title: Flow
direction: LR
zones:
  - id: outer
    title: Outer
    owner: customer
    direction: TB # keep this comment
    children:
      - { id: a, title: A }
      - { id: b, title: B }
flows:
  - a -> b
`;
const CONVERTED = LEGACY.replace("direction: TB #", "flow: across #");
const DIAGRAM_YAML = CONVERTED.replace("title: Flow", "title: Start");
const MARKDOWN = "﻿# Runbook  \r\n\r\n- step one   \r\n";
const EDITED = `${MARKDOWN}- two\r\n`;

function fakeText() {
  let state = { text: "", path: null };
  const listeners = new Set();
  const log = [];
  const emit = () => listeners.forEach((listener) => listener());
  return {
    log,
    get: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    load(text, path) {
      state = { text, path };
      log.push(["load", path]);
      emit();
    },
    markPersisted(text) {
      log.push(["persisted", text]);
    },
    replace(text) {
      state = { ...state, text };
      log.push(["replace", text]);
      emit();
    },
    rewrite(text) {
      state = { ...state, text };
      log.push(["replace", text]);
      emit();
    },
    flush: () => true,
    type(text) {
      state = { ...state, text };
      emit();
    },
  };
}

function manualTimers() {
  const pending = new Map();
  let next = 0;
  return {
    set(callback) {
      pending.set(++next, callback);
      return next;
    },
    clear: (handle) => pending.delete(handle),
    count: () => pending.size,
    fire() {
      const due = [...pending.values()];
      pending.clear();
      for (const callback of due) callback();
    },
  };
}

/** A server holding `specs` ([{ kind, yaml }]); a save waits on `gate(documentId)` if set. */
function world(specs) {
  const docs = specs.map(({ kind, yaml }) => {
    const head = revision({ yaml });
    const document = documentBody({ kind, headRevisionId: head.id });
    head.documentId = document.id;
    return { document, head, etag: `"etag-${document.id}"` };
  });
  const saves = [];
  const gates = new Map();
  const fetcher = async (input, init = {}) => {
    const method = init.method ?? "GET";
    const url = String(input);
    if (method === "GET" && url === "/api/auth/csrf")
      return respond(200, { token: CSRF });
    const match = /^\/api\/v1\/documents\/([^/]+)\/revisions$/.exec(url);
    const doc = docs.find((d) => d.document.id === match?.[1]);
    if (method === "POST" && doc) {
      const body = JSON.parse(init.body);
      saves.push({ documentId: doc.document.id, body });
      await gates.get(doc.document.id);
      const saved = revision({
        documentId: doc.document.id,
        parentRevisionId: doc.head.id,
        yaml: body.yaml,
        schemaVersion: body.schemaVersion,
      });
      doc.head = saved;
      doc.etag = `"etag-${saves.length}"`;
      return respond(201, saved, { ETag: doc.etag });
    }
    throw new Error(`unexpected request ${method} ${url}`);
  };
  const text = fakeText();
  const markdown = fakeText();
  const timers = manualTimers();
  const editing = createManagedEditing({
    client: () => createManagedClient(fetcher),
    text,
    markdown,
    delayMs: DELAY,
    timers,
    addedPins: async () => [],
  });
  const open = (index) => {
    const { document, etag, head } = docs[index];
    editing.open({ document, etag, head });
    return document;
  };
  return { editing, text, markdown, timers, saves, gates, docs, open };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
async function drain(editing) {
  for (let i = 0; i < 10; i++) await settle();
  await editing.saveNow().catch(() => {});
}

/** Edit what `editing` holds, then let the autosave run. */
async function typeAndSave(w, store, value) {
  store.type(value);
  assert.equal(w.editing.store.get().status.kind, "pending");
  w.timers.fire();
  await drain(w.editing);
  assert.equal(w.editing.store.get().status.kind, "saved");
}

/** The text without the heading ids a save added (DG-137). */
const withoutIds = (text) => text.replace(/ \{#s-[a-z0-9]+\}/g, "");

for (const order of [
  ["doc", "diagram", "doc"],
  ["diagram", "doc", "diagram"],
]) {
  test(`one session moves ${order.join(" -> ")} and every save uses the held kind's rules`, async () => {
    const yamlOf = { doc: MARKDOWN, diagram: DIAGRAM_YAML };
    const w = world(order.map((kind) => ({ kind, yaml: yamlOf[kind] })));
    const storeOf = (kind) => (kind === "doc" ? w.markdown : w.text);
    const idle = (kind) => (kind === "doc" ? w.text : w.markdown);
    for (const [index, kind] of order.entries()) {
      const document = w.open(index);
      assert.equal(w.editing.heldText(), storeOf(kind), `${index}: held`);
      assert.deepEqual(
        storeOf(kind).get().path,
        managedPath(document.id),
        `${index}: loaded into its own store`,
      );
      assert.equal(w.editing.dirty(), false);
      // The other store is not this document's: typing there changes nothing.
      const before = w.saves.length;
      idle(kind).type("not this document's text");
      assert.equal(w.editing.store.get().status.kind, "saved", "gated");
      assert.equal(
        w.timers.count(),
        0,
        "no autosave scheduled by the idle store",
      );
      assert.equal(w.editing.dirty(), false);
      assert.equal(w.saves.length, before);
      // Typing in the held store saves with that kind's rules.
      if (kind === "doc") await typeAndSave(w, w.markdown, EDITED);
      else await typeAndSave(w, w.text, LEGACY);
      const { body, documentId } = w.saves.at(-1);
      assert.equal(documentId, document.id);
      assert.equal(
        kind === "doc" ? withoutIds(body.yaml) : body.yaml,
        kind === "doc" ? EDITED : CONVERTED,
        "Markdown as typed apart from heading ids, a diagram converted",
      );
      assert.equal(body.schemaVersion, kind === "doc" ? "1" : "2");
    }
    assert.equal(w.saves.length, order.length);
  });
}

test("a save that answers after the session moved to another kind changes nothing there", async () => {
  const w = world([
    { kind: "doc", yaml: MARKDOWN },
    { kind: "diagram", yaml: DIAGRAM_YAML },
  ]);
  let release;
  const document = w.open(0);
  w.gates.set(
    document.id,
    new Promise((resolve) => {
      release = resolve;
    }),
  );
  w.markdown.type(EDITED);
  w.timers.fire();
  await settle();
  assert.equal(w.editing.store.get().status.kind, "saving");
  // Move to a diagram while the document's save is in flight.
  const diagram = w.open(1);
  w.text.log.length = 0;
  w.markdown.log.length = 0;
  release();
  await drain(w.editing);
  const state = w.editing.store.get();
  assert.equal(state.documentId, diagram.id);
  assert.equal(state.savedText, DIAGRAM_YAML);
  assert.deepEqual(state.status, { kind: "saved" });
  assert.equal(w.editing.heldText(), w.text);
  assert.deepEqual(
    w.text.log,
    [],
    "the diagram text is not marked or replaced",
  );
  assert.deepEqual(w.markdown.log, []);
  assert.equal(w.timers.count(), 0);
  // The new document still saves its own edits.
  await typeAndSave(w, w.text, LEGACY);
  assert.equal(w.saves.at(-1).documentId, diagram.id);
  assert.equal(w.saves.at(-1).body.yaml, CONVERTED);
});

test("the session reads the Markdown store only for the diagram store's own path", () => {
  const { markdownBinding, markdownTextActions, diagramActions } = entry;
  const path = managedPath("00000000-0000-4000-8000-0000000000e1");
  markdownTextActions.load(MARKDOWN, path);
  assert.deepEqual(markdownBinding.get(), { text: MARKDOWN, path });
  // Another page replaces the diagram store's document: the session no longer holds it.
  diagramActions.load(DIAGRAM_YAML, "examples/other.yaml");
  assert.deepEqual(markdownBinding.get(), { text: MARKDOWN, path: null });
  // Showing the document again claims the path again.
  markdownTextActions.show(MARKDOWN, path);
  assert.deepEqual(markdownBinding.get(), { text: MARKDOWN, path });
  // A document that was never loaded has no path.
  const other = managedPath("00000000-0000-4000-8000-0000000000e2");
  diagramActions.load("", other);
  assert.equal(markdownBinding.get().path, null);
});

test("closing the tab with unsaved document edits asks, like a diagram; a saved one does not", async () => {
  const { managedEditsUnsaved, mirrorIntoShell, externalDocumentStore } = entry;
  externalDocumentStore.set({ documents: {} });
  const w = world([
    { kind: "doc", yaml: MARKDOWN },
    { kind: "diagram", yaml: DIAGRAM_YAML },
  ]);
  mirrorIntoShell(w.editing);
  // What the guard asked before: only a failed save counted.
  const failedOnly = () =>
    Object.values(externalDocumentStore.get().documents).some((d) => d.failed);
  w.open(0);
  assert.equal(managedEditsUnsaved(), false, "an opened document is saved");
  w.markdown.type(EDITED);
  assert.equal(w.editing.store.get().status.kind, "pending");
  assert.equal(managedEditsUnsaved(), true, "inside the autosave delay");
  assert.equal(failedOnly(), false, "the old guard stayed silent here");
  let release;
  w.gates.set(
    w.docs[0].document.id,
    new Promise((resolve) => {
      release = resolve;
    }),
  );
  w.timers.fire();
  await settle();
  assert.equal(w.editing.store.get().status.kind, "saving");
  assert.equal(managedEditsUnsaved(), true, "while the save is in flight");
  release();
  await drain(w.editing);
  assert.equal(managedEditsUnsaved(), false, "saved: no prompt");
  // A diagram prompts the same way.
  w.open(1);
  w.text.type(LEGACY);
  assert.equal(managedEditsUnsaved(), true);
  w.timers.fire();
  await drain(w.editing);
  assert.equal(managedEditsUnsaved(), false);
  // The unload guard in main.tsx must ask it.
  const main = readFileSync(`${root}/src/main.tsx`, "utf8");
  assert.match(main, /managedEditsUnsaved\(\)/);
});

test("a document's placeholder in the diagram store never shows diagram problems", () => {
  const { markdownTextActions, diagramActions, diagramStore } = entry;
  const path = managedPath("00000000-0000-4000-8000-0000000000e3");
  markdownTextActions.show(MARKDOWN, path);
  assert.deepEqual(diagramStore.get().compiled.issues, []);
  // A catalog load or poll recompiles the shown text: the issues must not come back.
  diagramActions.recompile();
  assert.equal(diagramStore.get().path, path);
  assert.equal(diagramStore.get().text, "");
  assert.deepEqual(diagramStore.get().compiled.issues, []);
  assert.deepEqual(diagramStore.get().drawn.issues, []);
  diagramActions.recompile();
  assert.deepEqual(diagramStore.get().compiled.issues, []);
  // Showing the same document again does not reload it and stays clean.
  markdownTextActions.show(MARKDOWN, path);
  assert.deepEqual(diagramStore.get().compiled.issues, []);
  // A real diagram keeps its problems; a document after it is clean again.
  diagramActions.load("diagram: [unclosed\n", "examples/broken.yaml");
  assert.ok(diagramStore.get().compiled.issues.length > 0);
  markdownTextActions.show(MARKDOWN, path);
  diagramActions.recompile();
  assert.deepEqual(diagramStore.get().compiled.issues, []);
});

test("Monaco's view of a document: opening never differs from what is stored", () => {
  // The editor drops a leading BOM and gives every line the model's one ending.
  assert.equal(editorText("﻿a\r\nb\r\n"), "a\r\nb\r\n");
  assert.equal(editorText("a\r\nb\nc\n"), "a\nb\nc\n", "mostly LF: LF");
  assert.equal(editorText("a\r\nb\r\nc\n"), "a\r\nb\r\nc\r\n", "mostly CRLF");
  assert.equal(editorText("a\rb\n"), "a\nb\n");
  assert.equal(editorText("no breaks"), "no breaks");
  for (const stored of [MARKDOWN, "a\r\nb\nc\n", "﻿a\nb\r\nc\r\n", "", "﻿"]) {
    // What the editor reports on open (its own view) leaves the stored text alone.
    assert.equal(
      storedText(editorText(stored), stored),
      stored,
      JSON.stringify(stored),
    );
  }
  // Typing keeps the BOM and saves the typed text.
  assert.equal(
    storedText("# Runbook  \r\nmore\r\n", MARKDOWN),
    "﻿# Runbook  \r\nmore\r\n",
  );
  assert.equal(storedText("typed\n", "plain\r\n"), "typed\n");
});

test("labels name the kind: documents say document, diagrams keep their wording", () => {
  const conflict = { kind: "conflict", theirs: {} };
  assert.equal(
    statusWords(conflict),
    "Not saved. Someone else saved this diagram while you were editing.",
  );
  assert.equal(
    statusWords(conflict, true),
    "Not saved. Someone else saved this document while you were editing.",
  );
  assert.equal(statusWords({ kind: "saved" }, true), SAVE_LABELS.saved);
  assert.equal(DOCUMENT_SAVE_LABELS.conflictTitle.includes("document"), true);
  // Pinned diagram wording.
  assert.equal(documentLabels("diagram"), DOCUMENT_LABELS);
  assert.equal(documentLabels("component"), DOCUMENT_LABELS);
  assert.equal(DOCUMENT_LABELS.loading, "Opening the diagram…");
  assert.equal(DOCUMENT_LABELS.failed, "This diagram could not be opened");
  // A document names itself, in every state of the page.
  // DG-534: a whiteboard's page never calls it a diagram.
  for (const text of Object.values(documentLabels("whiteboard")))
    assert.doesNotMatch(
      typeof text === "function" ? text("Not saved.") : text,
      /diagram/i,
    );
  assert.match(documentLabels("whiteboard").loading, /whiteboard/);
  const doc = documentLabels("doc");
  assert.equal(doc, MARKDOWN_DOCUMENT_LABELS);
  assert.equal(doc.loading, "Opening the document…");
  assert.equal(doc.failed, "This document could not be opened");
  for (const text of [
    doc.loading,
    doc.failed,
    doc.blockedDetail("x"),
    doc.conflict,
    doc.leaveDescription,
  ])
    assert.doesNotMatch(text, /diagram/i);
  // Before the kind is known the page keeps the wording it had before kinds existed.
  for (const unknown of [null, undefined]) {
    assert.equal(documentLabels(unknown), DOCUMENT_LABELS);
  }
  assert.equal(documentLabels("catalog-entry").failed, DOCUMENT_LABELS.failed);
  assert.equal(
    DOCUMENT_LABELS.blockedDetail("x"),
    "x Go back to keep working on them, or discard them and open this diagram.",
  );
  // The page resolves the kind from its own document, else from the library listing, and
  // words a held document's status by the held document's kind.
  const view = readFileSync(`${root}/src/managed/document-view.tsx`, "utf8");
  assert.match(view, /documentLabels\(document\?\.kind \?\? listedKind\)/);
  assert.match(view, /statusWords\(state\.unsaved\.status, heldMarkdown\)/);
});

test("the source editor is given Monaco's own view and echoes are not edits", () => {
  const stored = "\uFEFF# T  \r\na\r\n";
  let set = null;
  const props = sourceProps(
    stored,
    () => stored,
    (text) => {
      set = text;
    },
    () => undefined,
  );
  assert.equal(props.value, "# T  \r\na\r\n", "no BOM");
  props.onChange(props.value);
  assert.equal(set, stored, "the echo stores the bytes already stored");
  props.onChange("# T  \r\nab\r\n");
  assert.equal(set, "\uFEFF# T  \r\nab\r\n", "typing keeps the BOM");
  const source = readFileSync(
    `${root}/src/managed/markdown-document-workspace.tsx`,
    "utf8",
  );
  assert.match(source, /\{\.\.\.sourceProps\(/, "the pane uses the binding");
  assert.doesNotMatch(source, /value=\{text\}/);
});

test("a server-replaced text shown in the model's older line ending is not an edit", () => {
  // The model was created LF; the newer head is CRLF. Monaco shows it converted to LF.
  const head = "\uFEFF# T\r\na\r\nb\r\n";
  const shown = "# T\na\nb\n";
  assert.equal(storedText(shown, head, "\n"), head);
  assert.equal(
    storedText(shown, head),
    `\uFEFF${shown}`,
    "without the model's ending: an edit",
  );
  const reported = [];
  sourceProps(
    head,
    () => head,
    (t) => reported.push(t),
    () => "\n",
  ).onChange(shown);
  assert.deepEqual(reported, [head]);
  // Typing in that model still stores what was typed.
  assert.equal(storedText("# T\nax\nb\n", head, "\n"), "\uFEFF# T\nax\nb\n");
});

test("editorText agrees with Monaco's own text buffer", async () => {
  const dir = "node_modules/.pnpm";
  const { readdirSync } = await import("node:fs");
  const name = readdirSync(`${root}/${dir}`).find((n) =>
    n.startsWith("monaco-editor@"),
  );
  const { PieceTreeTextBufferBuilder } = await import(
    `${root}/${dir}/${name}/node_modules/monaco-editor/esm/vs/editor/common/model/pieceTreeTextBuffer/pieceTreeTextBufferBuilder.js`
  );
  for (const sample of [
    "\uFEFFa\r\nb\r\n",
    "a\r\nb\nc\n",
    "a\r\nb\r\nc\n",
    "\uFEFFa\nb\r\nc\r\n",
    "a\rb\n",
    "a\rb\rc\n",
    "no breaks",
    "\r\n",
    "",
    MARKDOWN,
  ]) {
    const builder = new PieceTreeTextBufferBuilder();
    builder.acceptChunk(sample);
    const { textBuffer } = builder.finish(true).create(1);
    const monaco = textBuffer.getLinesContent().join(textBuffer.getEOL());
    // Monaco's model value for a text without any line break takes the default ending only
    // when it has one; no break means no ending to compare.
    assert.equal(editorText(sample), monaco, JSON.stringify(sample));
  }
});
