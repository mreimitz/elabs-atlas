/**
 * DG-144 step 1: the hosted MCP document tools (document_read and find,
 * DG-331's facade that replaced reference_search) on PostgreSQL through the real composition, as an
 * owner, a reader, a person without access and with an unknown id. Proves
 * that each tool answers with exactly the person's permissions: the person
 * without access and the unknown id get the identical `not-found`; a part
 * the reader cannot read is `restricted` and says nothing about the item
 * (owner decision D9); find never offers the private document
 * and, for a query, offers exactly what GET /api/v1/search gives that
 * person; and the reference table equals the HTTP route's.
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
import { parseDocumentBody } from "../../server/managed/document-references.mjs";
import { REFERENCE_MESSAGES } from "../../server/managed/document-pins.mjs";
import {
  MCP_PATH,
  mcpAdapter,
  mcpMethodNotAllowed,
  mcpRoutes,
} from "../../server/managed/routes/mcp.mjs";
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
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-mcp-docs-db-"));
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

/** A tool error without its per-request id: what two answers must share. */
const withoutRequestId = ({ requestId, ...rest }) => {
  assert.equal(typeof requestId, "string");
  return rest;
};

test("hosted MCP document tools on PostgreSQL: the person's own permissions", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_mcp_docs_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const engineDir = await mkdtemp(
    join(tmpdir(), "atlas-managed-mcp-docs-engine-"),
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
  async function employee(displayName) {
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
      groupIds: [],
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
    reader = await employee("Rita Reader"),
    outsider = await employee("Otto Outsider");

  async function folder(folderName, grants) {
    return store.transaction(
      async (tx) => {
        const created = await tx.folders.create({
          audit: {
            actorId: owner.actor.id,
            action: "mcp-documents.fixture",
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
  const composed = composeManagedServices({
    services: { store: null, identity: configInput, cursorKeys },
    seams: {
      store,
      loadEngine: () => engine,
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
    assert.ok(result, `${toolName}: ${response.body}`);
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

  // Fixtures, written through the services and the HTTP proposal routes.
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

  const shopYaml = [
    'diagram: "1"',
    "title: Zephyr shop",
    "nodes:",
    "  - id: web",
    "    title: Web shop",
    "  - id: orders",
    "    title: Orders database",
    "edges: []",
    "story:",
    "  steps:",
    "    - id: st-abc",
    "      title: Browse",
    "      targets: [web]",
    "    - title: Order",
    "      targets: [orders]",
    "",
  ].join("\n");
  const shop = await create(team.id, "Zephyr shop", "diagram", shopYaml);
  const shopPublication = await publish(shop);
  const classified = await create(
    secret.id,
    "Classified topology",
    "diagram",
    'diagram: "1"\ntitle: Classified topology\nnodes:\n  - id: vault\n    title: Vault\nedges: []\n',
  );
  const classifiedPublication = await publish(classified);
  const runbookText = [
    "# Zephyr runbook {#overview}",
    "",
    "Body text only a reader of the runbook sees.",
    "",
    "## Steps {#steps}",
    "",
    `::diagram{ref="ws/${shop.id}"}`,
    "",
    `::diagram{ref="ws/${classified.id}"}`,
    "",
  ].join("\n");
  const runbook = await create(team.id, "Zephyr runbook", "doc", runbookText);
  const runbookPublication = await publish(runbook);
  // The private document: only its owner may read it.
  const plan = await create(
    secret.id,
    "Zephyr secret plan",
    "doc",
    "# Zephyr secret plan\n\nNothing for others.\n",
  );
  const unknown = randomUUID();
  const secretValues = [
    "Classified topology",
    "Vault",
    classified.headRevisionId,
    classifiedPublication,
    secret.id,
  ];

  await t.test("both tools are listed", async () => {
    const text = JSON.stringify({
      jsonrpc: "2.0",
      id: 0,
      method: "tools/list",
    });
    const response = await call(mcpPort, MCP_PATH, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${owner.secret}`,
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(text),
      },
      body: text,
    });
    const names = response.json.result.tools.map((entry) => entry.name);
    for (const toolName of ["document_read", "find"])
      assert.ok(names.includes(toolName), toolName);
  });

  await t.test(
    "document_read: the owner's exact Markdown, identity and references",
    async () => {
      const read = await ok(owner, "document_read", { documentId: runbook.id });
      assert.equal(read.markdown, runbookText);
      assert.equal(read.document.id, runbook.id);
      assert.equal(read.document.kind, "doc");
      assert.equal(read.document.title, "Zephyr runbook");
      assert.equal(read.document.folderId, team.id);
      assert.equal(read.revision.id, runbook.headRevisionId);
      assert.equal(read.publicationId, runbookPublication);
      assert.match(read.etag, /^"/);
      assert.equal(read.viewUrl, `${ORIGIN}/#m/doc/${runbook.id}`);
      assert.equal(read.canvasUrl, undefined);
      assert.deepEqual(
        read.references.embeds.map((embed) => embed.status),
        ["published", "published"],
      );
      assert.equal(
        read.references.embeds[1].target.publicationId,
        classifiedPublication,
      );
      // Exactly the HTTP route's table for the same person and revision.
      const http = await get(
        owner,
        `/api/v1/documents/${runbook.id}/revisions/${runbook.headRevisionId}/references`,
      );
      assert.equal(http.status, 200, http.body);
      assert.deepEqual(read.references, http.json);
      // The private document reads for its owner.
      const own = await ok(owner, "document_read", { documentId: plan.id });
      assert.equal(own.document.title, "Zephyr secret plan");
    },
  );

  await t.test(
    "document_read: a part the reader cannot read is restricted and says nothing",
    async () => {
      // A reader may read only the current publication: the tool reads that.
      const read = await ok(reader, "document_read", {
        documentId: runbook.id,
      });
      assert.equal(read.source, "publication");
      assert.equal(read.publicationId, runbookPublication);
      assert.equal(read.publication.id, runbookPublication);
      assert.equal(read.etag, undefined);
      assert.equal(read.document.kind, "doc");
      assert.equal(read.markdown, runbookText);
      assert.deepEqual(
        read.references.embeds.map((embed) => embed.status),
        ["published", "restricted"],
      );
      assert.equal(
        read.references.embeds[0].target.publicationId,
        shopPublication,
      );
      assert.deepEqual(read.references.embeds[1], {
        directive: 1,
        name: "diagram",
        reference: `ws/${classified.id}`,
        status: "restricted",
      });
      const json = JSON.stringify(read.references);
      for (const value of secretValues)
        assert.equal(json.includes(value), false, value);
      // Exactly the publication route's table for the reader.
      const http = await get(
        reader,
        `/api/v1/publications/${runbookPublication}/references`,
      );
      assert.equal(http.status, 200, http.body);
      assert.deepEqual(read.references, http.json);
      for (const [view, served] of [
        ["live", "live"],
        ["pinned", "approved"],
      ]) {
        const viewed = await ok(reader, "document_read", {
          documentId: runbook.id,
          view,
        });
        assert.equal(viewed.references.view, served);
        assert.equal(viewed.references.embeds[1].status, "restricted");
        const route = await get(
          reader,
          `/api/v1/publications/${runbookPublication}/references?view=${served}`,
        );
        assert.deepEqual(viewed.references, route.json);
      }
      // A historical revision is the head's read: refused alike.
      await refused(
        reader,
        "document_read",
        { documentId: runbook.id, revisionId: runbook.headRevisionId },
        "not-found",
      );
    },
  );

  await t.test(
    "document_read: no access and an unknown id get the identical not-found",
    async () => {
      const missing = await refused(
        outsider,
        "document_read",
        { documentId: unknown },
        "not-found",
      );
      for (const [who, documentId] of [
        [outsider, runbook.id],
        [outsider, plan.id],
        [reader, plan.id],
        [outsider, shop.id],
      ]) {
        const denied = await refused(
          who,
          "document_read",
          { documentId },
          "not-found",
        );
        assert.deepEqual(withoutRequestId(denied), withoutRequestId(missing));
      }
      // A readable diagram is refused as the wrong kind, naming diagram_read.
      for (const who of [owner, reader]) {
        const wrong = await refused(
          who,
          "document_read",
          { documentId: shop.id },
          "invalid-request",
        );
        assert.match(wrong.issues.join(" "), /diagram_read/);
      }
    },
  );

  await t.test("find parts: parts as the person reads them", async () => {
    const parts = await ok(reader, "find", {
      verb: "parts",
      documentId: shop.id,
    });
    assert.equal(parts.document.source, "publication");
    assert.equal(parts.document.publicationId, shopPublication);
    assert.deepEqual(
      parts.parts.map((part) => `${part.type}:${part.id ?? ""}`),
      [
        "diagram:",
        "story:",
        "step:st-abc",
        "step:",
        "element:web",
        "element:orders",
      ],
    );
    const idless = parts.parts[3];
    assert.equal(idless.directive, undefined);
    assert.equal(idless.note, REFERENCE_MESSAGES.stepIdless);
    for (const part of parts.parts.filter((p) => p.directive)) {
      const parsed = parseDocumentBody(`${part.directive}\n`);
      assert.deepEqual(parsed.diagnostics, [], part.directive);
      assert.equal(parsed.directives.length, 1);
      assert.equal(parsed.directives[0].attributes.ref, `ws/${shop.id}`);
    }
    const sections = await ok(owner, "find", {
      verb: "parts",
      documentId: runbook.id,
      kind: "section",
    });
    assert.deepEqual(
      sections.parts.map((part) => part.directive),
      [
        `::include{ref="ws/${runbook.id}" section="overview"}`,
        `::include{ref="ws/${runbook.id}" section="steps"}`,
      ],
    );
    assert.equal(JSON.stringify(sections).includes("Body text"), false);
    const missing = await refused(
      outsider,
      "find",
      { verb: "parts", documentId: unknown },
      "not-found",
    );
    for (const [who, documentId] of [
      [outsider, shop.id],
      [outsider, runbook.id],
      [reader, classified.id],
      [reader, plan.id],
    ]) {
      const denied = await refused(
        who,
        "find",
        { verb: "parts", documentId },
        "not-found",
      );
      assert.deepEqual(withoutRequestId(denied), withoutRequestId(missing));
    }
  });

  /** Every page of a search as GET /api/v1/search gives it. */
  const httpSearch = async (who, text) => {
    const items = [];
    let cursor = null;
    let pages = 0;
    do {
      const response = await get(
        who,
        `/api/v1/search?query=${encodeURIComponent(text)}&limit=20${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
      );
      assert.equal(response.status, 200, response.body);
      items.push(...response.json.items);
      cursor = response.json.nextCursor;
    } while (cursor && ++pages < 50);
    return items;
  };
  /**
   * Every document page of find's search verb for `args`: the listing up to
   * the catalog phase (the release catalog holds about a thousand entries,
   * none of them a document).
   */
  const toolSearch = async (who, args) => {
    const items = [];
    let cursor;
    let pages = 0;
    do {
      const page = await ok(who, "find", {
        verb: "search",
        ...args,
        ...(cursor ? { cursor } : {}),
      });
      items.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor && !cursor.startsWith("catalog.") && ++pages < 50);
    assert.ok(
      cursor === null || cursor.startsWith("catalog."),
      "the document listing ends",
    );
    return items;
  };

  await t.test(
    "find search with query offers exactly what GET /api/v1/search gives the person",
    async () => {
      for (const [who, expected] of [
        [owner, [shop.id, runbook.id, plan.id]],
        [reader, [shop.id, runbook.id]],
        [outsider, []],
      ]) {
        const http = await httpSearch(who, "zephyr");
        const offered = (await toolSearch(who, { query: "zephyr" })).filter(
          (item) => item.source === "ws",
        );
        assert.deepEqual(
          offered.map(({ id, kind, title }) => ({ id, kind, title })),
          http.map(({ id, kind, title }) => ({ id, kind, title })),
        );
        assert.deepEqual(
          offered.map((item) => item.id).sort(),
          [...expected].sort(),
        );
      }
    },
  );

  await t.test(
    "a find cursor naming a document the person cannot read answers as one naming no document",
    async () => {
      // DG-331 (review): no cursor a client writes may tell that a private
      // document exists. Since DG-481 the documents' part of a find search
      // cursor (`search.<binding>.<limit>~d<sealed>~<catalog>`) is the search
      // route's sealed cursor, so a cursor naming the private plan is refused
      // exactly as one naming a random UUID.
      const binding = createHash("sha256")
        .update("include\u0000reader\u0000")
        .digest("hex")
        .slice(0, 16);
      const search = { verb: "search", kind: "include", query: "reader" };
      const page = async (id) => {
        const result = await tool(reader, "find", {
          ...search,
          cursor: `search.${binding}.10~d${id}~-`,
        });
        assert.equal(result.ok, false, JSON.stringify(result.value));
        const { requestId, ...answer } = result.value;
        assert.match(requestId, /^[0-9a-f-]{36}$/);
        return answer;
      };
      const named = await page(plan.id);
      assert.equal(named.code, "invalid-cursor");
      assert.deepEqual(named, await page(randomUUID()));
      // Not vacuous: the same search without a cursor finds the runbook, a
      // body hit for "reader", and never the plan.
      assert.deepEqual(
        (await ok(reader, "find", search)).items.map((item) => item.id),
        [runbook.id],
      );
    },
  );

  await t.test(
    "find search without query never offers what the person cannot read",
    async () => {
      const forbidden = new Map([
        [outsider, [shop.id, runbook.id, plan.id, classified.id]],
        [reader, [plan.id, classified.id]],
      ]);
      for (const [who, hidden] of forbidden)
        for (const kind of ["any", "diagram", "include", "section"]) {
          const items = await toolSearch(who, { kind });
          const text = JSON.stringify(items);
          for (const id of hidden) assert.equal(text.includes(id), false);
          assert.equal(text.includes("Zephyr secret plan"), false);
        }
      const readerDocs = (await toolSearch(reader, { kind: "include" })).map(
        (item) => item.id,
      );
      assert.deepEqual(readerDocs, [runbook.id]);
      const ownerDocs = (await toolSearch(owner, { kind: "include" })).map(
        (item) => item.id,
      );
      // "mine" is the person's private documents; a folder document is
      // shared, so the owner's published runbook comes from the library.
      assert.ok(ownerDocs.includes(runbook.id));
    },
  );

  // DG-145 step 6: Image assets (kind "image"), created as the store's
  // createImage makes them (scripts/integration/managed-image-asset.test.mjs):
  // one validated image object, a descriptor naming its hash.
  async function imageObject() {
    const id = randomUUID(),
      objectKey = `image/${randomUUID()}`,
      bytes = randomBytes(64);
    await db.query(
      "INSERT INTO asset_objects(id,object_key,content_hash,byte_length,content_type,status) VALUES($1,$2,$3,$4,'image/png','validated')",
      [id, objectKey, `sha256:${sha(bytes)}`, bytes.length],
    );
    await db.query("INSERT INTO asset_bytes(object_key,bytes) VALUES($1,$2)", [
      objectKey,
      bytes,
    ]);
    return { id, hash: `sha256:${sha(bytes)}` };
  }
  const createImage = async (folderId, title) => {
    const picture = await imageObject();
    return (
      await content.createImage({
        actor: owner.actor,
        folderId,
        title,
        descriptor: `asset: ${picture.hash}\ntitle: ${title}\nalt: Boxes and arrows\ncaption: Quokka caption\n`,
        assetId: picture.id,
        requestId: randomUUID(),
      })
    ).value;
  };
  // The reader authors in Studio (a reader of a shared folder reads only the
  // published form, and these images are not published).
  const studio = await folder("Studio", [
    [owner, "folder-owner"],
    [reader, "contributor"],
  ]);
  const picture = await createImage(studio.id, "Quokka network");
  const hiddenPicture = await createImage(secret.id, "Quokka vault picture");
  const headOf = async (id) =>
    (
      await db.query(
        "SELECT d.head_revision_id, d.version, (SELECT count(*)::int FROM revisions r WHERE r.document_id=d.id) AS revisions FROM documents d WHERE d.id=$1",
        [id],
      )
    ).rows[0];

  await t.test(
    "diagram_read, diagram_write, document_read of a revision and document_read_flattened refuse an Image asset and write nothing",
    async () => {
      const before = await headOf(picture.id);
      assert.equal(before.revisions, 1);
      const imageRefusal = (value) =>
        assert.deepEqual(
          { issues: value.issues, hint: value.hint },
          { issues: [IMAGE_REFUSAL], hint: IMAGE_HINT },
          JSON.stringify(value),
        );
      const etag = (await get(owner, `/api/v1/documents/${picture.id}`)).headers
        .etag;
      assert.equal(typeof etag, "string");
      for (const [name, args] of [
        ["diagram_read", { documentId: picture.id }],
        [
          "diagram_read",
          { documentId: picture.id, revisionId: before.head_revision_id },
        ],
        [
          "diagram_write",
          {
            documentId: picture.id,
            etag,
            expectedRevisionId: before.head_revision_id,
            yaml: 'diagram: "1"\ntitle: Overwritten\nnodes: []\nedges: []\n',
            schemaVersion: "1",
          },
        ],
        // Its head gives the document and etag (the last subtest); a
        // historical revision is refused.
        [
          "document_read",
          { documentId: picture.id, revisionId: before.head_revision_id },
        ],
        // document_write is not composed here: the document write suite
        // (managed-mcp-document-write.test.mjs) checks its refusal.
        ["document_read_flattened", { documentId: picture.id }],
      ])
        imageRefusal(await refused(owner, name, args, "invalid-request"));
      // Nothing was written: the same head, version and one revision.
      assert.deepEqual(await headOf(picture.id), before);
      // A person who cannot read the image learns nothing new: the same
      // not-found as an unknown document.
      for (const name of ["diagram_read", "document_read"]) {
        const denied = await refused(
          outsider,
          name,
          { documentId: hiddenPicture.id },
          "not-found",
        );
        const missing = await refused(
          outsider,
          name,
          { documentId: unknown },
          "not-found",
        );
        assert.deepEqual(withoutRequestId(denied), withoutRequestId(missing));
      }
    },
  );

  await t.test(
    "find search lists the Image assets a person may read with a ws/ Markdown image",
    async () => {
      for (const [who, expected] of [
        [owner, [picture, hiddenPicture]],
        [reader, [picture]],
        [outsider, []],
      ])
        for (const kind of ["image", "any"]) {
          const items = (
            await toolSearch(who, { query: "quokka", kind })
          ).filter((item) => item.source === "ws");
          assert.deepEqual(
            items
              .filter((item) => item.kind === "image")
              .map(({ id, title, reference, directive }) => ({
                id,
                title,
                reference,
                directive,
              }))
              .sort((a, b) => (a.id < b.id ? -1 : 1)),
            expected
              .map((image) => ({
                id: image.id,
                title: image.title,
                reference: `ws/${image.id}`,
                directive: `![${image.title}](ws/${image.id})`,
              }))
              .sort((a, b) => (a.id < b.id ? -1 : 1)),
            `${kind} ${JSON.stringify(items)}`,
          );
          if (who !== owner)
            assert.equal(
              JSON.stringify(items).includes(hiddenPicture.id),
              false,
            );
        }
      // Other kinds never list an image.
      for (const kind of ["diagram", "include", "section"]) {
        const items = await toolSearch(owner, { query: "quokka", kind });
        assert.ok(
          items.every((item) => item.kind !== "image"),
          `${kind}: ${JSON.stringify(items)}`,
        );
      }
      // The parts verb: an Image asset has no parts.
      const parts = await ok(reader, "find", {
        verb: "parts",
        documentId: picture.id,
      });
      assert.equal(parts.document.kind, "image");
      assert.deepEqual(parts.parts, []);
      assert.equal(JSON.stringify(parts).includes("Quokka caption"), false);
    },
  );

  await t.test(
    "document_read gives an Image asset's etag without its text; diagram_rename and diagram_trash take it",
    async () => {
      // The descriptor's text never leaves document_read.
      const descriptorText = ["Boxes and arrows", "Quokka caption", "sha256:"];
      const noText = (value) => {
        for (const text of descriptorText)
          assert.equal(JSON.stringify(value).includes(text), false, text);
      };
      // Whoever may read the head through GET /api/v1/documents/{id} gets
      // exactly its document and etag, and `design: null` (DG-611: an image
      // takes no design); anyone else that route's not-found.
      for (const [who, status] of [
        [owner, 200],
        [reader, 200], // a contributor in Studio
        [outsider, 404],
      ]) {
        const http = await get(who, `/api/v1/documents/${picture.id}`);
        assert.equal(http.status, status, http.body);
        const read = await tool(who, "document_read", {
          documentId: picture.id,
        });
        if (status === 404) {
          assert.equal(read.ok, false);
          assert.equal(read.value.code, "not-found");
          continue;
        }
        assert.equal(read.ok, true, JSON.stringify(read.value));
        assert.deepEqual(read.value, {
          source: "head",
          document: { ...http.json, design: null },
          etag: http.headers.etag,
          publicationId: null,
          viewUrl: `${ORIGIN}/#m/doc/${picture.id}`,
        });
        noText(read.value);
      }

      // End to end as the author: read, rename with that etag, read again,
      // trash with the fresh etag.
      const poster = await createImage(studio.id, "Wombat poster");
      const first = await ok(owner, "document_read", { documentId: poster.id });
      assert.equal(first.document.kind, "image");
      assert.equal(typeof first.etag, "string");
      noText(first);
      const renamed = await ok(owner, "diagram_rename", {
        documentId: poster.id,
        etag: first.etag,
        title: "Wombat poster, renamed",
      });
      assert.equal(renamed.document.title, "Wombat poster, renamed");
      assert.notEqual(renamed.etag, first.etag);
      // The etag document_read gave is the one the write checks.
      const stale = await refused(
        owner,
        "diagram_rename",
        { documentId: poster.id, etag: first.etag, title: "Stale" },
        "precondition-failed",
      );
      assert.equal(stale.code, "precondition-failed");
      const again = await ok(owner, "document_read", { documentId: poster.id });
      assert.equal(again.etag, renamed.etag);
      assert.deepEqual(again.document, { ...renamed.document, design: null });
      // Only the name changed: the same head revision.
      assert.equal(again.document.headRevisionId, poster.headRevisionId);
      const trashed = await ok(owner, "diagram_trash", {
        documentId: poster.id,
        etag: again.etag,
      });
      assert.equal(trashed.deleted, true);
      const tombstone = await get(
        owner,
        `/api/v1/deleted-documents/${poster.id}`,
      );
      assert.equal(tombstone.status, 200, tombstone.body);
      assert.equal(tombstone.json.kind, "image");
      assert.equal(trashed.etag, tombstone.headers.etag);
      // A trashed image reads as an unknown document does.
      const gone = await refused(
        owner,
        "document_read",
        { documentId: poster.id },
        "not-found",
      );
      const missing = await refused(
        owner,
        "document_read",
        { documentId: unknown },
        "not-found",
      );
      assert.deepEqual(withoutRequestId(gone), withoutRequestId(missing));

      // A person who may read only an image's current publication (a reader
      // in Team) gets the Image asset refusal and no etag; with a revisionId
      // the same not-found as an unknown document.
      const published = await createImage(team.id, "Wombat team poster");
      await publish(published);
      assert.equal(
        (await get(reader, `/api/v1/documents/${published.id}`)).status,
        404,
      );
      const asReader = await refused(
        reader,
        "document_read",
        { documentId: published.id },
        "invalid-request",
      );
      assert.deepEqual(
        { issues: asReader.issues, hint: asReader.hint },
        { issues: [IMAGE_REFUSAL], hint: IMAGE_HINT },
      );
      assert.equal(asReader.etag, undefined);
      noText(asReader);
      const namedRevision = await refused(
        reader,
        "document_read",
        { documentId: published.id, revisionId: published.headRevisionId },
        "not-found",
      );
      const unknownRevision = await refused(
        reader,
        "document_read",
        { documentId: unknown, revisionId: published.headRevisionId },
        "not-found",
      );
      assert.deepEqual(
        withoutRequestId(namedRevision),
        withoutRequestId(unknownRevision),
      );
    },
  );
});
