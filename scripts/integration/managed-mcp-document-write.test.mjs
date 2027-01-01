/**
 * DG-144 step 3: the hosted MCP document write tools (document_write,
 * document_create, template_fields, document_validate) on PostgreSQL through
 * the real composition. Proves that each tool answers with exactly the
 * person's permissions and the HTTP routes' answers: a valid write and a
 * template create read back exactly; a reader's write, a stale etag or
 * revision, a shared invalid save and a placement into Components or Catalog
 * are refused as POST /api/v1/documents(/{id}/revisions) refuses them for the
 * same person; a private invalid draft saves; every template id that is not
 * a published Markdown document in Public/Templates the person may read gets
 * the identical not-found; and a refused fill saves nothing.
 */
import { personalFolders } from "./personal-folders.mjs";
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
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import {
  MCP_PATH,
  flowAdapter,
  mcpAdapter,
  mcpMethodNotAllowed,
  mcpRoutes,
} from "../../server/managed/routes/mcp.mjs";
import { PLACEHOLDER_TEXT_MAX_BYTES } from "../../server/managed/mcp/document-write-tools.mjs";
import { OWNED_CHART_REFUSALS } from "../../server/managed/owned-charts.mjs";
import { IMAGE_HINT, IMAGE_REFUSAL } from "../../server/managed/mcp/errors.mjs";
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
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-mcp-write-db-"));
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
/**
 * A write tool's error without its per-call ids: what two answers must share. Each is checked
 * here: the request id, and the retry key every write answer returns, an error too (DG-343;
 * generated per call when the call sends none).
 */
const withoutCallIds = ({ requestId, idempotencyKey, ...rest }) => {
  assert.equal(typeof requestId, "string");
  assert.match(idempotencyKey, UUID);
  return rest;
};

test("hosted MCP document write tools on PostgreSQL: the person's own permissions and the routes' answers", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_mcp_docw_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const engineDir = await mkdtemp(
    join(tmpdir(), "atlas-managed-mcp-write-engine-"),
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
  // (the HTTP routes) and by an API-key secret (MCP) as the same actor. The
  // owner is an administrator (the Public area and its Templates).
  const adminGroup = randomUUID();
  const now = Date.now();
  const bySession = new Map();
  const bySecret = new Map();
  const evidence = new Map();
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
  const owner = await employee("Olga Owner", [adminGroup]),
    reader = await employee("Rita Reader"),
    outsider = await employee("Otto Outsider");

  async function folder(folderName, grants) {
    return store.transaction(
      async (tx) => {
        const created = await tx.folders.create({
          audit: {
            actorId: owner.actor.id,
            action: "mcp-document-write.fixture",
            requestId: randomUUID(),
          },
          name: folderName,
          ownerIds: [owner.actor.id],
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
  }
  const team = await folder("Team", [
    [owner, "folder-owner"],
    [reader, "reader"],
  ]);
  const secret = await folder("Secret", [[owner, "folder-owner"]]);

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
  // MCP over the same composed adapters, references included, plus the
  // content-engine flow adapter the composition passes to its own /mcp.
  const mcp = mcpAdapter({
    ...composed.dependencies,
    flow: flowAdapter({ loadEngine: () => engine }),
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
  const post = (who, path, body, extra = {}) => {
    const text = JSON.stringify(body);
    return call(appPort, path, {
      method: "POST",
      headers: {
        Cookie: `__Host-atlas_session=${who.token}`,
        Origin: ORIGIN,
        "X-CSRF-Token": who.csrf,
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(text),
        ...extra,
      },
      body: text,
    });
  };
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
    assert.ok(result, response.body);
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
      `${toolName}: ${JSON.stringify(result.value).slice(0, 2000)}`,
    );
    return result.value;
  };
  const refused = async (who, toolName, args, code) => {
    const result = await tool(who, toolName, args);
    assert.equal(result.ok, false, `${toolName} should fail`);
    assert.equal(result.value.code, code, JSON.stringify(result.value));
    return result.value;
  };
  /** The tool's refusal is the HTTP route's for the same person. */
  const sameAsRoute = (value, http, status) => {
    assert.equal(http.status, status, http.body);
    assert.equal(value.code, http.json.code, http.body);
    assert.equal(typeof value.error, "string");
    assert.equal(value.error, http.json.error, http.body);
  };
  const saveOverHttp = (who, documentId, etag, input) =>
    post(
      who,
      `/api/v1/documents/${documentId}/revisions`,
      { schemaVersion: "1", summary: "", ...input },
      { "If-Match": etag },
    );
  const headOf = async (documentId) =>
    (
      await db.query("SELECT head_revision_id FROM documents WHERE id=$1", [
        documentId,
      ])
    ).rows[0].head_revision_id;
  // Fixtures, written through the services and the HTTP proposal routes.
  const services = { store, tenantId, clock: Date.now, administratorEvidence };
  const content = createContentServices({ ...services, ...compatibility });
  const folders = createFolderServices({ ...services, directory });
  const pub = Object.fromEntries(
    Object.entries(
      (
        await folders.ensurePublicArea({
          actor: owner.actor,
          requestId: randomUUID(),
        })
      ).children,
    ).map(([slot, f]) => [slot, f.id]),
  );
  // DG-299: the Catalog is its own area beside Public.
  pub.catalog = (
    await folders.ensureCatalogArea({
      actor: owner.actor,
      requestId: randomUUID(),
    })
  ).value.id;
  const personal = Object.fromEntries(
    Object.entries(
      (
        await personalFolders(folders, {
          actor: owner.actor,
          requestId: randomUUID(),
        })
      ).children,
    ).map(([slot, f]) => [slot, f.id]),
  );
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
  const publish = async (document) => {
    const submitted = await post(owner, "/api/v1/proposals", {
      targetDocumentId: document.id,
      submittedDocumentId: document.id,
      submittedRevisionId: document.headRevisionId,
      expectedPublicationId: null,
      summary: "Publish",
    });
    assert.equal(submitted.status, 201, submitted.body);
    const proposal = submitted.json;
    const read = await get(owner, `/api/v1/proposals/${proposal.id}`);
    const approved = await post(
      owner,
      `/api/v1/proposals/${proposal.id}/approve`,
      {
        expectedPublicationId: proposal.expectedPublicationId,
        submittedRevisionId: proposal.submittedRevisionId,
        comment: "Approved",
      },
      { "If-Match": read.headers.etag, "Idempotency-Key": randomUUID() },
    );
    assert.equal(approved.status, 201, approved.body);
    return (
      await db.query("SELECT publication_id FROM documents WHERE id=$1", [
        document.id,
      ])
    ).rows[0].publication_id;
  };

  const templateText =
    '---\ntitle: "{{title}}"\n---\n\n# {{title}}\n\n## Context {#s-tpl}\n\nFor {{customer}}.\n';
  const template = await create(
    pub["public-templates"],
    "Pitch template",
    "doc",
    templateText,
  );
  await publish(template);
  const draftTemplate = await create(
    pub["public-templates"],
    "Draft template",
    "doc",
    "# Draft {#s-drf}\n",
  );
  const note = await create(
    team.id,
    "Team note",
    "doc",
    "# Team note {#s-top}\n\nBody.\n",
  );
  const notePublication = await publish(note);
  const hidden = await create(
    secret.id,
    "Secret note",
    "doc",
    "# Secret note {#s-sec}\n",
  );
  await publish(hidden);
  const shop = await create(
    team.id,
    "Shop",
    "diagram",
    'diagram: "1"\ntitle: Shop\nnodes:\n  - id: web\n    title: Web\nedges: []\n',
  );
  const unknown = randomUUID();

  await t.test(
    "an owner's write reads back exactly, and the same text saves nothing",
    async () => {
      const before = await ok(owner, "document_read", { documentId: note.id });
      const text = "# Team note {#s-top}\n\nBody, changed.\n\n## Added\n";
      const written = await ok(owner, "document_write", {
        documentId: note.id,
        etag: before.etag,
        expectedRevisionId: before.document.headRevisionId,
        text,
        summary: "From MCP",
        reviewBasePublicationId: notePublication,
      });
      assert.equal(written.headingIdsAdded.length, 1);
      assert.notEqual(written.headingIdsAdded[0], "s-top");
      assert.deepEqual(written.headingIdsRemoved, []);
      const after = await ok(owner, "document_read", { documentId: note.id });
      assert.equal(
        after.markdown,
        text.replace(
          "## Added\n",
          `## Added {#${written.headingIdsAdded[0]}}\n`,
        ),
      );
      assert.equal(after.document.headRevisionId, written.revision.id);
      assert.equal(after.etag, written.etag);
      const same = await ok(owner, "document_write", {
        documentId: note.id,
        etag: after.etag,
        expectedRevisionId: after.document.headRevisionId,
        text: after.markdown,
      });
      assert.deepEqual(same, {
        unchanged: true,
        revisionId: after.document.headRevisionId,
      });
      assert.equal(await headOf(note.id), written.revision.id);
    },
  );

  await t.test(
    "a reader's or outsider's write, a stale etag and a stale revision are the route's answers",
    async () => {
      const current = await ok(owner, "document_read", { documentId: note.id });
      const input = {
        expectedRevisionId: current.document.headRevisionId,
        yaml: "# Changed {#s-chg}\n",
      };
      const args = {
        documentId: note.id,
        etag: current.etag,
        expectedRevisionId: current.document.headRevisionId,
        text: input.yaml,
      };
      for (const who of [reader, outsider]) {
        const http = await saveOverHttp(who, note.id, current.etag, input);
        const value = await tool(who, "document_write", args);
        assert.equal(value.ok, false);
        sameAsRoute(value.value, http, http.status);
        assert.ok([403, 404].includes(http.status), http.body);
      }
      // The outsider's answer is the unknown document's.
      const missing = await tool(outsider, "document_write", {
        ...args,
        documentId: unknown,
      });
      const denied = await tool(outsider, "document_write", args);
      assert.deepEqual(
        withoutCallIds(denied.value),
        withoutCallIds(missing.value),
      );
      const staleEtag = `"${"x".repeat(43)}"`;
      sameAsRoute(
        await refused(
          owner,
          "document_write",
          { ...args, etag: staleEtag },
          "precondition-failed",
        ),
        await saveOverHttp(owner, note.id, staleEtag, input),
        412,
      );
      const stale = { ...args, expectedRevisionId: note.headRevisionId };
      sameAsRoute(
        await refused(owner, "document_write", stale, "conflict"),
        await saveOverHttp(owner, note.id, current.etag, {
          ...input,
          expectedRevisionId: note.headRevisionId,
        }),
        409,
      );
      assert.equal(await headOf(note.id), current.document.headRevisionId);
    },
  );

  await t.test(
    "a shared invalid save is refused with diagnostics; a private invalid draft saves",
    async () => {
      const current = await ok(owner, "document_read", { documentId: note.id });
      const invalid = "---\n- not\n- a mapping\n---\n# Draft {#s-drf}\n";
      const value = await tool(owner, "document_write", {
        documentId: note.id,
        etag: current.etag,
        expectedRevisionId: current.document.headRevisionId,
        text: invalid,
      });
      assert.equal(value.ok, false);
      const http = await saveOverHttp(owner, note.id, current.etag, {
        expectedRevisionId: current.document.headRevisionId,
        yaml: invalid,
      });
      sameAsRoute(value.value, http, http.status);
      assert.equal(value.value.code, "validation-failed", http.body);
      assert.ok(value.value.diagnosticCount >= 1, JSON.stringify(value.value));
      assert.ok(value.value.diagnostics[0].code, JSON.stringify(value.value));
      assert.equal(await headOf(note.id), current.document.headRevisionId);

      const copied = await content.copy({
        actor: owner.actor,
        input: {
          sourcePublicationId: notePublication,
          destinationFolderId: personal["personal-diagrams"],
        },
        destinationFolderId: personal["personal-diagrams"],
        requestId: randomUUID(),
      });
      const draftId = copied.value.documentId;
      const draft = await ok(owner, "document_read", { documentId: draftId });
      assert.equal(draft.document.visibility, "private");
      const saved = await ok(owner, "document_write", {
        documentId: draftId,
        etag: draft.etag,
        expectedRevisionId: draft.document.headRevisionId,
        text: invalid,
      });
      const back = await ok(owner, "document_read", { documentId: draftId });
      assert.equal(back.markdown, invalid);
      assert.equal(back.document.headRevisionId, saved.revision.id);
    },
  );

  await t.test(
    "document_write refuses a diagram, naming diagram_write, and saves nothing",
    async () => {
      const read = await get(owner, `/api/v1/documents/${shop.id}`);
      assert.equal(read.status, 200, read.body);
      const value = await refused(
        owner,
        "document_write",
        {
          documentId: shop.id,
          etag: read.headers.etag,
          expectedRevisionId: shop.headRevisionId,
          text: "# Not a diagram\n",
        },
        "invalid-request",
      );
      assert.match(JSON.stringify(value), /diagram_write/);
      assert.equal(await headOf(shop.id), shop.headRevisionId);
    },
  );

  await t.test(
    "a create into the Catalog is the route's refusal; Assets and the former Personal folders take a document",
    async () => {
      // DG-298: Public's Assets section takes every ordinary kind, and
      // DG-297: the former Personal Components and Catalog folders are
      // ordinary folders. A document is refused only in the Catalog (DG-299).
      for (const folderId of [
        pub["public-assets"],
        personal["personal-components"],
        personal["personal-catalog"],
      ]) {
        // DG-315: a create in Public without editLive lands in Personal.
        const created = await ok(owner, "document_create", {
          folderId,
          title: "Taken",
          ...(folderId === pub["public-assets"] ? { editLive: true } : {}),
        });
        assert.equal(created.document.folderId, folderId);
        assert.equal(created.document.kind, "doc");
      }
      for (const folderId of [pub.catalog]) {
        const value = await tool(owner, "document_create", {
          folderId,
          title: "Refused",
          editLive: true,
        });
        assert.equal(value.ok, false, folderId);
        const http = await post(owner, "/api/v1/documents", {
          folderId,
          title: "Refused",
          kind: "doc",
          yaml: "# Refused\n",
          schemaVersion: "1",
          dependencySelections: [],
        });
        sameAsRoute(value.value, http, http.status);
        assert.ok(http.status >= 400 && http.status < 500, http.body);
      }
    },
  );

  await t.test(
    "an unreadable template is an unknown one; a readable document that is none says why",
    async () => {
      const answer = async (who, templateDocumentId, code) =>
        withoutCallIds(
          await refused(
            who,
            "document_create",
            {
              folderId: team.id,
              title: "From template",
              from: { kind: "template", templateDocumentId },
            },
            code,
          ),
        );
      for (const who of [owner, reader]) {
        const missing = await answer(who, unknown, "not-found");
        // What the person may not read: a document of a closed folder, and the
        // diagram, which is another person's unpublished draft.
        if (who !== owner)
          for (const id of [hidden.id, shop.id])
            assert.deepEqual(await answer(who, id, "not-found"), missing, id);
        // DG-557: a readable doc outside Templates, and a readable diagram.
        for (const id of who === owner ? [note.id, shop.id] : [note.id])
          assert.equal(
            (await answer(who, id, "conflict")).error,
            OWNED_CHART_REFUSALS["template-kind"],
          );
      }
      const missing = await answer(outsider, unknown, "not-found");
      for (const id of [note.id, shop.id, hidden.id])
        assert.deepEqual(await answer(outsider, id, "not-found"), missing, id);
      assert.equal(
        (await answer(owner, draftTemplate.id, "conflict")).error,
        OWNED_CHART_REFUSALS["template-unpublished"],
      );
    },
  );

  let fromTemplate;
  await t.test(
    "a template create reads back as the filled published text, with no link back",
    async () => {
      const title = 'Pitch "A"';
      const created = await ok(owner, "document_create", {
        folderId: team.id,
        title,
        from: { kind: "template", templateDocumentId: template.id },
      });
      fromTemplate = created.document;
      assert.equal(fromTemplate.kind, "doc");
      assert.equal(fromTemplate.folderId, team.id);
      const read = await ok(owner, "document_read", {
        documentId: fromTemplate.id,
      });
      // DG-317: the template was stored with an id on every heading, so the
      // filled copy has them all and the create adds none.
      const stored = await ok(owner, "document_read", {
        documentId: template.id,
      });
      assert.match(stored.markdown, /^# \{\{title\}\} \{#s-[a-z0-9]+\}$/m);
      const filled = engine.fillPlaceholder(stored.markdown, "title", title);
      assert.equal(read.markdown, filled);
      assert.deepEqual(created.headingIdsAdded, []);
      assert.match(read.markdown, /^# Pitch "A" \{#s-[a-z0-9]+\}$/m);
      assert.ok(!JSON.stringify(read.document).includes(template.id));
      // The title cannot go into a key of the header without changing it.
      const keyed = await create(
        pub["public-templates"],
        "Keyed template",
        "doc",
        '---\n"{{title}}": 1\nb: 2\n---\n\n# Keyed {#s-key}\n',
      );
      await publish(keyed);
      const bad = await refused(
        owner,
        "document_create",
        {
          folderId: team.id,
          title: "b",
          from: { kind: "template", templateDocumentId: keyed.id },
        },
        "conflict",
      );
      assert.equal(bad.error, OWNED_CHART_REFUSALS["template-title"]);
    },
  );

  await t.test(
    "template_fields lists and fills; a fill that changes another value saves nothing",
    async () => {
      const listed = await ok(owner, "template_fields", {
        documentId: fromTemplate.id,
      });
      assert.deepEqual(
        listed.placeholders.map((p) => [p.name, p.count, p.occurrences[0].in]),
        [["customer", 1, "body"]],
      );
      const read = await ok(owner, "document_read", {
        documentId: fromTemplate.id,
      });
      const filled = await ok(owner, "template_fields", {
        documentId: fromTemplate.id,
        etag: read.etag,
        expectedRevisionId: read.document.headRevisionId,
        values: { customer: "ACME" },
      });
      const back = await ok(owner, "document_read", {
        documentId: fromTemplate.id,
      });
      assert.equal(
        back.markdown,
        read.markdown.replace("{{customer}}", "ACME"),
      );
      assert.equal(back.document.headRevisionId, filled.revision.id);

      const keyed = await create(
        team.id,
        "Keyed",
        "doc",
        '---\n"{{k}}": 1\nb: 2\n---\n\n# Keyed {#s-key}\n\n{{k}}\n',
      );
      const keyedRead = await ok(owner, "document_read", {
        documentId: keyed.id,
      });
      const value = await refused(
        owner,
        "template_fields",
        {
          documentId: keyed.id,
          etag: keyedRead.etag,
          expectedRevisionId: keyed.headRevisionId,
          values: { k: "b" },
        },
        "invalid-request",
      );
      assert.match(value.issues[0], /^values\.k: .*nothing was saved/);
      assert.equal(await headOf(keyed.id), keyed.headRevisionId);
      // A reader does not see another person's unpublished draft: listing
      // is GET /api/v1/documents/{id}'s not-found, and a fill is the save's.
      const readerList = await refused(
        reader,
        "template_fields",
        { documentId: keyed.id },
        "not-found",
      );
      sameAsRoute(
        readerList,
        await get(reader, `/api/v1/documents/${keyed.id}`),
        404,
      );
      const http = await saveOverHttp(reader, keyed.id, keyedRead.etag, {
        expectedRevisionId: keyed.headRevisionId,
        yaml: '---\n"c": 1\nb: 2\n---\n\n# Keyed {#s-key}\n\nc\n',
      });
      const readerFill = await tool(reader, "template_fields", {
        documentId: keyed.id,
        etag: keyedRead.etag,
        expectedRevisionId: keyed.headRevisionId,
        values: { k: "c" },
      });
      assert.equal(readerFill.ok, false);
      sameAsRoute(readerFill.value, http, http.status);
      assert.equal(await headOf(keyed.id), keyed.headRevisionId);

      // Values that bring in further placeholders cannot grow the text past
      // the placeholder limit: refused before that fill, nothing saved.
      const chained = await create(
        team.id,
        "Chained",
        "doc",
        "# Chained {#s-chn}\n\n{{a}} {{b}} {{c}}\n",
      );
      const chainedRead = await ok(owner, "document_read", {
        documentId: chained.id,
      });
      const grown = await refused(
        owner,
        "template_fields",
        {
          documentId: chained.id,
          etag: chainedRead.etag,
          expectedRevisionId: chained.headRevisionId,
          values: {
            a: "{{b}}".repeat(400),
            b: "{{c}}".repeat(400),
            c: "x".repeat(2000),
          },
        },
        "request-too-large",
      );
      assert.equal(grown.limitBytes, PLACEHOLDER_TEXT_MAX_BYTES);
      assert.match(grown.hint, /\{\{b\}\}/);
      assert.equal(await headOf(chained.id), chained.headRevisionId);
    },
  );

  await t.test(
    "document_validate checks as a save or create without writing",
    async () => {
      const head = await headOf(note.id);
      const asSave = await ok(owner, "document_validate", {
        text: "# Team note {#s-top}\n\n## More\n\n{{customer}}\n",
        documentId: note.id,
      });
      assert.equal(asSave.valid, true);
      assert.equal(asSave.checked, "save");
      assert.equal(asSave.headingIdsAdded.length, 1);
      assert.deepEqual(
        asSave.information.map((i) => i.name),
        ["customer"],
      );
      assert.equal(await headOf(note.id), head);
      const invalid = await ok(owner, "document_validate", {
        text: "---\n- not\n- a mapping\n---\n# X\n",
        documentId: note.id,
      });
      assert.equal(invalid.valid, false);
      assert.ok(invalid.diagnosticCount >= 1);
      const count = async () =>
        (await db.query("SELECT count(*)::int AS n FROM documents")).rows[0].n;
      const documents = await count();
      const asCreate = await ok(owner, "document_validate", {
        text: "# New\n",
        folderId: team.id,
      });
      assert.equal(asCreate.checked, "create");
      assert.equal(asCreate.valid, true);
      await refused(
        owner,
        "document_validate",
        // DG-298: Assets takes a document; only the Catalog refuses one.
        { text: "# New\n", folderId: pub.catalog },
        "invalid-request",
      );
      // A reader cannot check a save of a document they may not save.
      const readerCheck = await tool(reader, "document_validate", {
        text: "# X\n",
        documentId: note.id,
      });
      assert.equal(readerCheck.ok, false);
      assert.equal(await count(), documents);
      assert.equal(await headOf(note.id), head);
    },
  );

  await t.test(
    "document_write, template_fields and document_validate refuse an Image asset and write nothing",
    async () => {
      // DG-145: an Image asset as the store's createImage makes it
      // (scripts/integration/managed-image-asset.test.mjs).
      const objectId = randomUUID(),
        objectKey = `image/${randomUUID()}`,
        bytes = randomBytes(64);
      await db.query(
        "INSERT INTO asset_objects(id,object_key,content_hash,byte_length,content_type,status) VALUES($1,$2,$3,$4,'image/png','validated')",
        [objectId, objectKey, `sha256:${sha(bytes)}`, bytes.length],
      );
      await db.query(
        "INSERT INTO asset_bytes(object_key,bytes) VALUES($1,$2)",
        [objectKey, bytes],
      );
      const picture = (
        await content.createImage({
          actor: owner.actor,
          folderId: team.id,
          title: "Write picture",
          descriptor: `asset: sha256:${sha(bytes)}\ntitle: Write picture\nalt: Boxes\n`,
          assetId: objectId,
          requestId: randomUUID(),
        })
      ).value;
      const head = await headOf(picture.id);
      const revisions = async () =>
        (
          await db.query(
            "SELECT count(*)::int AS n FROM revisions WHERE document_id=$1",
            [picture.id],
          )
        ).rows[0].n;
      assert.equal(await revisions(), 1);
      const etag = (await get(owner, `/api/v1/documents/${picture.id}`)).headers
        .etag;
      assert.equal(typeof etag, "string");
      for (const [name, args] of [
        [
          "document_write",
          {
            documentId: picture.id,
            etag,
            expectedRevisionId: head,
            text: "# Overwritten {#s-over}\n",
          },
        ],
        [
          "document_write",
          {
            documentId: picture.id,
            etag,
            expectedRevisionId: head,
            text: "# Overwritten {#s-over}\n",
            dryRun: true,
          },
        ],
        [
          "template_fields",
          {
            documentId: picture.id,
            etag,
            expectedRevisionId: head,
            values: { title: "x" },
          },
        ],
        ["document_validate", { text: "# X\n", documentId: picture.id }],
      ]) {
        const value = await refused(owner, name, args, "invalid-request");
        assert.deepEqual(
          { issues: value.issues, hint: value.hint },
          { issues: [IMAGE_REFUSAL], hint: IMAGE_HINT },
          `${name}: ${JSON.stringify(value)}`,
        );
      }
      // Nothing was written: the same head and still one revision.
      assert.equal(await headOf(picture.id), head);
      assert.equal(await revisions(), 1);
    },
  );
});
