/**
 * DG-335 deliverable E2a: the activity and trash facades and the inbox's
 * notification choices against their HTTP routes on PostgreSQL, through the
 * real composition and `/mcp` on real personal API keys. For every verb the
 * allowed call gives what the browser route gives the same person (the
 * facade's `verb` asserted and removed); an outsider's refusal is the route's
 * status code and sentence and leaves nothing behind. A visit through MCP is
 * a view on the mcp channel (tool activity, the key's id), the route's on the
 * user channel. Visits change state, so the route and the tool visit two
 * identical documents that embed the same part.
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
import { NOTIFICATION_EVENTS } from "../../server/managed/notification-services.mjs";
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
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-mcp-activity-db-"));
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
      join(tmpdir(), "atlas-managed-mcp-activity-engine-"),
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
        name: "activity test",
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
const component = (title) =>
  `diagram: "1"\ntitle: ${title}\ncomponent:\n  description: ""\nnodes:\n  - id: x\n`;

/** The tool's value without the facade's `verb`, after asserting it. */
function withoutVerb(mcp, verb) {
  assert.equal(mcp.ok, true, mcp.text);
  const { verb: answered, ...rest } = mcp.value;
  assert.equal(answered, verb);
  return rest;
}

/** The route's refusal and the verb's are the same status code and sentence. */
function sameRefusal(route, mcp, status, code, label) {
  assert.equal(route.status, status, `${label}: route ${route.body}`);
  assert.equal(route.json.code, code, label);
  assert.equal(mcp.ok, false, `${label}: ${mcp.text}`);
  assert.equal(mcp.value.code, code, label);
  assert.equal(mcp.value.error, route.json.error, label);
}

test("DG-335 E2a activity, trash and notification choice facades match their routes", async (t) => {
  const engine = await contentEngine();
  const { url, db, open } = await database(t, "mcpactivity");
  await migrateManaged({ connectionString: url, ssl: false });
  await db.connect();
  const store = open();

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
  // The E2a adapters the registry needs, composed (not faked) here.
  for (const name of ["activity", "viewStats", "usedIn", "mcpReaderMarks"])
    assert.ok(composed.dependencies[name], name);
  const settings = {
    store,
    tenantId,
    clock: Date.now,
    administratorEvidence,
    ...compatibility,
  };
  const content = createContentServices(settings);
  const review = createReviewServices(settings);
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
  const count = async (sql, params) => (await db.query(sql, params)).rows[0].n;

  // Olga owns a restricted folder; Ada contributes the part, Ben reads.
  // Otto has no grant: every one of his reads is the route's not-found.
  const home = ok(await send(olga, "GET", "/api/v1/personal"));
  const seedFolder = (name, parentId, grants) =>
    store.transaction(
      async (tx) => {
        const created = await tx.folders.create({
          audit: {
            actorId: olga.actor.id,
            action: "mcp-activity.fixture",
            requestId: randomUUID(),
          },
          parentId,
          name,
          ownerIds: [olga.actor.id],
          accessMode: "restricted",
        });
        for (const [who, role] of grants)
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
  const desk = await seedFolder("Shared plans", home.root.id, [
    [olga, "folder-owner"],
    [ada, "contributor"],
    [ben, "reader"],
  ]);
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
  const save = async (who, id, text) => {
    const d = await record(id);
    return content.save({
      actor: who.actor,
      documentId: id,
      input: {
        expectedRevisionId: d.headRevisionId,
        yaml: text,
        schemaVersion: "1",
        summary: "Next version",
        reviewBasePublicationId: d.publicationId ?? null,
      },
      ifMatch: await etagOf(id),
      requestId: randomUUID(),
    });
  };
  /** Ada proposes the head of `id` in place, Olga (folder owner) approves. */
  const publish = async (id) => {
    const d = await record(id);
    const proposal = await review.submit({
      actor: ada.actor,
      input: {
        targetDocumentId: id,
        submittedDocumentId: id,
        submittedRevisionId: d.headRevisionId,
        expectedPublicationId: d.publicationId ?? null,
        summary: "Share it.",
      },
      requestId: randomUUID(),
    });
    await review.approve({
      actor: olga.actor,
      proposalId: proposal.id,
      input: {
        expectedPublicationId: d.publicationId ?? null,
        submittedRevisionId: d.headRevisionId,
        comment: "Approved.",
      },
      ifMatch: (
        await review.proposal({ actor: olga.actor, proposalId: proposal.id })
      ).etag,
      idempotencyKey: randomUUID(),
      requestId: randomUUID(),
    });
    return (await record(id)).publicationId;
  };

  // One published part, and two identical documents of Olga that embed it:
  // the route visits the first, the tool the second.
  const part = await create(ada, "Part", "component", component("Part"));
  await publish(part.id);
  const notes = (title) =>
    create(olga, title, "doc", `# ${title}\n\n::diagram{ref=ws/${part.id}}\n`);
  const viaRoute = await notes("Notes"),
    viaTool = await notes("Notes");
  const head = async (id) => (await record(id)).headRevisionId;
  const visitRoute = async (who, id) =>
    ok(
      await send(who, "POST", `/api/v1/documents/${id}/visit`, {
        revisionId: await head(id),
      }),
    );
  const visitTool = async (who, id) =>
    withoutVerb(
      await tool(who, "activity", {
        verb: "visit",
        documentId: id,
        revisionId: await head(id),
      }),
      "visit",
    );

  await t.test("visit: the route's answer, on the mcp channel", async () => {
    const audits = await count("SELECT count(*)::int AS n FROM audit");
    const first = await visitRoute(olga, viaRoute.id);
    validateManagedModel("DocumentVisit", first);
    assert.deepEqual(first, { first: true, changes: [] });
    assert.deepEqual(await visitTool(olga, viaTool.id), first);
    assert.deepEqual(await visitTool(olga, viaTool.id), {
      first: false,
      changes: [],
    });
    assert.deepEqual(await visitRoute(olga, viaRoute.id), {
      first: false,
      changes: [],
    });
    assert.equal(
      await count("SELECT count(*)::int AS n FROM audit"),
      audits,
      "a visit writes no audit row",
    );
    // The part changes: both visits report the same change once. The save
    // and publish write their own audit rows, so the count restarts after them.
    await save(ada, part.id, component("Part two"));
    await publish(part.id);
    const auditsAfterPublish = await count(
      "SELECT count(*)::int AS n FROM audit",
    );
    const changed = await visitRoute(olga, viaRoute.id);
    validateManagedModel("DocumentVisit", changed);
    assert.equal(changed.changes.length, 1, JSON.stringify(changed));
    assert.equal(changed.changes[0].documentId, part.id);
    assert.deepEqual(await visitTool(olga, viaTool.id), changed);
    assert.deepEqual(await visitTool(olga, viaTool.id), {
      first: false,
      changes: [],
    });
    // Ada (a contributor, not an owner) views both through MCP, so the
    // counts below are not empty.
    await visitTool(ada, viaRoute.id);
    await visitTool(ada, viaTool.id);
    assert.equal(
      await count("SELECT count(*)::int AS n FROM audit"),
      auditsAfterPublish,
      "a visit writes no audit row",
    );
    const views = async (id) =>
      (
        await db.query(
          `SELECT DISTINCT channel, tool, api_key_id, source, viewer_id
             FROM asset_views WHERE document_id=$1 ORDER BY viewer_id`,
          [id],
        )
      ).rows;
    // Olga and Ada each viewed viaTool through MCP only: one distinct row
    // each, so the loop below cannot pass on an empty result.
    const toolViews = await views(viaTool.id);
    assert.equal(toolViews.length, 2, JSON.stringify(toolViews));
    assert.deepEqual(
      new Set(toolViews.map((row) => row.viewer_id)),
      new Set([olga.actor.id, ada.actor.id]),
    );
    for (const row of toolViews) {
      const who = [olga, ada].find((p) => p.actor.id === row.viewer_id);
      assert.ok(who, row.viewer_id);
      assert.deepEqual(row, {
        channel: "mcp",
        tool: "activity",
        api_key_id: who.keyId,
        source: null,
        viewer_id: who.actor.id,
      });
    }
    const routeChannels = (await views(viaRoute.id)).map((row) => [
      row.viewer_id,
      row.channel,
    ]);
    assert.ok(
      routeChannels.some(([id, ch]) => id === olga.actor.id && ch === "user"),
      JSON.stringify(routeChannels),
    );
  });

  await t.test(
    "activity, views and used-in read what the routes read",
    async () => {
      for (const id of [viaRoute.id, viaTool.id]) {
        const route = ok(
          await send(olga, "GET", `/api/v1/documents/${id}/activity?window=7d`),
        );
        validateManagedModel("AssetActivity", route);
        assert.deepEqual(
          withoutVerb(
            await tool(olga, "activity", {
              verb: "document",
              documentId: id,
              window: "7d",
            }),
            "document",
          ),
          route,
        );
      }
      for (const who of [olga, ada]) {
        const route = ok(
          await send(who, "GET", "/api/v1/me/activity?window=7d"),
        );
        validateManagedModel("PersonalActivity", route);
        assert.deepEqual(
          withoutVerb(
            await tool(who, "activity", { verb: "mine", window: "7d" }),
            "mine",
          ),
          route,
        );
      }
      // Otto's batch leaves out what he may not open, exactly as the route.
      for (const who of [olga, ada, ben, otto]) {
        const ids = [viaRoute.id, viaTool.id, part.id];
        const route = ok(
          await send(
            who,
            "GET",
            `/api/v1/stats/views?documentIds=${ids.join(",")}&window=7d`,
          ),
        );
        validateManagedModel("AssetViewsBatch", route);
        assert.deepEqual(
          withoutVerb(
            await tool(who, "activity", {
              verb: "views",
              documentIds: ids,
              window: "7d",
            }),
            "views",
          ),
          route,
        );
      }
      const usedIn = ok(
        await send(olga, "GET", `/api/v1/documents/${part.id}/used-in`),
      );
      validateManagedModel("DocumentUsedIn", usedIn);
      assert.deepEqual(
        usedIn.items.map((item) => item.documentId).sort(),
        [viaRoute.id, viaTool.id].sort(),
      );
      assert.equal(usedIn.nextCursor, null);
      assert.deepEqual(
        withoutVerb(
          await tool(olga, "activity", {
            verb: "used-in",
            documentId: part.id,
          }),
          "used-in",
        ),
        usedIn,
      );
    },
  );

  await t.test(
    "watch and notification settings: only the caller's own",
    async () => {
      const W = (id) => `/api/v1/documents/${id}/watch`;
      const initial = ok(await send(olga, "GET", W(viaRoute.id)));
      validateManagedModel("DocumentWatch", initial);
      assert.deepEqual(
        withoutVerb(
          await tool(olga, "inbox", { verb: "watch", documentId: viaRoute.id }),
          "watch",
        ),
        initial,
      );
      const setRoute = ok(
        await send(olga, "PUT", W(viaRoute.id), { state: "watch" }),
      );
      assert.deepEqual(setRoute, { state: "watch" });
      assert.deepEqual(
        withoutVerb(
          await tool(olga, "inbox", {
            verb: "set-watch",
            documentId: viaTool.id,
            state: "watch",
          }),
          "set-watch",
        ),
        setRoute,
      );
      // Each side reads the other's write.
      assert.deepEqual(ok(await send(olga, "GET", W(viaTool.id))), setRoute);
      assert.deepEqual(
        withoutVerb(
          await tool(olga, "inbox", { verb: "watch", documentId: viaRoute.id }),
          "watch",
        ),
        setRoute,
      );
      const S = "/api/v1/me/notification-settings";
      const before = ok(await send(olga, "GET", S));
      validateManagedModel("NotificationSettings", before);
      assert.deepEqual(
        withoutVerb(
          await tool(olga, "inbox", { verb: "settings" }),
          "settings",
        ),
        before,
      );
      const off = [NOTIFICATION_EVENTS[0]];
      const replaced = withoutVerb(
        await tool(olga, "inbox", { verb: "set-settings", offEvents: off }),
        "set-settings",
      );
      const noMail = { email: "off", emailAvailable: false };
      assert.deepEqual(replaced, { offEvents: off, ...noMail });
      assert.deepEqual(ok(await send(olga, "GET", S)), replaced);
      // DG-150: the key sets the email choice; it is kept when omitted.
      assert.deepEqual(
        withoutVerb(
          await tool(olga, "inbox", {
            verb: "set-settings",
            offEvents: off,
            email: "each",
          }),
          "set-settings",
        ),
        { offEvents: off, email: "each", emailAvailable: false },
      );
      assert.deepEqual(ok(await send(olga, "PUT", S, { offEvents: [] })), {
        offEvents: [],
        email: "each",
        emailAvailable: false,
      });
      await send(olga, "PUT", S, { offEvents: [], email: "off" });
      // Ben's settings and watches are untouched by Olga's key.
      assert.deepEqual(ok(await send(ben, "GET", S)), {
        offEvents: [],
        ...noMail,
      });
      assert.equal(
        await count(
          "SELECT count(*)::int AS n FROM asset_watches WHERE subject_id=$1",
          [ben.actor.id],
        ),
        0,
      );
    },
  );

  await t.test(
    "an outsider gets the route's refusal and writes nothing",
    async () => {
      const views = () =>
        count("SELECT count(*)::int AS n FROM asset_views WHERE viewer_id=$1", [
          otto.actor.id,
        ]);
      const watches = () =>
        count(
          "SELECT count(*)::int AS n FROM asset_watches WHERE subject_id=$1",
          [otto.actor.id],
        );
      const revisionId = await head(viaRoute.id);
      const cases = [
        [
          "activity document",
          () => send(otto, "GET", `/api/v1/documents/${viaRoute.id}/activity`),
          { verb: "document", documentId: viaRoute.id },
          "activity",
        ],
        [
          "activity used-in",
          () => send(otto, "GET", `/api/v1/documents/${part.id}/used-in`),
          { verb: "used-in", documentId: part.id },
          "activity",
        ],
        [
          "activity visit",
          () =>
            send(otto, "POST", `/api/v1/documents/${viaRoute.id}/visit`, {
              revisionId,
            }),
          { verb: "visit", documentId: viaRoute.id, revisionId },
          "activity",
        ],
        [
          "inbox watch",
          () => send(otto, "GET", `/api/v1/documents/${viaRoute.id}/watch`),
          { verb: "watch", documentId: viaRoute.id },
          "inbox",
        ],
        [
          "inbox set-watch",
          () =>
            send(otto, "PUT", `/api/v1/documents/${viaRoute.id}/watch`, {
              state: "mute",
            }),
          { verb: "set-watch", documentId: viaRoute.id, state: "mute" },
          "inbox",
        ],
      ];
      for (const [label, route, args, name] of cases)
        sameRefusal(
          await route(),
          await tool(otto, name, args),
          404,
          "not-found",
          label,
        );
      assert.equal(await views(), 0, "no view of Otto");
      assert.equal(await watches(), 0, "no watch of Otto");
    },
  );

  await t.test("trash: folders, folder and restore-folder", async () => {
    const F = (id) => `/api/v1/folders/${id}`;
    const old = await seedFolder("Old plans", desk.id, [
      [olga, "folder-owner"],
    ]);
    const live = await send(olga, "GET", F(old.id));
    ok(live);
    const liveEtag = live.headers.etag;
    assert.ok(liveEtag);
    const deleted = await send(olga, "DELETE", F(old.id), undefined, {
      "If-Match": liveEtag,
    });
    assert.equal(deleted.status, 204, deleted.body);

    const listed = ok(await send(olga, "GET", "/api/v1/deleted-folders"));
    validateManagedModel("DeletedFolderPage", listed);
    assert.ok(listed.items.some((item) => item.id === old.id));
    assert.equal(listed.nextCursor, null);
    assert.deepEqual(
      withoutVerb(await tool(olga, "trash", { verb: "folders" }), "folders"),
      listed,
    );
    const entry = await send(olga, "GET", `/api/v1/deleted-folders/${old.id}`);
    validateManagedModel("DeletedFolderItem", ok(entry));
    assert.deepEqual(
      withoutVerb(
        await tool(olga, "trash", { verb: "folder", folderId: old.id }),
        "folder",
      ),
      { folder: entry.json, etag: entry.headers.etag },
    );
    // Otto: the deleted folder is not his to see, through either door.
    sameRefusal(
      await send(otto, "GET", `/api/v1/deleted-folders/${old.id}`),
      await tool(otto, "trash", { verb: "folder", folderId: old.id }),
      404,
      "not-found",
      "trash folder",
    );
    // The live folder's etag is stale for the deleted one, on both doors.
    const audits = await count("SELECT count(*)::int AS n FROM audit");
    sameRefusal(
      await send(
        olga,
        "POST",
        `${F(old.id)}/restore-deleted`,
        {},
        {
          "If-Match": liveEtag,
        },
      ),
      await tool(olga, "trash", {
        verb: "restore-folder",
        folderId: old.id,
        etag: liveEtag,
      }),
      412,
      "precondition-failed",
      "trash restore-folder stale",
    );
    assert.equal(await count("SELECT count(*)::int AS n FROM audit"), audits);
    // Otto: even with the current etag, the deleted folder is not his to
    // restore, through either door, and neither refusal writes an audit row.
    sameRefusal(
      await send(
        otto,
        "POST",
        `${F(old.id)}/restore-deleted`,
        {},
        { "If-Match": entry.headers.etag },
      ),
      await tool(otto, "trash", {
        verb: "restore-folder",
        folderId: old.id,
        etag: entry.headers.etag,
      }),
      404,
      "not-found",
      "trash restore-folder outsider",
    );
    assert.equal(await count("SELECT count(*)::int AS n FROM audit"), audits);
    // Restored through MCP: the folder and etag the route then serves.
    const restored = withoutVerb(
      await tool(olga, "trash", {
        verb: "restore-folder",
        folderId: old.id,
        etag: entry.headers.etag,
      }),
      "restore-folder",
    );
    validateManagedModel("Folder", restored.folder);
    const back = await send(olga, "GET", F(old.id));
    assert.equal(restored.etag, back.headers.etag);
    // DG-451: the restore answer (route and MCP share the service) is the
    // folder GET then serves, its parent included.
    assert.deepEqual(restored.folder, ok(back));
    assert.equal(restored.folder.parentId, desk.id);
    assert.equal(
      await count("SELECT count(*)::int AS n FROM audit"),
      audits + 1,
      "one audit row for the restore",
    );
  });
});
