/**
 * DG-335: the media and people facades (server/managed/mcp/media-tools.mjs,
 * people-tools.mjs) against the DG-157 Media routes and the people lookups
 * (listCommentPeople, searchPrincipals) on PostgreSQL, through the real
 * composition and real personal API keys. Each allowed call gives what the
 * route gives the same person; each refusal (a reader's write, no access,
 * an unknown document, a forbidden or oversized picture, a short query, a
 * person who does not manage the folder) is the route's code and message,
 * with nothing written; writes over MCP are audited with the API key.
 * DG-536 (M12, M13): the same facade for a whiteboard, whose pictures
 * `whiteboard` write's `image` shows.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { rmSync } from "node:fs";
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
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { createMcpRetries } from "../../server/managed/mcp-retries.mjs";
import { createImageFetch } from "../../server/managed/image-fetch.mjs";
import { loadWhiteboard } from "../../src/spec/whiteboard-source.mjs";
import {
  MCP_PATH,
  mcpAdapter,
  mcpMethodNotAllowed,
  mcpRoutes,
} from "../../server/managed/routes/mcp.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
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
const cursorKeys = `it:${Buffer.alloc(32, 29).toString("base64url")}`;
const opaque = () => randomBytes(32).toString("base64url");
const apiKeySecret = () => `atlas_${randomBytes(48).toString("base64url")}`;
const sha = (value) => createHash("sha256").update(value).digest("hex");
const yaml = (n) =>
  `diagram: "1"\nnodes:\n${Array.from({ length: n }, (_, i) => `  - id: n${i}\n`).join("")}edges: []\n`;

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
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-mcp-media-db-"));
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

/** The private content engine, built once for both tests. */
let built;
async function contentEngine() {
  built ??= (async () => {
    const dir = await mkdtemp(
      join(tmpdir(), "atlas-managed-mcp-media-engine-"),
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
        name: "media test",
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
    return { actor, token, csrf, secret, keySecret, name: displayName };
  }
  return { employee, bySession, byKey, evidence };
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
/** A one-pixel PNG; `red` varies the bytes. */
function png(red = 255) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(1, 0);
  header.writeUInt32BE(1, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(Buffer.from([0, red & 255, 0, 0, 255]))),
    pngChunk("IEND"),
  ]);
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

test("DG-335 media and people facades match their routes", async (t) => {
  const engine = await contentEngine();
  const { url, db, open } = await database(t, "mcpmedia");
  await migrateManaged({ connectionString: url, ssl: false });
  await db.connect();
  const store = open();

  const { employee, bySession, byKey, evidence } = people(store);
  const olga = await employee("Olga Owner"),
    ada = await employee("Ada Writer"),
    rita = await employee("Rita Reader"),
    otto = await employee("Otto Outsider");
  const everyone = [olga, ada, rita, otto];
  const searches = [];
  const directory = {
    operationTimeoutMs: 1000,
    async inspect(objectId) {
      return evidence.get(objectId);
    },
    async inspectGroup() {
      return undefined;
    },
    // The tenant directory: everyone above, matched by name.
    async search({ query, type, limit }) {
      searches.push(query);
      const items =
        type === "group"
          ? []
          : everyone
              .filter((who) =>
                who.name.toLowerCase().includes(query.toLowerCase()),
              )
              .slice(0, limit)
              .map((who) => ({
                type: "user",
                tenantId,
                objectId: who.actor.objectId,
                displayName: who.name,
              }));
      return { items, exhausted: true, nextPosition: null };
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
  const administratorEvidence = createGroupAdministratorEvidence({
    tenantId,
    groupObjectId: randomUUID(),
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
      createContentServices: (config) =>
        createContentServices({ ...config, ...compatibility }),
      createReviewServices: (config) =>
        createReviewServices({ ...config, ...compatibility }),
    },
  });
  t.after(() => composed.close());
  assert.equal(typeof composed.dependencies.media?.upload, "function");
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
  // One public address answers without a network; the real guard decides on every other.
  const publicPicture = { url: "https://example.com/plan.png", bytes: png(90) };
  const { fetchImage: guarded } = createImageFetch();
  const imageFetch = async (input) =>
    input.url === publicPicture.url
      ? { bytes: publicPicture.bytes, contentType: "image/png" }
      : guarded(input);
  const mcpPort = await serveMcp(t, {
    mcp: mcpAdapter({
      ...composed.dependencies,
      imageFetch,
      // DG-343 (D4c): the generic retry key's store, as composition passes it.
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
        const actor = byKey.get(key);
        if (!actor) throw new IdentityError("authentication-required");
        return actor;
      },
    }),
  });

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
  const routeUpload = (
    who,
    documentId,
    { file = png(), contentType = "image/png", name = "Picture" } = {},
  ) => {
    const form = multipart([
      { name: "contentType", value: contentType },
      { name: "name", value: name },
      {
        name: "file",
        filename: "p.png",
        type: "application/octet-stream",
        value: file,
      },
    ]);
    return call(port, `/api/v1/documents/${documentId}/media/items`, {
      method: "POST",
      headers: unsafe(who, {
        "Content-Type": form.contentType,
        "Content-Length": String(form.body.length),
      }),
      body: form.body,
    });
  };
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
    return {
      ok: result.isError !== true,
      value: JSON.parse(result.content[0].text),
    };
  };
  /** The route's refusal and the tool's are the same code and sentence. */
  const sameRefusal = (route, mcp, label) => {
    assert.ok(
      route.status >= 400,
      `${label}: route ${route.status} ${route.body}`,
    );
    assert.equal(mcp.ok, false, `${label}: ${JSON.stringify(mcp.value)}`);
    assert.equal(mcp.value.code, route.json.code, label);
    assert.equal(mcp.value.error, route.json.error, label);
  };
  const withoutVerb = ({ verb, ...rest }) => rest;
  const snapshot = async () =>
    (
      await db.query(
        "SELECT (SELECT count(*)::int FROM asset_objects) AS objects,(SELECT count(*)::int FROM audit) AS audit,(SELECT jsonb_agg(jsonb_build_array(id,parent_id,name,version) ORDER BY id) FROM document_folders) AS folders,(SELECT jsonb_agg(jsonb_build_array(id,folder_id,name,version) ORDER BY id) FROM document_media_items) AS items",
      )
    ).rows[0];
  const keyOf = (who) => byKey.get(who.keySecret).sessionId;

  const home = await send(olga, "GET", "/api/v1/personal");
  assert.equal(home.status, 200, home.body);
  const desk = await store.transaction(
    async (tx) => {
      const created = await tx.folders.create({
        audit: {
          actorId: olga.actor.id,
          action: "mcp-media.fixture",
          requestId: randomUUID(),
        },
        parentId: home.json.root.id,
        name: "Shared guides",
        ownerIds: [olga.actor.id],
        accessMode: "restricted",
      });
      for (const [who, role] of [
        [olga, "folder-owner"],
        [ada, "contributor"],
        [rita, "reader"],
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
  const created = await send(ada, "POST", "/api/v1/documents", {
    folderId: desk.id,
    title: "Guide",
    kind: "doc",
    yaml: "# Guide\n",
    schemaVersion: "1",
    dependencySelections: [],
  });
  assert.equal(created.status, 201, created.body);
  const doc = created.json.id ?? created.json.document?.id;
  assert.ok(doc, created.body);
  const M = (rest = "") => `/api/v1/documents/${doc}/media${rest}`;
  const unknown = randomUUID();

  await t.test(
    "list: a writer and a reader see the route's listing; no access is the route's not-found",
    async () => {
      // A writer reads every folder and picture. A reader of a document
      // with no publication gets the route's 404 (media-services.mjs: a
      // reader sees only what the current publication links), as over MCP.
      const route = await send(ada, "GET", M());
      assert.equal(route.status, 200, route.body);
      const listed = await tool(ada, "media", {
        verb: "list",
        documentId: doc,
      });
      assert.equal(listed.ok, true, JSON.stringify(listed.value));
      assert.deepEqual(withoutVerb(listed.value), route.json);
      assert.equal(route.json.canWrite, true);
      sameRefusal(
        await send(rita, "GET", M()),
        await tool(rita, "media", { verb: "list", documentId: doc }),
        "reader without a publication",
      );
      for (const [who, id] of [
        [otto, doc],
        [ada, unknown],
      ])
        sameRefusal(
          await send(who, "GET", `/api/v1/documents/${id}/media`),
          await tool(who, "media", { verb: "list", documentId: id }),
          `${who.name} ${id}`,
        );
      const hidden = await tool(otto, "media", {
        verb: "list",
        documentId: doc,
      });
      const missing = await tool(otto, "media", {
        verb: "list",
        documentId: unknown,
      });
      assert.deepEqual(
        hidden.value.error,
        missing.value.error,
        "no existence leak",
      );
    },
  );

  let item, folder;
  await t.test(
    "upload and folder writes store and audit as the routes, with the API key",
    async () => {
      const mcp = await tool(ada, "media", {
        verb: "upload",
        documentId: doc,
        name: "Flow",
        data: png(7).toString("base64"),
        mediaType: "image/png",
      });
      assert.equal(mcp.ok, true, JSON.stringify(mcp.value));
      // DG-343: an upload answers the retry key it ran under (the route has none).
      const { idempotencyKey: uploadKey, ...uploaded } = mcp.value;
      assert.match(uploadKey, /^[0-9a-f-]{36}$/);
      item = withoutVerb(uploaded);
      const route = await routeUpload(ada, doc, {
        file: png(9),
        name: "Other",
      });
      assert.equal(route.status, 201, route.body);
      assert.deepEqual(
        Object.keys(item).sort(),
        Object.keys(route.json).sort(),
      );
      const audit = await db.query(
        "SELECT actor_id, api_key_id FROM audit WHERE resource_id=$1 OR details::text LIKE '%' || $1 || '%' ORDER BY created_at DESC, id DESC",
        [item.id],
      );
      assert.ok(audit.rows.length > 0, "the upload is audited");
      assert.equal(audit.rows[0].actor_id, ada.actor.id);
      assert.equal(audit.rows[0].api_key_id, keyOf(ada));
      const made = await tool(ada, "media", {
        verb: "create-folder",
        documentId: doc,
        name: "Screens",
      });
      assert.equal(made.ok, true, JSON.stringify(made.value));
      folder = withoutVerb(made.value);
      const last = (
        await db.query(
          "SELECT actor_id, api_key_id FROM audit ORDER BY created_at DESC, id DESC LIMIT 1",
        )
      ).rows[0];
      assert.deepEqual(last, {
        actor_id: ada.actor.id,
        api_key_id: keyOf(ada),
      });
      const moved = await tool(ada, "media", {
        verb: "update-item",
        documentId: doc,
        itemId: item.id,
        etag: item.etag,
        parentId: folder.id,
      });
      assert.equal(moved.ok, true, JSON.stringify(moved.value));
      assert.equal(moved.value.folderId, folder.id);
      // A stale etag: the route's precondition refusal, nothing written.
      const before = await snapshot();
      sameRefusal(
        await send(
          ada,
          "PATCH",
          M(`/items/${item.id}`),
          { name: "X" },
          { "If-Match": item.etag },
        ),
        await tool(ada, "media", {
          verb: "update-item",
          documentId: doc,
          itemId: item.id,
          etag: item.etag,
          name: "X",
        }),
        "stale etag",
      );
      // A folder that is not empty.
      const listed = (await send(ada, "GET", M())).json;
      const current = listed.folders.find((f) => f.id === folder.id);
      sameRefusal(
        await send(ada, "DELETE", M(`/folders/${folder.id}`), undefined, {
          "If-Match": current.etag,
        }),
        await tool(ada, "media", {
          verb: "delete-folder",
          documentId: doc,
          folderId: folder.id,
          etag: current.etag,
        }),
        "folder not empty",
      );
      assert.deepEqual(await snapshot(), before);
      item = listed.items.find((i) => i.id === item.id);
    },
  );

  await t.test(
    "a reader's and an outsider's writes are the route's not-found, nothing written",
    async () => {
      const before = await snapshot();
      for (const who of [rita, otto]) {
        sameRefusal(
          await routeUpload(who, doc),
          await tool(who, "media", {
            verb: "upload",
            documentId: doc,
            name: "P",
            data: png().toString("base64"),
            mediaType: "image/png",
          }),
          `${who.name} upload`,
        );
        sameRefusal(
          await send(who, "POST", M("/folders"), { name: "F", parentId: null }),
          await tool(who, "media", {
            verb: "create-folder",
            documentId: doc,
            name: "F",
          }),
          `${who.name} create-folder`,
        );
        sameRefusal(
          await send(
            who,
            "PATCH",
            M(`/items/${item.id}`),
            { name: "R" },
            { "If-Match": item.etag },
          ),
          await tool(who, "media", {
            verb: "update-item",
            documentId: doc,
            itemId: item.id,
            etag: item.etag,
            name: "R",
          }),
          `${who.name} update-item`,
        );
        sameRefusal(
          await send(who, "DELETE", M(`/items/${item.id}`), undefined, {
            "If-Match": item.etag,
          }),
          await tool(who, "media", {
            verb: "delete-item",
            documentId: doc,
            itemId: item.id,
            etag: item.etag,
          }),
          `${who.name} delete-item`,
        );
        const refused = await tool(who, "media", {
          verb: "delete-item",
          documentId: doc,
          itemId: item.id,
          etag: item.etag,
        });
        assert.equal(refused.value.code, "not-found", who.name);
      }
      assert.deepEqual(await snapshot(), before);
    },
  );

  await t.test(
    "a forbidden or mismatched picture is refused as the web upload refuses it",
    async () => {
      const before = await snapshot();
      const gif = Buffer.from("GIF89a\x01\x00\x01\x00\x00\x00\x00;", "latin1");
      // A type outside the four: the tool's schema refuses it before any
      // call, with the route's code (its sentence is the argument issue).
      const outside = await routeUpload(ada, doc, {
        file: gif,
        contentType: "image/gif",
      });
      const refusedType = await tool(ada, "media", {
        verb: "upload",
        documentId: doc,
        name: "Bad",
        data: gif.toString("base64"),
        mediaType: "image/gif",
      });
      assert.equal(outside.status, 400, outside.body);
      assert.equal(refusedType.ok, false);
      assert.equal(refusedType.value.code, outside.json.code);
      for (const [file, contentType] of [
        [gif, "image/png"],
        [png(), "image/jpeg"],
      ])
        sameRefusal(
          await routeUpload(ada, doc, { file, contentType }),
          await tool(ada, "media", {
            verb: "upload",
            documentId: doc,
            name: "Bad",
            data: file.toString("base64"),
            mediaType: contentType,
          }),
          contentType,
        );
      // Over the data bound (3 MiB decoded): refused before any service call.
      // The body fits the tool's envelope (the data bound plus the route's
      // body plus 16 KiB), so the schema's data maxLength refuses it.
      const big = await tool(ada, "media", {
        verb: "upload",
        documentId: doc,
        name: "Big",
        data: Buffer.alloc(3 * 1024 * 1024 + 3).toString("base64"),
        mediaType: "image/png",
      });
      assert.equal(big.ok, false);
      assert.equal(big.value.code, "invalid-request");
      assert.deepEqual(await snapshot(), before);
    },
  );

  await t.test(
    "mentions: the route's list for the same person; no access is the route's not-found",
    async () => {
      for (const q of [undefined, "r", "ri", "Otto"]) {
        const route = await send(
          ada,
          "GET",
          `/api/v1/documents/${doc}/people${q === undefined ? "" : `?q=${q}`}`,
        );
        assert.equal(route.status, 200, route.body);
        const mcp = await tool(ada, "people", {
          verb: "mentions",
          documentId: doc,
          ...(q === undefined ? {} : { q }),
        });
        assert.equal(mcp.ok, true, JSON.stringify(mcp.value));
        assert.deepEqual(withoutVerb(mcp.value), route.json, String(q));
      }
      for (const [who, id] of [
        [otto, doc],
        [ada, unknown],
      ])
        sameRefusal(
          await send(who, "GET", `/api/v1/documents/${id}/people`),
          await tool(who, "people", { verb: "mentions", documentId: id }),
          `mentions ${who.name}`,
        );
    },
  );

  await t.test(
    "search: the sharing picker's answer and refusals for the same person",
    async () => {
      const P = (q, extra = "") =>
        `/api/v1/folders/${desk.id}/principals?query=${encodeURIComponent(q)}${extra}`;
      const route = await send(olga, "GET", P("ri"));
      const mcp = await tool(olga, "people", {
        verb: "search",
        folderId: desk.id,
        query: "ri",
      });
      // Olga holds folder-owner on the folder, and the directory above finds
      // Rita by "ri": both answer the same non-empty page.
      assert.equal(route.status, 200, route.body);
      assert.equal(mcp.ok, true, JSON.stringify(mcp.value));
      assert.ok(route.json.items.length > 0);
      assert.deepEqual(mcp.value.items, route.json.items);
      const searched = searches.length;
      // Too short, not a manager, no access, unknown folder: no directory call.
      for (const [who, q, folderId] of [
        [olga, "r", desk.id],
        [olga, "  r ", desk.id],
        [ada, "ri", desk.id],
        [rita, "ri", desk.id],
        [otto, "ri", desk.id],
        [olga, "ri", unknown],
      ])
        sameRefusal(
          await send(
            who,
            "GET",
            `/api/v1/folders/${folderId}/principals?query=${encodeURIComponent(q)}`,
          ),
          await tool(who, "people", { verb: "search", folderId, query: q }),
          `search ${who.name} ${JSON.stringify(q)} ${folderId}`,
        );
      assert.equal(
        searches.length,
        searched,
        "no directory search for a refusal",
      );
    },
  );

  const BOARD =
    "title: Ingest review\nwhiteboard: 1\nobjects:\n  - { id: n1, type: sticky, box: { x: 0, y: 0, w: 160, h: 160 }, text: Latency budget }\n";
  const newBoard = async () => {
    const response = await send(ada, "POST", "/api/v1/documents", {
      folderId: desk.id,
      title: "Ingest review",
      kind: "whiteboard",
      yaml: BOARD,
      schemaVersion: "1",
      dependencySelections: [],
    });
    assert.equal(response.status, 201, response.body);
    return response.json.id ?? response.json.document.id;
  };
  /** The head's pins (etag, expectedRevisionId), its text and the pictures it links. */
  const headOf = async (documentId) => {
    const { rows } = await db.query(
      "SELECT d.version,r.id,convert_from(r.source_bytes,'UTF8') AS text,(SELECT count(*)::int FROM revisions x WHERE x.document_id=d.id) AS revisions,ARRAY(SELECT asset_id::text FROM revision_assets a WHERE a.revision_id=r.id ORDER BY asset_id) AS links FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1",
      [documentId],
    );
    const [{ version, id, ...rest }] = rows;
    return {
      ...rest,
      pins: {
        etag: aggregateEtag({
          tenantId,
          kind: "document",
          id: documentId,
          version,
        }),
        expectedRevisionId: id,
      },
    };
  };
  /** What a document's Media stores of each picture, without the IDs. */
  const storedPictures = async (documentId) =>
    (
      await db.query(
        "SELECT m.name,m.folder_id,m.created_by,o.content_hash,o.byte_length,o.content_type,o.status FROM document_media_items m JOIN asset_objects o ON o.id=m.asset_id WHERE m.document_id=$1 ORDER BY m.name",
        [documentId],
      )
    ).rows;
  const dataOf = (file) => ({
    data: file.toString("base64"),
    mediaType: "image/png",
  });
  const answered = (result) => {
    assert.equal(result.ok, true, JSON.stringify(result.value));
    return result.value;
  };

  await t.test(
    "DG-536 M12: a whiteboard's picture over MCP is stored as the browser's; validate stores nothing, a repeat saves once",
    async () => {
      const [web, mine] = [await newBoard(), await newBoard()];
      const file = png(40);
      const route = await routeUpload(ada, web, { file, name: "Checkout" });
      assert.equal(route.status, 201, route.body);
      const upload = {
        verb: "upload",
        documentId: mine,
        name: "Checkout",
        ...dataOf(file),
      };
      const { assetId } = answered(await tool(ada, "media", upload));
      assert.deepEqual(await storedPictures(mine), await storedPictures(web));
      // The same file again, without a retry key: the picture the board holds.
      const filed = await snapshot();
      assert.equal(answered(await tool(ada, "media", upload)).assetId, assetId);
      assert.deepEqual(await snapshot(), filed);

      const operations = [
        { op: "image", mediaId: assetId, at: { x: 0, y: 400 }, ref: "shot" },
      ];
      const start = await headOf(mine);
      const checked = answered(
        await tool(ada, "whiteboard", {
          verb: "validate",
          documentId: mine,
          operations,
        }),
      );
      assert.deepEqual([checked.valid, checked.checked], [true, "save"]);
      assert.deepEqual(await headOf(mine), start);
      assert.deepEqual(await snapshot(), filed);

      const write = {
        verb: "write",
        documentId: mine,
        ...start.pins,
        operations,
        idempotencyKey: randomUUID(),
      };
      const { refs } = answered(await tool(ada, "whiteboard", write));
      assert.equal(
        answered(await tool(ada, "whiteboard", write)).replayed,
        true,
      );
      const saved = await headOf(mine);
      assert.equal(saved.revisions, start.revisions + 1);
      assert.deepEqual(saved.links, [assetId]);
      const object = loadWhiteboard(saved.text).board.objects.find(
        ({ id }) => id === refs.shot,
      );
      assert.deepEqual(object, {
        id: refs.shot,
        type: "image",
        media: assetId,
        box: { x: 0, y: 400, w: 480, h: 360 },
        alt: "Checkout",
        locked: false,
      });
      // The browser saves the same board with its own upload: the same links.
      const { etag, expectedRevisionId } = (await headOf(web)).pins;
      const browser = await send(
        ada,
        "POST",
        `/api/v1/documents/${web}/revisions`,
        {
          expectedRevisionId,
          yaml: saved.text.replaceAll(assetId, route.json.assetId),
          schemaVersion: "1",
          summary: "Save",
        },
        { "If-Match": etag },
      );
      assert.equal(browser.status, 201, browser.body);
      assert.deepEqual((await headOf(web)).links, [route.json.assetId]);

      // stage, then the picture replaced in the same object.
      const staged = answered(
        await tool(ada, "media", {
          verb: "stage",
          documentId: mine,
          ...saved.pins,
          ...dataOf(png(41)),
          fileName: "after.png",
        }),
      );
      answered(
        await tool(ada, "whiteboard", {
          verb: "write",
          documentId: mine,
          etag: staged.etag,
          expectedRevisionId: saved.pins.expectedRevisionId,
          operations: [
            { op: "image", mediaId: staged.asset.id, replace: refs.shot },
          ],
        }),
      );
      const replaced = await headOf(mine);
      assert.deepEqual(replaced.links, [staged.asset.id]);
      assert.equal(
        replaced.text,
        saved.text.replaceAll(assetId, staged.asset.id),
      );
    },
  );

  await t.test(
    "DG-536: a whiteboard's picture by url goes through the shared download and its address guard",
    async () => {
      const mine = await newBoard();
      const upload = { verb: "upload", documentId: mine, name: "Plan" };
      const before = await snapshot();
      for (const url of ["https://10.0.0.1/a.png", "https://127.0.0.1/a.png"]) {
        const refused = await tool(ada, "media", { ...upload, url });
        assert.deepEqual(
          [refused.ok, refused.value.code],
          [false, "invalid-request"],
          url,
        );
      }
      assert.deepEqual(await snapshot(), before);
      answered(await tool(ada, "media", { ...upload, url: publicPicture.url }));
      const [picture, ...more] = await storedPictures(mine);
      assert.equal(more.length, 0);
      assert.equal(picture.content_hash, `sha256:${sha(publicPicture.bytes)}`);
    },
  );

  await t.test(
    "DG-536 M13: a reader's and an outsider's calls on a whiteboard are refused, nothing stored",
    async () => {
      const mine = await newBoard();
      const { assetId } = answered(
        await tool(ada, "media", {
          verb: "upload",
          documentId: mine,
          name: "Shot",
          ...dataOf(png(50)),
        }),
      );
      const head = await headOf(mine);
      const before = await snapshot();
      const operations = [
        { op: "image", mediaId: assetId, at: { x: 0, y: 400 } },
      ];
      for (const who of [rita, otto])
        for (const [name, args] of [
          ["media", { verb: "upload", name: "P", ...dataOf(png(51)) }],
          ["media", { verb: "upload", name: "P", url: publicPicture.url }],
          ["media", { verb: "stage", ...head.pins, ...dataOf(png(51)) }],
          ["whiteboard", { verb: "validate", operations }],
          ["whiteboard", { verb: "write", ...head.pins, operations }],
        ]) {
          const refused = await tool(who, name, { ...args, documentId: mine });
          assert.deepEqual(
            [refused.ok, refused.value.code],
            [false, "not-found"],
            `${who.name} ${name} ${args.verb}`,
          );
        }
      assert.deepEqual(await snapshot(), before);
      assert.deepEqual(await headOf(mine), head);
    },
  );

  await t.test(
    "DG-536: another document's picture, readable or not, is refused on a whiteboard as an unknown one, nothing stored",
    async () => {
      const mine = await newBoard();
      // A document in Olga's own Personal area, which Ada cannot read, with a picture.
      const closed = await send(olga, "POST", "/api/v1/documents", {
        folderId: home.json.root.id,
        title: "Closed notes",
        kind: "doc",
        yaml: "# Closed notes\n",
        schemaVersion: "1",
        dependencySelections: [],
      });
      assert.equal(closed.status, 201, closed.body);
      const closedId = closed.json.id ?? closed.json.document.id;
      const theirs = await routeUpload(olga, closedId, { file: png(60) });
      assert.equal(theirs.status, 201, theirs.body);
      const unread = await send(ada, "GET", `/api/v1/documents/${closedId}`);
      assert.equal(unread.status, 404, unread.body);
      const head = await headOf(mine);
      const before = await snapshot();
      const answers = [];
      for (const mediaId of [item.assetId, theirs.json.assetId, randomUUID()]) {
        const refused = await tool(ada, "whiteboard", {
          verb: "write",
          documentId: mine,
          ...head.pins,
          operations: [{ op: "image", mediaId, at: { x: 0, y: 400 } }],
        });
        assert.equal(refused.ok, false, JSON.stringify(refused.value));
        const { code, error, diagnostics } = refused.value;
        assert.equal(code, "validation-failed");
        assert.equal(diagnostics[0].code, "ref-missing");
        answers.push(
          JSON.stringify({ code, error, diagnostics }).replaceAll(mediaId, "?"),
        );
      }
      const [readable, unreadable, unknownPicture] = answers;
      assert.equal(readable, unknownPicture);
      assert.equal(unreadable, unknownPicture);
      assert.deepEqual(await snapshot(), before);
      assert.deepEqual(await headOf(mine), head);
    },
  );
});
