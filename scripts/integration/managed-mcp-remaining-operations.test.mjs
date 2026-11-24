/**
 * DG-335 deliverable E3: the last planned operations against their HTTP routes on PostgreSQL,
 * through the real composition and `/mcp` on real personal API keys. media stage and promote,
 * story readiness and import-template, project uses, applications, set-contributors and
 * set-owner, and product from-catalog: for each, the allowed call gives what the browser route
 * gives the same person (the facade's `verb` asserted and removed, each answer's own ids aside),
 * and a reader's or an outsider's refusal is the route's status code and sentence and leaves the
 * row and audit counts as they were (counted right before the refusals, never across a write).
 * The people changes and the template import store the tool's revision as kind mcp. Writes
 * change state, so the route and the tool each act on their own identical document or project.
 * from-catalog's allowed path runs on the release catalog seeded as startup seeds it (DG-452).
 * `/mcp` is composition's own adapter (composed.dependencies.mcp, DG-452), so a verb composition
 * does not wire fails here; only the key's authentication is this suite's (its stored keys).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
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
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { CONTENT_RENDERER } from "../../server/managed/source-selection.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import {
  MCP_PATH,
  mcpMethodNotAllowed,
  mcpRoutes,
} from "../../server/managed/routes/mcp.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { seedCatalogIfEmpty } from "../../server/managed/hosted-catalog-seed.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { configInput, tenantId } from "../tests/helpers/identity-harness.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";
import { deck } from "../tests/helpers/presentation-deck.mjs";
import { personalFolders } from "./personal-folders.mjs";

const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const ORIGIN = configInput.origin;
const cursorKeys = `it:${Buffer.alloc(32, 23).toString("base64url")}`;
const opaque = () => randomBytes(32).toString("base64url");
const apiKeySecret = () => `atlas_${randomBytes(48).toString("base64url")}`;
const sha = (value) => createHash("sha256").update(value).digest("hex");

function call(port, path, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path, method, headers, agent: false },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString();
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: text,
            json: text ? JSON.parse(text) : undefined,
          });
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

/** The managed app over `dependencies`, as managed-component-source serves it. */
async function serveApp(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-mcp-remaining-db-"));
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

async function database(t, prefix) {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_${prefix}_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  const db = new pg.Client({ connectionString: url.href });
  let store;
  // One cleanup, in order, each step even when an earlier one failed: a
  // failing test never leaves a pool or client keeping the process alive.
  t.after(async () => {
    try {
      await store?.close();
    } finally {
      try {
        await db.end();
      } finally {
        try {
          await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
        } finally {
          await admin.end();
        }
      }
    }
  });
  return {
    url: url.href,
    db,
    open() {
      store = createPostgresStore({ connectionString: url.href, ssl: false });
      return store;
    },
  };
}

/** The private content engine. */
let built;
async function contentEngine() {
  built ??= (async () => {
    const dir = await mkdtemp(
      join(tmpdir(), "atlas-managed-mcp-remaining-engine-"),
    );
    try {
      await buildManagedEngine({ outDir: dir });
      return await import(pathToFileURL(join(dir, "content-engine.mjs")).href);
    } finally {
      process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
    }
  })();
  return built;
}

/**
 * People with a browser session and a personal API key each; `groupIds` are
 * the directory groups their session evidence carries. `secret` authenticates
 * as the session's actor (the lock and thread tests); `keySecret` as a real
 * stored API key (credential api-key), which the inbox facade needs.
 */
function people(store) {
  const now = Date.now();
  const bySession = new Map(),
    byKey = new Map(),
    evidence = new Map();
  async function employee(displayName, { groupIds = [] } = {}) {
    const subject = await store
      .transaction((tx) =>
        tx.subjects.upsert({ tenantId, objectId: randomUUID(), displayName }),
      )
      .catch((error) => {
        // Names the database cause a bare store-unavailable hides.
        throw new Error(
          `subject fixture: ${error.code} ${error.cause?.code ?? ""} ${error.cause?.message ?? ""}`,
          { cause: error },
        );
      });
    const token = opaque(),
      csrf = opaque();
    const session = await store.transaction((tx) =>
      tx.sessions.create({
        subjectId: subject.id,
        tokenHash: sha(token),
        csrfHash: sha(csrf),
        absoluteExpiresAt: new Date(now + 3600000),
        idleExpiresAt: new Date(now + 3600000),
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
    const secret = apiKeySecret(),
      keySecret = apiKeySecret();
    const key = await store.transaction((tx) =>
      tx.apiKeys.create({
        id: randomUUID(),
        tenantId,
        subjectId: subject.id,
        name: "remaining operations test",
        prefix: "atlas_abc123",
        secretHash: sha(keySecret),
        createdAt: new Date(now),
        expiresAt: null,
        evidence: {
          checkedAt: new Date(now),
          identityVersion: "1",
          groupIds,
        },
      }),
    );
    bySession.set(token, actor);
    byKey.set(secret, actor);
    byKey.set(keySecret, {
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
    return {
      actor,
      token,
      csrf,
      secret,
      keySecret,
      keyId: key.id,
      name: displayName,
    };
  }
  return { employee, bySession, byKey, evidence };
}

/**
 * DG-343 (D4c): the write verbs whose answer carries the generic retry key
 * they ran under (generated when none was given). promote is not one: it
 * takes no generic key; its own idempotencyKey (the caller's, or one it
 * makes) reaches the image service as sent and stays in its answer.
 */
const KEYED_VERBS = new Set([
  "stage",
  "import-template",
  "from-catalog",
  "set-contributors",
  "set-owner",
]);
/** The tool's value without the facade's `verb`, after asserting it. */
const withoutVerb = (mcp, verb) => {
  assert.equal(mcp.ok, true, mcp.text);
  const { verb: answered, ...rest } = mcp.value;
  assert.equal(answered, verb);
  if (!KEYED_VERBS.has(verb)) return rest;
  // DG-343: a write answers the retry key it ran under; the route has none.
  const { idempotencyKey, ...answer } = rest;
  assert.match(idempotencyKey, /^[0-9a-f-]{36}$/);
  return answer;
};

/** The route's refusal and the verb's are the same status code and sentence. */
function sameRefusal(route, mcp, status, code, label) {
  assert.equal(route.status, status, `${label}: route ${route.body}`);
  assert.equal(route.json.code, code, label);
  assert.equal(mcp.ok, false, `${label}: ${mcp.text}`);
  assert.equal(mcp.value.code, code, label);
  assert.equal(mcp.value.error, route.json.error, label);
}

/** The same field names, and the same value for every field not in `differ`. */
function sameShape(route, mcp, differ, label) {
  assert.deepEqual(Object.keys(mcp).sort(), Object.keys(route).sort(), label);
  for (const key of Object.keys(route))
    if (!differ.includes(key))
      assert.deepEqual(mcp[key], route[key], `${label}: ${key}`);
}

function multipart(parts, boundary = `atlas-${randomUUID()}`) {
  const chunks = [];
  for (const part of parts) {
    const headers = [
      `Content-Disposition: form-data; name="${part.name}"${part.filename ? `; filename="${part.filename}"` : ""}`,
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
/** A one-pixel PNG whose red channel is `red`: distinct bytes per call. */
function png(red) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(1, 0);
  header.writeUInt32BE(1, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(Buffer.from([0, red, 0, 0, 255]))),
    pngChunk("IEND"),
  ]);
}

test("DG-335 E3 media, story, project and product verbs match their routes", async (t) => {
  const engine = await contentEngine();
  const { url, db, open } = await database(t, "mcpremaining");
  await migrateManaged({ connectionString: url, ssl: false });
  await db.connect();
  const store = open();
  // DG-452: the release catalog seeded as startup does (managed-catalog-all-products), so
  // from-catalog's allowed path has an entry; the pack's curation travels with it.
  assert.equal(
    (
      await seedCatalogIfEmpty(
        store,
        {
          ...engine.RELEASE_CATALOG,
          curation: engine.RELEASE_CURATION ?? null,
          entryUpgrade: engine.RELEASE_ENTRY_UPGRADE ?? null,
        },
        { tenantId },
      )
    ).seeded,
    true,
  );

  const { employee, bySession, byKey, evidence } = people(store);
  const administratorEvidence = createGroupAdministratorEvidence({
    tenantId,
    groupObjectId: randomUUID(),
  });
  const olga = await employee("Olga Owner"),
    ada = await employee("Ada Author"),
    ben = await employee("Ben Reader"),
    otto = await employee("Otto Outsider");
  const directory = {
    operationTimeoutMs: 1000,
    async inspect(objectId) {
      return evidence.get(objectId);
    },
    async inspectGroup() {
      return undefined;
    },
  };
  const compatibility = {
    contentCompatibility: createContentCompatibility({
      loadEngine: () => engine,
    }),
    catalogCompatibility: createCatalogCompatibility({
      loadEngine: () => engine,
    }),
  };
  const composed = composeManagedServices({
    // DG-452: composition builds the MCP adapter itself, as in production.
    services: {
      store: null,
      identity: configInput,
      cursorKeys,
      mcpEnabled: true,
    },
    seams: {
      store,
      // The suite's stored keys by secret, as the identity harness has no pepper here; the
      // mcp.connect decision after it is composition's own.
      createApiKeyAuthentication: () => ({
        authenticateApiKey: async (key) => {
          const actor = byKey.get(key);
          if (!actor) throw new IdentityError("authentication-required");
          return actor;
        },
      }),
      mcpRateLimit: {
        capacity: 10000,
        refillPerMinute: 100000,
        personCapacity: 10000,
        personRefillPerMinute: 100000,
      },
      loadEngine: () => engine,
      administratorEvidence,
      oidcConfigurationFactory: async () => {
        throw new Error("no provider in this suite");
      },
      directory,
      createContentServices: (config) =>
        createContentServices({ ...config, ...compatibility }),
      createReviewServices: (config) =>
        createReviewServices({ ...config, ...compatibility }),
    },
  });
  t.after(() => composed.close());
  // The E3 adapters the registry needs, composed (not faked) here.
  for (const name of [
    "assets",
    "imageAssets",
    "storyReadiness",
    "mcpStoryReadiness",
    "templateImports",
    "projects",
    "products",
    "mcp",
  ])
    assert.ok(composed.dependencies[name], name);
  const settings = {
    store,
    tenantId,
    clock: Date.now,
    administratorEvidence,
    ...compatibility,
  };
  const content = createContentServices(settings);
  const folders = createFolderServices({ ...settings, directory });
  const port = await serveApp(t, {
    ...composed.dependencies,
    identity: {
      ...composed.dependencies.identity,
      authenticateUnsafe(input) {
        return unsafeThenAuthenticate(this, input);
      },
      authenticate: async ({ sessionToken }) => {
        const actor = bySession.get(sessionToken);
        if (!actor) throw new IdentityError("authentication-required");
        return actor;
      },
    },
  });
  // DG-452: composition's own MCP adapter, with the E3 wrappers it passes (`images`, `stories`,
  // `mcpStoryReadiness`), never one rebuilt here from raw dependencies.
  const mcpPort = await serveMcp(t, { mcp: composed.dependencies.mcp });

  const unsafe = (who, extra = {}) => ({
    Cookie: `__Host-atlas_session=${who.token}`,
    Origin: ORIGIN,
    "X-CSRF-Token": who.csrf,
    ...extra,
  });
  const send = (who, method, path, body, extra = {}) => {
    const text = body === undefined ? undefined : JSON.stringify(body);
    return call(port, path, {
      method,
      headers:
        method === "GET"
          ? { Cookie: `__Host-atlas_session=${who.token}`, ...extra }
          : unsafe(who, {
              ...(text === undefined
                ? {}
                : {
                    "Content-Type": "application/json",
                    "Content-Length": Buffer.byteLength(text),
                  }),
              ...extra,
            }),
      body: text,
    });
  };
  const sendForm = (who, path, form, extra = {}) =>
    call(port, path, {
      method: "POST",
      headers: unsafe(who, {
        "Content-Type": form.contentType,
        "Content-Length": String(form.body.length),
        ...extra,
      }),
      body: form.body,
    });
  /** One tools/call on the person's stored API key (credential api-key). */
  let rpcId = 1;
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
        Authorization: `Bearer ${who.keySecret}`,
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(text),
      },
      body: text,
    });
    assert.equal(response.status, 200, response.body);
    const result = response.json.result;
    assert.ok(result, response.body);
    return {
      ok: result.isError !== true,
      text: result.content[0].text,
      value: JSON.parse(result.content[0].text),
    };
  };
  const ok = (response, status = 200) => {
    assert.equal(response.status, status, response.body);
    return response.json;
  };
  const record = (id) =>
    store.read((tx) =>
      tx.readModels.documents.getProjectionRecord({ tenantId, id }),
    );
  const etagOf = async (id) =>
    aggregateEtag({
      tenantId,
      kind: "document",
      id,
      version: String((await record(id)).version),
    });
  /** What a refused call must leave as it was. */
  const counts = async () =>
    (
      await db.query(
        "SELECT (SELECT count(*)::int FROM documents) AS documents,(SELECT count(*)::int FROM revisions) AS revisions,(SELECT count(*)::int FROM asset_uploads) AS uploads,(SELECT count(*)::int FROM audit) AS audit,(SELECT count(*)::int FROM folder_grants) AS grants",
      )
    ).rows[0];
  const headKind = async (id) =>
    (
      await db.query(
        "SELECT r.revision_kind FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1",
        [id],
      )
    ).rows[0].revision_kind;

  // Olga owns a restricted folder; Ada contributes, Ben reads. Otto has no
  // grant: each of his calls is the route's not-found.
  const home = ok(await send(olga, "GET", "/api/v1/personal"));
  const desk = await store.transaction(
    async (tx) => {
      const created = await tx.folders.create({
        audit: {
          actorId: olga.actor.id,
          action: "mcp-remaining.fixture",
          requestId: randomUUID(),
        },
        parentId: home.root.id,
        name: "Shared work",
        ownerIds: [olga.actor.id],
        accessMode: "restricted",
      });
      for (const [who, role] of [
        [olga, "folder-owner"],
        [ada, "contributor"],
        [ben, "reader"],
      ])
        await tx.grants.add({
          folderId: created.id,
          tenantId,
          principalType: "user",
          objectId: who.actor.objectId,
          role,
        });
      return created;
    },
    { policyMutation: true },
  );
  const create = async (who, title, kind, text) =>
    (
      await content.create({
        actor: who.actor,
        input: {
          folderId: desk.id,
          title,
          kind,
          yaml: text,
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value;

  await t.test(
    "media stage and promote: the route's answer for a contributor, its refusal for a reader and an outsider, and a refusal writes nothing",
    async () => {
      // Two identical documents: the route stages into the first, the tool into the second.
      const viaRoute = await create(ada, "Guide", "doc", "# Guide\n");
      const viaTool = await create(ada, "Guide", "doc", "# Guide\n");
      const routeForm = async (id, bytes) =>
        multipart([
          {
            name: "expectedRevisionId",
            value: (await record(id)).headRevisionId,
          },
          { name: "contentType", value: "image/png" },
          {
            name: "file",
            filename: "pasted.bin",
            type: "application/octet-stream",
            value: bytes,
          },
        ]);
      const stageArgs = async (id, bytes) => ({
        verb: "stage",
        documentId: id,
        expectedRevisionId: (await record(id)).headRevisionId,
        etag: await etagOf(id),
        data: bytes.toString("base64"),
        mediaType: "image/png",
      });
      const assetsPath = (id) => `/api/v1/documents/${id}/assets`;

      // Refusals first, counted right before them: a reader may not change
      // the document and gets the outsider's 404, as managed-document-assets
      // pins it; an outsider may not see it.
      const before = await counts();
      for (const [who, status, code] of [
        [ben, 404, "not-found"],
        [otto, 404, "not-found"],
      ]) {
        const route = await sendForm(
          who,
          assetsPath(viaRoute.id),
          await routeForm(viaRoute.id, png(1)),
          { "If-Match": await etagOf(viaRoute.id) },
        );
        const mcp = await tool(
          who,
          "media",
          await stageArgs(viaTool.id, png(1)),
        );
        sameRefusal(route, mcp, status, code, `stage ${who.name}`);
      }
      assert.deepEqual(
        await counts(),
        before,
        "a refused stage writes nothing",
      );

      // Allowed: the same staged picture, and each answer's etag is the document's.
      const routed = await sendForm(
        ada,
        assetsPath(viaRoute.id),
        await routeForm(viaRoute.id, png(2)),
        { "If-Match": await etagOf(viaRoute.id) },
      );
      assert.equal(routed.status, 201, routed.body);
      const stageCall = await stageArgs(viaTool.id, png(2));
      const staged = withoutVerb(await tool(ada, "media", stageCall), "stage");
      assert.deepEqual(Object.keys(staged).sort(), ["asset", "etag"]);
      sameShape(
        routed.json,
        staged.asset,
        [
          "id",
          "documentId",
          "expectedRevisionId",
          "createdAt",
          "expiresAt",
          "url",
        ],
        "staged asset",
      );
      // Each answer names the revision its own document's upload expected.
      assert.equal(staged.asset.documentId, viaTool.id);
      assert.equal(
        staged.asset.expectedRevisionId,
        stageCall.expectedRevisionId,
      );
      assert.equal(routed.json.documentId, viaRoute.id);
      assert.equal(staged.etag, await etagOf(viaTool.id));
      assert.equal(routed.headers.etag, await etagOf(viaRoute.id));

      // Promote: Ada files each staged picture as an Image asset in her Personal area.
      const target = (
        await personalFolders(folders, {
          actor: ada.actor,
          requestId: randomUUID(),
        })
      ).children["personal-diagrams"].id;
      const promoteBody = (assetId) => ({
        assetId,
        folderId: target,
        title: "Figure",
        alt: "A one-pixel figure",
      });
      const promotePath = (id) => `/api/v1/documents/${id}/image-assets`;
      // A reader may not save the document, so the image check refuses him
      // with the outsider's 404, as managed-image-promote pins it.
      const refusedBefore = await counts();
      for (const who of [ben, otto]) {
        const route = await send(
          who,
          "POST",
          promotePath(viaRoute.id),
          promoteBody(routed.json.id),
          { "Idempotency-Key": randomUUID() },
        );
        const mcp = await tool(who, "media", {
          verb: "promote",
          documentId: viaTool.id,
          ...promoteBody(staged.asset.id),
        });
        sameRefusal(route, mcp, 404, "not-found", `promote ${who.name}`);
      }
      assert.deepEqual(
        await counts(),
        refusedBefore,
        "a refused promote writes nothing",
      );
      const promotedRoute = await send(
        ada,
        "POST",
        promotePath(viaRoute.id),
        promoteBody(routed.json.id),
        { "Idempotency-Key": randomUUID() },
      );
      assert.equal(promotedRoute.status, 201, promotedRoute.body);
      const promoted = withoutVerb(
        await tool(ada, "media", {
          verb: "promote",
          documentId: viaTool.id,
          ...promoteBody(staged.asset.id),
        }),
        "promote",
      );
      assert.match(promoted.idempotencyKey, /^[0-9a-f-]{36}$/);
      sameShape(
        promotedRoute.json,
        promoted.document,
        ["id", "createdAt", "updatedAt", "headRevisionId", "revisionId"],
        "promoted document",
      );
      assert.equal(promoted.document.kind, "image");
      assert.equal(promoted.document.folderId, target);
      assert.equal(promoted.etag, await etagOf(promoted.document.id));
      assert.equal(await headKind(promoted.document.id), "edit");
    },
  );

  await t.test(
    "story readiness: the route's report for an author (checkedAt aside), not-found for an outsider",
    async () => {
      const created = await store.transaction((tx) =>
        tx.documents.createWithRevision({
          folderId: desk.id,
          ownerId: olga.actor.id,
          title: "Slides only",
          kind: "story",
          visibility: "shared",
          revision: {
            sourceBytes: readFileSync(
              new URL(
                "../../tests/fixtures/stories/slides-only.md",
                import.meta.url,
              ),
            ),
            actorId: olga.actor.id,
            valid: true,
            schemaVersion: "1",
            rendererVersion: CONTENT_RENDERER,
          },
          audit: {
            actorId: olga.actor.id,
            action: "mcp-remaining.fixture",
            requestId: randomUUID(),
          },
        }),
      );
      const story = created.document?.id ?? created.id;
      const path = `/api/v1/stories/${story}/readiness?view=revision-live`;
      const args = {
        verb: "readiness",
        documentId: story,
        view: "revision-live",
      };
      const route = await send(olga, "GET", path);
      assert.equal(route.status, 200, route.body);
      const { checkedAt: routeChecked, ...report } = route.json;
      const { checkedAt: toolChecked, ...answered } = withoutVerb(
        await tool(olga, "story", args),
        "readiness",
      );
      assert.ok(Date.parse(routeChecked) && Date.parse(toolChecked));
      // No demo scene, so the route's link check and the tool's notChecked agree.
      assert.deepEqual(answered, report);
      sameRefusal(
        await send(otto, "GET", path),
        await tool(otto, "story", args),
        404,
        "not-found",
        "readiness outsider",
      );
    },
  );

  await t.test(
    "story import-template: the route's draft for a contributor, its refusal for a reader and an outsider, a refusal writes nothing, the tool's revision kind mcp",
    async () => {
      const file = deck();
      const importPath = `/api/v1/folders/${desk.id}/template-imports`;
      const form = (title) =>
        multipart([
          { name: "title", value: title },
          {
            name: "file",
            filename: "brand.potx",
            type: "application/octet-stream",
            value: file,
          },
        ]);
      const args = (title) => ({
        verb: "import-template",
        folderId: desk.id,
        title,
        data: file.toString("base64"),
      });
      const before = await counts();
      // A reader of the folder gets the create refusal, 403 or 404 as
      // managed-template-import pins it; the outsider the unknown folder's 404.
      const readerRoute = await sendForm(ben, importPath, form("Brand"));
      assert.ok([403, 404].includes(readerRoute.status), readerRoute.body);
      sameRefusal(
        readerRoute,
        await tool(ben, "story", args("Brand")),
        readerRoute.status,
        readerRoute.json.code,
        "import-template reader",
      );
      sameRefusal(
        await sendForm(otto, importPath, form("Brand")),
        await tool(otto, "story", args("Brand")),
        404,
        "not-found",
        "import-template outsider",
      );
      assert.deepEqual(
        await counts(),
        before,
        "a refused import writes nothing",
      );

      const routed = await sendForm(ada, importPath, form("Brand"));
      assert.equal(routed.status, 201, routed.body);
      const imported = withoutVerb(
        await tool(ada, "story", args("Brand")),
        "import-template",
      );
      assert.deepEqual(Object.keys(imported).sort(), [
        "document",
        "etag",
        "report",
      ]);
      assert.deepEqual(imported.report, routed.json.report);
      sameShape(
        routed.json.document,
        imported.document,
        ["id", "createdAt", "updatedAt", "headRevisionId", "revisionId"],
        "imported template",
      );
      assert.equal(imported.document.kind, "story-template");
      assert.equal(imported.etag, await etagOf(imported.document.id));
      assert.equal(await headKind(imported.document.id), "mcp");
      assert.notEqual(await headKind(routed.json.document.id), "mcp");
    },
  );

  await t.test(
    "project uses, applications and people: the route's answers for the owner, forbidden for a reader, not-found for an outsider, a refusal writes nothing, the tool's revisions kind mcp",
    async () => {
      const parentFolderId = (
        await personalFolders(folders, {
          actor: olga.actor,
          requestId: randomUUID(),
        })
      ).children["personal-documents"].id;
      const projectFolder = new Map();
      const readers = async (folderId, who) =>
        store.transaction(
          (tx) =>
            tx.grants.add({
              folderId,
              tenantId,
              principalType: "user",
              objectId: who.actor.objectId,
              role: "reader",
            }),
          { policyMutation: true },
        );
      const project = async (slug) => {
        const made = await send(olga, "POST", "/api/v1/projects", {
          parentFolderId,
          name: `Project ${slug}`,
          slug,
          type: "software",
        });
        assert.equal(made.status, 201, made.body);
        // Ben reads the project folder: he may read it, not manage it.
        await readers(made.json.folder.id, ben);
        projectFolder.set(made.json.document.id, made.json.folder.id);
        return made.json.document.id;
      };
      const viaRoute = await project("route-project"),
        viaTool = await project("tool-project");
      const P = (id) => `/api/v1/projects/${id}`;

      // Something to list: a document outside the project folder shows a
      // diagram inside it (a use), and Ben and Rita, readers of the project
      // folder, apply to contribute.
      const used = await content.create({
        actor: olga.actor,
        input: {
          folderId: projectFolder.get(viaRoute),
          title: "Flow",
          kind: "diagram",
          yaml: 'diagram: "1"\ntitle: Flow\nnodes:\n  - id: a\n',
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      });
      const user = await content.create({
        actor: olga.actor,
        input: {
          folderId: parentFolderId,
          title: "Talk",
          kind: "doc",
          yaml: `# Talk\n\n::diagram{ref=ws/${used.value.id}}\n`,
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      });
      const rita = await employee("Rita Reader");
      await readers(projectFolder.get(viaRoute), rita);
      for (const who of [ben, rita])
        ok(
          await send(who, "POST", `${P(viaRoute)}/applications`, {
            note: `${who.name} would like to help.`,
          }),
          201,
        );

      // The reads: the same non-empty pages for the owner, not-found for the outsider.
      for (const [verb, suffix] of [
        ["uses", "uses"],
        ["applications", "applications"],
      ]) {
        const route = ok(await send(olga, "GET", `${P(viaRoute)}/${suffix}`));
        assert.deepEqual(
          withoutVerb(
            await tool(olga, "project", { verb, documentId: viaRoute }),
            verb,
          ),
          route,
          verb,
        );
        assert.ok(route.items.length > 0, `${verb}: a non-empty page`);
        sameRefusal(
          await send(otto, "GET", `${P(viaRoute)}/${suffix}`),
          await tool(otto, "project", { verb, documentId: viaRoute }),
          404,
          "not-found",
          `${verb} outsider`,
        );
      }

      const routeUses = ok(await send(olga, "GET", `${P(viaRoute)}/uses`));
      assert.ok(
        routeUses.items.some((item) => item.documentId === user.value.id),
        "the document outside the folder is a use",
      );
      // The owner lists both applications; a reader only his own, as on the route.
      const applicants = (list) => list.items.map((item) => item.applicant.id);
      assert.deepEqual(
        applicants(
          ok(await send(olga, "GET", `${P(viaRoute)}/applications`)),
        ).sort(),
        [ben.actor.id, rita.actor.id].sort(),
      );
      const benRoute = ok(
        await send(ben, "GET", `${P(viaRoute)}/applications`),
      );
      const benTool = withoutVerb(
        await tool(ben, "project", {
          verb: "applications",
          documentId: viaRoute,
        }),
        "applications",
      );
      assert.deepEqual(benTool, benRoute);
      assert.deepEqual(applicants(benTool), [ben.actor.id]);

      // The people changes: refusals first, counted right before them.
      const before = await counts();
      for (const [who, status, code] of [
        [ben, 403, "forbidden"],
        [otto, 404, "not-found"],
      ]) {
        sameRefusal(
          await send(
            who,
            "PUT",
            `${P(viaRoute)}/contributors`,
            { subjects: [ada.actor.id] },
            { "If-Match": await etagOf(viaRoute) },
          ),
          await tool(who, "project", {
            verb: "set-contributors",
            documentId: viaTool,
            etag: await etagOf(viaTool),
            subjects: [ada.actor.id],
          }),
          status,
          code,
          `set-contributors ${who.name}`,
        );
        sameRefusal(
          await send(
            who,
            "PUT",
            `${P(viaRoute)}/owner`,
            { subject: ben.actor.id },
            { "If-Match": await etagOf(viaRoute) },
          ),
          await tool(who, "project", {
            verb: "set-owner",
            documentId: viaTool,
            etag: await etagOf(viaTool),
            subject: ben.actor.id,
          }),
          status,
          code,
          `set-owner ${who.name}`,
        );
      }
      assert.deepEqual(
        await counts(),
        before,
        "a refused people change writes nothing",
      );

      // Allowed: Ada joins both projects (and so co-owns their folders), then
      // Olga hands both to her. The answers agree but for the project's own ids.
      const contributors = (resolved) =>
        resolved.project.contributors.map((p) => p.id);
      const routeJoined = await send(
        olga,
        "PUT",
        `${P(viaRoute)}/contributors`,
        { subjects: [ada.actor.id] },
        { "If-Match": await etagOf(viaRoute) },
      );
      assert.equal(routeJoined.status, 200, routeJoined.body);
      const toolJoined = withoutVerb(
        await tool(olga, "project", {
          verb: "set-contributors",
          documentId: viaTool,
          etag: await etagOf(viaTool),
          subjects: [ada.actor.id],
        }),
        "set-contributors",
      );
      assert.deepEqual(
        contributors(toolJoined),
        contributors(routeJoined.json),
      );
      assert.deepEqual(contributors(toolJoined), [ada.actor.id]);
      assert.equal(routeJoined.headers.etag, await etagOf(viaRoute));
      // DG-452: the tool's etag is the stored one, as the route's header is.
      assert.equal(toolJoined.etag, await etagOf(viaTool));
      assert.equal(await headKind(viaTool), "mcp");
      assert.equal(await headKind(viaRoute), "edit");

      const routeHanded = await send(
        olga,
        "PUT",
        `${P(viaRoute)}/owner`,
        { subject: ada.actor.id },
        { "If-Match": await etagOf(viaRoute) },
      );
      assert.equal(routeHanded.status, 200, routeHanded.body);
      const toolHanded = withoutVerb(
        await tool(olga, "project", {
          verb: "set-owner",
          documentId: viaTool,
          etag: await etagOf(viaTool),
          subject: ada.actor.id,
        }),
        "set-owner",
      );
      assert.deepEqual(
        contributors(toolHanded),
        contributors(routeHanded.json),
      );
      assert.deepEqual(contributors(toolHanded), []);
      assert.equal(routeHanded.headers.etag, await etagOf(viaRoute));
      assert.equal(toolHanded.etag, await etagOf(viaTool));
      assert.equal(await headKind(viaTool), "mcp");
      assert.equal(await headKind(viaRoute), "edit");
    },
  );

  await t.test(
    "product from-catalog: an unknown catalog entry is the route's not-found for the folder's owner and for an outsider, and a refusal writes nothing",
    async () => {
      const body = {
        parentFolderId: desk.id,
        catalog: "catalog/no-vendor/no-entry",
      };
      // The entry is read before the folder is checked, so both answers are the
      // unknown entry's (the seeded release catalog has no such vendor).
      const before = await counts();
      for (const who of [olga, otto])
        sameRefusal(
          await send(who, "POST", "/api/v1/products/from-catalog", body),
          await tool(who, "product", { verb: "from-catalog", ...body }),
          404,
          "not-found",
          `from-catalog ${who.name}`,
        );
      assert.deepEqual(
        await counts(),
        before,
        "a refused create writes nothing",
      );
    },
  );

  await t.test(
    "product from-catalog: an entry of the seeded release catalog makes a product as the route's 201 does, each in its own new folder",
    async () => {
      // DG-452: one vendor entry of the seeded release catalog (not a part, no product yet).
      const all = ok(await send(olga, "GET", "/api/catalog/all"));
      const entry = (all.entries ?? [])
        .filter(
          (one) =>
            !one.part &&
            one.product === undefined &&
            /^[a-z0-9][a-z0-9-]*$/.test(one.vendor ?? "") &&
            /^[a-z0-9][a-z0-9-]*$/.test(one.slug ?? ""),
        )
        .sort((x, y) => x.name.localeCompare(y.name))[0];
      assert.ok(entry, "the seeded release catalog has a vendor entry");
      // Olga's own Personal documents folder: a product there needs no free Public slug,
      // so the route and the tool make one from the same entry side by side.
      const parentFolderId = (
        await personalFolders(folders, {
          actor: olga.actor,
          requestId: randomUUID(),
        })
      ).children["personal-documents"].id;
      const body = {
        parentFolderId,
        catalog: `catalog/${entry.vendor}/${entry.slug}`,
      };
      const route = await send(
        olga,
        "POST",
        "/api/v1/products/from-catalog",
        body,
      );
      assert.equal(route.status, 201, route.body);
      const mcp = withoutVerb(
        await tool(olga, "product", { verb: "from-catalog", ...body }),
        "from-catalog",
      );
      // Each answer names its own new product and folder (and its own icon, when one was made).
      const differ = ["documentId", "folderId", "iconDocumentId"];
      sameShape(route.json, mcp, differ, "from-catalog");
      assert.notEqual(mcp.documentId, route.json.documentId);
      assert.notEqual(mcp.folderId, route.json.folderId);
      assert.equal(
        mcp.iconDocumentId === null,
        route.json.iconDocumentId === null,
        "both made an icon, or neither",
      );
      if (mcp.iconDocumentId !== null)
        assert.notEqual(mcp.iconDocumentId, route.json.iconDocumentId);
      for (const answer of [route.json, mcp]) {
        const { rows } = await db.query(
          "SELECT d.kind,d.folder_id FROM documents d WHERE d.id=$1",
          [answer.documentId],
        );
        assert.deepEqual(
          rows.map((row) => [row.kind, row.folder_id]),
          [["product", answer.folderId]],
          "the answer names the product it made",
        );
      }
    },
  );
});
