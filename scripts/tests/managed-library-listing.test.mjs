/**
 * People who may only read a shared folder see its published documents. A folder's hosted
 * listing merges the two authoring views (`GET /api/v1/documents?view=shared-drafts|mine`) with
 * the library (`GET /api/v1/library`, what the caller may read as published), each document
 * once: an author keeps the drafts, a reader sees the published documents, someone who is both
 * sees each document once (as its draft). Each folder asks the library for its own documents
 * (`folderId`), one page at a time. The sidebar, Home's collection pages, the palette
 * and "Create from template" all read that one listing.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import {
  documentBody,
  folder,
  managedSession,
  managedValidator,
  page,
  respond,
  scriptedFetch,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
};
globalThis.window = {
  location: { hash: "#home", pathname: "/", search: "", origin: "http://x" },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }),
  localStorage: globalThis.localStorage,
};

// Static rendering reads the client snapshot of `useSyncExternalStore` (as hosted-template-copy).
const SHIM = "/@library-listing-react-shim";
const plugins = [
  {
    name: "library-listing-react-shim",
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
const options = { root, configFile: false, logLevel: "error", plugins };
const ui = (
  await runnerImport(
    `${root}scripts/tests/helpers/hosted-template-entry.ts`,
    options,
  )
).module;
const guards = (await runnerImport(`${root}src/managed/guards.ts`, options))
  .module;

/** A schema-valid `PublishedDocumentItem`. */
function published(overrides = {}) {
  return {
    id: uuid(),
    folderId: uuid(),
    title: "Published",
    kind: "diagram",
    owner: { id: uuid(), displayName: "Bea Author" },
    publicationId: uuid(),
    publicationNumber: 1,
    publishedAt: "2026-10-10T10:00:00.000Z",
    displayMetadataStatus: "recorded",
    ...overrides,
  };
}

const docs = (folderId, cursor) =>
  `GET /api/v1/documents?view=VIEW&folderId=${folderId}${cursor ? `&cursor=${cursor}` : ""}&limit=50`;
const view = (name, folderId, cursor) =>
  docs(folderId, cursor).replace("VIEW", name);
const library = (folderId, cursor) =>
  `GET /api/v1/library?folderId=${folderId}${cursor ? `&cursor=${cursor}` : ""}&limit=100`;
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function start(routes) {
  const scripted = scriptedFetch(routes);
  ui.configureManaged({ client: ui.createManagedClient(scripted.fetcher) });
  return scripted;
}
const listed = (folderId) =>
  ui.managedNavStore.get().documents[folderId].items.map((d) => d.title);

test("the library guard accepts the contract's PublishedDocumentPage and refuses what it does not", () => {
  const item = published();
  const body = page([item, published({ kind: "component" })], "next");
  assert.equal(managedValidator("PublishedDocumentPage")(body), true);
  assert.deepEqual(guards.parsePublishedDocumentPage(body), body);
  const legacy = published({
    title: "Published document",
    displayMetadataStatus: "unavailable",
  });
  assert.deepEqual(guards.parsePublishedDocumentItem(legacy), legacy);
  for (const bad of [
    { ...item, title: "Other", displayMetadataStatus: "unavailable" },
    { ...item, headRevisionId: uuid() },
    { ...item, visibility: "shared" },
    { ...item, owner: { id: uuid() } },
    { ...item, publicationNumber: 0 },
  ]) {
    assert.equal(managedValidator("PublishedDocumentItem")(bad), false);
    assert.throws(
      () => guards.parsePublishedDocumentItem(bad),
      guards.ManagedResponseError,
    );
  }
  // The cursor is non-empty or null, at most 100 items.
  assert.throws(
    () => guards.parsePublishedDocumentPage(page([item], "")),
    guards.ManagedResponseError,
  );
  assert.throws(
    () =>
      guards.parsePublishedDocumentPage(
        page(Array.from({ length: 101 }, () => item)),
      ),
    guards.ManagedResponseError,
  );
});

test("listLibrary sends its folder and title filters with cursor and limit", async () => {
  const f = uuid();
  const item = published({ folderId: f });
  const everything = "GET /api/v1/library?limit=100";
  const titled = `GET /api/v1/library?folderId=${f}&query=Three+tier&limit=100`;
  const { fetcher, calls } = scriptedFetch({
    [library(f)]: () => respond(200, page([item], "c2")),
    [library(f, "c2")]: () => respond(200, page([])),
    [everything]: () => respond(200, page([item])),
    [titled]: () => respond(200, page([item])),
  });
  const client = ui.createManagedClient(fetcher);
  const first = await client.listLibrary({ folderId: f, limit: 100 });
  assert.deepEqual(first, { items: [item], nextCursor: "c2" });
  const next = await client.listLibrary({
    folderId: f,
    cursor: "c2",
    limit: 100,
  });
  assert.deepEqual(next, { items: [], nextCursor: null });
  await client.listLibrary({ limit: 100 });
  await client.listLibrary({ folderId: f, query: "Three tier", limit: 100 });
  // Exactly the scripted URLs.
  assert.deepEqual(
    calls.map((call) => call.key),
    [library(f), library(f, "c2"), everything, titled],
  );
});

test("merge rule: a reader sees this folder's published documents only", () => {
  const f = uuid();
  const here = published({ folderId: f, title: "Here" });
  const elsewhere = published({ title: "Elsewhere" });
  const items = ui.mergeFolderListing(f, [], [], [here, elsewhere]);
  assert.deepEqual(items, [here]);
});

test("merge rule: an author keeps the drafts", () => {
  const f = uuid();
  const a = documentBody({ folderId: f, title: "A" });
  const b = documentBody({ folderId: f, title: "B", visibility: "private" });
  assert.deepEqual(ui.mergeFolderListing(f, [], [a, b, a], []), [a, b]);
});

test("merge rule: someone who is both sees each document once, as its draft", () => {
  const f = uuid();
  const draft = documentBody({
    folderId: f,
    title: "Shared draft",
    publicationId: uuid(),
  });
  const libraryEntry = published({
    id: draft.id,
    folderId: f,
    title: "Shared draft",
    publicationId: draft.publicationId,
  });
  const readOnly = published({ folderId: f, title: "Read only" });
  assert.deepEqual(
    ui.mergeFolderListing(f, [], [draft], [libraryEntry, readOnly]),
    [draft, readOnly],
  );
  // The draft arrives on a later page than the library entry: it replaces it in place.
  const earlier = ui.mergeFolderListing(f, [], [], [libraryEntry, readOnly]);
  assert.deepEqual(ui.mergeFolderListing(f, earlier, [draft], []), [
    draft,
    readOnly,
  ]);
});

test("a reader's folder lists the library's published documents, each folder its own", async () => {
  // Library kinds come from the fixed folders' slots, never a name (DG-127).
  const templates = folder({ name: "Templates", slot: "public-templates" });
  const examples = folder({ name: "Examples", slot: "public-examples" });
  const template = published({
    folderId: templates.id,
    title: "Three-tier web app",
  });
  const example = published({ folderId: examples.id, title: "Lakehouse" });
  const { calls } = start({
    [view("shared-drafts", templates.id)]: () => respond(200, page([])),
    [view("mine", templates.id)]: () => respond(200, page([])),
    [view("shared-drafts", examples.id)]: () => respond(200, page([])),
    [view("mine", examples.id)]: () => respond(200, page([])),
    [library(templates.id)]: () => respond(200, page([template])),
    [library(examples.id)]: () => respond(200, page([example])),
  });
  await Promise.all([
    ui.managedNavActions.loadDocuments(templates.id),
    ui.managedNavActions.loadDocuments(examples.id),
  ]);
  assert.deepEqual(listed(templates.id), ["Three-tier web app"]);
  assert.deepEqual(listed(examples.id), ["Lakehouse"]);
  for (const f of [templates, examples])
    assert.equal(
      calls.filter((call) => call.key === library(f.id)).length,
      1,
      "one library request per folder, filtered by the server",
    );
  assert.ok(
    calls.every(
      (call) =>
        !call.key.startsWith("GET /api/v1/library") ||
        call.key.includes("folderId="),
    ),
    "the library is never read across every folder",
  );
  assert.equal(
    ui.hasMoreDocuments(ui.managedNavStore.get().documents[templates.id]),
    false,
  );
  // Home's Templates page, the palette and Create from template read the same listing.
  const documents = ui.managedNavStore.get().documents;
  assert.deepEqual(
    ui.templateDocuments(documents, templates.id).map((d) => d.title),
    ["Three-tier web app"],
  );
  const items = ui.hostedBrowseItems({
    documents,
    folders: [templates, examples],
    personalRootId: null,
  });
  assert.deepEqual(
    items.map((item) => [item.title, item.kind]),
    [
      ["Three-tier web app", "template"],
      ["Lakehouse", "diagram"],
    ],
  );
  assert.deepEqual(
    ui
      .paletteDocuments({
        recent: [],
        documents,
        folders: [templates, examples],
      })
      .map((entry) => [entry.title, entry.detail]),
    [
      ["Lakehouse", "Examples"],
      ["Three-tier web app", "Templates"],
    ],
  );
  const session = managedSession({ "copy.create": { allowed: true } });
  assert.equal(
    ui.templateCopySource(session, documents, template.id)?.publicationId,
    template.publicationId,
  );
  const markup = renderToStaticMarkup(
    h(
      ui.GateSessionProvider,
      { value: session },
      h(
        ui.SidebarProvider,
        { open: true, onOpenChange() {} },
        h(
          ui.TooltipProvider,
          null,
          h(ui.BrowserPreview, {
            item: items.find((item) => item.kind === "template"),
          }),
        ),
      ),
    ),
  );
  assert.match(markup, />Create from template</);
});

test("an author's drafts stay, and a published draft is listed once", async () => {
  const f = folder({ name: "Team" });
  const draft = documentBody({
    folderId: f.id,
    title: "Payments",
    publicationId: uuid(),
  });
  const mine = documentBody({
    folderId: f.id,
    title: "Mine",
    visibility: "private",
  });
  const readOnly = published({ folderId: f.id, title: "Read only" });
  start({
    [view("shared-drafts", f.id)]: () => respond(200, page([draft])),
    [view("mine", f.id)]: () => respond(200, page([mine, draft])),
    [library(f.id)]: () =>
      respond(
        200,
        page([
          published({
            id: draft.id,
            folderId: f.id,
            title: "Payments",
            publicationId: draft.publicationId,
          }),
          readOnly,
        ]),
      ),
  });
  await ui.managedNavActions.loadDocuments(f.id);
  const items = ui.managedNavStore.get().documents[f.id].items;
  assert.deepEqual(
    items.map((d) => d.title),
    ["Payments", "Mine", "Read only"],
  );
  // The listed "Payments" is the authoring entry (it carries its draft head).
  assert.equal(items[0].headRevisionId, draft.headRevisionId);
  assert.equal("headRevisionId" in items[2], false);
});

test("pagination: Load more continues each source by one page, never all of them", async () => {
  const f = folder({ name: "Shared" });
  const g = folder({ name: "Other" });
  // An entry of another folder (a server answering more than asked) is still dropped.
  const page1 = [
    published({ folderId: f.id, title: "One" }),
    published({ folderId: g.id, title: "Elsewhere" }),
  ];
  const page2 = [published({ folderId: f.id, title: "Two" })];
  const page3 = [published({ folderId: f.id, title: "Three" })];
  const { calls } = start({
    [view("shared-drafts", f.id)]: () => respond(200, page([])),
    [view("mine", f.id)]: () => respond(200, page([])),
    [library(f.id)]: () => respond(200, page(page1, "p2")),
    [library(f.id, "p2")]: () => respond(200, page(page2, "p3")),
    [library(f.id, "p3")]: () => respond(200, page(page3)),
  });
  await ui.managedNavActions.loadDocuments(f.id);
  let docs = ui.managedNavStore.get().documents[f.id];
  assert.deepEqual(listed(f.id), ["One"]);
  assert.equal(docs.cursors.library, "p2");
  assert.equal(ui.hasMoreDocuments(docs), true, "the library has more pages");
  assert.ok(
    !calls.some((call) => call.key === library(f.id, "p2")),
    "only the first library page loads by itself",
  );
  await ui.managedNavActions.loadDocuments(f.id, true);
  assert.deepEqual(listed(f.id), ["One", "Two"]);
  // The exhausted authoring views are not asked again; one more library page is.
  assert.equal(
    calls.filter((call) => call.key.startsWith("GET /api/v1/documents")).length,
    2,
  );
  assert.ok(!calls.some((call) => call.key === library(f.id, "p3")));
  await ui.managedNavActions.loadDocuments(f.id, true);
  docs = ui.managedNavStore.get().documents[f.id];
  assert.deepEqual(listed(f.id), ["One", "Two", "Three"]);
  assert.equal(docs.cursors.library, null);
  assert.equal(ui.hasMoreDocuments(docs), false);
});

test("a failed library page is an error with Retry, and the retry asks again", async () => {
  const f = folder({ name: "Shared" });
  let fail = true;
  const item = published({ folderId: f.id, title: "Back" });
  const { calls } = start({
    [view("shared-drafts", f.id)]: () => respond(200, page([])),
    [view("mine", f.id)]: () => respond(200, page([])),
    [library(f.id)]: () =>
      fail
        ? respond(503, {
            code: "service-unavailable",
            message: "Unavailable.",
            requestId: "r1",
          })
        : respond(200, page([item])),
  });
  await ui.managedNavActions.loadDocuments(f.id);
  assert.equal(ui.managedNavStore.get().documents[f.id].status, "error");
  // A lasting outage: the page was asked once more before the listing failed.
  assert.equal(calls.filter((call) => call.key === library(f.id)).length, 2);
  fail = false;
  ui.managedNavActions.retryDocuments(f.id);
  await settle();
  assert.equal(ui.managedNavStore.get().documents[f.id].status, "ready");
  assert.deepEqual(listed(f.id), ["Back"]);
  assert.equal(calls.filter((call) => call.key === library(f.id)).length, 3);
});

test("one dropped library request does not fail the folder: its page is asked once more", async () => {
  // Observed in the hosted proof: a library request answered a bare 500 (the development
  // proxy's answer to a dropped connection) and the folder showed "The Atlas service is
  // unavailable". Each folder asks its own page, so only that folder's request repeats.
  const personal = folder({ name: "Personal" });
  const shared = folder({ name: "Deployment designs" });
  const item = published({ folderId: shared.id, title: "Read only" });
  let sharedCalls = 0;
  const { calls } = start({
    [view("shared-drafts", personal.id)]: () => respond(200, page([])),
    [view("mine", personal.id)]: () => respond(200, page([])),
    [view("shared-drafts", shared.id)]: () => respond(200, page([])),
    [view("mine", shared.id)]: () => respond(200, page([])),
    [library(personal.id)]: () => respond(200, page([])),
    [library(shared.id)]: () =>
      (sharedCalls += 1) === 1
        ? new Response(null, { status: 500 })
        : respond(200, page([item])),
  });
  await Promise.all([
    ui.managedNavActions.loadDocuments(personal.id),
    ui.managedNavActions.loadDocuments(shared.id),
  ]);
  for (const id of [personal.id, shared.id])
    assert.equal(ui.managedNavStore.get().documents[id].status, "ready");
  assert.deepEqual(listed(shared.id), ["Read only"]);
  assert.equal(
    calls.filter((call) => call.key === library(shared.id)).length,
    2,
    "the dropped page was asked once more",
  );
  assert.equal(
    calls.filter((call) => call.key === library(personal.id)).length,
    1,
    "another folder's page is not repeated",
  );
});

test("a refused library page (4xx) is not asked again", async () => {
  const f = folder({ name: "Shared" });
  const { calls } = start({
    [view("shared-drafts", f.id)]: () => respond(200, page([])),
    [view("mine", f.id)]: () => respond(200, page([])),
    [library(f.id)]: () =>
      respond(400, {
        code: "invalid-cursor",
        message: "Stale.",
        requestId: "r2",
      }),
  });
  await ui.managedNavActions.loadDocuments(f.id);
  assert.equal(ui.managedNavStore.get().documents[f.id].status, "error");
  assert.equal(calls.filter((call) => call.key === library(f.id)).length, 1);
});

test("a document moved elsewhere leaves its old folder on the next navigation or expand, without a reload", async () => {
  // Bug report 2026-10-11: three documents moved from Components into Components › Protocols
  // through MCP stayed listed under Components too until a full reload.
  const components = folder({ name: "Components" });
  const protocols = folder({ name: "Protocols", parentId: components.id });
  const moved = ["TLS", "TCP", "HTTPS"].map((title) =>
    documentBody({ folderId: components.id, title }),
  );
  let afterMove = false;
  const here = (f) =>
    afterMove
      ? f === protocols.id
        ? moved.map((d) => ({ ...d, folderId: protocols.id }))
        : []
      : f === components.id
        ? moved
        : [];
  const routes = {};
  for (const f of [components.id, protocols.id]) {
    routes[view("shared-drafts", f)] = () => respond(200, page(here(f)));
    routes[view("mine", f)] = () => respond(200, page([]));
    routes[library(f)] = () => respond(200, page([]));
  }
  start(routes);
  ui.managedNavActions.toggle(components.id, true);
  ui.managedNavActions.toggle(protocols.id, true);
  await settle();
  ui.managedNavActions.toggle(protocols.id, false);
  assert.deepEqual(listed(components.id), ["TLS", "TCP", "HTTPS"]);
  assert.deepEqual(listed(protocols.id), []);

  afterMove = true;
  // A navigation re-reads the expanded Components; the list stays until the answer arrives.
  ui.managedNavActions.revalidateExpanded();
  assert.equal(
    ui.managedNavStore.get().documents[components.id].status,
    "ready",
  );
  assert.deepEqual(listed(components.id), ["TLS", "TCP", "HTTPS"]);
  await settle();
  assert.deepEqual(listed(components.id), []);
  // The collapsed Protocols is not asked on navigation; expanding it re-reads it.
  assert.deepEqual(listed(protocols.id), []);
  ui.managedNavActions.toggle(protocols.id, true);
  await settle();
  assert.deepEqual(listed(protocols.id), ["TLS", "TCP", "HTTPS"]);
  // Each document is listed in exactly one place.
  const everywhere = Object.values(ui.managedNavStore.get().documents).flatMap(
    (docs) => docs.items.map((d) => d.id),
  );
  assert.deepEqual(everywhere.toSorted(), moved.map((d) => d.id).toSorted());
});

test("a background re-read keeps the list on failure, skips a folder past its first page, and never overwrites a newer load", async () => {
  const f = folder({ name: "Shared" });
  const one = documentBody({ folderId: f.id, title: "One" });
  const two = documentBody({ folderId: f.id, title: "Two" });
  let answer = () => respond(200, page([one], "d2"));
  let hold = null;
  const { calls } = start({
    [view("shared-drafts", f.id)]: () => answer(),
    [view("shared-drafts", f.id, "d2")]: () => respond(200, page([two])),
    [view("mine", f.id)]: () => respond(200, page([])),
    [library(f.id)]: () =>
      hold ? hold.then(() => respond(200, page([]))) : respond(200, page([])),
  });
  ui.managedNavActions.toggle(f.id, true);
  await settle();
  assert.deepEqual(listed(f.id), ["One"]);

  // A failed re-read leaves the shown list and its status alone.
  answer = () =>
    respond(503, {
      code: "service-unavailable",
      message: "Unavailable.",
      requestId: "r3",
    });
  await ui.managedNavActions.revalidateDocuments(f.id);
  assert.equal(ui.managedNavStore.get().documents[f.id].status, "ready");
  assert.deepEqual(listed(f.id), ["One"]);

  // A re-read answered after a newer load is dropped.
  let release;
  hold = new Promise((resolve) => (release = resolve));
  answer = () => respond(200, page([]));
  const stale = ui.managedNavActions.revalidateDocuments(f.id);
  hold = null;
  answer = () => respond(200, page([one, two]));
  await ui.managedNavActions.loadDocuments(f.id);
  assert.deepEqual(listed(f.id), ["One", "Two"]);
  release();
  await stale;
  assert.deepEqual(listed(f.id), ["One", "Two"], "the older answer is dropped");

  // After Load more, a re-read would drop the loaded pages: it is not asked.
  answer = () => respond(200, page([one], "d2"));
  await ui.managedNavActions.loadDocuments(f.id);
  await ui.managedNavActions.loadDocuments(f.id, true);
  assert.deepEqual(listed(f.id), ["One", "Two"]);
  const before = calls.length;
  ui.managedNavActions.revalidateExpanded();
  ui.managedNavActions.toggle(f.id, true);
  await settle();
  assert.equal(calls.length, before);
  assert.deepEqual(listed(f.id), ["One", "Two"]);
});
