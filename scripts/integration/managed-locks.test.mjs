/**
 * DG-204: the draft lock and presence on PostgreSQL through the real
 * composition and the mounted routes. While Ada holds a live lock, a
 * revision written by Ben (browser save or his API key through MCP) is 409
 * `locked` naming Ada, and Ada's own saves (browser and key) succeed; a
 * lock whose heartbeat stopped 2 minutes ago is free; takeover is refused
 * while the lock is live and not handed over, and allowed after expiry and
 * after the holder hands over; two simultaneous acquirers get exactly one
 * lock; a non-reader gets 404 and a reader who may not write 403 on every
 * change. A database before migration 043 still saves and answers the lock
 * routes 503.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { rmSync } from "node:fs";
import { join } from "node:path";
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
import { StoreError } from "../../server/managed/store-errors.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createLockServices } from "../../server/managed/lock-services.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { lockError } from "../../server/managed/routes/locks.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import {
  MCP_PATH,
  mcpAdapter,
  mcpMethodNotAllowed,
  mcpRoutes,
} from "../../server/managed/routes/mcp.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { MIGRATION_FILES, prefixMigration } from "./migration-expectations.mjs";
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
const cursorKeys = `it:${Buffer.alloc(32, 23).toString("base64url")}`;
const opaque = () => randomBytes(32).toString("base64url");
const apiKeySecret = () => `atlas_${randomBytes(48).toString("base64url")}`;
const sha = (value) => createHash("sha256").update(value).digest("hex");
const lockedBy = (name) =>
  `${name} is editing this document. Ask them to hand it over, or try again once their lock expires.`;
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
function assertError(response, status, code, message) {
  assert.equal(response.status, status, response.body);
  assert.equal(response.json.code, code, response.body);
  if (message !== undefined)
    assert.equal(response.json.error, message, response.body);
}

/** The managed app over `dependencies`, as managed-component-source serves it. */
async function serveApp(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-locks-db-"));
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
    const dir = await mkdtemp(join(tmpdir(), "atlas-managed-locks-engine-"));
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
 * the directory groups their session evidence carries.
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
    const secret = apiKeySecret();
    bySession.set(token, actor);
    byKey.set(secret, actor);
    evidence.set(subject.objectId, {
      ...actor,
      sessionId: undefined,
      sessionVersion: undefined,
    });
    return { actor, token, csrf, secret, name: displayName };
  }
  return { employee, bySession, byKey, evidence };
}

test("DG-204 draft lock on PostgreSQL: saves through HTTP and MCP, expiry, hand-over, takeover, concurrency and permissions", async (t) => {
  const engine = await contentEngine();
  const { url, db, open } = await database(t, "locks");
  await migrateManaged({ connectionString: url, ssl: false });
  await db.connect();
  const store = open();

  const { employee, bySession, byKey, evidence } = people(store);
  // Members of this directory group are administrators (Public area).
  const adminGroup = randomUUID();
  const administratorEvidence = createGroupAdministratorEvidence({
    tenantId,
    groupObjectId: adminGroup,
  });
  const olga = await employee("Olga Owner"),
    ada = await employee("Ada Holder"),
    ben = await employee("Ben Second"),
    cara = await employee("Cara Third"),
    rita = await employee("Rita Reader"),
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
  const team = await store.transaction(
    async (tx) => {
      const created = await tx.folders.create({
        audit: {
          actorId: olga.actor.id,
          action: "locks.fixture",
          requestId: randomUUID(),
        },
        name: "Team",
        ownerIds: [olga.actor.id],
        accessMode: "restricted",
      });
      for (const [who, role] of [
        [olga, "folder-owner"],
        [ada, "contributor"],
        [ben, "contributor"],
        [cara, "contributor"],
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

  const compatibility = {
    contentCompatibility: createContentCompatibility({
      loadEngine: () => engine,
    }),
    catalogCompatibility: createCatalogCompatibility({
      loadEngine: () => engine,
    }),
  };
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
  const mcpPort = await serveMcp(t, {
    mcp: mcpAdapter({
      ...composed.dependencies,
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

  const send = (who, method, path, body, extra = {}) => {
    const text = body === undefined ? undefined : JSON.stringify(body);
    return call(port, path, {
      method,
      headers: {
        Cookie: `__Host-atlas_session=${who.token}`,
        ...(method === "GET"
          ? {}
          : {
              Origin: ORIGIN,
              "X-CSRF-Token": who.csrf,
              ...(text === undefined
                ? {}
                : {
                    "Content-Type": "application/json",
                    "Content-Length": Buffer.byteLength(text),
                  }),
            }),
        ...extra,
      },
      body: text,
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
        Authorization: `Bearer ${who.secret}`,
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(text),
      },
      body: text,
    });
    assert.equal(response.status, 200, response.body);
    const result = response.json.result;
    return {
      ok: result.isError !== true,
      text: result.content[0].text,
      value: JSON.parse(result.content[0].text),
    };
  };
  const head = async (id) => {
    const d = await store.read((tx) =>
      tx.readModels.documents.getProjectionRecord({ tenantId, id }),
    );
    return {
      ...d,
      etag: aggregateEtag({
        tenantId,
        kind: "document",
        id,
        version: String(d.version),
      }),
    };
  };
  const created = await send(olga, "POST", "/api/v1/documents", {
    folderId: team.id,
    title: "Shop",
    kind: "diagram",
    yaml: yaml(1),
    schemaVersion: "1",
    dependencySelections: [],
  });
  assert.equal(created.status, 201, created.body);
  const documentId = created.json.id;
  const LOCK = `/api/v1/documents/${documentId}/lock`;
  const lock = async (who, method = "GET", suffix = "", body) => {
    const response = await send(who, method, `${LOCK}${suffix}`, body);
    if (response.status === 200)
      validateManagedModel("DocumentLock", response.json);
    return response;
  };
  const lockOk = async (who, method, suffix, body) => {
    const response = await lock(who, method, suffix, body);
    assert.equal(response.status, 200, response.body);
    return response.json;
  };
  const saveHttp = async (who, n) => {
    const d = await head(documentId);
    return send(
      who,
      "POST",
      `/api/v1/documents/${documentId}/revisions`,
      {
        expectedRevisionId: d.headRevisionId,
        yaml: yaml(n),
        schemaVersion: "1",
        summary: `Saved by ${who.name}`,
      },
      { "If-Match": d.etag },
    );
  };
  const saveMcp = async (who, n) => {
    const read = await tool(who, "diagram_read", { documentId });
    assert.equal(read.ok, true, read.text);
    return tool(who, "diagram_write", {
      documentId,
      etag: read.value.etag,
      expectedRevisionId: read.value.revision.id,
      yaml: yaml(n),
      schemaVersion: "1",
    });
  };
  const revisionCount = async () =>
    Number(
      (
        await db.query(
          "SELECT count(*) AS n FROM revisions WHERE document_id=$1",
          [documentId],
        )
      ).rows[0].n,
    );
  const lockRow = async () =>
    (
      await db.query(
        "SELECT holder_id, takeover_requested_by FROM editing_locks WHERE document_id=$1",
        [documentId],
      )
    ).rows[0] ?? null;
  const auditRows = async (action) =>
    (
      await db.query(
        "SELECT actor_id, details FROM audit WHERE action=$1 AND resource_id=$2 ORDER BY created_at",
        [action, documentId],
      )
    ).rows;
  // Moves the live lock's heartbeat `seconds` into the past, as a stopped
  // editor leaves it; expires_at stays the heartbeat plus 2 minutes.
  const heartbeatAgo = (seconds) =>
    db.query(
      "UPDATE editing_locks SET acquired_at = now() - make_interval(secs => $2 + 60), heartbeat_at = now() - make_interval(secs => $2), expires_at = now() - make_interval(secs => $2) + make_interval(secs => 120) WHERE document_id=$1",
      [documentId, seconds],
    );

  await t.test(
    "reading: anyone who reads the asset, with presence; nobody else",
    async () => {
      const free = await lockOk(cara);
      assert.equal(free.documentId, documentId);
      assert.equal(free.holder, null);
      assert.equal(free.mine, false);
      assert.equal(free.expiresAt, null);
      assert.equal(free.takeoverRequest, null);
      assert.equal(free.heartbeatSeconds, 20);
      assert.equal(free.expirySeconds, 120);
      assert.deepEqual(
        free.viewers.map((v) => [v.id, v.displayName]),
        [[cara.actor.id, "Cara Third"]],
      );
      assert.equal(
        (await send(cara, "GET", LOCK)).headers["cache-control"],
        "no-store",
      );
      // A viewer seen more than a minute ago is no longer listed.
      await db.query(
        "UPDATE asset_presence SET seen_at = now() - make_interval(secs => 61) WHERE document_id=$1 AND subject_id=$2",
        [documentId, cara.actor.id],
      );
      const later = await lockOk(olga);
      assert.deepEqual(
        later.viewers.map((v) => v.id),
        [olga.actor.id],
      );
      // A non-reader: 404 on every route, and nothing written.
      for (const [method, suffix, body] of [
        ["GET", ""],
        ["POST", ""],
        ["DELETE", ""],
        ["POST", "/takeover-request"],
        ["POST", "/answer", { requestedBy: ada.actor.id, handOver: true }],
        ["POST", "/takeover"],
      ])
        assertError(await lock(otto, method, suffix, body), 404, "not-found");
      // A reader sees only publications (policy), so on this unpublished
      // draft they too get 404 on every route and never learn of a lock. The
      // 403 for a reader of a published document is the last subtest.
      for (const [method, suffix, body] of [
        ["POST", ""],
        ["DELETE", ""],
        ["POST", "/takeover-request"],
        ["POST", "/answer", { requestedBy: ada.actor.id, handOver: true }],
        ["POST", "/takeover"],
      ])
        assertError(await lock(rita, method, suffix, body), 404, "not-found");
      assert.equal(await lockRow(), null);
      const seenBy = (
        await db.query(
          "SELECT subject_id FROM asset_presence WHERE document_id=$1",
          [documentId],
        )
      ).rows.map((r) => r.subject_id);
      assert.ok(!seenBy.includes(otto.actor.id));
      assert.ok(!seenBy.includes(rita.actor.id));
    },
  );

  await t.test(
    "a live lock: B's save (browser or key) is 409 locked naming A; A's saves succeed",
    async () => {
      const held = await lockOk(ada, "POST");
      assert.equal(held.mine, true);
      assert.equal(held.holder.id, ada.actor.id);
      assert.equal(held.holder.displayName, "Ada Holder");
      assert.equal(
        Date.parse(held.expiresAt) - Date.parse(held.heartbeatAt),
        120000,
      );
      // Ben sees the holder; acquiring is refused.
      const seen = await lockOk(ben);
      assert.equal(seen.mine, false);
      assert.equal(seen.holder.id, ada.actor.id);
      assertError(
        await lock(ben, "POST"),
        409,
        "locked",
        lockedBy("Ada Holder"),
      );

      const before = await revisionCount();
      assertError(
        await saveHttp(ben, 2),
        409,
        "locked",
        lockedBy("Ada Holder"),
      );
      const byKey = await saveMcp(ben, 3);
      assert.equal(byKey.ok, false, byKey.text);
      assert.equal(byKey.value.code, "locked");
      assert.equal(byKey.value.error, lockedBy("Ada Holder"));
      assert.match(byKey.value.hint, /hand it over/);
      assert.equal(await revisionCount(), before);

      const mine = await saveHttp(ada, 4);
      assert.equal(mine.status, 201, mine.body);
      const myKey = await saveMcp(ada, 5);
      assert.equal(myKey.ok, true, myKey.text);
      assert.equal(await revisionCount(), before + 2);

      // Ben may neither release nor take over a live lock.
      assertError(
        await lock(ben, "DELETE"),
        409,
        "locked",
        lockedBy("Ada Holder"),
      );
      assertError(
        await lock(ben, "POST", "/takeover"),
        409,
        "locked",
        lockedBy("Ada Holder"),
      );
      assert.equal((await lockRow()).holder_id, ada.actor.id);
    },
  );

  await t.test(
    "a takeover request reaches the holder's heartbeat; keep editing, then hand over",
    async () => {
      const first = (await lockOk(ada)).acquiredAt;
      const asked = await lockOk(ben, "POST", "/takeover-request");
      assert.equal(asked.takeoverRequest.requestedBy.id, ben.actor.id);
      assert.equal(asked.takeoverRequest.requestedBy.displayName, "Ben Second");
      // Only the holder and the requester see it.
      assert.equal((await lockOk(cara)).takeoverRequest, null);
      assertError(await lock(rita), 404, "not-found");
      const beat = await lockOk(ada, "POST");
      assert.equal(beat.takeoverRequest.requestedBy.id, ben.actor.id);
      assert.equal(beat.acquiredAt, first, "a heartbeat keeps acquiredAt");
      // A request on one's own lock is a conflict.
      assertError(
        await lock(ada, "POST", "/takeover-request"),
        409,
        "conflict",
      );
      // Only the live holder answers, and only the pending request.
      assertError(
        await lock(ben, "POST", "/answer", {
          requestedBy: ben.actor.id,
          handOver: true,
        }),
        409,
        "conflict",
      );
      assertError(
        await lock(ada, "POST", "/answer", {
          requestedBy: cara.actor.id,
          handOver: true,
        }),
        409,
        "conflict",
      );
      // Keep editing: the request is cleared, Ada keeps the lock.
      const kept = await lockOk(ada, "POST", "/answer", {
        requestedBy: ben.actor.id,
        handOver: false,
      });
      assert.equal(kept.takeoverRequest, null);
      assert.equal(kept.holder.id, ada.actor.id);
      assertError(
        await lock(ada, "POST", "/answer", {
          requestedBy: ben.actor.id,
          handOver: false,
        }),
        409,
        "conflict",
      );
      assertError(await lock(ben, "POST", "/takeover"), 409, "locked");
      assert.deepEqual(await auditRows("document.lock.handover"), []);

      // Hand over: the lock is Ben's at once; his takeover confirms it.
      await lockOk(ben, "POST", "/takeover-request");
      const handed = await lockOk(ada, "POST", "/answer", {
        requestedBy: ben.actor.id,
        handOver: true,
      });
      assert.equal(handed.holder.id, ben.actor.id);
      assert.equal(handed.mine, false);
      assert.equal(handed.takeoverRequest, null);
      const taken = await lockOk(ben, "POST", "/takeover");
      assert.equal(taken.mine, true);
      assert.deepEqual(
        (await auditRows("document.lock.handover")).map((r) => [
          r.actor_id,
          r.details.toSubjectId,
        ]),
        [[ada.actor.id, ben.actor.id]],
      );
      assert.deepEqual(await auditRows("document.lock.takeover"), []);
      assertError(
        await saveHttp(ada, 6),
        409,
        "locked",
        lockedBy("Ben Second"),
      );
      const bens = await saveHttp(ben, 7);
      assert.equal(bens.status, 201, bens.body);
    },
  );

  await t.test(
    "expiry: a heartbeat 2 minutes ago is free, 100 seconds ago is not",
    async () => {
      await heartbeatAgo(100);
      assert.equal((await lockOk(ada)).holder.id, ben.actor.id);
      assertError(
        await saveHttp(ada, 8),
        409,
        "locked",
        lockedBy("Ben Second"),
      );
      assertError(await lock(ada, "POST", "/takeover"), 409, "locked");

      await heartbeatAgo(120);
      const free = await lockOk(ada);
      assert.equal(free.holder, null);
      assert.equal(free.mine, false);
      const saved = await saveHttp(ada, 9);
      assert.equal(saved.status, 201, saved.body);
      const byKey = await saveMcp(cara, 10);
      assert.equal(byKey.ok, true, byKey.text);
      // Ben's own expired lock is no lock either: a request on it is a conflict.
      assertError(
        await lock(cara, "POST", "/takeover-request"),
        409,
        "conflict",
      );

      // Taking over an expired lock is allowed and audited.
      const taken = await lockOk(ada, "POST", "/takeover");
      assert.equal(taken.mine, true);
      assert.deepEqual(
        (await auditRows("document.lock.takeover")).map((r) => [
          r.actor_id,
          r.details.previousHolderId,
        ]),
        [[ada.actor.id, ben.actor.id]],
      );
      assertError(
        await saveHttp(ben, 11),
        409,
        "locked",
        lockedBy("Ada Holder"),
      );
    },
  );

  await t.test(
    "release: the holder's own lock only; a free lock is already released",
    async () => {
      assertError(await lock(ben, "DELETE"), 409, "locked");
      const released = await send(ada, "DELETE", LOCK);
      assert.equal(released.status, 204, released.body);
      assert.equal(released.headers["cache-control"], "no-store");
      assert.equal(await lockRow(), null);
      assert.equal((await send(ada, "DELETE", LOCK)).status, 204);
      assert.equal((await send(ben, "DELETE", LOCK)).status, 204);
      assert.equal((await lockOk(ben)).holder, null);
      // Nobody holds it: anyone who may write saves.
      const saved = await saveHttp(ben, 12);
      assert.equal(saved.status, 201, saved.body);
      // An expired lock's former holder releasing it removes the row; others leave it.
      await lockOk(cara, "POST");
      await heartbeatAgo(120);
      assert.equal((await send(ben, "DELETE", LOCK)).status, 204);
      assert.equal((await lockRow()).holder_id, cara.actor.id);
      assert.equal((await send(cara, "DELETE", LOCK)).status, 204);
      assert.equal(await lockRow(), null);
    },
  );

  await t.test(
    "two simultaneous acquirers: exactly one holds the lock",
    async () => {
      for (let round = 0; round < 5; round += 1) {
        const [first, second] = await Promise.all([
          lock(ben, "POST"),
          lock(cara, "POST"),
        ]);
        const statuses = [first.status, second.status].sort();
        assert.deepEqual(statuses, [200, 409], `${first.body} ${second.body}`);
        const winner = first.status === 200 ? ben : cara;
        const loser = winner === ben ? second : first;
        assert.equal(loser.json.code, "locked");
        assert.equal(loser.json.error, lockedBy(winner.name));
        assert.equal((await lockRow()).holder_id, winner.actor.id);
        assert.equal((await send(winner, "DELETE", LOCK)).status, 204);
      }
      // Two simultaneous takeovers of an expired lock: one wins too.
      await lockOk(ada, "POST");
      await heartbeatAgo(120);
      const both = await Promise.all([
        lock(ben, "POST", "/takeover"),
        lock(cara, "POST", "/takeover"),
      ]);
      assert.deepEqual(
        both.map((r) => r.status).sort(),
        [200, 409],
        both.map((r) => r.body).join(" "),
      );
      assert.equal((await auditRows("document.lock.takeover")).length, 2);
    },
  );

  await t.test(
    "acquiring another person's expired lock is audited as a takeover; renewing one's own is not",
    async () => {
      await db.query("DELETE FROM editing_locks WHERE document_id=$1", [
        documentId,
      ]);
      const takeovers = (await auditRows("document.lock.takeover")).length;
      await lockOk(ben, "POST");
      await heartbeatAgo(120);
      // Cara's acquire (POST /lock, not /takeover) claims Ben's expired lock.
      const claimed = await lockOk(cara, "POST");
      assert.equal(claimed.mine, true);
      const rows = await auditRows("document.lock.takeover");
      assert.equal(rows.length, takeovers + 1);
      assert.deepEqual(
        [rows.at(-1).actor_id, rows.at(-1).details.previousHolderId],
        [cara.actor.id, ben.actor.id],
      );
      // A heartbeat, and a claim of her own expired lock, write no row.
      await lockOk(cara, "POST");
      await heartbeatAgo(120);
      await lockOk(cara, "POST");
      assert.equal(
        (await auditRows("document.lock.takeover")).length,
        takeovers + 1,
      );
    },
  );

  await t.test(
    "a hand-over to a requester who may no longer edit is a conflict; the lock stays with the holder",
    async () => {
      assert.equal((await lockRow()).holder_id, cara.actor.id);
      const dora = await employee("Dora Fourth");
      await store.transaction(
        (tx) =>
          tx.grants.add({
            folderId: team.id,
            tenantId,
            principalType: "user",
            objectId: dora.actor.objectId,
            role: "contributor",
          }),
        { policyMutation: true },
      );
      const asked = await lockOk(dora, "POST", "/takeover-request");
      assert.equal(asked.takeoverRequest.requestedBy.id, dora.actor.id);
      const handovers = (await auditRows("document.lock.handover")).length;
      // Dora's access ends between her request and the answer.
      await db.query(
        "DELETE FROM folder_grants WHERE folder_id=$1 AND object_id=$2",
        [team.id, dora.actor.objectId],
      );
      assertError(
        await lock(cara, "POST", "/answer", {
          requestedBy: dora.actor.id,
          handOver: true,
        }),
        409,
        "conflict",
      );
      assert.deepEqual(await lockRow(), {
        holder_id: cara.actor.id,
        takeover_requested_by: dora.actor.id,
      });
      assert.equal(
        (await auditRows("document.lock.handover")).length,
        handovers,
      );
      const mine = await lockOk(cara);
      assert.equal(mine.mine, true);
      // Keep editing still clears the request; a requester who may still
      // edit is handed the lock.
      await lockOk(cara, "POST", "/answer", {
        requestedBy: dora.actor.id,
        handOver: false,
      });
      await lockOk(ben, "POST", "/takeover-request");
      const handed = await lockOk(cara, "POST", "/answer", {
        requestedBy: ben.actor.id,
        handOver: true,
      });
      assert.equal(handed.holder.id, ben.actor.id);
      assert.equal(
        (await auditRows("document.lock.handover")).length,
        handovers + 1,
      );
    },
  );

  await t.test(
    "a hand-over to a requester whose only write access is a group grant moves the lock",
    async () => {
      assert.equal((await lockRow()).holder_id, ben.actor.id);
      const group = randomUUID();
      const gus = await employee("Gus Group", { groupIds: [group] });
      await store.transaction(
        (tx) =>
          tx.grants.add({
            folderId: team.id,
            tenantId,
            principalType: "group",
            objectId: group,
            role: "contributor",
          }),
        { policyMutation: true },
      );
      const asked = await lockOk(gus, "POST", "/takeover-request");
      assert.equal(asked.takeoverRequest.requestedBy.id, gus.actor.id);
      const handovers = await auditRows("document.lock.handover");
      const handed = await lockOk(ben, "POST", "/answer", {
        requestedBy: gus.actor.id,
        handOver: true,
      });
      assert.equal(handed.holder.id, gus.actor.id);
      assert.equal(handed.mine, false);
      assert.deepEqual(await lockRow(), {
        holder_id: gus.actor.id,
        takeover_requested_by: null,
      });
      const after = await auditRows("document.lock.handover");
      assert.equal(after.length, handovers.length + 1);
      assert.deepEqual(
        [after.at(-1).actor_id, after.at(-1).details.toSubjectId],
        [ben.actor.id, gus.actor.id],
      );
      assert.equal((await lockOk(gus)).mine, true);
      assert.equal((await lock(gus, "DELETE")).status, 204);
      await db.query(
        "DELETE FROM folder_grants WHERE folder_id=$1 AND object_id=$2",
        [team.id, group],
      );
    },
  );

  await t.test(
    "in the Public area an administrator receives the hand-over",
    async () => {
      const ina = await employee("Ina Admin", { groupIds: [adminGroup] }),
        jon = await employee("Jon Admin", { groupIds: [adminGroup] });
      const folders = createFolderServices({
        store,
        tenantId,
        clock: Date.now,
        directory,
        administratorEvidence,
      });
      const area = await folders.ensurePublicArea({
        actor: ina.actor,
        requestId: randomUUID(),
      });
      const made = await send(ina, "POST", "/api/v1/documents", {
        folderId: area.children["public-assets"].id,
        title: "Public shop",
        kind: "diagram",
        yaml: yaml(1),
        schemaVersion: "1",
        dependencySelections: [],
      });
      assert.equal(made.status, 201, made.body);
      const AT = `/api/v1/documents/${made.json.id}/lock`;
      const ok = async (who, suffix, body) => {
        const response = await send(who, "POST", `${AT}${suffix}`, body);
        assert.equal(response.status, 200, response.body);
        validateManagedModel("DocumentLock", response.json);
        return response.json;
      };
      assert.equal((await ok(ina, "")).mine, true);
      // Jon holds no grant there. While an administrator group is
      // configured the recheck never inspects his membership (it is not
      // stored): anyone in Public who is not suspended is let through.
      await ok(jon, "/takeover-request");
      const handed = await ok(ina, "/answer", {
        requestedBy: jon.actor.id,
        handOver: true,
      });
      assert.equal(handed.holder.id, jon.actor.id);
      assert.equal((await send(jon, "DELETE", AT)).status, 204);

      // Production today: no administrator group configured, so only an
      // Atlas administrator grant makes an administrator. Lock services
      // without the group seam: Kim (an Atlas administrator, no grant there)
      // receives the hand-over; Leo (neither co-owner nor administrator) is
      // refused with conflict and the lock stays with Kim.
      const plain = createLockServices({ store, tenantId, clock: Date.now });
      const kim = await employee("Kim Grant"),
        leo = await employee("Leo Nobody");
      // A fixture edit, so the protective triggers are skipped for it.
      await db.query("BEGIN");
      await db.query("SET LOCAL session_replication_role = replica");
      await db.query(
        "UPDATE subjects SET atlas_administrator=true WHERE id = ANY($1::uuid[])",
        [[ina.actor.id, kim.actor.id]],
      );
      await db.query("COMMIT");
      const documentId = made.json.id;
      await plain.acquire({
        actor: ina.actor,
        documentId,
        requestId: randomUUID(),
      });
      await plain.requestTakeover({ actor: kim.actor, documentId });
      const toKim = await plain.answer({
        actor: ina.actor,
        documentId,
        requestedBy: kim.actor.id,
        handOver: true,
        requestId: randomUUID(),
      });
      assert.equal(toKim.holder.id, kim.actor.id);
      // Leo may not write here, so he cannot ask; his request is a fixture.
      await db.query(
        "UPDATE editing_locks SET takeover_requested_by=$2, takeover_requested_at=now() WHERE document_id=$1",
        [documentId, leo.actor.id],
      );
      await assert.rejects(
        plain.answer({
          actor: kim.actor,
          documentId,
          requestedBy: leo.actor.id,
          handOver: true,
          requestId: randomUUID(),
        }),
        (error) => error instanceof StoreError && error.code === "conflict",
      );
      assert.deepEqual(
        (
          await db.query(
            "SELECT holder_id, takeover_requested_by FROM editing_locks WHERE document_id=$1",
            [documentId],
          )
        ).rows[0],
        { holder_id: kim.actor.id, takeover_requested_by: leo.actor.id },
      );
      await plain.release({ actor: kim.actor, documentId });
    },
  );

  await t.test(
    "a reader of a shared folder in someone's Personal area gets the empty lock view; editors see them",
    async () => {
      const home = await send(olga, "GET", "/api/v1/personal");
      assert.equal(home.status, 200, home.body);
      const shared = await store.transaction(
        async (tx) => {
          const created = await tx.folders.create({
            audit: {
              actorId: olga.actor.id,
              action: "locks.fixture",
              requestId: randomUUID(),
            },
            parentId: home.json.root.id,
            name: "Shared plans",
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
      const made = await send(olga, "POST", "/api/v1/documents", {
        folderId: shared.id,
        title: "Personal shop",
        kind: "diagram",
        yaml: yaml(1),
        schemaVersion: "1",
        dependencySelections: [],
      });
      assert.equal(made.status, 201, made.body);
      const id = made.json.id;
      const AT = `/api/v1/documents/${id}/lock`;
      assert.equal((await send(ada, "POST", AT)).status, 200);
      assert.equal(
        (await send(olga, "POST", `${AT}/takeover-request`)).status,
        200,
      );
      // A 200 at all: Rita reads the unpublished draft (a Personal-area
      // reader, owner decision 2026-10-24); anyone else would get 404.
      const empty = await send(rita, "GET", AT);
      assert.equal(empty.status, 200, empty.body);
      validateManagedModel("DocumentLock", empty.json);
      assert.deepEqual(empty.json, {
        documentId: id,
        holder: null,
        mine: false,
        acquiredAt: null,
        heartbeatAt: null,
        expiresAt: null,
        takeoverRequest: null,
        viewers: [],
        heartbeatSeconds: 20,
        expirySeconds: 120,
      });
      assertError(await send(rita, "POST", AT), 403, "forbidden");
      const editor = await send(ada, "GET", AT);
      assert.equal(editor.status, 200, editor.body);
      assert.equal(editor.json.holder.id, ada.actor.id);
      assert.equal(editor.json.takeoverRequest.requestedBy.id, olga.actor.id);
      assert.ok(editor.json.viewers.some((v) => v.id === rita.actor.id));
      assert.equal((await send(ada, "DELETE", AT)).status, 204);
    },
  );

  await t.test(
    "a save and an acquire by another person serialize on the document row",
    async () => {
      // An expired lock of Cara's, and Ben seen before: the acquire updates
      // both rows in place, so no foreign-key check on a new row locks the
      // document for it. Only the acquire's own row lock makes it wait.
      await db.query("DELETE FROM editing_locks WHERE document_id=$1", [
        documentId,
      ]);
      await db.query(
        "INSERT INTO editing_locks(document_id, holder_id, acquired_at, heartbeat_at, expires_at) VALUES ($1, $2, now() - make_interval(secs => 300), now() - make_interval(secs => 180), now() - make_interval(secs => 60))",
        [documentId, cara.actor.id],
      );
      assert.equal(
        (
          await db.query(
            "SELECT count(*)::int AS n FROM asset_presence WHERE document_id=$1 AND subject_id=$2",
            [documentId, ben.actor.id],
          )
        ).rows[0].n,
        1,
      );
      // Whether another backend of this database waits on a row lock; stops
      // early once `done()` says the awaited call has already finished.
      const lockWait = async (done) => {
        for (let i = 0; i < 200 && !done(); i += 1) {
          const { rows } = await db.query(
            "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'",
          );
          if (rows[0].n > 0) return true;
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
        return false;
      };
      const holder = new pg.Client({ connectionString: url });
      await holder.connect();
      try {
        // 1. A save holds the row FOR UPDATE from its lock check (which
        // passed: no lock) to its commit, as repositories/content.mjs append
        // does. Ben's acquire waits for that commit instead of slipping in.
        await holder.query("BEGIN");
        await holder.query("SELECT id FROM documents WHERE id=$1 FOR UPDATE", [
          documentId,
        ]);
        let settled = false;
        const acquiring = lock(ben, "POST").finally(() => {
          settled = true;
        });
        const waited = await lockWait(() => settled);
        assert.equal(
          settled,
          false,
          "the acquire committed while a save held the document row",
        );
        assert.equal(waited, true);
        await holder.query("COMMIT");
        assert.equal((await acquiring).status, 200);
        assert.equal((await lockRow()).holder_id, ben.actor.id);

        // 2. An acquire holds the row (Cara's, uncommitted): Ben's save
        // waits, then its lock check reads Cara's committed lock.
        await db.query("DELETE FROM editing_locks WHERE document_id=$1", [
          documentId,
        ]);
        const before = await revisionCount();
        await holder.query("BEGIN");
        await holder.query("SELECT id FROM documents WHERE id=$1 FOR SHARE", [
          documentId,
        ]);
        let saveSettled = false;
        const saving = saveHttp(ben, 60).finally(() => {
          saveSettled = true;
        });
        assert.equal(await lockWait(() => saveSettled), true);
        assert.equal(saveSettled, false);
        await holder.query(
          "INSERT INTO editing_locks(document_id, holder_id, acquired_at, heartbeat_at, expires_at) VALUES ($1, $2, now(), now(), now() + make_interval(secs => 120))",
          [documentId, cara.actor.id],
        );
        await holder.query("COMMIT");
        assertError(await saving, 409, "locked", lockedBy(cara.name));
        assert.equal(await revisionCount(), before);
      } finally {
        await holder.query("ROLLBACK").catch(() => {});
        await holder.end();
      }
    },
  );

  await t.test(
    "directory-outage grace: the lock still reads, without presence; changing it is 503",
    async () => {
      assert.equal((await lockRow()).holder_id, cara.actor.id);
      const presence = async () =>
        (
          await db.query(
            "SELECT count(*)::int AS n FROM asset_presence WHERE document_id=$1 AND subject_id=$2",
            [documentId, ben.actor.id],
          )
        ).rows[0].n;
      await db.query(
        "DELETE FROM asset_presence WHERE document_id=$1 AND subject_id=$2",
        [documentId, ben.actor.id],
      );
      bySession.set(ben.token, {
        ...ben.actor,
        writableUntil: Date.now() - 1,
      });
      try {
        const read = await lockOk(ben);
        assert.equal(read.holder.id, cara.actor.id);
        assert.equal(read.mine, false);
        assert.ok(!read.viewers.some((v) => v.id === ben.actor.id));
        assert.equal(await presence(), 0);
        assertError(await lock(ben, "POST"), 503, "session-read-only");
        assert.equal((await lockRow()).holder_id, cara.actor.id);
      } finally {
        bySession.set(ben.token, ben.actor);
      }
      // Out of grace, the same read records presence again.
      await lockOk(ben);
      assert.equal(await presence(), 1);
    },
  );

  await t.test(
    "a reader of a published document reads the lock; changing it is 403",
    async () => {
      // A document of its own, so the earlier steps keep their unpublished one.
      const made = await send(ada, "POST", "/api/v1/documents", {
        folderId: team.id,
        title: "Published shop",
        kind: "diagram",
        yaml: yaml(1),
        schemaVersion: "1",
        dependencySelections: [],
      });
      assert.equal(made.status, 201, made.body);
      const id = made.json.id;
      const review = createReviewServices({
        store,
        tenantId,
        clock: Date.now,
        ...compatibility,
      });
      const { head_revision_id: head } = (
        await db.query("SELECT head_revision_id FROM documents WHERE id=$1", [
          id,
        ])
      ).rows[0];
      const proposal = await review.submit({
        actor: ada.actor,
        input: {
          targetDocumentId: id,
          submittedDocumentId: id,
          submittedRevisionId: head,
          expectedPublicationId: null,
          summary: "Share it.",
        },
        requestId: randomUUID(),
      });
      await review.approve({
        actor: olga.actor,
        proposalId: proposal.id,
        input: {
          expectedPublicationId: null,
          submittedRevisionId: head,
          comment: "Approved.",
        },
        ifMatch: (
          await review.proposal({ actor: olga.actor, proposalId: proposal.id })
        ).etag,
        idempotencyKey: randomUUID(),
        requestId: randomUUID(),
      });
      assert.ok(
        (
          await db.query("SELECT publication_id FROM documents WHERE id=$1", [
            id,
          ])
        ).rows[0].publication_id,
      );
      const PUBLISHED = `/api/v1/documents/${id}/lock`;
      const read = await send(rita, "GET", PUBLISHED);
      assert.equal(read.status, 200, read.body);
      validateManagedModel("DocumentLock", read.json);
      assert.equal(read.json.holder, null);
      for (const [method, suffix, body] of [
        ["POST", ""],
        ["DELETE", ""],
        ["POST", "/takeover-request"],
        ["POST", "/answer", { requestedBy: ada.actor.id, handOver: true }],
        ["POST", "/takeover"],
      ])
        assertError(
          await send(rita, method, `${PUBLISHED}${suffix}`, body),
          403,
          "forbidden",
        );
      assert.equal(
        (
          await db.query(
            "SELECT count(*)::int AS n FROM editing_locks WHERE document_id=$1",
            [id],
          )
        ).rows[0].n,
        0,
      );

      // Owner decision 2026-10-25 "Editors only": while Ada holds the lock
      // with Ben's request pending, Rita (a reader of the publication only)
      // gets the same shape with no holder, request or viewers; her poll is
      // still recorded, and the editors see her among the viewers.
      await send(ada, "POST", PUBLISHED);
      await send(ben, "POST", `${PUBLISHED}/takeover-request`);
      const empty = await send(rita, "GET", PUBLISHED);
      assert.equal(empty.status, 200, empty.body);
      validateManagedModel("DocumentLock", empty.json);
      assert.deepEqual(empty.json, {
        documentId: id,
        holder: null,
        mine: false,
        acquiredAt: null,
        heartbeatAt: null,
        expiresAt: null,
        takeoverRequest: null,
        viewers: [],
        heartbeatSeconds: 20,
        expirySeconds: 120,
      });
      const editor = await send(ada, "GET", PUBLISHED);
      assert.equal(editor.status, 200, editor.body);
      assert.equal(editor.json.holder.id, ada.actor.id);
      assert.equal(editor.json.takeoverRequest.requestedBy.id, ben.actor.id);
      assert.ok(editor.json.viewers.some((v) => v.id === rita.actor.id));
      const other = await send(cara, "GET", PUBLISHED);
      assert.equal(other.json.holder.id, ada.actor.id);
      assert.ok(other.json.viewers.some((v) => v.id === rita.actor.id));
      assert.equal((await send(ada, "DELETE", PUBLISHED)).status, 204);
    },
  );
});

test("DG-204 before migration 043: saves still work and the lock routes are 503", async (t) => {
  const engine = await contentEngine();
  const { url, db, open } = await database(t, "locks_old");
  const prefixDirectory = await mkdtemp(join(tmpdir(), "atlas-locks-prefix-"));
  t.after(() => rm(prefixDirectory, { recursive: true, force: true }));
  const position = MIGRATION_FILES.indexOf("043-editing-locks.sql");
  assert.equal(position, 42);
  const BEFORE = MIGRATION_FILES.slice(0, position);
  const migrations = new URL(
    "../../server/managed/migrations/",
    import.meta.url,
  );
  for (const file of BEFORE)
    await writeFile(
      join(prefixDirectory, file),
      await readFile(new URL(file, migrations)),
    );
  assert.deepEqual(
    await migrateManaged({
      connectionString: url,
      ssl: false,
      directory: prefixDirectory,
    }),
    prefixMigration(BEFORE),
  );
  await db.connect();
  assert.equal(
    (await db.query("SELECT to_regclass('public.editing_locks') AS t")).rows[0]
      .t,
    null,
  );
  const store = open();
  const { employee } = people(store);
  const pat = await employee("Pat");
  const desk = await store.transaction(
    async (tx) => {
      const f = await tx.folders.create({
        name: "Desk",
        ownerIds: [pat.actor.id],
        accessMode: "restricted",
        audit: { actorId: pat.actor.id, action: "fixture", requestId: "r" },
      });
      await tx.grants.add({
        folderId: f.id,
        tenantId,
        principalType: "user",
        objectId: pat.actor.objectId,
        role: "folder-owner",
      });
      return f;
    },
    { policyMutation: true },
  );
  const settings = {
    store,
    tenantId,
    clock: Date.now,
    contentCompatibility: createContentCompatibility({
      loadEngine: () => engine,
    }),
    catalogCompatibility: createCatalogCompatibility({
      loadEngine: () => engine,
    }),
  };
  const content = createContentServices(settings);
  const locks = createLockServices(settings);
  const shop = (
    await content.create({
      actor: pat.actor,
      input: {
        folderId: desk.id,
        title: "Shop",
        kind: "diagram",
        yaml: yaml(1),
        schemaVersion: "1",
        dependencySelections: [],
      },
      requestId: randomUUID(),
    })
  ).value;
  const row = async () =>
    (
      await db.query(
        "SELECT head_revision_id, version FROM documents WHERE id=$1",
        [shop.id],
      )
    ).rows[0];
  const before = await row();
  const saved = await content.save({
    actor: pat.actor,
    input: {
      expectedRevisionId: before.head_revision_id,
      yaml: yaml(2),
      schemaVersion: "1",
      summary: "Saved",
      reviewBasePublicationId: null,
    },
    documentId: shop.id,
    ifMatch: aggregateEtag({
      tenantId,
      kind: "document",
      id: shop.id,
      version: before.version,
    }),
    requestId: randomUUID(),
  });
  assert.equal((await row()).head_revision_id, saved.value.id);

  for (const [name, input] of [
    ["get", {}],
    ["acquire", { requestId: randomUUID() }],
    ["release", {}],
    ["requestTakeover", {}],
    [
      "answer",
      { requestedBy: randomUUID(), handOver: true, requestId: randomUUID() },
    ],
    ["takeover", { requestId: randomUUID() }],
  ]) {
    const error = await locks[name]({
      actor: pat.actor,
      documentId: shop.id,
      ...input,
    }).then(
      () => assert.fail(`${name} should be refused`),
      (e) => e,
    );
    assert.equal(error.code, "store-unavailable", name);
    assert.equal(publicError(lockError(error)).status, 503, name);
  }
});
