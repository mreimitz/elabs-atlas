/**
 * DG-144 step 6 (owner decision 2026-10-16): rename, move, trash, restore
 * from the trash, restore from history and submit for publication of a
 * Markdown document (kind "doc") through the hosted MCP tools, on
 * PostgreSQL through the real composition. Each tool is checked against
 * its HTTP route for the same person and input: the owner's result reads
 * back through HTTP, a reader and a person who is not the author are refused
 * with the route's code and message, a stale etag or head revision gets the
 * route's precondition-failed or conflict, and an unknown id and a document
 * the person cannot read give the identical not-found. A document's
 * proposal is reviewed, approved, rejected, sent back or withdrawn only by
 * a person: every MCP decision is refused and changes nothing, and the HTTP
 * approval still refuses a document whose part is a draft (DG-137). A
 * new-document proposal into a Public folder names no document the guard
 * can read, so its review decides: there too every MCP decision is refused,
 * to the approving administrator and to the author alike.
 * DG-673: a folder moves through MCP with a file in the Trash as through the
 * move routes, and a refused move into Public names the Trash.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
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
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import {
  MCP_PATH,
  mcpAdapter,
  mcpMethodNotAllowed,
  mcpRoutes,
} from "../../server/managed/routes/mcp.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { configInput, tenantId } from "../tests/helpers/identity-harness.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { PUBLICATION_DECISION_HINT } from "../../server/managed/mcp/errors.mjs";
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
const cursorKeys = `it:${Buffer.alloc(32, 13).toString("base64url")}`;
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

/** The managed app (the HTTP routes) over the composed dependencies. */
async function serveApp(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-mcp-lifecycle-db-"));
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

/** `/mcp` as managed-mcp.test.mjs serves it. */
async function serveMcp(t, dependencies) {
  const server = createServer(async (req, res) => {
    const requestId = initializeResponse(req, res);
    if ((req.url ?? "").split("?")[0] !== MCP_PATH) {
      res.writeHead(404);
      return res.end();
    }
    const length = req.headers["content-length"];
    if (
      req.headers["transfer-encoding"] ||
      (length !== undefined && Number(length) > 0)
    )
      res.setHeader("Connection", "close");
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

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
/** `diagram_move`'s arguments that commit `preview` of the folder `resourceId`. */
const commitOf = (preview, resourceId) => ({
  resourceType: "folder",
  resourceId,
  destinationFolderId: preview.destinationFolderId,
  step: "commit",
  previewId: preview.id,
  sourceEtag: preview.sourceEtag,
  destinationEtag: preview.destinationEtag,
});
/**
 * A tool error without its per-call ids: what two answers must share. The request id is a
 * string; a retry key, which a keyed write answers with every error too (DG-343; generated per
 * call when the call sends none), is a UUID.
 */
const withoutCallIds = ({ requestId, idempotencyKey, ...rest }) => {
  assert.equal(typeof requestId, "string");
  if (idempotencyKey !== undefined) assert.match(idempotencyKey, UUID);
  return rest;
};

test("hosted MCP document lifecycle on PostgreSQL: each tool as its HTTP route, as the person", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_mcp_lifecycle_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const engineDir = await mkdtemp(
    join(tmpdir(), "atlas-managed-mcp-lifecycle-engine-"),
  );
  t.after(async () => {
    await db.end();
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
    await rm(engineDir, { recursive: true, force: true });
  });
  await buildManagedEngine({ outDir: engineDir });
  const engine = await import(
    pathToFileURL(join(engineDir, "content-engine.mjs")).href
  );

  // People: one subject and session each, reachable by a session cookie
  // (the HTTP routes) and by an API-key secret (MCP) as the same actor.
  const now = Date.now();
  const bySession = new Map();
  const bySecret = new Map();
  const evidence = new Map();
  const adminGroup = randomUUID();
  async function employee(displayName, groupIds = []) {
    const subject = await store.transaction((tx) =>
      tx.subjects.upsert({ tenantId, objectId: randomUUID(), displayName }),
    );
    const token = opaque();
    const csrf = opaque();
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
    bySecret.set(secret, actor);
    evidence.set(subject.objectId, {
      ...actor,
      sessionId: undefined,
      sessionVersion: undefined,
    });
    return { actor, token, csrf, secret };
  }
  const owner = await employee("Olga Owner"),
    contributor = await employee("Cora Contributor"),
    reader = await employee("Rita Reader"),
    outsider = await employee("Otto Outsider"),
    // Approves proposals into the Public area (an administrator).
    gail = await employee("Gail Admin", [adminGroup]);

  async function folder(
    folderName,
    grants,
    { lead = owner, parentId = null } = {},
  ) {
    return store.transaction(
      async (tx) => {
        const created = await tx.folders.create({
          audit: {
            actorId: lead.actor.id,
            action: "mcp-document-lifecycle.fixture",
            requestId: randomUUID(),
          },
          name: folderName,
          ownerIds: [lead.actor.id],
          accessMode: parentId ? "inherited" : "restricted",
          ...(parentId ? { parentId } : {}),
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
  }
  // Two folders with the same people, so a move between them widens nothing.
  const people = [
    [owner, "folder-owner"],
    [contributor, "contributor"],
    [reader, "reader"],
  ];
  const team = await folder("Team", people);
  const annex = await folder("Annex", people);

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
  const composed = composeManagedServices({
    services: { store: null, identity: configInput, cursorKeys },
    seams: {
      store,
      loadEngine: () => engine,
      oidcConfigurationFactory: async () => {
        throw new Error("no provider in this suite");
      },
      directory,
      administratorEvidence: createGroupAdministratorEvidence({
        tenantId,
        groupObjectId: adminGroup,
      }),
      createContentServices: (config) =>
        createContentServices({ ...config, ...compatibility }),
      createReviewServices: (config) =>
        createReviewServices({ ...config, ...compatibility }),
    },
  });
  t.after(() => composed.close());
  assert.equal(typeof composed.dependencies.references, "object");
  const appPort = await serveApp(t, {
    ...composed.dependencies,
    identity: {
      ...composed.dependencies.identity,
      authenticateUnsafe(input) {
        return unsafeThenAuthenticate(this, input);
      },
      authenticate: async ({ sessionToken }) => {
        const actor = bySession.get(sessionToken);
        if (!actor)
          throw Object.assign(new Error(), {
            name: "IdentityError",
            code: "authentication-required",
          });
        return actor;
      },
    },
  });
  // MCP over the same composed adapters (and cursor keys), as composition
  // builds it: the whole dependency object, references included.
  const mcp = mcpAdapter({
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
      const actor = bySecret.get(key);
      if (!actor) throw new IdentityError("authentication-required");
      return actor;
    },
  });
  const mcpPort = await serveMcp(t, { mcp });

  const get = (who, path) =>
    call(appPort, path, {
      headers: { Cookie: `__Host-atlas_session=${who.token}` },
    });
  let rpcId = 1;
  const tool = async (who, toolName, args = {}) => {
    const text = JSON.stringify({
      jsonrpc: "2.0",
      id: rpcId++,
      method: "tools/call",
      params: { name: toolName, arguments: args },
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
      value: JSON.parse(result.content[0].text),
    };
  };
  const ok = async (who, toolName, args) => {
    const result = await tool(who, toolName, args);
    assert.equal(
      result.ok,
      true,
      `${toolName}: ${JSON.stringify(result.value)}`,
    );
    return result.value;
  };
  const refused = async (who, toolName, args, code) => {
    const result = await tool(who, toolName, args);
    assert.equal(result.ok, false, `${toolName} should fail`);
    assert.equal(result.value.code, code, JSON.stringify(result.value));
    return result.value;
  };

  // Fixtures, written through the content service as the owner.
  const content = createContentServices({
    store,
    tenantId,
    clock: Date.now,
    ...compatibility,
  });
  const create = async (folderId, title, kind, text) =>
    (
      await content.create({
        actor: owner.actor,
        input: {
          folderId,
          title,
          kind,
          yaml: text,
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value;

  /** Any HTTP request of `who` through the session cookie and CSRF token. */
  const send = (who, method, path, body, extra = {}) => {
    const text = body === undefined ? undefined : JSON.stringify(body);
    return call(appPort, path, {
      method,
      headers: {
        Cookie: `__Host-atlas_session=${who.token}`,
        Origin: ORIGIN,
        "X-CSRF-Token": who.csrf,
        ...(text === undefined
          ? {}
          : {
              "Content-Type": "application/json",
              "Content-Length": Buffer.byteLength(text),
            }),
        ...extra,
      },
      body: text,
    });
  };
  /** A live document as GET /api/v1/documents/{id} returns it to `who`. */
  const httpDocument = async (who, id) => {
    const response = await get(who, `/api/v1/documents/${id}`);
    assert.equal(response.status, 200, response.body);
    return { value: response.json, etag: response.headers.etag };
  };
  /**
   * DG-610: the single read also answers a document's brand mode, which the contract keeps off
   * every other answer (Document.brand), so a tool's document is the read without it. The
   * documents it is used on hold no `brand: off`.
   */
  const asWritten = ({ brand, ...value }) => {
    assert.equal(brand, "on");
    return value;
  };
  /**
   * The tool and the HTTP route refuse the same person the same way: the
   * same code and message. The tool runs first, so a tool that wrongly
   * succeeds fails here before the route is asked.
   */
  const refusedBoth = async (who, toolName, args, http, label) => {
    const result = await tool(who, toolName, args);
    assert.equal(
      result.ok,
      false,
      `${label}: ${toolName} succeeded ${JSON.stringify(result.value)}`,
    );
    const response = await http();
    assert.ok(response.status >= 400, `${label}: HTTP ${response.status}`);
    assert.deepEqual(
      { error: result.value.error, code: result.value.code },
      { error: response.json.error, code: response.json.code },
      label,
    );
    return result.value;
  };
  /**
   * An unknown id and a document the person cannot read: the identical
   * not-found (outsider has no access to Team or Annex).
   */
  const sameNotFound = async (toolName, argsFor, hiddenId) => {
    const hidden = await tool(outsider, toolName, argsFor(hiddenId));
    const missing = await tool(outsider, toolName, argsFor(randomUUID()));
    assert.equal(hidden.ok, false, `${toolName}: hidden`);
    assert.equal(hidden.value.code, "not-found", JSON.stringify(hidden.value));
    assert.deepEqual(
      withoutCallIds(hidden.value),
      withoutCallIds(missing.value),
      toolName,
    );
    // Both answer a retry key, or neither does; each call made its own.
    assert.equal(
      hidden.value.idempotencyKey === undefined,
      missing.value.idempotencyKey === undefined,
      toolName,
    );
    if (hidden.value.idempotencyKey !== undefined)
      assert.notEqual(
        hidden.value.idempotencyKey,
        missing.value.idempotencyKey,
        toolName,
      );
    return hidden.value;
  };
  const save = async (who, documentId, text) => {
    const { reads, writes } = composed.dependencies;
    const current = await reads.getDocument({ actor: who.actor, documentId });
    return (
      await writes.saveRevision({
        actor: who.actor,
        documentId,
        input: {
          expectedRevisionId: current.value.headRevisionId,
          yaml: text,
          schemaVersion: "1",
          summary: "",
        },
        ifMatch: current.etag,
        requestId: randomUUID(),
      })
    ).value;
  };
  const counts = async () =>
    (
      await db.query(
        `SELECT (SELECT count(*) FROM publications)::int AS publications,
                (SELECT count(*) FROM proposals WHERE status <> 'submitted')::int AS decided`,
      )
    ).rows[0];
  const PERSON =
    "A person approves, rejects or withdraws a document's publication in Atlas.";

  await t.test(
    "diagram_rename: a document, under the PATCH route's rules",
    async () => {
      const text = "# Rename me\n\n- [ ] keep this text\n";
      const doc = await create(team.id, "Rename me", "doc", text);
      const start = await httpDocument(owner, doc.id);
      const patch = (who, title, etag) => () =>
        send(
          who,
          "PATCH",
          `/api/v1/documents/${doc.id}`,
          { title },
          { "If-Match": etag },
        );
      const args = (title, etag = start.etag, documentId = doc.id) => ({
        documentId,
        etag,
        title,
      });
      // A reader may not rename it: the PATCH route's answer.
      await refusedBoth(
        reader,
        "diagram_rename",
        args("By reader"),
        patch(reader, "By reader", start.etag),
        "rename reader",
      );
      await sameNotFound(
        "diagram_rename",
        (id) => args("By outsider", start.etag, id),
        doc.id,
      );
      // The owner renames it; HTTP reads back the same document and etag.
      const renamed = await ok(owner, "diagram_rename", args("Renamed"));
      const after = await httpDocument(owner, doc.id);
      assert.deepEqual(renamed.document, asWritten(after.value));
      assert.equal(renamed.etag, after.etag);
      assert.equal(after.value.title, "Renamed");
      assert.equal(after.value.kind, "doc");
      // Only the name changed: no new revision.
      assert.equal(after.value.headRevisionId, doc.headRevisionId);
      // The old etag is stale: the route's precondition-failed.
      const stale = await refusedBoth(
        owner,
        "diagram_rename",
        args("Stale"),
        patch(owner, "Stale", start.etag),
        "rename stale",
      );
      assert.equal(stale.code, "precondition-failed");
      // A contributor, not the author, may rename a shared document as
      // through PATCH (the route's rule is the right to save it).
      const byContributor = await ok(
        contributor,
        "diagram_rename",
        args("By contributor", after.etag),
      );
      assert.equal(byContributor.document.title, "By contributor");
      assert.deepEqual(
        byContributor.document,
        asWritten((await httpDocument(owner, doc.id)).value),
      );
    },
  );

  await t.test(
    "diagram_move: a document, under the move routes' rules",
    async () => {
      const doc = await create(team.id, "Move me", "doc", "# Move me\n");
      const before = await httpDocument(owner, doc.id);
      const previewArgs = (resourceId = doc.id) => ({
        resourceType: "document",
        resourceId,
        destinationFolderId: annex.id,
      });
      const httpPreview = (who) => () =>
        send(who, "POST", `/api/v1/documents/${doc.id}/move-preview`, {
          destinationFolderId: annex.id,
        });
      for (const [who, label] of [
        [reader, "move reader"],
        [contributor, "move contributor"],
      ])
        await refusedBoth(
          who,
          "diagram_move",
          previewArgs(),
          httpPreview(who),
          label,
        );
      await sameNotFound("diagram_move", previewArgs, doc.id);
      // The owner's etag goes stale before the commit.
      const renamed = await send(
        owner,
        "PATCH",
        `/api/v1/documents/${doc.id}`,
        { title: "Move me now" },
        { "If-Match": before.etag },
      );
      assert.equal(renamed.status, 200, renamed.body);
      const { preview } = await ok(owner, "diagram_move", previewArgs());
      assert.equal(preview.broadensAccess, false);
      assert.equal(preview.blockedRestrictedHistory, false);
      const commit = {
        ...previewArgs(),
        step: "commit",
        previewId: preview.id,
        sourceEtag: preview.sourceEtag,
        destinationEtag: preview.destinationEtag,
      };
      const httpCommit = (who, sourceEtag) => () =>
        send(
          who,
          "POST",
          `/api/v1/documents/${doc.id}/move`,
          {
            previewId: preview.id,
            destinationFolderId: annex.id,
            expectedDestinationEtag: preview.destinationEtag,
            acknowledgeExposure: false,
          },
          { "If-Match": sourceEtag },
        );
      // Neither a reader nor a contributor may commit the owner's preview:
      // the commit route's answers, and the document stays where it is.
      for (const [who, label] of [
        [reader, "move commit reader"],
        [contributor, "move commit contributor"],
      ])
        await refusedBoth(
          who,
          "diagram_move",
          commit,
          httpCommit(who, preview.sourceEtag),
          label,
        );
      assert.equal((await httpDocument(owner, doc.id)).value.folderId, team.id);
      const stale = await refusedBoth(
        owner,
        "diagram_move",
        { ...commit, sourceEtag: before.etag },
        httpCommit(owner, before.etag),
        "move stale",
      );
      assert.equal(stale.code, "precondition-failed");
      const moved = await ok(owner, "diagram_move", commit);
      const after = await httpDocument(owner, doc.id);
      assert.deepEqual(moved.document, asWritten(after.value));
      assert.equal(moved.etag, after.etag);
      assert.equal(after.value.folderId, annex.id);
      assert.equal(after.value.kind, "doc");
    },
  );

  await t.test(
    "diagram_trash and deleted_restore: a document, under the deletion routes' rules",
    async () => {
      const text = "# Trash me {#trash}\n\nStill here after a restore.\n";
      const doc = await create(team.id, "Trash me", "doc", text);
      const first = await httpDocument(owner, doc.id);
      const renamed = await send(
        owner,
        "PATCH",
        `/api/v1/documents/${doc.id}`,
        { title: "Trash me now" },
        { "If-Match": first.etag },
      );
      assert.equal(renamed.status, 200, renamed.body);
      const live = renamed.headers.etag;
      const del = (who, etag) => () =>
        send(who, "DELETE", `/api/v1/documents/${doc.id}`, undefined, {
          "If-Match": etag,
        });
      // A reader and a contributor (neither author nor folder owner) may
      // not delete the shared document: the DELETE route's answers.
      await refusedBoth(
        reader,
        "diagram_trash",
        { documentId: doc.id, etag: live },
        del(reader, live),
        "trash reader",
      );
      const notAuthor = await refusedBoth(
        contributor,
        "diagram_trash",
        { documentId: doc.id, etag: live },
        del(contributor, live),
        "trash contributor",
      );
      assert.notEqual(notAuthor.code, "invalid-request");
      await sameNotFound(
        "diagram_trash",
        (id) => ({ documentId: id, etag: live }),
        doc.id,
      );
      const stale = await refusedBoth(
        owner,
        "diagram_trash",
        { documentId: doc.id, etag: first.etag },
        del(owner, first.etag),
        "trash stale",
      );
      assert.equal(stale.code, "precondition-failed");
      // The owner trashes it; the tombstone reads back with the same etag.
      const trashed = await ok(owner, "diagram_trash", {
        documentId: doc.id,
        etag: live,
      });
      const tombstone = await get(owner, `/api/v1/deleted-documents/${doc.id}`);
      assert.equal(tombstone.status, 200, tombstone.body);
      assert.equal(trashed.etag, tombstone.headers.etag);
      assert.equal(tombstone.json.kind, "doc");
      assert.equal(
        (await get(owner, `/api/v1/documents/${doc.id}`)).status,
        404,
      );

      // Restore: the same rules as POST .../restore-deleted.
      const restore = (who, etag) => () =>
        send(
          who,
          "POST",
          `/api/v1/documents/${doc.id}/restore-deleted`,
          {},
          { "If-Match": etag },
        );
      const deletedArgs = (etag, documentId = doc.id) => ({
        documentId,
        etag,
      });
      await refusedBoth(
        reader,
        "deleted_restore",
        deletedArgs(trashed.etag),
        restore(reader, trashed.etag),
        "restore-deleted reader",
      );
      await refusedBoth(
        contributor,
        "deleted_restore",
        deletedArgs(trashed.etag),
        restore(contributor, trashed.etag),
        "restore-deleted contributor",
      );
      await sameNotFound(
        "deleted_restore",
        (id) => deletedArgs(trashed.etag, id),
        doc.id,
      );
      const staleRestore = await refusedBoth(
        owner,
        "deleted_restore",
        deletedArgs(live),
        restore(owner, live),
        "restore-deleted stale",
      );
      assert.equal(staleRestore.code, "precondition-failed");
      const restored = await ok(
        owner,
        "deleted_restore",
        deletedArgs(trashed.etag),
      );
      const after = await httpDocument(owner, doc.id);
      assert.deepEqual(restored.document, asWritten(after.value));
      assert.equal(restored.etag, after.etag);
      assert.equal(after.value.kind, "doc");
      const head = await get(
        owner,
        `/api/v1/documents/${doc.id}/revisions/${after.value.headRevisionId}`,
      );
      assert.equal(head.json.yaml, text);
    },
  );

  await t.test(
    "DG-673: diagram_move takes a folder with a file in the Trash, which deleted_restore restores in the new place",
    async () => {
      const box = await folder("Trash box", [[owner, "folder-owner"]], {
        parentId: team.id,
      });
      const part = await create(
        box.id,
        "Part in the Trash",
        "component",
        'diagram: "1"\ntitle: Part\ncomponent:\n  description: ""\nnodes:\n  - id: queue\nedges: []\n',
      );
      // A living diagram uses the part, and moves along with it.
      const reference = `ws/${part.id}`;
      const { document: user } = await ok(owner, "diagram_create", {
        folderId: box.id,
        title: "Uses the part",
        yaml: `diagram: "1"\ntitle: User\nnodes:\n  - id: q\n    ref: ${reference}\nedges: []\n`,
        schemaVersion: "1",
        dependencySelections: [
          {
            kind: "diagram",
            reference,
            source: {
              type: "revision",
              documentId: part.id,
              revisionId: part.headRevisionId,
            },
          },
        ],
      });
      await ok(owner, "diagram_trash", {
        documentId: part.id,
        etag: (await httpDocument(owner, part.id)).etag,
      });
      const args = {
        resourceType: "folder",
        resourceId: box.id,
        destinationFolderId: annex.id,
      };
      // The route's preview says the same about the same folder.
      const said = ({
        broadensAccess,
        blockedRestrictedHistory,
        locksOutDiagramUsers,
      }) => ({
        broadensAccess,
        blockedRestrictedHistory,
        locksOutDiagramUsers,
      });
      const overHttp = await send(
        owner,
        "POST",
        `/api/v1/folders/${box.id}/move-preview`,
        { destinationFolderId: annex.id },
      );
      assert.equal(overHttp.status, 200, overHttp.body);
      const { preview } = await ok(owner, "diagram_move", args);
      assert.deepEqual(said(preview), said(overHttp.json));
      assert.equal(preview.broadensAccess, false);
      assert.equal(preview.blockedRestrictedHistory, false);
      const moved = await ok(owner, "diagram_move", commitOf(preview, box.id));
      assert.equal(moved.folder.parentId, annex.id);
      // The part is still in the Trash, and comes back where its folder is now.
      await refused(
        owner,
        "diagram_read",
        { documentId: part.id },
        "not-found",
      );
      const tombstone = await get(
        owner,
        `/api/v1/deleted-documents/${part.id}`,
      );
      assert.equal(tombstone.status, 200, tombstone.body);
      const restored = await ok(owner, "deleted_restore", {
        documentId: part.id,
        etag: tombstone.headers.etag,
      });
      assert.equal(restored.document.folderId, box.id);
      await httpDocument(owner, part.id);
      // The diagram that uses it opens again, in the folder it moved with.
      assert.equal((await httpDocument(owner, user.id)).value.folderId, box.id);
    },
  );

  await t.test(
    "DG-673: diagram_move into Public names the Trash when a file there may not go, in preview and commit",
    async () => {
      await ok(gail, "public_get");
      const target = (await ok(gail, "workspace_tree")).folders.find(
        (f) => f.slot === "public-assets",
      );
      const home = await folder("Gail's team", [[gail, "folder-owner"]], {
        lead: gail,
      });
      const box = await folder("Off box", [[gail, "folder-owner"]], {
        lead: gail,
        parentId: home.id,
      });
      const made = await send(gail, "POST", "/api/v1/documents", {
        folderId: box.id,
        title: "Off in the Trash",
        kind: "diagram",
        yaml: 'brand: off\ndiagram: "1"\ntitle: Off\nnodes:\n  - id: a\n',
        schemaVersion: "1",
        dependencySelections: [],
      });
      assert.equal(made.status, 201, made.body);
      const off = made.json;
      const submitted = await send(gail, "POST", "/api/v1/proposals", {
        targetDocumentId: off.id,
        submittedDocumentId: off.id,
        submittedRevisionId: off.headRevisionId,
        expectedPublicationId: null,
        summary: "First version",
      });
      assert.equal(submitted.status, 201, submitted.body);
      const path = `/api/v1/proposals/${submitted.json.id}`;
      const approved = await send(
        gail,
        "POST",
        `${path}/approve`,
        {
          expectedPublicationId: null,
          submittedRevisionId: off.headRevisionId,
          comment: "",
        },
        {
          "If-Match": (await get(gail, path)).headers.etag,
          "Idempotency-Key": randomUUID(),
        },
      );
      assert.equal(approved.status, 201, approved.body);
      await ok(gail, "diagram_trash", {
        documentId: off.id,
        etag: (await httpDocument(gail, off.id)).etag,
      });
      const allowInPublic = (allowed) =>
        db.query(
          "INSERT INTO brand_settings(tenant_id,off_brand_public,folder_systems_public,updated_by) VALUES($1,$2,false,$3) ON CONFLICT (tenant_id) DO UPDATE SET off_brand_public=$2,updated_by=$3,version=brand_settings.version+1,updated_at=clock_timestamp()",
          [tenantId, allowed, gail.actor.id],
        );
      const args = {
        resourceType: "folder",
        resourceId: box.id,
        destinationFolderId: target.id,
      };
      const namesTheTrash = async (input) => {
        const value = await refused(
          gail,
          "diagram_move",
          input,
          "invalid-request",
        );
        assert.equal(value.rule, "public-move-trashed", JSON.stringify(value));
        assert.match(value.hint, /in the Trash/);
      };
      await allowInPublic(false);
      await namesTheTrash(args);
      await allowInPublic(true);
      const { preview } = await ok(gail, "diagram_move", args);
      await allowInPublic(false);
      const commit = {
        ...commitOf(preview, box.id),
        acknowledgeExposure: true,
      };
      // Without editLive a commit into Public goes no further, and says nothing of the Trash.
      const unconfirmed = await refused(
        gail,
        "diagram_move",
        commit,
        "conflict",
      );
      assert.equal(unconfirmed.reason, "public-live-edit-required");
      assert.doesNotMatch(JSON.stringify(unconfirmed), /trash/i);
      await namesTheTrash({ ...commit, editLive: true });
      const still = await get(gail, `/api/v1/folders/${box.id}`);
      assert.equal(still.json.parentId, home.id, still.body);
    },
  );

  await t.test(
    "history_restore: a document's older revision, under the restore route's rules",
    async () => {
      const older = "# Restore me {#restore}\n\nThe first text.\n";
      const newer = "# Restore me {#restore}\n\nThe second text.\n";
      const doc = await create(team.id, "Restore me", "doc", older);
      const first = await httpDocument(owner, doc.id);
      const second = await save(owner, doc.id, newer);
      const current = await httpDocument(owner, doc.id);
      const args = (who, overrides = {}) => ({
        documentId: doc.id,
        etag: current.etag,
        revisionId: doc.headRevisionId,
        expectedRevisionId: second.id,
        ...overrides,
      });
      const http =
        (who, overrides = {}) =>
        () => {
          const { documentId, etag, ...input } = args(who, overrides);
          return send(
            who,
            "POST",
            `/api/v1/documents/${documentId}/restore`,
            { ...input, summary: "" },
            { "If-Match": etag },
          );
        };
      // A person with only read access is refused as the route refuses her.
      const byReader = await refusedBoth(
        reader,
        "history_restore",
        args(reader),
        http(reader),
        "history reader",
      );
      assert.notEqual(byReader.code, "invalid-request");
      await sameNotFound(
        "history_restore",
        (documentId) => args(outsider, { documentId }),
        doc.id,
      );
      const staleEtag = await refusedBoth(
        owner,
        "history_restore",
        args(owner, { etag: first.etag }),
        http(owner, { etag: first.etag }),
        "history stale etag",
      );
      assert.equal(staleEtag.code, "precondition-failed");
      const staleHead = await refusedBoth(
        owner,
        "history_restore",
        args(owner, { expectedRevisionId: doc.headRevisionId }),
        http(owner, { expectedRevisionId: doc.headRevisionId }),
        "history stale head",
      );
      assert.equal(staleHead.code, "conflict");
      // A revision of another document the owner can read is not one of
      // this document's: refused as the route refuses it.
      const other = await create(team.id, "Another", "doc", "# Another\n");
      await refusedBoth(
        owner,
        "history_restore",
        args(owner, { revisionId: other.headRevisionId }),
        http(owner, { revisionId: other.headRevisionId }),
        "history foreign revision",
      );
      assert.equal(
        (await httpDocument(owner, doc.id)).value.headRevisionId,
        second.id,
      );
      // The owner restores the first text; HTTP reads the same revision.
      const restored = await ok(owner, "history_restore", args(owner));
      const after = await httpDocument(owner, doc.id);
      assert.equal(restored.etag, after.etag);
      assert.equal(after.value.headRevisionId, restored.revision.id);
      const revision = await get(
        owner,
        `/api/v1/documents/${doc.id}/revisions/${restored.revision.id}`,
      );
      assert.equal(revision.status, 200, revision.body);
      // MCP returns the stored revision; HTTP adds the text and the author's
      // display name. Every field MCP gives equals the route's.
      const { yaml, author, ...withoutText } = revision.json;
      assert.equal(yaml, older);
      assert.deepEqual(restored.revision, withoutText);
      assert.equal(author.id, restored.revision.actorId);
      assert.equal(
        restored.revision.restoredFromRevisionId,
        doc.headRevisionId,
      );
      // A contributor, not the author, restores as the route lets her (the
      // right to save the shared document).
      const byContributor = await ok(contributor, "history_restore", {
        documentId: doc.id,
        etag: after.etag,
        revisionId: second.id,
        expectedRevisionId: restored.revision.id,
      });
      assert.equal(byContributor.revision.restoredFromRevisionId, second.id);
    },
  );

  await t.test(
    "proposal_submit: a document is proposed under the submit route's rules, and only a person decides it",
    async () => {
      const doc = await create(team.id, "Propose me", "doc", "# Propose me\n");
      // A revision the contributor saved: the owner may not propose it.
      const theirs = await save(
        contributor,
        doc.id,
        "# Propose me\n\nTheirs.\n",
      );
      const args = (submittedRevisionId, overrides = {}) => ({
        targetDocumentId: doc.id,
        submittedRevisionId,
        expectedPublicationId: null,
        ...overrides,
      });
      const http =
        (who, submittedRevisionId, overrides = {}) =>
        () => {
          const input = args(submittedRevisionId, overrides);
          return send(who, "POST", "/api/v1/proposals", {
            ...input,
            submittedDocumentId: input.targetDocumentId,
            summary: "",
          });
        };
      const notSaver = await refusedBoth(
        owner,
        "proposal_submit",
        args(theirs.id),
        http(owner, theirs.id),
        "submit not the saver",
      );
      const explained = notSaver.issues.join("\n");
      assert.match(explained, /saved by someone else/);
      assert.match(explained, /document_write/);
      assert.doesNotMatch(explained, /diagram_write/);
      await refusedBoth(
        reader,
        "proposal_submit",
        args(theirs.id),
        http(reader, theirs.id),
        "submit reader",
      );
      // DG-343: proposal_submit answers its retry key with an error too.
      const hiddenSubmit = await sameNotFound(
        "proposal_submit",
        (id) => args(theirs.id, { targetDocumentId: id }),
        doc.id,
      );
      assert.match(hiddenSubmit.idempotencyKey, UUID);
      const mine = await save(owner, doc.id, "# Propose me\n\nMine.\n");
      const stale = await refusedBoth(
        owner,
        "proposal_submit",
        args(mine.id, { expectedPublicationId: randomUUID() }),
        http(owner, mine.id, { expectedPublicationId: randomUUID() }),
        "submit stale publication",
      );
      assert.ok(["conflict", "invalid-request"].includes(stale.code));

      // Submitted through MCP; HTTP reads the same proposal.
      const { proposal } = await ok(owner, "proposal_submit", args(mine.id));
      const read = await get(owner, `/api/v1/proposals/${proposal.id}`);
      assert.equal(read.status, 200, read.body);
      // MCP returns the stored proposal; HTTP projects it with names. Every
      // field both give is equal, and the ids behind the names match.
      for (const field of [
        "id",
        "targetDocumentId",
        "targetFolderId",
        "createdDocumentId",
        "submittedRevisionId",
        "expectedPublicationId",
        "status",
        "createdAt",
        "decisionAt",
      ]) {
        assert.deepEqual(proposal[field], read.json[field], field);
      }
      assert.equal(proposal.authorId, read.json.author.id);
      assert.equal(proposal.submittedDocumentId, read.json.targetDocumentId);
      assert.equal(proposal.decisionActorId, null);
      assert.equal(read.json.decisionActor, null);
      assert.equal(proposal.status, "submitted");
      assert.equal(proposal.submittedRevisionId, mine.id);

      // Review, every decision and the approval are a person's, in Atlas.
      const before = await counts();
      const decide = async (who, toolName, extra) => {
        const value = await refused(
          who,
          toolName,
          { proposalId: proposal.id, ...extra },
          "invalid-request",
        );
        assert.deepEqual(value.issues, [PERSON], toolName);
        assert.equal(value.hint, PUBLICATION_DECISION_HINT, toolName);
      };
      const etag = read.headers.etag;
      await decide(owner, "proposal_review", {});
      for (const decision of ["withdraw", "reject", "request-changes"])
        await decide(owner, "proposal_decide", { etag, decision });
      await decide(owner, "proposal_approve", {
        etag,
        submittedRevisionId: mine.id,
        expectedPublicationId: null,
      });
      assert.deepEqual(await counts(), before);
      const still = await get(owner, `/api/v1/proposals/${proposal.id}`);
      assert.equal(still.json.status, "submitted");
      assert.equal(still.headers.etag, etag);
      assert.equal(
        (await httpDocument(owner, doc.id)).value.publicationId,
        null,
      );
    },
  );

  await t.test(
    "proposal_submit into a Public folder: a document's new-document proposal is decided only by a person",
    async () => {
      // Gail's first read provisions the Public area.
      await ok(gail, "public_get");
      const tree = await ok(owner, "workspace_tree");
      const bySlot = (slot) => tree.folders.find((f) => f.slot === slot);
      const diagrams = bySlot("public-assets");
      // DG-297: the Personal root (before: Personal/Diagrams).
      const personal = tree.folders.find(
        (f) => f.area === "personal" && f.path === "Personal",
      );
      assert.equal(diagrams?.area, "public");
      assert.equal(personal?.area, "personal");
      const doc = await create(
        personal.id,
        "Public runbook",
        "doc",
        "# Public runbook\n\n- [ ] restart the worker\n",
      );
      // Submitted through MCP by its author.
      const { proposal } = await ok(owner, "proposal_submit", {
        targetFolderId: diagrams.id,
        submittedDocumentId: doc.id,
        submittedRevisionId: doc.headRevisionId,
        expectedPublicationId: null,
      });
      // The proposal names no document: no target and no created one yet,
      // so the guard has only its review to go by.
      const proposalOf = async (who) => {
        const read = await get(who, `/api/v1/proposals/${proposal.id}`);
        assert.equal(read.status, 200, read.body);
        return read;
      };
      const first = await proposalOf(gail);
      assert.equal(first.json.targetDocumentId, null);
      assert.equal(first.json.createdDocumentId, null);
      assert.equal(first.json.targetFolderId, diagrams.id);
      assert.equal(first.json.status, "submitted");
      // The approver cannot read the document itself.
      assert.equal(
        (await get(gail, `/api/v1/documents/${doc.id}`)).status,
        404,
      );
      const folderOf = async () => {
        const read = await get(gail, `/api/v1/folders/${diagrams.id}`);
        assert.equal(read.status, 200, read.body);
        return { folder: read.json, etag: read.headers.etag };
      };
      const state = async () => ({
        ...(await counts()),
        inFolder: (
          await db.query(
            "SELECT count(*)::int AS n FROM documents WHERE folder_id=$1",
            [diagrams.id],
          )
        ).rows[0].n,
        folder: await folderOf(),
      });
      const before = await state();
      const etags = new Map();
      // The approving administrator and the author: review, every decision
      // (withdraw included) and the approval are refused to both.
      for (const [who, label] of [
        [gail, "approver"],
        [owner, "author"],
      ]) {
        const etag = (await proposalOf(who)).headers.etag;
        etags.set(who, etag);
        const decide = async (toolName, extra) => {
          const value = await refused(
            who,
            toolName,
            { proposalId: proposal.id, ...extra },
            "invalid-request",
          );
          assert.deepEqual(value.issues, [PERSON], `${label} ${toolName}`);
          assert.equal(
            value.hint,
            PUBLICATION_DECISION_HINT,
            `${label} ${toolName}`,
          );
        };
        await decide("proposal_review", {});
        for (const decision of ["withdraw", "reject", "request-changes"])
          await decide("proposal_decide", { etag, decision });
        await decide("proposal_approve", {
          etag,
          submittedRevisionId: doc.headRevisionId,
          expectedPublicationId: null,
        });
      }
      // Nothing decided, published or created; the folder is as it was.
      assert.deepEqual(await state(), before);
      for (const who of [gail, owner]) {
        const still = await proposalOf(who);
        assert.equal(still.json.status, "submitted");
        assert.equal(still.json.createdDocumentId, null);
        assert.equal(still.headers.etag, etags.get(who));
      }
      assert.equal(
        (await httpDocument(owner, doc.id)).value.folderId,
        personal.id,
      );
    },
  );

  await t.test(
    "a document proposed through MCP that references a draft part: HTTP approval still refuses (DG-137)",
    async () => {
      const part = await create(
        team.id,
        "Draft part",
        "diagram",
        'diagram: "1"\ntitle: Draft part\nnodes:\n  - id: queue\n    title: Queue\nedges: []\n',
      );
      const doc = await create(
        team.id,
        "Uses a draft",
        "doc",
        `# Uses a draft\n\n::diagram{ref="ws/${part.id}"}\n`,
      );
      const { proposal } = await ok(owner, "proposal_submit", {
        targetDocumentId: doc.id,
        submittedRevisionId: doc.headRevisionId,
        expectedPublicationId: null,
      });
      const read = await get(owner, `/api/v1/proposals/${proposal.id}`);
      const before = await counts();
      const approve = await send(
        owner,
        "POST",
        `/api/v1/proposals/${proposal.id}/approve`,
        {
          expectedPublicationId: null,
          submittedRevisionId: doc.headRevisionId,
          comment: "",
        },
        { "If-Match": read.headers.etag, "Idempotency-Key": randomUUID() },
      );
      assert.equal(approve.status, 409, approve.body);
      assert.equal(approve.json.code, "conflict");
      assert.match(approve.json.error, new RegExp(`ws/${part.id}`));
      const viaMcp = await refused(
        owner,
        "proposal_approve",
        {
          proposalId: proposal.id,
          etag: read.headers.etag,
          submittedRevisionId: doc.headRevisionId,
          expectedPublicationId: null,
        },
        "invalid-request",
      );
      assert.deepEqual(viaMcp.issues, [PERSON]);
      assert.deepEqual(await counts(), before);
      assert.equal(
        (await get(owner, `/api/v1/proposals/${proposal.id}`)).json.status,
        "submitted",
      );
    },
  );
});
