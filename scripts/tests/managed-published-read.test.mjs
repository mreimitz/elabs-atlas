/**
 * A reader opens a published document. `GET /api/v1/documents/{id}` is the author read: a
 * person who may only read a document gets 404 there, and the hosted document page showed
 * "This diagram could not be opened". The rule now: the author read first (an author always
 * gets the head); only its refusal falls back to `GET /api/v1/documents/{id}/published`, which
 * the page shows read-only in the same page and bar; someone who may read neither gets the
 * author read's own non-leaking error, and an outage is never masked. Real managed client over
 * a scripted fetch; every published body is checked against schema/managed-api.v1.json.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  documentBody,
  errorBody,
  managedSession,
  managedValidator,
  respond,
  scriptedFetch,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";
import { publishedBody } from "./helpers/managed-ui-collab-fixtures.mjs";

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

const ui = (
  await runnerImport(
    `${root}/scripts/tests/helpers/managed-published-read-entry.ts`,
    { root, configFile: false, logLevel: "error" },
  )
).module;

const YAML =
  'diagram: "1"\ntitle: Payments\nnodes: [{ id: api }, { id: db }]\n';

const docPath = (id) => `GET /api/v1/documents/${id}`;
const publishedPath = (id) => `GET /api/v1/documents/${id}/published`;
const refused = (status, code) => () => respond(status, errorBody(code));

function clientFor(routes) {
  const scripted = scriptedFetch(routes);
  return { client: ui.createManagedClient(scripted.fetcher), ...scripted };
}

test("the published bodies match the contract, and the guards refuse a publication that is not the listed one", () => {
  const body = publishedBody({ yaml: YAML });
  assert.equal(managedValidator("PublishedDocument")(body), true);
  const snapshot = {
    publication: body.publication,
    snapshot: body.snapshot,
    access: body.access,
  };
  assert.equal(managedValidator("PublicationSnapshot")(snapshot), true);
  assert.equal(ui.parsePublishedDocument(body).publication.number, 3);
  assert.equal(ui.parsePublicationSnapshot(snapshot).snapshot.root.yaml, YAML);
  assert.throws(() =>
    ui.parsePublishedDocument({
      ...body,
      publication: { ...body.publication, id: uuid() },
    }),
  );
  assert.throws(() =>
    ui.parsePublicationSnapshot({
      ...snapshot,
      publication: { ...body.publication, revisionId: uuid() },
    }),
  );
});

test("a reader gets the published view: the author read is 404, the published read answers", async () => {
  const body = publishedBody({ yaml: YAML });
  const { id } = body.document;
  const { client, calls } = clientFor({
    [docPath(id)]: refused(404, "not-found"),
    [publishedPath(id)]: () => respond(200, body),
  });
  const read = await ui.readDocumentOrPublished(client, id);
  assert.equal(read.source, "published");
  assert.deepEqual(
    calls.map((call) => call.key),
    [docPath(id), publishedPath(id)],
  );
  // The page's projection: the published revision stands where an author sees the head.
  const { document, head } = ui.publishedDocumentView(read.published);
  assert.equal(document.id, id);
  assert.equal(document.title, "Payments landscape");
  assert.equal(document.publicationId, body.publication.id);
  assert.equal(document.headRevisionId, body.publication.revisionId);
  assert.equal(document.visibility, "shared");
  assert.equal(head.id, body.publication.revisionId);
  assert.equal(head.yaml, YAML);
  assert.equal(head.valid, true);
  assert.deepEqual(head.author, body.publication.author);
});

test("the published view is read-only: held in view mode with the reason; Copy link, Make a copy and Published versions follow the session", async () => {
  const body = publishedBody({ yaml: YAML });
  const { document, head } = ui.publishedDocumentView(
    ui.parsePublishedDocument(body),
  );
  const reader = managedSession({
    "document.write": { allowed: true, reason: "allowed" },
    "copy.create": { allowed: true, reason: "allowed" },
    "proposal.submit": { allowed: true, reason: "allowed" },
    "resource.move": { allowed: true, reason: "allowed" },
  });
  const permissions = ui.documentPermissions(reader, document, "published");
  assert.equal(
    permissions.edit,
    false,
    "never edited, even with document.write",
  );
  assert.equal(permissions.readOnlyReason, ui.PUBLISHED_READ_LABELS.readOnly);
  for (const draftOnly of ["history", "submit", "move", "delete"])
    assert.equal(permissions[draftOnly], false, draftOnly);
  assert.equal(permissions.copy, true);
  assert.equal(permissions.create, true);
  const entries = ui.managedFileMenuEntries({
    document,
    head,
    permissions,
    settled: true,
  });
  assert.deepEqual(
    entries.map((entry) => entry.id),
    // ITEM_ACTIONS order (DG-187); no Replace content… on a read-only published view. DG-329:
    // Properties… stays: the reader sees the design or theme, with the read-only note.
    [
      "copy-link",
      "properties",
      "copy",
      "export",
      "access",
      "publications",
      "used-in",
    ],
  );
  // A session that may not copy or create: no Make a copy.
  const narrow = managedSession({
    "copy.create": { allowed: false, reason: "forbidden" },
    "document.create": { allowed: false, reason: "forbidden" },
  });
  assert.deepEqual(
    ui
      .managedFileMenuEntries({
        document,
        head,
        permissions: ui.documentPermissions(narrow, document, "published"),
        settled: true,
      })
      .map((entry) => entry.id),
    ["copy-link", "properties", "export", "access", "publications", "used-in"],
  );
});

test("an author still gets the head: the published read is never asked", async () => {
  const document = documentBody({ title: "Own draft", publicationId: uuid() });
  const { client, calls } = clientFor({
    [docPath(document.id)]: () => respond(200, document, { ETag: '"d-1"' }),
  });
  const read = await ui.readDocumentOrPublished(client, document.id);
  assert.equal(read.source, "head");
  assert.equal(read.document.headRevisionId, document.headRevisionId);
  assert.equal(read.etag, '"d-1"');
  assert.deepEqual(
    calls.map((call) => call.key),
    [docPath(document.id)],
  );
  // The author's own page keeps every draft action the session offers.
  const permissions = ui.documentPermissions(
    managedSession({ "document.write": { allowed: true, reason: "allowed" } }),
    read.document,
  );
  assert.equal(permissions.edit, true);
  assert.equal(permissions.readOnlyReason, null);
});

test("a reader of a shared Personal folder gets the head, held read-only (owner decision 2026-10-24)", async () => {
  const document = documentBody({ title: "Colleague's draft", canEdit: false });
  assert.equal(managedValidator("Document")(document), true);
  assert.equal(
    managedValidator("Document")({ ...document, canEdit: true }),
    false,
    "the flag is only ever false",
  );
  const { client, calls } = clientFor({
    [docPath(document.id)]: () => respond(200, document, { ETag: '"d-1"' }),
  });
  const read = await ui.readDocumentOrPublished(client, document.id);
  assert.equal(read.source, "head");
  assert.equal(read.document.canEdit, false);
  assert.deepEqual(
    calls.map((call) => call.key),
    [docPath(document.id)],
  );
  const permissions = ui.documentPermissions(
    managedSession({
      "document.write": { allowed: true, reason: "allowed" },
      "document.delete": { allowed: true, reason: "allowed" },
      "history.read": { allowed: true, reason: "allowed" },
      "proposal.submit": { allowed: true, reason: "allowed" },
      "resource.move": { allowed: true, reason: "allowed" },
    }),
    read.document,
  );
  assert.equal(
    permissions.edit,
    false,
    "never edited, even with document.write",
  );
  assert.equal(
    permissions.readOnlyReason,
    "Shared with you to read. Only its authors can edit it.",
  );
  for (const authorOnly of ["history", "submit", "publish", "move", "delete"])
    assert.equal(permissions[authorOnly], false, authorOnly);
});

test("someone who may read neither gets the author read's own non-leaking error", async () => {
  const id = uuid();
  const { client } = clientFor({
    [docPath(id)]: refused(404, "not-found"),
    [publishedPath(id)]: refused(404, "not-found"),
  });
  await assert.rejects(ui.readDocumentOrPublished(client, id), (error) => {
    assert.equal(error.status, 404);
    assert.equal(
      ui.managedErrorMessage(error),
      ui.MANAGED_ERROR_MESSAGES["not-found"],
    );
    return true;
  });
  // An older server's 403 on the author read stays the answer when the published read is 404.
  const other = uuid();
  const { client: older } = clientFor({
    [docPath(other)]: refused(403, "forbidden"),
    [publishedPath(other)]: refused(404, "not-found"),
  });
  await assert.rejects(ui.readDocumentOrPublished(older, other), {
    status: 403,
  });
});

test("an outage is never masked by the fallback", async () => {
  const id = uuid();
  const { client, calls } = clientFor({
    [docPath(id)]: refused(503, "service-unavailable"),
  });
  await assert.rejects(ui.readDocumentOrPublished(client, id), {
    status: 503,
  });
  assert.deepEqual(
    calls.map((call) => call.key),
    [docPath(id)],
    "no published read after an outage",
  );
  const { client: halfway } = clientFor({
    [docPath(id)]: refused(404, "not-found"),
    [publishedPath(id)]: refused(503, "service-unavailable"),
  });
  await assert.rejects(ui.readDocumentOrPublished(halfway, id), {
    status: 503,
  });
});

test("the client reads a publication and its snapshot by publication ID", async () => {
  const body = publishedBody({ yaml: YAML });
  const { client, calls } = clientFor({
    [`GET /api/v1/publications/${body.publication.id}`]: () =>
      respond(200, body.publication),
    [`GET /api/v1/publications/${body.publication.id}/snapshot`]: () =>
      respond(200, {
        publication: body.publication,
        snapshot: body.snapshot,
        access: body.access,
      }),
  });
  assert.equal(
    (await client.getPublication(body.publication.id)).revisionId,
    body.publication.revisionId,
  );
  assert.equal(
    (await client.getPublicationSnapshot(body.publication.id)).snapshot.root
      .yaml,
    YAML,
  );
  assert.equal(calls.length, 2);
});

test("DG-588: a reader's page of a published workbook has its tables, and a table of it knows its workbook", async () => {
  const body = publishedBody({ yaml: YAML });
  const { id } = body.document;
  const tables = [
    { id: uuid(), title: "Orders", rows: 1, columns: [], links: [] },
  ];
  const { client, calls, fetcher } = clientFor({
    [docPath(id)]: refused(404, "not-found"),
    [publishedPath(id)]: () => respond(200, body),
    [`GET /api/v1/documents/${id}/tables`]: () => respond(200, { tables }),
  });
  const fetchBefore = globalThis.fetch;
  globalThis.fetch = fetcher;
  try {
    ui.configureManaged({ client });
    const family = await ui.readFamily(id);
    assert.equal(family.parent.id, id);
    assert.equal(family.parent.title, "Payments landscape");
    assert.deepEqual(family.tables, tables);
    assert.ok(calls.some(({ key }) => key === publishedPath(id)));
  } finally {
    globalThis.fetch = fetchBefore;
  }

  const inside = { ...body, parentDocumentId: uuid() };
  assert.equal(managedValidator("PublishedDocument")(inside), true);
  const { document } = ui.publishedDocumentView(
    ui.parsePublishedDocument(inside),
  );
  assert.equal(document.parentDocumentId, inside.parentDocumentId);
  assert.equal(
    "parentDocumentId" in
      ui.publishedDocumentView(ui.parsePublishedDocument(body)).document,
    false,
  );
});
