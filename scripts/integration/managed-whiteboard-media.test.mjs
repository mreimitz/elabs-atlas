/**
 * DG-536: the pictures a whiteboard owns, on PostgreSQL, through the real managed server,
 * composition and content engine, with browser sessions and personal API keys.
 *
 * - M3: an upload whose answer is lost, then sent again, and two equal uploads at once leave one
 *   stored picture, one Media row and one audit row; two image objects may share it. A Markdown
 *   document keeps its rule (each upload files another picture).
 * - M6: an image from a link is downloaded by the guarded fetch and filed like an upload; private
 *   and local addresses, redirects to them, a fourth redirect, and oversized, slow or foreign
 *   answers are refused, nothing is stored, and no request reaches a blocked address.
 * - A board's pictures together may take 60 MB, more than a document's; past that, the save is refused.
 * - M9: a reader of the published board reads its picture and cannot upload; an outsider gets
 *   the not-found of an unknown ID for the board and for the picture.
 * - M10: edit removed while an upload is under way refuses it, and nothing is stored.
 * - M13 (the upload part): a reader's API key is refused by every media upload call.
 * - The life of a picture: attached at the save that names it, whoever uploaded it; refused, with
 *   one answer for unknown, foreign and malformed names, on a create, a save and a private copy;
 *   read through a revision, a publication and a proposal; kept by an older version, restored,
 *   copied, filed at an approval into a folder, exported with the backup, and purged with the
 *   board.
 * - A copy started from its updated original links and files the pictures that publication shows,
 *   for a board and a Markdown document; a picture in the Media is saved without searching the
 *   revisions, however many link it.
 *
 * The boards are written here, not read from wb-small: that fixture also places a made-up asset,
 * whose rules are another suite's (managed-whiteboard-placement).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { crc32, deflateSync } from "node:zlib";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { initializeResponse } from "../../server/managed/http.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import {
  FACTS_READ_BUDGET,
  createGroupAdministratorEvidence,
} from "../../server/managed/facts.mjs";
import { createMcpRetries } from "../../server/managed/mcp-retries.mjs";
import { createImageFetch } from "../../server/managed/image-fetch.mjs";
import { isBlockedAddress } from "../../server/managed/link-info.mjs";
import { createBackupStore } from "../../server/managed/backup-store.mjs";
import {
  BACKUP_MANIFEST_NAME,
  createBackupExportServices,
} from "../../server/managed/backup-export-services.mjs";
import { runTrashPurge } from "../../server/managed/trash-purge.mjs";
import { MEDIA_LOCK_CLASS } from "../../server/managed/repositories/document-media.mjs";
import {
  MCP_PATH,
  mcpAdapter,
  mcpMethodNotAllowed,
  mcpRoutes,
} from "../../server/managed/routes/mcp.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { configInput, tenantId } from "../tests/helpers/identity-harness.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";

const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const ORIGIN = configInput.origin;
const cursorKeys = `it:${Buffer.alloc(32, 7).toString("base64url")}`;
const apiKeySecret = () => `atlas_${randomBytes(48).toString("base64url")}`;
const opaque = () => randomBytes(32).toString("base64url");
const sha = (value) => createHash("sha256").update(value).digest("hex");

function pngChunk(type, data = Buffer.alloc(0)) {
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, "latin1");
  data.copy(chunk, 8);
  chunk.writeUInt32BE(
    crc32(chunk.subarray(4, 8 + data.length)),
    8 + data.length,
  );
  return chunk;
}
/** A PNG of `side` by `side` random pixels: no two are equal, and 224 is about 200 KB. */
function png(side = 2) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(side, 0);
  header.writeUInt32BE(side, 4);
  header[8] = 8;
  header[9] = 6;
  const rows = Array.from({ length: side }, () =>
    Buffer.concat([Buffer.from([0]), randomBytes(side * 4)]),
  );
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(Buffer.concat(rows))),
    pngChunk("IEND"),
  ]);
}
function multipart(parts, boundary = `atlas-${randomUUID()}`) {
  const chunks = [];
  for (const part of parts) {
    const headers = [
      `Content-Disposition: form-data; name="${part.name}"${part.filename === undefined ? "" : `; filename="${part.filename}"`}`,
      ...(part.type ? [`Content-Type: ${part.type}`] : []),
    ];
    chunks.push(
      Buffer.from(`--${boundary}\r\n${headers.join("\r\n")}\r\n\r\n`),
      Buffer.isBuffer(part.value) ? part.value : Buffer.from(part.value),
      Buffer.from("\r\n"),
    );
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return {
    body: Buffer.concat(chunks),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

async function serve(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-wb-media-db-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "dist"));
  await writeFile(join(dir, "dist/index.html"), "<!doctype html>");
  await writeFile(
    join(dir, "dist/.atlas-managed-build.json"),
    '{"version":1,"mode":"managed"}',
  );
  const server = await createManagedServer({
    config: { ...loadManagedConfig({}), distDir: join(dir, "dist"), port: 0 },
    dependencies,
    logger: () => {},
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => shutdownManagedServer(server, { graceMs: 100 }));
  return server.address().port;
}

function call(port, path, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path, method, headers, agent: false },
      (res) => {
        const parts = [];
        res.on("data", (chunk) => parts.push(chunk));
        res.on("end", () => {
          const bytes = Buffer.concat(parts);
          const json = /^application\/json/.test(
            res.headers["content-type"] ?? "",
          );
          resolve({
            status: res.statusCode,
            headers: res.headers,
            bytes,
            body: bytes.toString(),
            json: json && bytes.length ? JSON.parse(bytes) : undefined,
          });
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

/** `/mcp` as managed-mcp-comments serves it. */
async function serveMcp(t, dependencies) {
  const server = createServer(async (req, res) => {
    const requestId = initializeResponse(req, res);
    if ((req.url ?? "").split("?")[0] !== MCP_PATH) {
      res.writeHead(404);
      return res.end();
    }
    const route = mcpRoutes.find((entry) => entry.method === req.method);
    await (route?.handler ?? mcpMethodNotAllowed)({
      req,
      res,
      requestId,
      dependencies,
      logger: () => {},
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return server.address().port;
}

function assertError(response, status, code) {
  assert.equal(response.status, status, response.body);
  assert.deepEqual(Object.keys(response.json), ["error", "code", "requestId"]);
  assert.equal(response.json.code, code);
}
function assertSameRefusal(a, b) {
  assert.equal(a.status, b.status, a.body);
  for (const header of ["content-type", "content-length", "cache-control"])
    assert.equal(a.headers[header], b.headers[header], header);
  assert.deepEqual(
    { ...a.json, requestId: null },
    { ...b.json, requestId: null },
  );
}

/** One image object; `media` is written as given. */
const image = (media, id = `i-${media}`) =>
  `  - { id: ${JSON.stringify(id)}, type: image, media: ${JSON.stringify(media)}, box: { x: 0, y: 400, w: 320, h: 240 }, alt: A picture }\n`;
/** A small board: one sticky note and the image objects `images`. */
const board = (...images) =>
  `title: Ingest review\nwhiteboard: 1\nobjects:\n  - { id: n1, type: sticky, box: { x: 0, y: 0, w: 160, h: 160 }, text: Latency budget }\n${images.join("")}`;

test("DG-536: a whiteboard owns its uploaded pictures on PostgreSQL", async (t) => {
  const engineDir = await mkdtemp(join(tmpdir(), "atlas-wb-media-engine-"));
  t.after(() => rm(engineDir, { recursive: true, force: true }));
  await buildManagedEngine({ outDir: engineDir });
  const engine = await import(
    pathToFileURL(join(engineDir, "content-engine.mjs")).href
  );
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const dbName = `atlas_wb_media_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${dbName}`);
  const url = new URL(connectionString);
  url.pathname = `/${dbName}`;
  assert.deepEqual(
    await migrateManaged({ connectionString: url.href, ssl: false }),
    FRESH_MIGRATION,
  );
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  // Holds locks for the forced race orders below.
  const locker = new pg.Client({ connectionString: url.href });
  await locker.connect();
  t.after(async () => {
    await locker.end();
    await db.end();
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin.end();
  });

  const now = Date.now();
  const actors = new Map();
  const keys = new Map();
  const evidence = new Map();
  /** A person with a browser session and a personal API key. */
  async function employee(displayName, groupIds = []) {
    const subject = await store.transaction((tx) =>
      tx.subjects.upsert({ tenantId, objectId: randomUUID(), displayName }),
    );
    const token = opaque();
    const csrf = opaque();
    const secret = apiKeySecret();
    const session = await store.transaction((tx) =>
      tx.sessions.create({
        subjectId: subject.id,
        tokenHash: sha(token),
        csrfHash: sha(csrf),
        absoluteExpiresAt: new Date(now + 3600000),
        idleExpiresAt: new Date(now + 3600000),
      }),
    );
    const key = await store.transaction((tx) =>
      tx.apiKeys.create({
        id: randomUUID(),
        tenantId,
        subjectId: subject.id,
        name: "whiteboard media test",
        prefix: "atlas_abc123",
        secretHash: sha(secret),
        createdAt: new Date(now),
        expiresAt: null,
        evidence: { checkedAt: new Date(now), identityVersion: "1", groupIds },
      }),
    );
    const actor = {
      ...subject,
      eligible: true,
      complete: true,
      groupIds,
      verifiedAt: now - 1,
      expiresAt: now + 3600000,
      writableUntil: now + 3600000,
      identityVersion: "1",
      sessionId: session.id,
      sessionVersion: String(session.version),
    };
    actors.set(token, actor);
    keys.set(secret, {
      ...actor,
      credential: "api-key",
      sessionId: key.id,
      sessionVersion: String(key.version),
    });
    evidence.set(subject.objectId, {
      ...actor,
      sessionId: undefined,
      sessionVersion: undefined,
    });
    return { actor, token, csrf, secret };
  }
  const adminGroup = randomUUID();
  const owner = await employee("Owner"),
    author = await employee("Author"),
    second = await employee("Second"),
    reader = await employee("Reader"),
    outsider = await employee("Outsider"),
    boss = await employee("Administrator", [adminGroup]);
  const folder = (name) =>
    store.transaction(
      async (tx) => {
        const f = await tx.folders.create({
          audit: {
            actorId: owner.actor.id,
            action: "whiteboard-media.fixture",
            requestId: randomUUID(),
          },
          name,
          ownerIds: [owner.actor.id],
          accessMode: "restricted",
        });
        for (const [who, role] of [
          [owner, "folder-owner"],
          [author, "contributor"],
          [second, "contributor"],
          [reader, "reader"],
        ])
          await tx.grants.add({
            folderId: f.id,
            tenantId,
            principalType: "user",
            objectId: who.actor.objectId,
            role,
          });
        return f;
      },
      { policyMutation: true },
    );
  const shared = await folder("Shared");

  const compatibility = {
    contentCompatibility: createContentCompatibility({
      loadEngine: () => engine,
    }),
    catalogCompatibility: createCatalogCompatibility({
      loadEngine: () => engine,
    }),
  };
  const directory = {
    operationTimeoutMs: 1000,
    async inspect(objectId) {
      return evidence.get(objectId);
    },
    async inspectGroup() {
      return undefined;
    },
  };
  const administratorEvidence = createGroupAdministratorEvidence({
    tenantId,
    groupObjectId: adminGroup,
  });
  // M6: names resolve here. Only 127.0.0.1 stands in for a public address, every other address
  // meets the production policy, and `https:` speaks plain http to this local server.
  const linkRequests = [];
  const LINKED = png(90);
  const pictures = createServer((req, res) => {
    linkRequests.push(`${req.headers.host.split(":")[0]} ${req.url}`);
    const { pathname, searchParams } = new URL(req.url, "https://pics.example");
    const hop = Number(/^\/hop(\d)$/.exec(pathname)?.[1] ?? 0);
    const png = { "Content-Type": "image/png" };
    if (searchParams.get("to"))
      res.writeHead(302, { Location: searchParams.get("to") }).end();
    else if (hop) res.writeHead(302, { Location: `/hop${hop - 1}` }).end();
    else if (pathname === "/large")
      res.writeHead(200, png).end(Buffer.alloc(13_000_000));
    else if (pathname === "/slow") res.writeHead(200, png).write("x");
    else if (pathname === "/page")
      res
        .writeHead(200, { "Content-Type": "text/html" })
        .end("<!doctype html>");
    else if (pathname === "/disguised")
      res.writeHead(200, png).end("<!doctype html>");
    else res.writeHead(200, png).end(LINKED);
  });
  await new Promise((resolve) => pictures.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    pictures.closeAllConnections();
    return new Promise((resolve) => pictures.close(resolve));
  });
  const linkFetch = () =>
    createImageFetch({
      resolve: async (name) => {
        const address = {
          "pics.example": "127.0.0.1",
          "intranet.example": "10.0.0.7",
        }[name];
        if (!address) throw new Error("not found");
        return [{ address, family: 4 }];
      },
      isBlocked: (address) =>
        address !== "127.0.0.1" && isBlockedAddress(address),
      limits: { timeoutMs: 1500, rateCapacity: 1000 },
      request: {
        "https:": (input, callback) =>
          request(
            { ...input, protocol: "http:", port: pictures.address().port },
            callback,
          ),
      },
    });
  const composed = composeManagedServices({
    services: { store: null, identity: configInput, cursorKeys },
    seams: {
      store,
      loadEngine: () => engine,
      administratorEvidence,
      oidcConfigurationFactory: async () => {
        throw new Error("no provider in this suite");
      },
      directory,
      createImageFetch: linkFetch,
      createContentServices: (config) =>
        createContentServices({ ...config, ...compatibility }),
      createReviewServices: (config) =>
        createReviewServices({ ...config, ...compatibility }),
    },
  });
  t.after(() => composed.close());
  const settings = { store, tenantId, clock: Date.now };
  /** Called once the route has let an upload through to its body (M10). */
  let uploadAuthorized = () => {};
  const port = await serve(t, {
    ...composed.dependencies,
    media: {
      ...composed.dependencies.media,
      async authorizeUpload(input) {
        await composed.dependencies.media.authorizeUpload(input);
        uploadAuthorized();
      },
    },
    identity: {
      ...composed.dependencies.identity,
      authenticateUnsafe(input) {
        return unsafeThenAuthenticate(this, input);
      },
      authenticate: async ({ sessionToken }) => {
        const actor = actors.get(sessionToken);
        if (!actor) throw new IdentityError("authentication-required");
        return actor;
      },
    },
  });
  const mcpPort = await serveMcp(t, {
    mcp: mcpAdapter({
      ...composed.dependencies,
      retries: createMcpRetries({
        store,
        tenantId,
        clock: Date.now,
        administratorEvidence,
      }),
      allowedOrigins: [ORIGIN],
      appOrigin: ORIGIN,
      rateLimit: {
        capacity: 10000,
        refillPerMinute: 100000,
        personCapacity: 10000,
        personRefillPerMinute: 100000,
      },
      authenticateBearer: async (key) => {
        const actor = keys.get(key);
        if (!actor) throw new IdentityError("authentication-required");
        return actor;
      },
    }),
  });
  let rpcId = 1;
  /** A tool with `who`'s API key: `{ ok, value }`. */
  const tool = async (who, name, args) => {
    const text = JSON.stringify({
      jsonrpc: "2.0",
      id: rpcId++,
      method: "tools/call",
      params: { name, arguments: args },
    });
    const response = await call(mcpPort, MCP_PATH, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${who.secret}`,
        "Content-Type": "application/json",
        "Content-Length": String(Buffer.byteLength(text)),
      },
      body: text,
    });
    assert.equal(response.status, 200, response.body);
    const { result } = response.json;
    return {
      ok: result.isError !== true,
      value: JSON.parse(result.content[0].text),
    };
  };
  const mediaTool = (who, args) => tool(who, "media", args);

  const row = async (id) =>
    (
      await db.query(
        "SELECT head_revision_id,version FROM documents WHERE id=$1",
        [id],
      )
    ).rows[0];
  const etagOf = async (id) =>
    aggregateEtag({
      tenantId,
      kind: "document",
      id,
      version: String((await row(id)).version),
    });
  const links = async (revisionId) =>
    (
      await db.query(
        "SELECT asset_id FROM revision_assets WHERE revision_id=$1 ORDER BY asset_id",
        [revisionId],
      )
    ).rows.map((r) => r.asset_id);
  /** `{ [assetId]: [folderId, name, createdBy] }` of a document's Media. */
  const mediaOf = async (documentId) =>
    Object.fromEntries(
      (
        await db.query(
          "SELECT asset_id,folder_id,name,created_by FROM document_media_items WHERE document_id=$1",
          [documentId],
        )
      ).rows.map((r) => [r.asset_id, [r.folder_id, r.name, r.created_by]]),
    );
  const cookie = (who) => ({ Cookie: `__Host-atlas_session=${who.token}` });
  const unsafe = (who, extra = {}) => ({
    ...cookie(who),
    Origin: ORIGIN,
    "X-CSRF-Token": who.csrf,
    ...extra,
  });
  const media = (documentId, rest = "") =>
    `/api/v1/documents/${documentId}/media${rest}`;
  const json = (who, method, path, body, extra = {}) => {
    const text = body === undefined ? undefined : JSON.stringify(body);
    return call(port, path, {
      method,
      headers: unsafe(who, {
        ...(text === undefined
          ? {}
          : {
              "Content-Type": "application/json",
              "Content-Length": String(Buffer.byteLength(text)),
            }),
        ...extra,
      }),
      body: text,
    });
  };
  const postJson = (who, path, body, extra) =>
    json(who, "POST", path, body, extra);
  const send = (who, path, parts, extra = {}) => {
    const form = multipart(parts);
    return call(port, path, {
      method: "POST",
      headers: unsafe(who, {
        "Content-Type": form.contentType,
        "Content-Length": String(form.body.length),
        ...extra,
      }),
      body: form.body,
    });
  };
  /** A picture uploaded into the Media (uploadMedia): the MediaItem. */
  const uploaded = async (who, documentId, options = {}) => {
    const response = await send(who, media(documentId, "/items"), [
      { name: "contentType", value: "image/png" },
      { name: "name", value: options.name ?? "Picture" },
      ...(options.folderId
        ? [{ name: "folderId", value: options.folderId }]
        : []),
      {
        name: "file",
        filename: "picture.png",
        type: "application/octet-stream",
        value: options.file ?? png(),
      },
    ]);
    assert.equal(response.status, 201, response.body);
    validateManagedModel("MediaItem", response.json);
    return response.json;
  };
  const deleteItem = (who, documentId, item) =>
    json(who, "DELETE", media(documentId, `/items/${item.id}`), undefined, {
      "If-Match": item.etag,
    });
  /** A save request built from the head and ETag read now; `named` adds request fields. */
  const save = async (who, documentId, text, named = {}) =>
    postJson(
      who,
      `/api/v1/documents/${documentId}/revisions`,
      {
        expectedRevisionId: (await row(documentId)).head_revision_id,
        yaml: text,
        schemaVersion: "1",
        summary: "Save",
        ...named,
      },
      { "If-Match": await etagOf(documentId) },
    );
  const saved = async (who, documentId, text, named) => {
    const response = await save(who, documentId, text, named);
    assert.equal(response.status, 201, response.body);
    assert.equal(response.json.valid, true, response.body);
    return (await row(documentId)).head_revision_id;
  };
  /** A proposal of `submitted`'s head into `target`, approved by Owner. */
  const publish = async (target, submitted, expectedPublicationId) => {
    const revisionId = (await row(submitted)).head_revision_id;
    const proposal = await postJson(author, "/api/v1/proposals", {
      targetDocumentId: target,
      submittedDocumentId: submitted,
      submittedRevisionId: revisionId,
      expectedPublicationId,
      summary: "Publish.",
    });
    assert.equal(proposal.status, 201, proposal.body);
    const current = await call(port, `/api/v1/proposals/${proposal.json.id}`, {
      headers: cookie(owner),
    });
    const approved = await postJson(
      owner,
      `/api/v1/proposals/${proposal.json.id}/approve`,
      {
        expectedPublicationId,
        submittedRevisionId: revisionId,
        comment: "Yes.",
      },
      { "If-Match": current.headers.etag, "Idempotency-Key": randomUUID() },
    );
    assert.equal(approved.status, 201, approved.body);
    return approved.json;
  };
  const bytesOf = (who, assetId, revisionId) =>
    call(
      port,
      `/api/v1/assets/${assetId}/content${revisionId ? `?revisionId=${revisionId}` : ""}`,
      { headers: cookie(who) },
    );
  /** Polls until `count` backends of this database wait for a lock. */
  const waiting = async (count) => {
    for (let i = 0; i < 500; i++) {
      const found = (
        await db.query(
          "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=$1 AND wait_event_type='Lock' AND pid<>pg_backend_pid()",
          [dbName],
        )
      ).rows[0].n;
      if (found >= count) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(`fewer than ${count} backends waited for a lock`);
  };

  /** A new document of `kind` in `folderId`, through the route. */
  const createRaw = (who, yaml, { kind = "whiteboard", folderId } = {}) =>
    postJson(who, "/api/v1/documents", {
      folderId: folderId ?? shared.id,
      title: "Ingest review",
      kind,
      yaml,
      schemaVersion: "1",
      dependencySelections: [],
    });
  const create = async (options = {}) => {
    const response = await createRaw(author, options.yaml ?? board(), options);
    assert.equal(response.status, 201, response.body);
    return response.json.id;
  };
  const copied = async (who, publicationId) => {
    const response = await postJson(who, "/api/v1/copies", {
      sourcePublicationId: publicationId,
    });
    assert.equal(response.status, 201, response.body);
    return response.json.documentId;
  };
  const parts = (file) => [
    { name: "contentType", value: "image/png" },
    { name: "name", value: "Picture" },
    {
      name: "file",
      filename: "picture.png",
      type: "application/octet-stream",
      value: file,
    },
  ];
  /** The older upload route (uploadAsset), as the document editor's paste calls it. */
  const stage = async (who, documentId, file) =>
    send(
      who,
      `/api/v1/documents/${documentId}/assets`,
      [
        {
          name: "expectedRevisionId",
          value: (await row(documentId)).head_revision_id,
        },
        { name: "contentType", value: "image/png" },
        { name: "file", filename: "shot.png", type: "image/png", value: file },
      ],
      { "If-Match": await etagOf(documentId) },
    );
  const viaPublication = (who, publicationId, assetId) =>
    call(
      port,
      `/api/v1/publications/${publicationId}/assets/${assetId}/content`,
      { headers: cookie(who) },
    );
  /** Everything an upload writes, over the whole database. */
  const stored = async () =>
    (
      await db.query(
        "SELECT (SELECT count(*)::int FROM asset_objects) AS objects,(SELECT count(*)::int FROM asset_bytes) AS bytes,(SELECT count(*)::int FROM asset_uploads) AS uploads,(SELECT count(*)::int FROM document_media_items) AS items,(SELECT count(*)::int FROM audit) AS audit",
      )
    ).rows[0];
  const grown = (before, by) =>
    Object.fromEntries(Object.entries(before).map(([k, n]) => [k, n + by]));
  /** A 422 that names problems; returns the answer without its request ID. */
  const refusedContent = (response) => {
    assert.equal(response.status, 422, response.body);
    assert.equal(response.json.code, "validation-failed");
    return { ...response.json, requestId: null };
  };

  await t.test(
    "M3: an upload whose answer is lost, sent again, leaves one stored picture; two objects share it",
    async () => {
      const id = await create();
      const file = png(224);
      assert.ok(file.length > 190_000 && file.length < 220_000);
      const before = await stored();
      // The upload reaches the server; the browser never gets the answer.
      const form = multipart(parts(file));
      const lost = request({
        host: "127.0.0.1",
        port,
        path: media(id, "/items"),
        method: "POST",
        agent: false,
        headers: unsafe(author, {
          "Content-Type": form.contentType,
          "Content-Length": String(form.body.length),
        }),
      });
      await new Promise((resolve, reject) => {
        lost.on("error", reject);
        lost.on("response", (response) => {
          assert.equal(response.statusCode, 201);
          response.on("error", () => {});
          lost.destroy();
          resolve();
        });
        lost.end(form.body);
      });
      assert.deepEqual(await stored(), grown(before, 1));
      const [kept] = Object.keys(await mediaOf(id));
      // "Try again" sends the same picture again.
      const again = await uploaded(author, id, { file });
      assert.equal(again.assetId, kept);
      assert.equal(again.name, "Picture");
      assert.deepEqual(await stored(), grown(before, 1));
      // So does the older upload route, and another writer of the board.
      const staged = await stage(author, id, file);
      assert.equal(staged.status, 201, staged.body);
      validateManagedModel("StagedAsset", staged.json);
      assert.equal(staged.json.id, kept);
      assert.equal((await uploaded(second, id, { file })).assetId, kept);
      assert.deepEqual(await stored(), grown(before, 1));
      // The same picture dropped twice on purpose: two objects, one stored file.
      const head = await saved(
        author,
        id,
        board(image(kept, "first"), image(kept, "second")),
      );
      assert.deepEqual(await links(head), [kept]);
      assert.deepEqual(await mediaOf(id), {
        [kept]: [null, "Picture", author.actor.id],
      });
      const shown = await bytesOf(author, kept, head);
      assert.equal(shown.status, 200, shown.body);
      assert.deepEqual(shown.bytes, file);
    },
  );

  await t.test("M3: two equal uploads at once file one picture", async () => {
    const id = await create();
    const file = png();
    const before = await stored();
    await locker.query("BEGIN");
    await locker.query(
      `SELECT pg_advisory_xact_lock(${MEDIA_LOCK_CLASS}, hashtext($1))`,
      [id],
    );
    const both = [
      uploaded(author, id, { file }),
      uploaded(author, id, { file }),
    ];
    await waiting(2);
    await locker.query("COMMIT");
    const [a, b] = await Promise.all(both);
    assert.equal(a.id, b.id);
    assert.equal(a.assetId, b.assetId);
    assert.deepEqual(await stored(), grown(before, 1));
  });

  await t.test(
    "the repeat rule is one board's own: another board, other bytes and a document store another picture",
    async () => {
      const file = png();
      const first = await create();
      const other = await create();
      const doc = await create({ kind: "doc", yaml: "# Doc\n" });
      const kept = await uploaded(author, first, { file });
      assert.notEqual(
        (await uploaded(author, other, { file })).assetId,
        kept.assetId,
      );
      assert.notEqual(
        (await uploaded(author, first, { file: png() })).assetId,
        kept.assetId,
      );
      await uploaded(author, doc, { file });
      await uploaded(author, doc, { file });
      assert.equal(Object.keys(await mediaOf(first)).length, 2);
      assert.equal(Object.keys(await mediaOf(other)).length, 1);
      assert.deepEqual(
        Object.values(await mediaOf(doc))
          .map(([, name]) => name)
          .sort(),
        ["Picture", "Picture (2)"],
      );
    },
  );

  await t.test(
    "a kind that owns no pictures is refused as before, on both upload routes",
    async () => {
      const id = await create({
        kind: "diagram",
        yaml: 'diagram: "1"\nnodes:\n  - id: a\nedges: []\n',
      });
      const before = await stored();
      assertError(
        await send(author, media(id, "/items"), parts(png())),
        400,
        "invalid-request",
      );
      assertError(await stage(author, id, png()), 400, "invalid-request");
      assert.deepEqual(await stored(), before);
    },
  );

  await t.test(
    "M6: an image from a link is filed like an upload; blocked, large, slow and foreign answers store nothing",
    async () => {
      const id = await create();
      const link = (who, url, documentId = id) =>
        postJson(who, media(documentId, "/items/from-link"), {
          url,
          name: "Latency plan",
        });
      const before = await stored();
      const added = await link(author, "https://pics.example/hop3");
      assert.equal(added.status, 201, added.body);
      validateManagedModel("MediaItem", added.json);
      assert.deepEqual(await stored(), grown(before, 1));
      const { assetId } = added.json;
      assert.deepEqual(await mediaOf(id), {
        [assetId]: [null, "Latency plan", author.actor.id],
      });
      const head = await saved(author, id, board(image(assetId)));
      assert.deepEqual((await bytesOf(author, assetId, head)).bytes, LINKED);

      const after = await stored();
      linkRequests.length = 0;
      const to = (url) =>
        `https://pics.example/r?to=${encodeURIComponent(url)}`;
      for (const [url, status, code] of [
        ["http://pics.example/a.png", 400, "link-not-public"],
        ["https://localhost/a.png", 400, "link-not-public"],
        ["https://127.0.0.2/a.png", 400, "link-not-public"],
        ["https://10.0.0.7/a.png", 400, "link-not-public"],
        ["https://intranet.example/a.png", 422, "link-unreachable"],
        [to("https://10.0.0.7/a.png"), 400, "link-not-public"],
        [to("https://localhost/a.png"), 400, "link-not-public"],
        [to("https://intranet.example/a.png"), 422, "link-unreachable"],
        ["https://pics.example/hop4", 422, "link-unreachable"],
        ["https://pics.example/large", 413, "request-too-large"],
        ["https://pics.example/slow", 422, "link-unreachable"],
        ["https://pics.example/page", 422, "validation-failed"],
        ["https://pics.example/disguised", 422, "validation-failed"],
      ]) {
        const refused = await link(author, url);
        assert.equal(refused.status, status, `${url}: ${refused.body}`);
        assert.equal(refused.json.code, code, url);
      }
      assert.ok(linkRequests.length > 0);
      assert.ok(linkRequests.every((line) => line.startsWith("pics.example ")));
      assert.deepEqual(await stored(), after);

      // M9 (import): a reader and an outsider get the not-found of an unknown board, and their
      // address is never asked.
      linkRequests.length = 0;
      await publish(id, id, null);
      const published = await stored();
      for (const who of [reader, outsider]) {
        const url = "https://pics.example/a.png";
        const missing = await link(who, url, randomUUID());
        assertError(missing, 404, "not-found");
        assertSameRefusal(await link(who, url), missing);
      }
      assert.deepEqual(linkRequests, []);
      assert.deepEqual(await stored(), published);
    },
  );

  await t.test(
    "a board's pictures may pass a document's limit together, up to 60 MB of their own",
    async () => {
      const id = await create();
      // Five pictures of about 11.9 MB fit, a sixth does not.
      const ids = [];
      for (let i = 0; i < 6; i++)
        ids.push((await uploaded(author, id, { file: png(1720) })).assetId);
      const showing = (named) => board(...named.map((asset) => image(asset)));
      const head = await saved(author, id, showing(ids.slice(0, 5)));
      assert.deepEqual(await links(head), ids.slice(0, 5).sort());
      const over = refusedContent(await save(author, id, showing(ids)));
      assert.match(JSON.stringify(over), /larger than 60 MB together/);
      assert.equal((await row(id)).head_revision_id, head);

      // Published, it is read, listed and found like any other board.
      await publish(id, id, null);
      for (const [who, path] of [
        [author, ""],
        [reader, "/published"],
      ]) {
        const read = await call(port, `/api/v1/documents/${id}${path}`, {
          headers: cookie(who),
        });
        assert.equal(read.status, 200, read.body);
        assert.equal((await bytesOf(who, ids[4], head)).status, 200);
        const found = await call(port, "/api/v1/search?query=Ingest", {
          headers: cookie(who),
        });
        assert.equal(found.status, 200, found.body);
        assert.ok(found.body.includes(id), found.body.slice(0, 400));
      }

      // A document keeps the limit it had.
      const doc = await create({ kind: "doc", yaml: "# Notes\n" });
      const two = [];
      for (let i = 0; i < 2; i++)
        two.push((await uploaded(author, doc, { file: png(1300) })).assetId);
      refusedContent(
        await save(
          author,
          doc,
          two.map((asset) => `![x](asset:${asset})\n`).join("\n"),
        ),
      );
    },
  );

  await t.test(
    "M9: a reader of the published board sees its picture and cannot upload; an outsider gets not-found",
    async () => {
      const id = await create();
      const file = png();
      const { assetId } = await uploaded(author, id, { file });
      const head = await saved(author, id, board(image(assetId)));
      const publication = await publish(id, id, null);
      // A reader reads the published board; its working copy is for its writers.
      const readPublished = (who, documentId = id) =>
        call(port, `/api/v1/documents/${documentId}/published`, {
          headers: cookie(who),
        });
      const readWorking = (who, documentId = id) =>
        call(port, `/api/v1/documents/${documentId}`, { headers: cookie(who) });
      const opened = await readPublished(reader);
      assert.equal(opened.status, 200, opened.body);
      assert.equal(opened.json.publication.id, publication.id);
      assert.ok(opened.body.includes(assetId), "the board names its picture");
      assertError(await readWorking(reader), 404, "not-found");
      for (const shown of [
        await bytesOf(reader, assetId, head),
        await viaPublication(reader, publication.id, assetId),
      ]) {
        assert.equal(shown.status, 200, shown.body);
        assert.deepEqual(shown.bytes, file);
        assert.equal(shown.headers["content-type"], "image/png");
      }
      // A picture nobody saved yet: its board's writers only.
      const unsaved = await uploaded(author, id, { file: png() });
      assert.equal((await bytesOf(second, unsaved.assetId)).status, 200);
      const unknown = await bytesOf(reader, randomUUID());
      assertError(unknown, 404, "not-found");
      assertSameRefusal(await bytesOf(reader, unsaved.assetId), unknown);
      assertSameRefusal(await bytesOf(reader, unsaved.assetId, head), unknown);

      const before = await stored();
      for (const who of [reader, outsider]) {
        const missing = await send(
          who,
          media(randomUUID(), "/items"),
          parts(png()),
        );
        assertError(missing, 404, "not-found");
        assertSameRefusal(
          await send(who, media(id, "/items"), parts(png())),
          missing,
        );
        // The board's own picture, sent again, tells a reader nothing either.
        assertSameRefusal(
          await send(who, media(id, "/items"), parts(file)),
          missing,
        );
        assertSameRefusal(await stage(who, id, png()), missing);
      }
      assert.deepEqual(await stored(), before);

      for (const read of [readPublished, readWorking]) {
        const noBoard = await read(outsider, randomUUID());
        assertError(noBoard, 404, "not-found");
        assertSameRefusal(await read(outsider), noBoard);
      }
      for (const hidden of [
        await bytesOf(outsider, assetId),
        await bytesOf(outsider, assetId, head),
        await viaPublication(outsider, publication.id, assetId),
      ])
        assertSameRefusal(hidden, unknown);
    },
  );

  await t.test(
    "M10: edit removed while the upload is under way refuses it; nothing is stored",
    async () => {
      const desk = await folder("Held");
      const id = await create({ folderId: desk.id });
      const before = await stored();
      const form = multipart(parts(png()));
      const authorized = new Promise((resolve) => {
        uploadAuthorized = resolve;
      });
      const answer = new Promise((resolve, reject) => {
        const req = request(
          {
            host: "127.0.0.1",
            port,
            path: media(id, "/items"),
            method: "POST",
            agent: false,
            headers: unsafe(author, {
              "Content-Type": form.contentType,
              "Content-Length": String(form.body.length),
            }),
          },
          (res) => {
            const chunks = [];
            res.on("data", (chunk) => chunks.push(chunk));
            res.on("end", () => {
              const body = Buffer.concat(chunks).toString();
              resolve({
                status: res.statusCode,
                headers: res.headers,
                body,
                json: JSON.parse(body),
              });
            });
          },
        );
        req.on("error", reject);
        // Held half-way: the server has let the upload begin and waits for the rest.
        const half = Math.floor(form.body.length / 2);
        req.write(form.body.subarray(0, half));
        authorized
          .then(() =>
            db.query(
              "UPDATE folder_grants SET role='reader' WHERE folder_id=$1 AND object_id=$2",
              [desk.id, author.actor.objectId],
            ),
          )
          .then(() => req.end(form.body.subarray(half)), reject);
      });
      const refused = await answer;
      uploadAuthorized = () => {};
      assertError(refused, 404, "not-found");
      assert.deepEqual(await mediaOf(id), {});
      assert.deepEqual(await stored(), before);
    },
  );

  await t.test(
    "M13: a reader's API key is refused by every media upload call; the author's repeats safely",
    async () => {
      const id = await create();
      await publish(id, id, null);
      const file = png();
      const data = { data: file.toString("base64"), mediaType: "image/png" };
      const before = await stored();
      const revision = {
        expectedRevisionId: (await row(id)).head_revision_id,
        etag: await etagOf(id),
      };
      const calls = [
        { verb: "upload", name: "Picture", ...data },
        {
          verb: "upload",
          name: "Picture",
          url: "https://example.com/picture.png",
        },
        { verb: "stage", ...revision, ...data },
      ];
      for (const who of [reader, outsider])
        for (const args of calls) {
          const refused = await mediaTool(who, { ...args, documentId: id });
          assert.equal(refused.ok, false, JSON.stringify(refused.value));
          assert.equal(refused.value.code, "not-found", args.verb);
        }
      assert.deepEqual(await stored(), before);
      // The control: the same calls with the author's key, each without a retry key of its own.
      const ids = [];
      for (const args of [calls[0], calls[0], calls[2]]) {
        const done = await mediaTool(author, { ...args, documentId: id });
        assert.equal(done.ok, true, JSON.stringify(done.value));
        ids.push(done.value.assetId ?? done.value.asset.id);
      }
      assert.equal(new Set(ids).size, 1, JSON.stringify(ids));
      assert.deepEqual(Object.keys(await mediaOf(id)), [ids[0]]);
      await saved(author, id, board(image(ids[0])));
    },
  );

  await t.test(
    "a board naming a picture it does not own is refused with one answer, whether or not it exists",
    async () => {
      const id = await create();
      const own = await uploaded(author, id, { file: png() });
      const elsewhere = await create();
      const foreign = await uploaded(author, elsewhere, { file: png() });
      await saved(author, elsewhere, board(image(foreign.assetId)));
      // Second's board in a folder Author has no access to.
      const other = await folder("Other");
      await db.query(
        "DELETE FROM folder_grants WHERE folder_id=$1 AND object_id=$2",
        [other.id, author.actor.objectId],
      );
      const hidden = await createRaw(second, board(), { folderId: other.id });
      assert.equal(hidden.status, 201, hidden.body);
      const unread = await uploaded(second, hidden.json.id, { file: png() });
      assertError(await bytesOf(author, unread.assetId), 404, "not-found");
      const before = await row(id);
      const answers = [];
      for (const name of [
        foreign.assetId,
        unread.assetId,
        randomUUID(),
        own.assetId.toUpperCase(),
        "not a picture",
      ])
        answers.push(
          refusedContent(await save(author, id, board(image(name, "shot")))),
        );
      for (const answer of answers) assert.deepEqual(answer, answers[0]);
      assert.match(
        answers[0].error,
        /The image "shot": This image is not available to this whiteboard/,
      );
      assert.equal(answers[0].problems.length, 1);
      assert.deepEqual(await row(id), before);
      // A new board owns none yet, so a create answers the same.
      const documents = async () =>
        (await db.query("SELECT count(*)::int AS n FROM documents")).rows[0].n;
      const count = await documents();
      for (const name of [own.assetId, randomUUID()])
        assert.deepEqual(
          refusedContent(await createRaw(author, board(image(name, "shot")))),
          answers[0],
        );
      assert.equal(await documents(), count);
      // A private copy is held to the same rule.
      await saved(author, id, board(image(own.assetId)));
      const copy = await copied(second, (await publish(id, id, null)).id);
      const copyHead = await row(copy);
      for (const name of [foreign.assetId, randomUUID()])
        assert.deepEqual(
          refusedContent(
            await save(
              second,
              copy,
              board(image(own.assetId), image(name, "shot")),
            ),
          ),
          answers[0],
        );
      assert.deepEqual(await row(copy), copyHead);
      await saved(
        second,
        copy,
        board(image(own.assetId), image(own.assetId, "twice")),
      );
    },
  );

  await t.test(
    "a second writer saves a picture the first uploaded; an older version keeps one that left the board, and restores it",
    async () => {
      const id = await create();
      const file = png();
      const picture = await uploaded(author, id, { file });
      const first = await saved(second, id, board(image(picture.assetId)));
      assert.deepEqual(await links(first), [picture.assetId]);
      assertError(await deleteItem(author, id, picture), 409, "media-in-use");
      const bare = await saved(author, id, board());
      assert.deepEqual(await links(bare), []);
      const deleted = await deleteItem(author, id, picture);
      assert.equal(deleted.status, 204, deleted.body);
      assert.deepEqual(await mediaOf(id), {});
      const older = await bytesOf(second, picture.assetId, first);
      assert.equal(older.status, 200, older.body);
      assert.deepEqual(older.bytes, file);
      const restored = await postJson(
        author,
        `/api/v1/documents/${id}/restore`,
        { revisionId: first, expectedRevisionId: bare, summary: "Restore." },
        { "If-Match": await etagOf(id) },
      );
      assert.equal(restored.status, 201, restored.body);
      assert.deepEqual(await links((await row(id)).head_revision_id), [
        picture.assetId,
      ]);
      // Back in the board's Media, as a document's is.
      assert.deepEqual(await mediaOf(id), {
        [picture.assetId]: [null, "Picture 1", author.actor.id],
      });
    },
  );

  await t.test(
    "a copy owns the pictures it shows; its proposal shows a new one to the reviewer, then to the board's readers",
    async () => {
      const id = await create();
      const shown = await uploaded(author, id, { file: png(), name: "Map" });
      await uploaded(author, id, { file: png(), name: "Unused" });
      await saved(author, id, board(image(shown.assetId)));
      const publication = await publish(id, id, null);
      const copy = await copied(author, publication.id);
      assert.deepEqual(await links((await row(copy)).head_revision_id), [
        shown.assetId,
      ]);
      assert.deepEqual(await mediaOf(copy), {
        [shown.assetId]: [null, "Map", author.actor.id],
      });
      const file = png();
      const fresh = await uploaded(author, copy, { file });
      const head = await saved(
        author,
        copy,
        board(image(shown.assetId), image(fresh.assetId)),
      );
      const proposal = await postJson(author, "/api/v1/proposals", {
        targetDocumentId: id,
        submittedDocumentId: copy,
        submittedRevisionId: head,
        expectedPublicationId: publication.id,
        summary: "A new picture.",
      });
      assert.equal(proposal.status, 201, proposal.body);
      const viaProposal = (who) =>
        call(
          port,
          `/api/v1/proposals/${proposal.json.id}/assets/${fresh.assetId}/content`,
          { headers: cookie(who) },
        );
      const reviewed = await viaProposal(owner);
      assert.equal(reviewed.status, 200, reviewed.body);
      assert.deepEqual(reviewed.bytes, file);
      for (const who of [reader, outsider])
        assertError(await viaProposal(who), 404, "not-found");
      assertError(await bytesOf(reader, fresh.assetId, head), 404, "not-found");
      const current = await call(
        port,
        `/api/v1/proposals/${proposal.json.id}`,
        {
          headers: cookie(owner),
        },
      );
      const approved = await postJson(
        owner,
        `/api/v1/proposals/${proposal.json.id}/approve`,
        {
          expectedPublicationId: publication.id,
          submittedRevisionId: head,
          comment: "Yes.",
        },
        { "If-Match": current.headers.etag, "Idempotency-Key": randomUUID() },
      );
      assert.equal(approved.status, 201, approved.body);
      const published = await viaPublication(
        reader,
        approved.json.id,
        fresh.assetId,
      );
      assert.equal(published.status, 200, published.body);
      assert.deepEqual(published.bytes, file);
      assertError(
        await viaPublication(outsider, approved.json.id, fresh.assetId),
        404,
        "not-found",
      );
      // The board's next save starts from that publication; the copied picture stays with it,
      // and the save after that names no publication.
      const both = board(image(shown.assetId), image(fresh.assetId));
      const owned = [shown.assetId, fresh.assetId].sort();
      for (const [text, named] of [
        [both, { reviewBasePublicationId: approved.json.id }],
        [both.replace("Latency budget", "Throughput"), {}],
      ]) {
        const next = await saved(author, id, text, named);
        assert.deepEqual(await links(next), owned);
        const filed = await mediaOf(id);
        for (const assetId of owned) assert.ok(filed[assetId], assetId);
        const kept = await bytesOf(second, fresh.assetId, next);
        assert.equal(kept.status, 200, kept.body);
        assert.deepEqual(kept.bytes, file);
      }
    },
  );

  await t.test(
    "a copy started from its updated original owns the picture the original gained; no other source lends one",
    async () => {
      const markdown = (...ids) =>
        `# Ingest review\n\n${ids.map((id) => `![A picture](asset:${id})\n`).join("\n")}`;
      for (const [kind, empty, showing] of [
        ["whiteboard", board(), (...ids) => board(...ids.map((i) => image(i)))],
        ["doc", markdown(), markdown],
      ]) {
        const id = await create({ kind, yaml: empty });
        const first = await publish(id, id, null);
        // Second may write the original; the reader may only read it.
        const copy = await copied(second, first.id);
        const unnamed = await copied(second, first.id);
        const readers = await copied(reader, first.id);
        const file = png();
        const gained = await uploaded(author, id, { file });
        await saved(author, id, showing(gained.assetId), {
          reviewBasePublicationId: first.id,
        });
        const latest = await publish(id, id, first.id);
        // In the original's Media, but not shown by the publication.
        const unshown = await uploaded(author, id, { file: png() });
        const named = { reviewBasePublicationId: latest.id };
        for (const [who, target] of [
          [second, copy],
          [reader, readers],
        ]) {
          const before = await row(target);
          if (kind === "whiteboard") {
            const answers = [];
            for (const other of [unshown.assetId, randomUUID()])
              answers.push(
                refusedContent(
                  await save(
                    who,
                    target,
                    board(image(gained.assetId), image(other, "shot")),
                    named,
                  ),
                ),
              );
            assert.deepEqual(answers[0], answers[1]);
            assert.equal(answers[0].problems.length, 1);
            assert.deepEqual(await row(target), before);
            assert.deepEqual(await mediaOf(target), {});
          }
          const head = await saved(who, target, showing(gained.assetId), named);
          assert.deepEqual(await links(head), [gained.assetId], kind);
          assert.deepEqual(await mediaOf(target), {
            [gained.assetId]: [null, "Picture 1", who.actor.id],
          });
          const bytes = await bytesOf(who, gained.assetId, head);
          assert.equal(bytes.status, 200, bytes.body);
          assert.deepEqual(bytes.bytes, file);
          // The copy owns it now: the next save names no publication.
          const next = await saved(
            who,
            target,
            `${showing(gained.assetId)}${kind === "doc" ? "\nMore.\n" : "# More\n"}`,
          );
          assert.deepEqual(await links(next), [gained.assetId], kind);
        }
        // A private document keeps a text whose picture is not available, without the link.
        if (kind === "doc") {
          const response = await save(
            second,
            copy,
            markdown(gained.assetId, unshown.assetId),
            named,
          );
          assert.equal(response.status, 201, response.body);
          assert.equal(response.json.valid, false);
          assert.deepEqual(await links((await row(copy)).head_revision_id), [
            gained.assetId,
          ]);
        }
        // Without naming the publication the picture is another document's.
        const other = await save(second, unnamed, showing(gained.assetId));
        if (kind === "whiteboard") refusedContent(other);
        else {
          assert.equal(other.status, 201, other.body);
          assert.equal(other.json.valid, false);
        }
        assert.deepEqual(
          await links((await row(unnamed)).head_revision_id),
          [],
        );
      }
    },
  );

  await t.test(
    "DG-542 C2: a whiteboard's own copy files the pictures of the version its copier reads in the copy's Media",
    async () => {
      const id = await create();
      const file = png();
      const { assetId } = await uploaded(author, id, { file });
      const head = await saved(author, id, board(image(assetId)));
      const copyOf = (who, body = {}) =>
        postJson(who, `/api/v1/documents/${id}/copy`, body);
      const before = await row(id);
      // A writer of the board copies the version saved last.
      const made = await copyOf(second, { title: "My board" });
      assert.equal(made.status, 201, made.body);
      validateManagedModel("Document", made.json);
      assert.equal(made.json.title, "My board");
      assert.equal(made.json.kind, "whiteboard");
      assert.equal(made.json.visibility, "private");
      const copy = made.json.id;
      const copyHead = (await row(copy)).head_revision_id;
      assert.notEqual(copy, id);
      assert.deepEqual(await links(copyHead), [assetId]);
      assert.deepEqual(await mediaOf(copy), {
        [assetId]: [null, "Picture", second.actor.id],
      });
      const shown = await bytesOf(second, assetId, copyHead);
      assert.equal(shown.status, 200, shown.body);
      assert.deepEqual(shown.bytes, file);
      // One version, no history of the board's; the board is as it was.
      assert.equal(
        (
          await db.query(
            "SELECT count(*)::int AS n FROM revisions WHERE document_id=$1",
            [copy],
          )
        ).rows[0].n,
        1,
      );
      assert.deepEqual(await row(id), before);
      assert.equal(before.head_revision_id, head);
      // Sent again, it is a second copy, titled after the board.
      const again = await copyOf(second);
      assert.equal(again.status, 201, again.body);
      assert.notEqual(again.json.id, copy);
      assert.equal(again.json.title, "Ingest review (copy)");
      // A reader of the publication alone copies nothing before it is published, and then the
      // publication; an outsider gets the not-found of an unknown board.
      assertError(await copyOf(reader), 404, "not-found");
      assertError(await copyOf(outsider), 404, "not-found");
      await publish(id, id, null);
      const theirs = await copyOf(reader);
      assert.equal(theirs.status, 201, theirs.body);
      const theirHead = (await row(theirs.json.id)).head_revision_id;
      assert.deepEqual(await links(theirHead), [assetId]);
      assert.deepEqual(await mediaOf(theirs.json.id), {
        [assetId]: [null, "Picture", reader.actor.id],
      });
      assertError(await copyOf(outsider), 404, "not-found");
    },
  );

  await t.test(
    "DG-542 M28: over MCP, copy with ids pastes a frame onto another board as its writer reads the source, the picture uploaded into the target's Media",
    async () => {
      const file = png();
      const framed = (assetId) =>
        `${board()}  - { id: pic, type: image, media: ${JSON.stringify(assetId)}, box: { x: 0, y: 200, w: 320, h: 240 }, alt: A picture }\n  - { id: f1, type: frame, box: { x: -20, y: -20, w: 400, h: 500 }, members: [n1, pic], title: Ingest }\n`;
      const source = await create();
      const { assetId } = await uploaded(author, source, { file });
      await saved(author, source, framed(assetId));
      const target = await create();
      const sourceBefore = await row(source);
      const targetBefore = await row(target);
      const pasteOnto = async (who, from = source) => ({
        verb: "copy",
        documentId: from,
        ids: ["f1"],
        targetId: target,
        etag: await etagOf(target),
        expectedRevisionId: (await row(target)).head_revision_id,
      });
      // Someone who cannot read the target, and an outsider: the not-found of an unknown
      // board; nothing is saved and no picture moves.
      for (const who of [reader, outsider]) {
        const refused = await tool(who, "whiteboard", await pasteOnto(who));
        assert.equal(refused.ok, false);
        assert.equal(
          refused.value.code,
          "not-found",
          JSON.stringify(refused.value),
        );
      }
      // A writer of the target who can no longer read the source: the same not-found.
      const place = await folder("Closing");
      const hidden = await create({
        folderId: place.id,
        yaml: `${board()}  - { id: f1, type: frame, box: { x: -20, y: -20, w: 400, h: 300 }, members: [n1], title: Ingest }\n`,
      });
      await db.query(
        "DELETE FROM folder_grants WHERE folder_id=$1 AND object_id=$2",
        [place.id, second.actor.objectId],
      );
      const lost = await tool(
        second,
        "whiteboard",
        await pasteOnto(second, hidden),
      );
      assert.equal(lost.ok, false);
      assert.equal(lost.value.code, "not-found", JSON.stringify(lost.value));
      assert.deepEqual(await row(target), targetBefore);
      assert.deepEqual(await mediaOf(target), {});
      // A writer of both boards: one save of the target; n1 is taken there, so it comes as a
      // new ID; the picture is uploaded into the target's Media as the writer.
      const pasted = await tool(second, "whiteboard", await pasteOnto(second));
      assert.equal(pasted.ok, true, JSON.stringify(pasted.value));
      const { copies, revision } = pasted.value;
      assert.notEqual(copies.n1, "n1");
      assert.ok(copies.f1 && copies.pic, JSON.stringify(copies));
      const head = (await row(target)).head_revision_id;
      assert.equal(revision.id, head);
      assert.equal(
        (
          await db.query(
            "SELECT count(*)::int AS n FROM revisions WHERE document_id=$1",
            [target],
          )
        ).rows[0].n,
        2,
      );
      const pictures = await mediaOf(target);
      assert.equal(Object.keys(pictures).length, 1, JSON.stringify(pictures));
      const [moved] = Object.keys(pictures);
      assert.equal(pictures[moved][2], second.actor.id);
      assert.deepEqual(await links(head), [moved]);
      const shown = await bytesOf(second, moved, head);
      assert.equal(shown.status, 200, shown.body);
      assert.deepEqual(shown.bytes, file);
      // The source is as it was.
      assert.deepEqual(await row(source), sourceBefore);
    },
  );

  await t.test(
    "over MCP a copy shows the picture its original gained only with reviewBasePublicationId",
    async () => {
      const id = await create();
      const first = await publish(id, id, null);
      const copy = await copied(second, first.id);
      const gained = await uploaded(author, id, { file: png() });
      await saved(author, id, board(image(gained.assetId)), {
        reviewBasePublicationId: first.id,
      });
      const latest = await publish(id, id, first.id);
      const before = await row(copy);
      const change = {
        documentId: copy,
        operations: [
          { op: "image", mediaId: gained.assetId, at: { x: 0, y: 400 } },
        ],
      };
      const pins = {
        etag: await etagOf(copy),
        expectedRevisionId: before.head_revision_id,
      };
      const named = { reviewBasePublicationId: latest.id };
      for (const [extra, valid] of [
        [{}, false],
        [named, true],
      ]) {
        const checked = await tool(second, "whiteboard", {
          verb: "validate",
          ...change,
          ...extra,
        });
        assert.equal(checked.value.valid, valid, JSON.stringify(checked.value));
      }
      const write = { verb: "write", ...change, ...pins };
      const refused = await tool(second, "whiteboard", write);
      assert.equal(refused.value.code, "validation-failed");
      assert.deepEqual(await row(copy), before);
      assert.deepEqual(await mediaOf(copy), {});
      const written = await tool(second, "whiteboard", { ...write, ...named });
      assert.equal(written.ok, true, JSON.stringify(written.value));
      assert.deepEqual(await links((await row(copy)).head_revision_id), [
        gained.assetId,
      ]);
      assert.deepEqual(Object.keys(await mediaOf(copy)), [gained.assetId]);
    },
  );

  await t.test(
    "a copy whose original its author can no longer read is not saved, whatever picture or publication the save names",
    async () => {
      // The copy's source and the newer publication belong to one board, so they are lost
      // together and the copy itself is refused first. A newer publication lost on its own is
      // in scripts/tests/managed-whiteboard-media.test.mjs.
      const place = await folder("Closing");
      const id = await create({ folderId: place.id });
      const first = await publish(id, id, null);
      const copy = await copied(second, first.id);
      const gained = await uploaded(author, id, { file: png() });
      await saved(author, id, board(image(gained.assetId)), {
        reviewBasePublicationId: first.id,
      });
      const latest = await publish(id, id, first.id);
      await db.query(
        "DELETE FROM folder_grants WHERE folder_id=$1 AND object_id=$2",
        [place.id, second.actor.objectId],
      );
      const before = await row(copy);
      const answers = [];
      for (const name of [gained.assetId, randomUUID()])
        answers.push(
          await save(second, copy, board(image(name, "shot")), {
            reviewBasePublicationId: latest.id,
          }),
        );
      answers.push(await save(second, copy, board()));
      assertError(answers[0], 404, "not-found");
      for (const other of answers.slice(1))
        assertSameRefusal(answers[0], other);
      assert.deepEqual(await row(copy), before);
      assert.deepEqual(await mediaOf(copy), {});
    },
  );

  await t.test(
    "two people upload the same file to one board: one stored picture, and each saves it",
    async () => {
      for (const order of [
        [second, author],
        [author, second],
      ]) {
        const id = await create();
        const file = png();
        const before = await stored();
        const mine = await uploaded(author, id, { file });
        assert.deepEqual(await stored(), grown(before, 1));
        const theirs = await uploaded(second, id, { file });
        assert.equal(theirs.assetId, mine.assetId);
        assert.deepEqual(await stored(), grown(before, 1));
        for (const [n, who] of order.entries()) {
          const head = await saved(
            who,
            id,
            board(image(theirs.assetId, `shot-${n}`)),
          );
          assert.deepEqual(await links(head), [mine.assetId]);
          // The next person's save adds the picture to a board that does not show it.
          await saved(who, id, board());
        }
        assert.deepEqual(Object.keys(await mediaOf(id)), [mine.assetId]);
      }
    },
  );

  await t.test(
    "a picture in the Media is saved however many earlier revisions link it",
    async () => {
      // A small read budget stands in for the default thousand: `folderMembers` is the bound the
      // search of the linking revisions is held to, and 20 is plenty for this folder's people.
      const folderMembers = 20;
      const narrow = createContentServices({
        ...settings,
        ...compatibility,
        administratorEvidence,
        readBudget: { ...FACTS_READ_BUDGET, folderMembers },
      });
      const id = await create();
      const picture = await uploaded(author, id, { file: png() });
      const note = (n, ...images) =>
        board(...images).replace("Latency budget", `Note ${n}`);
      for (let n = 0; n <= folderMembers; n++)
        await saved(author, id, note(n, image(picture.assetId)));
      const narrowSave = async (yaml) => {
        await narrow.save({
          actor: second.actor,
          documentId: id,
          input: {
            expectedRevisionId: (await row(id)).head_revision_id,
            yaml,
            schemaVersion: "1",
            summary: "Save",
          },
          ifMatch: await etagOf(id),
          requestId: randomUUID(),
        });
        return links((await row(id)).head_revision_id);
      };
      // The budget is enough for a save that searches nothing.
      assert.deepEqual(await narrowSave(board()), []);
      assert.deepEqual(
        await narrowSave(board(image(picture.assetId, "again"))),
        [picture.assetId],
      );
    },
  );

  await t.test(
    "approving a board into a folder files its pictures in the new board's Media",
    async () => {
      const review = createReviewServices({
        ...settings,
        ...compatibility,
        administratorEvidence,
      });
      const publicArea = await createFolderServices({
        ...settings,
        directory,
        administratorEvidence,
      }).ensurePublicArea({ actor: boss.actor, requestId: randomUUID() });
      const id = await create();
      const file = png();
      const { assetId } = await uploaded(author, id, { file });
      const head = await saved(author, id, board(image(assetId)));
      const proposal = await review.submit({
        actor: author.actor,
        input: {
          targetFolderId: publicArea.children["public-assets"].id,
          submittedDocumentId: id,
          submittedRevisionId: head,
          expectedPublicationId: null,
          summary: "Share it.",
        },
        requestId: randomUUID(),
      });
      await review.approve({
        actor: boss.actor,
        proposalId: proposal.id,
        input: {
          expectedPublicationId: null,
          submittedRevisionId: head,
          comment: "Approved.",
        },
        ifMatch: (
          await review.proposal({ actor: boss.actor, proposalId: proposal.id })
        ).etag,
        idempotencyKey: randomUUID(),
        requestId: randomUUID(),
      });
      const published = (
        await db.query(
          "SELECT document_id,revision_id FROM publications WHERE proposal_id=$1",
          [proposal.id],
        )
      ).rows[0];
      assert.deepEqual(await links(published.revision_id), [assetId]);
      assert.deepEqual(await mediaOf(published.document_id), {
        [assetId]: [null, "Picture 1", boss.actor.id],
      });
      const shown = await bytesOf(outsider, assetId, published.revision_id);
      assert.equal(shown.status, 200, shown.body);
      assert.deepEqual(shown.bytes, file);
    },
  );

  await t.test(
    "the backup holds a board's pictures; the Trash hides them and the purge removes them with the board",
    async () => {
      const id = await create();
      const file = png();
      const { assetId } = await uploaded(author, id, { file });
      const unsaved = await uploaded(author, id, { file: png() });
      const head = await saved(author, id, board(image(assetId)));
      const files = new Map();
      const backupStore = createBackupStore({
        connectionString: url.href,
        ssl: false,
      });
      try {
        await createBackupExportServices({
          store: backupStore,
          tenantId,
        }).exportBackup({
          writer: {
            writeDocument: async (f) => files.set(f.path, Buffer.from(f.bytes)),
            writeManifest: async (m) => files.set(m.name, Buffer.from(m.bytes)),
            verify: async () => {},
          },
        });
      } finally {
        await backupStore.close();
      }
      const path = `document-images/${id}/${assetId}.png`;
      assert.deepEqual(files.get(path), file);
      const entry = JSON.parse(
        files.get(BACKUP_MANIFEST_NAME).toString("utf8"),
      ).documentImages.files.find((f) => f.path === path);
      assert.equal(entry.documentId, id);
      assert.ok(files.get(entry.documentPath).toString().includes(assetId));

      const trashed = await json(
        owner,
        "DELETE",
        `/api/v1/documents/${id}`,
        undefined,
        { "If-Match": await etagOf(id) },
      );
      assert.ok([200, 204].includes(trashed.status), trashed.body);
      assertError(await bytesOf(author, assetId, head), 404, "not-found");
      assertError(
        await send(author, media(id, "/items"), parts(file)),
        404,
        "not-found",
      );
      // The operator, as managed-trash-purge makes one (past the grant guard).
      await db.query("BEGIN");
      await db.query("SET LOCAL session_replication_role = replica");
      await db.query(
        "UPDATE subjects SET atlas_administrator=true WHERE id=$1",
        [boss.actor.id],
      );
      await db.query("COMMIT");
      const purge = (options) =>
        runTrashPurge({
          client: db,
          actorId: boss.actor.id,
          purgeAfterDays: 30,
          now: "2100-01-01 00:00:00+00",
          ...options,
        });
      const { planDigest } = await purge({});
      const applied = await purge({ apply: true, expectPlan: planDigest });
      assert.deepEqual(applied.counts, {
        due: 1,
        purged: 1,
        skipped: 0,
        failed: 0,
      });
      assert.equal(
        (
          await db.query(
            "SELECT count(*)::int AS n FROM asset_objects WHERE id=ANY($1::uuid[])",
            [[assetId, unsaved.assetId]],
          )
        ).rows[0].n,
        0,
      );
      assert.deepEqual(await mediaOf(id), {});
    },
  );
});
