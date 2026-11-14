/**
 * DG-149 (owner decision 2026-10-15, as DG-137 for the text editors): on the hosted canvas, one
 * undo takes back the person's change together with the story step ids a save added; after an
 * undo or redo, a save sends the ids without writing them into the canvas's undo history, so
 * the redo stays and nothing is marked unsaved. Drives the browser's one editing session
 * (`use-managed-editing.ts`, bound to the real diagram store and the DG-16 text history) through
 * the real managed client over a scripted fetch. No network, no server, no DOM.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  CSRF,
  documentBody,
  errorBody,
  respond,
  revision,
} from "./helpers/managed-ui-fixtures.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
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
globalThis.Element = class Element {};
// The history reaches the toast library, which adds its stylesheet when it loads.
const head = { appendChild() {}, insertBefore() {}, firstChild: null };
globalThis.document = {
  head,
  hidden: false,
  getElementsByTagName: () => [head],
  createElement: () => ({ appendChild() {}, setAttribute() {} }),
  createTextNode: () => ({}),
  addEventListener() {},
  removeEventListener() {},
  querySelector: () => null,
  getElementById: () => null,
};
globalThis.fetch = async () => new Response(null, { status: 404 });
const server = await ssrTestServer(root);
after(() => server.close());
const ui = await server.ssrLoadModule(
  "/scripts/tests/helpers/canvas-undo-save-ids-entry.ts",
);

// A head written without step ids (an older save or an import): the next save adds them.
const YAML = `diagram: "1"
title: Payments
nodes:
  - id: api
    type: service
story:
  steps:
    - title: First
      targets: [api]
    - title: Second
      targets: [api]
`;
const stepIds = (text) =>
  [...text.matchAll(/^ {6}id: (st-[a-z0-9]+)$/gm)].map((m) => m[1]);

function scriptedServer(initial) {
  const head = revision({ yaml: initial });
  const document = documentBody({
    kind: "diagram",
    visibility: "private",
    headRevisionId: head.id,
  });
  head.documentId = document.id;
  const server = { document, head, etag: '"doc-1"' };
  const saves = [];
  const fetcher = async (input, init = {}) => {
    const method = init.method ?? "GET";
    const url = String(input);
    if (url === "/api/auth/csrf") return respond(200, { token: CSRF });
    if (
      method === "POST" &&
      url === `/api/v1/documents/${document.id}/revisions`
    ) {
      const body = JSON.parse(init.body);
      saves.push(body);
      const saved = revision({
        documentId: document.id,
        parentRevisionId: server.head.id,
        yaml: body.yaml,
      });
      server.head = saved;
      server.document = { ...server.document, headRevisionId: saved.id };
      server.etag = `"doc-${saves.length + 1}"`;
      return respond(201, saved, { ETag: server.etag });
    }
    if (method === "GET") return respond(404, errorBody("not-found"));
    throw new Error(`unexpected request ${method} ${url}`);
  };
  return { server, saves, client: ui.createManagedClient(fetcher) };
}

ui.provideCurrentMode(() => "edit");
ui.installHistory();

/** A canvas change (an inspector field, a drag): one edit of the store's text. */
const canvasEdit = (edit) => {
  assert.equal(
    ui.historyActions.transaction(() => ui.editActions.applyEdit(edit)),
    true,
  );
};
const shown = () => ui.diagramStore.get().text;

test("one canvas undo takes back a change and its save-time ids; the save after it writes nothing back", async () => {
  const scripted = scriptedServer(YAML);
  ui.configureManaged({ client: scripted.client });
  const editing = ui.managedEditing();
  editing.open({
    document: scripted.server.document,
    etag: scripted.server.etag,
    head: scripted.server.head,
  });
  assert.equal(shown(), YAML);
  assert.equal(
    ui.diagramStore.get().path,
    ui.managedPath(scripted.server.document.id),
  );

  // The person's change on the canvas; its save adds the step ids and the canvas shows them.
  const CHANGED = YAML.replace("title: Payments", "title: Checkout");
  canvasEdit((text) => text.replace("title: Payments", "title: Checkout"));
  await editing.saveNow();
  assert.equal(scripted.saves.length, 1);
  const ids = stepIds(scripted.saves[0].yaml);
  assert.equal(ids.length, 2, "the save gave both steps an id");
  assert.equal(shown(), scripted.saves[0].yaml, "the canvas shows the ids");
  assert.deepEqual(
    ui.historyCounts(),
    { undo: 1, redo: 0 },
    "the ids joined the change's step: one step to undo",
  );
  assert.equal(editing.dirty(), false);

  // One undo restores the earlier text: no ids, the change gone.
  assert.equal(ui.historyActions.undo(), true);
  assert.equal(shown(), YAML, "one undo restores the earlier text");
  await editing.saveNow();
  assert.equal(scripted.saves.length, 2);
  assert.deepEqual(
    stepIds(scripted.saves[1].yaml),
    ids,
    "the save after the undo sends the same ids",
  );
  assert.equal(
    shown(),
    YAML,
    "the canvas keeps the undone text: no new ids written into it",
  );
  assert.deepEqual(
    ui.historyCounts(),
    { undo: 0, redo: 1 },
    "the save after the undo is no step, and the redo stays",
  );
  assert.equal(editing.dirty(), false, "no unsaved mark");
  assert.equal(editing.store.get().status.kind, "saved");
  await editing.saveNow();
  assert.equal(scripted.saves.length, 2, "nothing more to send");

  // Redo brings the change and its ids back; the text already holds them.
  assert.equal(ui.historyActions.redo(), true);
  assert.equal(shown(), scripted.saves[0].yaml);
  await editing.saveNow();
  assert.equal(scripted.saves.length, 3);
  assert.equal(scripted.saves[2].yaml, scripted.saves[0].yaml);
  assert.deepEqual(ui.historyCounts(), { undo: 1, redo: 0 });
  assert.equal(editing.dirty(), false);

  // The person's next own change writes its save's text into the canvas again, as one step.
  assert.equal(ui.historyActions.undo(), true);
  await editing.saveNow();
  assert.equal(shown(), YAML);
  canvasEdit((text) => text.replace("type: service", "type: database"));
  await editing.saveNow();
  const last = scripted.saves.at(-1).yaml;
  assert.deepEqual(stepIds(last), ids, "the head's ids stay with their steps");
  assert.equal(shown(), last, "the forward change's save is written back");
  assert.deepEqual(ui.historyCounts(), { undo: 1, redo: 0 });
  assert.equal(ui.historyActions.undo(), true);
  assert.equal(
    shown(),
    YAML,
    "one undo again takes back the change and its ids",
  );
  assert.notEqual(shown(), CHANGED);
  editing.dispose?.();
});
