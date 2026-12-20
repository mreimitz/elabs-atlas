import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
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
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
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
const cursorKeys = `it:${Buffer.alloc(32, 7).toString("base64url")}`;
const opaque = () => randomBytes(32).toString("base64url");
const sha = (value) => createHash("sha256").update(value).digest("hex");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Serves the real managed server (createManagedServer with the mounted route
 * table from routes/index.mjs, DG-109) over the composed dependencies, so the
 * copy route, its composed adapter and the document reads are the ones every
 * hosted server runs.
 */
async function serve(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-copy-db-"));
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

function assertError(response, status, code) {
  assert.equal(response.status, status, response.body);
  assert.deepEqual(Object.keys(response.json), ["error", "code", "requestId"]);
  assert.equal(response.json.code, code);
  assert.equal(response.headers["cache-control"], "no-store");
}

test("private copy route on PostgreSQL: lineage, rights, 404 parity, no detachment, revocation", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_copies_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const engineDir = await mkdtemp(join(tmpdir(), "atlas-managed-copy-engine-"));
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

  const now = Date.now();
  const actors = new Map();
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
      expiresAt: now + 600000,
      writableUntil: now + 600000,
      identityVersion: "1",
      sessionId: session.id,
      sessionVersion: String(session.version),
    };
    actors.set(token, actor);
    evidence.set(subject.objectId, {
      ...actor,
      sessionId: undefined,
      sessionVersion: undefined,
    });
    return { actor, token, csrf };
  }
  const owner = await employee("Owner"),
    author = await employee("Author"),
    reader = await employee("Reader"),
    stranger = await employee("Stranger");
  const audit = (who = owner) => ({
    actorId: who.actor.id,
    action: "copy-routes.fixture",
    requestId: randomUUID(),
  });
  async function folder(folderName, grants) {
    return store.transaction(
      async (tx) => {
        const f = await tx.folders.create({
          audit: audit(),
          name: folderName,
          ownerIds: [owner.actor.id],
          accessMode: "restricted",
        });
        for (const [who, role] of grants)
          await tx.grants.add({
            folderId: f.id,
            tenantId,
            principalType: "user",
            objectId: who.actor.objectId,
            role,
          });
        return f;
      },
      { policyMutation: true },
    );
  }
  const shared = await folder("Shared", [
    [owner, "folder-owner"],
    [author, "contributor"],
    [reader, "reader"],
  ]);
  const hidden = await folder("Hidden", [[owner, "folder-owner"]]);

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
      oidcConfigurationFactory: async () => {
        throw new Error("no provider in this suite");
      },
      directory: {
        operationTimeoutMs: 1000,
        async inspect(objectId) {
          return evidence.get(objectId);
        },
        async inspectGroup() {
          return undefined;
        },
      },
      createContentServices: (config) =>
        createContentServices({ ...config, ...compatibility }),
    },
  });
  t.after(() => composed.close());
  // The composition builds the copy adapter itself (DG-109); over the real
  // content services it also carries the DG-326 design-draft command and
  // DG-609's design system import and the confirm of its marks.
  assert.deepEqual(Object.keys(composed.dependencies.copies), [
    "createCopy",
    "createDesignDraft",
    "importDesignSystem",
    "confirmDesignChecks",
  ]);
  // Real content services, constructed the way composition constructs them,
  // for the fixtures (create, link, save); copies go through the route.
  const content = createContentServices({
    store,
    tenantId,
    clock: Date.now,
    ...compatibility,
  });
  const port = await serve(t, {
    ...composed.dependencies,
    // Eligibility rechecks are covered by the auth-routes suites. Here the
    // cookie maps to the stored session; Origin and CSRF go through the real
    // composed identity against PostgreSQL, and the content service rechecks
    // the session row and evaluates policy in its own transactions.
    identity: {
      ...composed.dependencies.identity,
      authenticateUnsafe(input) {
        return unsafeThenAuthenticate(this, input);
      },
      authenticate: async ({ sessionToken }) => {
        const actor = actors.get(sessionToken);
        if (!actor)
          throw Object.assign(new Error(), {
            name: "IdentityError",
            code: "authentication-required",
          });
        return actor;
      },
    },
  });

  const headers = (who, extra = {}) => ({
    Cookie: `__Host-atlas_session=${who.token}`,
    Origin: ORIGIN,
    "X-CSRF-Token": who.csrf,
    "Content-Type": "application/json",
    ...extra,
  });
  const postCopy = (who, body, extra = {}) => {
    const text = typeof body === "string" ? body : JSON.stringify(body);
    return call(port, "/api/v1/copies", {
      method: "POST",
      headers: {
        ...headers(who, extra),
        "Content-Length": Buffer.byteLength(text),
      },
      body: text,
    });
  };
  const get = (path, who) =>
    call(port, path, {
      headers: { Cookie: `__Host-atlas_session=${who.token}` },
    });
  const snapshot = async () =>
    (
      await db.query(
        "SELECT (SELECT count(*)::int FROM documents) AS documents,(SELECT count(*)::int FROM revisions) AS revisions,(SELECT count(*)::int FROM revision_dependencies) AS dependencies,(SELECT count(*)::int FROM copy_origins) AS origins,(SELECT count(*)::int FROM audit) AS audit,(SELECT count(*)::int FROM event_outbox) AS events,(SELECT jsonb_agg(jsonb_build_array(id,head_revision_id,version) ORDER BY id) FROM documents) AS heads",
      )
    ).rows[0];
  const record = (id) =>
    store.read((tx) =>
      tx.readModels.documents.getProjectionRecord({ tenantId, id }),
    );
  const pins = async (revisionId) =>
    (
      await db.query(
        "SELECT reference,kind,document_id,dependency_revision_id,content_hash,hash_meaning FROM revision_dependencies WHERE revision_id=$1 ORDER BY reference",
        [revisionId],
      )
    ).rows;
  const sourceBytes = async (revisionId) =>
    (
      await db.query("SELECT source_bytes FROM revisions WHERE id=$1", [
        revisionId,
      ])
    ).rows[0].source_bytes;

  // Fixture publication, the same direct-store pattern as the content
  // workflow suite: a recorded approved proposal, then the publication.
  async function publish(d, number = 1) {
    const reviewBase = (
      await db.query(
        "SELECT review_base_publication_id FROM revisions WHERE id=$1",
        [d.headRevisionId],
      )
    ).rows[0].review_base_publication_id;
    const p = await store.transaction((tx) =>
      tx.proposals.insert({
        tenantId,
        targetDocumentId: d.id,
        submittedDocumentId: d.id,
        submittedRevisionId: d.headRevisionId,
        expectedPublicationId: reviewBase,
        authorId: owner.actor.id,
        submittedTitle: d.title,
        submittedKind: d.kind,
        submissionSummary: "Published summary",
        audit: audit(),
      }),
    );
    return store.transaction(async (tx) => {
      await tx.query(
        "UPDATE proposals SET status='approved',decision_comment='',decision_actor_id=$2,decision_at=$3,version=version+1 WHERE id=$1",
        [p.id, owner.actor.id, new Date(now)],
      );
      await tx.audit.append({
        ...audit(),
        resourceId: p.id,
        resourceVersion: "2",
      });
      const pub = await tx.publications.insert({
        tenantId,
        documentId: d.id,
        number,
        revisionDocumentId: d.id,
        revisionId: d.headRevisionId,
        proposalId: p.id,
        authorId: owner.actor.id,
        approverId: owner.actor.id,
        rendererVersion: "fixture",
        audit: audit(),
      });
      await tx.query(
        "UPDATE documents SET publication_id=$2,version=version+1 WHERE id=$1",
        [d.id, pub.id],
      );
      await tx.audit.append({
        ...audit(),
        resourceId: d.id,
        resourceVersion: (await tx.documents.get(d.id)).version,
      });
      return pub;
    });
  }
  const yaml =
    '# Exact source\r\ndiagram: "1"\nnodes:\n  - id: root # Ω  \nedges: []\n';
  const create = async (folderId, title, kind = "diagram", text = yaml) =>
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

  // A protected reusable component owned by Owner, published, and pinned
  // as published by the source diagram that Owner then publishes.
  let component = await create(
    shared.id,
    "Owner component",
    "component",
    'diagram: "1"\nnodes:\n  - id: nested\nedges: []\n',
  );
  const componentPublication = await publish(component);
  component = await record(component.id);
  let source = await create(shared.id, "Published source");
  const selection = {
    kind: "diagram",
    reference: "ws/components/owner-part",
    source: { type: "publication", publicationId: componentPublication.id },
  };
  await content.linkComponent({
    actor: owner.actor,
    input: {
      documentId: source.id,
      expectedRevisionId: source.headRevisionId,
      reference: selection.reference,
      source: selection.source,
      dependencySelections: [selection],
    },
    ifMatch: aggregateEtag({
      tenantId,
      kind: "document",
      id: source.id,
      version: String(source.version),
    }),
    requestId: randomUUID(),
  });
  source = await record(source.id);
  const publication = await publish(source);
  source = await record(source.id);
  const sourcePins = await pins(publication.revisionId);
  assert.equal(sourcePins.length, 1);
  assert.equal(sourcePins[0].document_id, component.id);
  let hiddenSource = await create(hidden.id, "Hidden source");
  const hiddenPublication = await publish(hiddenSource);
  hiddenSource = await record(hiddenSource.id);
  const componentBefore = await record(component.id);

  let authorCopy;

  await t.test("CSRF and request-shape refusals change nothing", async () => {
    const before = await snapshot();
    const body = { sourcePublicationId: publication.id };
    for (const extra of [
      { Origin: "https://evil.example" },
      { "X-CSRF-Token": owner.csrf },
      { "X-CSRF-Token": opaque() },
    ])
      assertError(await postCopy(author, body, extra), 403, "csrf-invalid");
    assertError(
      await postCopy(author, body, { "Content-Type": "text/plain" }),
      400,
      "invalid-request",
    );
    assertError(
      await postCopy(author, body, { "If-Match": '"x"' }),
      400,
      "invalid-request",
    );
    assertError(
      await postCopy(author, '{"sourcePublicationId":'),
      400,
      "invalid-request",
    );
    assertError(
      await postCopy(author, { sourcePublicationId: "not-a-uuid" }),
      400,
      "invalid-request",
    );
    assertError(
      await postCopy(author, { ...body, title: "" }),
      400,
      "invalid-request",
    );
    assertError(
      await postCopy(author, { ...body, title: "t".repeat(513) }),
      400,
      "invalid-request",
    );
    assertError(
      await call(port, "/api/v1/copies", {
        method: "POST",
        headers: {
          ...headers(author),
          "Content-Length": String(16 * 1024 + 1),
        },
      }),
      413,
      "request-too-large",
    );
    assert.deepEqual(await snapshot(), before);
  });

  await t.test(
    "an author copies an authorized publication with exact bytes, pins and lineage",
    async () => {
      const before = await snapshot();
      const response = await postCopy(
        author,
        { sourcePublicationId: publication.id },
        { "X-Request-Id": "copy-route-client-id" },
      );
      assert.equal(response.status, 201, response.body);
      assert.equal(response.headers["cache-control"], "no-store");
      assert.equal(response.headers.etag, undefined);
      validateManagedModel("Copy", response.json);
      authorCopy = response.json;
      const lineage = {
        sourceDocumentId: source.id,
        sourcePublicationId: publication.id,
        sourceRevisionId: publication.revisionId,
      };
      assert.equal(authorCopy.authorId, author.actor.id);
      assert.equal(authorCopy.documentId, authorCopy.id);
      assert.deepEqual(authorCopy.lineage, lineage);

      const stored = await record(authorCopy.documentId);
      assert.equal(stored.visibility, "private");
      assert.equal(stored.ownerId, author.actor.id);
      // DG-75 owner decision (batch 5): the copy lands in the copier's own
      // Personal root, provisioned on this first copy, not the source folder.
      const personal = (
        await db.query(
          "SELECT id,parent_id,access_mode,personal_owner_id FROM folders WHERE personal_owner_id=$1",
          [author.actor.id],
        )
      ).rows;
      assert.equal(personal.length, 1);
      assert.deepEqual(
        {
          parent: personal[0].parent_id,
          mode: personal[0].access_mode,
          owner: personal[0].personal_owner_id,
        },
        { parent: null, mode: "restricted", owner: author.actor.id },
      );
      assert.equal(stored.folderId, personal[0].id);
      assert.notEqual(stored.folderId, shared.id);
      assert.equal(stored.title, "Published source (copy)");
      assert.deepEqual(stored.lineage, lineage);
      assert.deepEqual(
        (
          await db.query(
            "SELECT source_document_id,source_publication_id,source_revision_id FROM copy_origins WHERE document_id=$1",
            [authorCopy.documentId],
          )
        ).rows,
        [
          {
            source_document_id: source.id,
            source_publication_id: publication.id,
            source_revision_id: publication.revisionId,
          },
        ],
      );
      // Exact source bytes and the same pinned component: nothing detached.
      assert.deepEqual(
        await sourceBytes(stored.headRevisionId),
        await sourceBytes(publication.revisionId),
      );
      assert.deepEqual(await pins(stored.headRevisionId), sourcePins);
      const revision = (
        await db.query(
          "SELECT review_base_publication_id,actor_id FROM revisions WHERE id=$1",
          [stored.headRevisionId],
        )
      ).rows[0];
      assert.equal(revision.review_base_publication_id, publication.id);
      assert.equal(revision.actor_id, author.actor.id);
      // Audited as copy.create under a server-generated request ID.
      const audits = (
        await db.query(
          "SELECT actor_id,request_id FROM audit WHERE action='copy.create' AND resource_id=$1",
          [authorCopy.documentId],
        )
      ).rows;
      assert.ok(audits.length >= 1);
      for (const row of audits) {
        assert.equal(row.actor_id, author.actor.id);
        assert.match(row.request_id, UUID);
      }
      assert.equal(
        (
          await db.query(
            "SELECT count(*)::int AS n FROM audit WHERE request_id=$1",
            ["copy-route-client-id"],
          )
        ).rows[0].n,
        0,
      );
      // Source and protected component untouched.
      assert.deepEqual(await record(source.id), source);
      assert.deepEqual(await record(component.id), componentBefore);
      const after = await snapshot();
      assert.equal(after.documents, before.documents + 1);
      assert.equal(after.origins, before.origins + 1);

      // The author reads the copy; the folder owner and a reader cannot.
      const own = await get(
        `/api/v1/documents/${authorCopy.documentId}`,
        author,
      );
      assert.equal(own.status, 200, own.body);
      assert.deepEqual(own.json.lineage, lineage);
      for (const who of [owner, reader, stranger])
        assertError(
          await get(`/api/v1/documents/${authorCopy.documentId}`, who),
          404,
          "not-found",
        );
    },
  );

  await t.test(
    "readers may copy; an explicit title is kept; strangers get 404",
    async () => {
      const response = await postCopy(reader, {
        sourcePublicationId: publication.id,
        title: "Reader version",
      });
      assert.equal(response.status, 201, response.body);
      const stored = await record(response.json.documentId);
      assert.equal(stored.ownerId, reader.actor.id);
      assert.equal(stored.title, "Reader version");
      assert.notEqual(response.json.documentId, authorCopy.documentId);
      assertError(
        await get(`/api/v1/documents/${response.json.documentId}`, author),
        404,
        "not-found",
      );
      const before = await snapshot();
      assertError(
        await postCopy(stranger, { sourcePublicationId: publication.id }),
        404,
        "not-found",
      );
      assert.deepEqual(await snapshot(), before);
    },
  );

  await t.test(
    "unreadable, missing and non-publication sources are one identical 404",
    async () => {
      const before = await snapshot();
      const bodies = [];
      for (const sourcePublicationId of [
        hiddenPublication.id,
        randomUUID(),
        hiddenSource.id,
        authorCopy.documentId,
        hiddenSource.headRevisionId,
      ]) {
        const response = await postCopy(
          author,
          { sourcePublicationId },
          { "X-Request-Id": "parity" },
        );
        assertError(response, 404, "not-found");
        assert.equal(response.headers["set-cookie"], undefined);
        bodies.push(response.body);
      }
      assert.equal(new Set(bodies).size, 1);
      assert.deepEqual(await snapshot(), before);
    },
  );

  await t.test(
    "G-PROTECTED-DETACH: detach requests are refused and nothing is written",
    async () => {
      const before = await snapshot();
      for (const extra of [
        { detach: true },
        { detachComponents: [component.id] },
        { detach: { reference: selection.reference } },
        { protectedChange: true },
        {
          dependencySelections: [
            {
              kind: "diagram",
              reference: selection.reference,
              source: {
                type: "revision",
                documentId: component.id,
                revisionId: component.headRevisionId,
              },
            },
          ],
        },
        { yaml: 'diagram: "1"\nnodes: []\nedges: []\n' },
        { ownerId: owner.actor.id },
        { folderId: hidden.id },
      ])
        assertError(
          await postCopy(author, {
            sourcePublicationId: publication.id,
            ...extra,
          }),
          400,
          "invalid-request",
        );
      assert.deepEqual(await snapshot(), before);
      assert.deepEqual(await record(component.id), componentBefore);
    },
  );

  await t.test("concurrent copies of one publication both commit", async () => {
    const before = await snapshot();
    const results = await Promise.all([
      postCopy(author, { sourcePublicationId: publication.id }),
      postCopy(author, { sourcePublicationId: publication.id }),
    ]);
    for (const response of results)
      assert.equal(response.status, 201, response.body);
    assert.notEqual(results[0].json.id, results[1].json.id);
    for (const response of results)
      assert.deepEqual(
        await pins((await record(response.json.documentId)).headRevisionId),
        sourcePins,
      );
    const after = await snapshot();
    assert.equal(after.documents, before.documents + 2);
  });

  await t.test(
    "a newer source publication neither changes the copy nor its pinned origin",
    async () => {
      const copyBefore = await record(authorCopy.documentId);
      await content.save({
        actor: owner.actor,
        documentId: source.id,
        input: {
          expectedRevisionId: source.headRevisionId,
          yaml: yaml + "# second edition\n",
          schemaVersion: "1",
          summary: "Second edition",
        },
        ifMatch: aggregateEtag({
          tenantId,
          kind: "document",
          id: source.id,
          version: String(source.version),
        }),
        requestId: randomUUID(),
      });
      source = await record(source.id);
      const second = await publish(source, 2);
      assert.deepEqual(await record(authorCopy.documentId), copyBefore);
      const fresh = await postCopy(author, { sourcePublicationId: second.id });
      assert.equal(fresh.status, 201, fresh.body);
      assert.equal(fresh.json.lineage.sourcePublicationId, second.id);
      // The first publication stays copyable: copies pin an immutable one.
      const old = await postCopy(author, {
        sourcePublicationId: publication.id,
      });
      assert.equal(old.status, 201, old.body);
      assert.deepEqual(
        await sourceBytes((await record(old.json.documentId)).headRevisionId),
        await sourceBytes(publication.revisionId),
      );
    },
  );

  await t.test(
    "revoking access to a pinned component's folder hides the copy that pins it",
    async () => {
      const parts = await folder("Parts", [
        [owner, "folder-owner"],
        [author, "reader"],
      ]);
      const part = await create(
        parts.id,
        "Restricted part",
        "component",
        'diagram: "1"\nnodes:\n  - id: part\nedges: []\n',
      );
      const partPublication = await publish(part);
      let composite = await create(shared.id, "Composite source");
      const partSelection = {
        kind: "diagram",
        reference: "ws/components/restricted-part",
        source: { type: "publication", publicationId: partPublication.id },
      };
      await content.linkComponent({
        actor: owner.actor,
        input: {
          documentId: composite.id,
          expectedRevisionId: composite.headRevisionId,
          reference: partSelection.reference,
          source: partSelection.source,
          dependencySelections: [partSelection],
        },
        ifMatch: aggregateEtag({
          tenantId,
          kind: "document",
          id: composite.id,
          version: String(composite.version),
        }),
        requestId: randomUUID(),
      });
      composite = await record(composite.id);
      const compositePublication = await publish(composite);
      const copied = await postCopy(author, {
        sourcePublicationId: compositePublication.id,
      });
      assert.equal(copied.status, 201, copied.body);
      assert.equal(
        (await get(`/api/v1/documents/${copied.json.documentId}`, author))
          .status,
        200,
      );
      await db.query(
        "DELETE FROM folder_grants WHERE folder_id=$1 AND object_id=$2",
        [parts.id, author.actor.objectId],
      );
      await db.query("UPDATE policy_state SET epoch=epoch+1");
      const before = await snapshot();
      // Shared access remains, but the copy's pinned part is now unreadable.
      assert.equal(
        (await get(`/api/v1/documents/${authorCopy.documentId}`, author))
          .status,
        200,
      );
      // Owner decision 2026-11-01 (DG-301): a person who lost a pinned part
      // keeps opening and editing the diagram; the part is drawn as not
      // available, nothing of it reaches them, and it stays closed itself.
      const opened = await get(
        `/api/v1/documents/${copied.json.documentId}`,
        author,
      );
      assert.equal(opened.status, 200, opened.body);
      const drawn = await get(
        `/api/v1/documents/${copied.json.documentId}/revisions/${opened.json.headRevisionId}/snapshot`,
        author,
      );
      assert.equal(drawn.status, 200, drawn.body);
      assert.deepEqual(drawn.json.components, [
        { reference: partSelection.reference, unavailable: true },
      ]);
      const hashes = (await pins(opened.json.headRevisionId)).map(
        (pin) => pin.content_hash,
      );
      assert.equal(hashes.length, 1);
      for (const text of [opened.body, drawn.body])
        for (const secret of [part.id, "Restricted part", ...hashes])
          assert.equal(text.includes(secret), false, `${secret} in ${text}`);
      assertError(
        await get(`/api/v1/documents/${part.id}`, author),
        404,
        "not-found",
      );
      assertError(
        await postCopy(author, {
          sourcePublicationId: compositePublication.id,
        }),
        404,
        "not-found",
      );
      assert.deepEqual(await snapshot(), before);
    },
  );

  await t.test(
    "revoking source-folder access refuses new copies and hides existing ones",
    async () => {
      await db.query(
        "DELETE FROM folder_grants WHERE folder_id=$1 AND object_id=$2",
        [shared.id, author.actor.objectId],
      );
      await db.query("UPDATE policy_state SET epoch=epoch+1");
      const before = await snapshot();
      assertError(
        await postCopy(author, { sourcePublicationId: publication.id }),
        404,
        "not-found",
      );
      assert.deepEqual(await snapshot(), before);
      assertError(
        await get(`/api/v1/documents/${authorCopy.documentId}`, author),
        404,
        "not-found",
      );
      // The copy itself is retained, unchanged, for audited recovery.
      assert.equal((await record(authorCopy.documentId)).id, authorCopy.id);
    },
  );
});
