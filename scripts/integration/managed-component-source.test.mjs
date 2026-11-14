/**
 * DG-110 step 1a on PostgreSQL through the mounted routes: the read-checked
 * `source` of a render-snapshot component, and `addedDependencySelections` on
 * a browser save (new `ws/` pins beside the inherited manifest).
 */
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
import { createReviewServices } from "../../server/managed/review-services.mjs";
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

async function serve(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-source-db-"));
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
  assert.equal(response.json.code, code, response.body);
}

test("DG-110 component source and added save pins on PostgreSQL routes", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_component_source_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const engineDir = await mkdtemp(
    join(tmpdir(), "atlas-managed-source-engine-"),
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

  const now = Date.now();
  const actors = new Map();
  const evidence = new Map();
  async function session(subject) {
    const token = opaque();
    const csrf = opaque();
    const row = await store.transaction((tx) =>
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
      sessionId: row.id,
      sessionVersion: String(row.version),
    };
    actors.set(token, actor);
    evidence.set(subject.objectId, {
      ...actor,
      sessionId: undefined,
      sessionVersion: undefined,
    });
    return { actor, token, csrf, subject };
  }
  async function employee(displayName) {
    const subject = await store.transaction((tx) =>
      tx.subjects.upsert({ tenantId, objectId: randomUUID(), displayName }),
    );
    return session(subject);
  }
  const owner = await employee("Owner"),
    author = await employee("Author"),
    reader = await employee("Reader"),
    copier = await employee("Copier"),
    outsider = await employee("Outsider");
  const audit = () => ({
    actorId: owner.actor.id,
    action: "component-source.fixture",
    requestId: randomUUID(),
  });
  const grant = (folderId, who, role) =>
    store.transaction(
      (tx) =>
        tx.grants.add({
          folderId,
          tenantId,
          principalType: "user",
          objectId: who.actor.objectId,
          role,
        }),
      { policyMutation: true },
    );
  async function folder(folderName, grants) {
    const f = await store.transaction(
      (tx) =>
        tx.folders.create({
          audit: audit(),
          name: folderName,
          ownerIds: [owner.actor.id],
          accessMode: "restricted",
        }),
      { policyMutation: true },
    );
    for (const [who, role] of grants) await grant(f.id, who, role);
    return f;
  }
  const components = await folder("Components", [
    [owner, "folder-owner"],
    [author, "contributor"],
    [reader, "reader"],
    [copier, "contributor"],
  ]);
  const consumers = await folder("Consumers", [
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
  const port = await serve(t, {
    ...composed.dependencies,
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
              "Content-Type": "application/json",
              "Content-Length": Buffer.byteLength(text ?? ""),
            }),
        ...extra,
      },
      body: text,
    });
  };
  const get = (who, path) => send(who, "GET", path);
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
  const componentYaml = (label) =>
    `diagram: "1"\nnodes:\n  - id: ${label}\nedges: []\n`;
  const consumerYaml = (...references) =>
    `diagram: "1"\nnodes: [${references
      .map((r, i) => `{id: n${i}, ref: ${r}}`)
      .join(", ")}]\nedges: []\n`;
  async function create(who, folderId, title, kind, yaml) {
    const response = await send(who, "POST", "/api/v1/documents", {
      folderId,
      title,
      kind,
      yaml,
      schemaVersion: "1",
      dependencySelections: [],
    });
    assert.equal(response.status, 201, response.body);
    return response.json;
  }
  const save = async (who, id, fields) => {
    const d = await head(id);
    return send(
      who,
      "POST",
      `/api/v1/documents/${id}/revisions`,
      {
        expectedRevisionId: d.headRevisionId,
        schemaVersion: "1",
        summary: "Saved",
        ...fields,
      },
      { "If-Match": d.etag },
    );
  };
  /** Submits a document's head and approves it as the folder owner. */
  async function publish(submitter, documentId, targetDocumentId) {
    const d = await head(documentId);
    const reviewBase = (
      await db.query(
        "SELECT review_base_publication_id FROM revisions WHERE id=$1",
        [d.headRevisionId],
      )
    ).rows[0].review_base_publication_id;
    const submitted = await send(submitter, "POST", "/api/v1/proposals", {
      targetDocumentId: targetDocumentId ?? documentId,
      submittedDocumentId: documentId,
      submittedRevisionId: d.headRevisionId,
      expectedPublicationId: reviewBase,
      summary: "Publish",
    });
    assert.equal(submitted.status, 201, submitted.body);
    const approved = await send(
      owner,
      "POST",
      `/api/v1/proposals/${submitted.json.id}/approve`,
      {
        expectedPublicationId: reviewBase,
        submittedRevisionId: d.headRevisionId,
        comment: "Approved",
      },
      {
        "If-Match": aggregateEtag({
          tenantId,
          kind: "proposal",
          id: submitted.json.id,
          version: "1",
        }),
        "Idempotency-Key": randomUUID(),
      },
    );
    assert.equal(approved.status, 201, approved.body);
    validateManagedModel("PublicPublication", approved.json);
    return approved.json;
  }
  const pins = async (revisionId) =>
    (
      await db.query(
        "SELECT reference,document_id,dependency_revision_id,source_publication_id FROM revision_dependencies WHERE revision_id=$1 ORDER BY reference",
        [revisionId],
      )
    ).rows;
  const counts = async () =>
    (
      await db.query(
        "SELECT (SELECT count(*)::int FROM revisions) AS revisions,(SELECT count(*)::int FROM revision_dependencies) AS pins,(SELECT jsonb_agg(jsonb_build_array(id,head_revision_id,version) ORDER BY id) FROM documents) AS heads",
      )
    ).rows[0];

  // Two published components in the shared Components folder, one hidden one.
  const first = await create(
    owner,
    components.id,
    "First",
    "component",
    componentYaml("first"),
  );
  const firstPub = await publish(owner, first.id);
  const second = await create(
    owner,
    components.id,
    "Second",
    "component",
    componentYaml("second"),
  );
  const secondPub = await publish(owner, second.id);
  const secret = await create(
    owner,
    hidden.id,
    "Secret",
    "component",
    componentYaml("secret"),
  );
  const secretPub = await publish(owner, secret.id);
  const consumer = await create(
    author,
    consumers.id,
    "Consumer",
    "diagram",
    consumerYaml(),
  );
  const firstPin = {
    kind: "diagram",
    reference: "ws/components/first",
    source: { type: "publication", publicationId: firstPub.id },
  };
  const secondPin = {
    kind: "diagram",
    reference: "ws/components/second",
    source: { type: "publication", publicationId: secondPub.id },
  };

  await t.test("a save adds a pin beside the inherited pins", async () => {
    // The first pin through the existing full replacement.
    const pinned = await save(author, consumer.id, {
      yaml: consumerYaml("ws/components/first"),
      dependencySelections: [firstPin],
    });
    assert.equal(pinned.status, 201, pinned.body);
    // Typing a second reference and sending only its pin keeps the first.
    const yaml = consumerYaml("ws/components/first", "ws/components/second");
    const saved = await save(author, consumer.id, {
      yaml,
      addedDependencySelections: [secondPin],
    });
    assert.equal(saved.status, 201, saved.body);
    validateManagedModel("Revision", saved.json);
    assert.equal(saved.json.valid, true, saved.body);
    assert.equal(
      saved.json.diagnostics.some((d) => d.code === "ref-missing"),
      false,
    );
    assert.deepEqual(await pins(saved.json.id), [
      {
        reference: "ws/components/first",
        document_id: first.id,
        dependency_revision_id: firstPub.revisionId,
        source_publication_id: firstPub.id,
      },
      {
        reference: "ws/components/second",
        document_id: second.id,
        dependency_revision_id: secondPub.revisionId,
        source_publication_id: secondPub.id,
      },
    ]);
    // A later plain save inherits both pins unchanged.
    const plain = await save(author, consumer.id, { yaml: yaml + "# note\n" });
    assert.equal(plain.status, 201, plain.body);
    assert.deepEqual(
      (await pins(plain.json.id)).map((p) => p.reference),
      ["ws/components/first", "ws/components/second"],
    );
  });

  await t.test(
    "a save adds a pin to the current revision of a shared draft the saver may edit",
    async () => {
      // The editor offers an editable draft and pins its current revision (owner decision
      // 2026-10-28); its text renders in the snapshot right after the save.
      const sketch = await create(
        author,
        consumers.id,
        "Sketch",
        "diagram",
        componentYaml("sketch"),
      );
      const user = await create(
        author,
        consumers.id,
        "Sketch user",
        "diagram",
        consumerYaml(),
      );
      const reference = `ws/${sketch.id}`;
      const saved = await save(author, user.id, {
        yaml: consumerYaml(reference),
        addedDependencySelections: [
          {
            kind: "diagram",
            reference,
            source: {
              type: "revision",
              documentId: sketch.id,
              revisionId: sketch.headRevisionId,
            },
          },
        ],
      });
      assert.equal(saved.status, 201, saved.body);
      assert.equal(saved.json.valid, true, saved.body);
      assert.deepEqual(await pins(saved.json.id), [
        {
          reference,
          document_id: sketch.id,
          dependency_revision_id: sketch.headRevisionId,
          source_publication_id: null,
        },
      ]);
      const snap = await get(
        author,
        `/api/v1/documents/${user.id}/revisions/${saved.json.id}/snapshot`,
      );
      assert.equal(snap.status, 200, snap.body);
      assert.deepEqual(
        snap.json.components.map((c) => [c.reference, c.yaml]),
        [[reference, componentYaml("sketch")]],
      );
    },
  );

  await t.test(
    "the added reference resolves after save and in a second session",
    async () => {
      const d = await head(consumer.id);
      const path = `/api/v1/documents/${consumer.id}/revisions/${d.headRevisionId}/snapshot`;
      const again = await session(author.subject);
      for (const who of [author, again]) {
        const snap = await get(who, path);
        assert.equal(snap.status, 200, snap.body);
        validateManagedModel("RenderSnapshot", snap.json);
        assert.deepEqual(
          snap.json.components.map((c) => [c.reference, c.yaml, c.source]),
          [
            [
              "ws/components/first",
              componentYaml("first"),
              {
                documentId: first.id,
                revisionId: firstPub.revisionId,
                publicationId: firstPub.id,
              },
            ],
            [
              "ws/components/second",
              componentYaml("second"),
              {
                documentId: second.id,
                revisionId: secondPub.revisionId,
                publicationId: secondPub.id,
              },
            ],
          ],
        );
      }
      const revision = await get(
        again,
        `/api/v1/documents/${consumer.id}/revisions/${d.headRevisionId}`,
      );
      assert.equal(revision.status, 200, revision.body);
      assert.equal(revision.json.valid, true);
    },
  );

  await t.test(
    "a save pinning an unreadable, private or already pinned source is refused",
    async () => {
      const before = await counts(),
        consumerBefore = await head(consumer.id);
      const yaml = consumerYaml(
        "ws/components/first",
        "ws/components/second",
        "ws/components/third",
      );
      const third = (source) => ({
        yaml,
        addedDependencySelections: [
          { kind: "diagram", reference: "ws/components/third", source },
        ],
      });
      // A component in a folder the author cannot read, by publication or revision.
      assertError(
        await save(
          author,
          consumer.id,
          third({ type: "publication", publicationId: secretPub.id }),
        ),
        404,
        "not-found",
      );
      assertError(
        await save(
          author,
          consumer.id,
          third({
            type: "revision",
            documentId: secret.id,
            revisionId: secret.headRevisionId,
          }),
        ),
        404,
        "not-found",
      );
      // Private copies: another person's is unreadable; the author's own would
      // hide the shared consumer from its folder.
      const copy = async (who) => {
        const response = await send(who, "POST", "/api/v1/copies", {
          sourcePublicationId: firstPub.id,
        });
        assert.equal(response.status, 201, response.body);
        return head(response.json.documentId);
      };
      const ownCopy = await copy(author),
        otherCopy = await copy(copier);
      assertError(
        await save(
          author,
          consumer.id,
          third({
            type: "revision",
            documentId: otherCopy.id,
            revisionId: otherCopy.headRevisionId,
          }),
        ),
        404,
        "not-found",
      );
      assertError(
        await save(
          author,
          consumer.id,
          third({
            type: "revision",
            documentId: ownCopy.id,
            revisionId: ownCopy.headRevisionId,
          }),
        ),
        400,
        "invalid-request",
      );
      // An inherited reference is changed only by the full replacement.
      assertError(
        await save(author, consumer.id, {
          yaml,
          addedDependencySelections: [
            { ...secondPin, source: firstPin.source },
          ],
        }),
        400,
        "invalid-request",
      );
      assertError(
        await save(author, consumer.id, {
          yaml,
          addedDependencySelections: [secondPin],
        }),
        400,
        "invalid-request",
      );
      assertError(
        await save(author, consumer.id, {
          yaml,
          dependencySelections: [firstPin, secondPin],
          addedDependencySelections: [],
        }),
        400,
        "invalid-request",
      );
      // A reader of the consumer folder cannot save at all.
      assertError(
        await save(reader, consumer.id, third(firstPin.source)),
        404,
        "not-found",
      );
      const after = await counts();
      // Only the two private copies were written.
      assert.equal(after.revisions, before.revisions + 2);
      assert.equal(after.pins, before.pins);
      const consumerAfter = await head(consumer.id);
      assert.equal(consumerAfter.headRevisionId, consumerBefore.headRevisionId);
      assert.equal(consumerAfter.version, consumerBefore.version);
    },
  );

  await t.test(
    "the snapshot source names the publication target and never the private copy",
    async () => {
      // The second component's current publication comes from the copier's
      // private copy: readable through the publication, not directly.
      const response = await send(copier, "POST", "/api/v1/copies", {
        sourcePublicationId: secondPub.id,
      });
      assert.equal(response.status, 201, response.body);
      const copyId = response.json.documentId;
      const edited = await save(copier, copyId, {
        yaml: componentYaml("second") + "# improved\n",
      });
      assert.equal(edited.status, 201, edited.body);
      const improved = await publish(copier, copyId, second.id);
      assert.equal(improved.documentId, second.id);
      // The consumer moves its second pin to that publication (full replacement).
      const yaml = consumerYaml("ws/components/first", "ws/components/second");
      const repinned = await save(author, consumer.id, {
        yaml,
        dependencySelections: [
          firstPin,
          {
            ...secondPin,
            source: { type: "publication", publicationId: improved.id },
          },
        ],
      });
      assert.equal(repinned.status, 201, repinned.body);
      const consumerPub = await publish(author, consumer.id);

      const expectedFirst = {
        documentId: first.id,
        revisionId: firstPub.revisionId,
        publicationId: firstPub.id,
      };
      // DG-110 step 1b: a publication pin names the publication's target
      // document (as the Publication does), even though the published
      // revision lives in the copier's private copy.
      const expectedSecond = {
        documentId: second.id,
        revisionId: improved.revisionId,
        publicationId: improved.id,
      };
      for (const who of [reader, owner, author]) {
        const snap = await get(
          who,
          `/api/v1/publications/${consumerPub.id}/snapshot`,
        );
        assert.equal(snap.status, 200, snap.body);
        validateManagedModel("PublicationSnapshot", snap.json);
        const [one, two] = snap.json.snapshot.components;
        assert.deepEqual(one.source, expectedFirst);
        assert.equal(two.reference, "ws/components/second");
        assert.equal(two.yaml, componentYaml("second") + "# improved\n");
        // The target is named, and nothing names the private copy.
        assert.deepEqual(two.source, expectedSecond);
        assert.equal(snap.body.includes(copyId), false);
      }
      // The published-document read and the review carry the same rule.
      const published = await get(
        reader,
        `/api/v1/documents/${consumer.id}/published`,
      );
      assert.equal(published.status, 200, published.body);
      assert.deepEqual(
        published.json.snapshot.components.map((c) => c.source ?? null),
        [expectedFirst, expectedSecond],
      );
      // The private copy's author, once a reader of the consumer, gets the
      // same target: a publication pin never names the copy.
      await grant(consumers.id, copier, "reader");
      const own = await get(
        copier,
        `/api/v1/publications/${consumerPub.id}/snapshot`,
      );
      assert.equal(own.status, 200, own.body);
      assert.deepEqual(own.json.snapshot.components[0].source, expectedFirst);
      assert.deepEqual(own.json.snapshot.components[1].source, expectedSecond);
      assert.equal(own.body.includes(copyId), false);

      // A reader added to the consumer folder after publication, with no
      // access to the Components folder, cannot read the consumer at all:
      // reading a closure needs each component's folder, so a "consumer-only"
      // reader never sees a component or its source.
      await grant(consumers.id, outsider, "reader");
      const outside = await get(
        outsider,
        `/api/v1/publications/${consumerPub.id}/snapshot`,
      );
      assertError(outside, 404, "not-found");
      assert.equal(outside.body.includes(first.id), false);
    },
  );

  await t.test(
    "moving and renaming a used component keeps every diagram using it working",
    async () => {
      // A hosted reference is bound to the component's document by its pin,
      // never to a folder or a name, so a move or rename rewrites nothing.
      // Proved for the author's shared consumer, which names components the
      // starter way (`ws/components/first`), and for a diagram in the reader's
      // own Personal area, which names one by its ID (`ws/<id>`).
      const etagOf = async (path) => {
        const response = await get(owner, path);
        assert.equal(response.status, 200, response.body);
        return response.headers.etag;
      };
      const subfolder = (folderName, parentId) =>
        store.transaction(
          async (tx) => {
            const f = await tx.folders.create({
              audit: audit(),
              name: folderName,
              ownerIds: [owner.actor.id],
              accessMode: "inherited",
              parentId,
            });
            await tx.grants.add({
              folderId: f.id,
              tenantId,
              principalType: "user",
              objectId: owner.actor.objectId,
              role: "folder-owner",
            });
            return f;
          },
          { policyMutation: true },
        );
      async function move(kind, id, destinationFolderId) {
        const previewed = await send(
          owner,
          "POST",
          `/api/v1/${kind}s/${id}/move-preview`,
          { destinationFolderId },
        );
        assert.equal(previewed.status, 200, previewed.body);
        const p = previewed.json;
        const moved = await send(
          owner,
          "POST",
          `/api/v1/${kind}s/${id}/move`,
          {
            previewId: p.id,
            destinationFolderId: p.destinationFolderId,
            expectedDestinationEtag: p.destinationEtag,
            acknowledgeExposure: false,
          },
          { "If-Match": p.sourceEtag },
        );
        assert.equal(moved.status, 200, moved.body);
      }
      async function rename(kind, id, body) {
        const path = `/api/v1/${kind}s/${id}`;
        const renamed = await send(owner, "PATCH", path, body, {
          "If-Match": await etagOf(path),
        });
        assert.equal(renamed.status, 200, renamed.body);
      }
      const firstSource = {
        documentId: first.id,
        revisionId: firstPub.revisionId,
        publicationId: firstPub.id,
      };
      const byId = `ws/${first.id}`;
      const byIdPin = {
        kind: "diagram",
        reference: byId,
        source: { type: "publication", publicationId: firstPub.id },
      };
      /** The head, the rendered components and the pins of one diagram. */
      async function look(who, id) {
        const d = await head(id);
        const revision = await get(
          who,
          `/api/v1/documents/${id}/revisions/${d.headRevisionId}`,
        );
        assert.equal(revision.status, 200, revision.body);
        const snap = await get(
          who,
          `/api/v1/documents/${id}/revisions/${d.headRevisionId}/snapshot`,
        );
        assert.equal(snap.status, 200, snap.body);
        return {
          head: d.headRevisionId,
          yaml: revision.json.yaml,
          components: snap.json.components.map((c) => [
            c.reference,
            c.yaml,
            c.source,
          ]),
          pins: await pins(d.headRevisionId),
        };
      }

      // The reader may only read the Components folder.
      const personal = await get(reader, "/api/v1/personal");
      assert.equal(personal.status, 200, personal.body);
      // DG-297: Personal has no fixed Diagrams folder any more; the diagram
      // goes to the Personal root (before: Personal › Diagrams).
      const diagrams = personal.json.root;
      const mine = await create(
        reader,
        diagrams.id,
        "Mine",
        "diagram",
        consumerYaml(),
      );
      const linked = await save(reader, mine.id, {
        yaml: consumerYaml(byId),
        addedDependencySelections: [byIdPin],
      });
      assert.equal(linked.status, 201, linked.body);

      const users = [
        { who: author, id: consumer.id },
        { who: reader, id: mine.id },
      ];
      const baseline = [];
      for (const u of users) {
        const now = await look(u.who, u.id);
        // Each diagram really shows the first component before anything moves.
        assert.ok(
          now.components.some(
            ([, yaml, source]) =>
              yaml === componentYaml("first") &&
              source?.documentId === first.id,
          ),
          JSON.stringify(now.components),
        );
        baseline.push(now);
      }
      const heads = baseline.map((b) => b.head);

      async function stillWorks(step) {
        for (const [i, u] of users.entries()) {
          const now = await look(u.who, u.id);
          // Nothing rewrote the diagram: the step wrote no revision of it.
          assert.equal(now.head, heads[i], step);
          assert.equal(now.yaml, baseline[i].yaml, step);
          // It still shows the same component text from the same source.
          assert.deepEqual(now.components, baseline[i].components, step);
          // Its owner can still save it, with every reference resolved and
          // still pinned to the same document, revision and publication.
          const saved = await save(u.who, u.id, {
            yaml: `${baseline[i].yaml}# after: ${step}\n`,
          });
          assert.equal(saved.status, 201, `${step}: ${saved.body}`);
          assert.equal(saved.json.valid, true, step);
          assert.equal(
            saved.json.diagnostics.some((d) => d.code === "ref-missing"),
            false,
            step,
          );
          const after = await look(u.who, u.id);
          assert.deepEqual(after.components, baseline[i].components, step);
          assert.deepEqual(after.pins, baseline[i].pins, step);
          heads[i] = after.head;
          baseline[i].yaml = after.yaml;
        }
      }

      const network = await subfolder("Network", components.id);
      await move("document", first.id, network.id);
      await stillWorks("the component moved into a subfolder");
      await rename("document", first.id, { title: "First, renamed" });
      await stillWorks("the component renamed");
      await rename("folder", network.id, { name: "Networking" });
      await stillWorks("its folder renamed");
      const platform = await subfolder("Platform", components.id);
      await move("folder", network.id, platform.id);
      await stillWorks("its folder moved");

      // The steps really happened.
      const moved = await get(owner, `/api/v1/documents/${first.id}`);
      assert.deepEqual(
        [moved.json.folderId, moved.json.title],
        [network.id, "First, renamed"],
      );
      const folder = await get(owner, `/api/v1/folders/${network.id}`);
      assert.deepEqual(
        [folder.json.parentId, folder.json.name],
        [platform.id, "Networking"],
      );

      // A diagram made after the moves links the component by the same ID.
      const later = await create(
        reader,
        diagrams.id,
        "Later",
        "diagram",
        consumerYaml(),
      );
      const fresh = await save(reader, later.id, {
        yaml: consumerYaml(byId),
        addedDependencySelections: [byIdPin],
      });
      assert.equal(fresh.status, 201, fresh.body);
      assert.equal(fresh.json.valid, true);
      assert.deepEqual((await look(reader, later.id)).components, [
        [byId, componentYaml("first"), firstSource],
      ]);
    },
  );
});
