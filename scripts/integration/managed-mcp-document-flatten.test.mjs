/**
 * DG-144 steps 4 and 5: document_read_flattened on PostgreSQL through the
 * real composition, as an owner, a reader, a person without access and with an
 * unknown id. The owner's text has both embedded diagrams written out; the
 * reader's has the shared one and, for the one only the owner may read, the
 * neutral note, byte-identical to the reader's text once that part is
 * deleted and naming none of its title, text or ids, and the reader's call
 * reads nothing that names it; an unknown and an unreadable document give
 * the identical not-found. Includes (step 5): a readable section is inlined,
 * each included part read as the person with the table's ids; an unreadable,
 * an unknown and a raced include give the identical note; includes stop at
 * depth 3 and at 60 embeds; the resolver's source budget is the over-budget
 * note and nothing of that part is read. A save refuses each of those states
 * (an include its saver cannot read or that does not exist, past depth 3,
 * past 60 embeds or past a byte budget), so each is reached after the save,
 * through the services and HTTP routes: a revoked grant, a deleted document,
 * an included document that grows.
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
import { createFolderServices } from "../../server/managed/folder-services.mjs";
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

test("document_read_flattened on PostgreSQL: the permissions of each person", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_mcp_flat_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const engineDir = await mkdtemp(
    join(tmpdir(), "atlas-managed-mcp-flat-engine-"),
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
  // Every adapter call the MCP tools make, with its arguments (actors as
  // their ids): the reader's flattened read must never name the private part.
  const spied = [];
  // (The composed adapters are frozen: each is copied with its methods wrapped.)
  const spy = (label, adapter) =>
    Object.fromEntries(
      Object.entries(adapter).map(([key, value]) => [
        key,
        typeof value === "function"
          ? (...args) => {
              spied.push([
                label,
                key,
                JSON.stringify(args, (k, v) => (k === "actor" ? v?.id : v)),
              ]);
              return value.apply(adapter, args);
            }
          : value,
      ]),
    );
  // A table rewrite for one call (`rewrite`), to stand in for a part lost
  // between resolving the table and reading the part.
  let rewrite = null;
  const tables = composed.dependencies.references;
  const references = Object.fromEntries(
    Object.entries(tables).map(([key, value]) => [
      key,
      typeof value === "function"
        ? async (...args) => {
            const table = await value.apply(tables, args);
            return rewrite && key === "revisionReferences"
              ? rewrite(table)
              : table;
          }
        : value,
    ]),
  );
  const mcp = mcpAdapter({
    ...composed.dependencies,
    reads: spy("reads", composed.dependencies.reads),
    proposals: spy("proposals", composed.dependencies.proposals),
    references,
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
  const send =
    (method) =>
    (who, path, body, extra = {}) => {
      const text = JSON.stringify(body);
      return call(appPort, path, {
        method,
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
  const post = send("POST"),
    put = send("PUT");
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
    "edges:",
    "  - from: web",
    "    to: orders",
    "    label: Places orders",
    "story:",
    "  steps:",
    "    - id: st-abc",
    "      title: Browse",
    "      targets: [web]",
    "",
  ].join("\n");
  const shop = await create(team.id, "Zephyr shop", "diagram", shopYaml);
  const shopPublication = await publish(shop);
  const classified = await create(
    secret.id,
    "Classified topology",
    "diagram",
    'diagram: "1"\ntitle: Classified topology\nnodes:\n  - id: vault\n    title: Vault keeper\nedges: []\n',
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
    `::element{ref="ws/${classified.id}" node=vault}`,
    "",
    "Closing prose.",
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
  const SECRETS = [
    classified.id,
    classifiedPublication,
    classified.headRevisionId,
    "Classified topology",
    "Vault keeper",
    "vault",
  ];
  const flattened = (who, args = {}) =>
    ok(who, "document_read_flattened", { documentId: runbook.id, ...args });
  /** The reads one call makes, as `[adapter, method, arguments]`. */
  const readsOf = async (run) => {
    spied.length = 0;
    const value = await run();
    return { value, calls: spied.splice(0) };
  };

  await t.test("the owner reads both parts written out", async () => {
    const value = await flattened(owner);
    assert.equal(value.source, "head");
    assert.equal(value.truncated, false);
    assert.ok(
      value.markdown.startsWith(
        "# Zephyr runbook {#overview}\n\nBody text only a reader of the runbook sees.\n\n## Steps {#steps}\n\n### Zephyr shop\n",
      ),
      value.markdown,
    );
    assert.ok(value.markdown.endsWith("\n\nClosing prose.\n"));
    for (const text of [
      "- `web`: Web shop",
      "- `orders`: Orders database",
      "- `web` → `orders`: Places orders",
      "### Classified topology",
      "- `vault`: Vault keeper",
      "### Vault keeper\n\nElement `vault` of Classified topology.",
    ])
      assert.ok(value.markdown.includes(text), text);
  });

  let readerBefore;
  await t.test(
    "the reader gets the shared part and one neutral note for the private one",
    async () => {
      const { value, calls } = await readsOf(() => flattened(reader));
      readerBefore = value.markdown;
      // A reader role reads the current publication, as document_read does.
      assert.equal(value.source, "publication");
      assert.equal(value.publicationId, runbookPublication);
      assert.ok(value.markdown.includes("- `web`: Web shop"));
      assert.ok(
        value.markdown.includes(
          "- `orders`: Orders database\n\nFlows (1):\n- `web` → `orders`: Places orders\n\n> [Part not available.]\n\n> [Part not available.]\n\nClosing prose.\n",
        ),
        value.markdown,
      );
      for (const leak of SECRETS)
        assert.ok(!value.markdown.includes(leak), `markdown names ${leak}`);
      // Only the part the table resolved was read, by its publication, and
      // nothing the reader ran named the private part.
      const partReads = calls.filter(([, method]) =>
        ["getPublicationSnapshot", "getRevision"].includes(method),
      );
      assert.deepEqual(
        partReads.map(([, method, args]) => [method, JSON.parse(args)[0]]),
        [
          [
            "getPublicationSnapshot",
            { actor: reader.actor.id, publicationId: shopPublication },
          ],
        ],
      );
      for (const [, method, args] of calls)
        for (const leak of SECRETS)
          assert.ok(!args.includes(leak), `${method} named ${leak}`);
    },
  );

  await t.test(
    "unknown and unreadable documents give the same not-found",
    async () => {
      const unknownAnswer = withoutRequestId(
        await refused(
          reader,
          "document_read_flattened",
          { documentId: unknown },
          "not-found",
        ),
      );
      assert.deepEqual(
        withoutRequestId(
          await refused(
            reader,
            "document_read_flattened",
            { documentId: plan.id },
            "not-found",
          ),
        ),
        unknownAnswer,
      );
      assert.deepEqual(
        withoutRequestId(
          await refused(
            outsider,
            "document_read_flattened",
            { documentId: runbook.id },
            "not-found",
          ),
        ),
        unknownAnswer,
      );
    },
  );

  // --- includes (step 5) -----------------------------------------------
  const folders = createFolderServices({
    store,
    tenantId,
    clock: Date.now,
    directory,
  });
  const personalOf = async (who) =>
    (await personalFolders(folders, { actor: who.actor, requestId: "p" }))
      .children["personal-diagrams"].id;
  const ownerPersonal = await personalOf(owner);
  const readerPersonal = await personalOf(reader);
  const createAs = async (who, folderId, title, text) =>
    (
      await content.create({
        actor: who.actor,
        input: {
          folderId,
          title,
          kind: "doc",
          yaml: text,
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value;
  const flatOf = async (who, documentId) =>
    readsOf(() => ok(who, "document_read_flattened", { documentId }));
  /** The part reads of one call: `[method, documentId or publicationId, actor id]`. */
  const partReadsOf = (calls) =>
    calls
      .filter(([, method]) =>
        ["getPublicationSnapshot", "getRevision"].includes(method),
      )
      .map(([, method, args]) => {
        const input = JSON.parse(args)[0];
        return [method, input.publicationId ?? input.documentId, input.actor];
      });

  const guide = await create(
    team.id,
    "Zephyr guide",
    "doc",
    [
      "# Zephyr guide {#guide}",
      "",
      "Guide intro, outside the section.",
      "",
      "## Operate {#operate}",
      "",
      "Restart the web shop first.",
      "",
      `::diagram{ref="ws/${shop.id}"}`,
      "",
      `::diagram{ref="ws/${classified.id}"}`,
      "",
      "## Appendix {#appendix}",
      "",
      "After the section.",
      "",
    ].join("\n"),
  );
  const guidePublication = await publish(guide);
  const handbook = await create(
    team.id,
    "Zephyr handbook",
    "doc",
    `# Zephyr handbook {#handbook}\n\n## Operations {#ops}\n\n::include{ref="ws/${guide.id}" section="operate"}\n\nHandbook closing.\n`,
  );
  await publish(handbook);

  await t.test(
    "a readable section is inlined, read as the person; its private part is the note",
    async () => {
      const own = (await flatOf(owner, handbook.id)).value;
      assert.ok(
        own.markdown.startsWith(
          "# Zephyr handbook {#handbook}\n\n## Operations {#ops}\n\n### Operate {#operate}\n\nRestart the web shop first.\n\n#### Zephyr shop\n",
        ),
        own.markdown,
      );
      assert.ok(own.markdown.includes("\n#### Classified topology\n"));
      assert.ok(own.markdown.endsWith("\n\nHandbook closing.\n"));
      const { value, calls } = await flatOf(reader, handbook.id);
      assert.equal(value.source, "publication");
      assert.ok(
        value.markdown.startsWith(
          "# Zephyr handbook {#handbook}\n\n## Operations {#ops}\n\n### Operate {#operate}\n\nRestart the web shop first.\n\n#### Zephyr shop\n",
        ),
        value.markdown,
      );
      assert.ok(
        value.markdown.endsWith(
          "- `web` → `orders`: Places orders\n\n> [Part not available.]\n\nHandbook closing.\n",
        ),
        value.markdown,
      );
      for (const outside of ["Guide intro", "After the section", "Appendix"])
        assert.ok(!value.markdown.includes(outside), outside);
      for (const leak of SECRETS)
        assert.ok(!value.markdown.includes(leak), `markdown names ${leak}`);
      // The included document and its figure, each read once, by the
      // publication the table names, as the reader.
      assert.deepEqual(partReadsOf(calls).slice(-2), [
        ["getPublicationSnapshot", guidePublication, reader.actor.id],
        ["getPublicationSnapshot", shopPublication, reader.actor.id],
      ]);
      for (const [, method, args] of calls)
        for (const leak of SECRETS)
          assert.ok(!args.includes(leak), `${method} named ${leak}`);
    },
  );

  /** A new revision through the content service, under the head's ETag, as the HTTP save route saves it. */
  const saveAs = async (who, documentId, text) => {
    const current = await get(who, `/api/v1/documents/${documentId}`);
    assert.equal(current.status, 200, current.body);
    await content.save({
      actor: who.actor,
      documentId,
      input: {
        expectedRevisionId: current.json.headRevisionId,
        yaml: text,
        schemaVersion: "1",
        summary: "Changed after the include was saved.",
      },
      ifMatch: current.headers.etag,
      requestId: randomUUID(),
    });
  };
  /** The HTTP delete route (to the trash), as `who`. */
  const remove = async (who, documentId) => {
    const current = await get(who, `/api/v1/documents/${documentId}`);
    assert.equal(current.status, 200, current.body);
    const removed = await call(appPort, `/api/v1/documents/${documentId}`, {
      method: "DELETE",
      headers: {
        Cookie: `__Host-atlas_session=${who.token}`,
        Origin: ORIGIN,
        "X-CSRF-Token": who.csrf,
        "If-Match": current.headers.etag,
      },
    });
    assert.ok([200, 204].includes(removed.status), removed.body);
  };
  const selection = (who) => ({
    type: "user",
    tenantId,
    objectId: who.actor.objectId,
  });
  /**
   * The save refuses a text whose includes the saver cannot read or that
   * pass a budget (DG-137/DG-142 reference errors, `invalid-content` with
   * the diagnostic `code`), so each state below is reached after its save.
   */
  const refusedCreate = (who, folderId, text, code) =>
    assert.rejects(createAs(who, folderId, "Refused", text), (error) => {
      assert.equal(error.code, "invalid-content");
      assert.ok(
        error.diagnostics?.some((d) => d.code === code),
        JSON.stringify(error.diagnostics),
      );
      return true;
    });

  await t.test(
    "an unreadable include and an unknown include give the identical note",
    async () => {
      const text = (id) =>
        `# Reader notes {#notes}\n\n## Plans {#plans}\n\n::include{ref="ws/${id}"}\n\nMy closing.\n`;
      // Saving an include of what the reader cannot read, or of an id that
      // never existed, is refused alike (`ref-missing`).
      await refusedCreate(reader, readerPersonal, text(plan.id), "ref-missing");
      await refusedCreate(
        reader,
        readerPersonal,
        text(randomUUID()),
        "ref-missing",
      );
      // So both are saved while the reader may read them: a document lent
      // through a grant (pinned by its publication) and the reader's own
      // draft (pinned directly).
      const lent = await folder("Lent", [
        [owner, "folder-owner"],
        [reader, "reader"],
      ]);
      const lentPlan = await create(
        lent.id,
        "Lent plan",
        "doc",
        "# Lent plan\n\nNothing for others.\n",
      );
      await publish(lentPlan);
      const scratch = await createAs(
        reader,
        readerPersonal,
        "Scratch",
        "# Scratch\n\nGone soon.\n",
      );
      const known = await createAs(
        reader,
        readerPersonal,
        "Notes A",
        text(lentPlan.id),
      );
      const missing = await createAs(
        reader,
        readerPersonal,
        "Notes B",
        text(scratch.id),
      );
      assert.ok(
        (await flatOf(reader, known.id)).value.markdown.includes(
          "Nothing for others.",
        ),
      );
      assert.ok(
        (await flatOf(reader, missing.id)).value.markdown.includes(
          "Gone soon.",
        ),
      );
      // Then the reader's grant is revoked (the HTTP grants route) and the
      // reader's draft is deleted: an unreadable and an unknown part now.
      const lentFolder = await get(owner, `/api/v1/folders/${lent.id}`);
      assert.equal(lentFolder.status, 200, lentFolder.body);
      const revoked = await put(
        owner,
        `/api/v1/folders/${lent.id}/grants`,
        {
          accessMode: "restricted",
          owners: [selection(owner)],
          grants: [{ principal: selection(owner), role: "folder-owner" }],
        },
        { "If-Match": lentFolder.headers.etag },
      );
      assert.equal(revoked.status, 200, revoked.body);
      await remove(reader, scratch.id);
      const restricted = await flatOf(reader, known.id);
      const unknownInclude = await flatOf(reader, missing.id);
      // The table resolved it readable, then the person's own read refused
      // (a raced deletion or a lost grant): the same note again.
      rewrite = (table) => ({
        ...table,
        embeds: table.embeds.map((embed) =>
          embed.reference === `ws/${lentPlan.id}`
            ? {
                ...embed,
                status: "draft",
                target: {
                  documentId: lentPlan.id,
                  kind: "doc",
                  title: "Notes",
                  revisionId: lentPlan.headRevisionId,
                  publicationId: null,
                },
              }
            : embed,
        ),
      });
      let raced;
      try {
        raced = await flatOf(reader, known.id);
      } finally {
        rewrite = null;
      }
      const lines = ({ value }) => value.markdown.split("\n");
      assert.deepEqual(lines(unknownInclude), lines(restricted));
      assert.deepEqual(lines(raced), lines(restricted));
      assert.equal(
        restricted.value.markdown,
        "# Reader notes {#notes}\n\n## Plans {#plans}\n\n> [Part not available.]\n\nMy closing.\n",
      );
      assert.ok(!raced.value.markdown.includes("Nothing for others"));
      // Only the raced table names the lent document, and it was read as
      // the reader (who may no longer), never otherwise.
      assert.deepEqual(partReadsOf(restricted.calls).slice(1), []);
      assert.deepEqual(partReadsOf(unknownInclude.calls).slice(1), []);
      assert.deepEqual(partReadsOf(raced.calls).slice(1), [
        ["getRevision", lentPlan.id, reader.actor.id],
      ]);
    },
  );

  await t.test(
    "includes stop at depth 3 and at 60 embeds, reading nothing past them",
    async () => {
      // root -> 1 -> 2 -> 3 -> 4: the fourth level is too deep. Saved while
      // level 3 includes nothing; level 3 then gains its include (its own
      // save sees one level), and the live view follows its new head.
      const deepest = await createAs(
        owner,
        ownerPersonal,
        "Level 4",
        "# Level 4 {#level-4}\n\nDeepest text.\n",
      );
      const level3 = await createAs(
        owner,
        ownerPersonal,
        "Level 3",
        "# Level 3 {#level-3}\n\nText 3.\n",
      );
      let next = level3;
      for (let level = 2; level >= 1; level--)
        next = await createAs(
          owner,
          ownerPersonal,
          `Level ${level}`,
          `# Level ${level} {#level-${level}}\n\nText ${level}.\n\n::include{ref="ws/${next.id}"}\n`,
        );
      const rootText = `::include{ref="ws/${next.id}"}\n`;
      const root = await createAs(owner, ownerPersonal, "Deep root", rootText);
      await saveAs(
        owner,
        level3.id,
        `# Level 3 {#level-3}\n\nText 3.\n\n::include{ref="ws/${deepest.id}"}\n`,
      );
      // A save checks the chain its own pins record, so the same chain saved
      // anew, its pins now taking level 3's include, is refused at the save.
      const level2b = await createAs(
        owner,
        ownerPersonal,
        "Level 2b",
        `# Level 2 {#level-2}\n\nText 2.\n\n::include{ref="ws/${level3.id}"}\n`,
      );
      const level1b = await createAs(
        owner,
        ownerPersonal,
        "Level 1b",
        `# Level 1 {#level-1}\n\nText 1.\n\n::include{ref="ws/${level2b.id}"}\n`,
      );
      await refusedCreate(
        owner,
        ownerPersonal,
        `::include{ref="ws/${level1b.id}"}\n`,
        "ref-depth",
      );
      const deep = await flatOf(owner, root.id);
      assert.equal(
        deep.value.markdown,
        // A whole include starts a new page unless it opens the text (DG-185).
        "# Level 1 {#level-1}\n\nText 1.\n\n::pagebreak\n\n## Level 2 {#level-2}\n\nText 2.\n\n::pagebreak\n\n### Level 3 {#level-3}\n\nText 3.\n\n> [Part not shown: includes nest too deep here.]\n",
      );
      for (const [, method, args] of deep.calls)
        assert.ok(
          !args.includes(deepest.id),
          `${method} named the fourth level`,
        );

      // The section's include and its two figures are 3 embeds, 57 figures
      // make 60; the 61st (an include) and the 62nd are over budget. Saved
      // at 60 while the section has no figures; it gains them afterwards.
      const opsText = (figures) =>
        [
          "# Ops guide {#guide}",
          "",
          "Guide intro, outside the section.",
          "",
          "## Operate {#operate}",
          "",
          "Restart the web shop first.",
          "",
          ...(figures
            ? [
                `::diagram{ref="ws/${shop.id}"}`,
                "",
                `::diagram{ref="ws/${classified.id}"}`,
                "",
              ]
            : []),
          "## Appendix {#appendix}",
          "",
          "After the section.",
          "",
        ].join("\n");
      const ops = await createAs(owner, ownerPersonal, "Ops", opsText(false));
      const tail = await createAs(
        owner,
        ownerPersonal,
        "Tail",
        "# Tail\n\nTail text.\n",
      );
      const many = `${[
        `::include{ref="ws/${ops.id}" section="operate"}`,
        ...Array.from({ length: 57 }, () => `::diagram{ref="ws/${shop.id}"}`),
        `::include{ref="ws/${tail.id}"}`,
        `::diagram{ref="ws/${shop.id}"}`,
      ].join("\n\n")}\n`;
      const wide = await createAs(owner, ownerPersonal, "Wide", many);
      await saveAs(owner, ops.id, opsText(true));
      await refusedCreate(owner, ownerPersonal, many, "out-of-range");
      const { value, calls } = await flatOf(owner, wide.id);
      assert.ok(
        value.markdown.startsWith("# Operate {#operate}\n"),
        value.markdown.slice(0, 200),
      );
      // The section's own figure and the 57 written out.
      assert.equal(value.markdown.match(/^#+ Zephyr shop$/gm).length, 58);
      assert.ok(value.markdown.includes("\n## Classified topology\n"));
      assert.ok(
        value.markdown.endsWith(
          "\n\n> [Part not shown: the size budget is reached.]\n\n> [Part not shown: the size budget is reached.]\n",
        ),
        value.markdown.slice(-300),
      );
      assert.ok(!value.markdown.includes("Tail text"));
      for (const [, method, args] of calls)
        assert.ok(!args.includes(tail.id), `${method} named the 61st`);
    },
  );

  await t.test(
    "the resolver's 4,000,000-byte source budget is the over-budget note, nothing of it read",
    async () => {
      // Saved while the three documents are small; each then grows to about
      // 1,990,000 bytes, so the live view's third include passes 4,000,000.
      const filler = (bytes) => `${"x".repeat(99)}\n`.repeat(bytes / 100);
      const small = (n) =>
        `# Small {#small}\n\nA little ${n}.\n\n# Big {#big}\n\n`;
      const large = [];
      for (const n of [1, 2, 3])
        large.push(
          await createAs(
            owner,
            ownerPersonal,
            `Large ${n}`,
            `${small(n)}Not big yet.\n`,
          ),
        );
      const hostText = `# Host {#host}\n\n${large.map((doc) => `::include{ref="ws/${doc.id}" section="small"}`).join("\n\n")}\n`;
      const host = await createAs(owner, ownerPersonal, "Large host", hostText);
      for (const [i, doc] of large.entries())
        await saveAs(owner, doc.id, `${small(i + 1)}${filler(1_990_000)}`);
      await refusedCreate(owner, ownerPersonal, hostText, "out-of-range");
      const { value, calls } = await flatOf(owner, host.id);
      assert.equal(
        value.markdown,
        "# Host {#host}\n\n## Small {#small}\n\nA little 1.\n\n## Small {#small}\n\nA little 2.\n\n> [Part not shown: the size budget is reached.]\n",
      );
      // The table's budget, not this read's.
      assert.equal(value.truncated, false);
      assert.deepEqual(
        partReadsOf(calls)
          .slice(1)
          .map(([, id]) => id),
        [large[0].id, large[1].id],
      );
      for (const [, method, args] of calls)
        assert.ok(!args.includes(large[2].id), `${method} named the third`);
    },
  );

  await t.test(
    "after the private part is deleted the reader's text is byte-identical",
    async () => {
      const current = await get(owner, `/api/v1/documents/${classified.id}`);
      assert.equal(current.status, 200, current.body);
      const removed = await call(
        appPort,
        `/api/v1/documents/${classified.id}`,
        {
          method: "DELETE",
          headers: {
            Cookie: `__Host-atlas_session=${owner.token}`,
            Origin: ORIGIN,
            "X-CSRF-Token": owner.csrf,
            "If-Match": current.headers.etag,
          },
        },
      );
      assert.ok([200, 204].includes(removed.status), removed.body);
      const after = await flattened(reader);
      assert.equal(after.markdown, readerBefore);
    },
  );
});
