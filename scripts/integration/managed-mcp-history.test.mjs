/**
 * DG-335: the history facade (server/managed/mcp/history-tools.mjs) against
 * the DG-212 history timeline routes on PostgreSQL, through the real
 * composition and a real personal API key. For every verb the allowed call
 * gives what the route gives; every refusal of the route (400, 403, 404) is
 * the same code and message over MCP, with the same state left behind: a
 * document the key's person may not read, an unknown document and another
 * document's revision are all not-found, never forbidden; a reader reads the
 * timeline as on the route, and her summary edit, like a contributor's edit
 * of another person's summary, is refused with the route's code and message.
 * A summary edit over MCP is stored and audited as the route's.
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
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-mcp-history-db-"));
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

/** The private content engine, built once for this suite. */
let built;
async function contentEngine() {
  built ??= (async () => {
    const dir = await mkdtemp(
      join(tmpdir(), "atlas-managed-mcp-history-engine-"),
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
 * the directory groups their session evidence carries. Every MCP call here
 * uses `keySecret`, a real stored API key (credential api-key), so the
 * history services check the key as they do in production; `secret` (the
 * session's actor as a bearer) stays unused.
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
        name: "history test",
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
test("DG-335 history facade matches the history timeline routes", async (t) => {
  const engine = await contentEngine();
  const { url, db, open } = await database(t, "mcphistory");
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
  // A restricted folder in Olga's Personal area: Ada and Ben may edit its
  // documents, Rita only reads them (drafts included), Otto has no access.
  const home = await send(olga, "GET", "/api/v1/personal");
  assert.equal(home.status, 200, home.body);
  const desk = await store.transaction(
    async (tx) => {
      const created = await tx.folders.create({
        audit: {
          actorId: olga.actor.id,
          action: "mcp-history.fixture",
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

  const H = (id, suffix = "") => `/api/v1/documents/${id}/history${suffix}`;
  const createDoc = async (who, title, text) => {
    const r = await send(who, "POST", "/api/v1/documents", {
      folderId: desk.id,
      title,
      kind: "diagram",
      yaml: text,
      schemaVersion: "1",
      dependencySelections: [],
    });
    assert.equal(r.status, 201, r.body);
    return r.json.id;
  };
  const save = async (who, id, text, summary) => {
    const d = await head(id);
    const r = await send(
      who,
      "POST",
      `/api/v1/documents/${id}/revisions`,
      {
        expectedRevisionId: d.headRevisionId,
        yaml: text,
        schemaVersion: "1",
        summary,
      },
      { "If-Match": d.etag },
    );
    assert.ok([200, 201].includes(r.status), r.body);
    return (await head(id)).headRevisionId;
  };
  const STATUS = { "invalid-request": 400, forbidden: 403, "not-found": 404 };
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
  }
  const http = {
    list: (who, id, query = "") => send(who, "GET", H(id, query)),
    compare: (who, id, from, to) =>
      send(who, "GET", H(id, `/compare?from=${from}&to=${to}`)),
    "edit-summary": (who, id, revisionId, summary) =>
      send(who, "PATCH", H(id, `/${revisionId}`), { summary }),
  };
  const mcp = {
    list: (who, id, extra = {}) =>
      tool(who, "history", { verb: "list", documentId: id, ...extra }),
    compare: (who, id, from, to) =>
      tool(who, "history", {
        verb: "compare",
        documentId: id,
        fromRevisionId: from,
        toRevisionId: to,
      }),
    "edit-summary": (who, id, revisionId, summary) =>
      tool(who, "history", {
        verb: "edit-summary",
        documentId: id,
        revisionId,
        summary,
      }),
  };
  const auditCount = async () =>
    Number(
      (
        await db.query(
          "SELECT count(*) AS n FROM audit WHERE action='revision.summary.edit'",
        )
      ).rows[0].n,
    );
  const summaries = async (who, id) => {
    const page = await http.list(who, id);
    assert.equal(page.status, 200, page.body);
    return Object.fromEntries(
      page.json.items.map((entry) => [entry.id, entry.summary]),
    );
  };

  // D: Olga's first revision, her edit and Ben's edit. E: another document.
  const D = await createDoc(olga, "Shop", yaml(1));
  const v1 = (await head(D)).headRevisionId;
  const v2 = await save(olga, D, yaml(2), "Olga adds a node");
  const v3 = await save(ben, D, yaml(3), "Ben adds a node");
  const E = await createDoc(olga, "Other", yaml(1));
  const e1 = (await head(E)).headRevisionId;
  const unknown = randomUUID();

  await t.test("list gives the route's page, filters and query", async () => {
    for (const [query, extra] of [
      ["", {}],
      ["?filter=mine", { filter: "mine" }],
      ["?q=ben", { q: "ben" }],
      ["?limit=1", { limit: 1 }],
    ]) {
      const h = await http.list(ben, D, query);
      assert.equal(h.status, 200, h.body);
      const m = await mcp.list(ben, D, extra);
      assert.ok(m.ok, m.text);
      assert.equal(m.value.verb, "list");
      assert.deepEqual(m.value.items, h.json.items, query);
      // The cursors are sealed to the credential: both or neither go on.
      assert.equal(m.value.nextCursor === null, h.json.nextCursor === null);
    }
    const all = await mcp.list(ben, D);
    assert.deepEqual(
      all.value.items.map((entry) => entry.id),
      [v3, v2, v1],
    );
    assert.deepEqual(
      (await mcp.list(ben, D, { filter: "mine" })).value.items.map(
        (entry) => entry.id,
      ),
      [v3],
    );
    assert.deepEqual(
      (await mcp.list(ben, D, { q: "BEN" })).value.items.map(
        (entry) => entry.id,
      ),
      [v3],
    );
    // Ben may change only his own summary.
    assert.deepEqual(
      all.value.items.map((entry) => entry.canEditSummary),
      [true, false, false],
    );
    // The next page through the MCP cursor is the rest of the timeline.
    const first = await mcp.list(ada, D, { limit: 2 });
    assert.ok(first.value.nextCursor, first.text);
    const rest = await mcp.list(ada, D, {
      limit: 2,
      cursor: first.value.nextCursor,
    });
    assert.ok(rest.ok, rest.text);
    assert.deepEqual(
      [...first.value.items, ...rest.value.items].map((entry) => entry.id),
      [v3, v2, v1],
    );
    // A cursor bound to another filter is refused as on the route.
    const crossed = await mcp.list(ada, D, {
      limit: 2,
      filter: "mine",
      cursor: first.value.nextCursor,
    });
    assert.equal(crossed.ok, false, crossed.text);
    assert.equal(crossed.value.code, "invalid-cursor");
  });

  await t.test("compare gives the route's comparison", async () => {
    const h = await http.compare(ada, D, v1, v3);
    assert.equal(h.status, 200, h.body);
    const m = await mcp.compare(ada, D, v1, v3);
    assert.ok(m.ok, m.text);
    const { verb, ...value } = m.value;
    assert.equal(verb, "compare");
    assert.deepEqual(value, h.json);
    assert.equal(value.fromRevisionId, v1);
    assert.equal(value.toRevisionId, v3);
  });

  await t.test("edit-summary stores and audits as the route", async () => {
    const before = await auditCount();
    const own = await mcp["edit-summary"](ben, D, v3, "Ben's clearer summary");
    assert.ok(own.ok, own.text);
    assert.equal(own.value.verb, "edit-summary");
    assert.equal(own.value.id, v3);
    assert.equal(own.value.summary, "Ben's clearer summary");
    assert.equal(own.value.summaryEdited, true);
    // The owner may change another person's summary, over MCP as on the route.
    const owner = await mcp["edit-summary"](olga, D, v3, "Olga's wording");
    assert.ok(owner.ok, owner.text);
    const route = await http["edit-summary"](olga, D, v2, "Olga, by route");
    assert.equal(route.status, 200, route.body);
    const { verb, ...entry } = owner.value;
    assert.equal(verb, "edit-summary");
    assert.deepEqual(Object.keys(entry).sort(), Object.keys(route.json).sort());
    assert.equal(await auditCount(), before + 3);
    // The MCP edits are audited as the key's person through that key.
    const keyOf = (who) => byKey.get(who.keySecret).sessionId;
    const rows = await db.query(
      "SELECT actor_id, resource_id, details, api_key_id FROM audit WHERE action='revision.summary.edit' ORDER BY created_at DESC, id LIMIT 3",
    );
    assert.deepEqual(
      rows.rows.map((row) => [
        row.actor_id,
        row.resource_id,
        row.details,
        row.api_key_id,
      ]),
      [
        [olga.actor.id, D, { revisionId: v2 }, null],
        [olga.actor.id, D, { revisionId: v3 }, keyOf(olga)],
        [ben.actor.id, D, { revisionId: v3 }, keyOf(ben)],
      ],
    );
    const shown = await summaries(ada, D);
    assert.equal(shown[v3], "Olga's wording");
    assert.equal(shown[v2], "Olga, by route");
  });

  await t.test(
    "every refusal is the route's code, message and state",
    async () => {
      const audits = await auditCount();
      const state = await summaries(olga, D);
      // A reader reads the drafts (owner decision 2026-10-24), so the
      // timeline and a comparison are hers as on the route; her summary edit
      // is refused with the route's code and message, never stored.
      const readerList = await http.list(rita, D);
      assert.equal(readerList.status, 200, readerList.body);
      const readerMcp = await mcp.list(rita, D);
      assert.ok(readerMcp.ok, readerMcp.text);
      assert.deepEqual(readerMcp.value.items, readerList.json.items);
      const readerCompare = await http.compare(rita, D, v1, v2);
      assert.equal(readerCompare.status, 200, readerCompare.body);
      const { verb: readerVerb, ...readerValue } = (
        await mcp.compare(rita, D, v1, v2)
      ).value;
      assert.equal(readerVerb, "compare");
      assert.deepEqual(readerValue, readerCompare.json);
      // Her edit fails the history.restore write check: the policy's
      // not-found, before the summary rule could say forbidden.
      await sameRefusal(
        "edit-summary, reader",
        () => http["edit-summary"](rita, D, v2, "Rita's"),
        () => mcp["edit-summary"](rita, D, v2, "Rita's"),
        "not-found",
      );
      // No access and an unknown document: not-found on every verb.
      for (const [who, id, label] of [
        [otto, D, "no access"],
        [ada, unknown, "unknown document"],
      ]) {
        await sameRefusal(
          `list, ${label}`,
          () => http.list(who, id),
          () => mcp.list(who, id),
          "not-found",
        );
        await sameRefusal(
          `compare, ${label}`,
          () => http.compare(who, id, v1, v2),
          () => mcp.compare(who, id, v1, v2),
          "not-found",
        );
        await sameRefusal(
          `edit-summary, ${label}`,
          () => http["edit-summary"](who, id, v2, "Taken over"),
          () => mcp["edit-summary"](who, id, v2, "Taken over"),
          "not-found",
        );
      }
      // Another document's revision, or an unknown one, is not-found too.
      for (const [revision, label] of [
        [e1, "another document's revision"],
        [randomUUID(), "unknown revision"],
      ]) {
        await sameRefusal(
          `compare, ${label}`,
          () => http.compare(ada, D, v1, revision),
          () => mcp.compare(ada, D, v1, revision),
          "not-found",
        );
        await sameRefusal(
          `edit-summary, ${label}`,
          () => http["edit-summary"](olga, D, revision, "Elsewhere"),
          () => mcp["edit-summary"](olga, D, revision, "Elsewhere"),
          "not-found",
        );
      }
      // A contributor may not change another person's summary.
      for (const revision of [v1, v2])
        await sameRefusal(
          "edit-summary of Olga's revision by Ben",
          () => http["edit-summary"](ben, D, revision, "Ben's take"),
          () => mcp["edit-summary"](ben, D, revision, "Ben's take"),
          "forbidden",
        );
      // A query with a control character is the route's invalid-request.
      await sameRefusal(
        "list with a control character in q",
        () => http.list(ada, D, "?q=a%01b"),
        () => mcp.list(ada, D, { q: "a\u0001b" }),
        "invalid-request",
      );
      // With a valid cursor too: q is refused before the cursor is opened.
      const httpCursor = (await http.list(ada, D, "?limit=1")).json.nextCursor;
      const mcpCursor = (await mcp.list(ada, D, { limit: 1 })).value.nextCursor;
      assert.ok(httpCursor && mcpCursor);
      await sameRefusal(
        "list with a cursor and a control character in q",
        () =>
          http.list(
            ada,
            D,
            `?limit=1&q=a%01b&cursor=${encodeURIComponent(httpCursor)}`,
          ),
        () => mcp.list(ada, D, { limit: 1, q: "a\u0001b", cursor: mcpCursor }),
        "invalid-request",
      );
      assert.equal(await auditCount(), audits);
      assert.deepEqual(await summaries(olga, D), state);
      assert.notEqual((await summaries(olga, E))[e1], "Elsewhere");
    },
  );
});
