/**
 * DG-533 K12 (unit): the hosted MCP whiteboard facade (server/managed/mcp/whiteboard-tools.mjs)
 * over an in-memory board store: the overview then paged objects, restricted placements,
 * validate that stores nothing, the stale-write conflict, retry replay, and the not-found
 * answer for another person's board. Split from managed-mcp.test.mjs so it runs alone in
 * seconds. No network, no DB; the PostgreSQL parity runs in scripts/integration/managed-mcp.test.mjs.
 */
import { WHITEBOARD_PLACED_NOTE } from "../../src/spec/whiteboard-export.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { ManagedReadError } from "../../server/managed/read-services.mjs";
import { WHITEBOARD_IMAGE_MESSAGES } from "../../server/managed/asset-services.mjs";
import { whiteboardImageReferences } from "../../server/managed/whiteboard-media.mjs";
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
async function whiteboardWorld({
  readerId,
  whiteboardExports,
  budgets,
  context,
} = {}) {
  // DG-542: the asset service a copy with ids reads pictures through and uploads them with.
  const assetCalls = [];
  const assetFaults = new Map();
  const { createManagedTools } =
    await import("../../server/managed/mcp/tools.mjs");
  const { loadWhiteboard } =
    await import("../../src/spec/whiteboard-source.mjs");
  const { answerPins } =
    await import("../../server/managed/mcp-retry-binding.mjs");
  const {
    highestRetiredIds,
    proveReturnedThings,
    returnedWhiteboardThings,
    reusedWhiteboardIdProblems,
  } = await import("../../server/managed/whiteboard-ids.mjs");
  const author = actorFor(ID(100));
  const board = ID(600);
  const hidden = ID(601);
  let next = 0;
  const docs = new Map();
  const revisions = new Map();
  const saves = [];
  const inputs = [];
  // DG-534: a revision's whole retired set. getRevision answers the highest of each prefix, as
  // the history service does; a save refuses any of them, as the content service does.
  const retired = new Map();
  const bases = new Map();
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
    (actor?.id === author.id || (readerId && actor?.id === readerId)) &&
    docs.has(documentId);
  // The read services (the document and its publication) throw this class; the history service
  // (a revision) and the content service throw a plain StoreError (DG-537).
  const unread = () => new ManagedReadError("not-found");
  // The boards a person reads only as their publication, by ID.
  const published = new Map();
  const reads = {
    getDocument: async ({ actor, documentId }) => {
      if (!readable(actor, documentId)) throw unread();
      const value = structuredClone(docs.get(documentId));
      return { value, etag: tag(value.headRevisionId) };
    },
    getRevision: async ({ actor, documentId, revisionId }) => {
      if (!readable(actor, documentId) || !revisions.has(revisionId))
        throw notFound();
      return {
        id: revisionId,
        documentId,
        yaml: revisions.get(revisionId),
        reviewBasePublicationId: bases.get(revisionId) ?? null,
        ...(retired.has(revisionId)
          ? { highestRetiredIds: highestRetiredIds(retired.get(revisionId)) }
          : {}),
      };
    },
  };
  // DG-541: what getAssetGrants answers or throws for an author; a reader may not see it.
  const access = {
    value: {
      items: [{ principalId: "p-1", role: "viewer" }],
      inherited: [],
      generalAccess: { scope: "restricted" },
    },
    fault: null,
  };
  const writes = {
    getAssetGrants: async ({ actor, documentId }) => {
      if (!readable(actor, documentId)) throw notFound();
      if (actor.id !== author.id) throw new StoreError("forbidden");
      if (access.fault) throw access.fault;
      return { value: structuredClone(access.value), etag: "grants" };
    },
    saveRevision: async ({ actor, documentId, input, ifMatch, dryRun }) => {
      if (!readable(actor, documentId)) throw notFound();
      if (actor.id !== author.id) throw notFound();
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
      // DG-536, the rule of createDocumentImages.derive: a picture of the Media, or of the
      // publication named as the review base.
      const refused = whiteboardImageReferences(input.yaml).flatMap(
        ({ id, label }) => {
          const picture = pictures.get(id);
          const usable =
            picture &&
            (picture.publicationId === undefined ||
              picture.publicationId === input.reviewBasePublicationId);
          const reason = !usable ? "missing" : picture.tooLarge && "tooLarge";
          return reason
            ? [
                {
                  code: usable ? "out-of-range" : "ref-missing",
                  message: `${label}: ${WHITEBOARD_IMAGE_MESSAGES[reason]}`,
                },
              ]
            : [];
        },
      );
      if (refused.length) {
        const error = new StoreError("invalid-content");
        error.storyProblems = refused;
        throw error;
      }
      const gone = retired.get(head) ?? [];
      const open = returnedWhiteboardThings(input.yaml, gone);
      const back = [...open.keys()];
      for (const id of input.returnedFromRevisionIds ?? []) {
        if (!revisions.has(id)) throw new StoreError("invalid-input");
        proveReturnedThings(open, revisions.get(id));
      }
      const reused = reusedWhiteboardIdProblems(
        input.yaml,
        gone.filter((id) => !back.includes(id) || open.has(id)),
      );
      if (reused.length) {
        const error = new StoreError("invalid-content");
        error.storyProblems = reused;
        throw error;
      }
      if (dryRun) return { dryRun: true, valid: true };
      saves.push(input.yaml);
      inputs.push(input);
      const revisionId = append(documentId, input.yaml);
      bases.set(revisionId, input.reviewBasePublicationId ?? null);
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
  // DG-537: the placed documents this person sees, by ID; any other is restricted. `approvals`
  // holds what differs for an approved placement, `approvedScenes` a story's approved scenes.
  const sources = new Map();
  const approvals = new Map();
  const approvedScenes = new Map();
  const asked = [];
  const views = [];
  // DG-536: the pictures a save accepts, by ID: `{name?}` (a name lists it in the Media), with
  // `publicationId` one only that publication shows, with `tooLarge` one past the limit.
  // `listings.fault`: what the Media listing throws.
  const pictures = new Map();
  const listings = { count: 0, fault: null };
  const stub = {};
  let uploaded = 0;
  const assets = {
    async content({ actor, assetId, scope }) {
      assetCalls.push(["content", actor.id, assetId, scope]);
      if (assetFaults.has(assetId)) throw assetFaults.get(assetId);
      const body = (async function* () {
        yield Buffer.from(`bytes of ${assetId}`);
      })();
      return { contentType: "image/png", body, release() {} };
    },
    async upload({ actor, documentId, expectedRevisionId, bytes, ifMatch }) {
      assetCalls.push(["upload", actor.id, documentId, String(bytes), ifMatch]);
      if (actor.id !== author.id) throw notFound();
      const head = docs.get(documentId).headRevisionId;
      if (ifMatch !== tag(head)) throw new StoreError("precondition-failed");
      if (expectedRevisionId !== head) throw new StoreError("conflict");
      uploaded += 1;
      const id = ID(8800 + uploaded);
      pictures.set(id, { name: `Picture ${uploaded}` });
      return { value: { id, documentId }, etag: tag(head) };
    },
  };
  const tools = createManagedTools({
    appOrigin: "https://atlas.test",
    whiteboardExports,
    assets,
    reads,
    writes,
    history: stub,
    deletions: stub,
    personal: stub,
    proposals: {
      async getPublishedDocument({ documentId }) {
        if (!published.has(documentId)) throw unread();
        return published.get(documentId);
      },
    },
    moves: stub,
    media: {
      async list({ actor, documentId }) {
        listings.count += 1;
        if (listings.fault) throw listings.fault;
        if (!readable(actor, documentId)) throw notFound();
        const items = [...pictures]
          .filter(([, { name }]) => name !== undefined)
          .map(([assetId, { name }]) => ({ assetId, name }));
        return { value: { documentId, items } };
      },
    },
    personalRootId: async () => ID(1),
    // The scope resolver's contract (whiteboard-scope.mjs): a board the
    // reader may not read is not-found; a scope naming nothing is typed.
    whiteboards: {
      async resolve({ actor, documentId, scope }) {
        if (!readable(actor, documentId)) throw notFound();
        return { ok: false, code: "target-missing", scope };
      },
      // DG-537, the contract of whiteboard-placements.mjs: one state per placement in order.
      async sources({ placements }) {
        return placements.map(({ asset, resolution }) => {
          asked.push(asset);
          return (
            (resolution === "approved" ? approvals.get(asset) : undefined) ??
            sources.get(asset) ?? { access: "restricted" }
          );
        });
      },
    },
    stories: {
      async manifest({ documentId, view }) {
        views.push([documentId, view]);
        if (view === "publication-live" && approvedScenes.has(documentId))
          return { scenes: approvedScenes.get(documentId) };
        return {
          scenes: [
            { id: "opening", status: "ok", title: "Opening" },
            { id: "gone", status: "missing", fallback: "Not available" },
          ],
        };
      },
    },
  });
  const protocol = createMcpProtocol({ tools, retries, ...budgets });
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
      ...context,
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
  return {
    call,
    board,
    first,
    saves,
    docs,
    tag,
    logged,
    author,
    append,
    retired,
    hidden,
    sources,
    approvals,
    approvedScenes,
    asked,
    views,
    published,
    pictures,
    listings,
    inputs,
    access,
    assetCalls,
    assetFaults,
  };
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

// DG-534: a board with a group, a locked sticky and a frame, for select.
const SELECT_BOARD = `title: Select
whiteboard: 1
objects:
  - { id: f1, type: frame, title: Plan, box: { x: 0, y: 0, w: 300, h: 200 }, members: [a] }
  - { id: a, type: sticky, box: { x: 20, y: 20, w: 80, h: 80 } }
  - { id: b, type: sticky, box: { x: 400, y: 20, w: 80, h: 80 } }
  - { id: c, type: sticky, box: { x: 520, y: 20, w: 80, h: 80 } }
  - { id: g1, type: group, members: [b, c] }
  - { id: d, type: sticky, box: { x: 400, y: 160, w: 80, h: 80 }, locked: true }
`;

test("DG-534: whiteboard read select answers the browser's membership: units for IDs, the marquee for a rectangle", async () => {
  const { call, append } = await whiteboardWorld();
  const { loadWhiteboard } =
    await import("../../src/spec/whiteboard-source.mjs");
  const { selectIds, selectRect } =
    await import("../../src/spec/whiteboard-geometry.mjs");
  const documentId = ID(610);
  append(documentId, SELECT_BOARD, "Select");
  const { board } = loadWhiteboard(SELECT_BOARD);
  const read = async (select) => {
    const answer = await call({ verb: "read", documentId, select });
    assert.equal(answer.ok, true, JSON.stringify(answer.value));
    return answer.value.selection;
  };
  // IDs: a grouped sticky selects its group; a locked one is excluded; unknown IDs are missing.
  const byIds = await read({ ids: ["b", "d", "zz"] });
  assert.deepEqual(byIds, {
    ids: ["g1"],
    excluded: [{ id: "d", reason: "locked" }],
    missing: ["zz"],
  });
  assert.deepEqual(
    { ids: byIds.ids, excluded: byIds.excluded },
    selectIds(board, ["b", "d", "zz"]),
  );
  // Touching: the frame only when enclosed, so a rectangle over its member takes the member.
  const rect = { x: 10, y: 10, w: 400, h: 100 };
  const touching = await read({ rect, mode: "touching" });
  assert.deepEqual(touching, {
    mode: "touching",
    ...selectRect(board, rect, "touching"),
  });
  assert.deepEqual(touching.ids, ["a", "g1"]);
  // Enclosing is the default; the locked sticky is reported, not selected.
  const all = { x: -10, y: -10, w: 700, h: 300 };
  const enclosing = await read({ rect: all });
  assert.deepEqual(enclosing, {
    mode: "enclosing",
    ...selectRect(board, all, "enclosing"),
  });
  assert.deepEqual(enclosing.ids, ["f1", "a", "g1"]);
  assert.deepEqual(enclosing.excluded, [{ id: "d", reason: "locked" }]);
  // Without select the overview answers no selection; select needs the whole board.
  const plain = await call({ verb: "read", documentId });
  assert.equal(plain.value.selection, undefined);
  for (const args of [
    { select: { ids: ["a"], rect } },
    { select: { rect, mode: "inside" } },
    { select: { rect: { x: 0, y: 0 } } },
    { select: { ids: ["a"] }, scope: { type: "frame", id: "f1" } },
  ]) {
    const refused = await call({ verb: "read", documentId, ...args });
    assert.equal(refused.ok, false, JSON.stringify(args));
  }
});

test("DG-539 W12: whiteboard read answers each step's title, caption and the camera the browser plays it with", async () => {
  const { call, append } = await whiteboardWorld();
  const { loadWhiteboard } =
    await import("../../src/spec/whiteboard-source.mjs");
  const { stepCamera } = await import("../../src/spec/whiteboard-steps.mjs");
  const small = readFileSync(
    new URL("./fixtures/whiteboards/wb-small.yaml", import.meta.url),
    "utf8",
  );
  const documentId = ID(611);
  append(documentId, small, "Ingest review");
  const { board } = loadWhiteboard(small);
  const answer = await call({ verb: "read", documentId });
  assert.equal(answer.ok, true, JSON.stringify(answer.value));
  const { steps } = answer.value;
  assert.deepEqual(
    steps.map(({ id, title, caption }) => ({ id, title, caption })),
    [
      {
        id: "st-1",
        title: "Where requests enter",
        caption: "The ingest API takes every write.",
      },
      { id: "st-2", title: "", caption: undefined },
      { id: "st-3", title: "", caption: "Storage keeps events for 30 days." },
    ],
  );
  // The camera is the browser's own (one rule, src/spec/whiteboard-steps.mjs), never null here.
  for (const [index, step] of board.steps.entries()) {
    assert.deepEqual(steps[index].camera, stepCamera(board, step));
    assert.ok(steps[index].camera, step.id);
    assert.equal("was" in steps[index], false);
  }
  // A step whose target was removed keeps its last place and says what it was.
  const removed = small.replace(
    "view: { frame: f-ingest }",
    "view: { rect: { x: 10, y: 20, w: 300, h: 200 }, was: frame }",
  );
  assert.notEqual(removed, small);
  const gone = ID(612);
  append(gone, removed, "Ingest review");
  const after = await call({ verb: "read", documentId: gone });
  assert.equal(after.ok, true, JSON.stringify(after.value));
  assert.equal(after.value.steps[0].was, "frame");
  assert.deepEqual(
    after.value.steps[0].camera,
    stepCamera(
      loadWhiteboard(removed).board,
      loadWhiteboard(removed).board.steps[0],
    ),
  );
});

test("DG-534: a deleted ID the caller writes itself is refused by validate and write alike, as reused-id", async () => {
  const { call, board, first, saves, tag, retired } = await whiteboardWorld();
  // getRevision answers n151 only; the save knows all three.
  retired.set(first, ["n150", "n151", "project-heron"]);
  const box = { x: 0, y: 300, w: 100, h: 100 };
  for (const id of ["n150", "project-heron"]) {
    const operations = [
      { op: "add", list: "objects", item: { id, type: "sticky", box } },
      // A typed operation after it does not hide the refusal or answer it as its own.
      { op: "arrange", ids: ["n3"], to: "front" },
    ];
    const reused = (diagnostics) =>
      diagnostics.filter((d) => d.code === "reused-id").map((d) => d.message);
    const checked = await call({
      verb: "validate",
      documentId: board,
      operations,
    });
    assert.equal(checked.ok, true, JSON.stringify(checked.value));
    assert.equal(checked.value.valid, false);
    assert.equal(checked.value.checked, "save");
    assert.equal(reused(checked.value.diagnostics).length, 1);
    assert.match(
      reused(checked.value.diagnostics)[0],
      new RegExp(`"${id}" belonged to something deleted earlier`),
    );
    const written = await call({
      verb: "write",
      documentId: board,
      etag: tag(first),
      expectedRevisionId: first,
      operations,
    });
    assert.equal(written.ok, false, JSON.stringify(written.value));
    assert.equal(written.value.code, "validation-failed");
    assert.deepEqual(
      reused(written.value.diagnostics),
      reused(checked.value.diagnostics),
    );
  }
  assert.equal(saves.length, 0);
});

test("DG-534 G: write brings a deleted object back when it names the revision that had it, and validate answers the same", async () => {
  const { call, board, first, saves, retired, tag } = await whiteboardWorld();
  const { value: removed } = await call({
    verb: "write",
    documentId: board,
    etag: tag(first),
    expectedRevisionId: first,
    operations: [{ op: "remove", id: "n5" }],
  });
  const head = removed.revision.id;
  retired.set(head, ["n5"]);
  const add = (type) => [
    {
      op: "add",
      list: "objects",
      item: {
        id: "n5",
        type,
        box: { x: 0, y: 300, w: 100, h: 100 },
        ...(type === "shape" ? { shape: "rect" } : {}),
      },
    },
  ];
  const both = async (operations, returnedFromRevisionIds) => {
    const proof = returnedFromRevisionIds ? { returnedFromRevisionIds } : {};
    const checked = await call({
      verb: "validate",
      documentId: board,
      operations,
      ...proof,
    });
    const written = await call({
      verb: "write",
      documentId: board,
      etag: tag(head),
      expectedRevisionId: head,
      operations,
      ...proof,
    });
    return [checked, written];
  };
  for (const [operations, named, why] of [
    [add("sticky"), undefined, "nothing named"],
    [add("sticky"), [head], "the named revision does not declare it"],
    [add("shape"), [first], "another type"],
  ]) {
    const [checked, written] = await both(operations, named);
    assert.equal(checked.value.valid, false, why);
    assert.deepEqual(
      checked.value.diagnostics.map((d) => d.code),
      ["reused-id"],
      why,
    );
    assert.equal(written.value.code, "validation-failed", why);
  }
  // The argument's own form, refused before any save.
  for (const named of [
    [first, first],
    Array.from({ length: 9 }, (_, i) => ID(9000 + i)),
    ["n5"],
  ]) {
    const [checked, written] = await both(add("sticky"), named);
    assert.equal(checked.ok, false, JSON.stringify(named));
    assert.equal(written.ok, false, JSON.stringify(named));
  }
  const alone = await call({
    verb: "validate",
    text: "title: T\nwhiteboard: 1\nobjects: []\n",
    returnedFromRevisionIds: [first],
  });
  assert.equal(alone.ok, false, "a text alone has no earlier revisions");
  assert.equal(saves.length, 1, "nothing was saved");
  const [checked, written] = await both(add("sticky"), [first]);
  assert.equal(checked.value.valid, true, JSON.stringify(checked.value));
  assert.equal(written.ok, true, JSON.stringify(written.value));
  assert.equal(saves.length, 2);
  assert.match(JSON.stringify(saves[1]), /id: n5\b/);
});

test("DG-596 M7: whiteboard insert takes name on stickies, text and shapes; :calc problems come back as warnings", async () => {
  const { call, board, first, saves, tag } = await whiteboardWorld();
  const written = await call({
    verb: "write",
    documentId: board,
    etag: tag(first),
    expectedRevisionId: first,
    operations: [
      {
        op: "insert",
        type: "sticky",
        box: { x: 0, y: 300, w: 100, h: 100 },
        text: "8",
        name: "Hours",
        ref: "hours",
      },
      {
        op: "insert",
        type: "shape",
        box: { x: 200, y: 300, w: 100, h: 60 },
        text: "120",
        name: "Rate",
        style: { shape: "rect" },
      },
      {
        op: "insert",
        type: "text",
        box: { x: 400, y: 300, w: 200, h: 40 },
        text: "Cost :calc[{hours} * {Rate}] :calc[{Days} * 2] :calc[RUNNING({Rate})]",
        name: "Cost",
      },
    ],
  });
  assert.equal(written.ok, true, JSON.stringify(written.value));
  assert.equal(saves.length, 1);
  const { loadWhiteboard } =
    await import("../../src/spec/whiteboard-source.mjs");
  const objects = loadWhiteboard(saves[0]).board.objects;
  const byName = (name) => objects.find((o) => o.name === name);
  assert.equal(byName("Hours").type, "sticky");
  assert.equal(byName("Rate").type, "shape");
  assert.equal(byName("Rate").label, "120");
  assert.equal(byName("Cost").type, "text");
  // The save went through; each problem is a warning on the text that holds it. {hours}
  // reads Hours: the board reads names case-insensitively.
  assert.equal(written.value.valid, true);
  const warnings = written.value.diagnostics.filter(
    (item) => item.severity === "warning",
  );
  const at = `objects[${objects.indexOf(byName("Cost"))}].text`;
  assert.deepEqual(
    warnings.map((item) => [item.code, item.path]),
    [
      ["unknown-reference", at],
      ["order-function", at],
    ],
  );
  assert.match(warnings[0].message, /\{Days\}/);
  // name on a type without text is refused, and so is a name in style beside the argument.
  const live = saves.length;
  for (const [operation, words] of [
    [
      {
        op: "insert",
        type: "image",
        box: { x: 0, y: 0, w: 10, h: 10 },
        name: "X",
      },
      /takes no name/,
    ],
    [
      {
        op: "insert",
        type: "sticky",
        box: { x: 0, y: 0, w: 10, h: 10 },
        name: "X",
        style: { name: "Y" },
      },
      /style cannot set name/,
    ],
    [
      {
        op: "insert",
        type: "sticky",
        box: { x: 0, y: 0, w: 10, h: 10 },
        name: "",
      },
      /name must be a non-empty text/,
    ],
  ]) {
    const refused = await call({
      verb: "validate",
      documentId: board,
      operations: [operation],
    });
    assert.equal(refused.ok, false, JSON.stringify(refused.value));
    assert.match(JSON.stringify(refused.value), words);
  }
  assert.equal(saves.length, live);
  // validate on a text reports the same warning and stays valid; a circle is named.
  const checked = await call({
    verb: "validate",
    text: "title: B\nwhiteboard: 1\nobjects:\n  - { id: a, type: sticky, box: { x: 0, y: 0, w: 100, h: 100 }, text: ':calc[{Loop} + 1]', name: Loop }\n",
  });
  assert.equal(checked.ok, true, JSON.stringify(checked.value));
  assert.equal(checked.value.valid, true);
  assert.deepEqual(
    checked.value.diagnostics.map((item) => [
      item.code,
      item.severity,
      item.path,
    ]),
    [["circle", "warning", "objects[0].text"]],
  );
});

test("DG-534: whiteboard write's typed operations answer refs, and a new ID is never one getRevision retired", async () => {
  const { call, board, first, saves, docs, tag, retired } =
    await whiteboardWorld();
  // The board holds n0 to n149; n150 and n151 were deleted earlier.
  retired.set(first, ["n150", "n151"]);
  const written = await call({
    verb: "write",
    documentId: board,
    etag: tag(first),
    expectedRevisionId: first,
    operations: [
      {
        op: "insert",
        type: "sticky",
        box: { x: 0, y: 300, w: 100, h: 100 },
        text: "New",
        ref: "fresh",
      },
      { op: "connect", from: "n0", to: "fresh", ref: "link" },
      { op: "group", ids: ["n1", "fresh"] },
    ],
  });
  assert.equal(written.ok, true, JSON.stringify(written.value));
  assert.deepEqual(written.value.refs, { fresh: "n152", link: "c1" });
  assert.equal(saves.length, 1);
  assert.match(saves[0], /id: n152\b/);
  assert.doesNotMatch(saves[0], /id: n15[01]\b/);
  const { loadWhiteboard } =
    await import("../../src/spec/whiteboard-source.mjs");
  const saved = loadWhiteboard(saves[0]).board.objects;
  assert.deepEqual(saved.find((o) => o.type === "group")?.members, [
    "n1",
    "n152",
  ]);
  const live = docs.get(board).headRevisionId;
  // A dry run answers the refs too and saves nothing.
  const dry = await call({
    verb: "write",
    documentId: board,
    etag: tag(live),
    expectedRevisionId: live,
    dryRun: true,
    operations: [
      {
        op: "insert",
        type: "text",
        box: { x: 0, y: 0, w: 50, h: 20 },
        text: "T",
        ref: "t",
      },
    ],
  });
  assert.equal(dry.ok, true, JSON.stringify(dry.value));
  assert.deepEqual(dry.value.refs, { t: "t1" });
  assert.equal(saves.length, 1);
  // A typed refusal names the operation; nothing is saved.
  const refused = await call({
    verb: "write",
    documentId: board,
    etag: tag(live),
    expectedRevisionId: live,
    operations: [{ op: "arrange", ids: ["n0"], to: "top" }],
  });
  assert.equal(refused.ok, false);
  assert.equal(saves.length, 1);
});

const PLACED_BOX = { x: 0, y: 400, w: 300, h: 200 };
const okSource = (kind, n, source = "head") => ({
  access: "ok",
  kind,
  source,
  resolvedRevisionId: ID(n),
});

test("DG-537: whiteboard read gives each placement its state: ok and missing with their stored keys, restricted with id, box and access only", async () => {
  const { call, board, sources, append, hidden } = await whiteboardWorld();
  const [diagram, story, trashed] = [ID(610), ID(611), ID(612)];
  sources.set(diagram, okSource("diagram", 8001));
  // Approved without a publication this person can read: no revision to show.
  sources.set(story, { access: "ok", kind: "story", source: "head" });
  sources.set(trashed, { access: "missing" });
  const box = "{ x: 0, y: 0, w: 10, h: 10 }";
  append(
    board,
    `title: B\nwhiteboard: 1\nobjects:\n  - { id: p1, type: placement, asset: ${diagram}, resolution: live, box: ${box} }\n  - { id: p2, type: placement, asset: ${story}, part: opening, resolution: approved, box: ${box} }\n  - { id: p3, type: placement, asset: ${trashed}, resolution: live, box: ${box} }\n  - { id: p4, type: placement, asset: ${hidden}, part: secret-part, resolution: live, box: ${box} }\n  - { id: p5, type: placement, asset: ${ID(699)}, resolution: approved, box: ${box} }\n`,
  );
  const answers = [];
  const read = async (args) => {
    const answer = await call({ verb: "read", documentId: board, ...args });
    assert.equal(answer.ok, true, JSON.stringify(answer.value));
    answers.push(answer.value);
    return answer.value;
  };
  const overview = await read({});
  await read({ select: { ids: ["p4"] } });
  const { objects } = await read({ cursor: overview.nextCursor });
  const at = { x: 0, y: 0, w: 10, h: 10 };
  assert.deepEqual(objects, [
    {
      id: "p1",
      type: "placement",
      asset: diagram,
      resolution: "live",
      box: at,
      locked: false,
      part: null,
      access: "ok",
      resolvedRevisionId: ID(8001),
    },
    {
      id: "p2",
      type: "placement",
      asset: story,
      part: "opening",
      resolution: "approved",
      box: at,
      locked: false,
      access: "ok",
    },
    {
      id: "p3",
      type: "placement",
      asset: trashed,
      resolution: "live",
      box: at,
      locked: false,
      part: null,
      access: "missing",
    },
    { id: "p4", box: at, access: "restricted" },
    { id: "p5", box: at, access: "restricted" },
  ]);
  const all = JSON.stringify(answers);
  for (const absent of [hidden, ID(699), "secret-part"])
    assert.equal(all.includes(absent), false, absent);
});

test("DG-537: place saves one live placement, a repeat with the same key saves no second, validate and a dry run save none", async () => {
  const { call, board, first, tag, saves, docs, sources, views } =
    await whiteboardWorld();
  const { loadWhiteboard } =
    await import("../../src/spec/whiteboard-source.mjs");
  const [chart, story] = [ID(610), ID(611)];
  sources.set(chart, okSource("chart", 8001));
  sources.set(story, okSource("story", 8002, "publication"));
  const operations = [
    { op: "place", assetId: chart, at: { x: 0, y: 400 }, ref: "chart" },
    { op: "place", assetId: story, part: "opening", box: PLACED_BOX },
  ];
  const checked = await call({
    verb: "validate",
    documentId: board,
    operations,
  });
  assert.deepEqual(
    [checked.ok, checked.value.valid, checked.value.checked],
    [true, true, "save"],
    JSON.stringify(checked.value),
  );
  const write = {
    verb: "write",
    documentId: board,
    etag: tag(first),
    expectedRevisionId: first,
    operations,
  };
  const dry = await call({ ...write, dryRun: true });
  assert.equal(dry.ok, true, JSON.stringify(dry.value));
  assert.equal(saves.length, 0);
  assert.equal(docs.get(board).headRevisionId, first);
  const keyed = {
    ...write,
    idempotencyKey: "0f8fad5b-d9cb-469f-a165-70867728950f",
  };
  const once = await call(keyed);
  assert.equal(once.ok, true, JSON.stringify(once.value));
  const again = await call(keyed);
  assert.equal(again.value.replayed, true, JSON.stringify(again.value));
  assert.equal(saves.length, 1);
  const placed = loadWhiteboard(saves[0]).board.objects.filter((o) =>
    [chart, story].includes(o.asset),
  );
  assert.deepEqual(
    placed.map(({ id: _id, ...rest }) => ({ ...rest })),
    [
      {
        type: "placement",
        asset: chart,
        part: null,
        locked: false,
        resolution: "live",
        box: { x: 0, y: 400, w: 720, h: 480 },
      },
      {
        type: "placement",
        asset: story,
        part: "opening",
        resolution: "live",
        box: PLACED_BOX,
        locked: false,
      },
    ],
  );
  assert.deepEqual(once.value.refs, { chart: placed[0].id });
  // A person who reads only the story's publication is checked against its scenes there.
  assert.deepEqual(
    new Set(views.map(String)),
    new Set([`${story},publication-live`]),
  );
});

test("DG-537: place and an insert of a placement refuse an unreadable, a trashed and an unknown document alike, and a part that is no scene; nothing is saved", async () => {
  const { call, board, first, tag, saves, hidden, sources, asked, logged } =
    await whiteboardWorld();
  const [diagram, story, trashed] = [ID(610), ID(611), ID(612)];
  sources.set(diagram, okSource("diagram", 8001));
  sources.set(story, okSource("story", 8002));
  sources.set(trashed, { access: "missing" });
  const shapes = {
    place: (asset, part) => ({
      op: "place",
      assetId: asset,
      box: PLACED_BOX,
      ...(part ? { part } : {}),
    }),
    insert: (asset, part) => ({
      op: "insert",
      type: "placement",
      box: PLACED_BOX,
      style: { asset, resolution: "live", ...(part ? { part } : {}) },
    }),
  };
  const run = (verb, operation) =>
    call({
      verb,
      documentId: board,
      ...(verb === "write"
        ? { etag: tag(first), expectedRevisionId: first }
        : {}),
      operations: [{ op: "remove", id: "n0" }, operation],
    });
  for (const [op, shape] of Object.entries(shapes))
    for (const verb of ["validate", "write"]) {
      const answers = [];
      for (const asset of [hidden, trashed, ID(699), "no-document"]) {
        const { ok, value } = await run(verb, shape(asset));
        assert.equal(ok, false);
        assert.equal(value.code, "not-found", JSON.stringify(value));
        assert.equal(JSON.stringify(value).includes(asset), false);
        const { idempotencyKey: _key, ...rest } = value;
        answers.push(rest);
      }
      assert.deepEqual(answers[0].operation, {
        index: 1,
        op,
        reason: "not-found",
        message: "Operation 1: you can read no document with this ID.",
      });
      for (const answer of answers) assert.deepEqual(answer, answers[0]);
      for (const [asset, part, reason] of [
        [story, "nope", "not-found"],
        [story, "gone", "not-found"],
        [diagram, "opening", "bad-argument"],
      ]) {
        const { ok, value } = await run(verb, shape(asset, part));
        assert.equal(ok, false, `${op} ${part}`);
        assert.equal(value.code, "invalid-request", JSON.stringify(value));
        assert.equal(value.operation.reason, reason);
        assert.equal(value.operation.index, 1);
      }
      const good = await run("validate", shape(story, "opening"));
      assert.equal(good.value.valid, true, JSON.stringify(good.value));
    }
  assert.equal(saves.length, 0);
  assert.equal(logged.join("\n").includes(hidden), false);
  // The generic add stays as shipped: no document is asked for.
  asked.length = 0;
  const added = await call({
    verb: "validate",
    documentId: board,
    operations: [
      {
        op: "add",
        list: "objects",
        item: {
          id: "p-added",
          type: "placement",
          asset: hidden,
          resolution: "live",
          box: PLACED_BOX,
        },
      },
    ],
  });
  assert.equal(added.value.valid, true, JSON.stringify(added.value));
  assert.deepEqual(asked, []);
});

/** A source whose head this person reads and which has no approved version. */
const unapprovedSource = (kind) => ({
  access: "ok",
  kind,
  source: "head",
  unapproved: true,
});

test("DG-537 A12: place with resolution approved saves one approved placement, also when the call is repeated; update changes the resolution alone and keeps it when it is not set", async () => {
  const { call, board, first, tag, saves, docs, sources, asked, views } =
    await whiteboardWorld();
  const { loadWhiteboard } =
    await import("../../src/spec/whiteboard-source.mjs");
  const story = ID(611);
  sources.set(story, okSource("story", 8002));
  const write = (operations, more) => {
    const head = docs.get(board).headRevisionId;
    return call({
      verb: "write",
      documentId: board,
      etag: tag(head),
      expectedRevisionId: head,
      operations,
      ...more,
    });
  };
  const keyed = {
    etag: tag(first),
    expectedRevisionId: first,
    idempotencyKey: "0f8fad5b-d9cb-469f-a165-70867728950f",
  };
  const place = [
    {
      op: "place",
      assetId: story,
      part: "opening",
      resolution: "approved",
      box: PLACED_BOX,
      ref: "tile",
    },
  ];
  const once = await write(place, keyed);
  assert.equal(once.ok, true, JSON.stringify(once.value));
  const again = await write(place, keyed);
  assert.equal(again.value.replayed, true, JSON.stringify(again.value));
  assert.equal(saves.length, 1);
  const id = once.value.refs.tile;
  const stored = () =>
    loadWhiteboard(saves.at(-1)).board.objects.filter((o) => o.asset === story);
  const expected = {
    id,
    type: "placement",
    asset: story,
    part: "opening",
    resolution: "approved",
    box: PLACED_BOX,
    locked: false,
  };
  assert.deepEqual(structuredClone(stored()), [expected]);
  // The scene is looked up in the approved version, though this person reads the head.
  assert.deepEqual(
    new Set(views.map(String)),
    new Set([`${story},publication-live`]),
  );

  // Not set: kept, and no document is asked for.
  asked.length = 0;
  const box = { ...PLACED_BOX, x: 40 };
  const moved = await write([{ op: "update", id, set: { box } }]);
  assert.equal(moved.ok, true, JSON.stringify(moved.value));
  assert.deepEqual(structuredClone(stored()), [{ ...expected, box }]);
  assert.deepEqual(asked, []);
  for (const resolution of ["live", "approved"]) {
    const set = await write([{ op: "update", id, set: { resolution } }]);
    assert.equal(set.ok, true, JSON.stringify(set.value));
    assert.deepEqual(structuredClone(stored()), [
      { ...expected, box, resolution },
    ]);
  }
  assert.deepEqual(asked, [story]);
});

test("DG-537: approved is refused while the document has no approved version, only for who may know it; validate and write answer alike and nothing is saved", async () => {
  const {
    call,
    board,
    saves,
    hidden,
    sources,
    approvals,
    approvedScenes,
    append,
    tag,
    logged,
  } = await whiteboardWorld();
  const [draft, story, trashed, unreadable] = [610, 611, 612, 613].map(ID);
  sources.set(draft, okSource("diagram", 8001));
  approvals.set(draft, unapprovedSource("diagram"));
  sources.set(story, okSource("story", 8002));
  approvedScenes.set(story, [{ id: "closing", status: "ok", title: "End" }]);
  sources.set(trashed, { access: "missing" });
  // It has an approved version, which this person may not read.
  sources.set(unreadable, okSource("diagram", 8003));
  approvals.set(unreadable, {
    access: "ok",
    kind: "diagram",
    source: "head",
  });
  const all = [draft, story, trashed, unreadable, hidden, ID(699)];
  const head = append(
    board,
    `title: B\nwhiteboard: 1\nobjects:\n  - { id: n0, type: sticky, box: { x: 0, y: 0, w: 10, h: 10 }, text: A }\n${[
      ...all.map((asset) => [`p-${asset.slice(-3)}`, asset, ""]),
      [`s-opening`, story, "part: opening, "],
      [`s-closing`, story, "part: closing, "],
    ]
      .map(
        ([id, asset, part]) =>
          `  - { id: ${id}, type: placement, asset: ${asset}, ${part}resolution: live, box: { x: 0, y: 0, w: 10, h: 10 } }\n`,
      )
      .join("")}`,
  );
  const shapes = {
    place: (asset, part, resolution = "approved") => ({
      op: "place",
      assetId: asset,
      box: PLACED_BOX,
      resolution,
      ...(part ? { part } : {}),
    }),
    insert: (asset, part, resolution = "approved") => ({
      op: "insert",
      type: "placement",
      box: PLACED_BOX,
      style: { asset, resolution, ...(part ? { part } : {}) },
    }),
    update: (asset, part, resolution = "approved") => ({
      op: "update",
      id: part ? `s-${part}` : `p-${asset.slice(-3)}`,
      set: { resolution },
    }),
  };
  const run = async (verb, operation) => {
    const { ok, value } = await call({
      verb,
      documentId: board,
      ...(verb === "write"
        ? { etag: tag(head), expectedRevisionId: head }
        : {}),
      operations: [{ op: "remove", id: "n0" }, operation],
    });
    const { idempotencyKey: _key, verb: _verb, ...rest } = value;
    return { ok, ...rest };
  };
  for (const [op, shape] of Object.entries(shapes)) {
    const both = async (operation) => {
      const answers = [
        await run("validate", operation),
        await run("write", operation),
      ];
      assert.equal(answers[0].ok, false, JSON.stringify(answers[0]));
      assert.deepEqual(answers[1], answers[0], op);
      return answers[0];
    };
    const none = await both(shape(draft));
    assert.equal(none.code, "invalid-request", JSON.stringify(none));
    assert.deepEqual(none.operation, {
      index: 1,
      op,
      reason: "not-approved",
      message: "Operation 1: this item has no approved version yet.",
    });
    const unknown = await both(shape(ID(699)));
    assert.equal(unknown.code, "not-found", JSON.stringify(unknown));
    for (const asset of [unreadable, hidden, trashed])
      assert.deepEqual(await both(shape(asset)), unknown, asset);
    // The story's head has "opening"; its approved version has only "closing".
    const scene = await both(shape(story, "opening"));
    assert.deepEqual(
      [scene.code, scene.operation.reason, scene.operation.message],
      [
        "invalid-request",
        "not-found",
        "Operation 1: the story's approved version has no scene with this key.",
      ],
    );
    for (const good of [
      shape(story),
      shape(story, "closing"),
      shape(draft, null, "live"),
      shape(story, "opening", "live"),
    ]) {
      const answer = await run("validate", good);
      assert.equal(answer.valid, true, JSON.stringify([good, answer]));
    }
  }
  assert.equal(saves.length, 0);
  assert.equal(logged.join("\n").includes(hidden), false);
});

test("DG-537: an update of a placement's asset, part or resolution is checked on the finished board; validate, dry run and write answer alike and a refused call saves nothing", async () => {
  const {
    call,
    board,
    saves,
    hidden,
    sources,
    approvals,
    approvedScenes,
    asked,
    views,
    append,
    tag,
    logged,
  } = await whiteboardWorld();
  const [draft, story, good] = [610, 611, 614].map(ID);
  sources.set(draft, okSource("diagram", 8001));
  approvals.set(draft, unapprovedSource("diagram"));
  sources.set(story, okSource("story", 8002));
  approvedScenes.set(story, [{ id: "closing", status: "ok", title: "End" }]);
  sources.set(good, okSource("diagram", 8004));
  const head = append(
    board,
    `title: B\nwhiteboard: 1\nobjects:\n${[
      ["live", good, "resolution: live"],
      ["done", good, "resolution: approved"],
      ["scene", story, "part: closing, resolution: approved"],
      // Its source had an approved version once.
      ["lost", draft, "resolution: approved"],
    ]
      .map(
        ([id, asset, rest]) =>
          `  - { id: ${id}, type: placement, asset: ${asset}, ${rest}, box: { x: 0, y: 0, w: 10, h: 10 } }\n`,
      )
      .join("")}`,
  );
  const update = (id, set) => ({ op: "update", id, set });
  const approve = (id) => update(id, { resolution: "approved" });
  const run = async (verb, operations, more) => {
    const { ok, value } = await call({
      verb,
      documentId: board,
      ...(verb === "write"
        ? { etag: tag(head), expectedRevisionId: head }
        : {}),
      operations,
      ...more,
    });
    const { idempotencyKey: _key, verb: _verb, ...rest } = value;
    return { ok, ...rest };
  };
  const refused = async (...operations) => {
    const answer = await run("validate", operations);
    assert.equal(answer.ok, false, JSON.stringify([operations, answer]));
    for (const more of [{ dryRun: true }, {}])
      assert.deepEqual(await run("write", operations, more), answer);
    assert.equal(saves.length, 0);
    const { code, operation } = answer;
    return [code, operation.op, operation.reason, operation.message];
  };
  const notApproved = (index) => [
    "invalid-request",
    "update",
    "not-approved",
    `Operation ${index}: this item has no approved version yet.`,
  ];
  const notFound = (index) => [
    "not-found",
    "update",
    "not-found",
    `Operation ${index}: you can read no document with this ID.`,
  ];
  const noScene = (index) => [
    "invalid-request",
    "update",
    "not-found",
    `Operation ${index}: the story's approved version has no scene with this key.`,
  ];
  for (const [asset, expected] of [
    [draft, notApproved],
    [hidden, notFound],
    [ID(699), notFound],
  ]) {
    const set = { asset };
    assert.deepEqual(await refused(update("done", set)), expected(0), asset);
    assert.deepEqual(
      await refused(approve("live"), update("live", set)),
      expected(1),
      asset,
    );
    assert.deepEqual(
      await refused(update("live", set), approve("live")),
      expected(1),
      asset,
    );
  }
  assert.deepEqual(
    await refused(update("scene", { part: "opening" })),
    noScene(0),
  );
  assert.deepEqual(
    await refused(update("done", { asset: story, part: "opening" })),
    noScene(0),
  );
  // Several fail: the lowest index. `lost` is named by its second update, so `scene` is first.
  assert.deepEqual(
    await refused(
      approve("lost"),
      update("scene", { part: "opening" }),
      approve("lost"),
    ),
    noScene(1),
  );
  // An operation that cannot be applied is reported first, whatever its index.
  const [, op, , message] = await refused(approve("lost"), {
    op: "remove",
    id: "nothing",
  });
  assert.deepEqual([op, message.startsWith("Operation 1: ")], ["remove", true]);

  // The finished board is fine, or the update left what the placement shows as it was.
  const live = { resolution: "live" };
  const box = { x: 5, y: 5, w: 10, h: 10 };
  const draftApproved = { asset: draft, resolution: "approved" };
  for (const [operations, lookups] of [
    [[update("live", draftApproved), update("live", live)], 0],
    [[approve("lost"), { op: "remove", id: "lost" }], 0],
    [[approve("lost"), update("lost", { asset: good })], 1],
    [
      [update("scene", { part: "opening" }), update("scene", { part: null })],
      1,
    ],
    [[update("live", { asset: hidden, part: "opening" })], 0],
    [[update("lost", live)], 0],
    [[update("lost", { box })], 0],
    // However often one placement is set, its document is asked for once.
    [
      Array.from({ length: 20 }, (_, x) =>
        update("scene", { resolution: "approved", box: { ...box, x } }),
      ),
      1,
    ],
  ]) {
    asked.length = 0;
    views.length = 0;
    const answer = await run("validate", operations);
    assert.equal(answer.valid, true, JSON.stringify([operations, answer]));
    assert.equal(asked.length, lookups, JSON.stringify(operations));
    assert.equal(views.length <= lookups, true, JSON.stringify(operations));
    const dry = await run("write", operations, { dryRun: true });
    assert.equal(dry.valid, true, JSON.stringify([operations, dry]));
  }
  assert.equal(saves.length, 0);
  const saved = await run("write", [
    approve("lost"),
    update("lost", { asset: good }),
  ]);
  assert.equal(saved.ok, true, JSON.stringify(saved));
  assert.equal(saves.length, 1);
  assert.equal(logged.join("\n").includes(hidden), false);
});

test("DG-537: one call that places a scene live and approved looks it up in both versions", async () => {
  const { call, board, sources, approvedScenes, views } =
    await whiteboardWorld();
  const story = ID(611);
  sources.set(story, okSource("story", 8002));
  approvedScenes.set(story, [{ id: "closing", status: "ok", title: "End" }]);
  const place = (part, resolution) => ({
    op: "place",
    assetId: story,
    part,
    resolution,
    box: PLACED_BOX,
  });
  const validate = (...operations) =>
    call({ verb: "validate", documentId: board, operations });
  // The head has "opening", the approved version has only "closing".
  const { ok, value } = await validate(
    place("opening", "live"),
    place("opening", "approved"),
  );
  assert.equal(ok, false, JSON.stringify(value));
  assert.equal(
    value.operation.message,
    "Operation 1: the story's approved version has no scene with this key.",
  );
  views.length = 0;
  const both = await validate(
    place("closing", "approved"),
    place("opening", "live"),
    place("opening", "live"),
  );
  assert.equal(both.value.valid, true, JSON.stringify(both.value));
  assert.deepEqual(views, [
    [story, "publication-live"],
    [story, "revision-live"],
  ]);
});

test("DG-537: a person who reads only a board's publication reads that revision, its restricted placement without its source", async () => {
  const { call, board, first, hidden, published } = await whiteboardWorld();
  const reader = actorFor(ID(950));
  const unread = await call({ verb: "read", documentId: board }, reader);
  assert.deepEqual([unread.ok, unread.value.code], [false, "not-found"]);
  published.set(board, {
    document: { id: board, kind: "whiteboard", title: "Release board" },
    publication: { id: ID(960), revisionId: first },
    snapshot: {
      root: {
        yaml: `title: Release board\nwhiteboard: 1\nobjects:\n  - { id: p-hidden, type: placement, asset: ${hidden}, resolution: live, box: { x: 0, y: 0, w: 10, h: 10 } }\n`,
      },
    },
  });
  const overview = await call({ verb: "read", documentId: board }, reader);
  assert.equal(overview.ok, true, JSON.stringify(overview.value));
  assert.deepEqual(
    [overview.value.source, overview.value.etag, overview.value.revisionId],
    ["publication", null, first],
  );
  const page = await call(
    { verb: "read", documentId: board, cursor: overview.value.nextCursor },
    reader,
  );
  assert.equal(page.ok, true, JSON.stringify(page.value));
  assert.deepEqual(page.value.objects, [
    { id: "p-hidden", box: { x: 0, y: 0, w: 10, h: 10 }, access: "restricted" },
  ]);
  assert.equal(
    JSON.stringify([overview.value, page.value]).includes(hidden),
    false,
  );
});

const imagesOf = async (text) => {
  const { loadWhiteboard } =
    await import("../../src/spec/whiteboard-source.mjs");
  return loadWhiteboard(text).board.objects.filter((o) => o.type === "image");
};

test("DG-536 M12: image saves one image object with the picture's name, a repeat with the same key saves no second, validate and a dry run save none", async () => {
  const { call, board, first, tag, saves, docs, pictures, listings } =
    await whiteboardWorld();
  const [shot, plain] = [ID(620), ID(621)];
  pictures.set(shot, { name: "Checkout (2)" });
  pictures.set(plain, { name: "Plain" });
  const operations = [
    { op: "image", mediaId: shot, at: { x: 5, y: 400 }, ref: "shot" },
    { op: "image", mediaId: plain, at: { x: 600, y: 400 }, alt: "A plan" },
    { op: "image", mediaId: shot, box: PLACED_BOX },
  ];
  const checked = await call({
    verb: "validate",
    documentId: board,
    operations,
  });
  assert.deepEqual(
    [checked.ok, checked.value.valid, checked.value.checked],
    [true, true, "save"],
    JSON.stringify(checked.value),
  );
  const write = {
    verb: "write",
    documentId: board,
    etag: tag(first),
    expectedRevisionId: first,
    operations,
  };
  const dry = await call({ ...write, dryRun: true });
  assert.equal(dry.ok, true, JSON.stringify(dry.value));
  assert.equal(saves.length, 0);
  assert.equal(docs.get(board).headRevisionId, first);
  const keyed = {
    ...write,
    idempotencyKey: "0f8fad5b-d9cb-469f-a165-70867728950f",
  };
  listings.count = 0;
  const once = await call(keyed);
  assert.equal(once.ok, true, JSON.stringify(once.value));
  // One listing names every picture of the call.
  assert.equal(listings.count, 1);
  const again = await call(keyed);
  assert.equal(again.value.replayed, true, JSON.stringify(again.value));
  assert.equal(saves.length, 1);
  const images = await imagesOf(saves[0]);
  assert.deepEqual(
    images.map(({ media, box, alt }) => [media, box, alt]),
    [
      [shot, { x: 5, y: 400, w: 480, h: 360 }, "Checkout 2"],
      [plain, { x: 600, y: 400, w: 480, h: 360 }, "A plan"],
      [shot, PLACED_BOX, "Checkout 2"],
    ],
  );
  assert.deepEqual(once.value.refs, { shot: images[0].id });
  // Another picture in the same object; resize and remove stay the generic operations.
  const second = docs.get(board).headRevisionId;
  const changed = await call({
    ...write,
    etag: tag(second),
    expectedRevisionId: second,
    operations: [
      { op: "image", mediaId: plain, replace: images[0].id },
      { op: "update", id: images[1].id, set: { box: PLACED_BOX } },
      { op: "remove", id: images[2].id },
    ],
  });
  assert.equal(changed.ok, true, JSON.stringify(changed.value));
  assert.deepEqual(
    (await imagesOf(saves[1])).map(({ id, media, box, alt }) => [
      id,
      media,
      box,
      alt,
    ]),
    [
      [images[0].id, plain, images[0].box, "Checkout 2"],
      [images[1].id, plain, PLACED_BOX, "A plan"],
    ],
  );
});

test("DG-536 M12: stickies: validate answers the boxes and stores nothing; a write repeated with its key is one revision", async () => {
  const { call, board, first, tag, saves, docs } = await whiteboardWorld();
  const text = Array.from({ length: 10 }, (_, i) => `Note ${i + 1}`).join("\n");
  const operations = [{ op: "stickies", text, at: { x: 0, y: 900 } }];
  const shown = await call({ verb: "validate", documentId: board, operations });
  assert.equal(shown.ok, true, JSON.stringify(shown.value));
  assert.equal(shown.value.valid, true);
  const boxes = Object.values(shown.value.boxes);
  assert.equal(boxes.length, 10);
  assert.deepEqual(boxes[5], { x: 0, y: 1076, w: 160, h: 160 });
  assert.equal(saves.length, 0);
  assert.equal(docs.get(board).headRevisionId, first);
  const keyed = {
    verb: "write",
    documentId: board,
    etag: tag(first),
    expectedRevisionId: first,
    operations,
    idempotencyKey: "0f8fad5b-d9cb-469f-a165-70867728950f",
  };
  const once = await call(keyed);
  assert.equal(once.ok, true, JSON.stringify(once.value));
  assert.equal((await call(keyed)).value.replayed, true);
  assert.equal(saves.length, 1);
  // What validate showed is what the write stored.
  assert.deepEqual(once.value.boxes, shown.value.boxes);
  const { loadWhiteboard } =
    await import("../../src/spec/whiteboard-source.mjs");
  assert.deepEqual(
    loadWhiteboard(saves[0])
      .board.objects.filter((o) => Object.hasOwn(once.value.boxes, o.id))
      .map((o) => [o.type, o.text]),
    text.split("\n").map((line) => ["sticky", line]),
  );
});

test("DG-536: a picture this person may not use here is refused as an unknown one, added or replaced; nothing is saved", async () => {
  const { call, board, first, tag, saves, pictures, append } =
    await whiteboardWorld();
  const [mine, other, unknown] = [ID(620), ID(630), ID(699)];
  pictures.set(mine, { name: "Mine" });
  // A stored picture only a publication shows, which this call does not name.
  pictures.set(other, { publicationId: ID(970) });
  const head = append(
    board,
    `title: Release board\nwhiteboard: 1\nobjects:\n  - { id: im1, type: image, media: ${mine}, box: { x: 0, y: 0, w: 10, h: 10 } }\n`,
  );
  assert.notEqual(head, first);
  const run = (verb, operation) =>
    call({
      verb,
      documentId: board,
      ...(verb === "write"
        ? { etag: tag(head), expectedRevisionId: head }
        : {}),
      operations: [operation],
    });
  for (const shape of [
    (mediaId) => ({ op: "image", mediaId, at: { x: 0, y: 0 } }),
    (mediaId) => ({ op: "image", mediaId, box: PLACED_BOX }),
    (mediaId) => ({ op: "image", mediaId, replace: "im1" }),
  ])
    for (const verb of ["validate", "write"]) {
      const answers = [];
      for (const mediaId of [other, unknown]) {
        const { ok, value } = await run(verb, shape(mediaId));
        assert.equal(ok, verb === "validate", JSON.stringify(value));
        assert.equal(value.valid, false);
        assert.equal(value.diagnosticCount, 1);
        assert.ok(
          value.diagnostics[0].message.endsWith(
            WHITEBOARD_IMAGE_MESSAGES.missing,
          ),
          value.diagnostics[0].message,
        );
        if (verb === "write") assert.equal(value.code, "validation-failed");
        const { idempotencyKey: _key, ...rest } = value;
        answers.push(rest);
      }
      assert.deepEqual(answers[0], answers[1]);
    }
  assert.equal(saves.length, 0);
});

test("DG-536: a board whose pictures pass the limit together is refused in the browser's words", async () => {
  const { call, board, first, tag, saves, pictures } = await whiteboardWorld();
  pictures.set(ID(620), { name: "Large", tooLarge: true });
  const args = {
    documentId: board,
    operations: [{ op: "image", mediaId: ID(620), box: PLACED_BOX }],
  };
  const pattern =
    /^The image "[\w-]+": This board's images are larger than 60 MB together\. Remove an image or use a smaller one\.$/;
  const checked = await call({ verb: "validate", ...args });
  assert.match(checked.value.diagnostics[0].message, pattern);
  const written = await call({
    verb: "write",
    etag: tag(first),
    expectedRevisionId: first,
    ...args,
  });
  assert.equal(written.value.code, "validation-failed");
  assert.match(written.value.diagnostics[0].message, pattern);
  // The refusal's own sentence, the HTTP save's, says the same.
  assert.equal(
    written.value.error,
    `Content failed validation: The image "im1": This board's images are larger than 60 MB together. Remove an image or use a smaller one.`,
  );
  assert.equal(saves.length, 0);
});

test("DG-536: reviewBasePublicationId reaches the save, so a copy shows its original's pictures; left out, the save gets none", async () => {
  const { call, board, first, tag, saves, inputs, docs, pictures } =
    await whiteboardWorld();
  const [publicationId, theirs] = [ID(970), ID(640)];
  pictures.set(theirs, { publicationId });
  const args = {
    documentId: board,
    operations: [{ op: "image", mediaId: theirs, at: { x: 0, y: 0 } }],
  };
  const based = { ...args, reviewBasePublicationId: publicationId };
  const at = { verb: "write", etag: tag(first), expectedRevisionId: first };
  for (const without of [
    args,
    { ...args, reviewBasePublicationId: null },
    { ...args, reviewBasePublicationId: ID(971) },
  ]) {
    const checked = await call({ verb: "validate", ...without });
    assert.equal(checked.value.valid, false, JSON.stringify(checked.value));
    const refused = await call({ ...at, ...without });
    assert.equal(refused.value.code, "validation-failed");
  }
  assert.equal(saves.length, 0);
  const checked = await call({ verb: "validate", ...based });
  assert.equal(checked.value.valid, true, JSON.stringify(checked.value));
  const written = await call({ ...at, ...based });
  assert.equal(written.ok, true, JSON.stringify(written.value));
  // No Media names it.
  assert.deepEqual(
    (await imagesOf(saves[0])).map(({ box, alt }) => [box, alt]),
    [[{ x: 0, y: 0, w: 480, h: 360 }, "image"]],
  );
  assert.equal(inputs[0].reviewBasePublicationId, publicationId);
  const head = docs.get(board).headRevisionId;
  pictures.get(theirs).publicationId = undefined;
  const later = await call({
    verb: "write",
    documentId: board,
    etag: tag(head),
    expectedRevisionId: head,
    operations: [{ op: "update", id: "n0", set: { text: "Later" } }],
  });
  assert.equal(later.ok, true, JSON.stringify(later.value));
  assert.equal(Object.hasOwn(inputs[1], "reviewBasePublicationId"), false);
  // With a text there is no save to base on a publication.
  const text = await call({
    verb: "validate",
    text: "title: A\nwhiteboard: 1\nobjects: []\n",
    reviewBasePublicationId: publicationId,
  });
  assert.equal(text.value.code, "invalid-request");
});

test("DG-536: a failed Media listing fails the call; it is not a picture without a name", async () => {
  const { call, board, first, tag, saves, pictures, listings } =
    await whiteboardWorld();
  pictures.set(ID(620), { name: "Shot" });
  listings.fault = new StoreError("capacity-exceeded");
  const answer = await call({
    verb: "write",
    documentId: board,
    etag: tag(first),
    expectedRevisionId: first,
    operations: [{ op: "image", mediaId: ID(620), at: { x: 0, y: 0 } }],
  });
  assert.equal(answer.ok, false, JSON.stringify(answer.value));
  // errors.mjs: a service's capacity-exceeded is a tool's read-budget.
  assert.equal(answer.value.code, "read-budget");
  assert.equal(listings.count, 1);
  assert.equal(saves.length, 0);
});

test("DG-536 M13: a person who may only read the board's publication, or not at all, writes no image", async () => {
  const { call, board, first, tag, saves, pictures, published, listings } =
    await whiteboardWorld();
  const reader = actorFor(ID(950));
  pictures.set(ID(620), { name: "Shot" });
  const operations = [{ op: "image", mediaId: ID(620), at: { x: 0, y: 0 } }];
  const calls = [
    { verb: "validate", documentId: board, operations },
    {
      verb: "write",
      documentId: board,
      etag: tag(first),
      expectedRevisionId: first,
      operations,
    },
  ];
  const refuseAll = async () => {
    for (const args of calls) {
      const { ok, value } = await call(args, reader);
      assert.deepEqual([ok, value.code], [false, "not-found"], args.verb);
    }
  };
  await refuseAll();
  published.set(board, {
    document: { id: board, kind: "whiteboard", title: "Release board" },
    publication: { id: ID(960), revisionId: first },
    snapshot: { root: { yaml: "title: A\nwhiteboard: 1\nobjects: []\n" } },
  });
  await refuseAll();
  assert.deepEqual([saves.length, listings.count], [0, 0]);
});

const PRECISION = readFileSync(
  new URL(
    "./fixtures/whiteboards/wb-precision-operations.yaml",
    import.meta.url,
  ),
  "utf8",
);

test("DG-545 P9 and P12: validating and replaying one precision batch preserves editor geometry", async () => {
  const { call, board, append, saves, docs, tag } = await whiteboardWorld();
  const first = append(board, PRECISION);
  const { loadWhiteboard } =
    await import("../../src/spec/whiteboard-source.mjs");
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const { module: editor } = await runnerImport(
    `${root}src/whiteboard/editor/editor-arranging.ts`,
    { root, configFile: false, logLevel: "error" },
  );
  const ids = ["s-left", "s-right", "s-lock"];
  const plan = editor.planTidy(loadWhiteboard(PRECISION).board, ids, "row", 24);
  const tidy = editor.applyTidy(PRECISION, plan);
  assert.equal(tidy.ok, true);
  const connected = editor.addConnectedShape(
    tidy.text,
    loadWhiteboard(tidy.text).board,
    "s-right",
    "right",
  );
  assert.equal(connected.edit.ok, true);
  const operations = [
    { op: "tidy", ids, layout: "row", gap: 24 },
    { op: "connected", from: "s-right", direction: "right", ref: "new-shape" },
  ];
  const expectBoxes = {
    "s-left": { x: -40, y: 25, w: 100, h: 60 },
    "s-right": { x: 84, y: 25, w: 60, h: 40 },
    [connected.id]: { x: 192, y: 25, w: 60, h: 40 },
  };
  const checked = await call({
    verb: "validate",
    documentId: board,
    operations,
  });
  assert.equal(checked.ok, true, JSON.stringify(checked.value));
  assert.equal(checked.value.valid, true);
  assert.deepEqual(checked.value.boxes, expectBoxes);
  assert.deepEqual(checked.value.lockedIds, ["s-lock"]);
  assert.equal(docs.get(board).headRevisionId, first);
  assert.equal(saves.length, 0);

  const batch = {
    verb: "write",
    documentId: board,
    etag: tag(first),
    expectedRevisionId: first,
    operations,
    idempotencyKey: "0f8fad5b-d9cb-469f-a165-708677289542",
  };
  const once = await call(batch);
  assert.equal(once.ok, true, JSON.stringify(once.value));
  assert.equal(once.value.refs["new-shape"], connected.id);
  assert.deepEqual(once.value.boxes, checked.value.boxes);
  assert.equal(saves[0], connected.edit.text);
  const replay = await call(batch);
  assert.equal(replay.ok, true, JSON.stringify(replay.value));
  assert.equal(replay.value.replayed, true);
  assert.equal(replay.value.revision.id, once.value.revision.id);
  assert.equal(saves.length, 1);
});

test("DG-545: the geometry budget counts carried objects once per operation and refuses the whole batch", async () => {
  const { call, board, append, saves, docs, tag } = await whiteboardWorld();
  const members = Array.from({ length: 1_998 }, (_, index) => `n${index + 1}`);
  const initial = [
    "whiteboard: 1",
    "title: Full board",
    "objects:",
    `  - { id: f-wide, type: frame, box: { x: 0, y: 0, w: 300, h: 300 }, members: [${members.join(", ")}] }`,
    ...members.map(
      (id) =>
        `  - { id: ${id}, type: sticky, box: { x: 20, y: 20, w: 40, h: 40 } }`,
    ),
    "  - { id: n-last, type: sticky, box: { x: 500, y: 80, w: 40, h: 40 } }",
    "",
  ].join("\n");
  const first = append(board, initial);
  const tidy = {
    op: "tidy",
    ids: ["f-wide", "n1", "n-last", "n-last"],
    layout: "row",
  };
  const input = {
    verb: "write",
    documentId: board,
    expectedRevisionId: first,
    etag: tag(first),
  };
  const oversized = await call({ ...input, operations: [tidy, tidy] });
  assert.equal(oversized.ok, false, JSON.stringify(oversized.value));
  assert.equal(oversized.value.code, "invalid-request");
  assert.equal(oversized.value.operation.index, 1);
  assert.match(
    oversized.value.operation.message,
    /at most 2000 objects per call/,
  );
  assert.equal(saves.length, 0);
  assert.equal(docs.get(board).headRevisionId, first);

  const fullBoard = await call({ ...input, operations: [tidy] });
  assert.equal(fullBoard.ok, true, JSON.stringify(fullBoard.value));
  assert.deepEqual(fullBoard.value.boxes["n-last"], {
    x: 316,
    y: 0,
    w: 40,
    h: 40,
  });
  assert.equal(saves.length, 1);
});

test("DG-545 P9: keyed alignment, style and guide changes retain bindings and appear in read", async () => {
  const { call, board, append, saves, tag } = await whiteboardWorld();
  const first = append(board, PRECISION);
  const input = {
    documentId: board,
    etag: tag(first),
    expectedRevisionId: first,
    operations: [
      { op: "arrange", ids: ["s-left", "s-right"], align: "bottom" },
      { op: "style", board: true, line: "sketch", pattern: "dashed" },
      { op: "style", ids: ["s-right"], follow: true },
      { op: "guide", action: "add", axis: "y", at: -23.5 },
    ],
  };
  const checked = await call({
    verb: "validate",
    documentId: board,
    operations: input.operations,
  });
  assert.equal(checked.ok, true, JSON.stringify(checked.value));
  assert.deepEqual(checked.value.boxes, {
    "s-left": { x: -40, y: 60, w: 100, h: 60 },
    "s-right": { x: 160, y: 80, w: 60, h: 40 },
  });
  assert.deepEqual(checked.value.guides, [{ id: "r1", axis: "y", at: -23.5 }]);
  assert.equal(saves.length, 0);
  const written = await call({ verb: "write", ...input });
  assert.equal(written.ok, true, JSON.stringify(written.value));
  assert.deepEqual(written.value.boxes, checked.value.boxes);
  assert.deepEqual(written.value.guides, checked.value.guides);

  const read = await call({ verb: "read", documentId: board });
  assert.deepEqual(read.value.guides, checked.value.guides);
  const { loadWhiteboard, parseWhiteboard } =
    await import("../../src/spec/whiteboard-source.mjs");
  const { board: result } = loadWhiteboard(saves[0]);
  const raw = parseWhiteboard(saves[0]).value;
  assert.equal(raw.objects.find(({ id }) => id === "s-right").line, undefined);
  assert.equal(
    raw.objects.find(({ id }) => id === "s-right").pattern,
    undefined,
  );
  assert.deepEqual(result.style, { line: "sketch", pattern: "dashed" });
  assert.deepEqual(result.objects.at(-1).from, {
    object: "s-left",
    anchor: "right",
  });
  assert.deepEqual(result.objects.at(-1).to, {
    object: "s-right",
    anchor: "left",
  });
});

test("DG-545 P10: a reader can read a board and cannot store or preview a precision edit", async () => {
  const reader = actorFor(ID(102));
  const { call, board, append, saves, docs, tag } = await whiteboardWorld({
    readerId: reader.id,
  });
  const first = append(board, PRECISION);
  assert.equal(
    (await call({ verb: "read", documentId: board }, reader)).ok,
    true,
  );
  for (const operation of [
    { op: "arrange", ids: ["s-left", "s-right"], align: "left" },
    { op: "tidy", ids: ["s-left", "s-right"], layout: "row" },
    { op: "connected", from: "s-left", direction: "right" },
    { op: "style", board: true, line: "sketch" },
    { op: "guide", action: "add", axis: "x", at: 0 },
  ]) {
    const write = await call(
      {
        verb: "write",
        documentId: board,
        etag: tag(first),
        expectedRevisionId: first,
        operations: [operation],
      },
      reader,
    );
    assert.equal(write.ok, false, JSON.stringify(write.value));
    assert.equal(write.value.code, "not-found", operation.op);
    const validate = await call(
      { verb: "validate", documentId: board, operations: [operation] },
      reader,
    );
    assert.equal(validate.ok, false, JSON.stringify(validate.value));
    assert.equal(validate.value.code, "not-found", operation.op);
    assert.equal(Object.hasOwn(validate.value, "boxes"), false);
  }
  assert.equal(saves.length, 0);
  assert.equal(docs.get(board).headRevisionId, first);
});

const STROKES = JSON.parse(
  readFileSync(
    new URL("./fixtures/whiteboards/strokes-v1.json", import.meta.url),
    "utf8",
  ),
).strokes;
const strokePoints = (id) => STROKES.find((stroke) => stroke.id === id).points;

test("DG-535 I10: ink and erase store what the browser's pen and eraser store; validate answers the fit and stores nothing", async () => {
  const { call, board, append, saves, docs, tag } = await whiteboardWorld();
  const { addStroke, eraseStrokes } =
    await import("../../src/spec/whiteboard-ink-edit.mjs");
  const first = append(board, PRECISION);
  const pressed = strokePoints("scribble-zigzag").map(([x, y], i) => [
    x,
    y,
    0.2 + (i % 8) / 10,
  ]);
  const style = { brush: "marker", width: 6, color: "accent-1" };
  const drawn = addStroke(PRECISION, pressed, style);
  const fitted = addStroke(
    drawn.text,
    strokePoints("rectangle-1"),
    { brush: "pen", width: 3, color: "ink-1" },
    { assist: true },
  );
  assert.equal(fitted.fitted, true);
  const operations = [
    { op: "ink", points: pressed, ...style, ref: "note" },
    { op: "ink", points: strokePoints("rectangle-1"), assist: true },
  ];
  const checked = await call({
    verb: "validate",
    documentId: board,
    operations: [
      ...operations,
      { op: "ink", points: strokePoints("scribble-spiral"), assist: true },
    ],
  });
  assert.equal(checked.value.valid, true, JSON.stringify(checked.value));
  assert.deepEqual(
    checked.value.assist.map(({ index, fitted: shape }) => [
      index,
      shape?.shape ?? null,
    ]),
    [
      [1, "rect"],
      [2, null],
    ],
  );
  assert.equal(saves.length, 0);
  assert.equal(docs.get(board).headRevisionId, first);

  const written = await call({
    verb: "write",
    documentId: board,
    etag: tag(first),
    expectedRevisionId: first,
    operations,
  });
  assert.equal(written.ok, true, JSON.stringify(written.value));
  assert.equal(saves[0], fitted.text);
  assert.equal(written.value.refs.note, drawn.ids[0]);

  const head = docs.get(board).headRevisionId;
  const erased = await call({
    verb: "write",
    documentId: board,
    etag: tag(head),
    expectedRevisionId: head,
    operations: [{ op: "erase", ids: drawn.ids }],
  });
  assert.equal(erased.ok, true, JSON.stringify(erased.value));
  assert.deepEqual(erased.value.erased, drawn.ids);
  assert.equal(saves[1], eraseStrokes(fitted.text, drawn.ids).text);
});

test("DG-535 I11: a stroke of 2,001 points and a 301st stroke answer the capacity diagnostic in validate and write; nothing is stored", async () => {
  const { call, board, append, saves, docs, tag } = await whiteboardWorld();
  const full = [
    "whiteboard: 1",
    "title: Full of ink",
    "objects:",
    ...Array.from(
      { length: 300 },
      (_, i) =>
        `  - { id: k${i + 1}, type: ink, at: { x: ${i}, y: 0 }, points: [[0, 0], [5, 5]], brush: pen, width: 3, color: ink-1 }`,
    ),
    "",
  ].join("\n");
  const contract = (await call({ verb: "contract" })).value;
  assert.equal(contract.limits.strokes, 300);
  assert.equal(contract.limits.inkPoints, 2_000);
  const long = Array.from({ length: 2_001 }, (_, i) => [i, i % 7]);
  for (const [text, points, limit] of [
    [PRECISION, long, "inkPoints"],
    [full, strokePoints("line-1"), "strokes"],
  ]) {
    const first = append(board, text);
    for (const args of [
      { verb: "validate" },
      { verb: "write", etag: tag(first), expectedRevisionId: first },
    ]) {
      const answer = await call({
        ...args,
        documentId: board,
        operations: [{ op: "ink", points }],
      });
      assert.equal(answer.ok, false, JSON.stringify(answer.value));
      const { op, index, diagnostics } = answer.value.operation;
      assert.deepEqual([op, index], ["ink", 0]);
      assert.deepEqual(
        diagnostics.map((d) => [d.code, d.severity, d.limit]),
        [["capacity-exceeded", "error", limit]],
      );
    }
    assert.equal(docs.get(board).headRevisionId, first);
  }
  assert.equal(saves.length, 0);
  // A board that is full of ink still takes every other change.
  const head = docs.get(board).headRevisionId;
  const other = await call({
    verb: "write",
    documentId: board,
    etag: tag(head),
    expectedRevisionId: head,
    operations: [{ op: "erase", rect: { x: -50, y: -50, w: 52, h: 100 } }],
  });
  assert.equal(other.ok, true, JSON.stringify(other.value));
  assert.equal(saves.length, 1);
});

test("DG-535 I7: a reader cannot draw, erase or preview either", async () => {
  const reader = actorFor(ID(102));
  const { call, board, append, saves, tag } = await whiteboardWorld({
    readerId: reader.id,
  });
  const first = append(board, PRECISION);
  for (const operation of [
    { op: "ink", points: strokePoints("rectangle-1"), assist: true },
    { op: "erase", rect: { x: 0, y: 0, w: 10, h: 10 } },
  ])
    for (const args of [
      { verb: "validate" },
      { verb: "write", etag: tag(first), expectedRevisionId: first },
    ]) {
      const answer = await call(
        { ...args, documentId: board, operations: [operation] },
        reader,
      );
      assert.equal(answer.value.code, "not-found", JSON.stringify(answer));
      assert.equal(Object.hasOwn(answer.value, "assist"), false);
    }
  assert.equal(saves.length, 0);
});

test("a write whose text is the head's saves a revision when it names another review base, and only then", async () => {
  const { call, board, append, saves, inputs, docs, tag } =
    await whiteboardWorld();
  append(board, PRECISION);
  const write = (more) => {
    const head = docs.get(board).headRevisionId;
    return call({
      verb: "write",
      documentId: board,
      etag: tag(head),
      expectedRevisionId: head,
      text: PRECISION,
      ...more,
    });
  };
  const reviewBasePublicationId = ID(970);
  assert.equal((await write({})).value.unchanged, true);
  const based = await write({ reviewBasePublicationId });
  assert.equal(based.value.unchanged, undefined, JSON.stringify(based.value));
  assert.equal(inputs[0].reviewBasePublicationId, reviewBasePublicationId);
  assert.equal(
    (await write({ reviewBasePublicationId })).value.unchanged,
    true,
  );
  assert.equal((await write({})).value.unchanged, true);
  assert.equal(saves.length, 1);
  const cleared = await write({ reviewBasePublicationId: null });
  assert.equal(cleared.value.unchanged, undefined);
  assert.equal(saves.length, 2);
});

test("DG-538 L7: layout, cell and place into a cell store what the browser stores; validate and write answer the cells", async () => {
  const { call, board, first, saves, docs, tag, sources, append } =
    await whiteboardWorld();
  const { addLayout, changeLayout, fillCell, removeLayout } =
    await import("../../src/spec/whiteboard-layout-edit.mjs");
  const { loadWhiteboard } =
    await import("../../src/spec/whiteboard-source.mjs");
  const chart = ID(610);
  sources.set(chart, okSource("chart", 8001));
  const start = "title: Layouts\nwhiteboard: 1\nobjects: []\n";
  const revision = append(board, start);
  assert.notEqual(revision, first);
  const box = { x: 40, y: 40, w: 900, h: 600 };
  const operations = [
    { op: "layout", preset: "bento", box, ref: "bento" },
    { op: "layout", id: "bento", columns: [2, 1, 1] },
    {
      op: "place",
      assetId: chart,
      cell: { layoutId: "bento", cellId: 1 },
      ref: "tile",
    },
    {
      op: "cell",
      layoutId: "bento",
      cellId: 2,
      content: { type: "sticky", text: "Note" },
    },
  ];
  const checked = await call({
    verb: "validate",
    documentId: board,
    operations,
  });
  assert.equal(checked.value.valid, true, JSON.stringify(checked.value));
  assert.equal(saves.length, 0);
  const written = await call({
    verb: "write",
    documentId: board,
    etag: tag(revision),
    expectedRevisionId: revision,
    operations,
  });
  assert.equal(written.ok, true, JSON.stringify(written.value));

  // The browser's commands, one after the other, give the same text.
  const added = addLayout(start, { preset: "bento", box });
  const layoutId = added.ids[0];
  const cells = loadWhiteboard(added.text).board.objects[0].cells;
  const tracked = changeLayout(added.text, layoutId, { columns: [2, 1, 1] });
  const tile = fillCell(tracked.text, layoutId, cells[0].id, {
    type: "placement",
    asset: chart,
    resolution: "live",
  });
  const noted = fillCell(tile.text, layoutId, cells[1].id, {
    type: "sticky",
    text: "Note",
  });
  assert.equal(noted.ok, true, JSON.stringify(noted));
  assert.equal(saves[0], noted.text);
  assert.deepEqual(written.value.refs, { bento: layoutId, tile: tile.ids[0] });
  const stored = loadWhiteboard(saves[0]).board.objects.find(
    (o) => o.id === layoutId,
  );
  const geometry = [
    {
      id: layoutId,
      cells: stored.cells.map(({ id, box: b }) => ({ id, box: b })),
    },
  ];
  assert.deepEqual(written.value.layouts, geometry);
  assert.deepEqual(checked.value.layouts, geometry);

  const head = docs.get(board).headRevisionId;
  const removed = await call({
    verb: "write",
    documentId: board,
    etag: tag(head),
    expectedRevisionId: head,
    operations: [{ op: "remove", id: layoutId, keepContent: true }],
  });
  assert.equal(removed.ok, true, JSON.stringify(removed.value));
  assert.equal(saves[1], removeLayout(noted.text, layoutId).text);
});

test("DG-538: a document this person cannot read fills no cell, by place or by cell; a full cell and a 49th cell are refused; nothing is stored", async () => {
  const { call, board, saves, docs, tag, hidden, append } =
    await whiteboardWorld();
  const start = "title: Layouts\nwhiteboard: 1\nobjects: []\n";
  const first = append(board, start);
  const layout = {
    op: "layout",
    preset: "grid",
    box: { x: 0, y: 0, w: 900, h: 600 },
    ref: "g",
  };
  const cell = { layoutId: "g", cellId: 1 };
  const both = async (operations) => {
    const answers = [];
    for (const args of [
      { verb: "validate" },
      { verb: "write", etag: tag(first), expectedRevisionId: first },
    ])
      answers.push(
        (await call({ ...args, documentId: board, operations })).value,
      );
    return answers;
  };
  for (const operation of [
    { op: "place", assetId: hidden, cell },
    {
      op: "cell",
      ...cell,
      content: { type: "placement", asset: hidden, resolution: "live" },
    },
  ])
    for (const answer of await both([layout, operation])) {
      assert.equal(answer.code, "not-found", JSON.stringify(answer));
      assert.equal(answer.operation.index, 1);
    }
  const sticky = { op: "cell", ...cell, content: { type: "sticky" } };
  for (const answer of await both([layout, sticky, sticky])) {
    assert.equal(answer.operation?.index, 2, JSON.stringify(answer));
    assert.match(JSON.stringify(answer), /This cell already has content\./);
  }
  const wide = { ...layout, preset: undefined };
  delete wide.preset;
  for (const answer of await both([
    { ...wide, columns: Array(49).fill(1), rows: [1] },
  ]))
    assert.deepEqual(
      answer.operation?.diagnostics?.map((d) => [d.code, d.limit]),
      [["capacity-exceeded", "cells"]],
      JSON.stringify(answer),
    );
  assert.equal(saves.length, 0);
  assert.equal(docs.get(board).headRevisionId, first);
});

test("DG-538: a reader cannot make, fill, change or remove a layout, or preview it", async () => {
  const reader = actorFor(ID(102));
  const { call, board, append, saves, tag } = await whiteboardWorld({
    readerId: reader.id,
  });
  const first = append(board, "title: Layouts\nwhiteboard: 1\nobjects: []\n");
  const layout = { op: "layout", preset: "grid", at: { x: 0, y: 0 }, ref: "g" };
  const cell = { layoutId: "g", cellId: 1 };
  for (const operations of [
    [layout],
    [layout, { op: "cell", ...cell, content: { type: "sticky" } }],
    [layout, { op: "remove", id: "g", keepContent: true }],
  ])
    for (const args of [
      { verb: "validate" },
      { verb: "write", etag: tag(first), expectedRevisionId: first },
    ]) {
      const answer = await call(
        { ...args, documentId: board, operations },
        reader,
      );
      assert.equal(answer.value.code, "not-found", JSON.stringify(answer));
      assert.equal(Object.hasOwn(answer.value, "layouts"), false);
    }
  assert.equal(saves.length, 0);
});

test("DG-541: link answers the address of a board or of a place on it, and who can open it", async () => {
  const readerId = ID(101);
  const reader = actorFor(readerId);
  const { call, board, access } = await whiteboardWorld({ readerId });
  const url = `https://atlas.test/#m/doc/${board}`;
  const whole = await call({ verb: "link", documentId: board });
  assert.equal(whole.ok, true, JSON.stringify(whole.value));
  assert.equal(whole.value.url, url);
  assert.deepEqual(whole.value.scope, { type: "board" });
  assert.deepEqual(whole.value.audience, {
    grants: [{ principalId: "p-1", role: "viewer" }],
    inherited: [],
    generalAccess: { scope: "restricted" },
  });
  for (const [scope, part] of [
    [{ type: "object", id: "n5" }, "object=n5"],
    [
      { type: "rect", rect: { x: -10.5, y: 0, w: 300, h: 200 } },
      "rect=-10.5,0,300,200",
    ],
  ]) {
    const { value } = await call({ verb: "link", documentId: board, scope });
    assert.equal(value.url, `${url}&${part}`);
    assert.deepEqual(value.scope, scope);
  }
  const missing = await call({
    verb: "link",
    documentId: board,
    scope: { type: "frame", id: "f-none" },
  });
  assert.equal(missing.ok, true);
  assert.equal(missing.value.url, undefined, "no address for nothing");
  assert.equal(missing.value.target.code, "target-missing");
  const long = await call({
    verb: "link",
    documentId: board,
    scope: { type: "rect", rect: { x: 1e-20, y: 0, w: 1, h: 1 } },
  });
  assert.equal(long.value.code, "invalid-request");
  // A reader may share the address, and learns nothing about who has access.
  const read = await call({ verb: "link", documentId: board }, reader);
  assert.equal(read.value.url, url);
  assert.equal(read.value.audience, null);
  // In a library the board has no access of its own.
  access.fault = Object.assign(new StoreError("asset-grants-refused"), {
    reason: "public-library",
  });
  const library = await call({ verb: "link", documentId: board });
  assert.deepEqual(library.value.audience, { library: "public-library" });
  const refused = await call(
    { verb: "link", documentId: board },
    actorFor(ID(999)),
  );
  assert.equal(refused.value.code, "not-found");
  assert.doesNotMatch(JSON.stringify(refused.value), /Release board/);
});

test("DG-541: restore brings deleted objects back as one new revision; dryRun lists collisions and rebinding first", async () => {
  const readerId = ID(101);
  const reader = actorFor(readerId);
  const { call, board, append, saves, inputs, retired, tag, docs } =
    await whiteboardWorld({ readerId });
  const item = (id, x, rest = "type: sticky") =>
    `  - { id: ${id}, ${rest}, box: { x: ${x}, y: 0, w: 100, h: 100 } }`;
  const yaml = (...lines) =>
    ["title: Release board", "whiteboard: 1", "objects:", ...lines, ""].join(
      "\n",
    );
  const arrow =
    "  - { id: c1, type: connector, from: { object: a, anchor: right }, to: { object: b, anchor: left } }";
  const from = append(
    board,
    yaml(item("a", 0), item("b", 300), item("keep", 600), arrow),
  );
  // Since then: both stickies and the connector deleted, and "b" drawn anew as another thing.
  const head = append(
    board,
    yaml(item("keep", 600), item("b", 900, "type: shape, shape: rect")),
  );
  retired.set(head, ["a", "c1"]);
  const args = {
    verb: "restore",
    documentId: board,
    fromRevisionId: from,
    ids: ["a", "b", "c1"],
    etag: tag(head),
    expectedRevisionId: head,
  };
  const planned = await call({ ...args, dryRun: true });
  assert.equal(planned.ok, true, JSON.stringify(planned.value));
  assert.equal(planned.value.dryRun, true);
  assert.equal(saves.length, 0, "nothing was written");
  assert.equal(docs.get(board).headRevisionId, head);
  const codes = planned.value.notes.map(({ code, id }) => `${code} ${id}`);
  const { restored } = planned.value;
  assert.deepEqual(Object.keys(restored).sort(), ["a", "b", "c1"]);
  assert.equal(restored.a, "a");
  assert.notEqual(restored.b, "b", "the ID is taken by another object");
  assert.ok(codes.includes("id-in-use b"), codes.join());
  assert.ok(codes.includes("rebound c1"), codes.join());

  const key = "11111111-2222-4333-8444-555555555555";
  const done = await call({ ...args, idempotencyKey: key });
  assert.equal(done.ok, true, JSON.stringify(done.value));
  assert.deepEqual(done.value.restored, restored, "as the dry run said");
  assert.deepEqual(inputs.at(-1).returnedFromRevisionIds, [from]);
  assert.match(saves[0], /id: keep\b/);
  assert.match(saves[0], new RegExp(`object: ${restored.b}\\b`));
  assert.equal(docs.get(board).headRevisionId, done.value.revision.id);
  await call({ ...args, idempotencyKey: key });
  assert.equal(saves.length, 1, "a retry writes no second revision");

  const stale = await call(args);
  assert.equal(stale.value.code, "precondition-failed");
  const now = {
    ...args,
    etag: done.value.etag,
    expectedRevisionId: done.value.revision.id,
  };
  const again = await call({ ...now, ids: ["a"] });
  assert.equal(again.ok, false, "it is on the board");
  assert.equal(again.value.code, "invalid-request");
  assert.equal(
    (await call({ ...now, ids: ["nope"] })).value.code,
    "invalid-request",
  );
  assert.equal(
    (await call({ ...now, fromRevisionId: ID(1234) })).value.code,
    "invalid-request",
  );
  assert.equal((await call({ ...now }, reader)).ok, false);
  assert.equal(saves.length, 1);
});

/** DG-542: an export service that keeps every link call and answers what `answer` gives. */
function exportService(answer) {
  const calls = [];
  return {
    calls,
    async link(input) {
      calls.push(input);
      return answer(input);
    },
  };
}

/** An audit request ID the server made: the export record refuses a call without one. */
const SERVER_REQUEST_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

test("DG-542: render and export hand the export service the person's call with a request ID and answer its private link", async () => {
  const REVISION = ID(7001);
  const service = exportService(({ format, scope, scale, pages }) => ({
    format,
    revisionId: REVISION,
    publicationId: null,
    ...(format === "png"
      ? { scope, scale, width: 200 * scale, height: 100 * scale }
      : { pages, pageCount: pages.length }),
    url: "https://atlas.test/api/v1/documents/x/whiteboard-export?token=t",
    expiresAt: "2026-12-18T10:05:00.000Z",
    recordId: "record-1",
    file: Buffer.from("never answered"),
  }));
  const { call, board, author } = await whiteboardWorld({
    whiteboardExports: service,
  });
  const png = await call({ verb: "render", documentId: board });
  assert.equal(png.ok, true, JSON.stringify(png.value));
  // The call's own signal goes along, so a call answered `timed-out` can stop the drawing.
  const asked = () => {
    const { signal, ...input } = service.calls.at(-1);
    assert.ok(signal instanceof AbortSignal);
    assert.equal(signal.aborted, false);
    return input;
  };
  const { requestId: pngRequest, ...pngCall } = asked();
  assert.match(pngRequest, SERVER_REQUEST_ID);
  assert.deepEqual(pngCall, {
    actor: author,
    documentId: board,
    theme: "light",
    format: "png",
    scope: { type: "board" },
    scale: 1,
  });
  assert.deepEqual(png.value, {
    verb: "render",
    documentId: board,
    revisionId: REVISION,
    publicationId: null,
    scope: { type: "board" },
    scale: 1,
    width: 200,
    height: 100,
    url: "https://atlas.test/api/v1/documents/x/whiteboard-export?token=t",
    expiresAt: "2026-12-18T10:05:00.000Z",
    recordId: "record-1",
  });
  const pdf = await call({
    verb: "export",
    documentId: board,
    theme: "dark",
    pages: [{ step: "st-1" }, { frame: "f-1" }],
  });
  assert.equal(pdf.ok, true, JSON.stringify(pdf.value));
  const { requestId: pdfRequest, ...pdfCall } = asked();
  assert.match(pdfRequest, SERVER_REQUEST_ID);
  assert.notEqual(pdfRequest, pngRequest);
  assert.deepEqual(pdfCall, {
    actor: author,
    documentId: board,
    theme: "dark",
    format: "pdf",
    pages: [{ step: "st-1" }, { frame: "f-1" }],
  });
  assert.equal(pdf.value.pageCount, 2);
  assert.equal(pdf.value.scope, undefined);
  assert.equal(pdf.value.file, undefined);
});

test("DG-542: a missing part answers target; a render refusal keeps its code; access lost is not-found", async () => {
  const { RenderJobError } =
    await import("../../server/managed/render-jobs.mjs");
  let refuse;
  const service = exportService(() => {
    throw refuse;
  });
  const { call, board } = await whiteboardWorld({ whiteboardExports: service });
  refuse = new RenderJobError("target-missing", 422);
  const scope = { type: "frame", id: "f-none" };
  const missing = await call({ verb: "render", documentId: board, scope });
  assert.equal(missing.ok, true);
  assert.deepEqual(missing.value, {
    verb: "render",
    documentId: board,
    target: { code: "target-missing", scope },
  });
  const pages = [{ frame: "f-none" }];
  const page = await call({ verb: "export", documentId: board, pages });
  assert.deepEqual(page.value.target, { code: "target-missing", pages });

  refuse = new RenderJobError("render-unavailable", 503, {
    reason: "not-configured",
  });
  const off = await call({ verb: "render", documentId: board });
  assert.equal(off.ok, false);
  assert.equal(off.value.code, "render-unavailable");
  assert.equal(off.value.retryable, false);

  refuse = new StoreError("export-access-changed");
  const lost = await call({ verb: "export", documentId: board, pages });
  assert.equal(lost.ok, false);
  assert.equal(lost.value.code, "not-found");
});

/**
 * DG-542: the real export service over fakes behind the MCP protocol. `draw(job)` is the render
 * service's job; `keptBytes` is what the kept files may weigh together (one fake PNG is 3).
 */
async function drawingWorld({ draw, ...options }) {
  const { createWhiteboardExports } =
    await import("../../server/managed/whiteboard-exports.mjs");
  const { parseCursorKeyring } =
    await import("../../server/managed/cursors.mjs");
  const { loadWhiteboard } =
    await import("../../src/spec/whiteboard-source.mjs");
  const { board: drawnBoard } = loadWhiteboard(
    readFileSync(
      new URL("./fixtures/whiteboards/wb-small.yaml", import.meta.url),
      "utf8",
    ),
  );
  const jobs = [];
  const recorded = [];
  const logged = [];
  const service = createWhiteboardExports({
    exports: {
      configured: true,
      async whiteboard(job) {
        jobs.push(job);
        const [width, height] = job.pageUrl
          .split("size=")[1]
          .split("x")
          .map(Number);
        await draw(job);
        return { png: Buffer.from("PNG"), width, height };
      },
    },
    scopes: {
      async version({ documentId }) {
        return {
          documentId,
          revisionId: ID(7001),
          publicationId: null,
          title: "Release board",
          board: drawnBoard,
        };
      },
    },
    records: {
      async recordWhiteboardExport(entry) {
        recorded.push(entry);
        return { id: ID(9500), documentId: entry.documentId };
      },
    },
    keys: parseCursorKeyring(`k1:${Buffer.alloc(32, 1).toString("base64url")}`),
    tenantId: TENANT,
    origin: "https://atlas.test",
    logger: (entry) => logged.push(entry),
  });
  const world = await whiteboardWorld({
    ...options,
    whiteboardExports: service,
  });
  return { ...world, jobs, recorded, exportLog: logged };
}

/** A long call cut after half a second, and the work the request still holds afterwards. */
function shortLongCall() {
  const kept = [];
  return {
    kept,
    options: {
      budgets: { callBudgetMs: 100, longCallBudgetMs: 500 },
      context: { hold: () => true, keep: (work) => kept.push(work) },
    },
  };
}

test("DG-542: a render answered timed-out aborts its drawing and writes no export record", async () => {
  const { RenderJobError } =
    await import("../../server/managed/render-jobs.mjs");
  const short = shortLongCall();
  const { call, board, jobs, recorded, exportLog } = await drawingWorld({
    ...short.options,
    // Draws until it is cut, as the render service client does.
    draw: ({ signal }) =>
      new Promise((resolve, reject) => {
        signal?.addEventListener("abort", () =>
          reject(
            new RenderJobError("render-cancelled", 503, {
              reason: "cancelled",
            }),
          ),
        );
      }),
  });
  const late = await call({ verb: "render", documentId: board });
  assert.equal(late.ok, false);
  assert.equal(late.value.code, "timed-out");
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].signal?.aborted, true, "the drawing is told to stop");
  await Promise.all(short.kept);
  assert.equal(recorded.length, 0);
  assert.deepEqual(
    exportLog
      .filter((entry) => entry.event === "whiteboard-export")
      .map((entry) => entry.outcome),
    ["render-cancelled"],
  );
});

test("DG-542: a drawing that finishes after its call timed out is neither recorded nor linked", async () => {
  const short = shortLongCall();
  let finish;
  const { call, board, recorded, exportLog } = await drawingWorld({
    ...short.options,
    draw: () => new Promise((resolve) => (finish = resolve)),
  });
  const late = await call({ verb: "render", documentId: board });
  assert.equal(late.value.code, "timed-out");
  finish();
  await Promise.all(short.kept);
  assert.equal(recorded.length, 0);
  assert.deepEqual(
    exportLog
      .filter((entry) => entry.event === "whiteboard-export")
      .map((entry) => entry.outcome),
    ["render-cancelled"],
  );
});

test("DG-542: a render that ends in time answers its link and record", async () => {
  const { call, board, jobs, recorded } = await drawingWorld({
    draw: async () => {},
  });
  const made = await call({ verb: "render", documentId: board });
  assert.equal(made.ok, true, JSON.stringify(made.value));
  assert.equal(made.value.recordId, ID(9500));
  assert.match(made.value.url, /\/whiteboard-export\?token=/);
  assert.equal(recorded.length, 1);
  assert.equal(jobs[0].signal.aborted, false);
});

/**
 * DG-542 milestone 28: whiteboard copy with ids, the server's paste. A frame of the board goes
 * onto another board with new IDs; its connectors keep their ends, one to outside stays behind,
 * a placement the person cannot open stays out, and a picture is read as the person from the
 * source and uploaded into the target's Media first. One save of the target.
 */
const COPY_SOURCE = (hidden) =>
  [
    "title: Source board",
    "whiteboard: 1",
    "objects:",
    "  - { id: a, type: sticky, box: { x: 0, y: 0, w: 100, h: 100 }, text: Alpha }",
    "  - { id: b, type: sticky, box: { x: 200, y: 0, w: 100, h: 100 }, text: Beta }",
    "  - { id: out, type: sticky, box: { x: 900, y: 0, w: 100, h: 100 }, text: Outside }",
    `  - { id: p1, type: placement, asset: ${hidden}, resolution: live, box: { x: 0, y: 200, w: 100, h: 100 } }`,
    `  - { id: img, type: image, media: ${ID(8700)}, box: { x: 200, y: 200, w: 100, h: 100 } }`,
    "  - { id: f1, type: frame, box: { x: -20, y: -20, w: 400, h: 400 }, members: [a, b, p1, img], title: Ingest }",
    "  - { id: c1, type: connector, from: { object: a, anchor: right }, to: { object: b, anchor: left } }",
    "  - { id: c2, type: connector, from: { object: b, anchor: right }, to: { object: out, anchor: left } }",
    "steps:",
    "  - { id: s1, title: Ingest, view: { frame: f1 } }",
    "",
  ].join("\n");

async function copyWorld(options) {
  const world = await whiteboardWorld(options);
  const source = ID(610);
  const target = ID(611);
  world.pictures.set(ID(8700), { name: "Diagram" });
  const sourceRevision = world.append(
    source,
    COPY_SOURCE(world.hidden),
    "Source board",
  );
  const targetRevision = world.append(
    target,
    "title: Target board\nwhiteboard: 1\nobjects:\n  - { id: t1, type: sticky, box: { x: 0, y: 0, w: 50, h: 50 }, text: Here }\n  - { id: a, type: sticky, box: { x: 60, y: 0, w: 50, h: 50 }, text: Taken }\n",
    "Target board",
  );
  return { ...world, source, target, sourceRevision, targetRevision };
}

test("DG-542 M28: copy with ids puts a frame and its contents on another board under new IDs, in one save of the target", async () => {
  const world = await copyWorld();
  const { call, source, target, targetRevision, tag, saves, assetCalls } =
    world;
  const before = saves.length;
  const result = await call({
    verb: "copy",
    documentId: source,
    ids: ["f1"],
    targetId: target,
    etag: tag(targetRevision),
    expectedRevisionId: targetRevision,
    at: { x: 1000, y: 1000 },
    steps: true,
  });
  assert.equal(result.ok, true, JSON.stringify(result.value));
  assert.equal(saves.length, before + 1, "one save of the target");
  const value = result.value;
  assert.equal(value.documentId, target);
  assert.equal(value.etag, tag(value.revision.id));
  const { loadWhiteboard } =
    await import("../../src/spec/whiteboard-source.mjs");
  const { board } = loadWhiteboard(saves.at(-1));
  const byId = new Map(board.objects.map((o) => [o.id, o]));
  // The target keeps its own objects; a copied ID the target already uses gets a new one.
  assert.equal(byId.get("t1").text, "Here");
  assert.equal(byId.get("a").text, "Taken");
  assert.notEqual(value.copies.a, "a");
  assert.equal(byId.get(value.copies.a).text, "Alpha");
  for (const old of ["f1", "a", "b", "c1", "img"]) {
    assert.ok(value.copies[old], `${old} was copied`);
    assert.ok(byId.has(value.copies[old]));
  }
  // The frame names its new members; the connector between two of them is rebound.
  const frame = byId.get(value.copies.f1);
  assert.deepEqual(
    [...frame.members].sort(),
    [value.copies.a, value.copies.b, value.copies.img].sort(),
  );
  const connector = byId.get(value.copies.c1);
  assert.equal(connector.from.object, value.copies.a);
  assert.equal(connector.to.object, value.copies.b);
  // Centred on at: the frame's box (x -20..380, y -20..380 with c2 left behind) moves as one.
  assert.equal(frame.box.x + frame.box.w / 2, 1000);
  // The connector to outside stays behind; the placement the author cannot open stays out.
  assert.equal(value.copies.c2, undefined);
  assert.equal(value.copies.p1, undefined);
  const codes = value.notes.map((n) => `${n.code}:${n.id}:${n.reason ?? ""}`);
  assert.ok(codes.includes("connector-outside:c2:"), codes.join(", "));
  assert.ok(codes.includes("left-out:p1:restricted"), codes.join(", "));
  // The picture is read from the source's head as the author and uploaded onto the target.
  const read = assetCalls.find(([kind]) => kind === "content");
  assert.deepEqual(read.slice(1), [
    world.author.id,
    ID(8700),
    { type: "revision", revisionId: world.sourceRevision },
  ]);
  const upload = assetCalls.find(([kind]) => kind === "upload");
  assert.equal(upload[2], target);
  const image = byId.get(value.copies.img);
  assert.notEqual(image.media, ID(8700));
  assert.equal(world.pictures.has(image.media), true);
  // The step that shows only the frame comes too, naming the new frame.
  const { parseWhiteboard } =
    await import("../../src/spec/whiteboard-source.mjs");
  const steps = parseWhiteboard(saves.at(-1)).value.steps;
  assert.equal(steps.length, 1);
  assert.deepEqual(steps[0].view, { frame: value.copies.f1 });
  // C6: the same request again (a retry after a lost answer) names a board that has moved on:
  // refused, nothing saved and no second picture stored, so the target holds one set of copies.
  const pictures = world.pictures.size;
  const retried = await call({
    verb: "copy",
    documentId: source,
    ids: ["f1"],
    targetId: target,
    etag: tag(targetRevision),
    expectedRevisionId: targetRevision,
    at: { x: 1000, y: 1000 },
    steps: true,
  });
  assert.equal(retried.ok, false);
  assert.equal(retried.value.code, "precondition-failed");
  assert.equal(saves.length, before + 1, "still one save of the target");
  assert.equal(world.pictures.size, pictures, "no second picture stored");
  // The source board is unchanged.
  assert.equal(world.docs.get(source).headRevisionId, world.sourceRevision);
});

test("DG-542 M28: copy with ids on the same board uploads nothing; a picture that cannot be read stays out as picture", async () => {
  const world = await copyWorld();
  const { call, source, target, targetRevision, tag, saves, assetCalls } =
    world;
  const head = world.docs.get(source).headRevisionId;
  const same = await call({
    verb: "copy",
    documentId: source,
    ids: ["a", "img"],
    targetId: source,
    etag: tag(head),
    expectedRevisionId: head,
  });
  assert.equal(same.ok, true, JSON.stringify(same.value));
  assert.equal(assetCalls.length, 0, "no picture moves on its own board");
  const { loadWhiteboard } =
    await import("../../src/spec/whiteboard-source.mjs");
  const { board } = loadWhiteboard(saves.at(-1));
  const copied = board.objects.find((o) => o.id === same.value.copies.img);
  assert.equal(copied.media, ID(8700));
  assert.equal(board.objects.filter((o) => o.type === "image").length, 2);

  world.assetFaults.set(ID(8700), new StoreError("not-found"));
  const across = await call({
    verb: "copy",
    documentId: source,
    ids: ["a", "img"],
    targetId: target,
    etag: tag(targetRevision),
    expectedRevisionId: targetRevision,
  });
  assert.equal(across.ok, true, JSON.stringify(across.value));
  assert.equal(across.value.copies.img, undefined);
  assert.ok(
    across.value.notes.some(
      (n) => n.code === "left-out" && n.id === "img" && n.reason === "picture",
    ),
    JSON.stringify(across.value.notes),
  );
  assert.ok(across.value.copies.a);
});

test("DG-542 M28: copy with ids is refused for a stale target, a person who cannot read the source, and mixed arguments; nothing is saved", async () => {
  const world = await copyWorld({ readerId: ID(102) });
  const { call, source, target, targetRevision, tag, saves } = world;
  const before = saves.length;
  const base = {
    verb: "copy",
    documentId: source,
    ids: ["f1"],
    targetId: target,
    etag: tag(targetRevision),
    expectedRevisionId: targetRevision,
  };
  const stale = await call({ ...base, etag: '"wb-old"' });
  assert.equal(stale.ok, false);
  assert.equal(
    stale.value.code,
    "precondition-failed",
    JSON.stringify(stale.value),
  );
  const outsider = await call(base, actorFor(ID(103)));
  assert.equal(outsider.ok, false);
  assert.equal(
    outsider.value.code,
    "not-found",
    JSON.stringify(outsider.value),
  );
  // A reader of both boards who may not save the target.
  const reader = await call(base, actorFor(ID(102)));
  assert.equal(reader.ok, false);
  assert.equal(reader.value.code, "not-found", JSON.stringify(reader.value));
  for (const [args, text] of [
    [{ ...base, targetId: undefined }, "copy with ids needs targetId"],
    [{ ...base, title: "Mine" }, "give title or ids, not both"],
    [
      { verb: "copy", documentId: source, targetId: target },
      "targetId: only with ids",
    ],
    [{ ...base, ids: ["nope"] }, "The board has no object"],
  ]) {
    const refused = await call(args);
    assert.equal(refused.ok, false);
    assert.match(JSON.stringify(refused.value), new RegExp(text));
  }
  assert.equal(saves.length, before, "nothing was saved");
});

test("DG-593: render and export say that placed items are drawn as empty boxes, and only then", async () => {
  let placed = true;
  const { call, board } = await whiteboardWorld({
    whiteboardExports: exportService(({ format, scope, scale }) => ({
      format,
      revisionId: ID(7001),
      publicationId: null,
      scope,
      scale,
      width: 200,
      height: 100,
      url: "https://atlas.test/x",
      expiresAt: "2026-12-18T10:05:00.000Z",
      recordId: "record-1",
      ...(placed ? { placed: true } : {}),
    })),
  });
  const held = await call({ verb: "render", documentId: board });
  assert.equal(held.ok, true, JSON.stringify(held.value));
  assert.equal(held.value.note, WHITEBOARD_PLACED_NOTE);
  assert.ok(!("placed" in held.value));
  placed = false;
  const none = await call({ verb: "render", documentId: board });
  assert.ok(!("note" in none.value));
});
