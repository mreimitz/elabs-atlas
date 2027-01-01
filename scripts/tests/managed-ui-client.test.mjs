/**
 * DG-56 / DG-77 / DG-65 UI: the browser's managed data layer (src/managed/).
 * Every fixture is first validated against schema/managed-api.v1.json with ajv; the strict
 * guards must accept exactly those bodies and refuse the mutated ones ajv refuses. The client
 * is driven through a scripted fetch: no network, no server.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  CSRF,
  OTHER,
  compare,
  contract,
  deleted,
  documentBody,
  errorBody,
  folder,
  managedValidator,
  page,
  respond,
  revision,
  scriptedFetch,
  uuid,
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
const guards = await load("src/managed/guards.ts");
const {
  createManagedClient,
  ManagedApiError,
  MANAGED_ERROR_MESSAGES,
  managedErrorMessage,
  explainedConflict,
} = await load("src/managed/client.ts");
const {
  interimAreaSource,
  topFolders,
  childFolders,
  personalFolderInput,
  readyPersonalArea,
} = await load("src/managed/areas.ts");
const store = await load("src/managed/store.ts");
const { createPager } = await load("src/managed/pager.ts");
const { parseRoute, toHash, setManagedRoutes, bundlePlaceOf, withBundlePlace } =
  await load("src/routes/use-hash.ts");
const { editingHash } = await load("src/interaction/presentation-mode.ts");

const schemas = contract.components.schemas;

/** Assert the schema accepts `body`, then return what the guard returns. */
function valid(name, body, guard) {
  const validate = managedValidator(name);
  assert.equal(
    validate(body),
    true,
    `${name} fixture: ${JSON.stringify(validate.errors)}`,
  );
  return guard(body);
}

/** Both the schema and the guard refuse `body`. */
function refused(name, body, guard) {
  assert.equal(managedValidator(name)(body), false, `${name} schema accepts`);
  assert.throws(() => guard(body), guards.ManagedResponseError);
}

test("guards accept schema-valid bodies unchanged", () => {
  const f = folder({ parentId: uuid(), accessMode: "restricted" });
  assert.deepEqual(valid("Folder", f, guards.parseFolder), f);
  const fp = page([f, folder()], "next-cursor");
  assert.deepEqual(valid("FolderPage", fp, guards.parseFolderPage), fp);
  const d = documentBody({
    publicationId: uuid(),
    lineage: {
      sourceDocumentId: uuid(),
      sourcePublicationId: uuid(),
      sourceRevisionId: uuid(),
    },
  });
  assert.deepEqual(valid("Document", d, guards.parseDocument), d);
  assert.deepEqual(
    valid("DocumentPage", page([d]), guards.parseDocumentPage),
    page([d]),
  );
  const r = revision({
    restoredFromRevisionId: uuid(),
    parentRevisionId: uuid(),
    valid: false,
    diagnostics: [
      {
        severity: "error",
        message: "Bad",
        stage: "dialect",
        code: "bad-id",
        range: [0, 4],
      },
      { severity: "warning", message: "Hmm" },
    ],
  });
  assert.deepEqual(valid("Revision", r, guards.parseRevision), r);
  // DG-534: a whiteboard revision's highest retired IDs pass the guard; a malformed list fails it.
  const board = { ...r, highestRetiredIds: ["n2", "s7"] };
  assert.deepEqual(valid("Revision", board, guards.parseRevision), board);
  assert.throws(() =>
    guards.parseRevision({ ...r, highestRetiredIds: ["n2", 7] }, "Revision"),
  );
  assert.throws(() =>
    guards.parseRevision({ ...r, highestRetiredIds: [""] }, "Revision"),
  );
  // DG-593: a save that turned people into their names says so.
  const named = { ...r, namesWritten: true };
  assert.deepEqual(valid("Revision", named, guards.parseRevision), named);
  assert.throws(() =>
    guards.parseRevision({ ...r, namesWritten: 2 }, "Revision"),
  );
  // DG-593: a chart saved in Public says why it stayed a draft. A later reason passes too.
  for (const stayedDraft of [
    { reason: "reads-table", message: "Saved as a draft." },
    { reason: "some-later-reason", message: "Because." },
  ]) {
    const draft = { ...r, stayedDraft };
    assert.deepEqual(valid("Revision", draft, guards.parseRevision), draft);
    const made = { ...d, stayedDraft };
    assert.deepEqual(valid("Document", made, guards.parseDocument), made);
  }
  for (const stayedDraft of [
    null,
    true,
    { reason: "reads-table" },
    { reason: "", message: "Because." },
    { reason: "reads-table", message: "" },
    { reason: "reads-table", message: "Because.", table: "Visits" },
  ]) {
    refused("Revision", { ...r, stayedDraft }, guards.parseRevision);
    refused("Document", { ...d, stayedDraft }, guards.parseDocument);
  }
  assert.deepEqual(
    valid("RevisionPage", page([r], "c"), guards.parseRevisionPage),
    page([r], "c"),
  );
  const c = compare({ semanticStatus: "unavailable", changes: [] });
  assert.deepEqual(valid("Compare", c, guards.parseCompare), c);
  const t = deleted({ restore: { allowed: false, reason: "forbidden" } });
  assert.deepEqual(
    valid("DeletedDocumentItem", t, guards.parseDeletedDocument),
    t,
  );
  assert.deepEqual(
    valid(
      "DeletedDocumentPage",
      page([t], "x"),
      guards.parseDeletedDocumentPage,
    ),
    page([t], "x"),
  );
  assert.equal(
    valid("CsrfToken", { token: CSRF }, guards.parseCsrfToken),
    CSRF,
  );
});

test("DG-629: a copied design draft's source passes both guards; a bad one is refused", () => {
  const source = uuid();
  const d = documentBody({ kind: "theme", copiedFromPublicationId: source });
  assert.deepEqual(valid("Document", d, guards.parseDocument), d);
  refused(
    "Document",
    { ...d, copiedFromPublicationId: "not-a-uuid" },
    guards.parseDocument,
  );
  const draft = {
    id: uuid(),
    documentId: uuid(),
    authorId: uuid(),
    lineage: null,
    kind: "theme",
    basePublicationId: null,
    sourceVersion: null,
    currentVersion: null,
    packageDraftId: null,
  };
  assert.deepEqual(valid("DesignDraft", draft, guards.parseDesignDraft), draft);
  const copied = { ...draft, copiedFromPublicationId: source };
  assert.deepEqual(
    valid("DesignDraft", copied, guards.parseDesignDraft),
    copied,
  );
  refused(
    "DesignDraft",
    { ...draft, copiedFromPublicationId: null },
    guards.parseDesignDraft,
  );
});

// DG-610: the single read of a story, document or diagram carries its brand mode. Fails without
// the guard change: the exact key check refuses a document read that names brand, so the browser
// could not open any story, document or diagram.
test("DG-610: a document read's brand mode passes the guard; any other value is refused", () => {
  for (const brand of ["on", "off"]) {
    const d = documentBody({ kind: "doc", brand });
    assert.deepEqual(valid("Document", d, guards.parseDocument), d);
  }
  refused("Document", documentBody({ brand: "maybe" }), guards.parseDocument);
  refused("Document", documentBody({ brand: false }), guards.parseDocument);
});

test("guards refuse what the schema refuses", () => {
  refused("Folder", { ...folder(), extra: 1 }, guards.parseFolder);
  refused("Folder", { ...folder(), ownerIds: [] }, guards.parseFolder);
  refused("Folder", { ...folder(), id: "not-a-uuid" }, guards.parseFolder);
  refused("Folder", { ...folder(), policyRevision: "01" }, guards.parseFolder);
  const { name: _name, ...noName } = folder();
  refused("Folder", noName, guards.parseFolder);
  refused(
    "Document",
    { ...documentBody(), kind: "folder" },
    guards.parseDocument,
  );
  refused(
    "Document",
    { ...documentBody(), deletedAt: "2026-10-01T00:00:00Z" },
    guards.parseDocument,
  );
  refused("Document", { ...documentBody(), title: "" }, guards.parseDocument);
  refused(
    "Document",
    { ...documentBody(), title: "a\u0000b" },
    guards.parseDocument,
  );
  refused(
    "Document",
    { ...documentBody(), title: "x".repeat(513) },
    guards.parseDocument,
  );
  refused(
    "Revision",
    { ...revision(), createdAt: "2026-10-01" },
    guards.parseRevision,
  );
  refused(
    "Revision",
    { ...revision(), contentHash: "md5:abc" },
    guards.parseRevision,
  );
  refused(
    "Revision",
    {
      ...revision(),
      diagnostics: [{ severity: "error", message: "x", code: "nope" }],
    },
    guards.parseRevision,
  );
  refused(
    "Revision",
    {
      ...revision(),
      diagnostics: [{ severity: "error", message: "x", range: [1] }],
    },
    guards.parseRevision,
  );
  refused(
    "Compare",
    { ...compare(), semanticStatus: "partial" },
    guards.parseCompare,
  );
  refused(
    "Compare",
    { ...compare(), changes: [{ kind: "node", path: "a", change: "moved" }] },
    guards.parseCompare,
  );
  refused(
    "DeletedDocumentItem",
    { ...deleted(), restore: { allowed: true } },
    guards.parseDeletedDocument,
  );
  refused(
    "DeletedDocumentPage",
    page(Array.from({ length: 101 }, () => deleted())),
    guards.parseDeletedDocumentPage,
  );
  refused("DeletedDocumentPage", page([], ""), guards.parseDeletedDocumentPage);
  refused("FolderPage", { items: [] }, guards.parseFolderPage);
  refused("CsrfToken", { token: "short" }, guards.parseCsrfToken);
});

test("DG-610: what an approval would publish parses as the contract sends it", () => {
  const merge = (over) => ({
    proposalId: uuid(),
    status: "current",
    basePublicationId: uuid(),
    currentPublicationId: null,
    yaml: null,
    exactYamlDiff: null,
    conflicts: [],
    conflictsTruncated: false,
    publishedTextDigest: null,
    ...over,
  });
  const clash = (path, over) => ({
    path,
    base: "a\n",
    ours: "b\n",
    theirs: "c\n",
    ...over,
  });
  for (const body of [
    merge({ basePublicationId: null }),
    merge({
      redraw: {
        design: "public-style",
        status: "ready",
        yaml: "title: Redrawn\n",
        exactYamlDiff: "",
      },
      publishedTextDigest: "a".repeat(64),
    }),
    // A line, keys with an item's place, and the whole text; a side may not have the value.
    merge({
      status: "conflicts",
      currentPublicationId: uuid(),
      conflicts: [
        clash([7]),
        clash(["steps", 2, "label"], { base: null }),
        clash([], { theirs: null }),
      ],
      conflictsTruncated: true,
    }),
  ])
    assert.deepEqual(
      valid("ProposalMerge", body, guards.parseProposalMerge),
      body,
    );
  for (const path of ["steps", [1.5], [null]])
    refused(
      "ProposalMerge",
      merge({ status: "conflicts", conflicts: [clash(path)] }),
      guards.parseProposalMerge,
    );
});

test("DG-300: a Shared item with its placement parses (the Shared listing is not refused)", () => {
  for (const sharedPlacement of [
    { area: "top", sharedWithEveryone: false },
    { area: "everyone", sharedWithEveryone: true },
    { area: "folder", folderId: uuid(0x300), sharedWithEveryone: false },
  ]) {
    const body = { ...folder(), sharedPlacement };
    assert.equal(managedValidator("Folder")(body), true);
    assert.equal(guards.parseFolder(body).id, body.id);
  }
});

test("DG-508: a listed item's sharing summary parses, and a summary the contract refuses is refused", () => {
  const sharing = {
    people: 3,
    everyone: false,
    own: 2,
    inherited: true,
    names: ["Dana", "Priya"],
  };
  const body = { ...folder(), sharing };
  assert.equal(managedValidator("Folder")(body), true);
  assert.deepEqual(guards.parseFolder(body).sharing, sharing);
  const counts = { people: 0, everyone: true, own: 1, inherited: false };
  assert.deepEqual(
    guards.parseFolder({ ...folder(), sharing: counts }).sharing,
    counts,
  );
  for (const bad of [
    { ...sharing, names: [] },
    { ...sharing, names: ["a", "b", "c"] },
    { ...sharing, names: [""] },
    { ...sharing, people: -1 },
    { ...sharing, picks: ["x"] },
    { people: 1, everyone: false, own: 1 },
  ]) {
    const refusedBody = { ...folder(), sharing: bad };
    assert.equal(managedValidator("Folder")(refusedBody), false);
    assert.throws(
      () => guards.parseFolder(refusedBody),
      guards.ManagedResponseError,
    );
  }
});

test("one canonical lowercase UUID rule for guards, client and route", async () => {
  const upper = folder();
  upper.id = upper.id.replace(/0/g, "A").replace(/^A/, "a").toUpperCase();
  const urn = { ...folder(), id: `urn:uuid:${uuid()}` };
  // The contract's format admits these; the browser does not (the server emits neither).
  for (const body of [upper, urn]) {
    assert.equal(managedValidator("Folder")(body), true);
    assert.throws(() => guards.parseFolder(body), guards.ManagedResponseError);
  }
  const { fetcher, calls } = scriptedFetch({});
  const client = createManagedClient(fetcher);
  await assert.rejects(client.getDocument(uuid(0xabc).toUpperCase()), {
    code: "invalid-request",
  });
  await assert.rejects(client.getDocument(`urn:uuid:${uuid()}`), {
    code: "invalid-request",
  });
  assert.equal(calls.length, 0);
});

test("guard enums match the contract", () => {
  const props = (name) => schemas[name].properties;
  assert.deepEqual([...guards.DOCUMENT_KINDS], props("Document").kind.enum);
  // Every stored-kind enum of the contract (documents, listings, trash, search, frozen
  // display metadata) is the guard's list, so no read the guards accept drops a kind
  // (DG-136 added `doc`).
  const storedKindEnums = [];
  const visit = (node) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node.enum) && node.enum.includes("catalog-entry"))
      storedKindEnums.push(node.enum);
    Object.values(node).forEach(visit);
  };
  visit(contract);
  assert.ok(storedKindEnums.length > 1);
  // DG-487: recent work's two kind lists (RecentItem.kind and listMyRecent's kind query)
  // are every stored kind but images and brand templates (owner decision 2026-11-30) and
  // theme packages (DG-547).
  const recentKindEnums = new Set([
    props("RecentItem").kind.enum,
    contract.paths["/api/v1/me/recent"].get.parameters.find(
      (parameter) => parameter.name === "kind",
    ).schema.enum,
  ]);
  assert.equal(
    storedKindEnums.filter((kinds) => recentKindEnums.has(kinds)).length,
    2,
  );
  for (const kinds of storedKindEnums)
    assert.deepEqual(
      recentKindEnums.has(kinds)
        ? guards.DOCUMENT_KINDS.filter(
            (kind) =>
              !["image", "story-template", "design-package"].includes(kind),
          )
        : [...guards.DOCUMENT_KINDS],
      kinds,
    );
  assert.ok(guards.DOCUMENT_KINDS.includes("doc"));
  assert.deepEqual([...guards.VISIBILITIES], props("Document").visibility.enum);
  assert.deepEqual([...guards.ACCESS_MODES], props("Folder").accessMode.enum);
  assert.deepEqual(
    [...guards.DIAGNOSTIC_SEVERITIES],
    props("Diagnostic").severity.enum,
  );
  assert.deepEqual(
    [...guards.DIAGNOSTIC_STAGES],
    props("Diagnostic").stage.enum,
  );
  assert.deepEqual([...guards.DIAGNOSTIC_CODES], props("Diagnostic").code.enum);
  const change = props("Compare").changes.items.properties;
  assert.deepEqual([...guards.CHANGE_KINDS], change.kind.enum);
  assert.deepEqual([...guards.CHANGE_TYPES], change.change.enum);
  assert.deepEqual(
    [...guards.SEMANTIC_STATUSES],
    props("Compare").semanticStatus.enum,
  );
  assert.deepEqual(
    [...guards.CAPABILITY_REASONS],
    props("Capability").reason.enum,
  );
});

test("guards pin each object's exact key set to the contract", () => {
  const cases = {
    Folder: folder(),
    Document: documentBody(),
    Revision: revision(),
    Compare: compare(),
    DeletedDocumentItem: deleted(),
  };
  // Optional members the server adds only on some reads (the Shared owner label,
  // the fixed area folder's slot and the revision author display); the fixtures
  // stay at the required set.
  const optional = {
    Folder: [
      "ownerDisplay",
      "slot",
      "createdAt",
      "updatedAt",
      "owner",
      "profile",
      // DG-256: a product folder's product (RS-22 §5).
      "product",
      // DG-300: the caller's placement of a Shared item.
      "sharedPlacement",
      // DG-319: the item's tags.
      "tags",
      // DG-508: the sharing summary, for whoever may change its sharing.
      "sharing",
      // DG-611-c: the item's design (folder and document list responses).
      "design",
    ],
    Document: [
      "publishedAs",
      "parentDocumentId",
      // DG-587: the place of a table among the tables it belongs with.
      "position",
      // DG-629: the publication a copied design draft came from (its single read).
      "copiedFromPublicationId",
      // DG-557: the publication a document made from a template was copied from.
      "templatePublicationId",
      // DG-593: why a chart created or moved to the library in Public stayed a draft.
      "stayedDraft",
      // DG-610: the brand mode on the single read of a story, document or diagram.
      "brand",
      "createdAt",
      "updatedAt",
      "owner",
      "canEdit",
      // DG-301: the caller's placement of a single shared document.
      "sharedPlacement",
      // DG-319: the item's tags.
      "tags",
      // DG-508: the sharing summary, for whoever may change its sharing.
      "sharing",
      // DG-611-c: the item's design (folder and document list responses).
      "design",
    ],
    Revision: [
      "author",
      "highestRetiredIds",
      "convertedCharts",
      "namesWritten",
      // DG-593: why a chart saved in Public stayed a draft.
      "stayedDraft",
    ],
    DeletedDocumentItem: ["updatedAt"],
    PublishedDocumentItem: ["createdAt", "updatedAt", "tags"],
    SearchHit: [
      "tags",
      // DG-480: the ranked search's hit fields (RS-38 contract 3).
      "tier",
      "updatedAt",
      "createdAt",
      "owner",
      "state",
      "missing",
      "parts",
      "more",
    ],
  };
  // The guards accept exactly these optional members, no more and no fewer.
  assert.deepEqual(
    Object.fromEntries(
      Object.entries(guards.PLANNED_OPTIONAL).map(([k, v]) => [k, [...v]]),
    ),
    optional,
  );
  for (const [name, body] of Object.entries(cases)) {
    assert.deepEqual(
      [...Object.keys(body), ...(optional[name] ?? [])].sort(),
      Object.keys(schemas[name].properties).sort(),
      name,
    );
    assert.deepEqual(
      [...schemas[name].required].sort(),
      Object.keys(body).sort(),
      name,
    );
  }
});

test("DG-153: guards accept item times and owners, and older responses without them", () => {
  const times = {
    createdAt: "2026-10-01T09:00:00.000Z",
    updatedAt: "2026-10-02T10:30:00.000Z",
  };
  const owner = { id: uuid(9), displayName: "Dana Example" };
  const publishedItem = (extra = {}) => ({
    id: uuid(1),
    folderId: uuid(2),
    title: "Published",
    kind: "diagram",
    owner,
    publicationId: uuid(3),
    publicationNumber: 1,
    publishedAt: "2026-10-03T10:00:00.000Z",
    displayMetadataStatus: "recorded",
    ...extra,
  });
  const cases = [
    ["Folder", folder, guards.parseFolder, { ...times, owner }],
    ["Document", documentBody, guards.parseDocument, { ...times, owner }],
    [
      "DeletedDocumentItem",
      deleted,
      guards.parseDeletedDocument,
      {
        updatedAt: times.updatedAt,
      },
    ],
    [
      "PublishedDocumentItem",
      publishedItem,
      guards.parsePublishedDocumentItem,
      times,
    ],
  ];
  for (const [name, make, guard, extra] of cases) {
    // An older server sends none of the new fields: still accepted as is.
    const old = make();
    for (const key of Object.keys(extra)) assert.ok(!(key in old), name);
    assert.deepEqual(valid(name, old, guard), old, name);
    // A schema 31 server sends them: kept exactly.
    const body = { ...make(), ...extra };
    assert.deepEqual(valid(name, body, guard), body, name);
    // Malformed values are refused by the schema and the guard alike.
    for (const key of Object.keys(extra)) {
      const bad = key === "owner" ? { id: uuid(9) } : "yesterday";
      refused(name, { ...body, [key]: bad }, guard);
    }
  }
});

const ETAG = '"doc-4"';

test("reads build exact queries, validate bodies and require an ETag where tagged", async () => {
  const f = folder();
  const d = documentBody();
  const { fetcher, calls } = scriptedFetch({
    "GET /api/v1/folders?cursor=abc&limit=100": () =>
      respond(200, page([f], null)),
    [`GET /api/v1/documents?view=mine&folderId=${f.id}&limit=50`]: () =>
      respond(200, page([d], "n")),
    [`GET /api/v1/documents/${d.id}`]: () => respond(200, d, { ETag: ETAG }),
    [`GET /api/v1/documents/${uuid(77)}`]: () => respond(200, documentBody()),
  });
  const client = createManagedClient(fetcher);
  assert.deepEqual(
    await client.listFolders({ cursor: "abc", limit: 100 }),
    page([f]),
  );
  assert.deepEqual(
    await client.listDocuments({ view: "mine", folderId: f.id, limit: 50 }),
    page([d], "n"),
  );
  assert.deepEqual(await client.getDocument(d.id), { value: d, etag: ETAG });
  await assert.rejects(client.getDocument(uuid(77)), (error) => {
    assert.ok(error instanceof ManagedApiError);
    assert.equal(error.code, "invalid-response");
    return true;
  });
  assert.equal(calls[0].init.credentials, "same-origin");
  assert.equal(calls[0].init.cache, "no-store");
  // A malformed identifier is never sent.
  await assert.rejects(client.getDocument("../etc"), {
    code: "invalid-request",
  });
  assert.equal(calls.length, 4);
});

test("a CDN's weak ETag is read as its strong value and sent back strong", async () => {
  // Vercel, Cloudflare and CloudFront compress answers of about 1 KB and rewrite `"x"` to
  // `W/"x"`; the opaque value is still the server's strong tag of the uncompressed body.
  const d = documentBody();
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    [`GET /api/v1/documents/${d.id}`]: () =>
      respond(200, d, { ETag: `W/${ETAG}` }),
    [`DELETE /api/v1/documents/${d.id}`]: () =>
      respond(204, undefined, { ETag: 'W/"doc-6"' }),
  });
  const client = createManagedClient(fetcher);
  const read = await client.getDocument(d.id);
  assert.deepEqual(read, { value: d, etag: ETAG });
  await client.deleteDocument(d.id, read.etag);
  const write = calls.find((call) => call.key.startsWith("DELETE "));
  assert.equal(write.headers.get("If-Match"), ETAG);

  assert.equal(guards.parseResponseEtag(`W/${ETAG}`), ETAG);
  assert.equal(guards.parseResponseEtag(ETAG), ETAG);
  for (const bad of [null, "W/", 'W/W/"x"', 'w/"x"', "W/x", '"a b"'])
    assert.equal(guards.parseResponseEtag(bad), null, String(bad));
  // A value Atlas sends in If-Match stays strong only: a weak one is still refused.
  assert.equal(guards.parseEtag(`W/${ETAG}`), null);
});

test("an invalid body is refused as a whole", async () => {
  const { fetcher } = scriptedFetch({
    "GET /api/v1/folders": () =>
      respond(200, page([{ ...folder(), secret: "x" }])),
  });
  await assert.rejects(createManagedClient(fetcher).listFolders(), {
    code: "invalid-response",
  });
});

test("errors map the contract envelope; read-only grace pauses editing", async () => {
  const d = documentBody();
  const { fetcher } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    [`DELETE /api/v1/documents/${d.id}`]: () =>
      respond(503, errorBody("session-read-only")),
    "GET /api/v1/folders": () => respond(404, errorBody("not-found")),
    "GET /api/v1/deleted-documents": () => {
      throw new TypeError("Failed to fetch");
    },
  });
  const client = createManagedClient(fetcher);
  const paused = await client.deleteDocument(d.id, ETAG).catch((e) => e);
  assert.equal(paused.code, "session-read-only");
  assert.equal(paused.retryable, true);
  assert.equal(
    managedErrorMessage(paused),
    "Editing is paused, try again later.",
  );
  const missing = await client.listFolders().catch((e) => e);
  assert.equal(missing.status, 404);
  assert.match(managedErrorMessage(missing), /no longer have access/);
  const offline = await client.listDeleted().catch((e) => e);
  assert.equal(offline.code, "network");
  assert.equal(
    managedErrorMessage(
      new ManagedApiError(422, "validation-failed", "Title is too long."),
    ),
    "Title is too long.",
  );
  // Owner report 2026-10-21: the generic outage sentence hid what failed. A future code with no
  // server sentence names itself; with one (an envelope, which carries a request ID) it is shown.
  assert.equal(
    managedErrorMessage(new ManagedApiError(503, "some-future-code", "x")),
    "Atlas could not finish this request (some-future-code).",
  );
  const requestId = "0b9d3dc1-3827-4f7d-a5f2-cfd05b6c5858";
  assert.equal(
    managedErrorMessage(
      new ManagedApiError(
        403,
        "some-future-code",
        "Sign in again to look up colleagues.",
        requestId,
      ),
    ),
    "Sign in again to look up colleagues.",
  );
  // An outage the server named keeps its sentence and the request ID's first part.
  assert.equal(
    managedErrorMessage(
      new ManagedApiError(
        503,
        "service-unavailable",
        "Atlas could not reach the Microsoft directory. Try again in a moment.",
        requestId,
      ),
    ),
    "Atlas could not reach the Microsoft directory. Try again in a moment. Reference 0b9d3dc1.",
  );
  // The server's generic outage sentence adds nothing: Atlas's own, with the reference.
  assert.equal(
    managedErrorMessage(
      new ManagedApiError(
        503,
        "service-unavailable",
        "Managed services are unavailable.",
        requestId,
      ),
    ),
    `${MANAGED_ERROR_MESSAGES["service-unavailable"]} Reference 0b9d3dc1.`,
  );
  // A known code keeps Atlas's sentence, never the server's text.
  assert.equal(
    managedErrorMessage(
      new ManagedApiError(409, "conflict", "names Payroll", requestId),
    ),
    MANAGED_ERROR_MESSAGES.conflict,
  );
  // No envelope (a gateway answered): the HTTP status.
  assert.equal(
    managedErrorMessage(
      new ManagedApiError(502, "service-unavailable", "Bad Gateway"),
    ),
    "The Atlas service did not answer (HTTP 502). Try again in a moment.",
  );
  // A failure inside the page names itself.
  assert.equal(
    managedErrorMessage(new TypeError("items is not iterable")),
    "Atlas hit an unexpected problem: items is not iterable",
  );
  // DG-129: a 409 that says why (a catalog file another Public entry provides) keeps the
  // server's sentence; the plain one, and every other code, has none of its own.
  const taken =
    "Another Public catalog entry already provides this catalog file. Propose your change to that entry instead.";
  assert.equal(
    explainedConflict(new ManagedApiError(409, "conflict", taken)),
    taken,
  );
  assert.equal(
    explainedConflict(
      new ManagedApiError(
        409,
        "conflict",
        "Request conflicts with current state.",
      ),
    ),
    null,
  );
  assert.equal(
    explainedConflict(new ManagedApiError(412, "precondition-failed", taken)),
    null,
  );
  assert.equal(explainedConflict(new Error(taken)), null);
});

test("a refusal that names its rule keeps it and says what to do (DG-525)", async () => {
  const tooLong = {
    ...errorBody("invalid-request", "Invalid request."),
    rule: "title-too-long",
  };
  const proposed = {
    ...errorBody("conflict", "Request conflicts with current state."),
    rule: "revision-already-proposed",
  };
  // The contract's Error envelope carries the rule, and the guard keeps it.
  assert.equal(
    valid("Error", tooLong, guards.parseErrorBody).rule,
    "title-too-long",
  );
  assert.equal(
    valid("Error", proposed, guards.parseErrorBody).rule,
    "revision-already-proposed",
  );
  let answer = tooLong;
  const { fetcher } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    "POST /api/v1/proposals": () =>
      respond(answer === tooLong ? 400 : 409, answer),
  });
  const client = createManagedClient(fetcher);
  const input = {
    targetDocumentId: uuid(),
    submittedDocumentId: uuid(),
    submittedRevisionId: uuid(),
    expectedPublicationId: null,
    summary: "",
  };
  const refusedTitle = await client.submitProposal(input).catch((e) => e);
  assert.equal(refusedTitle.status, 400);
  assert.equal(refusedTitle.code, "invalid-request");
  assert.equal(refusedTitle.rule, "title-too-long");
  assert.equal(
    managedErrorMessage(refusedTitle),
    "This document's title is longer than Atlas allows (512 characters). Rename it, then propose it again.",
  );
  answer = proposed;
  const twice = await client.submitProposal(input).catch((e) => e);
  assert.equal(twice.code, "conflict");
  assert.equal(twice.rule, "revision-already-proposed");
  assert.equal(explainedConflict(twice), null);
  assert.match(managedErrorMessage(twice), /already waiting for review/);
  // DG-547: a packaged design is proposed with its package.
  answer = { ...proposed, rule: "design-package-member" };
  valid("Error", answer, guards.parseErrorBody);
  const packaged = await client.submitProposal(input).catch((e) => e);
  assert.equal(packaged.rule, "design-package-member");
  assert.match(managedErrorMessage(packaged), /Propose the theme package/);
  // An unknown rule falls back to its code's sentence.
  assert.equal(
    managedErrorMessage(
      new ManagedApiError(400, "invalid-request", "x", "req-1", [], "made-up"),
    ),
    MANAGED_ERROR_MESSAGES["invalid-request"],
  );
});

test("commands send the in-memory CSRF token and If-Match; the token is fetched once", async () => {
  const d = documentBody();
  const r = revision({ documentId: d.id, restoredFromRevisionId: uuid() });
  const t = deleted();
  let csrfCalls = 0;
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => {
      csrfCalls += 1;
      return respond(200, { token: CSRF });
    },
    [`POST /api/v1/documents/${d.id}/restore`]: () =>
      respond(201, r, { ETag: '"doc-5"' }),
    [`DELETE /api/v1/documents/${d.id}`]: () =>
      respond(204, undefined, { ETag: '"doc-6"' }),
    [`POST /api/v1/documents/${t.id}/restore-deleted`]: () =>
      respond(200, documentBody({ id: t.id }), { ETag: '"doc-7"' }),
  });
  const client = createManagedClient(fetcher);
  const restored = await client.restoreRevision(
    d.id,
    {
      revisionId: r.restoredFromRevisionId,
      expectedRevisionId: d.headRevisionId,
      summary: "Restored",
    },
    ETAG,
  );
  assert.deepEqual(restored, { value: r, etag: '"doc-5"' });
  await client.deleteDocument(d.id, ETAG);
  await client.restoreDeleted(t.id, '"tomb-1"');
  assert.equal(csrfCalls, 1);
  const writes = calls.filter((call) => call.key !== "GET /api/auth/csrf");
  for (const call of writes)
    assert.equal(call.headers.get("X-CSRF-Token"), CSRF);
  assert.equal(writes[0].headers.get("If-Match"), ETAG);
  assert.equal(writes[0].headers.get("Content-Type"), "application/json");
  const restoreBody = JSON.parse(writes[0].body);
  assert.equal(managedValidator("RestoreRequest")(restoreBody), true);
  assert.equal(writes[1].body, null);
  assert.equal(writes[2].headers.get("If-Match"), '"tomb-1"');
  assert.equal(writes[2].body, "{}");
  assert.equal(
    managedValidator("RestoreDeletedRequest")(JSON.parse(writes[2].body)),
    true,
  );
  // A weak or malformed ETag is never sent.
  await assert.rejects(client.deleteDocument(d.id, 'W/"x"'), {
    code: "precondition-required",
  });
});

test("a csrf-invalid refusal refetches the token and retries once", async () => {
  const d = documentBody();
  const tokens = ["a".repeat(40), "b".repeat(40)];
  let deletes = 0;
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: tokens.shift() }),
    [`DELETE /api/v1/documents/${d.id}`]: ({ headers }) => {
      deletes += 1;
      return headers.get("X-CSRF-Token") === "b".repeat(40)
        ? respond(204)
        : respond(403, errorBody("csrf-invalid"));
    },
  });
  await createManagedClient(fetcher).deleteDocument(d.id, ETAG);
  assert.equal(deletes, 2);
  assert.equal(calls.filter((c) => c.key === "GET /api/auth/csrf").length, 2);
});

test("create bodies match the contract request schemas", async () => {
  const parent = folder();
  const created = documentBody({ folderId: parent.id });
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    "POST /api/v1/documents": () => respond(201, created),
    "POST /api/v1/folders": () => respond(201, folder({ parentId: parent.id })),
  });
  const client = createManagedClient(fetcher);
  const { starterYaml } = await load("src/managed/navigation.tsx");
  await client.createDocument({
    folderId: parent.id,
    title: "New “one”",
    kind: "diagram",
    yaml: starterYaml("New “one”"),
    schemaVersion: "1",
    dependencySelections: [],
  });
  const created2 = await readyPersonalArea(client, parent).createFolder(
    parent.id,
    "Drafts",
  );
  assert.equal(created2.parentId, parent.id);
  const [doc, dir] = calls.filter((c) => c.key.startsWith("POST"));
  assert.equal(managedValidator("CreateDocument")(JSON.parse(doc.body)), true);
  // A Personal subfolder names no owner: the server defaults it to the caller (with the
  // matching folder-owner grant), so the browser needs no directory object ID. The
  // contract makes `owners` optional for exactly that case.
  const body = JSON.parse(dir.body);
  assert.deepEqual(body, {
    parentId: parent.id,
    name: "Drafts",
    accessMode: "inherited",
    grants: [],
  });
  assert.deepEqual(personalFolderInput(parent.id, "Drafts"), body);
  const validate = managedValidator("CreateFolder");
  assert.equal(validate(body), true);
  assert.equal(
    validate({
      ...body,
      owners: [{ type: "user", tenantId: uuid(), objectId: OTHER }],
    }),
    true,
  );
});

test("the interim source never reports a ready Personal area", async () => {
  const { fetcher, calls } = scriptedFetch({});
  const source = interimAreaSource(createManagedClient(fetcher));
  assert.deepEqual(await source.personal(), { status: "unavailable" });
  assert.equal(calls.length, 0);
});

test("the interim area source: Personal unavailable, Shared from the folder list", async () => {
  const top = folder({ name: "Team" });
  const child = folder({ parentId: top.id, name: "Child" });
  const orphan = folder({ parentId: uuid(), name: "Shared with me" });
  const { fetcher, calls } = scriptedFetch({
    "GET /api/v1/folders?limit=100": () =>
      respond(200, page([top, child, orphan], "p2")),
  });
  const source = interimAreaSource(createManagedClient(fetcher));
  assert.deepEqual(await source.personal(), { status: "unavailable" });
  const first = await source.sharedFolders(null);
  assert.equal(calls.length, 1);
  assert.deepEqual(
    topFolders(first.items).map((f) => f.name),
    ["Team", "Shared with me"],
  );
  assert.deepEqual(
    childFolders(first.items, top.id).map((f) => f.name),
    ["Child"],
  );
});

test("the navigation store pages folders and merges both document views", async () => {
  const f = folder();
  const a = documentBody({ folderId: f.id, title: "A" });
  const b = documentBody({ folderId: f.id, title: "B", visibility: "private" });
  const c = documentBody({ folderId: f.id, title: "C" });
  const q = (view, cursor) =>
    `GET /api/v1/documents?view=${view}&folderId=${f.id}${cursor ? `&cursor=${cursor}` : ""}&limit=50`;
  const { fetcher, calls } = scriptedFetch({
    "GET /api/v1/folders?limit=100": () => respond(200, page([f], "more")),
    "GET /api/v1/folders?cursor=more&limit=100": () =>
      respond(200, page([f, folder({ name: "Two" })])),
    [q("shared-drafts")]: () => respond(200, page([a], "s2")),
    [q("mine")]: () => respond(200, page([b, a])),
    [q("shared-drafts", "s2")]: () => respond(200, page([c])),
    [`GET /api/v1/library?folderId=${f.id}&limit=100`]: () =>
      respond(200, page([])),
  });
  {
    // The interim source: these cases pin the folder-list fallback.
    const client = createManagedClient(fetcher);
    store.configureManaged({ client, source: interimAreaSource(client) });
  }
  await store.managedNavActions.loadShared();
  assert.equal(store.managedNavStore.get().shared.cursor, "more");
  await store.managedNavActions.loadShared(true);
  const shared = store.managedNavStore.get().shared;
  assert.deepEqual(
    shared.folders.map((x) => x.name),
    [f.name, "Two"],
  );
  assert.equal(shared.cursor, null);

  store.managedNavActions.toggle(f.id, true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  let docs = store.managedNavStore.get().documents[f.id];
  assert.equal(docs.status, "ready");
  assert.deepEqual(
    docs.items.map((d) => d.title),
    ["A", "B"],
  );
  assert.equal(store.hasMoreDocuments(docs), true);
  await store.managedNavActions.loadDocuments(f.id, true);
  docs = store.managedNavStore.get().documents[f.id];
  assert.deepEqual(
    docs.items.map((d) => d.title),
    ["A", "B", "C"],
  );
  assert.equal(store.hasMoreDocuments(docs), false);
  // The exhausted `mine` view is not requested again.
  assert.equal(calls.filter((call) => call.key === q("mine")).length, 1);
  store.managedNavActions.forgetDocument(b.id);
  assert.deepEqual(
    store.managedNavStore.get().documents[f.id].items.map((d) => d.title),
    ["A", "C"],
  );
});

test("a refused folder cursor restarts the Shared listing", async () => {
  const { fetcher } = scriptedFetch({
    "GET /api/v1/folders?limit=100": () =>
      respond(200, page([folder()], "stale")),
    "GET /api/v1/folders?cursor=stale&limit=100": () =>
      respond(400, errorBody("invalid-cursor")),
  });
  {
    // The interim source: these cases pin the folder-list fallback.
    const client = createManagedClient(fetcher);
    store.configureManaged({ client, source: interimAreaSource(client) });
  }
  await store.managedNavActions.loadShared();
  await store.managedNavActions.loadShared(true);
  const shared = store.managedNavStore.get().shared;
  assert.equal(shared.status, "error");
  assert.equal(shared.cursor, undefined);
  assert.match(shared.error, /from the start/);
});

test("before the gate sets the hosted routes, hand-typed #m/ links are Home", () => {
  const id = uuid(0xabcdef);
  setManagedRoutes(false);
  assert.equal(parseRoute(`#m/doc/${id}`).kind, "home");
  assert.equal(parseRoute("#m/trash").kind, "home");
});

test("managed routes parse and round-trip; other hashes are unchanged", () => {
  const id = uuid(0xabcdef);
  setManagedRoutes(true);
  // 2026-10-06: a managed document is a document route with its reserved path, so it gets
  // the same workspace, bar, tabs, presenting and stories as a workspace file.
  const path = `atlas:managed:${id}`;
  assert.deepEqual(parseRoute(`#m/doc/${id}`), { kind: "doc", path });
  assert.equal(toHash({ kind: "doc", path }), `#m/doc/${id}`);
  assert.deepEqual(parseRoute("#m/trash"), { kind: "managed", view: "trash" });
  // `{ view: "document" }` stays a shorthand that `toHash` accepts.
  assert.equal(
    toHash({ kind: "managed", view: "document", id }),
    `#m/doc/${id}`,
  );
  // Present, a story step, the visual lens and a drill-in chain ride along and round-trip.
  const flagged = {
    kind: "doc",
    path,
    into: ["edge", "core"],
    present: true,
    step: 2,
    lens: "visual",
  };
  assert.equal(
    toHash(flagged),
    `#m/doc/${id}&into=edge.core&present&step=2&lens=visual`,
  );
  assert.deepEqual(parseRoute(toHash(flagged)), flagged);
  // The reserved path is never reachable as a hand-written workspace route.
  assert.equal(parseRoute(`#d/${encodeURIComponent(path)}`).kind, "home");
  assert.equal(parseRoute(`#d/${path}`).kind, "home");
  // Leaving presentation keeps the document.
  assert.equal(
    editingHash(`#m/doc/${id}&present&step=2`),
    `m/doc/${id}&step=2`,
  );
  assert.equal(toHash({ kind: "managed", view: "trash" }), "#m/trash");
  // Not a canonical lowercase UUID: Home, exactly as before this route existed.
  assert.equal(parseRoute("#m/doc/NOT-AN-ID").kind, "home");
  assert.equal(parseRoute(`#m/doc/${id.toUpperCase()}`).kind, "home");
  assert.equal(parseRoute("#m").kind, "home");
  setManagedRoutes(false);
});

test("DG-146: a research bundle's part and chapter ride the document address", () => {
  const id = uuid(0xabcdef);
  setManagedRoutes(true);
  const path = `atlas:managed:${id}`;
  const roundTrip = (hash, route) => {
    assert.deepEqual(parseRoute(hash), route, hash);
    assert.equal(toHash(route), hash);
  };
  // A part, a part and its chapter, a topic chapter, a nested path.
  roundTrip(`#m/doc/${id}&part=notes/interviews`, {
    kind: "doc",
    path,
    part: "notes/interviews",
  });
  roundTrip(`#m/doc/${id}&part=notes/interviews/section:findings`, {
    kind: "doc",
    path,
    part: "notes/interviews",
    section: "findings",
  });
  roundTrip(`#m/doc/${id}&section=scope`, {
    kind: "doc",
    path,
    section: "scope",
  });
  roundTrip(`#m/doc/${id}&part=sources/2026/q3/survey.md`, {
    kind: "doc",
    path,
    part: "sources/2026/q3/survey.md",
  });
  // Present, a story step and the lens are unaffected and keep their place.
  roundTrip(`#m/doc/${id}&present&step=2&part=outputs/report/section:a-1`, {
    kind: "doc",
    path,
    present: true,
    step: 2,
    part: "outputs/report",
    section: "a-1",
  });
  assert.deepEqual(parseRoute(`#m/doc/${id}&part=notes/a&step=3&present`), {
    kind: "doc",
    path,
    present: true,
    step: 3,
    part: "notes/a",
  });
  // Malformed values name nothing: the page shows the topic and nothing else changes.
  for (const bad of [
    "part=",
    "part=../notes",
    "part=drafts/a",
    "part=notes//a",
    "part=notes/a/section:",
    "part=notes/a/section:Bad",
    "part=%E0%A4%A",
    "section=",
    "section=1st",
    "section=has%20space",
    `section=${"a".repeat(65)}`,
  ])
    assert.deepEqual(
      parseRoute(`#m/doc/${id}&${bad}&step=1`),
      { kind: "doc", path, step: 1 },
      bad,
    );
  // A value nobody could link to is never written.
  assert.equal(toHash({ kind: "doc", path, part: "../x" }), `#m/doc/${id}`);
  assert.equal(
    toHash({ kind: "doc", path, part: "notes/a", section: "Bad Id" }),
    `#m/doc/${id}`,
  );
  // A workspace document's route never carries a part.
  assert.equal(parseRoute("#d/plain.yaml&part=notes/a").part, undefined);
  // The page reads its own place and writes a pick, keeping the other params.
  const shown = parseRoute(`#m/doc/${id}&step=2&part=notes/a/section:b`);
  assert.deepEqual(bundlePlaceOf(shown, path), {
    part: "notes/a",
    section: "b",
  });
  assert.deepEqual(bundlePlaceOf(shown, `atlas:managed:${uuid(7)}`), {});
  assert.equal(
    toHash(withBundlePlace(shown, path, { part: "outputs/r" })),
    `#m/doc/${id}&step=2&part=outputs/r`,
  );
  assert.equal(
    toHash(withBundlePlace(shown, path, { section: "scope" })),
    `#m/doc/${id}&step=2&section=scope`,
  );
  assert.equal(toHash(withBundlePlace(shown, path, {})), `#m/doc/${id}&step=2`);
  assert.equal(
    toHash(withBundlePlace({ kind: "home" }, path, { part: "notes/a" })),
    `#m/doc/${id}&part=notes/a`,
  );
  setManagedRoutes(false);
});

test("documents: a refused cursor clears the folder and the retry restarts from page one", async () => {
  const f = folder();
  const a = documentBody({ folderId: f.id, title: "A" });
  const q = (view, cursor) =>
    `GET /api/v1/documents?view=${view}&folderId=${f.id}${cursor ? `&cursor=${cursor}` : ""}&limit=50`;
  let refuse = true;
  const { fetcher, calls } = scriptedFetch({
    [q("shared-drafts")]: () => respond(200, page([a], "stale")),
    [q("mine")]: () => respond(200, page([])),
    [q("shared-drafts", "stale")]: () =>
      refuse
        ? respond(400, errorBody("invalid-cursor"))
        : respond(500, errorBody("service-unavailable")),
    [`GET /api/v1/library?folderId=${f.id}&limit=100`]: () =>
      respond(200, page([])),
  });
  {
    // The interim source: these cases pin the folder-list fallback.
    const client = createManagedClient(fetcher);
    store.configureManaged({ client, source: interimAreaSource(client) });
  }
  await store.managedNavActions.loadDocuments(f.id);
  await store.managedNavActions.loadDocuments(f.id, true);
  let docs = store.managedNavStore.get().documents[f.id];
  assert.equal(docs.status, "error");
  assert.match(docs.error, /from the start/);
  assert.deepEqual(docs.items, []);
  assert.deepEqual(docs.cursors, {
    mine: undefined,
    "shared-drafts": undefined,
    library: undefined,
  });
  const before = calls.length;
  store.managedNavActions.retryDocuments(f.id);
  await new Promise((resolve) => setTimeout(resolve, 0));
  const retried = calls
    .slice(before)
    .map((c) => c.key)
    .sort();
  // Each folder asks its own library page (no shared page cache), so the retry asks it too.
  assert.deepEqual(
    retried,
    [
      q("mine"),
      q("shared-drafts"),
      `GET /api/v1/library?folderId=${f.id}&limit=100`,
    ].sort(),
  );
  docs = store.managedNavStore.get().documents[f.id];
  assert.deepEqual(
    docs.items.map((d) => d.title),
    ["A"],
  );
  // Any other failure on a later page keeps the items and continues with the same cursor.
  refuse = false;
  await store.managedNavActions.loadDocuments(f.id, true);
  docs = store.managedNavStore.get().documents[f.id];
  assert.equal(docs.status, "error");
  assert.deepEqual(
    docs.items.map((d) => d.title),
    ["A"],
  );
  const continued = calls.length;
  store.managedNavActions.retryDocuments(f.id);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(
    calls.slice(continued).map((c) => c.key),
    [q("shared-drafts", "stale")],
  );
});

/** History and Trash share the pager: drive it with each one's real client call. */
for (const [name, path, item, fetchPage] of [
  [
    "history",
    (cursor) =>
      `GET /api/v1/documents/${uuid(4242)}/revisions${cursor ? `?cursor=${cursor}&limit=20` : "?limit=20"}`,
    () => revision({ documentId: uuid(4242) }),
    (client) => (cursor, signal) =>
      client.listRevisions(uuid(4242), { cursor, limit: 20, signal }),
  ],
  [
    "trash",
    (cursor) =>
      `GET /api/v1/deleted-documents${cursor ? `?cursor=${cursor}&limit=50` : "?limit=50"}`,
    () => deleted(),
    (client) => (cursor, signal) =>
      client.listDeleted({ cursor, limit: 50, signal }),
  ],
]) {
  test(`${name}: a refused cursor clears the list and the retry restarts from page one`, async () => {
    const first = item();
    const second = item();
    let mode = "refuse";
    const { fetcher, calls } = scriptedFetch({
      [path(null)]: () => respond(200, page([first], "stale")),
      [path("stale")]: () =>
        mode === "refuse"
          ? respond(400, errorBody("invalid-cursor"))
          : mode === "fail"
            ? respond(503, errorBody("service-unavailable"))
            : respond(200, page([second])),
    });
    const pager = createPager(fetchPage(createManagedClient(fetcher)));
    await pager.load();
    assert.deepEqual(pager.store.get().items, [first]);
    await pager.load(true);
    let state = pager.store.get();
    assert.equal(state.status, "error");
    assert.deepEqual(state.items, []);
    assert.equal(state.cursor, undefined);
    const before = calls.length;
    await pager.retry();
    assert.deepEqual(
      calls.slice(before).map((c) => c.key),
      [path(null)],
    );
    assert.deepEqual(pager.store.get().items, [first]);
    // Another failure keeps the page and its cursor; the retry continues from it.
    mode = "fail";
    await pager.load(true);
    state = pager.store.get();
    assert.equal(state.status, "error");
    assert.equal(state.cursor, "stale");
    mode = "ok";
    const again = calls.length;
    await pager.retry();
    assert.deepEqual(
      calls.slice(again).map((c) => c.key),
      [path("stale")],
    );
    assert.deepEqual(pager.store.get().items, [first, second]);
    assert.equal(pager.store.get().cursor, null);
    pager.remove(first.id);
    assert.deepEqual(pager.store.get().items, [second]);
  });
}

test("pager: an empty page that continues is reported, never counted", async () => {
  const { fetcher } = scriptedFetch({
    "GET /api/v1/deleted-documents?limit=50": () =>
      respond(200, page([], "budget")),
  });
  const client = createManagedClient(fetcher);
  const pager = createPager((cursor, signal) =>
    client.listDeleted({ cursor, limit: 50, signal }),
  );
  await pager.load();
  const state = pager.store.get();
  assert.equal(state.emptyContinuation, true);
  assert.equal(state.cursor, "budget");
});

test("createCopy sends the contract CreateCopy body and guards the Copy answer", async () => {
  const source = uuid();
  const copy = {
    id: uuid(),
    documentId: uuid(),
    authorId: uuid(),
    lineage: {
      sourceDocumentId: uuid(),
      sourcePublicationId: source,
      sourceRevisionId: uuid(),
    },
  };
  assert.equal(managedValidator("Copy")(copy), true);
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    "POST /api/v1/copies": () => respond(201, copy),
  });
  const answer = await createManagedClient(fetcher).createCopy({
    sourcePublicationId: source,
  });
  assert.deepEqual(answer, copy);
  const body = JSON.parse(
    calls.find((c) => c.key === "POST /api/v1/copies").body,
  );
  assert.deepEqual(body, { sourcePublicationId: source });
  assert.equal(managedValidator("CreateCopy")(body), true);
  assert.throws(() => guards.parseCopy({ ...copy, extra: 1 }));
  assert.throws(() => guards.parseCopy({ ...copy, lineage: null }));
  assert.throws(() => guards.parseCopy({ ...copy, documentId: "nope" }));
});

test("Make a copy is offered for published documents the session may copy", async () => {
  const { canMakeCopy, copyUnavailable, copySourceGone, COPY_LABELS } =
    await load("src/managed/copy-document.ts");
  assert.equal(COPY_LABELS.made("Plan (copy)"), "Copy made: Plan (copy)");
  const allowed = { capabilities: {} };
  const denied = { capabilities: { "copy.create": { allowed: false } } };
  assert.equal(canMakeCopy(allowed, { publicationId: uuid() }), true);
  assert.equal(canMakeCopy(allowed, { publicationId: null }), false);
  assert.equal(canMakeCopy(denied, { publicationId: uuid() }), false);
  assert.equal(canMakeCopy(null, { publicationId: uuid() }), false);
  // DG-542: a whiteboard is copied as its copier reads it, published or not.
  const board = { id: uuid(), kind: "whiteboard", publicationId: null };
  assert.equal(canMakeCopy(allowed, board), true);
  assert.equal(canMakeCopy(denied, board), false);
  assert.equal(canMakeCopy(allowed, { ...board, kind: "diagram" }), false);
  // DG-588: a copy does not take a workbook's tables along yet.
  const published = { id: uuid(), publicationId: uuid() };
  assert.equal(canMakeCopy(allowed, { ...published, kind: "table" }), true);
  assert.equal(canMakeCopy(allowed, { ...published, kind: "workbook" }), false);
  for (const status of [401, 503])
    assert.equal(copyUnavailable(new ManagedApiError(status, "x", "x")), true);
  // 404 on a current server: the source is gone, not the route.
  assert.equal(copyUnavailable(new ManagedApiError(404, "x", "x")), false);
  assert.equal(copySourceGone(new ManagedApiError(404, "x", "x")), true);
  assert.equal(copySourceGone(new ManagedApiError(401, "x", "x")), false);
  assert.match(COPY_LABELS.gone, /no longer available to copy/);
  assert.equal(
    copyUnavailable(new ManagedApiError(409, "conflict", "x")),
    false,
  );
  assert.equal(copyUnavailable(new Error("x")), false);
});

test("DG-574: a chart of a document, its local copy and its move send the contract's bodies", async () => {
  const { createChartAsset } = await load(
    "src/managed/charts/chart-insert-dialog.tsx",
  );
  const parentDocumentId = uuid();
  const folderId = uuid();
  const revisionId = uuid();
  const chart = documentBody({ kind: "chart", parentDocumentId });
  const { parentDocumentId: _parent, ...moved } = chart;
  const local = `POST /api/v1/documents/${chart.id}/local-copy`;
  const library = `POST /api/v1/documents/${chart.id}/move-to-library`;
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    "POST /api/v1/documents": () => respond(201, chart),
    [local]: () => respond(201, chart),
    [library]: () => respond(200, moved, { ETag: '"doc-2"' }),
  });
  const client = createManagedClient(fetcher);
  const sent = (key) => JSON.parse(calls.findLast((c) => c.key === key).body);
  const made = { folderId, name: "Revenue", text: "chart: 1\n" };

  assert.equal(
    await createChartAsset(client, { ...made, parentId: parentDocumentId }),
    chart.id,
  );
  const owned = sent("POST /api/v1/documents");
  assert.equal(owned.parentDocumentId, parentDocumentId);
  assert.ok(!("folderId" in owned), "it takes its parent's folder");
  assert.equal(managedValidator("CreateDocument")(owned), true);
  await createChartAsset(client, made);
  const plain = sent("POST /api/v1/documents");
  assert.equal(plain.folderId, folderId);
  assert.ok(!("parentDocumentId" in plain));

  const copy = await client.makeLocalCopy(chart.id, {
    parentDocumentId,
    revisionId,
  });
  assert.equal(copy.parentDocumentId, parentDocumentId);
  assert.equal(managedValidator("MakeLocalCopy")(sent(local)), true);

  const answer = await client.moveToLibrary(chart.id, '"doc-1"');
  assert.equal(answer.etag, '"doc-2"');
  assert.equal(answer.value.parentDocumentId, undefined);
  assert.equal(managedValidator("MoveToLibrary")(sent(library)), true);
});

test("DG-574: a chart of a document is not published, moved, trashed or copied on its own", async () => {
  const { documentPermissions } = await load(
    "src/managed/document-permissions.ts",
  );
  const session = { capabilities: {} };
  const library = documentBody({ kind: "chart", publicationId: uuid() });
  const owned = { ...library, parentDocumentId: uuid() };
  const own = { submit: false, publish: false, move: false, delete: false };
  for (const source of ["head", "published"])
    assert.deepEqual(documentPermissions(session, owned, source), {
      ...documentPermissions(session, library, source),
      ...own,
      copy: false,
    });
  assert.equal(documentPermissions(session, library).copy, true);
});

test("DG-611-c: the guards accept folder counts, chosen usage and list item designs, and refuse malformed ones", () => {
  // Folder counts: optional to the contract since DG-611-c F-a2 (only GET with
  // ?include=counts answers them) and to the guard.
  const counted = {
    folderId: uuid(),
    own: null,
    nearest: null,
    counts: { follow: 3, own: 0, complete: false },
  };
  assert.equal(managedValidator("FolderDesignSystem")(counted), true);
  assert.deepEqual(guards.parseFolderDesignSystem(counted), counted);
  const { counts: _counts, ...uncounted } = counted;
  assert.equal(managedValidator("FolderDesignSystem")(uncounted), true);
  assert.deepEqual(guards.parseFolderDesignSystem(uncounted), uncounted);
  assert.throws(() =>
    guards.parseFolderDesignSystem({
      ...counted,
      counts: { follow: 3, own: 0 },
    }),
  );
  assert.throws(() =>
    guards.parseFolderDesignSystem({
      ...counted,
      counts: { follow: -1, own: 0, complete: true },
    }),
  );
  // Folder and document list items carry their design.
  for (const design of [
    { packageId: uuid(), inherited: true },
    { packageId: null, inherited: false },
    null,
  ]) {
    const body = folder({ design });
    assert.equal(managedValidator("Folder")(body), true);
    assert.deepEqual(guards.parseFolder(body).design, design);
  }
  assert.throws(() =>
    guards.parseFolder(folder({ design: { packageId: uuid() } })),
  );
  for (const design of [
    { name: "Brand", chosen: true },
    { name: null, chosen: false },
    null,
  ]) {
    const body = documentBody({ design });
    assert.equal(managedValidator("Document")(body), true);
    assert.deepEqual(guards.parseDocument(body).design, design);
  }
  assert.throws(() =>
    guards.parseDocument(documentBody({ design: { name: "", chosen: true } })),
  );
  assert.throws(() =>
    guards.parseDocument(
      documentBody({ design: { name: "Brand", chosen: true, extra: 1 } }),
    ),
  );
});

test("DG-611: the document parser accepts a design with and without its source, as the contract does", () => {
  const named = { id: uuid(), name: "Brand" };
  for (const source of [
    undefined,
    { step: "own", folder: null },
    { step: "folder", folder: named },
    { step: "folder", folder: null },
    { step: "default", folder: null },
    { step: "as-approved", folder: null },
  ]) {
    const design = { name: "Brand", chosen: false, ...(source && { source }) };
    const body = documentBody({ design });
    assert.equal(managedValidator("Document")(body), true, source?.step);
    assert.deepEqual(guards.parseDocument(body).design, design);
  }
  for (const source of [
    null,
    { step: "folder" },
    { step: "inherited", folder: null },
    { step: "folder", folder: { id: uuid() } },
    { step: "folder", folder: named, packageId: uuid() },
  ]) {
    const body = documentBody({
      design: { name: "Brand", chosen: false, source },
    });
    assert.equal(managedValidator("Document")(body), false);
    assert.throws(() => guards.parseDocument(body), JSON.stringify(source));
  }
});

test("DG-611: the folder design-system parser accepts the contract body and refuses a missing nearest", () => {
  const body = {
    folderId: uuid(),
    own: { packageId: uuid(), setBy: uuid(), setAt: "2026-12-19T12:00:00Z" },
    nearest: { packageId: uuid(), folderId: uuid(), inherited: true },
    // DG-611-c: the folder's counts, in the body of a GET with ?include=counts.
    counts: { follow: 2, own: 1, complete: true },
  };
  assert.equal(managedValidator("FolderDesignSystem")(body), true);
  assert.deepEqual(guards.parseFolderDesignSystem(body), body);
  const unset = { folderId: body.folderId, own: null, nearest: null };
  assert.deepEqual(guards.parseFolderDesignSystem(unset), unset);
  const { nearest: _gone, ...missing } = body;
  assert.equal(managedValidator("FolderDesignSystem")(missing), false);
  assert.throws(() => guards.parseFolderDesignSystem(missing));
  assert.throws(() =>
    guards.parseFolderDesignSystem({
      ...body,
      nearest: { packageId: null, folderId: null },
    }),
  );
});

test("DG-611-d: the folder design-system read asks for counts only when told to", async () => {
  const fid = uuid(11);
  const body = { folderId: fid, own: null, nearest: null };
  const plain = `GET /api/v1/folders/${fid}/design-system`;
  const { fetcher, calls } = scriptedFetch({
    [plain]: () => respond(200, body),
    [`${plain}?include=counts`]: () =>
      respond(200, { ...body, counts: { follow: 1, own: 0, complete: true } }),
  });
  const client = createManagedClient(fetcher);
  assert.equal((await client.getFolderDesignSystem(fid)).counts, undefined);
  assert.deepEqual(
    (await client.getFolderDesignSystem(fid, undefined, true)).counts,
    { follow: 1, own: 0, complete: true },
  );
  assert.deepEqual(
    calls.map((call) => call.key.includes("include=counts")),
    [false, true],
  );
});

test("DG-611-d: Start from sends basedOn for an official system and folderId for a copy", async () => {
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    "POST /api/v1/design-drafts": () => respond(500, errorBody("internal")),
  });
  const client = createManagedClient(fetcher);
  const named = { name: "acme", label: "Acme" };
  const send = (input) => client.createDesignDraft(input).catch(() => null);
  await send({ newPackage: named, folderId: uuid(1), basedOn: uuid(2) });
  await send({ newPackage: named, folderId: uuid(1) });
  await send({ packageId: uuid(3), asNew: named, folderId: uuid(1) });
  const bodies = calls
    .filter((call) => call.key === "POST /api/v1/design-drafts")
    .map((call) => JSON.parse(call.body));
  assert.equal(bodies.length, 3);
  assert.equal(bodies[0].basedOn, uuid(2));
  assert.equal("basedOn" in bodies[1], false);
  assert.equal(bodies[2].folderId, uuid(1));
  assert.equal(bodies[2].packageId, uuid(3));
});
