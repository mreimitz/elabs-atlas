/**
 * DG-611 (milestone 6): a single document read tells where a story, document or diagram gets its
 * design from. The rule (`singleDocumentDesign`), the hidden folder, a design read that fails
 * beside a document that answers, the composed adapter, and the three MCP reads. The HTTP form is
 * in managed-read-routes.test.mjs, the browser's guard in managed-ui-client.test.mjs, PostgreSQL
 * in scripts/integration/hosted-folder-design-systems.test.mjs.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { domainReadAdapter } from "../../server/managed/composition.mjs";
import {
  documentDesigns,
  optionalDesign,
  singleDocumentDesign,
} from "../../server/managed/listing-designs.mjs";
import { createMcpProtocol } from "../../server/managed/mcp/protocol.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import {
  createManagedReadServices,
  readableFolder,
} from "../../server/managed/read-services.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { ownChoice } from "../../src/spec/theme-resolution.mjs";
import { NOW, fixture } from "./managed-policy-fixtures.mjs";

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const FOLLOWS = "---\ntitle: Follows\n---\n\n# Follows\n";
const CHOOSES = "---\ntitle: Chooses\ndesign: whitepaper\n---\n\n# Chooses\n";
const SYSTEM = {
  publicationId: id(80),
  documentId: id(81),
  version: "1.0.0",
  members: [],
  name: "alpha",
  manifest: { label: "Alpha" },
};
const NOTE = {
  id: id(1),
  folderId: id(30),
  kind: "doc",
  headRevisionId: id(40),
  publicationId: null,
};

/** The design of `document` whose head is `text`, `setting` being its nearest folder setting. */
function designOf(document, { text = FOLLOWS, setting = null, ...options }) {
  const tx = {
    folderDesignSystems: {
      nearest: async (ids) =>
        new Map(setting ? ids.map((one) => [one, setting]) : []),
    },
    designRecords: {
      revisionTexts: async (ids) => new Map(ids.map((one) => [one, text])),
    },
  };
  return singleDocumentDesign(tx, document, {
    headRevisionId: document.headRevisionId,
    readable: async () => true,
    mayRead: async () => true,
    tenantId: id(9),
    sourceFolder: async () => null,
    load: async () => ({ packages: [SYSTEM] }),
    // The order of design-resolution.mjs, with the raw ids its answer carries.
    resolve: async (subject) => ({
      package: { publicationId: SYSTEM.publicationId },
      theme: {},
      source: ownChoice("document", subject.data)
        ? { step: "own", folderId: null, packageId: null }
        : subject.folder
          ? { step: "folder", ...subject.folder }
          : { step: "default", folderId: null, packageId: null },
    }),
    ...options,
  });
}

test("DG-611: a document's design says own, folder or default", async () => {
  const setting = { folderId: id(31), packageId: SYSTEM.documentId };
  const named = async (folderId) => ({ id: folderId, name: "Brand" });
  assert.deepEqual(
    await designOf(NOTE, { text: CHOOSES, setting, sourceFolder: named }),
    { name: "Alpha", chosen: true, source: { step: "own", folder: null } },
  );
  assert.deepEqual(await designOf(NOTE, { setting, sourceFolder: named }), {
    name: "Alpha",
    chosen: false,
    source: { step: "folder", folder: { id: id(31), name: "Brand" } },
  });
  // Nothing chosen anywhere is "default", not null.
  assert.deepEqual(await designOf(NOTE, { sourceFolder: named }), {
    name: "Alpha",
    chosen: false,
    source: { step: "default", folder: null },
  });
});

test("DG-611: a folder the caller may not read is not named: no id, no name, no system name", async () => {
  const { facts, actors } = fixture();
  facts.folders.restricted.name = "Secret plans";
  const setting = { folderId: "restricted", packageId: SYSTEM.documentId };
  const read = (actor, mayRead) =>
    designOf(NOTE, {
      setting,
      mayRead: async () => mayRead,
      sourceFolder: async (folderId) =>
        readableFolder(facts, actor, NOW, folderId),
    });
  const hidden = await read(actors.bob, false);
  assert.deepEqual(hidden, {
    name: null,
    chosen: false,
    source: { step: "folder", folder: null },
  });
  assert.doesNotMatch(JSON.stringify(hidden), /restricted|Secret|Alpha|0081/);
  assert.deepEqual((await read(actors["restricted-owner"], true)).source, {
    step: "folder",
    folder: { id: "restricted", name: "Secret plans" },
  });
});

test("DG-611: another kind and a head that moved answer null; the document is not changed", async () => {
  assert.equal(await designOf({ ...NOTE, kind: "image" }, {}), null);
  assert.equal(await designOf(NOTE, { headRevisionId: id(41) }), null);
  const document = { ...NOTE };
  assert.ok(await designOf(document, {}));
  assert.deepEqual(document, NOTE);
});

test("DG-611: a design nothing resolves answers null, not an error", async () => {
  assert.equal(await designOf(NOTE, { resolve: async () => null }), null);
});

test("DG-611: a list item carries no source", async () => {
  const items = [{ ...NOTE }];
  await documentDesigns(
    {
      folderDesignSystems: { nearest: async () => new Map() },
      designRecords: {
        revisionTexts: async () => new Map([[NOTE.headRevisionId, FOLLOWS]]),
      },
    },
    items,
    {
      readable: async () => true,
      mayRead: async () => true,
      tenantId: id(9),
      load: async () => ({ packages: [SYSTEM] }),
      resolve: async () => ({
        package: { publicationId: SYSTEM.publicationId },
        theme: {},
        source: { step: "default", folderId: null, packageId: null },
      }),
    },
  );
  assert.deepEqual(items[0].design, { name: "Alpha", chosen: false });
});

test("DG-611: a failed design read answers null and logs its code alone; missing rights log nothing", async () => {
  const logged = [];
  const log = (entry) => logged.push(entry);
  const failing = (error) => async () => {
    throw error;
  };
  for (const code of ["not-found", "forbidden", "authentication-required"])
    assert.equal(
      await optionalDesign(failing(new StoreError(code)), log),
      null,
      code,
    );
  // The call the read belongs to timed out: that is recorded with the call.
  const closed = new StoreError("transaction-closed");
  for (const error of [
    closed,
    Object.assign(new Error("unavailable"), {
      code: "unavailable",
      cause: closed,
    }),
  ])
    assert.equal(await optionalDesign(failing(error), log), null);
  assert.deepEqual(logged, []);
  const failure = Object.assign(new Error("relation Secret plans"), {
    code: "42P01",
  });
  assert.equal(await optionalDesign(failing(failure), log), null);
  assert.deepEqual(logged, [
    { level: "warn", event: "document-design-failed", code: "42P01" },
  ]);
  // A logger that throws changes no answer.
  assert.equal(
    await optionalDesign(failing(failure), () => {
      throw new Error("log");
    }),
    null,
  );
  assert.deepEqual(await optionalDesign(async () => ({ name: null }), log), {
    name: null,
  });
});

const ACTOR = { id: id(100), tenantId: id(9) };
const ETAG = `"${"a".repeat(43)}"`;
const STORY = `---
title: Plan
---

--- {#s-one}
# One
`;
const documentOf = (n, kind) => ({
  id: id(n),
  folderId: id(30),
  title: "Payments",
  kind,
  visibility: "shared",
  ownerId: id(100),
  headRevisionId: id(1000 + n),
  publicationId: null,
  lineage: null,
  deletedAt: null,
  version: "1",
});
const DOCS = {
  doc: documentOf(1, "doc"),
  diagram: documentOf(2, "diagram"),
  story: documentOf(3, "story"),
};
const TEXTS = {
  doc: FOLLOWS,
  diagram: 'diagram: "1"\ntitle: Payments\nnodes: []\n',
  story: STORY,
};
const DESIGN = {
  name: "Alpha",
  chosen: false,
  source: { step: "folder", folder: { id: id(31), name: "Brand" } },
};

/** The MCP tools over `reads`; `published` answers a document whose head is refused. */
function toolsOver({ getDocumentDesign, published } = {}) {
  const calls = [];
  const found = (documentId) =>
    Object.values(DOCS).find((document) => document.id === documentId);
  const never = async () => {
    throw new StoreError("not-found");
  };
  const reads = {
    getDocument: async ({ documentId }) => {
      calls.push("getDocument");
      const value = found(documentId);
      if (!value || published) throw new StoreError("not-found");
      return { value: structuredClone(value), etag: ETAG };
    },
    getRevision: async ({ documentId, revisionId }) => ({
      id: revisionId,
      documentId,
      yaml: TEXTS[found(documentId).kind],
    }),
    listDocuments: never,
    ...(getDocumentDesign
      ? {
          getDocumentDesign: async (input) => {
            calls.push("getDocumentDesign");
            return getDocumentDesign(input);
          },
        }
      : {}),
  };
  const tools = createManagedTools({
    reads,
    writes: {},
    history: {},
    deletions: { getDeleted: never },
    personal: {},
    moves: {},
    proposals: {
      getPublishedDocument: published
        ? async ({ documentId }) => ({
            document: { ...found(documentId), publicationId: id(88) },
            publication: { id: id(88), documentId, revisionId: id(89) },
            snapshot: { root: { yaml: FOLLOWS } },
          })
        : never,
      listLibrary: never,
      searchDocuments: never,
    },
    references: {
      revisionReferences: async () => ({ embeds: [] }),
      publicationReferences: async () => ({ embeds: [] }),
    },
    stories: {
      contract: async () => ({}),
      manifest: never,
      createStory: never,
    },
    catalog: { readAll: async () => ({ entries: [], problems: [] }) },
    layout: {},
    sessions: { read() {} },
  });
  const protocol = createMcpProtocol({ tools });
  const call = async (name, args) => {
    const message = {
      kind: "request",
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    };
    const response = await protocol.request(message, {
      actor: ACTOR,
      requestId: "r",
      logger() {},
      bodyBytes: Buffer.byteLength(JSON.stringify(message)),
    });
    assert.ok(response.result, JSON.stringify(response));
    const value = JSON.parse(response.result.content[0].text);
    assert.notEqual(response.result.isError, true, JSON.stringify(value));
    return value;
  };
  return { call, calls };
}
const READS = [
  ["document_read", { documentId: DOCS.doc.id }, "doc"],
  ["diagram_read", { documentId: DOCS.diagram.id }, "diagram"],
  ["story", { verb: "read", documentId: DOCS.story.id }, "story"],
];

test("DG-611: document_read, diagram_read and story read answer the head's design in document", async () => {
  for (const [name, args, kind] of READS) {
    const asked = [];
    const { call, calls } = toolsOver({
      getDocumentDesign: async (input) => {
        asked.push(input);
        return DESIGN;
      },
    });
    const { document } = await call(name, args);
    assert.deepEqual(document, { ...DOCS[kind], design: DESIGN }, name);
    // Once, after the document, for the very head that was answered.
    assert.deepEqual(asked, [{ actor: ACTOR, document: DOCS[kind] }], name);
    assert.ok(
      calls.indexOf("getDocumentDesign") > calls.indexOf("getDocument"),
      name,
    );
  }
});

test("DG-611: a published-only reader and a named revision are told no design, and none is read", async () => {
  const live = toolsOver({
    getDocumentDesign: async () => DESIGN,
    published: true,
  });
  const published = await live.call("document_read", {
    documentId: DOCS.doc.id,
  });
  assert.equal(published.source, "publication");
  assert.equal(published.document.design, null);
  assert.equal(live.calls.includes("getDocumentDesign"), false);

  const named = toolsOver({ getDocumentDesign: async () => DESIGN });
  const revision = await named.call("document_read", {
    documentId: DOCS.doc.id,
    revisionId: DOCS.doc.headRevisionId,
  });
  assert.equal(revision.document.design, null);
  assert.equal(named.calls.includes("getDocumentDesign"), false);
});

test("DG-611: a tool that reads a document for another purpose does not read its design", async () => {
  const { call, calls } = toolsOver({ getDocumentDesign: async () => DESIGN });
  await call("find", { verb: "parts", documentId: DOCS.doc.id });
  assert.ok(calls.includes("getDocument"));
  assert.equal(calls.includes("getDocumentDesign"), false);
});

test("DG-611: when the design read fails in the store, each read still answers its document and one line is logged", async () => {
  const logged = [];
  const services = createManagedReadServices({
    store: {
      read: async () => {
        throw Object.assign(new Error("column secret of Payments"), {
          code: "42703",
        });
      },
    },
    tenantId: ACTOR.tenantId,
    clock: () => NOW,
    logger: (entry) => logged.push(entry),
  });
  const adapter = domainReadAdapter({
    tenantId: ACTOR.tenantId,
    pagination: {},
    readServices: services,
    historyServices: {},
  });
  for (const [name, args, kind] of READS) {
    logged.length = 0;
    const { call } = toolsOver({
      getDocumentDesign: adapter.getDocumentDesign,
    });
    const { document } = await call(name, args);
    assert.deepEqual(document, { ...DOCS[kind], design: null }, name);
    assert.deepEqual(
      logged,
      [{ level: "warn", event: "document-design-failed", code: "42703" }],
      name,
    );
  }
});

test("DG-611: the composed read asks for the head that was answered, and only for kinds with a design", async () => {
  const asked = [];
  const readServices = {
    revisionAuthors: async () => ({}),
    documentDesign: async (input) => {
      asked.push(input);
      return DESIGN;
    },
  };
  const adapterOf = (services) =>
    domainReadAdapter({
      tenantId: ACTOR.tenantId,
      pagination: {},
      readServices: services,
      historyServices: {},
    });
  const { getDocumentDesign } = adapterOf(readServices);
  for (const kind of ["whiteboard", "image", "theme"])
    assert.equal(
      await getDocumentDesign({ actor: ACTOR, document: documentOf(5, kind) }),
      null,
    );
  assert.deepEqual(asked, []);
  assert.equal(
    await getDocumentDesign({ actor: ACTOR, document: DOCS.story }),
    DESIGN,
  );
  assert.deepEqual(asked, [
    {
      actor: ACTOR,
      documentId: DOCS.story.id,
      headRevisionId: DOCS.story.headRevisionId,
    },
  ]);
  const without = adapterOf({ revisionAuthors: async () => ({}) });
  assert.equal(
    await without.getDocumentDesign({ actor: ACTOR, document: DOCS.story }),
    null,
  );
});
