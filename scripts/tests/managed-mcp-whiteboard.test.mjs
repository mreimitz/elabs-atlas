/**
 * DG-533 K12 (unit): the hosted MCP whiteboard facade (server/managed/mcp/whiteboard-tools.mjs)
 * over an in-memory board store: the overview then paged objects, restricted placements,
 * validate that stores nothing, the stale-write conflict, retry replay, and the not-found
 * answer for another person's board. Split from managed-mcp.test.mjs so it runs alone in
 * seconds. No network, no DB; the PostgreSQL parity runs in scripts/integration/managed-mcp.test.mjs.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { StoreError } from "../../server/managed/store-errors.mjs";
import {
  classifyMessage,
  createMcpProtocol,
} from "../../server/managed/mcp/protocol.mjs";

const TENANT = "11111111-1111-4111-8111-111111111111";
const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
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

/**
 * DG-533 K12 (unit): the whiteboard facade over an in-memory board store
 * that keeps revisions, checks the etag and head as the content service does,
 * refuses an invalid board with the dialect's problems, and reads a board
 * only for its author. The protocol runs with an in-memory retry store, so a
 * repeated write with the same key replays instead of saving again.
 */
async function whiteboardWorld() {
  const { createManagedTools } =
    await import("../../server/managed/mcp/tools.mjs");
  const { loadWhiteboard } =
    await import("../../src/spec/whiteboard-source.mjs");
  const { answerPins } =
    await import("../../server/managed/mcp-retry-binding.mjs");
  const author = actorFor(ID(100));
  const board = ID(600);
  const hidden = ID(601);
  let next = 0;
  const docs = new Map();
  const revisions = new Map();
  const saves = [];
  const tag = (revisionId) => `"wb-${revisionId.slice(-4)}"`;
  const append = (documentId, yaml, title = "Release board") => {
    next += 1;
    const revisionId = ID(7000 + next);
    revisions.set(revisionId, yaml);
    docs.set(documentId, {
      id: documentId,
      kind: "whiteboard",
      title,
      folderId: ID(1),
      headRevisionId: revisionId,
    });
    return revisionId;
  };
  const notFound = () => new StoreError("not-found");
  const readable = (actor, documentId) =>
    actor?.id === author.id && docs.has(documentId);
  const reads = {
    getDocument: async ({ actor, documentId }) => {
      if (!readable(actor, documentId)) throw notFound();
      const value = structuredClone(docs.get(documentId));
      return { value, etag: tag(value.headRevisionId) };
    },
    getRevision: async ({ actor, documentId, revisionId }) => {
      if (!readable(actor, documentId) || !revisions.has(revisionId))
        throw notFound();
      return { id: revisionId, documentId, yaml: revisions.get(revisionId) };
    },
  };
  const writes = {
    saveRevision: async ({ actor, documentId, input, ifMatch, dryRun }) => {
      if (!readable(actor, documentId)) throw notFound();
      const head = docs.get(documentId).headRevisionId;
      if (ifMatch !== tag(head)) throw new StoreError("precondition-failed");
      if (input.expectedRevisionId !== head) throw new StoreError("conflict");
      const { diagnostics } = loadWhiteboard(input.yaml);
      if (diagnostics.length) {
        const error = new StoreError("invalid-content");
        error.storyProblems = diagnostics.map(({ code, message }) => ({
          code,
          message,
        }));
        throw error;
      }
      if (dryRun) return { dryRun: true, valid: true };
      saves.push(input.yaml);
      const revisionId = append(documentId, input.yaml);
      return {
        value: { id: revisionId, documentId, yaml: input.yaml },
        etag: tag(revisionId),
      };
    },
  };
  const rows = new Map();
  const retries = {
    async find({ actor, key, request }) {
      const row = rows.get(`${actor.id} ${key}`);
      if (!row) return null;
      if (row.request !== JSON.stringify(request))
        throw new StoreError("conflict");
      return row.binding;
    },
    async record({ actor, key, request, tool, verb, value }) {
      const binding = { version: 1, tool, verb, answer: answerPins(value) };
      rows.set(`${actor.id} ${key}`, {
        request: JSON.stringify(request),
        binding,
      });
      return binding;
    },
    async readDocument() {},
    async readFolder() {},
  };
  const stub = {};
  const tools = createManagedTools({
    reads,
    writes,
    history: stub,
    deletions: stub,
    personal: stub,
    proposals: { getPublishedDocument: async () => Promise.reject(notFound()) },
    moves: stub,
    personalRootId: async () => ID(1),
    // The scope resolver's contract (whiteboard-scope.mjs): a board the
    // reader may not read is not-found; a scope naming nothing is typed.
    whiteboards: {
      async resolve({ actor, documentId, scope }) {
        if (!readable(actor, documentId)) throw notFound();
        return { ok: false, code: "target-missing", scope };
      },
    },
  });
  const protocol = createMcpProtocol({ tools, retries });
  const logged = [];
  const call = async (args, actor = author) => {
    const body = {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "whiteboard", arguments: args },
    };
    const response = await protocol.request(classifyMessage(body), {
      actor,
      requestId: "req-wb",
      logger: (...entry) => logged.push(JSON.stringify(entry)),
      bodyBytes: Buffer.byteLength(JSON.stringify(body)),
      era: "legacy",
    });
    assert.ok(response.result, JSON.stringify(response));
    return {
      ok: response.result.isError !== true,
      value: JSON.parse(response.result.content[0].text),
    };
  };
  // 150 stickies after one placement of a diagram the author may not read.
  const objects = [
    `  - { id: p-hidden, type: placement, asset: ${hidden}, resolution: live, box: { x: -400, y: 0, w: 200, h: 100 } }`,
    ...Array.from(
      { length: 150 },
      (_, index) =>
        `  - { id: n${index}, type: sticky, box: { x: ${index * 10}, y: 0, w: 100, h: 100 }, text: Sticky ${index} }`,
    ),
  ];
  const text = `title: Release board\nwhiteboard: 1\nobjects:\n${objects.join("\n")}\n`;
  const first = append(board, text);
  return { call, board, first, saves, docs, tag, logged, author };
}

test("DG-533 K12: whiteboard read answers the overview, then the objects page by page; a placement the reader may not read is restricted", async () => {
  const { call, board, first, tag } = await whiteboardWorld();
  const overview = await call({ verb: "read", documentId: board });
  assert.equal(overview.ok, true, JSON.stringify(overview.value));
  assert.equal(overview.value.verb, "read");
  assert.equal(overview.value.etag, tag(first));
  assert.equal(overview.value.headRevisionId, first);
  assert.equal(overview.value.revisionId, first);
  assert.equal(overview.value.counts.objects, 151);
  assert.deepEqual(overview.value.counts.byType, { placement: 1, sticky: 150 });
  assert.equal(overview.value.objects, undefined);
  assert.equal(typeof overview.value.nextCursor, "string");
  const page = await call({
    verb: "read",
    documentId: board,
    cursor: overview.value.nextCursor,
  });
  assert.equal(page.ok, true, JSON.stringify(page.value));
  assert.equal(page.value.offset, 0);
  assert.equal(page.value.objects.length, 100);
  // Restricted: {id, box, access} and nothing else, no asset ID.
  assert.deepEqual(page.value.objects[0], {
    id: "p-hidden",
    box: { x: -400, y: 0, w: 200, h: 100 },
    access: "restricted",
  });
  assert.equal(page.value.objects[1].text, "Sticky 0");
  const second = await call({
    verb: "read",
    documentId: board,
    cursor: page.value.nextCursor,
  });
  assert.equal(second.ok, true, JSON.stringify(second.value));
  assert.equal(second.value.offset, 100);
  assert.deepEqual(
    second.value.objects.map((o) => o.id),
    Array.from({ length: 51 }, (_, index) => `n${index + 99}`),
  );
  assert.equal(second.value.nextCursor, null);
  // A cursor of another board is refused.
  const other = await call({
    verb: "read",
    documentId: ID(602),
    cursor: page.value.nextCursor,
  });
  assert.equal(other.ok, false);
  assert.equal(other.value.code, "invalid-cursor");
});

test("DG-533 K12: whiteboard validate stores nothing; write with an old etag names the live revision; a repeated write replays one revision", async () => {
  const { call, board, first, saves, docs, tag } = await whiteboardWorld();
  const invalid = await call({
    verb: "validate",
    text: "title: Broken\nwhiteboard: 1\nobjects:\n  - { id: n1, type: sticky, box: { x: 0, y: 0, w: 0, h: 10 }, color: '#ff0000' }\n",
  });
  assert.equal(invalid.ok, true, JSON.stringify(invalid.value));
  assert.equal(invalid.value.valid, false);
  assert.equal(invalid.value.checked, "text");
  assert.ok(invalid.value.diagnosticCount >= 2, JSON.stringify(invalid.value));
  const checked = await call({
    verb: "validate",
    documentId: board,
    operations: [{ op: "remove", id: "n0" }],
  });
  assert.equal(checked.ok, true, JSON.stringify(checked.value));
  assert.deepEqual(
    [checked.value.valid, checked.value.checked],
    [true, "save"],
  );
  assert.equal(saves.length, 0);
  assert.equal(docs.get(board).headRevisionId, first);
  // A write without a key gets one generated and returned.
  const written = await call({
    verb: "write",
    documentId: board,
    etag: tag(first),
    expectedRevisionId: first,
    operations: [{ op: "update", id: "n1", set: { text: "Shipped" } }],
  });
  assert.equal(written.ok, true, JSON.stringify(written.value));
  assert.match(written.value.idempotencyKey, /^[0-9a-f-]{36}$/);
  assert.equal(saves.length, 1);
  assert.match(saves[0], /text: Shipped/);
  const live = docs.get(board).headRevisionId;
  assert.notEqual(live, first);
  assert.equal(written.value.etag, tag(live));
  // The old etag: refused, naming the live revision, saying to read again.
  const stale = await call({
    verb: "write",
    documentId: board,
    etag: tag(first),
    expectedRevisionId: first,
    operations: [{ op: "update", id: "n2", set: { text: "Late" } }],
  });
  assert.equal(stale.ok, false);
  assert.equal(stale.value.code, "precondition-failed");
  assert.equal(stale.value.currentRevisionId, live);
  assert.match(stale.value.hint, new RegExp(`${live}.*Read it again`));
  assert.equal(saves.length, 1);
  // A repeat after a dropped answer, same key and arguments: one revision.
  const key = "0f8fad5b-d9cb-469f-a165-70867728950f";
  const change = {
    verb: "write",
    documentId: board,
    etag: tag(live),
    expectedRevisionId: live,
    operations: [{ op: "update", id: "n3", set: { text: "Once" } }],
    idempotencyKey: key,
  };
  const once = await call(change);
  assert.equal(once.ok, true, JSON.stringify(once.value));
  const again = await call(change);
  assert.equal(again.ok, true, JSON.stringify(again.value));
  assert.equal(again.value.replayed, true);
  assert.equal(again.value.idempotencyKey, key);
  assert.equal(saves.length, 2);
  // At most 64 operations, refused before any read.
  const many = await call({
    verb: "write",
    documentId: board,
    etag: tag(live),
    expectedRevisionId: live,
    operations: Array.from({ length: 65 }, () => ({ op: "remove", id: "n9" })),
  });
  assert.equal(many.ok, false);
  assert.equal(many.value.code, "invalid-request");
  assert.equal(saves.length, 2);
});

test("DG-533 K12: another person's whiteboard reads as not-found, and the log carries none of its text", async () => {
  const { call, board, logged } = await whiteboardWorld();
  const outsider = actorFor(ID(101));
  for (const args of [
    { verb: "read", documentId: board },
    { verb: "read", documentId: board, scope: { type: "frame", id: "n7" } },
    {
      verb: "validate",
      documentId: board,
      operations: [{ op: "remove", id: "n1" }],
    },
  ]) {
    const answer = await call(args, outsider);
    assert.equal(answer.ok, false, JSON.stringify(answer.value));
    assert.equal(answer.value.code, "not-found", JSON.stringify(answer.value));
    assert.doesNotMatch(JSON.stringify(answer.value), /Release board|Sticky/);
  }
  assert.doesNotMatch(logged.join("\n"), /Release board|Sticky \d/);
  // The author's scope naming nothing answers the typed target, no objects.
  const missing = await call({
    verb: "read",
    documentId: board,
    scope: { type: "frame", id: "zz" },
  });
  assert.equal(missing.ok, true, JSON.stringify(missing.value));
  assert.equal(missing.value.target.code, "target-missing");
  assert.equal(missing.value.objects, undefined);
});

/** The read cursor `text` with `change` applied to its fields, encoded again. */
const forged = (text, change) =>
  Buffer.from(
    JSON.stringify({
      ...JSON.parse(Buffer.from(text, "base64url").toString("utf8")),
      ...change,
    }),
  ).toString("base64url");

test("DG-533 K12: a forged whiteboard cursor (page size over the maximum, a bad scope box) is refused as invalid-cursor", async () => {
  const { WHITEBOARD_PAGE_MAX } =
    await import("../../server/managed/mcp/whiteboard-tools.mjs");
  const { call, board } = await whiteboardWorld();
  const overview = await call({ verb: "read", documentId: board });
  const cursor = overview.value.nextCursor;
  // The genuine cursor still reads.
  const genuine = await call({ verb: "read", documentId: board, cursor });
  assert.equal(genuine.ok, true, JSON.stringify(genuine.value));
  assert.equal(genuine.value.objects.length, 100);
  for (const change of [
    { l: WHITEBOARD_PAGE_MAX + 1 },
    { l: 100000 },
    { l: 0 },
    { l: 1.5 },
    { l: "200" },
    { l: undefined },
    { b: { x: 0, y: 0, w: -1, h: 10 } },
    { b: { x: 0, y: 0, w: 10 } },
    { b: "everything" },
    { b: [0, 0, 10, 10] },
    { p: "yes" },
  ]) {
    const answer = await call({
      verb: "read",
      documentId: board,
      cursor: forged(cursor, change),
    });
    assert.equal(answer.ok, false, JSON.stringify(change));
    assert.equal(answer.value.code, "invalid-cursor", JSON.stringify(change));
  }
  // A well-formed box and page size within the maximum read.
  const boxed = await call({
    verb: "read",
    documentId: board,
    cursor: forged(cursor, {
      l: WHITEBOARD_PAGE_MAX,
      b: { x: 0, y: 0, w: 95, h: 100 },
    }),
  });
  assert.equal(boxed.ok, true, JSON.stringify(boxed.value));
  assert.deepEqual(
    boxed.value.objects.map((o) => o.id),
    Array.from({ length: 10 }, (_, index) => `n${index}`),
  );
});

test("DG-533 K12: a whiteboard write naming a revision the board does not hold is a conflict naming the live revision", async () => {
  const { call, board, first, saves, tag } = await whiteboardWorld();
  const answer = await call({
    verb: "write",
    documentId: board,
    etag: tag(first),
    expectedRevisionId: "00000000-0000-4000-8000-000000009999",
    operations: [{ op: "update", id: "n1", set: { text: "Invented" } }],
  });
  assert.equal(answer.ok, false, JSON.stringify(answer.value));
  assert.equal(answer.value.code, "conflict", JSON.stringify(answer.value));
  assert.equal(answer.value.currentRevisionId, first);
  assert.equal(answer.value.currentEtag, tag(first));
  assert.match(answer.value.hint, new RegExp(`${first}.*Read it again`));
  assert.equal(saves.length, 0);
});
