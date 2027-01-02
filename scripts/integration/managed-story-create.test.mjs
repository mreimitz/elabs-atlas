/**
 * DG-227 on PostgreSQL through the real composition: POST /api/v1/stories and the hosted MCP
 * tool story verb create. An editor's create stores a valid story whose reference pins are exactly
 * those a story save derives from the same text; the MCP create stores the identical revision,
 * its kind `mcp` instead of `edit`; a folder reader's create is the same 404 `not-found` as the
 * generic document create's and as an unknown folder's (every policy denial is not-found, so no
 * folder's existence leaks), over HTTP and MCP alike, and writes nothing; and the generic
 * create still refuses the story kind, naming POST /api/v1/stories and story verb create.
 *
 * story verb write: operations run through the content engine's studio dispatch and store exactly
 * the revision a text write of the same result stores; a stale precondition, a refused
 * operation and a reader's write each write nothing.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
import { STORY_CREATE_ELSEWHERE } from "../../server/managed/routes/domain.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { configInput, tenantId } from "../tests/helpers/identity-harness.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";
import { findStarterContent, noPackContent } from "./helpers/active-pack.mjs";

// The `corporate` story template the stories name: the active pack's starter
// template (null when the pack seeds none, and the case skips).
const CORPORATE_TEMPLATE = findStarterContent(
  "templates/corporate.story-template.yaml",
);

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
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-story-create-db-"));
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

/** An error body without its per-request id: what two answers must share. */
const withoutRequestId = ({ requestId, ...rest }) => {
  assert.equal(typeof requestId, "string");
  return rest;
};
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
/**
 * A create tool's error without its per-call ids: the request id, and a retry key, which a
 * keyed create answers with an error too (DG-343; generated per call when the call sends
 * none), a UUID.
 */
const withoutCallIds = ({ idempotencyKey, ...rest }) => {
  if (idempotencyKey !== undefined) assert.match(idempotencyKey, UUID);
  return withoutRequestId(rest);
};

const MINIMAL = readFileSync(
  new URL(
    "../../tests/fixtures/presentations/lint/valid-minimal.md",
    import.meta.url,
  ),
  "utf8",
);
/** A story valid for `corporate` whose envelope names one diagram scene. */
const hostText = (diagramId) => `---
kind: customer-pitch
template: corporate
customer: Fixture
title: Host
story:
  scenes:
    - type: slide
      id: s-open
    - type: diagram
      id: sc-arch
      title: "The architecture"
      ref: ws/${diagramId}
      fallback: "The architecture as a picture"
    - type: slide
      id: s-close
  routes:
    - title: Main
      id: rt-main
      default: true
      stops: [s-open, sc-arch, s-close]
---

--- {#s-open}
# Opening

The s-open slide.

--- {#s-close}
# Close

The s-close slide.
`;

test("a story is created over HTTP and MCP with a save's pins and the create's permissions on PostgreSQL", async (t) => {
  if (!CORPORATE_TEMPLATE)
    return t.skip(noPackContent("story template `corporate`"));
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_story_create_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const engineDir = await mkdtemp(
    join(tmpdir(), "atlas-managed-story-create-engine-"),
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

  // People reachable by a session cookie (HTTP) and an API-key secret (MCP) as the same actor.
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
    editor = await employee("Eddie Editor"),
    reader = await employee("Rita Reader");

  async function folder(folderName, grants) {
    return store.transaction(
      async (tx) => {
        const created = await tx.folders.create({
          audit: {
            actorId: owner.actor.id,
            action: "story-create.fixture",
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
  // Team: Eddie writes, Rita reads. Library: the published diagram the stories name. Brand:
  // the published `corporate` template, readable by both.
  const team = await folder("Team", [
    [owner, "folder-owner"],
    [editor, "contributor"],
    [reader, "reader"],
  ]);
  const library = await folder("Library", [
    [owner, "folder-owner"],
    [editor, "reader"],
    [reader, "reader"],
  ]);
  const brand = await folder("Brand", [
    [owner, "folder-owner"],
    [editor, "reader"],
    [reader, "reader"],
  ]);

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
  const logged = [];
  const composed = composeManagedServices({
    services: { store: null, identity: configInput, cursorKeys },
    logger: (event) => logged.push(event),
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
  const deps = composed.dependencies;
  const appPort = await serveApp(t, {
    ...deps,
    identity: {
      ...deps.identity,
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
  // MCP over the same composed adapters, with the story adapter the composition gives its
  // own /mcp (the story-contract and manifest services; create through writes.createStory).
  assert.equal(typeof deps.writes.createStory, "function");
  const mcp = mcpAdapter({
    ...deps,
    flow: flowAdapter({ loadEngine: () => engine }),
    stories: {
      contract: (args) => deps.presentationContracts.contract(args),
      manifest: (args) => deps.storyManifests.manifest(args),
    },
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
  const query = async (sql, params) => (await db.query(sql, params)).rows;
  const headOf = async (documentId) =>
    (
      await query("SELECT head_revision_id FROM documents WHERE id=$1", [
        documentId,
      ])
    )[0].head_revision_id;
  const publish = async (documentId) => {
    const submitted = await post(owner, "/api/v1/proposals", {
      targetDocumentId: documentId,
      submittedDocumentId: documentId,
      submittedRevisionId: await headOf(documentId),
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
      await query("SELECT publication_id FROM documents WHERE id=$1", [
        documentId,
      ])
    )[0].publication_id;
  };

  // Fixtures: the published `corporate` template and the published diagram the stories name.
  const services = { store, tenantId, clock: Date.now, administratorEvidence };
  const content = createContentServices({ ...services, ...compatibility });
  const template = (
    await content.createTemplate({
      actor: owner.actor,
      folderId: brand.id,
      title: "Corporate",
      manifest: readFileSync(CORPORATE_TEMPLATE, "utf8"),
      requestId: randomUUID(),
    })
  ).value;
  await publish(template.id);
  const diagram = (
    await content.create({
      actor: owner.actor,
      input: {
        folderId: library.id,
        title: "Platform diagram",
        kind: "diagram",
        yaml: 'diagram: "1"\ntitle: Platform diagram\nnodes:\n  - id: a\n  - id: b\n',
        schemaVersion: "1",
        dependencySelections: [],
      },
      requestId: randomUUID(),
    })
  ).value.id;
  const diagramPublication = await publish(diagram);
  const HOST = hostText(diagram);

  // What a revision stores, apart from its own ids, time and kind.
  const revisionOf = async (revisionId) =>
    (
      await query(
        `SELECT source_bytes, content_hash, schema_version, renderer_version, summary, valid,
                diagnostics, parent_revision_id, restored_from_revision_id, revision_kind
           FROM public.revisions WHERE id=$1`,
        [revisionId],
      )
    )[0];
  const pinsOf = (revisionId) =>
    query(
      `SELECT reference, kind, document_id, dependency_revision_id, source_publication_id
         FROM public.revision_dependencies WHERE revision_id=$1 ORDER BY reference`,
      [revisionId],
    );
  const edgesOf = (documentId) =>
    query(
      `SELECT target_document_id, kind, role, publication_id
         FROM public.reference_edges WHERE source_document_id=$1
        ORDER BY kind, target_document_id`,
      [documentId],
    );
  const documentOf = async (documentId) =>
    (
      await query(
        "SELECT folder_id, owner_id, kind, visibility, deleted_at FROM documents WHERE id=$1",
        [documentId],
      )
    )[0];
  const storyCount = async () =>
    (
      await query("SELECT count(*)::int AS n FROM documents WHERE kind='story'")
    )[0].n;
  const created = [];

  await t.test(
    "an editor's REST create stores a valid story pinned as a save pins it",
    async () => {
      const response = await post(editor, "/api/v1/stories", {
        folderId: team.id,
        title: "Host over HTTP",
        yaml: HOST,
      });
      assert.equal(response.status, 201, response.body);
      assert.equal(response.json.kind, "story");
      assert.equal(response.headers.etag, undefined);
      const id = response.json.id;
      created.push(id);
      const head = await headOf(id);
      const revision = await revisionOf(head);
      assert.equal(revision.valid, true);
      assert.equal(revision.revision_kind, "edit");
      assert.equal(revision.source_bytes.toString(), HOST);
      assert.deepEqual(await pinsOf(head), [
        {
          reference: `ws/${diagram}`,
          kind: "diagram",
          document_id: diagram,
          dependency_revision_id: await headOf(diagram),
          source_publication_id: diagramPublication,
        },
      ]);

      // The same text saved over a story first created without references pins the same.
      const plain = await post(editor, "/api/v1/stories", {
        folderId: team.id,
        title: "Plain then saved",
        yaml: MINIMAL,
      });
      assert.equal(plain.status, 201, plain.body);
      const plainId = plain.json.id;
      created.push(plainId);
      assert.deepEqual(await pinsOf(await headOf(plainId)), []);
      const read = await get(editor, `/api/v1/documents/${plainId}`);
      assert.equal(read.status, 200, read.body);
      const saved = await post(
        editor,
        `/api/v1/documents/${plainId}/revisions`,
        {
          expectedRevisionId: await headOf(plainId),
          yaml: HOST,
          schemaVersion: "1",
          summary: "",
        },
        { "If-Match": read.headers.etag },
      );
      assert.equal(saved.status, 201, saved.body);
      assert.deepEqual(
        await pinsOf(await headOf(plainId)),
        await pinsOf(head),
        "a create pins exactly what a save of the same text pins",
      );
      assert.deepEqual(await edgesOf(plainId), await edgesOf(id));
      assert.deepEqual(await edgesOf(id), [
        {
          target_document_id: diagram,
          kind: "diagram",
          role: "head",
          publication_id: null,
        },
      ]);
    },
  );

  await t.test(
    "story verb create stores the REST create's revision with kind mcp",
    async () => {
      const result = await tool(editor, "story", {
        verb: "create",
        folderId: team.id,
        title: "Host over MCP",
        text: HOST,
      });
      assert.equal(
        result.ok,
        true,
        JSON.stringify(result.value).slice(0, 2000),
      );
      const id = result.value.document.id;
      created.push(id);
      assert.equal(result.value.document.kind, "story");
      assert.equal(result.value.valid, true);
      const rest = created[0];
      const mcpHead = await headOf(id);
      const restHead = await headOf(rest);
      const { revision_kind: mcpKind, ...mcpRevision } =
        await revisionOf(mcpHead);
      const { revision_kind: restKind, ...restRevision } =
        await revisionOf(restHead);
      assert.equal(mcpKind, "mcp");
      assert.equal(restKind, "edit");
      assert.deepEqual(mcpRevision, restRevision);
      assert.deepEqual(await pinsOf(mcpHead), await pinsOf(restHead));
      assert.deepEqual(await edgesOf(id), await edgesOf(rest));
      assert.deepEqual(await documentOf(id), await documentOf(rest));
    },
  );

  await t.test(
    "a folder reader's create is the generic create's not-found and writes nothing",
    async () => {
      const before = await storyCount();
      const story = await post(reader, "/api/v1/stories", {
        folderId: team.id,
        title: "Not mine",
        yaml: HOST,
      });
      const generic = await post(reader, "/api/v1/documents", {
        folderId: team.id,
        title: "Not mine",
        kind: "doc",
        yaml: "# Not mine\n",
        schemaVersion: "1",
        dependencySelections: [],
      });
      const unknown = await post(editor, "/api/v1/stories", {
        folderId: randomUUID(),
        title: "Nowhere",
        yaml: HOST,
      });
      for (const response of [story, generic, unknown]) {
        assert.equal(response.status, 404, response.body);
        assert.equal(response.json.code, "not-found");
      }
      // The whole body (`{ error, code, requestId }`) apart from the request id.
      assert.deepEqual(
        withoutRequestId(story.json),
        withoutRequestId(generic.json),
      );
      assert.deepEqual(
        withoutRequestId(story.json),
        withoutRequestId(unknown.json),
      );
      const viaMcp = await tool(reader, "story", {
        verb: "create",
        folderId: team.id,
        title: "Not mine",
        text: HOST,
      });
      const genericMcp = await tool(reader, "document_create", {
        folderId: team.id,
        title: "Not mine",
        from: { kind: "text", text: "# Not mine\n" },
      });
      const unknownMcp = await tool(editor, "story", {
        verb: "create",
        folderId: randomUUID(),
        title: "Nowhere",
        text: HOST,
      });
      assert.equal(viaMcp.ok, false);
      assert.equal(genericMcp.ok, false);
      assert.equal(unknownMcp.ok, false);
      assert.equal(viaMcp.value.code, "not-found");
      // document_create keys every create itself (DG-343), so its refusal names the key.
      assert.match(genericMcp.value.idempotencyKey, UUID);
      assert.deepEqual(
        withoutCallIds(viaMcp.value),
        withoutCallIds(genericMcp.value),
      );
      assert.deepEqual(
        withoutCallIds(viaMcp.value),
        withoutCallIds(unknownMcp.value),
      );
      assert.equal(await storyCount(), before, "nothing was written");
    },
  );

  await t.test(
    "the generic create still refuses a story and names the story create",
    async () => {
      const before = await storyCount();
      const response = await post(editor, "/api/v1/documents", {
        folderId: team.id,
        title: "Wrong door",
        kind: "story",
        yaml: HOST,
        schemaVersion: "1",
        dependencySelections: [],
      });
      assert.equal(response.status, 400, response.body);
      assert.equal(response.json.code, "invalid-request");
      // An HTTP error body carries its sentence in `error` (http.mjs failure).
      assert.equal(response.json.error, STORY_CREATE_ELSEWHERE);
      assert.equal(await storyCount(), before);
    },
  );
  await t.test(
    "story verb write: operations store the text write's revision; stale, refused and reader writes write nothing",
    async () => {
      const operations = [
        { op: "renameScene", id: "sc-arch", title: "The platform" },
        { op: "setSceneNotes", id: "sc-arch", notes: "Pause on the engine." },
      ];
      const expected = engine.dispatchStoryOperations(HOST, operations);
      assert.equal(expected.ok, true, expected.message);
      assert.notEqual(expected.text, HOST);
      const story = async (title) => {
        const made = await post(editor, "/api/v1/stories", {
          folderId: team.id,
          title,
          yaml: HOST,
        });
        assert.equal(made.status, 201, made.body);
        created.push(made.json.id);
        const read = await tool(editor, "story", {
          verb: "read",
          documentId: made.json.id,
        });
        assert.equal(read.ok, true, JSON.stringify(read.value));
        return {
          documentId: made.json.id,
          etag: read.value.etag,
          expectedRevisionId: read.value.revisionId,
        };
      };
      const revisionsOf = async (documentId) =>
        (
          await query(
            "SELECT count(*)::int AS n FROM public.revisions WHERE document_id=$1",
            [documentId],
          )
        )[0].n;

      // Operations, then the same result as text: the same stored revision.
      const byOperations = await story("Written by operations");
      const written = await tool(editor, "story", {
        verb: "write",
        ...byOperations,
        operations,
      });
      assert.equal(written.ok, true, JSON.stringify(written.value));
      assert.equal(written.value.valid, true);
      const byText = await story("Written as text");
      const text = await tool(editor, "story", {
        verb: "write",
        ...byText,
        text: expected.text,
      });
      assert.equal(text.ok, true, JSON.stringify(text.value));
      const operationsHead = await headOf(byOperations.documentId);
      const textHead = await headOf(byText.documentId);
      assert.equal(written.value.revision.id, operationsHead);
      const { parent_revision_id: operationsParent, ...operationsRevision } =
        await revisionOf(operationsHead);
      const { parent_revision_id: textParent, ...textRevision } =
        await revisionOf(textHead);
      assert.equal(operationsParent, byOperations.expectedRevisionId);
      assert.equal(textParent, byText.expectedRevisionId);
      assert.equal(operationsRevision.source_bytes.toString(), expected.text);
      assert.equal(operationsRevision.revision_kind, "mcp");
      assert.deepEqual(operationsRevision, textRevision);
      assert.deepEqual(await pinsOf(operationsHead), await pinsOf(textHead));

      // The precondition of the first read is stale now: refused, nothing written.
      const count = await revisionsOf(byOperations.documentId);
      const stale = await tool(editor, "story", {
        verb: "write",
        ...byOperations,
        operations,
      });
      assert.equal(stale.ok, false);
      assert.ok(
        ["precondition-failed", "conflict"].includes(stale.value.code),
        JSON.stringify(stale.value),
      );
      assert.equal(await revisionsOf(byOperations.documentId), count);
      assert.equal(await headOf(byOperations.documentId), operationsHead);

      // A refused operation names its index and writes nothing.
      const current = await tool(editor, "story", {
        verb: "read",
        documentId: byOperations.documentId,
      });
      const fresh = {
        documentId: byOperations.documentId,
        etag: current.value.etag,
        expectedRevisionId: current.value.revisionId,
      };
      const refused = await tool(editor, "story", {
        verb: "write",
        ...fresh,
        operations: [
          { op: "renameScene", id: "sc-arch", title: "Again" },
          { op: "setSceneNotes", id: "sc-none", notes: "x" },
        ],
      });
      assert.equal(refused.ok, false);
      assert.equal(refused.value.code, "invalid-request");
      assert.equal(refused.value.operation.index, 1);
      assert.equal(refused.value.operation.reason, "unknown-scene");
      assert.equal(await revisionsOf(byOperations.documentId), count);

      // A folder reader's write, by text or operations, is refused and writes nothing.
      for (const args of [{ operations }, { text: expected.text }]) {
        const denied = await tool(reader, "story", {
          verb: "write",
          ...fresh,
          ...args,
        });
        assert.equal(denied.ok, false);
        assert.equal(
          denied.value.code,
          "not-found",
          JSON.stringify(denied.value),
        );
      }
      assert.equal(await revisionsOf(byOperations.documentId), count);
      assert.equal(await headOf(byOperations.documentId), operationsHead);

      // The same reader's HTTP save of that story is refused the same way, and writes nothing.
      const viaHttp = await post(
        reader,
        `/api/v1/documents/${byOperations.documentId}/revisions`,
        {
          expectedRevisionId: fresh.expectedRevisionId,
          yaml: expected.text,
          schemaVersion: "1",
          summary: "",
        },
        { "If-Match": fresh.etag },
      );
      assert.equal(viaHttp.status, 404, viaHttp.body);
      assert.equal(viaHttp.json.code, "not-found");
      assert.equal(await revisionsOf(byOperations.documentId), count);
      assert.equal(await headOf(byOperations.documentId), operationsHead);
    },
  );

  // DG-293 (lead ruling 2026-12-19): the story studio saves through the REST revision write under
  // the document If-Match, like every hosted editor. A save on a stale precondition is refused and
  // writes nothing, so the studio can show the whole-story conflict.
  await t.test(
    "a story save on a stale If-Match is refused 412 and writes nothing",
    async () => {
      const renamed = (title) => {
        const result = engine.dispatchStoryOperations(HOST, [
          { op: "renameScene", id: "sc-arch", title },
        ]);
        assert.equal(result.ok, true, result.message);
        return result.text;
      };
      const made = await post(editor, "/api/v1/stories", {
        folderId: team.id,
        title: "Two editors at once",
        yaml: HOST,
      });
      assert.equal(made.status, 201, made.body);
      const id = made.json.id;
      created.push(id);
      const read = await get(editor, `/api/v1/documents/${id}`);
      assert.equal(read.status, 200, read.body);
      const base = await headOf(id);
      const save = (yaml) =>
        post(
          editor,
          `/api/v1/documents/${id}/revisions`,
          { expectedRevisionId: base, yaml, schemaVersion: "1", summary: "" },
          { "If-Match": read.headers.etag, "Idempotency-Key": randomUUID() },
        );
      const revisionsOf = async () =>
        (
          await query(
            "SELECT count(*)::int AS n FROM public.revisions WHERE document_id=$1",
            [id],
          )
        )[0].n;

      // Theirs lands first on the read's precondition.
      const theirs = await save(renamed("Their platform"));
      assert.equal(theirs.status, 201, theirs.body);
      const theirHead = await headOf(id);
      assert.notEqual(theirHead, base);
      const count = await revisionsOf();

      // Mine, on the same (now stale) precondition: refused, nothing written.
      const mine = await save(renamed("My platform"));
      assert.equal(mine.status, 412, mine.body);
      assert.equal(mine.json.code, "precondition-failed", mine.body);
      assert.equal(await revisionsOf(), count);
      assert.equal(await headOf(id), theirHead);
      const head = await query(
        "SELECT source_bytes FROM public.revisions WHERE id=$1",
        [theirHead],
      );
      assert.match(head[0].source_bytes.toString(), /Their platform/);
    },
  );

  // Owner ruling 2026-11-09. A new slide on a layout with a required region saves unfinished.
  const unfinishedOf = (text) =>
    text
      .replace(
        "    - type: slide\n      id: s-close\n",
        "    - type: slide\n      id: s-new\n    - type: slide\n      id: s-close\n",
      )
      .replace(
        "stops: [s-open, sc-arch, s-close]",
        "stops: [s-open, sc-arch, s-new, s-close]",
      )
      .replace("--- {#s-close}", "--- {#s-new}\n# New slide\n\n--- {#s-close}");
  const SENTENCE = "Stop 3, “New slide”: the content area is empty.";
  const filledOf = (text) =>
    text.replace("# New slide\n", "# New slide\n\nIt has content now.\n");
  const storedFindings = (revision) =>
    revision.diagnostics
      .filter((d) => d.code === "L-003")
      .map((d) => [d.severity, d.message]);

  await t.test(
    "an empty required region saves as unfinished, reaches MCP and readiness, and approval refuses it by name",
    async () => {
      const UNFINISHED = unfinishedOf(HOST);
      assert.notEqual(UNFINISHED, HOST);
      // The create and later saves keep saving, in a folder whose stories must stay valid.
      const made = await post(editor, "/api/v1/stories", {
        folderId: team.id,
        title: "Unfinished",
        yaml: UNFINISHED,
      });
      assert.equal(made.status, 201, made.body);
      const id = made.json.id;
      created.push(id);
      const first = await revisionOf(await headOf(id));
      assert.equal(first.valid, true);
      assert.deepEqual(storedFindings(first), [["warning", SENTENCE]]);

      // An MCP client hears it on its read, its check and its save, and the save stands.
      const read = await tool(editor, "story", {
        verb: "read",
        documentId: id,
      });
      assert.equal(read.ok, true, JSON.stringify(read.value));
      const warned = (diagnostics) =>
        diagnostics.filter((d) => d.code === "L-003" && d.severity === "warn");
      assert.equal(warned(read.value.diagnostics).length, 1);
      assert.equal(warned(read.value.diagnostics)[0].slide, "s-new");
      const validated = await tool(editor, "story", {
        verb: "validate",
        text: UNFINISHED,
        documentId: id,
      });
      assert.equal(validated.ok, true, JSON.stringify(validated.value));
      assert.equal(validated.value.valid, true);
      assert.ok(warned(validated.value.diagnostics).length >= 1);
      const edited = await tool(editor, "story", {
        verb: "write",
        documentId: id,
        etag: read.value.etag,
        expectedRevisionId: read.value.revisionId,
        text: UNFINISHED.replace("The s-open slide.", "The opening, edited."),
      });
      assert.equal(edited.ok, true, JSON.stringify(edited.value));
      assert.equal(edited.value.valid, true);
      assert.equal(warned(edited.value.diagnostics)[0].slide, "s-new");
      assert.equal(await headOf(id), edited.value.revision.id);
      assert.ok(
        edited.value.revision.diagnostics.some(
          (d) => d.code === "L-003" && d.message === SENTENCE,
        ),
        JSON.stringify(edited.value.revision.diagnostics),
      );

      // The readiness report names the slide, for the author's view of the head.
      const report = await get(
        editor,
        `/api/v1/stories/${id}/readiness?view=revision-live`,
      );
      assert.equal(report.status, 200, report.body);
      const rows = report.json.routes.flatMap((route) =>
        route.problems.filter((p) => p.class === "unfinished"),
      );
      assert.deepEqual(
        rows.map((row) => [row.cause, row.sceneId, row.position, row.blocking]),
        [["required-region", "s-new", 3, true]],
      );
      // N2: the row's header names the stop, so its fix says only what is missing, then the way on.
      assert.ok(
        rows[0].fix.startsWith(
          "The content area is empty. Fill it or remove the stop.",
        ),
        rows[0].fix,
      );
      assert.equal(report.json.ready, false);

      // Approval is refused, by name; nothing is published.
      const submitted = await post(editor, "/api/v1/proposals", {
        targetDocumentId: id,
        submittedDocumentId: id,
        submittedRevisionId: await headOf(id),
        expectedPublicationId: null,
        summary: "Publish",
      });
      assert.equal(submitted.status, 201, submitted.body);
      const proposal = submitted.json;
      // N8: the reviewer reads the unfinished stops with the review, before any click.
      const review = await get(
        owner,
        `/api/v1/proposals/${proposal.id}/review`,
      );
      assert.equal(review.status, 200, review.body);
      assert.deepEqual(review.json.unfinished, [SENTENCE]);
      const facts = await get(owner, `/api/v1/proposals/${proposal.id}`);
      const refused = await post(
        owner,
        `/api/v1/proposals/${proposal.id}/approve`,
        {
          expectedPublicationId: proposal.expectedPublicationId,
          submittedRevisionId: proposal.submittedRevisionId,
          comment: "Approved",
        },
        { "If-Match": facts.headers.etag, "Idempotency-Key": randomUUID() },
      );
      assert.equal(refused.status, 422, refused.body);
      assert.equal(refused.json.code, "validation-failed");
      assert.equal(
        refused.json.error,
        `This story cannot be published. ${SENTENCE}`,
      );
      assert.equal(
        (
          await query("SELECT publication_id FROM documents WHERE id=$1", [id])
        )[0].publication_id,
        null,
      );

      // Filled, the finding goes and the same story publishes.
      const again = await tool(editor, "story", {
        verb: "read",
        documentId: id,
      });
      const filled = await tool(editor, "story", {
        verb: "write",
        documentId: id,
        etag: again.value.etag,
        expectedRevisionId: again.value.revisionId,
        text: filledOf(
          UNFINISHED.replace("The s-open slide.", "The opening, edited."),
        ),
      });
      assert.equal(filled.ok, true, JSON.stringify(filled.value));
      assert.deepEqual(storedFindings(await revisionOf(await headOf(id))), []);
      const withdrawn = await post(
        editor,
        `/api/v1/proposals/${proposal.id}/decision`,
        { decision: "withdraw", comment: "Filled it." },
        {
          "If-Match": (await get(editor, `/api/v1/proposals/${proposal.id}`))
            .headers.etag,
        },
      );
      assert.equal(withdrawn.status, 200, withdrawn.body);
      const resubmitted = await post(editor, "/api/v1/proposals", {
        targetDocumentId: id,
        submittedDocumentId: id,
        submittedRevisionId: await headOf(id),
        expectedPublicationId: null,
        summary: "Publish",
      });
      assert.equal(resubmitted.status, 201, resubmitted.body);
      // Filled, the review names nothing.
      const reread = await get(
        owner,
        `/api/v1/proposals/${resubmitted.json.id}/review`,
      );
      assert.equal(reread.status, 200, reread.body);
      assert.equal("unfinished" in reread.json, false);
      const approved = await post(
        owner,
        `/api/v1/proposals/${resubmitted.json.id}/approve`,
        {
          expectedPublicationId: resubmitted.json.expectedPublicationId,
          submittedRevisionId: resubmitted.json.submittedRevisionId,
          comment: "Approved",
        },
        {
          "If-Match": (
            await get(owner, `/api/v1/proposals/${resubmitted.json.id}`)
          ).headers.etag,
          "Idempotency-Key": randomUUID(),
        },
      );
      assert.equal(approved.status, 201, approved.body);
    },
  );

  /** An owner's save over MCP, in Public: it publishes unless something holds it back. */
  const writeLive = async (id, text) => {
    const read = await tool(owner, "story", { verb: "read", documentId: id });
    assert.equal(read.ok, true, JSON.stringify(read.value));
    const saved = await tool(owner, "story", {
      verb: "write",
      documentId: id,
      etag: read.value.etag,
      expectedRevisionId: read.value.revisionId,
      text,
      // MCP saves a Public story into a Personal copy without this.
      editLive: true,
    });
    assert.equal(saved.ok, true, JSON.stringify(saved.value));
    return saved.value;
  };
  const publicAssets = async () =>
    (
      await createFolderServices({ ...services }).ensurePublicArea({
        actor: owner.actor,
        requestId: randomUUID(),
      })
    ).children["public-assets"].id;
  const stateOfDocument = async (id) =>
    (
      await query(
        `SELECT d.publication_id, d.head_revision_id, p.revision_id AS published_revision
           FROM documents d LEFT JOIN publications p ON p.id = d.publication_id
          WHERE d.id=$1`,
        [id],
      )
    )[0];

  await t.test(
    "a Public story stays on its last good version while a slide is unfinished, and publishes when it is filled",
    async () => {
      const folders = createFolderServices({ ...services });
      const area = await folders.ensurePublicArea({
        actor: owner.actor,
        requestId: randomUUID(),
      });
      const home = area.children["public-assets"].id;
      const made = await post(owner, "/api/v1/stories", {
        folderId: home,
        title: "Public story",
        yaml: HOST,
      });
      assert.equal(made.status, 201, made.body);
      const id = made.json.id;
      const stateOf = async () =>
        (
          await query(
            `SELECT d.publication_id, d.head_revision_id, p.revision_id AS published_revision
               FROM documents d LEFT JOIN publications p ON p.id = d.publication_id
              WHERE d.id=$1`,
            [id],
          )
        )[0];
      const good = await stateOf();
      assert.ok(
        good.publication_id,
        "an owner's good save publishes in Public",
      );
      assert.equal(good.published_revision, good.head_revision_id);

      const write = (text) => writeLive(id, text);
      const UNFINISHED = unfinishedOf(HOST);
      const alarms = () =>
        logged.filter((e) => e.event === "public-auto-publish-failed");
      const alarmsBefore = alarms().length;
      const held = await write(UNFINISHED);
      assert.equal(held.valid, true);
      // Holding it back is not a failure: an operator's log does not call it one.
      assert.equal(
        alarms().length,
        alarmsBefore,
        JSON.stringify(alarms().at(-1)),
      );
      const after = await stateOf();
      assert.notEqual(after.head_revision_id, good.head_revision_id);
      assert.equal(after.publication_id, good.publication_id);
      assert.equal(after.published_revision, good.published_revision);
      // A reader still gets the last good version; the author can see why.
      const live = await get(reader, `/api/v1/stories/${id}/manifest`);
      assert.equal(live.status, 200, live.body);
      assert.equal(live.json.revisionId, good.head_revision_id);
      assert.deepEqual(
        storedFindings(await revisionOf(after.head_revision_id)),
        [["warning", SENTENCE]],
      );
      // A later edit that leaves it unfinished stays held too.
      await write(UNFINISHED.replace("The s-open slide.", "Edited again."));
      assert.equal((await stateOf()).publication_id, good.publication_id);

      await write(filledOf(UNFINISHED));
      const published = await stateOf();
      assert.notEqual(published.publication_id, good.publication_id);
      assert.equal(published.published_revision, published.head_revision_id);
    },
  );

  // A story of slides alone, so nothing outside a folder holds a folder publication back.
  const slidesStory = (title, { sections = "" } = {}) => `---
kind: customer-pitch
template: corporate
customer: Fixture
title: ${title}
story:
  scenes:
    - type: slide
      id: s-open
    - type: slide
      id: s-new
${sections}  routes:
    - title: Main
      id: rt-main
      default: true
      stops: [${sections ? "se-part" : "s-open"}, s-new]
---

--- {#s-open}
# Opening

The s-open slide.

--- {#s-new}
# New slide
`;

  await t.test(
    "a story naming a Public source keeps the source's last good version while the source's head is unfinished",
    async () => {
      const home = await publicAssets();
      const UNFINISHED = slidesStory("Source", {
        sections: `  sections:
    - id: se-part
      title: The part
      scenes: [s-open]
      exits: [done]
`,
      });
      // Made unfinished in Public: nothing is published, so a reader finds nothing yet.
      const madeSource = await post(owner, "/api/v1/stories", {
        folderId: home,
        title: "Source",
        yaml: UNFINISHED,
      });
      assert.equal(madeSource.status, 201, madeSource.body);
      const source = madeSource.json.id;
      assert.equal((await stateOfDocument(source)).publication_id, null);
      assert.equal(
        (await get(reader, `/api/v1/stories/${source}/manifest`)).status,
        404,
      );

      // A host in Team names it while it has no publication: the pin is its head, a draft.
      const HOST_TEXT = `---
kind: customer-pitch
template: corporate
customer: Fixture
title: Consumer
story:
  scenes:
    - type: slide
      id: s-first
  sections:
    - link: ws/${source}#se-part
      id: in-part
      title: The part
      exits:
        done: s-first
  routes:
    - title: Main
      id: rt-main
      default: true
      stops: [in-part, s-first]
---

--- {#s-first}
# First

The first slide.
`;
      const madeHost = await post(owner, "/api/v1/stories", {
        folderId: team.id,
        title: "Consumer",
        yaml: HOST_TEXT,
      });
      assert.equal(madeHost.status, 201, madeHost.body);
      const host = madeHost.json.id;
      const draftHead = (await stateOfDocument(source)).head_revision_id;
      const hostPins = await pinsOf(await headOf(host));
      assert.deepEqual(
        hostPins.map((pin) => [pin.document_id, pin.source_publication_id]),
        [[source, null]],
        "the host pins the source's head directly",
      );
      assert.equal(hostPins[0].dependency_revision_id, draftHead);

      // Filled, the source publishes; unfinished again, it stays on that last good version.
      await writeLive(source, filledOf(UNFINISHED));
      const good = await stateOfDocument(source);
      assert.ok(good.publication_id, "the filled source publishes");
      await writeLive(
        source,
        UNFINISHED.replace("The s-open slide.", "Edited, still unfinished."),
      );
      const held = await stateOfDocument(source);
      assert.notEqual(held.head_revision_id, good.head_revision_id);
      assert.equal(held.publication_id, good.publication_id);

      // Approving the host takes the source's last good version along, and never its head.
      const hostPublication = await publish(host);
      assert.ok(hostPublication);
      const after = await stateOfDocument(source);
      assert.equal(after.publication_id, good.publication_id);
      const published = await query(
        "SELECT revision_id FROM publications WHERE id=$1",
        [hostPublication],
      );
      assert.deepEqual(
        (await pinsOf(published[0].revision_id)).map((pin) => [
          pin.document_id,
          pin.source_publication_id,
          pin.dependency_revision_id,
        ]),
        [[source, good.publication_id, good.published_revision]],
      );
    },
  );

  await t.test(
    "a folder publication of a story with an unfinished slide is refused by name and writes nothing, directly and on approval",
    async () => {
      const home = await publicAssets();
      const folders = createFolderServices({ ...services, directory });
      const talkFolder = async (who, name) => {
        const root = await folders.ensurePersonalArea({
          actor: who.actor,
          requestId: randomUUID(),
        });
        const principal = {
          type: "user",
          tenantId,
          objectId: who.actor.objectId,
        };
        return (
          await folders.create({
            actor: who.actor,
            input: {
              parentId: root.value.id,
              name,
              accessMode: "inherited",
              owners: [principal],
              grants: [{ principal, role: "folder-owner" }],
            },
            requestId: randomUUID(),
          })
        ).value.id;
      };
      const REFUSED =
        "This story cannot be published. Stop 2, “New slide”: the content area is empty.";
      const publicCopies = async (title) =>
        (
          await query(
            "SELECT count(*)::int AS n FROM documents WHERE title=$1 AND folder_id<>ALL($2::uuid[])",
            [title, personalIds],
          )
        )[0].n;
      const personalIds = [];

      // Someone who owns the destination publishes directly: the create itself is refused.
      const direct = await talkFolder(owner, "Talk direct");
      personalIds.push(direct);
      const directStory = await post(owner, "/api/v1/stories", {
        folderId: direct,
        title: "Direct talk",
        yaml: slidesStory("Direct talk"),
      });
      assert.equal(directStory.status, 201, directStory.body);
      // N9: the check names the unfinished slide before anyone publishes, and refuses nothing.
      const checked = await post(
        owner,
        `/api/v1/folders/${direct}/publish-preview`,
        { destinationFolderId: home },
      );
      assert.equal(checked.status, 200, checked.body);
      assert.deepEqual(
        checked.json.items
          .filter((item) => item.unfinished)
          .map((item) => [item.title, item.unfinished]),
        [
          [
            "Direct talk",
            [REFUSED.replace("This story cannot be published. ", "")],
          ],
        ],
      );
      assert.deepEqual(checked.json.blockers, []);
      const refusedDirect = await post(owner, "/api/v1/folder-publications", {
        sourceFolderId: direct,
        destinationFolderId: home,
      });
      assert.equal(refusedDirect.status, 422, refusedDirect.body);
      assert.equal(refusedDirect.json.code, "validation-failed");
      assert.equal(refusedDirect.json.error, REFUSED);
      assert.equal(await publicCopies("Direct talk"), 0);

      // Anyone else files a request: its approval is refused and leaves it submitted.
      const asked = await talkFolder(editor, "Talk asked");
      personalIds.push(asked);
      const askedStory = await post(editor, "/api/v1/stories", {
        folderId: asked,
        title: "Asked talk",
        yaml: slidesStory("Asked talk"),
      });
      assert.equal(askedStory.status, 201, askedStory.body);
      const request = await post(editor, "/api/v1/folder-publications", {
        sourceFolderId: asked,
        destinationFolderId: home,
      });
      assert.equal(request.status, 201, request.body);
      assert.equal(request.json.mode, "request");
      const path = `/api/v1/folder-publications/${request.json.id}`;
      const refusedApproval = await post(
        owner,
        `${path}/approve`,
        { comment: "Approved." },
        {
          "If-Match": request.headers.etag,
          "Idempotency-Key": randomUUID(),
        },
      );
      assert.equal(refusedApproval.status, 422, refusedApproval.body);
      assert.equal(refusedApproval.json.error, REFUSED);
      assert.equal(await publicCopies("Asked talk"), 0);
      const still = await get(owner, path);
      assert.equal(still.json.status, "submitted");
      assert.equal(
        (await stateOfDocument(askedStory.json.id)).publication_id,
        null,
      );

      // Declined and filled, the same folder publishes: only the empty slide held it back.
      const declined = await post(
        owner,
        `${path}/decision`,
        { decision: "reject", comment: "A slide is empty." },
        { "If-Match": still.headers.etag },
      );
      assert.equal(declined.status, 200, declined.body);
      const read = await tool(editor, "story", {
        verb: "read",
        documentId: askedStory.json.id,
      });
      const filled = await tool(editor, "story", {
        verb: "write",
        documentId: askedStory.json.id,
        etag: read.value.etag,
        expectedRevisionId: read.value.revisionId,
        text: filledOf(slidesStory("Asked talk")),
      });
      assert.equal(filled.ok, true, JSON.stringify(filled.value));
      const again = await post(editor, "/api/v1/folder-publications", {
        sourceFolderId: asked,
        destinationFolderId: home,
      });
      assert.equal(again.status, 201, again.body);
      const approved = await post(
        owner,
        `/api/v1/folder-publications/${again.json.id}/approve`,
        { comment: "Approved." },
        { "If-Match": again.headers.etag, "Idempotency-Key": randomUUID() },
      );
      assert.equal(approved.status, 201, approved.body);
      assert.equal(await publicCopies("Asked talk"), 1);

      // Published once and unfinished again: the update is refused and the copy keeps its version.
      const [copy] = await query(
        "SELECT id, publication_id FROM documents WHERE title=$1 AND folder_id<>ALL($2::uuid[])",
        ["Asked talk", personalIds],
      );
      const reread = await tool(editor, "story", {
        verb: "read",
        documentId: askedStory.json.id,
      });
      const emptied = await tool(editor, "story", {
        verb: "write",
        documentId: askedStory.json.id,
        etag: reread.value.etag,
        expectedRevisionId: reread.value.revisionId,
        text: slidesStory("Asked talk"),
      });
      assert.equal(emptied.ok, true, JSON.stringify(emptied.value));
      // Their own Public copy makes them owner of what it lands in, so this one publishes directly.
      const refusedUpdate = await post(editor, "/api/v1/folder-publications", {
        sourceFolderId: asked,
        destinationFolderId: home,
      });
      assert.equal(refusedUpdate.status, 422, refusedUpdate.body);
      assert.equal(refusedUpdate.json.error, REFUSED);
      assert.equal(
        (await stateOfDocument(copy.id)).publication_id,
        copy.publication_id,
      );
    },
  );

  // DG-SLOW: at most 1,000 findings are kept. What refuses a save or a publication still does.
  // Each callout's exit is a warning: it never leaves. A missing `::diagram` would not do: the
  // save's own link check calls it an error, where the compiler only warns.
  const pastTheList = (text) => {
    const idle = Array.from(
      { length: 1200 },
      (_, i) => `:::callout{#b-${i} exit=disappear}\nx\n:::`,
    );
    return text.replace(
      "The s-open slide.",
      `The s-open slide.\n\n${idle.join("\n\n")}`,
    );
  };

  await t.test(
    "an error after more than 1,000 warnings still refuses the save of a shared story",
    async () => {
      const WARNED = pastTheList(filledOf(slidesStory("Many warnings")));
      const made = await post(editor, "/api/v1/stories", {
        folderId: team.id,
        title: "Many warnings",
        yaml: WARNED,
      });
      assert.equal(made.status, 201, made.body);
      const id = made.json.id;
      created.push(id);
      const read = await get(editor, `/api/v1/documents/${id}`);
      assert.equal(read.status, 200, read.body);
      const base = await headOf(id);
      const refused = await post(
        editor,
        `/api/v1/documents/${id}/revisions`,
        {
          expectedRevisionId: base,
          yaml: WARNED.replace(
            "It has content now.",
            "It has content now.\n\n<script>x</script>",
          ),
          schemaVersion: "1",
          summary: "",
        },
        { "If-Match": read.headers.etag, "Idempotency-Key": randomUUID() },
      );
      assert.equal(refused.status, 422, refused.body);
      assert.equal(refused.json.code, "validation-failed");
      assert.equal(await headOf(id), base);
    },
  );

  await t.test(
    "an unfinished slide after more than 1,000 findings still refuses the publication",
    async () => {
      const made = await post(editor, "/api/v1/stories", {
        folderId: team.id,
        title: "Many and unfinished",
        yaml: pastTheList(slidesStory("Many and unfinished")),
      });
      assert.equal(made.status, 201, made.body);
      const id = made.json.id;
      created.push(id);
      // Only who wrote the revision may submit it.
      const submitted = await post(editor, "/api/v1/proposals", {
        targetDocumentId: id,
        submittedDocumentId: id,
        submittedRevisionId: await headOf(id),
        expectedPublicationId: null,
        summary: "Publish",
      });
      assert.equal(submitted.status, 201, submitted.body);
      const proposal = submitted.json;
      const read = await get(owner, `/api/v1/proposals/${proposal.id}`);
      const refused = await post(
        owner,
        `/api/v1/proposals/${proposal.id}/approve`,
        {
          expectedPublicationId: proposal.expectedPublicationId,
          submittedRevisionId: proposal.submittedRevisionId,
          comment: "Approved",
        },
        { "If-Match": read.headers.etag, "Idempotency-Key": randomUUID() },
      );
      assert.equal(refused.status, 422, refused.body);
      assert.equal(
        refused.json.error,
        "This story cannot be published. Stop 2, “New slide”: the content area is empty.",
      );
      assert.equal((await stateOfDocument(id)).publication_id, null);
    },
  );

  // DG-504 milestone 2: the optional Idempotency-Key of the story create.
  await t.test(
    "DG-504: a keyed REST story create answers a repeat with the first story and another request with idempotency-conflict",
    async () => {
      const key = randomUUID();
      const body = { folderId: team.id, title: "Keyed story", yaml: HOST };
      const keyed = { "Idempotency-Key": key };
      const first = await post(editor, "/api/v1/stories", body, keyed);
      assert.equal(first.status, 201, first.body);
      created.push(first.json.id);
      const audits = async () =>
        (await query("SELECT count(*)::int AS n FROM audit"))[0].n;
      const before = { stories: await storyCount(), audit: await audits() };
      const again = await post(editor, "/api/v1/stories", body, keyed);
      assert.equal(again.status, 201, again.body);
      assert.equal(again.json.id, first.json.id);
      assert.equal(again.json.kind, "story");
      for (const [path, other] of [
        ["/api/v1/stories", { ...body, title: "Another keyed story" }],
        // A document create under the story create's key is another request.
        [
          "/api/v1/documents",
          {
            folderId: team.id,
            title: "Keyed story",
            kind: "diagram",
            yaml: 'diagram: "1"\nnodes: []\nedges: []\n',
            schemaVersion: "1",
            dependencySelections: [],
          },
        ],
      ]) {
        const refused = await post(editor, path, other, keyed);
        assert.equal(refused.status, 409, refused.body);
        assert.equal(refused.json.code, "idempotency-conflict");
      }
      assert.deepEqual(
        { stories: await storyCount(), audit: await audits() },
        before,
      );
    },
  );

  // DG-504 milestone 3: the story verb create passes its key to the same
  // content create, fingerprinted over the verb's arguments.
  await t.test(
    "DG-504: a keyed MCP story create answers a repeat with the first story; another request, or the REST create's key, is conflict",
    async () => {
      const key = randomUUID();
      const args = {
        verb: "create",
        folderId: team.id,
        title: "Keyed over MCP",
        text: HOST,
        idempotencyKey: key,
      };
      const first = await tool(editor, "story", args);
      assert.equal(first.ok, true, JSON.stringify(first.value).slice(0, 2000));
      assert.equal(first.value.idempotencyKey, key);
      created.push(first.value.document.id);
      const audits = async () =>
        (await query("SELECT count(*)::int AS n FROM audit"))[0].n;
      const before = { stories: await storyCount(), audit: await audits() };
      const again = await tool(editor, "story", args);
      assert.equal(again.ok, true, JSON.stringify(again.value).slice(0, 2000));
      assert.equal(again.value.document.id, first.value.document.id);
      assert.equal(again.value.idempotencyKey, key);
      const other = await tool(editor, "story", {
        ...args,
        title: "Another keyed story over MCP",
      });
      assert.equal(other.ok, false);
      assert.equal(other.value.code, "conflict");
      assert.equal(other.value.idempotencyKey, key);
      // The content service keeps the key (no generic MCP row).
      const rows = await query(
        "SELECT operation FROM idempotency_results WHERE key=$1",
        [key],
      );
      assert.deepEqual(
        rows.map((row) => row.operation),
        ["content.create"],
      );
      // A key the REST create used: the MCP call is another request.
      const restKey = randomUUID();
      const rest = await post(
        editor,
        "/api/v1/stories",
        { folderId: team.id, title: "Keyed over REST", yaml: HOST },
        { "Idempotency-Key": restKey },
      );
      assert.equal(rest.status, 201, rest.body);
      created.push(rest.json.id);
      const afterRest = {
        stories: await storyCount(),
        audit: await audits(),
      };
      const crossed = await tool(editor, "story", {
        ...args,
        title: "Keyed over REST",
        idempotencyKey: restKey,
      });
      assert.equal(crossed.ok, false);
      assert.equal(crossed.value.code, "conflict");
      assert.deepEqual(
        { stories: await storyCount(), audit: await audits() },
        afterRest,
      );
      assert.equal((await storyCount()) - before.stories, 1);
    },
  );
});
