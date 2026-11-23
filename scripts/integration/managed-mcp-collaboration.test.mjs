/**
 * DG-335: the lock, thread and inbox MCP facades against the HTTP routes on
 * PostgreSQL, through the real composition. For every verb the allowed call
 * gives what the route gives, and every refusal of the route (400, 403, 404,
 * 409 locked, conflict, suggestion-stale) is the same code and message over
 * MCP, with the same state left behind. An accepted suggestion through MCP is
 * a revision of kind mcp; through the browser route, edit. The inbox facade
 * runs on a real personal API key: the person's own entries, as the browser
 * session reads them; another person's entry is the route's not-found.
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
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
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

/** The managed app over `dependencies`, as managed-component-source serves it. */
async function serveApp(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-mcp-collab-db-"));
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
      join(tmpdir(), "atlas-managed-mcp-collab-engine-"),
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
        name: "collaboration test",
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
test("DG-335 lock and thread facades match the HTTP routes", async (t) => {
  const engine = await contentEngine();
  const { url, db, open } = await database(t, "mcpcollab");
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
  // A restricted folder in Olga's Personal area: its reader Rita reads the
  // unpublished drafts (owner decision 2026-10-24), so her refusals are the
  // write and resolve checks, not a missing document.
  const home = await send(olga, "GET", "/api/v1/personal");
  assert.equal(home.status, 200, home.body);
  const desk = await store.transaction(
    async (tx) => {
      const created = await tx.folders.create({
        audit: {
          actorId: olga.actor.id,
          action: "mcp-collaboration.fixture",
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
        [ben, "contributor"],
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
  const L = (id) => `/api/v1/documents/${id}/lock`;
  const C = (id, suffix) => `/api/v1/comments/${id}/${suffix}`;
  const createDoc = async (title, kind, text) => {
    const r = await send(olga, "POST", "/api/v1/documents", {
      folderId: desk.id,
      title,
      kind,
      yaml: text,
      schemaVersion: "1",
      dependencySelections: [],
    });
    assert.equal(r.status, 201, r.body);
    return r.json.id;
  };
  const STATUS = {
    "invalid-request": 400,
    forbidden: 403,
    "not-found": 404,
    conflict: 409,
    locked: 409,
    "suggestion-stale": 409,
  };
  /**
   * The HTTP route and the MCP verb, on the same state, refuse with the same
   * status-derived code and the same message.
   */
  async function sameRefusal(label, http, mcp, code) {
    const h = await http();
    const m = await mcp();
    assert.equal(h.status, STATUS[code], `${label} over HTTP: ${h.body}`);
    assert.equal(h.json.code, code, `${label} over HTTP`);
    assert.equal(m.ok, false, `${label} over MCP: ${m.text}`);
    assert.equal(m.value.code, code, `${label} over MCP`);
    assert.equal(m.value.error, h.json.error, `${label}: same message`);
    return h;
  }
  const lockHttp = {
    get: (who, id) => send(who, "GET", L(id)),
    acquire: (who, id) => send(who, "POST", L(id)),
    release: (who, id) => send(who, "DELETE", L(id)),
    "request-takeover": (who, id) =>
      send(who, "POST", `${L(id)}/takeover-request`),
    answer: (who, id, extra) => send(who, "POST", `${L(id)}/answer`, extra),
    "take-over": (who, id) => send(who, "POST", `${L(id)}/takeover`),
  };
  const lockMcp = (who, verb, id, extra = {}) =>
    tool(who, "lock", { verb, documentId: id, ...extra });
  const lockParity = (label, who, verb, id, code, extra = {}) =>
    sameRefusal(
      label,
      () => lockHttp[verb](who, id, extra),
      () => lockMcp(who, verb, id, extra),
      code,
    );
  const mcpLock = (m) => {
    assert.equal(m.ok, true, m.text);
    const { verb: _verb, ...lock } = m.value;
    validateManagedModel("DocumentLock", lock);
    return lock;
  };
  const lockHolder = async (id) =>
    (
      await db.query(
        "SELECT holder_id, takeover_requested_by FROM editing_locks WHERE document_id=$1",
        [id],
      )
    ).rows[0] ?? null;

  const D = await createDoc("Shop", "diagram", yaml(1));

  await t.test(
    "lock get: a reader sees what HTTP shows; a non-reader is not-found",
    async () => {
      const h = await lockHttp.get(rita, D);
      assert.equal(h.status, 200, h.body);
      const m = mcpLock(await lockMcp(rita, "get", D));
      for (const key of [
        "documentId",
        "holder",
        "mine",
        "expiresAt",
        "takeoverRequest",
      ])
        assert.deepEqual(m[key], h.json[key], key);
      await lockParity("get by a non-reader", otto, "get", D, "not-found");
    },
  );

  await t.test(
    "lock writes: a reader is forbidden and a non-reader not-found on every verb",
    async () => {
      const answer = { requestedBy: ben.actor.id, handOver: true };
      for (const verb of [
        "acquire",
        "release",
        "request-takeover",
        "answer",
        "take-over",
      ]) {
        const extra = verb === "answer" ? answer : {};
        await lockParity(
          `${verb} by a reader`,
          rita,
          verb,
          D,
          "forbidden",
          extra,
        );
        await lockParity(
          `${verb} by a non-reader`,
          otto,
          verb,
          D,
          "not-found",
          extra,
        );
      }
      assert.equal(await lockHolder(D), null);
    },
  );

  await t.test(
    "lock: acquire, request, answer, take over and release as over HTTP; holder refusals match",
    async () => {
      const mine = mcpLock(await lockMcp(ada, "acquire", D));
      assert.equal(mine.holder.id, ada.actor.id);
      assert.equal(mine.mine, true);
      const seen = await lockHttp.get(ada, D);
      assert.equal(seen.json.holder.id, ada.actor.id);
      assert.equal(seen.json.expiresAt, mine.expiresAt);
      for (const verb of ["acquire", "release", "take-over"]) {
        const h = await lockParity(
          `${verb} of Ada's live lock`,
          ben,
          verb,
          D,
          "locked",
        );
        assert.equal(h.json.error, lockedBy("Ada Holder"));
      }
      await lockParity(
        "request-takeover of one's own lock",
        ada,
        "request-takeover",
        D,
        "conflict",
      );
      await lockParity("answer by a non-holder", ben, "answer", D, "conflict", {
        requestedBy: ada.actor.id,
        handOver: true,
      });
      assert.equal((await lockHolder(D)).holder_id, ada.actor.id);

      const asked = mcpLock(await lockMcp(ben, "request-takeover", D));
      assert.equal(asked.holder.id, ada.actor.id);
      const holderView = await lockHttp.get(ada, D);
      assert.equal(
        holderView.json.takeoverRequest.requestedBy.id,
        ben.actor.id,
      );
      const kept = mcpLock(
        await lockMcp(ada, "answer", D, {
          requestedBy: ben.actor.id,
          handOver: false,
        }),
      );
      assert.equal(kept.holder.id, ada.actor.id);
      assert.equal(kept.takeoverRequest, null);
      mcpLock(await lockMcp(ben, "request-takeover", D));
      const moved = mcpLock(
        await lockMcp(ada, "answer", D, {
          requestedBy: ben.actor.id,
          handOver: true,
        }),
      );
      assert.equal(moved.holder.id, ben.actor.id);
      const took = mcpLock(await lockMcp(ben, "take-over", D));
      assert.equal(took.mine, true);
      const released = await lockMcp(ben, "release", D);
      assert.deepEqual(released.value, {
        verb: "release",
        documentId: D,
        released: true,
      });
      assert.equal((await lockHttp.get(ben, D)).json.holder, null);
      assert.equal((await lockHttp.acquire(ada, D)).status, 200);
      assert.equal((await lockHttp.release(ada, D)).status, 204);
    },
  );

  const MARKDOWN = [
    "# Regions {#regions}",
    "",
    "We serve four regions from one hub. The office stays.",
    "",
  ].join("\n");
  const M = await createDoc("Plan", "doc", MARKDOWN);
  const suggest = async (quote, replacement) => {
    const r = await send(ada, "POST", `/api/v1/documents/${M}/comments`, {
      anchor: { kind: "text", blockId: "regions", quote },
      body: "Suggested change.",
      mode: "suggestion",
      patch: { replacement },
    });
    assert.equal(r.status, 201, r.body);
    return r.json.thread.id;
  };
  const threadHttp = {
    accept: (who, id) => send(who, "POST", C(id, "accept")),
    reject: (who, id, extra) => send(who, "POST", C(id, "reject"), extra),
    "mark-read": (who, id) => send(who, "POST", C(id, "read")),
    mute: (who, id, extra) => send(who, "POST", C(id, "mute"), extra),
  };
  const threadMcp = (who, verb, id, extra = {}) =>
    tool(who, "thread", { verb, threadId: id, ...extra });
  const threadParity = (label, who, verb, id, code, extra = {}) =>
    sameRefusal(
      label,
      () => threadHttp[verb](who, id, extra),
      () => threadMcp(who, verb, id, extra),
      code,
    );
  const threadRow = async (id) =>
    (
      await db.query(
        "SELECT status, resolved_note, resolved_revision_id FROM comment_threads WHERE id=$1",
        [id],
      )
    ).rows[0];
  const kindOf = async (revisionId) =>
    (
      await db.query("SELECT revision_kind FROM revisions WHERE id=$1", [
        revisionId,
      ])
    ).rows[0].revision_kind;
  const headOf = async () => (await head(M)).headRevisionId;

  const s1 = await suggest("four regions", "five regions");
  const s2 = await suggest("one hub", "two hubs");

  await t.test("accept and reject refusals match HTTP", async () => {
    const before = await headOf();
    // Rita reads the draft, so the accept passes its read checks and the
    // draft save refuses her write: 404, as the browser route answers. (The
    // 403 for a thread on a publication without draft access is the test
    // "accept by a reader without draft access" below.)
    await threadParity("accept by a reader", rita, "accept", s1, "not-found");
    await threadParity(
      "accept by a non-reader",
      otto,
      "accept",
      s1,
      "not-found",
    );
    await threadParity("reject by a reader", rita, "reject", s1, "forbidden");
    await threadParity(
      "reject by a non-reader",
      otto,
      "reject",
      s1,
      "not-found",
    );
    const plain = await send(ada, "POST", `/api/v1/documents/${M}/comments`, {
      anchor: { kind: "block", blockId: "regions" },
      body: "A plain comment.",
    });
    assert.equal(plain.status, 201, plain.body);
    await threadParity(
      "accept of a plain comment",
      olga,
      "accept",
      plain.json.thread.id,
      "invalid-request",
    );
    assert.equal((await lockHttp.acquire(ben, M)).status, 200);
    await threadParity(
      "accept under another person's lock",
      olga,
      "accept",
      s1,
      "locked",
    );
    assert.equal((await lockHttp.release(ben, M)).status, 204);
    const d = await head(M);
    const saved = await send(
      olga,
      "POST",
      `/api/v1/documents/${M}/revisions`,
      {
        expectedRevisionId: d.headRevisionId,
        yaml: MARKDOWN.replace("from one hub", "from a single hub"),
        schemaVersion: "1",
        summary: "Edit",
      },
      { "If-Match": d.etag },
    );
    assert.ok([200, 201].includes(saved.status), saved.body);
    const edited = await headOf();
    assert.notEqual(edited, before);
    await threadParity(
      "accept of a stale suggestion",
      olga,
      "accept",
      s2,
      "suggestion-stale",
    );
    assert.equal(await headOf(), edited);
    assert.equal((await threadRow(s1)).status, "open");
    assert.equal((await threadRow(s2)).status, "open");

    const accepted = await threadHttp.accept(olga, s1);
    assert.equal(accepted.status, 200, accepted.body);
    await threadParity(
      "accept of a resolved suggestion",
      olga,
      "accept",
      s1,
      "conflict",
    );
    await threadParity(
      "reject of a resolved suggestion",
      olga,
      "reject",
      s1,
      "conflict",
    );
    assert.equal(await kindOf(accepted.json.revisionId), "edit");
  });

  await t.test(
    "accept and reject succeed as over HTTP; an MCP accept is an mcp revision",
    async () => {
      const s3 = await suggest("The office", "The head office");
      const m = await threadMcp(olga, "accept", s3);
      assert.equal(m.ok, true, m.text);
      assert.equal(m.value.verb, "accept");
      assert.equal(m.value.thread.status, "resolved");
      assert.equal(m.value.revisionId, await headOf());
      assert.equal(await kindOf(m.value.revisionId), "mcp");
      assert.equal(
        (await threadRow(s3)).resolved_revision_id,
        m.value.revisionId,
      );
      const text = (
        await db.query(
          "SELECT convert_from(source_bytes, 'UTF8') AS t FROM revisions WHERE id=$1",
          [m.value.revisionId],
        )
      ).rows[0].t;
      assert.match(
        text,
        /five regions from a single hub\. The head office stays\./,
      );

      const s4 = await suggest("single hub", "shared hub");
      const s5 = await suggest("stays", "remains");
      const byHttp = await threadHttp.reject(ada, s4, { note: "Keep it." });
      assert.equal(byHttp.status, 200, byHttp.body);
      const byMcp = await threadMcp(ada, "reject", s5, { note: "Keep it." });
      assert.equal(byMcp.ok, true, byMcp.text);
      assert.equal(byMcp.value.thread.status, byHttp.json.thread.status);
      for (const id of [s4, s5]) {
        const row = await threadRow(id);
        assert.equal(row.status, "resolved");
        assert.equal(row.resolved_note, "Keep it.");
      }
      assert.equal(await headOf(), m.value.revisionId);
    },
  );

  await t.test(
    "mark-read and mute: the person's own state as over HTTP; a non-reader is not-found",
    async () => {
      const h = await threadHttp["mark-read"](rita, s1);
      assert.equal(h.status, 200, h.body);
      const m = await threadMcp(rita, "mark-read", s2);
      assert.equal(m.ok, true, m.text);
      assert.equal(m.value.threadId, s2);
      assert.equal(typeof m.value.lastReadAt, "string");
      assert.equal(typeof h.json.lastReadAt, "string");
      assert.equal(m.value.muted, h.json.muted);
      const hm = await threadHttp.mute(rita, s1, { muted: true });
      assert.equal(hm.status, 200, hm.body);
      const mm = await threadMcp(rita, "mute", s2, { muted: true });
      assert.equal(mm.ok, true, mm.text);
      assert.equal(mm.value.muted, true);
      assert.equal(hm.json.muted, true);
      const unmuted = await threadMcp(rita, "mute", s2, { muted: false });
      assert.equal(unmuted.value.muted, false);
      await threadParity(
        "mark-read by a non-reader",
        otto,
        "mark-read",
        s1,
        "not-found",
      );
      await threadParity(
        "mute by a non-reader",
        otto,
        "mute",
        s1,
        "not-found",
        { muted: true },
      );
    },
  );
  await t.test(
    "accept by a reader without draft access is forbidden, as over HTTP",
    async () => {
      // A top-level restricted folder: its reader Rita reads the publication
      // only (no draft access), so the accept is refused 403 before any save.
      const review = createReviewServices({
        store,
        tenantId,
        clock: Date.now,
        administratorEvidence,
        ...compatibility,
      });
      const hall = await store.transaction(
        async (tx) => {
          const created = await tx.folders.create({
            audit: {
              actorId: olga.actor.id,
              action: "mcp-collaboration.fixture",
              requestId: randomUUID(),
            },
            name: "Published plans",
            ownerIds: [olga.actor.id, ada.actor.id],
            accessMode: "restricted",
          });
          for (const [who, role] of [
            [olga, "folder-owner"],
            [ada, "folder-owner"],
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
        folderId: hall.id,
        title: "Charter",
        kind: "doc",
        yaml: MARKDOWN,
        schemaVersion: "1",
        dependencySelections: [],
      });
      assert.equal(made.status, 201, made.body);
      const P = made.json.id;
      const draft = await head(P);
      const proposal = await review.submit({
        actor: olga.actor,
        input: {
          targetDocumentId: P,
          submittedDocumentId: P,
          submittedRevisionId: draft.headRevisionId,
          expectedPublicationId: null,
          summary: "Share it.",
        },
        requestId: randomUUID(),
      });
      await review.approve({
        actor: ada.actor,
        proposalId: proposal.id,
        input: {
          expectedPublicationId: null,
          submittedRevisionId: draft.headRevisionId,
          comment: "Approved.",
        },
        ifMatch: (
          await review.proposal({ actor: ada.actor, proposalId: proposal.id })
        ).etag,
        idempotencyKey: randomUUID(),
        requestId: randomUUID(),
      });
      const created = await send(
        rita,
        "POST",
        `/api/v1/documents/${P}/comments`,
        {
          anchor: { kind: "text", blockId: "regions", quote: "four regions" },
          body: "Suggested change.",
          mode: "suggestion",
          patch: { replacement: "five regions" },
        },
      );
      assert.equal(created.status, 201, created.body);
      const id = created.json.thread.id;
      const before = await head(P);
      const published = await db.query(
        "SELECT publication_id FROM documents WHERE id=$1",
        [P],
      );
      assert.notEqual(published.rows[0].publication_id, null);
      await threadParity(
        "accept by a reader without draft access",
        rita,
        "accept",
        id,
        "forbidden",
      );
      assert.equal((await threadRow(id)).status, "open");
      assert.equal((await head(P)).headRevisionId, before.headRevisionId);
    },
  );

  await t.test(
    "inbox: a key reads and marks its own person's inbox as the browser does",
    async () => {
      const inboxMcp = (who, verb, extra = {}) =>
        tool({ ...who, secret: who.keySecret }, "inbox", { verb, ...extra });
      const ok = (r) => assert.ok(r.status >= 200 && r.status < 300, r.body);
      const unreadOf = async (who) => {
        const r = await send(who, "GET", "/api/v1/me/inbox/unread");
        assert.equal(r.status, 200, r.body);
        return r.json;
      };
      // The earlier threads left entries; read them over HTTP first. Then
      // each Ask to take over is one unread entry in the holder's inbox.
      for (const who of [ada, ben])
        assert.equal(
          (await send(who, "POST", "/api/v1/me/inbox/read-all")).status,
          204,
        );
      const I1 = await createDoc("Inbox one", "diagram", yaml(1)),
        I2 = await createDoc("Inbox two", "diagram", yaml(1)),
        I3 = await createDoc("Inbox three", "diagram", yaml(1));
      ok(await lockHttp.acquire(ada, I1));
      ok(await lockHttp.acquire(ada, I2));
      ok(await lockHttp["request-takeover"](ben, I1));
      ok(await lockHttp["request-takeover"](olga, I2));
      ok(await lockHttp.acquire(ben, I3));
      ok(await lockHttp["request-takeover"](ada, I3));

      const page = await send(ada, "GET", "/api/v1/me/inbox");
      assert.equal(page.status, 200, page.body);
      const fresh = page.json.items.filter((e) => !e.read);
      assert.deepEqual(
        fresh.map((e) => e.event),
        ["lock-takeover-request", "lock-takeover-request"],
      );
      const listed = await inboxMcp(ada, "list");
      assert.equal(listed.ok, true, listed.text);
      assert.deepEqual(listed.value.items, page.json.items);
      assert.equal(listed.value.nextCursor, null);
      const unread = await inboxMcp(ada, "unread");
      assert.equal(unread.ok, true, unread.text);
      const { verb: _verb, ...count } = unread.value;
      assert.deepEqual(count, await unreadOf(ada));
      assert.equal(count.unread, 2);

      // Paged by the facade's own cursor, one entry a page.
      const walked = [];
      let cursor;
      for (let n = 0; n < page.json.items.length; n++) {
        const next = await inboxMcp(ada, "list", {
          limit: 1,
          ...(cursor ? { cursor } : {}),
        });
        assert.equal(next.ok, true, next.text);
        walked.push(...next.value.items.map((e) => e.id));
        cursor = next.value.nextCursor;
        if (n < page.json.items.length - 1)
          assert.equal(typeof cursor, "string");
      }
      assert.deepEqual(
        walked,
        page.json.items.map((e) => e.id),
      );

      // Another person's entry is not-found, as over HTTP, and stays unread.
      const entry = fresh[0].id;
      const theirs = await inboxMcp(ben, "list");
      assert.equal(theirs.ok, true, theirs.text);
      assert.equal((await unreadOf(ben)).unread, 1);
      for (const e of theirs.value.items)
        assert.ok(!page.json.items.some((a) => a.id === e.id), e.id);
      await sameRefusal(
        "mark-read of another person's entry",
        () => send(ben, "POST", `/api/v1/me/inbox/${entry}/read`),
        () => inboxMcp(ben, "mark-read", { entryId: entry }),
        "not-found",
      );
      const unknown = randomUUID();
      await sameRefusal(
        "mark-read of an unknown entry",
        () => send(ben, "POST", `/api/v1/me/inbox/${unknown}/read`),
        () => inboxMcp(ben, "mark-read", { entryId: unknown }),
        "not-found",
      );
      assert.equal((await unreadOf(ada)).unread, 2);

      // The key marks its own person's entries; the browser sees it.
      const marked = await inboxMcp(ada, "mark-read", { entryId: entry });
      assert.equal(marked.ok, true, marked.text);
      assert.deepEqual(marked.value, {
        verb: "mark-read",
        entryId: entry,
        read: true,
      });
      assert.equal((await unreadOf(ada)).unread, 1);
      const after = await send(ada, "GET", "/api/v1/me/inbox");
      assert.equal(after.json.items.find((e) => e.id === entry).read, true);
      const all = await inboxMcp(ada, "mark-all-read");
      assert.equal(all.ok, true, all.text);
      assert.deepEqual(all.value, { verb: "mark-all-read", allRead: true });
      assert.equal((await unreadOf(ada)).unread, 0);
      assert.equal((await unreadOf(ben)).unread, 1);
      for (const id of [I1, I2]) ok(await lockHttp.release(ada, id));
      ok(await lockHttp.release(ben, I3));
    },
  );
});
