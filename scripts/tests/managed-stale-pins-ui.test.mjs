/**
 * DG-469: stale embed pins in the browser. The document page publishes the stale pins of the
 * revision it shows; the document bar shows the notice and Update pins only for a person who may
 * edit and only while one is stale; Update pins saves the head's own text unchanged under the
 * editor's ETag and head; a proposal's review lists the pins older than their head; the client
 * parses the new optional `stalePins` of the references answer and of a review exactly.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import {
  documentBody,
  revision,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";
import { review } from "./helpers/managed-ui-collab-fixtures.mjs";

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
const SHIM = "/@stale-pins-react-shim";
const plugins = [
  {
    name: "stale-pins-react-shim",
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
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
      plugins,
    })
  ).module;

// Tests of modules that existed before DG-469 (the client's parsers, the review view) load
// without the new stale-pins module, so a tree without the change runs and fails them; the
// tests of the new module load it, with the bar and its stores in one module graph, lazily.
const { embeds, guards, reviews } = await load(
  "scripts/tests/helpers/stale-pins-existing-entry.ts",
);
let withStaleModule;
const withStale = async () =>
  (withStaleModule ??= await load("scripts/tests/helpers/stale-pins-entry.ts"));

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
const TARGET = uuid();
const pin = (overrides = {}) => ({
  reference: `ws/${TARGET}`,
  documentId: TARGET,
  kind: "diagram",
  pinned: {
    revisionId: uuid(),
    publicationId: null,
    createdAt: "2026-11-22T08:15:00.000Z",
  },
  head: {
    status: "draft",
    revisionId: uuid(),
    publicationId: null,
    createdAt: "2026-11-29T10:45:00.000Z",
  },
  ...overrides,
});

test("the notice says how many embeds changed, in the owner's words", async () => {
  const { stale } = await withStale();
  assert.equal(
    stale.STALE_PINS_LABELS.notice(1),
    "1 embed changed since this revision pinned it",
  );
  assert.equal(
    stale.STALE_PINS_LABELS.notice(3),
    "3 embeds changed since this revision pinned them",
  );
  assert.equal(stale.STALE_PINS_LABELS.action, "Update pins");
});

test("the stale pins belong to the revision the page published them for", async () => {
  const { stale } = await withStale();
  const documentId = uuid();
  const head = uuid();
  const pins = [pin()];
  stale.stalePinsActions.show(documentId, head, pins);
  const state = stale.stalePinsStore.get();
  assert.deepEqual(stale.stalePinsOf(state, documentId, head), pins);
  assert.deepEqual(stale.stalePinsOf(state, documentId, uuid()), []);
  assert.deepEqual(stale.stalePinsOf(state, uuid(), head), []);
  // Another revision's page leaving forgets nothing of this one.
  stale.stalePinsActions.clear(documentId, uuid());
  assert.deepEqual(
    stale.stalePinsOf(stale.stalePinsStore.get(), documentId, head),
    pins,
  );
  stale.stalePinsActions.clear(documentId, head);
  assert.deepEqual(
    stale.stalePinsOf(stale.stalePinsStore.get(), documentId, head),
    [],
  );
  // An answer without the list (a reader) shows none.
  stale.stalePinsActions.show(documentId, head, undefined);
  assert.deepEqual(
    stale.stalePinsOf(stale.stalePinsStore.get(), documentId, head),
    [],
  );
});

function badges(
  { stale, chrome, store },
  { edit = true, pins = [pin()] } = {},
) {
  const document = documentBody({ kind: "doc", title: "Notes" });
  const head = revision({
    id: document.headRevisionId,
    documentId: document.id,
  });
  const path = `managed/${document.id}`;
  store.managedDocumentActions.show({
    path,
    document,
    head,
    permissions: { ...PERMISSIONS, edit },
    settled: true,
  });
  stale.stalePinsActions.show(document.id, head.id, pins);
  return renderToStaticMarkup(h(chrome.ManagedDocumentBadges, { path }));
}

test("the document bar shows the notice and Update pins once, only to an editor and only while a pin is stale", async () => {
  const modules = await withStale();
  const shown = badges(modules);
  assert.equal(shown.match(/data-slot="stale-pins"/g)?.length, 1);
  assert.match(shown, /1 embed changed since this revision pinned it/);
  assert.equal(shown.match(/data-slot="update-pins"/g)?.length, 1);
  assert.match(shown, />Update pins</);
  const two = badges(modules, { pins: [pin(), pin({ documentId: uuid() })] });
  assert.match(two, /2 embeds changed since this revision pinned them/);
  for (const html of [
    badges(modules, { edit: false }),
    badges(modules, { pins: [] }),
  ]) {
    assert.doesNotMatch(html, /stale-pins|update-pins|Update pins/);
  }
});

function fakes({ held = true, unsaved = false, saveError, base } = {}) {
  const document = documentBody({ kind: "doc" });
  const head = revision({
    id: document.headRevisionId,
    documentId: document.id,
    yaml: "# Notes {#s-a}\n\n::diagram{ref=ws/x}\n",
  });
  const calls = { saves: [], opened: [], reads: [], bases: [] };
  const editingState = {
    documentId: held ? document.id : uuid(),
    loaded: held ? { document, etag: '"held"', head } : null,
  };
  const editing = {
    settle: async () => unsaved,
    store: { get: () => editingState },
    open: (loaded) => calls.opened.push(loaded),
    reviewBase: (shown) => {
      calls.bases.push(shown);
      return base;
    },
  };
  const saved = revision({ documentId: document.id, yaml: head.yaml });
  const client = {
    getDocument: async (id) => {
      calls.reads.push(["document", id]);
      return { value: document, etag: '"server"' };
    },
    getRevision: async (id, revisionId) => {
      calls.reads.push(["revision", id, revisionId]);
      return head;
    },
    saveRevision: async (id, input, etag) => {
      calls.saves.push({ id, input, etag });
      if (saveError) throw saveError;
      return { value: saved, etag: '"next"' };
    },
  };
  return {
    document,
    head,
    saved,
    calls,
    deps: { client: () => client, editing: () => editing },
  };
}

test("Update pins saves the head's own text unchanged under the editor's ETag and head", async () => {
  const { stale } = await withStale();
  const { document, head, saved, calls, deps } = fakes();
  await stale.updatePins(document, deps);
  assert.deepEqual(calls.saves, [
    {
      id: document.id,
      input: {
        expectedRevisionId: head.id,
        yaml: head.yaml,
        schemaVersion: "1",
        summary: "Update pins",
      },
      etag: '"held"',
    },
  ]);
  assert.deepEqual(calls.reads, []);
  // The editor shows the new head (so the page reads its references, now without stale pins).
  assert.equal(calls.opened.length, 1);
  assert.equal(calls.opened[0].head, saved);
  assert.equal(calls.opened[0].document.headRevisionId, saved.id);
  assert.equal(calls.opened[0].etag, '"next"');
});

test("Update pins sends the editor's review base, so a published document's new revision can be proposed", async () => {
  const { stale } = await withStale();
  const publication = uuid();
  const published = fakes({ base: publication });
  await stale.updatePins(published.document, published.deps);
  // Asked about the document the save is of, the editor's own `reviewBase`.
  assert.deepEqual(published.calls.bases, [published.document]);
  assert.equal(
    published.calls.saves[0].input.reviewBasePublicationId,
    publication,
  );
  // Never published: the base is null, sent as such.
  const unpublished = fakes({ base: null });
  await stale.updatePins(unpublished.document, unpublished.deps);
  assert.equal(unpublished.calls.saves[0].input.reviewBasePublicationId, null);
  // A private draft or a copy keeps its parent's base: no field.
  const kept = fakes({ base: undefined });
  await stale.updatePins(kept.document, kept.deps);
  assert.equal(
    Object.hasOwn(kept.calls.saves[0].input, "reviewBasePublicationId"),
    false,
  );
});

test("Update pins reads the server's head when the editor holds another document", async () => {
  const { stale } = await withStale();
  const { document, head, calls, deps } = fakes({ held: false });
  await stale.updatePins(document, deps);
  assert.deepEqual(calls.reads, [
    ["document", document.id],
    ["revision", document.id, document.headRevisionId],
  ]);
  assert.equal(calls.saves[0].etag, '"server"');
  assert.equal(calls.saves[0].input.yaml, head.yaml);
  assert.equal(calls.opened.length, 0);
});

test("unsaved edits stop Update pins; a concurrent save asks the person to reload", async () => {
  const { stale, client } = await withStale();
  const unsaved = fakes({ unsaved: true });
  await assert.rejects(
    stale.updatePins(unsaved.document, unsaved.deps),
    (error) =>
      stale.updatePinsFailure(error) === stale.STALE_PINS_LABELS.unsaved,
  );
  assert.deepEqual(unsaved.calls.saves, []);
  for (const status of [412, 409]) {
    const error = Object.assign(new Error("refused"), { status });
    // The client's own error class, as a refused save throws it.
    const refused = new client.ManagedApiError(
      status,
      status === 412 ? "precondition-failed" : "conflict",
      "Refused.",
      "req",
    );
    const conflict = fakes({ saveError: refused });
    await assert.rejects(
      stale.updatePins(conflict.document, conflict.deps),
      (thrown) =>
        stale.updatePinsFailure(thrown) === stale.STALE_PINS_LABELS.conflict,
    );
    assert.equal(
      stale.updatePinsFailure(error),
      stale.STALE_PINS_LABELS.failed,
    );
  }
  // Any other refusal the save route sends is not someone else's save.
  assert.equal(
    stale.updatePinsFailure(
      new client.ManagedApiError(404, "not-found", "Not found.", "req"),
    ),
    stale.STALE_PINS_LABELS.failed,
  );
});

const references = (extra = {}) => ({
  view: "live",
  documentId: uuid(),
  revisionId: uuid(),
  publicationId: null,
  changedSinceApproval: 0,
  embeds: [],
  images: [],
  ...extra,
});

test("the client reads the references answer's stale pins exactly, and an answer without them", () => {
  const pins = [pin()];
  assert.deepEqual(
    embeds.parseDocumentReferences(references({ stalePins: pins })).stalePins,
    pins,
  );
  assert.equal(
    Object.hasOwn(embeds.parseDocumentReferences(references()), "stalePins"),
    false,
  );
  for (const bad of [
    pin({ reference: `ws/${uuid()}` }),
    pin({ kind: "catalog" }),
    pin({ head: { ...pin().head, status: "withdrawn" } }),
    pin({ pinned: { ...pin().pinned, title: "x" } }),
    pin({ pinned: { ...pin().pinned, createdAt: "yesterday" } }),
  ])
    assert.throws(() =>
      embeds.parseDocumentReferences(references({ stalePins: [bad] })),
    );
  assert.throws(() =>
    embeds.parseDocumentReferences(
      references({ stalePins: Array.from({ length: 100 }, () => pin()) }),
    ),
  );
});

test("the client reads a review's stale pins exactly, and a review without them", () => {
  const pins = [pin()];
  const plain = review();
  assert.deepEqual(
    guards.parseReview({ ...plain, stalePins: pins }).stalePins,
    pins,
  );
  assert.equal(Object.hasOwn(guards.parseReview(plain), "stalePins"), false);
  assert.throws(() =>
    guards.parseReview({ ...plain, stalePins: [pin({ kind: "catalog" })] }),
  );
});

test("a proposal's review lists the embeds older than their head, and nothing without them", () => {
  const pins = [pin()];
  const html = renderToStaticMarkup(h(reviews.ReviewStalePins, { pins }));
  assert.match(html, /data-slot="review-stale-pins"/);
  assert.match(html, /1 embed is older than its current version/);
  assert.match(html, new RegExp(`ws/${TARGET}`));
  assert.match(
    html,
    /pinned version saved 2026-11-22 08:15 UTC, current version saved 2026-11-29 10:45 UTC/,
  );
  assert.equal(
    renderToStaticMarkup(h(reviews.ReviewStalePins, { pins: [] })),
    "",
  );
  assert.equal(
    renderToStaticMarkup(h(reviews.ReviewStalePins, { pins: undefined })),
    "",
  );
});
