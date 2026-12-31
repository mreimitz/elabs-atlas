/**
 * DG-144 step 1: the hosted MCP document tools (document_read and, since
 * DG-331, the find facade that replaced reference_search) over fake route
 * adapters. Input checks, result shapes,
 * want filters, paging, part-list bounds, directives that parse back with
 * the document grammar, and the wiring (offered only with `references`,
 * mcpAdapter refusing an incomplete `references` adapter). No network, no
 * DB; the permission parity runs against PostgreSQL in
 * scripts/integration/managed-mcp-documents.test.mjs.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createCursorCodec,
  createCursorPagination,
} from "../../server/managed/cursors.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { mcpAdapter } from "../../server/managed/routes/mcp.mjs";
import {
  classifyMessage,
  createMcpProtocol,
} from "../../server/managed/mcp/protocol.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import {
  LABEL_MAX,
  PARTS_LIMIT,
  SEARCH_LIMIT,
  SEARCH_MAX_LIMIT,
  imageMarkdown,
} from "../../server/managed/mcp/document-tools.mjs";
import { parseDocumentBody } from "../../server/managed/document-references.mjs";
import { documentImageReferences } from "../../server/managed/document-assets.mjs";
import { REFERENCE_MESSAGES } from "../../server/managed/document-pins.mjs";
import { IMAGE_HINT, IMAGE_REFUSAL } from "../../server/managed/mcp/errors.mjs";
import { readFileSync } from "node:fs";

const TENANT = "11111111-1111-4111-8111-111111111111";
const ORIGIN = "https://atlas.example.test";
const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ETAG = `"${"a".repeat(43)}"`;
const FOLDER = ID(1);
const NOTE = ID(2); // a Markdown document
const DIAGRAM = ID(3);
const COMPONENT = ID(4);
const HIDDEN = ID(5); // exists, but this person may not read it
const PUBLISHED_ONLY = ID(6); // a diagram readable only as a publication
const IMAGE = "abcdef01-2345-4678-89ab-cdef01234567";

const actorFor = (id, now = Date.now()) => ({
  id,
  tenantId: TENANT,
  objectId: ID(900),
  sessionId: ID(901),
  sessionVersion: "1",
  identityVersion: "1",
  verifiedAt: now - 1,
  expiresAt: now + 3600000,
  writableUntil: now + 3600000,
  eligible: true,
  complete: true,
  groupIds: [],
});
const ACTOR = actorFor(ID(100));

const MARKDOWN = `---
title: Note
---
# Overview {#overview}

Text.

## Unnamed heading

![Flow](asset:${IMAGE})

::diagram{ref="ws/${DIAGRAM}"}
`;
const DIAGRAM_YAML = `diagram: "1"
title: Shop
nodes:
  - { id: web, title: "Web\\u0007 shop" }
  - id: zone
    label: Zone
    children:
      - { id: db, title: Database }
  - { id: "bad.id", title: Dotted }
story:
  steps:
    - { id: st-abc, title: First }
    - { title: Second }
    - { id: Step-Bad, title: Third }
`;
const PUBLISHED_YAML = `diagram: "1"
title: Published
nodes:
  - { id: pub, title: Published node }
`;

const documentOf = (id, title, kind, extra = {}) => ({
  id,
  folderId: FOLDER,
  title,
  kind,
  visibility: "shared",
  ownerId: ID(100),
  headRevisionId: ID(1000 + Number(id.slice(-3))),
  publicationId: null,
  lineage: null,
  deletedAt: null,
  version: "1",
  ...extra,
});
const revisionOf = (documentId, yaml) => ({
  id: ID(1000 + Number(documentId.slice(-3))),
  documentId,
  parentRevisionId: null,
  actorId: ID(100),
  createdAt: "2026-10-04T10:00:00.000Z",
  summary: "",
  yaml,
  contentHash: `sha256:${"0".repeat(64)}`,
  schemaVersion: "1",
  valid: true,
  diagnostics: [],
});
const notFound = () => new StoreError("not-found");

function world({ documents, revisions, published = {}, catalogEntries } = {}) {
  const calls = [];
  const pagination = createCursorPagination(
    createCursorCodec({
      keys: [{ id: "unit", key: Buffer.alloc(32, 7) }],
      clock: Date.now,
    }),
  );
  const paged = { pagination, tenantId: TENANT };
  const docs = documents ?? {
    [NOTE]: documentOf(NOTE, "Note", "doc", { publicationId: ID(77) }),
    [DIAGRAM]: documentOf(DIAGRAM, "Shop", "diagram"),
    [COMPONENT]: documentOf(COMPONENT, "Part", "component"),
  };
  const revs = revisions ?? {
    [NOTE]: revisionOf(NOTE, MARKDOWN),
    [DIAGRAM]: revisionOf(DIAGRAM, DIAGRAM_YAML),
    [COMPONENT]: revisionOf(COMPONENT, 'component: "1"\nnodes: []\n'),
  };
  const slice = (items, position, limit) => {
    const at = position ?? 0;
    const next = at + limit < items.length ? at + limit : null;
    return {
      items: items.slice(at, at + limit),
      nextPosition: next,
      exhausted: next === null,
      policyVersion: "7",
    };
  };
  // DG-145: an Image asset of the world is one of the person's own
  // documents; DG-261: so is a project file; DG-258: and a product file.
  const mine = [
    docs[NOTE],
    docs[DIAGRAM],
    docs[COMPONENT],
    ...Object.values(docs).filter(
      (document) =>
        document.kind === "image" ||
        // DG-533: and a whiteboard.
        document.kind === "whiteboard" ||
        document.kind === "project" ||
        document.kind === "product",
    ),
  ].filter(Boolean);
  const library = [
    { id: PUBLISHED_ONLY, title: "Library diagram", kind: "diagram" },
    { id: ID(8), title: "Library note", kind: "doc" },
  ];
  const reads = {
    ...paged,
    getDocument: async ({ actor, documentId }) => {
      calls.push(["getDocument", actor.id, documentId]);
      if (!docs[documentId]) throw notFound();
      return { value: structuredClone(docs[documentId]), etag: ETAG };
    },
    getRevision: async ({ documentId, revisionId }) => {
      calls.push(["getRevision", documentId, revisionId]);
      const revision = revs[documentId];
      if (!revision || revision.id !== revisionId) throw notFound();
      return structuredClone(revision);
    },
    listDocuments: async ({ view, folderId, position, limit }) => {
      calls.push(["listDocuments", view, folderId, limit]);
      return slice(mine, position, limit);
    },
  };
  const proposals = {
    ...paged,
    getPublishedDocument: async ({ documentId }) => {
      calls.push(["getPublishedDocument", documentId]);
      const entry = published[documentId];
      if (entry === undefined) throw notFound();
      // A string is a published diagram; { text, kind } any other kind.
      const { text, kind } =
        typeof entry === "string" ? { text: entry, kind: "diagram" } : entry;
      return {
        document: {
          id: documentId,
          folderId: FOLDER,
          title: "Published title",
          kind,
          publicationId: ID(88),
        },
        publication: { id: ID(88), documentId, revisionId: ID(89) },
        snapshot: { root: { yaml: text } },
      };
    },
    listLibrary: async ({ position, limit }) => {
      calls.push(["listLibrary", limit]);
      return slice(library, position, limit);
    },
    searchDocuments: async ({ filters, position, limit }) => {
      calls.push(["searchDocuments", filters.query, limit]);
      const words = filters.query.toLowerCase();
      const hits = [...mine, ...library]
        .filter((item) => item.title.toLowerCase().includes(words))
        .map(({ id, title, kind }) => ({ id, title, kind, folderId: FOLDER }));
      return slice(hits, position, limit);
    },
  };
  const references = {
    revisionReferences: async (input) => {
      calls.push(["revisionReferences", input]);
      return {
        view: input.view,
        documentId: input.documentId,
        revisionId: input.revisionId,
        publicationId: null,
        changedSinceApproval: false,
        embeds: [
          {
            index: 0,
            name: "diagram",
            reference: `ws/${DIAGRAM}`,
            status: "restricted",
          },
        ],
      };
    },
    publicationReferences: async (input) => {
      calls.push(["publicationReferences", input]);
      return {
        view: input.view,
        publicationId: input.publicationId,
        embeds: [],
      };
    },
  };
  const catalog = {
    readAll: async ({ actor, scope }) => {
      calls.push(["catalogReadAll", actor.id, scope]);
      return {
        entries: catalogEntries ?? [
          { name: "aws/compute/ec2", label: "EC2", aliases: ["instance"] },
          { name: "aws/database/rds", label: "RDS", aliases: ["postgres"] },
          { name: "lucide/icons/star", label: "Star", vendor: "lucide" },
        ],
        problems: [],
      };
    },
  };
  return { reads, proposals, references, catalog, calls };
}

function protocolOf(adapters, { appOrigin } = {}) {
  const stub = {};
  return createMcpProtocol({
    tools: createManagedTools({
      reads: adapters.reads,
      writes: stub,
      history: stub,
      deletions: stub,
      personal: stub,
      proposals: adapters.proposals,
      moves: stub,
      catalog: adapters.catalog,
      references: adapters.references,
      appOrigin,
    }),
  });
}

function caller(adapters, options) {
  const protocol = protocolOf(adapters, options);
  return async (name, args, actor = ACTOR) => {
    const body = {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    };
    const response = await protocol.request(classifyMessage(body), {
      actor,
      requestId: "req-1",
      logger: () => {},
      bodyBytes: Buffer.byteLength(JSON.stringify(body)),
      era: "legacy",
    });
    assert.ok(response.result, JSON.stringify(response));
    return {
      ok: response.result.isError !== true,
      value: JSON.parse(response.result.content[0].text),
    };
  };
}

/** Every directive a result offers reads back with the grammar as the same reference. */
function assertParsesBack(directive, expected) {
  if (directive.startsWith("![")) {
    const parsed = parseDocumentBody(`${directive}\n`);
    assert.deepEqual(parsed.diagnostics, [], directive);
    assert.deepEqual(
      documentImageReferences(directive).map(({ id }) => id),
      [expected.id],
    );
    return;
  }
  const parsed = parseDocumentBody(`${directive}\n`);
  assert.deepEqual(parsed.diagnostics, [], directive);
  assert.equal(parsed.directives.length, 1, directive);
  const [read] = parsed.directives;
  assert.equal(read.name, expected.name, directive);
  assert.deepEqual(read.attributes, expected.attributes, directive);
}

const anyTool = (names) =>
  names.filter((name) => ["document_read", "find"].includes(name));

test("the document tools are offered only with the references adapter", () => {
  const adapters = world();
  const stub = {};
  const base = {
    reads: adapters.reads,
    writes: stub,
    history: stub,
    deletions: stub,
    personal: stub,
    proposals: adapters.proposals,
    moves: stub,
  };
  const without = createManagedTools(base).map((t) => t.name);
  assert.deepEqual(anyTool(without), []);
  const withReferences = createManagedTools({
    ...base,
    references: adapters.references,
  }).map((t) => t.name);
  assert.deepEqual(anyTool(withReferences), ["document_read", "find"]);
  // Both are read tools within the protocol's bounds.
  const tools = createManagedTools({
    ...base,
    references: adapters.references,
  });
  // DG-331: find weighs 1 (every verb reads); document_read keeps 3.
  for (const [name, cost] of [
    ["document_read", 3],
    ["find", 1],
  ]) {
    const found = tools.find((t) => t.name === name);
    assert.equal(found.write, false);
    assert.equal(found.annotations.readOnlyHint, true);
    assert.equal(found.cost, cost);
  }
});

test("mcpAdapter refuses a references adapter without both functions and offers the tools with one", () => {
  const pagination = { begin() {}, page() {} };
  // Every route adapter method the configuration check asks for.
  const anyAdapter = () =>
    new Proxy(
      { pagination, tenantId: TENANT },
      {
        get: (target, key) =>
          key in target
            ? target[key]
            : typeof key === "string" && key !== "then"
              ? async () => ({})
              : undefined,
      },
    );
  const base = {
    authenticateBearer: async () => ({}),
    reads: anyAdapter(),
    writes: anyAdapter(),
    history: anyAdapter(),
    deletions: anyAdapter(),
    personal: anyAdapter(),
    proposals: anyAdapter(),
    moves: anyAdapter(),
  };
  const fn = async () => ({});
  const names = (mcp) => anyTool(mcp.protocol.toolNames());
  assert.deepEqual(names(mcpAdapter(base)), []);
  assert.deepEqual(
    names(
      mcpAdapter({
        ...base,
        references: { revisionReferences: fn, publicationReferences: fn },
      }),
    ),
    ["document_read", "find"],
  );
  for (const references of [
    null,
    {},
    { revisionReferences: fn },
    { publicationReferences: fn },
    { revisionReferences: fn, publicationReferences: "no" },
  ])
    assert.throws(
      () => mcpAdapter({ ...base, references }),
      /Invalid managed MCP adapter configuration/,
    );
});

test("document_read returns the exact Markdown, identity, etag, publication and resolved references", async () => {
  const adapters = world();
  const call = caller(adapters, { appOrigin: ORIGIN });
  const { ok, value } = await call("document_read", { documentId: NOTE });
  assert.equal(ok, true, JSON.stringify(value));
  assert.equal(value.markdown, MARKDOWN);
  assert.equal(value.document.id, NOTE);
  assert.equal(value.document.kind, "doc");
  assert.equal(value.document.title, "Note");
  assert.equal(value.document.folderId, FOLDER);
  assert.equal(value.etag, ETAG);
  assert.equal(value.publicationId, ID(77));
  assert.equal(value.document.publicationId, ID(77));
  assert.equal(value.revision.id, revisionOf(NOTE, "").id);
  assert.equal(value.revision.yaml, undefined, "the text is markdown only");
  assert.equal(value.viewUrl, `${ORIGIN}/#m/doc/${NOTE}`);
  assert.equal(
    value.canvasUrl,
    undefined,
    "a Markdown document has no drawing",
  );
  assert.equal(value.references.embeds[0].status, "restricted");
  assert.deepEqual(Object.keys(value.references.embeds[0]).sort(), [
    "index",
    "name",
    "reference",
    "status",
  ]);
  const [, input] = adapters.calls.find(([n]) => n === "revisionReferences");
  assert.deepEqual(input, {
    actor: ACTOR,
    documentId: NOTE,
    revisionId: revisionOf(NOTE, "").id,
    view: "live",
  });

  // pinned and a historical revision pass through as given.
  const pinned = await call("document_read", {
    documentId: NOTE,
    revisionId: revisionOf(NOTE, "").id,
    view: "pinned",
  });
  assert.equal(pinned.ok, true);
  assert.equal(adapters.calls.at(-1)[1].view, "pinned");

  // No appOrigin: no addresses.
  const plain = await caller(world())("document_read", { documentId: NOTE });
  assert.equal(plain.value.viewUrl, undefined);
});

test("document_read refuses a diagram or component naming diagram_read, and unknown and unreadable alike", async () => {
  const adapters = world();
  const call = caller(adapters);
  for (const documentId of [DIAGRAM, COMPONENT]) {
    const { ok, value } = await call("document_read", { documentId });
    assert.equal(ok, false);
    assert.equal(value.code, "invalid-request");
    assert.match(value.issues.join(" "), /diagram_read/);
  }
  assert.equal(
    adapters.calls.some(([n]) => n === "revisionReferences"),
    false,
    "nothing resolved for a refused kind",
  );
  const unknown = await call("document_read", { documentId: ID(404) });
  const hidden = await call("document_read", { documentId: HIDDEN });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.value.code, "not-found");
  assert.deepEqual(hidden.value, unknown.value);
});

test("document_read falls back to the readable publication when the head is refused, and only without revisionId", async () => {
  const adapters = world({
    published: {
      [HIDDEN]: { text: MARKDOWN, kind: "doc" },
      [PUBLISHED_ONLY]: PUBLISHED_YAML,
    },
  });
  const call = caller(adapters, { appOrigin: ORIGIN });
  const live = await call("document_read", { documentId: HIDDEN });
  assert.equal(live.ok, true, JSON.stringify(live.value));
  assert.equal(live.value.source, "publication");
  assert.equal(live.value.markdown, MARKDOWN);
  assert.equal(live.value.publicationId, ID(88));
  assert.equal(live.value.revision.id, ID(89));
  assert.equal(live.value.etag, undefined, "no etag: the head was not read");
  assert.deepEqual(live.value.references, {
    view: "live",
    publicationId: ID(88),
    embeds: [],
  });
  const pinned = await call("document_read", {
    documentId: HIDDEN,
    view: "pinned",
  });
  assert.equal(pinned.ok, true);
  assert.equal(pinned.value.references.view, "approved");
  assert.deepEqual(
    adapters.calls
      .filter(([n]) => n === "publicationReferences")
      .map(([, input]) => [input.publicationId, input.view]),
    [
      [ID(88), "live"],
      [ID(88), "approved"],
    ],
  );
  assert.equal(
    adapters.calls.some(([n]) => n === "revisionReferences"),
    false,
    "a refused head is never resolved",
  );
  // A named revision of a head the person may not read stays not-found.
  const named = await call("document_read", {
    documentId: HIDDEN,
    revisionId: ID(89),
  });
  const unknown = await call("document_read", { documentId: ID(404) });
  assert.equal(named.ok, false);
  assert.deepEqual(named.value, unknown.value);
  // A published diagram is still the wrong kind.
  const diagram = await call("document_read", { documentId: PUBLISHED_ONLY });
  assert.equal(diagram.ok, false);
  assert.equal(diagram.value.code, "invalid-request");
  assert.match(diagram.value.issues.join(" "), /diagram_read/);
});

test("input checks: ids, kind, view, limit, query and cursor", async () => {
  const call = caller(world());
  const refused = [
    ["document_read", { documentId: "not-a-uuid" }],
    ["document_read", { documentId: NOTE, view: "draft" }],
    ["document_read", { documentId: NOTE, revisionId: "x" }],
    ["document_read", {}],
    ["find", { verb: "search", kind: "everything" }],
    ["find", { verb: "parts", documentId: "12" }],
    ["find", { verb: "search", limit: 0 }],
    ["find", { verb: "search", limit: SEARCH_MAX_LIMIT + 1 }],
    ["find", { verb: "search", limit: 2.5 }],
    ["find", { verb: "search", query: "" }],
    ["find", { verb: "search", query: "   " }],
    ["find", { verb: "search", query: "x".repeat(257) }],
    ["find", { verb: "search", query: Array(17).fill("w").join(" ") }],
    ["find", { verb: "search", cursor: "" }],
    ["find", { verb: "parts", documentId: NOTE, limit: 5 }],
    ["find", { verb: "parts", documentId: NOTE, cursor: "mine.x." }],
    ["find", { verb: "search", other: 1 }],
  ];
  for (const [name, args] of refused) {
    const { ok, value } = await call(name, args);
    assert.equal(ok, false, `${name} ${JSON.stringify(args)}`);
    assert.equal(value.code, "invalid-request", JSON.stringify(args));
  }
  assert.equal(
    (await call("find", { verb: "search", limit: SEARCH_MAX_LIMIT })).ok,
    true,
  );
  for (const cursor of ["nonsense", "mine.0000000000000000.", "catalog.x.y"]) {
    const { ok, value } = await call("find", { verb: "search", cursor });
    assert.equal(ok, false);
    assert.equal(value.code, "invalid-cursor", cursor);
  }
});

test("find search without query lists mine, then the library, then the catalog, filtered by want", async () => {
  const adapters = world();
  const call = caller(adapters);
  const all = await call("find", { verb: "search" });
  assert.equal(all.ok, true, JSON.stringify(all.value));
  // Default limit, one listing per page.
  assert.ok(
    adapters.calls.some(
      ([n, view, folder, limit]) =>
        n === "listDocuments" &&
        view === "mine" &&
        folder === null &&
        limit === SEARCH_LIMIT,
    ),
  );
  assert.deepEqual(
    all.value.items.map((item) =>
      item.source === "ws" ? item.id : item.reference,
    ),
    [NOTE, DIAGRAM, COMPONENT],
  );
  assert.ok(all.value.nextCursor);
  const byId = new Map(all.value.items.map((i) => [i.id, i]));
  assert.equal(byId.get(NOTE).directive, `::include{ref="ws/${NOTE}"}`);
  assert.equal(byId.get(DIAGRAM).directive, `::diagram{ref="ws/${DIAGRAM}"}`);
  assert.equal(
    byId.get(COMPONENT).directive,
    `::diagram{ref="ws/${COMPONENT}"}`,
  );

  // Follow the cursor: the library, then the catalog (never lucide).
  const seen = [...all.value.items];
  let cursor = all.value.nextCursor;
  for (let guard = 0; cursor && guard < 10; guard++) {
    const next = await call("find", { verb: "search", cursor });
    assert.equal(next.ok, true, JSON.stringify(next.value));
    seen.push(...next.value.items);
    cursor = next.value.nextCursor;
  }
  assert.equal(cursor, null);
  assert.deepEqual(
    seen.map((item) => (item.source === "ws" ? item.id : item.reference)),
    [
      NOTE,
      DIAGRAM,
      COMPONENT,
      PUBLISHED_ONLY,
      ID(8),
      "catalog/aws/compute/ec2",
      "catalog/aws/database/rds",
    ],
  );
  for (const item of seen) {
    if (item.source === "catalog")
      assertParsesBack(item.directive, {
        name: "catalog",
        attributes: { ref: item.reference },
      });
    else
      assertParsesBack(item.directive, {
        name: item.kind === "doc" ? "include" : "diagram",
        attributes: { ref: `ws/${item.id}` },
      });
  }

  const kinds = async (want) => {
    const items = [];
    let next;
    do {
      const page = await call("find", {
        verb: "search",
        kind: want,
        ...(next ? { cursor: next } : {}),
      });
      assert.equal(page.ok, true, JSON.stringify(page.value));
      items.push(...page.value.items);
      next = page.value.nextCursor;
    } while (next);
    return items;
  };
  const diagrams = await kinds("diagram");
  assert.deepEqual(
    diagrams.map((i) => i.id),
    [DIAGRAM, COMPONENT, PUBLISHED_ONLY],
  );
  const stories = await kinds("story");
  assert.deepEqual(
    stories.map((i) => i.directive),
    [DIAGRAM, COMPONENT, PUBLISHED_ONLY].map((id) => `::story{ref="ws/${id}"}`),
  );
  for (const item of stories)
    assertParsesBack(item.directive, {
      name: "story",
      attributes: { ref: `ws/${item.id}` },
    });
  const elements = await kinds("element");
  assert.equal(elements.length, 3);
  assert.ok(elements.every((i) => i.directive === undefined));
  for (const want of ["include", "section"])
    assert.deepEqual(
      (await kinds(want)).map((i) => i.id),
      [NOTE, ID(8)],
    );
  const catalogOnly = await kinds("catalog");
  assert.deepEqual(
    catalogOnly.map((i) => i.reference),
    ["catalog/aws/compute/ec2", "catalog/aws/database/rds"],
  );
  assert.ok(catalogOnly.every((i) => i.source === "catalog"));
});

test("find search pages with limit and binds the cursor to want and query", async () => {
  const adapters = world();
  const call = caller(adapters);
  const first = await call("find", { verb: "search", limit: 2 });
  assert.deepEqual(
    first.value.items.map((i) => i.id),
    [NOTE, DIAGRAM],
  );
  const second = await call("find", {
    verb: "search",
    cursor: first.value.nextCursor,
  });
  assert.equal(second.ok, true, JSON.stringify(second.value));
  assert.deepEqual(
    second.value.items.map((i) => i.id),
    [COMPONENT],
  );
  // A cursor is bound to the request it continues.
  for (const changed of [{ kind: "diagram" }, { query: "shop" }]) {
    const { ok, value } = await call("find", {
      verb: "search",
      cursor: first.value.nextCursor,
      ...changed,
    });
    assert.equal(ok, false);
    assert.equal(value.code, "invalid-cursor");
  }
  // And to its page size, like the route's.
  const resized = await call("find", {
    verb: "search",
    cursor: first.value.nextCursor,
    limit: 3,
  });
  assert.equal(resized.value.code, "invalid-cursor");
});

test("find search with query: the full-text search and matching catalog entries", async () => {
  const adapters = world();
  const call = caller(adapters);
  const found = await call("find", { verb: "search", query: "  shop " });
  assert.equal(found.ok, true, JSON.stringify(found.value));
  assert.deepEqual(
    found.value.items.map((i) => i.id),
    [DIAGRAM],
  );
  assert.ok(
    adapters.calls.some(
      ([n, query, limit]) =>
        n === "searchDocuments" && query === "shop" && limit === SEARCH_LIMIT,
    ),
  );
  assert.equal(
    adapters.calls.some(([n]) => n === "listDocuments" || n === "listLibrary"),
    false,
  );
  // Catalog entries match on name, label and aliases.
  for (const [query, expected] of [
    ["postgres", ["catalog/aws/database/rds"]],
    ["EC2", ["catalog/aws/compute/ec2"]],
    ["compute", ["catalog/aws/compute/ec2"]],
    ["star", []],
  ]) {
    const { value } = await call("find", { verb: "search", query });
    assert.deepEqual(
      value.items.filter((i) => i.source === "catalog").map((i) => i.reference),
      expected,
      query,
    );
  }
  assert.ok(
    adapters.calls
      .filter(([n]) => n === "catalogReadAll")
      .every(([, actorId, scope]) => actorId === ACTOR.id && scope === "mine"),
  );
});

test("find search adds no item a read did not return", async () => {
  const adapters = world();
  adapters.reads.listDocuments = async () => ({
    items: [],
    nextPosition: null,
    exhausted: true,
    policyVersion: "7",
  });
  adapters.proposals.listLibrary = adapters.reads.listDocuments;
  const call = caller(adapters);
  const items = [];
  let cursor;
  for (let page = 0; page < 5; page++) {
    const { ok, value } = await call("find", {
      verb: "search",
      kind: "diagram",
      ...(cursor ? { cursor } : {}),
    });
    assert.equal(ok, true, JSON.stringify(value));
    items.push(...value.items);
    cursor = value.nextCursor;
    if (!cursor) break;
  }
  assert.equal(cursor, null);
  assert.deepEqual(items, []);
});

// DG-287 acceptance 9: a story's parts are its kind's fragments, the slides, scenes, sections
// and routes of its story structure, each with its id.
const STORY_TEXT = readFileSync(
  new URL("../../tests/fixtures/stories/reuse-host.md", import.meta.url),
  "utf8",
);
test("find parts with documentId: a story's slides, scenes, sections and routes with their ids", async () => {
  const STORY = ID(31);
  const call = caller(
    world({ published: { [STORY]: { text: STORY_TEXT, kind: "story" } } }),
  );
  const { ok, value } = await call("find", {
    verb: "parts",
    documentId: STORY,
  });
  assert.equal(ok, true, JSON.stringify(value));
  assert.equal(value.document.kind, "story");
  assert.equal(value.document.source, "publication");
  assert.equal(value.truncated, false);
  // DG-613: a scene, slide or route another story may show live carries its link; a linked
  // instance never does.
  const link = (id) => `ws/${STORY}#${id}`;
  assert.deepEqual(value.parts, [
    { type: "slide", id: "s-open", title: "Opening", link: link("s-open") },
    {
      type: "slide",
      id: "s-mid",
      title: "Between the sections",
      link: link("s-mid"),
    },
    { type: "slide", id: "s-close", title: "Close", link: link("s-close") },
    {
      type: "slide",
      id: "s-detail",
      title: "A closer look at the demo",
      link: link("s-detail"),
    },
    {
      type: "scene",
      id: "sc-demo",
      title: "Customer demo",
      link: link("sc-demo"),
    },
    { type: "section", id: "in-first", title: "Governance (first pass)" },
    { type: "section", id: "in-plat", title: "Platform essentials" },
    { type: "section", id: "in-recap", title: "Governance (recap)" },
    { type: "route", id: "rt-main", title: "Main", link: link("rt-main") },
  ]);
  assert.deepEqual(value.notes, [
    "A story's parts are named by their ids; no Markdown directive embeds them yet.",
    'A part with a link can be shown live in another story: story verb write, operation insertSectionInstance with that link and source {title: the part\'s title, exits: ["done"]}.',
  ]);
  // query keeps the parts whose title or id contains it.
  const governance = await call("find", {
    verb: "parts",
    documentId: STORY,
    query: "governance",
  });
  assert.deepEqual(
    governance.value.parts.map((part) => part.id),
    ["in-first", "in-recap"],
  );
  // Another want gets the note that names "any".
  const diagrams = await call("find", {
    verb: "parts",
    documentId: STORY,
    kind: "diagram",
  });
  assert.deepEqual(diagrams.value.parts, []);
  assert.match(diagrams.value.notes.join(" "), /kind "any"/);
  // A slides-only story lists its slides and its default route.
  const SLIDES = ID(32);
  const slidesOnly = await caller(
    world({
      published: {
        [SLIDES]: {
          text: "---\nkind: k\ntemplate: corporate\n---\n\n--- {#s-a}\n# A\n\n--- {#s-b hidden=true}\n# B\n",
          kind: "story",
        },
      },
    }),
  )("find", { verb: "parts", documentId: SLIDES });
  assert.deepEqual(
    slidesOnly.value.parts.map((part) => `${part.type}:${part.id}`),
    ["slide:s-a", "slide:s-b", "route:rt-default"],
  );
});

// DG-613 S4: what find lists for another story's scene and route is what the studio's Other
// story inserts: the replay set's operations (story-studio-sections) take each part's link and
// its title, and story verb write replays them (managed-story-write-parity).
test("find parts: a scene and a route of another story carry the link and title the studio's insertion writes", async () => {
  const SOURCE = ID(613);
  const call = caller(
    world({
      published: {
        [SOURCE]: {
          text: readFileSync(
            new URL(
              "../../tests/fixtures/stories/reuse-governance-library.md",
              import.meta.url,
            ),
            "utf8",
          ),
          kind: "story",
        },
      },
    }),
  );
  const { ok, value } = await call("find", {
    verb: "parts",
    documentId: SOURCE,
  });
  assert.equal(ok, true, JSON.stringify(value));
  // An owned section is not linked this way: it is shared as a section first (DG-294).
  assert.deepEqual(
    value.parts.map((part) => [part.type, part.id, part.link ?? null]),
    [
      ["slide", "s-why", `ws/${SOURCE}#s-why`],
      ["slide", "s-how", `ws/${SOURCE}#s-how`],
      ["section", "se-gov", null],
      ["route", "rt-lib", `ws/${SOURCE}#rt-lib`],
    ],
  );
  const replay = JSON.parse(
    readFileSync(
      new URL(
        "../../tests/fixtures/stories/edits/section-operations.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  for (const id of ["in-why", "in-lib"]) {
    const { operation } = replay.find((entry) => entry.operation.id === id);
    const part = value.parts.find((p) => p.link === operation.link);
    assert.ok(part, operation.link);
    // DG-626: the source names the part's kind, as the studio's Other story passes it.
    assert.deepEqual(operation.source, {
      title: part.title,
      exits: ["done"],
      kind: part.type === "slide" ? "scene" : part.type,
    });
  }
  // A route that plays no scene of its story has no link, as Other story leaves it out.
  const EMPTY = ID(614);
  const empty = await caller(
    world({
      published: {
        [EMPTY]: {
          text: "---\nkind: k\ntemplate: corporate\nstory:\n  sections:\n    - id: in-x\n      link: other#s-x\n      exits: {}\n  routes:\n    - title: Main\n      id: rt-main\n      default: true\n      stops: [s-a]\n    - title: Borrowed\n      id: rt-b\n      stops: [in-x]\n---\n\n--- {#s-a}\n# A\n",
          kind: "story",
        },
      },
    }),
  )("find", { verb: "parts", documentId: EMPTY });
  assert.deepEqual(
    empty.value.parts.map((part) => [part.id, part.link ?? null]),
    [
      ["s-a", `ws/${EMPTY}#s-a`],
      ["in-x", null],
      ["rt-main", `ws/${EMPTY}#rt-main`],
      ["rt-b", null],
    ],
  );
});

test("find parts with documentId: a diagram's steps and elements, each directive parsing back", async () => {
  const adapters = world();
  const call = caller(adapters);
  const { ok, value } = await call("find", {
    verb: "parts",
    documentId: DIAGRAM,
  });
  assert.equal(ok, true, JSON.stringify(value));
  assert.equal(value.document.id, DIAGRAM);
  assert.equal(value.document.source, "head");
  assert.equal(value.truncated, false);
  const types = value.parts.map((p) => `${p.type}:${p.id ?? ""}`);
  assert.deepEqual(types, [
    "diagram:",
    "story:",
    "step:st-abc",
    "step:",
    "step:Step-Bad",
    "element:web",
    "element:zone",
    "element:db",
  ]);
  const [, , withId, idless, badId, web] = value.parts;
  assert.equal(withId.directive, `::story{ref="ws/${DIAGRAM}" step="st-abc"}`);
  assert.equal(idless.directive, undefined);
  assert.equal(idless.note, REFERENCE_MESSAGES.stepIdless);
  assert.match(idless.note, /save the diagram once to give its steps ids/);
  assert.equal(badId.directive, undefined);
  assert.equal(web.title, "Web shop", "control characters replaced");
  for (const part of value.parts.filter((p) => p.directive)) {
    const attributes = { ref: `ws/${DIAGRAM}` };
    if (part.type === "step") attributes.step = part.id;
    if (part.type === "element") attributes.node = part.id;
    assertParsesBack(part.directive, {
      name: part.type === "step" ? "story" : part.type,
      attributes,
    });
  }
  // want narrows the parts; query keeps those whose title or id contains it.
  const steps = await call("find", {
    verb: "parts",
    documentId: DIAGRAM,
    kind: "story",
  });
  assert.ok(steps.value.parts.every((p) => ["story", "step"].includes(p.type)));
  const elements = await call("find", {
    verb: "parts",
    documentId: DIAGRAM,
    kind: "element",
    query: "data",
  });
  assert.deepEqual(
    elements.value.parts.map((p) => p.id),
    ["db"],
  );
  const sections = await call("find", {
    verb: "parts",
    documentId: DIAGRAM,
    kind: "section",
  });
  assert.deepEqual(sections.value.parts, []);
  assert.match(sections.value.notes.join(" "), /no sections/);
});

test("find parts with documentId: a Markdown document's sections and images", async () => {
  const call = caller(world());
  const { ok, value } = await call("find", { verb: "parts", documentId: NOTE });
  assert.equal(ok, true, JSON.stringify(value));
  assert.deepEqual(
    value.parts.map((p) => `${p.type}:${p.id ?? ""}`),
    ["document:", "section:overview", `image:${IMAGE}`],
  );
  const [whole, section, image] = value.parts;
  assertParsesBack(whole.directive, {
    name: "include",
    attributes: { ref: `ws/${NOTE}` },
  });
  assertParsesBack(section.directive, {
    name: "include",
    attributes: { ref: `ws/${NOTE}`, section: "overview" },
  });
  assert.equal(section.title, "Overview");
  assert.equal(image.directive, `![image](asset:${IMAGE})`);
  assertParsesBack(image.directive, { id: IMAGE });
  assert.match(image.note, /only into this same document/);
  assert.match(value.notes.join(" "), /1 heading\(s\) have no \{#id\}/);
  // No content beyond titles, labels and ids.
  assert.equal(JSON.stringify(value).includes("Text."), false);
  const sectionsOnly = await call("find", {
    verb: "parts",
    documentId: NOTE,
    kind: "section",
  });
  assert.deepEqual(
    sectionsOnly.value.parts.map((p) => p.type),
    ["section"],
  );
});

test("find parts with documentId reads the pinned version: the readable publication first, else the head", async () => {
  const adapters = world({ published: { [PUBLISHED_ONLY]: PUBLISHED_YAML } });
  const call = caller(adapters);
  const { ok, value } = await call("find", {
    verb: "parts",
    documentId: PUBLISHED_ONLY,
  });
  assert.equal(ok, true, JSON.stringify(value));
  assert.equal(value.document.source, "publication");
  assert.equal(value.document.publicationId, ID(88));
  assert.equal(value.document.revisionId, ID(89));
  assert.deepEqual(
    value.parts.map((p) => p.id ?? p.type),
    ["diagram", "pub"],
  );
  // Unknown and unreadable: the identical not-found.
  const unknown = await call("find", { verb: "parts", documentId: ID(404) });
  const hidden = await call("find", { verb: "parts", documentId: HIDDEN });
  assert.equal(unknown.value.code, "not-found");
  assert.deepEqual(hidden.value, unknown.value);
});

test("find search part lists are bounded and labels are plain text", async () => {
  const many = Array.from(
    { length: PARTS_LIMIT + 50 },
    (_, i) => `  - { id: n${i}, title: "Node ${i}" }`,
  ).join("\n");
  const long = "L".repeat(400);
  const yaml = `diagram: "1"\nnodes:\n  - { id: first, title: "a\\u202eb\\u2028c ${long}" }\n${many}\n`;
  const adapters = world({
    documents: {
      [DIAGRAM]: documentOf(DIAGRAM, `T\u0000itle ${long}`, "diagram"),
    },
    revisions: { [DIAGRAM]: revisionOf(DIAGRAM, yaml) },
  });
  const { ok, value } = await caller(adapters)("find", {
    verb: "parts",
    documentId: DIAGRAM,
  });
  assert.equal(ok, true, JSON.stringify(value).slice(0, 400));
  assert.equal(value.parts.length, PARTS_LIMIT);
  assert.equal(value.truncated, true);
  const [whole, first] = value.parts;
  for (const label of [whole.title, first.title, value.document.title]) {
    assert.ok([...label].length <= LABEL_MAX, label);
    assert.doesNotMatch(label, /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u);
  }
  assert.ok(first.title.startsWith("a b c L"));
  assert.ok(first.title.endsWith("…"));
});

// DG-145 step 6: an Image asset (kind "image") is a small YAML descriptor of
// one picture. The Markdown tools refuse it as one; find lists it
// (kind "image", and "any") with the Markdown image that shows it.
const PICTURE = ID(9);
const PUBLISHED_PICTURE = ID(10);
const DESCRIPTOR = `asset: sha256:${"b".repeat(64)}\ntitle: Network\nalt: Boxes and arrows\n`;
const PICTURE_TITLE = "Network [v2] \\ map](javascript:alert(1))";
function imageWorld() {
  return world({
    documents: {
      [NOTE]: documentOf(NOTE, "Note", "doc", { publicationId: ID(77) }),
      [DIAGRAM]: documentOf(DIAGRAM, "Shop", "diagram"),
      [PICTURE]: documentOf(PICTURE, PICTURE_TITLE, "image"),
    },
    revisions: {
      [NOTE]: revisionOf(NOTE, MARKDOWN),
      [DIAGRAM]: revisionOf(DIAGRAM, DIAGRAM_YAML),
      [PICTURE]: revisionOf(PICTURE, DESCRIPTOR),
    },
    published: { [PUBLISHED_PICTURE]: { text: DESCRIPTOR, kind: "image" } },
  });
}
const PICTURE_MARKDOWN = `![Network \\[v2\\] \\\\ map\\](javascript:alert(1))](ws/${PICTURE})`;

test("an Image asset's inserted Markdown turns a backtick in its title into an apostrophe, so no code span can hide the image (DG-145)", () => {
  assert.equal(
    imageMarkdown(PICTURE, "Plan `v2"),
    `![Plan 'v2](ws/${PICTURE})`,
  );
  assert.equal(
    imageMarkdown(PICTURE, "a [b] \\ `c`"),
    `![a \\[b\\] \\\\ 'c'](ws/${PICTURE})`,
  );
});

test("the Markdown read tools refuse an Image asset as one, reading no revision", async () => {
  const adapters = imageWorld();
  const call = caller(adapters);
  // document_read answers an Image asset whose head the person may read
  // (next test); one read only as a publication stays refused.
  for (const [name, documentIds] of [
    ["document_read", [PUBLISHED_PICTURE]],
    ["document_read_flattened", [PICTURE, PUBLISHED_PICTURE]],
  ])
    for (const documentId of documentIds) {
      const before = adapters.calls.length;
      const result = await call(name, { documentId });
      assert.equal(result.ok, false, name);
      assert.deepEqual(
        result.value,
        {
          error: "Invalid request.",
          code: "invalid-request",
          requestId: "req-1",
          issues: [IMAGE_REFUSAL],
          hint: IMAGE_HINT,
        },
        `${name} ${documentId}`,
      );
      const made = adapters.calls.slice(before).map(([method]) => method);
      assert.ok(!made.includes("getRevision"), made.join(", "));
      assert.ok(!made.some((method) => method.endsWith("References")));
    }
});

test("document_read gives an Image asset's head reader its document and etag, never its text (DG-145)", async () => {
  const adapters = imageWorld();
  const call = caller(adapters, { appOrigin: ORIGIN });
  const expected = {
    source: "head",
    // DG-611 (milestone 6): an image takes no design, so none is told.
    document: { ...documentOf(PICTURE, PICTURE_TITLE, "image"), design: null },
    etag: ETAG,
    publicationId: null,
    // The image's page; an Image asset has no drawing (no canvasUrl).
    viewUrl: `${ORIGIN}/#m/doc/${PICTURE}`,
  };
  for (const args of [
    { documentId: PICTURE },
    // An Image asset pins nothing: view changes nothing.
    { documentId: PICTURE, view: "pinned" },
  ]) {
    const before = adapters.calls.length;
    const result = await call("document_read", args);
    assert.equal(result.ok, true, JSON.stringify(result.value));
    assert.deepEqual(result.value, expected, JSON.stringify(args));
    // Only the head's document was read: no revision, no references.
    assert.deepEqual(adapters.calls.slice(before), [
      ["getDocument", ACTOR.id, PICTURE],
    ]);
    assert.equal(JSON.stringify(result.value).includes("Boxes"), false);
    assert.equal(JSON.stringify(result.value).includes("sha256"), false);
  }
  // A published one names its publication.
  const published = await caller(
    world({
      documents: {
        [PICTURE]: documentOf(PICTURE, PICTURE_TITLE, "image", {
          publicationId: ID(55),
        }),
      },
      revisions: { [PICTURE]: revisionOf(PICTURE, DESCRIPTOR) },
    }),
  )("document_read", { documentId: PICTURE });
  assert.equal(published.ok, true, JSON.stringify(published.value));
  assert.equal(published.value.publicationId, ID(55));
  assert.equal(published.value.viewUrl, undefined, "no appOrigin, no address");
  // A historical revision is refused as an Image asset, before it is read
  // (so the answer says nothing about that revision).
  for (const revisionId of [revisionOf(PICTURE, "").id, ID(4040)]) {
    const before = adapters.calls.length;
    const named = await call("document_read", {
      documentId: PICTURE,
      revisionId,
    });
    assert.equal(named.ok, false);
    assert.deepEqual(named.value, {
      error: "Invalid request.",
      code: "invalid-request",
      requestId: "req-1",
      issues: [IMAGE_REFUSAL],
      hint: IMAGE_HINT,
    });
    assert.deepEqual(adapters.calls.slice(before), [
      ["getDocument", ACTOR.id, PICTURE],
    ]);
  }
  // An unknown id stays not-found (the fake cannot tell unknown from
  // unreadable; the DB test in scripts/integration/managed-mcp-documents
  // proves an unreadable Image asset answers the same).
  const unknown = await call("document_read", { documentId: ID(404) });
  const hidden = await call("document_read", { documentId: HIDDEN });
  assert.equal(unknown.value.code, "not-found");
  assert.deepEqual(hidden.value, unknown.value);
});

test("find search want image lists Image assets with an escaped ws/ Markdown image", async () => {
  const call = caller(imageWorld());
  const page = await call("find", { verb: "search", kind: "image" });
  assert.equal(page.ok, true, JSON.stringify(page.value));
  assert.deepEqual(page.value.items, [
    {
      source: "ws",
      id: PICTURE,
      kind: "image",
      folderId: ID(1),
      title: PICTURE_TITLE,
      reference: `ws/${PICTURE}`,
      directive: PICTURE_MARKDOWN,
    },
  ]);
  // The label cannot close the brackets: the image still names the picture
  // (read with the attached-image grammar, the same Markdown image syntax).
  const asAttached = PICTURE_MARKDOWN.replace(
    `(ws/${PICTURE})`,
    `(asset:${PICTURE})`,
  );
  assert.deepEqual(
    documentImageReferences(`${asAttached}\n`).map(({ id }) => id),
    [PICTURE],
  );
  const searched = await call("find", {
    verb: "search",
    kind: "image",
    query: "network",
  });
  assert.deepEqual(
    searched.value.items.map((item) => [item.id, item.directive]),
    [[PICTURE, PICTURE_MARKDOWN]],
  );
});

test("kind any includes Image assets; every other kind leaves them out", async () => {
  const call = caller(imageWorld());
  const any = (await call("find", { verb: "search", kind: "any", limit: 50 }))
    .value.items;
  const image = any.find((item) => item.id === PICTURE);
  assert.equal(image?.kind, "image");
  assert.equal(image.directive, PICTURE_MARKDOWN);
  for (const want of [
    "diagram",
    "story",
    "element",
    "include",
    "section",
    "catalog",
  ]) {
    const items = (
      await call("find", { verb: "search", kind: want, limit: 50 })
    ).value.items;
    assert.ok(
      items.every((item) => item.kind !== "image" && item.id !== PICTURE),
      want,
    );
  }
});

// DG-261 (RS-23 contract §10): find kind "project" lists the
// project files a person may read with the ::project directive that shows
// the project's card; "any" includes them and every other kind leaves them out.
const PROJECT = ID(11);
const PROJECT_YAML = `project: "1"\nname: Atlas\ntype: product\nstage: testing\n`;
function projectWorld() {
  return world({
    documents: {
      [NOTE]: documentOf(NOTE, "Note", "doc", { publicationId: ID(77) }),
      [DIAGRAM]: documentOf(DIAGRAM, "Shop", "diagram"),
      [PROJECT]: documentOf(PROJECT, "Atlas project", "project"),
    },
    revisions: {
      [NOTE]: revisionOf(NOTE, MARKDOWN),
      [DIAGRAM]: revisionOf(DIAGRAM, DIAGRAM_YAML),
      [PROJECT]: revisionOf(PROJECT, PROJECT_YAML),
    },
  });
}
const PROJECT_DIRECTIVE = `::project{ref="ws/${PROJECT}"}`;

test("find search want project lists project files with their ::project directive (DG-261)", async () => {
  const call = caller(projectWorld());
  const page = await call("find", { verb: "search", kind: "project" });
  assert.equal(page.ok, true, JSON.stringify(page.value));
  assert.deepEqual(page.value.items, [
    {
      source: "ws",
      id: PROJECT,
      kind: "project",
      folderId: ID(1),
      title: "Atlas project",
      reference: `ws/${PROJECT}`,
      directive: PROJECT_DIRECTIVE,
    },
  ]);
  // The directive parses back as a ::project naming the file, no diagnostic.
  const parsed = parseDocumentBody(`${PROJECT_DIRECTIVE}\n`);
  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(parsed.directives[0].name, "project");
  assert.deepEqual(parsed.directives[0].ref, {
    form: "ws",
    documentId: PROJECT,
  });
  const searched = await call("find", {
    verb: "search",
    kind: "project",
    query: "atlas",
  });
  assert.deepEqual(
    searched.value.items.map((item) => [item.id, item.directive]),
    [[PROJECT, PROJECT_DIRECTIVE]],
  );
  // Only what a read returned: the search adds no project it did not list.
  const none = await call("find", {
    verb: "search",
    kind: "project",
    query: "shop",
  });
  assert.deepEqual(none.value.items, []);
});

test("kind any includes project files; every other kind leaves them out (DG-261)", async () => {
  const call = caller(projectWorld());
  const any = (await call("find", { verb: "search", kind: "any", limit: 50 }))
    .value.items;
  const project = any.find((item) => item.id === PROJECT);
  assert.equal(project?.kind, "project");
  assert.equal(project.directive, PROJECT_DIRECTIVE);
  for (const want of [
    "diagram",
    "story",
    "element",
    "include",
    "section",
    "catalog",
    "image",
  ]) {
    const items = (
      await call("find", { verb: "search", kind: want, limit: 50 })
    ).value.items;
    assert.ok(
      items.every((item) => item.kind !== "project" && item.id !== PROJECT),
      want,
    );
  }
});

test("find parts with documentId naming a project file lists its own card only (DG-261)", async () => {
  const call = caller(projectWorld());
  for (const want of ["any", "project"]) {
    const result = await call("find", {
      verb: "parts",
      documentId: PROJECT,
      kind: want,
    });
    assert.equal(result.ok, true, JSON.stringify(result.value));
    assert.equal(result.value.document.kind, "project");
    assert.deepEqual(result.value.parts, [
      { type: "project", title: "Atlas project", directive: PROJECT_DIRECTIVE },
    ]);
    assert.equal(JSON.stringify(result.value).includes("testing"), false);
  }
  const other = await call("find", {
    verb: "parts",
    documentId: PROJECT,
    kind: "diagram",
  });
  assert.deepEqual(other.value.parts, []);
  assert.match(other.value.notes[0], /kind "project"/);
});

// DG-258 (RS-22 contract §10): find kind "product" lists the
// product files a person may read with the ::product directive that shows the
// product's card; "any" includes them and every other kind leaves them out.
const PRODUCT = ID(12);
const PRODUCT_YAML = `name: Data Gateway\nslug: data-gateway\nsummary: Moves data.\n`;
function productWorld() {
  return world({
    documents: {
      [NOTE]: documentOf(NOTE, "Note", "doc", { publicationId: ID(77) }),
      [DIAGRAM]: documentOf(DIAGRAM, "Shop", "diagram"),
      [PRODUCT]: documentOf(PRODUCT, "Data Gateway", "product"),
    },
    revisions: {
      [NOTE]: revisionOf(NOTE, MARKDOWN),
      [DIAGRAM]: revisionOf(DIAGRAM, DIAGRAM_YAML),
      [PRODUCT]: revisionOf(PRODUCT, PRODUCT_YAML),
    },
  });
}
const PRODUCT_DIRECTIVE = `::product{ref="ws/${PRODUCT}"}`;

test("find search want product lists product files with their ::product directive (DG-258)", async () => {
  const call = caller(productWorld());
  const page = await call("find", { verb: "search", kind: "product" });
  assert.equal(page.ok, true, JSON.stringify(page.value));
  assert.deepEqual(page.value.items, [
    {
      source: "ws",
      id: PRODUCT,
      kind: "product",
      folderId: ID(1),
      title: "Data Gateway",
      reference: `ws/${PRODUCT}`,
      directive: PRODUCT_DIRECTIVE,
    },
  ]);
  const parsed = parseDocumentBody(`${PRODUCT_DIRECTIVE}\n`);
  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(parsed.directives[0].name, "product");
  assert.deepEqual(parsed.directives[0].ref, {
    form: "ws",
    documentId: PRODUCT,
  });
});

test("kind any includes product files; every other kind leaves them out (DG-258)", async () => {
  const call = caller(productWorld());
  const any = (await call("find", { verb: "search", kind: "any", limit: 50 }))
    .value.items;
  const product = any.find((item) => item.id === PRODUCT);
  assert.equal(product?.kind, "product");
  assert.equal(product.directive, PRODUCT_DIRECTIVE);
  for (const want of [
    "diagram",
    "story",
    "element",
    "include",
    "section",
    "catalog",
    "image",
    "project",
  ]) {
    const items = (
      await call("find", { verb: "search", kind: want, limit: 50 })
    ).value.items;
    assert.ok(
      items.every((item) => item.kind !== "product" && item.id !== PRODUCT),
      want,
    );
  }
});

test("find parts with documentId naming a product file lists its own card only (DG-258)", async () => {
  const call = caller(productWorld());
  for (const want of ["any", "product"]) {
    const result = await call("find", {
      verb: "parts",
      documentId: PRODUCT,
      kind: want,
    });
    assert.equal(result.ok, true, JSON.stringify(result.value));
    assert.equal(result.value.document.kind, "product");
    assert.deepEqual(result.value.parts, [
      { type: "product", title: "Data Gateway", directive: PRODUCT_DIRECTIVE },
    ]);
    assert.equal(JSON.stringify(result.value).includes("Moves data"), false);
  }
  const other = await call("find", {
    verb: "parts",
    documentId: PRODUCT,
    kind: "diagram",
  });
  assert.deepEqual(other.value.parts, []);
  assert.match(other.value.notes[0], /kind "product"/);
});

test("find parts with documentId naming an Image asset returns no parts", async () => {
  const call = caller(imageWorld());
  for (const want of ["any", "image", "include"]) {
    const result = await call("find", {
      verb: "parts",
      documentId: PICTURE,
      kind: want,
    });
    assert.equal(result.ok, true, JSON.stringify(result.value));
    assert.equal(result.value.document.kind, "image");
    assert.deepEqual(result.value.parts, []);
    assert.equal(JSON.stringify(result.value).includes("Boxes"), false);
  }
});

// DG-533 K11 (unit): find kind "whiteboard" lists the boards a person may
// read with their reference and, with the web origin, the link where the
// board opens; every other kind leaves it out. DG-540: with its ::whiteboard
// line, and verb parts lists its frames, named areas and steps.
// What a person may not read is the search route's (DB suite managed-mcp).
const BOARD = ID(12);
const BOARD_YAML = [
  "whiteboard: 1",
  "title: Release board",
  "objects:",
  "  - { id: n1, type: sticky, box: { x: 10, y: 10, w: 100, h: 80 }, text: Ship }",
  "  - { id: f1, type: frame, title: Now, box: { x: 0, y: 0, w: 300, h: 200 }, members: [n1] }",
  "areas:",
  "  - { id: a1, name: Later, rect: { x: 400, y: 0, w: 300, h: 200 } }",
  "  - { id: a2, name: 'Say \"hi\"', rect: { x: 800, y: 0, w: 300, h: 200 } }",
  "steps:",
  "  - { id: s1, title: Start, view: { frame: f1 } }",
  "  - { id: s2, view: { area: a1 } }",
  "",
].join("\n");
function boardWorld() {
  return world({
    documents: {
      [NOTE]: documentOf(NOTE, "Note", "doc", { publicationId: ID(77) }),
      [DIAGRAM]: documentOf(DIAGRAM, "Shop", "diagram"),
      [BOARD]: documentOf(BOARD, "Release board", "whiteboard"),
    },
    revisions: {
      [NOTE]: revisionOf(NOTE, MARKDOWN),
      [DIAGRAM]: revisionOf(DIAGRAM, DIAGRAM_YAML),
      [BOARD]: revisionOf(BOARD, BOARD_YAML),
    },
  });
}

test("DG-533, DG-540: find kind whiteboard lists boards with a link and their line; other kinds leave them out", async () => {
  const origin = "https://atlas.example.test";
  const call = caller(boardWorld(), { appOrigin: origin });
  const expected = {
    source: "ws",
    id: BOARD,
    kind: "whiteboard",
    folderId: FOLDER,
    title: "Release board",
    reference: `ws/${BOARD}`,
    directive: `::whiteboard{ref="ws/${BOARD}"}`,
    viewUrl: `${origin}/#m/doc/${BOARD}`,
  };
  const listed = await call("find", { verb: "search", kind: "whiteboard" });
  assert.equal(listed.ok, true, JSON.stringify(listed.value));
  assert.deepEqual(listed.value.items, [expected]);
  const searched = await call("find", {
    verb: "search",
    kind: "whiteboard",
    query: "release",
  });
  assert.equal(searched.ok, true, JSON.stringify(searched.value));
  assert.deepEqual(
    searched.value.items.map((item) => [item.id, item.viewUrl, item.directive]),
    [[BOARD, expected.viewUrl, expected.directive]],
  );
  // A search without a kind finds the board too, with its link and its
  // line, by its text or as one of the person's documents.
  for (const args of [{ query: "release" }, {}]) {
    const any = await call("find", { verb: "search", ...args, limit: 50 });
    assert.equal(any.ok, true, JSON.stringify(any.value));
    const found = any.value.items.find((item) => item.id === BOARD);
    assert.deepEqual(
      [found?.viewUrl, found?.directive],
      [expected.viewUrl, expected.directive],
      JSON.stringify(args),
    );
  }
  // Without the web origin the reference stays and no link is invented.
  const bare = await caller(boardWorld())("find", {
    verb: "search",
    kind: "whiteboard",
  });
  const { viewUrl: _link, ...withoutLink } = expected;
  assert.deepEqual(bare.value.items, [withoutLink]);
  for (const want of ["diagram", "story", "element", "include", "section"]) {
    const items = (
      await call("find", { verb: "search", kind: want, limit: 50 })
    ).value.items;
    assert.ok(
      items.every((item) => item.id !== BOARD),
      want,
    );
  }
});

test("DG-540: find verb parts lists a board, its frames, named areas and steps with their lines", async () => {
  const call = caller(boardWorld());
  const line = (scope) =>
    scope === undefined
      ? `::whiteboard{ref="ws/${BOARD}"}`
      : `::whiteboard{ref="ws/${BOARD}" scope="${scope}"}`;
  for (const kind of ["any", "whiteboard"]) {
    const parts = await call("find", {
      verb: "parts",
      documentId: BOARD,
      kind,
    });
    assert.equal(parts.ok, true, JSON.stringify(parts.value));
    assert.deepEqual(parts.value.parts, [
      { type: "whiteboard", title: "Release board", directive: line() },
      { type: "frame", id: "f1", title: "Now", directive: line("frame:f1") },
      { type: "area", title: "Later", directive: line("area:Later") },
      // A name the grammar cannot quote is listed without a line.
      { type: "area", title: 'Say "hi"' },
      { type: "step", id: "s1", title: "Start", directive: line("steps:s1") },
      { type: "step", id: "s2", directive: line("steps:s2") },
    ]);
    assert.equal(parts.value.notes, undefined);
  }
  const other = await call("find", {
    verb: "parts",
    documentId: BOARD,
    kind: "diagram",
  });
  assert.deepEqual(other.value.parts, []);
  assert.match(other.value.notes[0], /kind "whiteboard" lists it/);
});
