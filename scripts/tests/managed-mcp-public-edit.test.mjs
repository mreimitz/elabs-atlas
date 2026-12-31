import test from "node:test";
import assert from "node:assert/strict";
import {
  PUBLIC_EDIT_REASONS,
  PUBLIC_GUARDED_TOOLS,
  publicEditing,
} from "../../server/managed/mcp/public-edit.mjs";
import { ERROR_HINTS, toolFailure } from "../../server/managed/mcp/errors.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { instructionsFor } from "../../server/managed/mcp/protocol.mjs";
import { DOCUMENT_GUIDE } from "../../server/managed/mcp/document-guide.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";

// DG-315 (owner decisions 2026-11-05): no MCP write changes Public without
// editLive; without it a save goes to the person's Personal copy.

const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const TENANT = "11111111-1111-4111-8111-111111111111";
const PUBLIC_ROOT = ID(1);
const ASSETS = ID(2);
const SUBFOLDER = ID(3);
const PERSONAL = ID(4);
const TEAM = ID(5);
const PUBLIC_DOC = ID(10);
const TEAM_DOC = ID(11);
const HEAD = ID(20);
const PUBLICATION = ID(30);
const OWNER = { id: ID(100) };
const READER = { id: ID(101) };

const FOLDERS = new Map([
  [PUBLIC_ROOT, { id: PUBLIC_ROOT, parentId: null, slot: "public-root" }],
  [ASSETS, { id: ASSETS, parentId: PUBLIC_ROOT, slot: "public-assets" }],
  [SUBFOLDER, { id: SUBFOLDER, parentId: ASSETS }],
  [PERSONAL, { id: PERSONAL, parentId: null }],
  [TEAM, { id: TEAM, parentId: null }],
]);

/** Fake route adapters: the owner authors PUBLIC_DOC, the reader only reads its publication. */
function world() {
  const calls = [];
  const copies = [];
  const documents = new Map([
    [
      PUBLIC_DOC,
      {
        id: PUBLIC_DOC,
        folderId: SUBFOLDER,
        title: "Platform",
        kind: "diagram",
        visibility: "shared",
        headRevisionId: HEAD,
        publicationId: PUBLICATION,
        deletedAt: null,
      },
    ],
    [
      TEAM_DOC,
      {
        id: TEAM_DOC,
        folderId: TEAM,
        title: "Team",
        kind: "diagram",
        visibility: "shared",
        headRevisionId: HEAD,
        publicationId: null,
        deletedAt: null,
      },
    ],
  ]);
  const visible = (actor, id) =>
    copies.some((c) => c.id === id && c.authorId === actor.id) ||
    (actor.id === OWNER.id && documents.has(id)) ||
    (id === TEAM_DOC && actor.id === READER.id);
  const reads = {
    async getDocument({ actor, documentId }) {
      calls.push(["getDocument", documentId]);
      if (!visible(actor, documentId)) throw new StoreError("not-found");
      const copy = copies.find((c) => c.id === documentId);
      if (copy) return { value: copy, etag: `"copy-${copy.version}"` };
      return { value: documents.get(documentId), etag: '"head"' };
    },
    async getFolder({ folderId }) {
      calls.push(["getFolder", folderId]);
      const folder = FOLDERS.get(folderId);
      if (!folder) throw new StoreError("not-found");
      return { value: folder };
    },
    async getRevision({ documentId, revisionId }) {
      calls.push(["getRevision", documentId]);
      const copy = copies.find((c) => c.id === documentId);
      return {
        id: revisionId,
        reviewBasePublicationId: copy?.base ?? null,
      };
    },
  };
  const proposals = {
    async getPublishedDocument({ documentId }) {
      calls.push(["getPublishedDocument", documentId]);
      const d = documents.get(documentId);
      if (!d?.publicationId) throw new StoreError("not-found");
      return {
        document: d,
        publication: { id: d.publicationId, revisionId: HEAD },
      };
    },
  };
  const copyAdapter = {
    async createCopy({ actor, input }) {
      calls.push(["createCopy", input]);
      const copy = {
        id: ID(200 + copies.length),
        folderId: input.destinationFolderId ?? PERSONAL,
        title: input.title ?? "Platform (copy)",
        kind: "diagram",
        visibility: "private",
        authorId: actor.id,
        headRevisionId: ID(300 + copies.length),
        lineage: { sourceDocumentId: PUBLIC_DOC },
        base: input.sourcePublicationId,
        version: 1,
        updatedAt: `2026-11-05T10:0${copies.length}:00Z`,
      };
      copies.push(copy);
      return { value: { id: copy.id }, etag: '"copy"' };
    },
  };
  const listMine = async (actor) =>
    copies.filter((c) => c.authorId === actor.id);
  return { calls, copies, documents, reads, proposals, copyAdapter, listMine };
}

/** A save tool shaped like diagram_write: records what it was asked. */
function saveTool(name = "diagram_write") {
  const runs = [];
  return {
    runs,
    tool: {
      name,
      description: "Save.",
      inputSchema: {
        type: "object",
        properties: {
          documentId: { type: "string" },
          etag: { type: "string" },
          expectedRevisionId: { type: "string" },
          reviewBasePublicationId: { type: "string" },
          yaml: { type: "string" },
          dryRun: { type: "boolean" },
        },
        additionalProperties: false,
      },
      mapError: (error) => ({ mapped: error.code }),
      run: async ({ args }) => {
        runs.push(args);
        return { revision: { id: ID(400 + runs.length) }, etag: '"saved"' };
      },
    },
  };
}

function guarded(w, tool) {
  return publicEditing({
    reads: w.reads,
    proposals: w.proposals,
    copies: w.copyAdapter,
    listMine: w.listMine,
  }).guard(tool);
}

const context = (actor, args) => ({
  actor,
  args,
  requestId: "request",
  state: {},
});
const AS_AUTHOR = {
  documentId: PUBLIC_DOC,
  etag: '"head"',
  expectedRevisionId: HEAD,
  yaml: "x",
};
const AS_READER = {
  documentId: PUBLIC_DOC,
  etag: `"${PUBLICATION}"`,
  expectedRevisionId: HEAD,
  yaml: "x",
};

async function refusal(promise, ctx, tool) {
  const error = await promise.then(
    () => assert.fail("expected a refusal"),
    (e) => e,
  );
  return {
    error,
    mapped: tool.mapError(error),
    extra: tool.errorExtra(ctx.state),
  };
}

test("every guarded tool takes editLive and says so", () => {
  const w = world();
  for (const name of PUBLIC_GUARDED_TOOLS) {
    const tool = guarded(w, { ...saveTool(name).tool, name });
    assert.equal(tool.inputSchema.properties.editLive.type, "boolean", name);
    assert.match(
      tool.inputSchema.properties.editLive.description,
      /only after the person confirmed/,
      name,
    );
    assert.match(tool.description, /editLive/, name);
  }
  // An unguarded tool is returned as it is.
  const read = { ...saveTool("diagram_read").tool };
  assert.equal(guarded(w, read), read);
});

test("a reader's save of a Public document lands in a new Personal copy", async () => {
  const w = world();
  const { tool, runs } = saveTool();
  const save = guarded(w, tool);
  const result = await save.run(context(READER, AS_READER));
  assert.equal(w.copies.length, 1);
  const [copy] = w.copies;
  assert.deepEqual(
    w.calls.filter(([m]) => m === "createCopy").map(([, input]) => input),
    [{ sourcePublicationId: PUBLICATION }],
  );
  // The tool ran once, on the copy, with the copy's preconditions and the
  // publication as its review base; editLive never reaches it.
  assert.deepEqual(runs, [
    {
      documentId: copy.id,
      etag: '"copy-1"',
      expectedRevisionId: copy.headRevisionId,
      reviewBasePublicationId: PUBLICATION,
      yaml: "x",
    },
  ]);
  assert.equal(result.live, false);
  assert.equal(result.reusedCopy, false);
  assert.equal(result.etag, '"saved"');
  assert.equal(result.savedTo.documentId, copy.id);
  assert.deepEqual(result.copiedFrom, {
    documentId: PUBLIC_DOC,
    title: "Platform",
    publicationId: PUBLICATION,
  });
  assert.deepEqual(result.next, {
    tool: "proposal_submit",
    targetDocumentId: PUBLIC_DOC,
    submittedDocumentId: copy.id,
    submittedRevisionId: ID(401),
    expectedPublicationId: PUBLICATION,
  });
  assert.match(result.message, /Public is unchanged/);
});

test("DG-574: a reader's save of a chart that belongs to a Public document says to copy the document", async () => {
  const w = world();
  // A publication does not name the document; the copy service refuses.
  w.copyAdapter.createCopy = async () => {
    throw new StoreError("owned-by-parent");
  };
  const { tool, runs } = saveTool();
  const save = guarded(w, tool);
  const ctx = context(READER, AS_READER);
  const { extra } = await refusal(save.run(ctx), ctx, save);
  assert.equal(extra.reason, PUBLIC_EDIT_REASONS.required);
  assert.match(extra.hint, /document_copy/);
  assert.match(extra.hint, /verb local-copy/);
  assert.equal(runs.length, 0);
});

test("a second save reuses the copy based on the current publication", async () => {
  const w = world();
  const { tool, runs } = saveTool();
  const save = guarded(w, tool);
  await save.run(context(READER, AS_READER));
  const second = await save.run(context(READER, AS_READER));
  assert.equal(w.copies.length, 1);
  assert.equal(second.reusedCopy, true);
  assert.equal(runs[1].documentId, w.copies[0].id);
  // A copy based on an older publication is not reused.
  w.copies[0].base = ID(31);
  const third = await save.run(context(READER, AS_READER));
  assert.equal(third.reusedCopy, false);
  assert.equal(w.copies.length, 2);
});

test("an owner's save without editLive also copies; with editLive it is live", async () => {
  const w = world();
  const { tool, runs } = saveTool();
  const save = guarded(w, tool);
  const copied = await save.run(context(OWNER, AS_AUTHOR));
  assert.equal(copied.live, false);
  assert.equal(w.copies.length, 1);
  assert.notEqual(runs[0].documentId, PUBLIC_DOC);
  const live = await save.run(context(OWNER, { ...AS_AUTHOR, editLive: true }));
  assert.equal(live.live, true);
  assert.equal(runs[1].documentId, PUBLIC_DOC);
  assert.equal(w.copies.length, 1);
});

test("a reader with editLive is refused before any write", async () => {
  const w = world();
  const { tool, runs } = saveTool();
  const save = guarded(w, tool);
  const ctx = context(READER, { ...AS_READER, editLive: true });
  const { mapped, extra } = await refusal(save.run(ctx), ctx, save);
  assert.equal(mapped.status, 403);
  assert.equal(mapped.code, "forbidden");
  assert.equal(extra.reason, PUBLIC_EDIT_REASONS.refused);
  assert.match(extra.hint, /Drop editLive/);
  assert.deepEqual(runs, []);
  assert.equal(w.copies.length, 0);
});

test("a stale basis is refused as an ordinary stale save, with no copy", async () => {
  const w = world();
  const { tool, runs } = saveTool();
  const save = guarded(w, tool);
  const stale = context(READER, { ...AS_READER, etag: '"other"' });
  const { error } = await refusal(save.run(stale), stale, save);
  assert.equal(error.code, "precondition-failed");
  const unknown = context(READER, {
    ...AS_READER,
    expectedRevisionId: ID(99),
  });
  assert.equal(
    (await refusal(save.run(unknown), unknown, save)).error.code,
    "conflict",
  );
  assert.deepEqual(runs, []);
  assert.equal(w.copies.length, 0);
  // The bare publication id is the same basis.
  await save.run(context(READER, { ...AS_READER, etag: PUBLICATION }));
  assert.equal(w.copies.length, 1);
});

test("a dry run makes no copy: an author's checks Public, a reader's is refused", async () => {
  const w = world();
  const { tool, runs } = saveTool();
  const save = guarded(w, tool);
  await save.run(context(OWNER, { ...AS_AUTHOR, dryRun: true }));
  assert.equal(runs[0].documentId, PUBLIC_DOC);
  const ctx = context(READER, { ...AS_READER, dryRun: true });
  const { mapped, extra } = await refusal(save.run(ctx), ctx, save);
  assert.equal(mapped.status, 409);
  assert.equal(extra.reason, PUBLIC_EDIT_REASONS.dryRun);
  assert.equal(w.copies.length, 0);
});

test("outside Public nothing changes: the tool runs as asked", async () => {
  const w = world();
  const { tool, runs } = saveTool();
  const save = guarded(w, tool);
  const args = { ...AS_READER, documentId: TEAM_DOC, editLive: false };
  const result = await save.run(context(READER, args));
  assert.deepEqual(runs, [args]);
  assert.equal(Object.hasOwn(result, "live"), false);
  assert.equal(w.copies.length, 0);
});

test("a change with no copy needs editLive in Public and an author", async () => {
  const w = world();
  const runs = [];
  const rename = guarded(w, {
    ...saveTool("diagram_rename").tool,
    run: async ({ args }) => (runs.push(args), { document: {} }),
  });
  const ctx = context(OWNER, { documentId: PUBLIC_DOC, title: "New" });
  const required = await refusal(rename.run(ctx), ctx, rename);
  assert.equal(required.mapped.status, 409);
  assert.equal(required.mapped.code, "conflict");
  assert.equal(required.extra.reason, PUBLIC_EDIT_REASONS.required);
  assert.match(required.extra.hint, /Ask the person first/);
  const reader = context(READER, {
    documentId: PUBLIC_DOC,
    title: "New",
    editLive: true,
  });
  assert.equal(
    (await refusal(rename.run(reader), reader, rename)).mapped.status,
    403,
  );
  assert.deepEqual(runs, []);
  const live = await rename.run(
    context(OWNER, { documentId: PUBLIC_DOC, title: "New", editLive: true }),
  );
  assert.equal(live.live, true);
  assert.equal(runs.length, 1);
});

test("a create in a Public folder goes to Personal unless editLive", async () => {
  const w = world();
  const runs = [];
  const create = guarded(w, {
    ...saveTool("diagram_create").tool,
    run: async ({ args }) => (
      runs.push(args),
      { document: { id: ID(500), headRevisionId: ID(501) } }
    ),
  });
  const result = await create.run(
    context(READER, { folderId: SUBFOLDER, title: "Draft" }),
  );
  assert.deepEqual(runs[0], { title: "Draft" });
  assert.equal(result.live, false);
  assert.equal(result.createdIn, "personal");
  assert.deepEqual(result.next, {
    tool: "proposal_submit",
    targetFolderId: SUBFOLDER,
    submittedDocumentId: ID(500),
    submittedRevisionId: ID(501),
    expectedPublicationId: null,
  });
  const live = await create.run(
    context(OWNER, { folderId: SUBFOLDER, title: "Live", editLive: true }),
  );
  assert.equal(runs[1].folderId, SUBFOLDER);
  assert.equal(live.live, true);
  // A Personal folder is not Public: unchanged.
  await create.run(context(READER, { folderId: PERSONAL, title: "Mine" }));
  assert.deepEqual(runs[2], { folderId: PERSONAL, title: "Mine" });
});

test("the story facade's verb validate checks a Public folder's create at the Personal top unless editLive", async () => {
  // DG-227: its folder check is verb create's dry run, so it follows the same redirect.
  const w = world();
  const runs = [];
  const story = guarded(w, {
    ...saveTool("story").tool,
    run: async ({ args, personalTop }) => (
      runs.push({ args, personalTop }),
      { valid: true, checked: "create" }
    ),
  });
  const result = await story.run(
    context(READER, { verb: "validate", folderId: SUBFOLDER, text: "x" }),
  );
  assert.deepEqual(runs[0], {
    args: { verb: "validate", text: "x" },
    personalTop: true,
  });
  // A check creates nothing: no Personal create to propose.
  assert.deepEqual(result, { valid: true, checked: "create", live: false });
  const live = await story.run(
    context(OWNER, {
      verb: "validate",
      folderId: SUBFOLDER,
      text: "x",
      editLive: true,
    }),
  );
  assert.equal(runs[1].args.folderId, SUBFOLDER);
  assert.equal(runs[1].personalTop, undefined);
  assert.equal(live.live, true);
  // A Personal folder is not Public: unchanged.
  await story.run(
    context(READER, { verb: "validate", folderId: PERSONAL, text: "x" }),
  );
  assert.deepEqual(runs[2], {
    args: { verb: "validate", folderId: PERSONAL, text: "x" },
    personalTop: undefined,
  });
  // A verb the guard does not name (read) runs as it is, its Public folder untouched.
  await story.run(
    context(READER, { verb: "read", folderId: SUBFOLDER, text: "x" }),
  );
  assert.deepEqual(runs[3], {
    args: { verb: "read", folderId: SUBFOLDER, text: "x" },
    personalTop: undefined,
  });
});

test("DG-536: a whiteboard write in Public without editLive saves the Personal copy with the publication as its review base, and the next write reuses the copy", async () => {
  // The real whiteboard tool behind the guard: the guard names the publication only to a tool
  // that takes reviewBasePublicationId.
  const w = world();
  Object.assign(w.documents.get(PUBLIC_DOC), { kind: "whiteboard" });
  const source = (text) =>
    `title: Platform\nwhiteboard: 1\nobjects:\n  - { id: n1, type: sticky, box: { x: 0, y: 0, w: 160, h: 160 }, text: ${text} }\n`;
  const texts = new Map([[HEAD, source("Public")]]);
  const saves = [];
  const stub = {};
  const tools = createManagedTools({
    reads: {
      ...w.reads,
      getRevision: async (input) => ({
        ...(await w.reads.getRevision(input)),
        yaml: texts.get(input.revisionId),
      }),
      // The person's own documents on one page.
      tenantId: TENANT,
      pagination: {
        begin: () => ({ position: null, limit: 100 }),
        page: ({ result }) => ({ items: result.items, nextCursor: null }),
      },
      listDocuments: async ({ actor }) => ({
        items: await w.listMine(actor),
        policyVersion: "1",
      }),
    },
    writes: {
      async saveRevision({ documentId, input, ifMatch }) {
        saves.push({ documentId, input, ifMatch });
        const copy = w.copies.find((c) => c.id === documentId);
        assert.ok(copy, "only a Personal copy is saved");
        const id = ID(500 + saves.length);
        texts.set(id, input.yaml);
        // As the content service: a save without a base leaves the head without one.
        Object.assign(copy, {
          headRevisionId: id,
          version: copy.version + 1,
          base: input.reviewBasePublicationId ?? null,
        });
        return {
          value: { id, documentId, yaml: input.yaml },
          etag: `"copy-${copy.version}"`,
        };
      },
    },
    copies: {
      async createCopy(input) {
        const created = await w.copyAdapter.createCopy(input);
        const copy = w.copies.at(-1);
        copy.kind = "whiteboard";
        texts.set(copy.headRevisionId, texts.get(HEAD));
        return created;
      },
    },
    proposals: w.proposals,
    history: stub,
    deletions: stub,
    personal: stub,
    moves: stub,
  });
  const whiteboard = tools.find(({ name }) => name === "whiteboard");
  const now = Date.now();
  const reader = {
    ...READER,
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
  };
  const write = (text) =>
    whiteboard.run(
      context(reader, {
        verb: "write",
        documentId: PUBLIC_DOC,
        etag: AS_READER.etag,
        expectedRevisionId: HEAD,
        operations: [{ op: "update", id: "n1", set: { text } }],
      }),
    );
  const first = await write("Mine");
  const [copy] = w.copies;
  assert.equal(saves[0].documentId, copy.id);
  assert.equal(saves[0].ifMatch, '"copy-1"');
  assert.equal(saves[0].input.reviewBasePublicationId, PUBLICATION);
  assert.match(saves[0].input.yaml, /text: Mine/);
  assert.equal(first.live, false);
  assert.equal(first.reusedCopy, false);
  assert.deepEqual(first.next, {
    tool: "proposal_submit",
    targetDocumentId: PUBLIC_DOC,
    submittedDocumentId: copy.id,
    submittedRevisionId: ID(501),
    expectedPublicationId: PUBLICATION,
  });
  const second = await write("Mine again");
  assert.equal(second.reusedCopy, true);
  assert.equal(w.copies.length, 1);
  assert.equal(saves[1].documentId, copy.id);
  assert.equal(saves[1].input.reviewBasePublicationId, PUBLICATION);
  assert.equal(texts.get(HEAD), source("Public"));
});

test("DG-574: a stale save of a Public chart, story or whiteboard answers as an ordinary stale save", async () => {
  const w = world();
  const stub = {};
  const tools = createManagedTools({
    reads: w.reads,
    writes: stub,
    copies: w.copyAdapter,
    proposals: w.proposals,
    history: stub,
    deletions: stub,
    personal: stub,
    moves: stub,
    stories: { contract() {}, manifest() {}, createStory() {} },
  });
  for (const name of ["chart", "story", "whiteboard"]) {
    const tool = tools.find((each) => each.name === name);
    assert.ok(tool, name);
    for (const [stale, code] of [
      [{ etag: '"other"' }, "precondition-failed"],
      [{ expectedRevisionId: ID(99) }, "conflict"],
    ]) {
      const { yaml: text, ...pins } = AS_READER;
      const ctx = context(READER, { verb: "write", ...pins, text, ...stale });
      const error = await tool.run(ctx).then(
        () => assert.fail("expected a refusal"),
        (e) => e,
      );
      assert.equal(
        toolFailure(error, tool.mapErrorFor(ctx.state)).code,
        code,
        name,
      );
    }
  }
  assert.equal(w.copies.length, 0);
});

test("DG-541: bringing back a Public board's objects needs editLive and an author, and makes no copy", async () => {
  // What comes back is in the Public board's own history, which a Personal copy does not have.
  const w = world();
  Object.assign(w.documents.get(PUBLIC_DOC), { kind: "whiteboard" });
  const sticky = (id) =>
    `  - { id: ${id}, type: sticky, box: { x: 0, y: 0, w: 160, h: 160 } }\n`;
  const EARLIER = ID(77);
  const texts = new Map([
    [HEAD, `whiteboard: 1\ntitle: Platform\nobjects:\n${sticky("kept")}`],
    [
      EARLIER,
      `whiteboard: 1\ntitle: Platform\nobjects:\n${sticky("kept")}${sticky("gone")}`,
    ],
  ]);
  const saves = [];
  const stub = {};
  const tools = createManagedTools({
    reads: {
      ...w.reads,
      getRevision: async ({ documentId, revisionId }) => ({
        id: revisionId,
        documentId,
        yaml: texts.get(revisionId),
        schemaVersion: "1",
      }),
    },
    writes: {
      async saveRevision({ documentId, input }) {
        saves.push({ documentId, input });
        return {
          value: { id: ID(501), documentId, yaml: input.yaml },
          etag: '"saved"',
        };
      },
    },
    copies: w.copyAdapter,
    proposals: w.proposals,
    history: stub,
    deletions: stub,
    personal: stub,
    moves: stub,
  });
  const whiteboard = tools.find(({ name }) => name === "whiteboard");
  const ask = (actor, extra = {}) =>
    context(actor, {
      verb: "restore",
      documentId: PUBLIC_DOC,
      fromRevisionId: EARLIER,
      ids: ["gone"],
      etag: AS_AUTHOR.etag,
      expectedRevisionId: HEAD,
      ...extra,
    });
  const code = async (ctx) => {
    const error = await whiteboard.run(ctx).then(
      () => assert.fail("expected a refusal"),
      (e) => e,
    );
    return [
      toolFailure(error, whiteboard.mapErrorFor(ctx.state)).code,
      whiteboard.errorExtra(ctx.state).reason,
    ];
  };
  assert.deepEqual(await code(ask(OWNER)), [
    "conflict",
    PUBLIC_EDIT_REASONS.required,
  ]);
  assert.equal((await code(ask(READER, { editLive: true })))[0], "forbidden");
  assert.deepEqual([saves.length, w.copies.length], [0, 0]);

  const live = await whiteboard.run(ask(OWNER, { editLive: true }));
  assert.equal(live.live, true);
  assert.deepEqual(live.restored, { gone: "gone" });
  assert.equal(saves.length, 1);
  assert.equal(saves[0].documentId, PUBLIC_DOC);
  assert.deepEqual(saves[0].input.returnedFromRevisionIds, [EARLIER]);
  assert.match(saves[0].input.yaml, /id: gone/);
  assert.equal(w.copies.length, 0);
});

test("document_copy and the guard are wired into the tool list", () => {
  const stub = {};
  const offered = (copies) =>
    new Map(
      createManagedTools({
        reads: stub,
        writes: stub,
        history: stub,
        deletions: stub,
        personal: stub,
        proposals: stub,
        moves: stub,
        copies,
      }).map((tool) => [tool.name, tool]),
    );
  const without = offered(undefined);
  assert.equal(without.has("document_copy"), false);
  assert.equal(
    without.get("diagram_write").inputSchema.properties.editLive.type,
    "boolean",
  );
  const withCopies = offered({ createCopy() {} });
  const copy = withCopies.get("document_copy");
  assert.ok(copy);
  assert.deepEqual(copy.inputSchema.required, ["documentId"]);
  // DG-343 (D4c): idempotencyKey, as on every write. DG-584: rows, a table's copy with its rows or empty.
  assert.deepEqual(Object.keys(copy.inputSchema.properties).sort(), [
    "documentId",
    "folderId",
    "idempotencyKey",
    "rows",
    "title",
  ]);
  assert.match(
    withCopies.get("proposal_submit").description,
    /suggested back here/,
  );
});

test("DG-591: document_copy says why a table's rows stay, and offers the empty copy", async () => {
  const w = world();
  Object.assign(w.documents.get(PUBLIC_DOC), { kind: "table" });
  const asked = [];
  const stub = {};
  const tool = createManagedTools({
    reads: w.reads,
    writes: stub,
    copies: {
      async createCopy({ input }) {
        asked.push(input.rows);
        throw new StoreError("rows-copy-not-allowed");
      },
    },
    proposals: w.proposals,
    history: stub,
    deletions: stub,
    personal: stub,
    moves: stub,
  }).find(({ name }) => name === "document_copy");
  assert.ok(tool.reference.errors.includes("rows-copy-not-allowed"));
  const error = await tool
    .run(context(READER, { documentId: PUBLIC_DOC, rows: "with" }))
    .then(
      () => assert.fail("expected a refusal"),
      (e) => e,
    );
  assert.deepEqual(asked, ["with"]);
  const failure = toolFailure(error, tool.mapError);
  assert.equal(failure.code, "rows-copy-not-allowed");
  assert.match(ERROR_HINTS[failure.code], /rows empty/);
});

test("the instructions and the document guide say Public is production", () => {
  const text = instructionsFor(["document_write", "component_publish"]);
  assert.match(text, /Public is production/);
  assert.match(text, /Confirm with the person before any editLive: true,/);
  assert.ok(
    DOCUMENT_GUIDE.steps.some((step) => /Public is production/.test(step)),
  );
});
