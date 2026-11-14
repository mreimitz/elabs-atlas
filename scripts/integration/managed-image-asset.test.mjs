import { personalFolders } from "./personal-folders.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { createDeletionServices } from "../../server/managed/deletion-services.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createHistoryServices } from "../../server/managed/history-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createMoveServices } from "../../server/managed/move-services.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { configInput, tenantId } from "../tests/helpers/identity-harness.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { SUPPORTED_SCHEMA_VERSION } from "../../server/managed/schema-version.mjs";
import { createDocumentResolution } from "../../server/managed/document-resolution.mjs";
import { createUsedIn } from "../../server/managed/used-in-services.mjs";
import { createInbox } from "../../server/managed/notification-services.mjs";
import {
  REFERENCE_MESSAGES,
  wrongKindMessage,
} from "../../server/managed/document-pins.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";

/**
 * The Image asset kind on PostgreSQL (DG-145 step 1): createImage links one
 * image object; a caption save keeps that link without a new object; a
 * descriptor naming another object is refused on a shared document and kept
 * invalid on a private copy, which no approval publishes; linked assets and
 * pins sent by a client are 400; the mounted POST /api/v1/documents refuses
 * the kind; moves into any Personal folder (DG-297) and Public Assets are
 * allowed and into Public Catalog refused; a copy of a published image links the same object; a
 * restore keeps it; a save or restore above the kind's 8,000 bytes is
 * `content-too-large` (HTTP 413); trash and restore from the trash keep the
 * one linked object; a fresh database includes schema version 30. Every
 * content service is given an engine loader that throws, so no image path
 * loads the content engine.
 */
const ORIGIN = configInput.origin;
const cursorKeys = `it:${Buffer.alloc(32, 9).toString("base64url")}`;

async function serve(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-image-db-"));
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
          const bytes = Buffer.concat(chunks),
            text = bytes.toString();
          // Only a JSON answer is parsed; an image answer keeps its bytes.
          const json = /json/.test(res.headers["content-type"] ?? "");
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: text,
            bytes,
            json: json && text ? JSON.parse(text) : undefined,
          });
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}
const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const opaque = () => randomBytes(32).toString("base64url");
const sha = (value) => createHash("sha256").update(value).digest("hex");
const rejectsWith = async (promise, codes) => {
  await assert.rejects(promise, (error) => {
    assert.ok(codes.includes(error.code), `${error.name}:${error.code}`);
    return true;
  });
};
const noEngine = () => {
  throw new Error("an image must never load the content engine");
};

test("the Image asset kind on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_image_asset_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  assert.deepEqual(
    await migrateManaged({ connectionString: url.href, ssl: false }),
    FRESH_MIGRATION,
  );
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  t.after(async () => {
    await db.end();
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
  });

  const now = Date.now();
  const adminGroup = randomUUID();
  const evidence = new Map();
  // Session cookie -> actor, and actor id -> { token, csrf }, for the
  // mounted routes; Origin and CSRF go through the real composed identity.
  const actors = new Map(),
    credentials = new Map();
  async function employee(displayName, groupIds = []) {
    const subject = await store.transaction((tx) =>
      tx.subjects.upsert({ tenantId, objectId: randomUUID(), displayName }),
    );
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
      expiresAt: now + 600000,
      writableUntil: now + 600000,
      identityVersion: "1",
      sessionId: session.id,
      sessionVersion: String(session.version),
    };
    evidence.set(subject.objectId, {
      ...actor,
      sessionId: undefined,
      sessionVersion: undefined,
    });
    actors.set(token, actor);
    credentials.set(actor.id, { token, csrf });
    return actor;
  }
  const alice = await employee("Alice"),
    erin = await employee("Erin", [adminGroup]);
  const directory = {
    operationTimeoutMs: 1000,
    async inspect(objectId) {
      const found = evidence.get(objectId);
      if (!found) throw new IdentityError("authentication-required");
      return found;
    },
    async inspectGroup() {
      return undefined;
    },
  };
  const administratorEvidence = createGroupAdministratorEvidence({
    tenantId,
    groupObjectId: adminGroup,
  });
  const settings = { store, tenantId, clock: Date.now };
  const folders = createFolderServices({
    ...settings,
    directory,
    administratorEvidence,
  });
  const content = createContentServices({
    ...settings,
    administratorEvidence,
    contentCompatibility: createContentCompatibility({ loadEngine: noEngine }),
    catalogCompatibility: createCatalogCompatibility({ loadEngine: noEngine }),
  });
  const history = createHistoryServices({
    ...settings,
    administratorEvidence,
    contentServices: content,
  });
  const reads = createManagedReadServices({
    ...settings,
    administratorEvidence,
    loadEngine: noEngine,
  });
  const moves = createMoveServices({ ...settings, administratorEvidence });
  const review = createReviewServices({ ...settings, administratorEvidence });
  const deletion = createDeletionServices({
    ...settings,
    administratorEvidence,
  });
  // The mounted routes, composed as production composes them, with the
  // engine-free compatibility the services above use.
  const composed = composeManagedServices({
    services: { store: null, identity: configInput, cursorKeys },
    seams: {
      store,
      oidcConfigurationFactory: async () => {
        throw new Error("no provider in this suite");
      },
      directory,
      administratorEvidence,
      createContentServices: (config) =>
        createContentServices({
          ...config,
          contentCompatibility: createContentCompatibility({
            loadEngine: noEngine,
          }),
          catalogCompatibility: createCatalogCompatibility({
            loadEngine: noEngine,
          }),
        }),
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
  const unsafeHeaders = (actor, extra = {}) => ({
    Cookie: `__Host-atlas_session=${credentials.get(actor.id).token}`,
    Origin: ORIGIN,
    "X-CSRF-Token": credentials.get(actor.id).csrf,
    "Content-Type": "application/json",
    ...extra,
  });
  const assertError = (response, status, code) => {
    assert.equal(response.status, status, response.body);
    assert.deepEqual(Object.keys(response.json), [
      "error",
      "code",
      "requestId",
    ]);
    assert.equal(response.json.code, code);
  };

  const publicArea = await folders.ensurePublicArea({
    actor: erin,
    requestId: randomUUID(),
  });
  const pub = Object.fromEntries(
    Object.entries(publicArea.children).map(([slot, f]) => [slot, f.id]),
  );
  // DG-299: the Catalog is its own area beside Public.
  pub.catalog = (
    await folders.ensureCatalogArea({
      actor: erin,
      requestId: randomUUID(),
    })
  ).value.id;
  const area = await personalFolders(folders, {
    actor: alice,
    requestId: randomUUID(),
  });
  const personal = Object.fromEntries(
    Object.entries(area.children).map(([slot, f]) => [slot, f.id]),
  );
  const row = async (id) =>
    (
      await db.query(
        "SELECT kind,folder_id,visibility,head_revision_id,version FROM documents WHERE id=$1",
        [id],
      )
    ).rows[0];
  const revisionRow = async (id) =>
    (
      await db.query(
        "SELECT schema_version,valid,convert_from(source_bytes,'UTF8') AS text FROM revisions WHERE id=$1",
        [id],
      )
    ).rows[0];
  const counts = async () =>
    (
      await db.query(
        "SELECT (SELECT count(*)::int FROM documents) AS documents,(SELECT count(*)::int FROM revisions) AS revisions,(SELECT count(*)::int FROM asset_objects) AS objects,(SELECT count(*)::int FROM publications) AS publications",
      )
    ).rows[0];
  const linksOf = async (revisionId) =>
    (
      await db.query(
        "SELECT asset_id FROM revision_assets WHERE revision_id=$1 ORDER BY asset_id",
        [revisionId],
      )
    ).rows.map((r) => r.asset_id);
  const selection = (actor) => ({
    type: "user",
    tenantId,
    objectId: actor.objectId,
  });
  // An image object as the upload path stores it: validated, immutable.
  async function imageObject(contentType = "image/png") {
    const id = randomUUID(),
      objectKey = `image/${randomUUID()}`,
      bytes = randomBytes(64);
    await db.query(
      "INSERT INTO asset_objects(id,object_key,content_hash,byte_length,content_type,status) VALUES($1,$2,$3,$4,$5,'validated')",
      [id, objectKey, `sha256:${sha(bytes)}`, bytes.length, contentType],
    );
    await db.query("INSERT INTO asset_bytes(object_key,bytes) VALUES($1,$2)", [
      objectKey,
      bytes,
    ]);
    return { id, hash: `sha256:${sha(bytes)}` };
  }
  const descriptor = (hash, caption = "A first caption") =>
    `asset: ${hash}\ntitle: Network overview\nalt: Boxes and arrows\ncaption: ${JSON.stringify(caption)}\n`;
  const createImage = (actor, folderId, text, assetId) =>
    content.createImage({
      actor,
      folderId,
      title: "Network overview",
      descriptor: text,
      assetId,
      requestId: randomUUID(),
    });
  const etagOf = async (id) =>
    aggregateEtag({
      tenantId,
      kind: "document",
      id,
      version: (await row(id)).version,
    });
  const save = async (actor, id, yaml, extra = {}) =>
    content.save({
      actor,
      documentId: id,
      input: {
        expectedRevisionId: (await row(id)).head_revision_id,
        yaml,
        schemaVersion: "1",
        summary: "Caption",
        ...extra,
      },
      ifMatch: await etagOf(id),
      requestId: randomUUID(),
    });
  const move = async (actor, id, destinationFolderId) => {
    const preview = await moves.preview({
      actor,
      kind: "document",
      resourceId: id,
      destinationFolderId,
      requestId: randomUUID(),
    });
    await moves.commit({
      actor,
      kind: "document",
      resourceId: id,
      input: {
        previewId: preview.id,
        destinationFolderId,
        expectedDestinationEtag: preview.destinationEtag,
        acknowledgeExposure: preview.broadensAccess,
      },
      ifMatch: preview.sourceEtag,
      requestId: randomUUID(),
    });
    assert.equal((await row(id)).folder_id, destinationFolderId);
  };

  await t.test("a fresh database includes schema version 30", async () => {
    // Later migrations (DG-153's 031 item times, DG-157's 032 document Media) build on 030.
    assert.ok(SUPPORTED_SCHEMA_VERSION >= 30);
    assert.equal(FRESH_MIGRATION.version, SUPPORTED_SCHEMA_VERSION);
    const { rows } = await db.query(
      "SELECT max(version)::int AS version, bool_or(version = 30 AND name = '030-image-asset.sql') AS has030 FROM schema_migrations",
    );
    assert.equal(rows[0].version, SUPPORTED_SCHEMA_VERSION);
    assert.equal(rows[0].has030, true);
  });

  const picture = await imageObject(),
    otherPicture = await imageObject();
  const first = descriptor(picture.hash);
  let image, revisions, copyId, copyDraft;
  await t.test(
    "createImage creates an Image asset linking exactly one image object",
    async () => {
      image = (
        await createImage(
          alice,
          personal["personal-diagrams"],
          first,
          picture.id,
        )
      ).value;
      const stored = await row(image.id);
      assert.equal(stored.kind, "image");
      assert.equal(stored.folder_id, personal["personal-diagrams"]);
      assert.deepEqual(await revisionRow(stored.head_revision_id), {
        schema_version: "1",
        valid: true,
        text: first,
      });
      assert.deepEqual(await linksOf(stored.head_revision_id), [picture.id]);
      const read = await history.revision({
        actor: alice,
        documentId: image.id,
        revisionId: stored.head_revision_id,
      });
      assert.equal(read.yaml, first);
      assert.equal(read.valid, true);
      revisions = [stored.head_revision_id];
    },
  );

  await t.test(
    "createImage refuses another object's hash, a non-image object and a refusing folder",
    async () => {
      const before = await counts();
      await rejectsWith(
        createImage(
          alice,
          personal["personal-diagrams"],
          descriptor(otherPicture.hash),
          picture.id,
        ),
        ["invalid-content"],
      );
      const notAnImage = await imageObject("application/pdf");
      await rejectsWith(
        createImage(
          alice,
          personal["personal-diagrams"],
          descriptor(notAnImage.hash),
          notAnImage.id,
        ),
        ["invalid-input"],
      );
      await rejectsWith(
        createImage(alice, personal["personal-diagrams"], first, randomUUID()),
        ["invalid-input", "not-found"],
      );
      // DG-297: Personal folders take any kind; the kind refusal stays for
      // the Catalog (DG-299: its own area; DG-298: Public Components is gone; Assets takes
      // images; before that, Personal Components and Catalog were refused).
      for (const folderId of [pub.catalog])
        await rejectsWith(createImage(erin, folderId, first, picture.id), [
          "invalid-input",
        ]);
      const after = await counts();
      assert.equal(after.documents, before.documents);
      assert.equal(after.revisions, before.revisions);
    },
  );

  await t.test(
    "the mounted POST /api/v1/documents refuses kind image (400) and writes nothing",
    async () => {
      const before = await counts();
      const body = {
        folderId: personal["personal-diagrams"],
        title: "Refused",
        kind: "image",
        yaml: first,
        schemaVersion: "1",
        dependencySelections: [],
      };
      // The same request as a Markdown document is created, so the refusal
      // is the kind's, not the session's, the folder's or the body's.
      const allowed = await call(port, "/api/v1/documents", {
        method: "POST",
        headers: unsafeHeaders(alice),
        body: JSON.stringify({ ...body, kind: "doc", title: "Allowed" }),
      });
      assert.equal(allowed.status, 201, allowed.body);
      assert.equal(allowed.json.kind, "doc");
      const created = await counts();
      const refused = await call(port, "/api/v1/documents", {
        method: "POST",
        headers: unsafeHeaders(alice),
        body: JSON.stringify(body),
      });
      assertError(refused, 400, "invalid-request");
      assert.deepEqual(await counts(), created);
      assert.equal(created.documents, before.documents + 1);
    },
  );

  await t.test(
    "a caption save appends a revision linking the same object and no new object",
    async () => {
      const before = await counts();
      const second = descriptor(picture.hash, "A changed caption");
      await save(alice, image.id, second);
      const head = (await row(image.id)).head_revision_id;
      assert.notEqual(head, revisions[0]);
      assert.deepEqual(await revisionRow(head), {
        schema_version: "1",
        valid: true,
        text: second,
      });
      assert.deepEqual(await linksOf(head), [picture.id]);
      const after = await counts();
      assert.equal(after.objects, before.objects);
      assert.equal(after.revisions, before.revisions + 1);
      revisions.push(head);
    },
  );

  await t.test(
    "linked assets and pins sent by a client are 400, another hash is refused on a shared image",
    async () => {
      const before = await counts();
      for (const extra of [
        { assetIds: [picture.id] },
        { assetIds: [otherPicture.id] },
        {
          dependencySelections: [
            {
              kind: "diagram",
              reference: "ws/x",
              source: {
                type: "revision",
                documentId: image.id,
                revisionId: revisions[0],
              },
            },
          ],
        },
      ])
        await rejectsWith(save(alice, image.id, first, extra), [
          "invalid-input",
        ]);
      // Alice's Personal/Diagrams folder is shared, so invalid content is refused.
      assert.equal((await row(image.id)).visibility, "shared");
      await rejectsWith(save(alice, image.id, descriptor(otherPicture.hash)), [
        "invalid-content",
      ]);
      await rejectsWith(save(alice, image.id, "asset: nope\n"), [
        "invalid-content",
      ]);
      assert.deepEqual(await counts(), before);
    },
  );

  await t.test(
    "a restore of an older revision keeps the one linked object",
    async () => {
      const head = (await row(image.id)).head_revision_id;
      await history.restore({
        actor: alice,
        documentId: image.id,
        input: {
          revisionId: revisions[0],
          expectedRevisionId: head,
          summary: "Back to the first caption",
        },
        ifMatch: await etagOf(image.id),
        requestId: randomUUID(),
      });
      const restored = (await row(image.id)).head_revision_id;
      assert.ok(!revisions.includes(restored));
      assert.deepEqual(await revisionRow(restored), {
        schema_version: "1",
        valid: true,
        text: first,
      });
      assert.deepEqual(await linksOf(restored), [picture.id]);
      revisions.push(restored);
    },
  );

  await t.test(
    "moves into any Personal folder and Public Assets are allowed, into the Catalog refused",
    async () => {
      const refused = [pub.catalog];
      // DG-297: Alice's folders named Components and Catalog are ordinary
      // Personal folders, so the image moves into each and back (before:
      // refused as Personal Components and Catalog). Alice may not write
      // Public at all; the kind refusal is checked for Erin's in Public.
      for (const destinationFolderId of [
        personal["personal-components"],
        personal["personal-catalog"],
      ])
        await move(alice, image.id, destinationFolderId);
      await move(alice, image.id, personal["personal-diagrams"]);
      // A sub-folder of Personal/Diagrams and back.
      const album = (
        await folders.create({
          actor: alice,
          input: {
            parentId: personal["personal-diagrams"],
            name: "Album",
            accessMode: "inherited",
            owners: [selection(alice)],
            grants: [{ principal: selection(alice), role: "folder-owner" }],
          },
          requestId: randomUUID(),
        })
      ).value;
      await move(alice, image.id, album.id);
      await move(alice, image.id, personal["personal-diagrams"]);
      // An administrator's own image moves into Public/Assets.
      const own = await imageObject();
      const erins = (
        await createImage(
          erin,
          (
            await personalFolders(folders, {
              actor: erin,
              requestId: randomUUID(),
            })
          ).children["personal-diagrams"].id,
          descriptor(own.hash),
          own.id,
        )
      ).value;
      await move(erin, erins.id, pub["public-assets"]);
      assert.deepEqual(await linksOf((await row(erins.id)).head_revision_id), [
        own.id,
      ]);
      for (const destinationFolderId of refused)
        await rejectsWith(
          moves.preview({
            actor: erin,
            kind: "document",
            resourceId: erins.id,
            destinationFolderId,
            requestId: randomUUID(),
          }),
          ["invalid-input"],
        );
    },
  );

  await t.test(
    "a copy of a published image links the same object; its invalid draft is never published",
    async () => {
      const head = (await row(image.id)).head_revision_id;
      const proposal = await review.submit({
        actor: alice,
        input: {
          targetFolderId: pub["public-assets"],
          submittedDocumentId: image.id,
          submittedRevisionId: head,
          expectedPublicationId: null,
          summary: "Share the picture.",
        },
        requestId: randomUUID(),
      });
      const current = await review.proposal({
        actor: erin,
        proposalId: proposal.id,
      });
      await review.approve({
        actor: erin,
        proposalId: proposal.id,
        input: {
          expectedPublicationId: null,
          submittedRevisionId: head,
          comment: "Approved.",
        },
        ifMatch: current.etag,
        idempotencyKey: randomUUID(),
        requestId: randomUUID(),
      });
      const published = (
        await db.query(
          "SELECT id,document_id FROM publications WHERE proposal_id=$1",
          [proposal.id],
        )
      ).rows[0];
      assert.ok(published);
      const target = await row(published.document_id);
      assert.equal(target.kind, "image");
      assert.equal(target.folder_id, pub["public-assets"]);
      const publication = await reads.publication({
        actor: alice,
        publicationId: published.id,
      });
      assert.equal(publication.kind, "image");

      const objects = (await counts()).objects;
      // DG-297: a copy goes into any of the copier's Personal folders, the
      // one named Components included (before: refused there), and links
      // the same object.
      const intoComponents = await content.copy({
        actor: alice,
        input: {
          sourcePublicationId: published.id,
          destinationFolderId: personal["personal-components"],
        },
        destinationFolderId: personal["personal-components"],
        requestId: randomUUID(),
      });
      const placed = await row(intoComponents.value.documentId);
      assert.equal(placed.kind, "image");
      assert.equal(placed.folder_id, personal["personal-components"]);
      assert.deepEqual(await linksOf(placed.head_revision_id), [picture.id]);
      const copied = await content.copy({
        actor: alice,
        input: {
          sourcePublicationId: published.id,
          destinationFolderId: personal["personal-diagrams"],
        },
        destinationFolderId: personal["personal-diagrams"],
        requestId: randomUUID(),
      });
      copyId = copied.value.documentId;
      const copy = await row(copyId);
      assert.equal(copy.kind, "image");
      assert.equal(copy.visibility, "private");
      assert.deepEqual(await linksOf(copy.head_revision_id), [picture.id]);
      assert.equal((await counts()).objects, objects);

      // The private copy keeps a descriptor naming another object, invalid.
      const wrong = descriptor(otherPicture.hash);
      await save(alice, copyId, wrong);
      const draft = (await row(copyId)).head_revision_id;
      copyDraft = draft;
      assert.deepEqual(await revisionRow(draft), {
        schema_version: "1",
        valid: false,
        text: wrong,
      });
      assert.deepEqual(await linksOf(draft), [picture.id]);
      const read = await history.revision({
        actor: alice,
        documentId: copyId,
        revisionId: draft,
      });
      assert.equal(read.valid, false);
      assert.deepEqual(
        read.diagnostics.map((d) => d.code),
        ["ref-invalid"],
      );
      const before = (await counts()).publications;
      const update = await review.submit({
        actor: alice,
        input: {
          targetDocumentId: published.document_id,
          submittedDocumentId: copyId,
          submittedRevisionId: draft,
          expectedPublicationId: published.id,
          summary: "Invalid.",
        },
        requestId: randomUUID(),
      });
      const pending = await review.proposal({
        actor: erin,
        proposalId: update.id,
      });
      await rejectsWith(
        review.approve({
          actor: erin,
          proposalId: update.id,
          input: {
            expectedPublicationId: published.id,
            submittedRevisionId: draft,
            comment: "Approved.",
          },
          ifMatch: pending.etag,
          idempotencyKey: randomUUID(),
          requestId: randomUUID(),
        }),
        ["not-found"],
      );
      assert.equal((await counts()).publications, before);
    },
  );
  // A descriptor of exactly `bytes` UTF-8 bytes naming `hash`; up to 8,000
  // bytes it is valid, because the caption is padded with four-byte
  // characters (one code point each) and stays within its 2,000 characters.
  const sized = (hash, bytes) => {
    const fill = bytes - Buffer.byteLength(descriptor(hash, ""), "utf8"),
      wide = Math.floor(fill / 4);
    const text = descriptor(
      hash,
      "\u{1F5BC}".repeat(wide) + "a".repeat(fill - 4 * wide),
    );
    assert.equal(Buffer.byteLength(text, "utf8"), bytes);
    return text;
  };

  await t.test(
    "a save or restore above the kind's 8,000 bytes is content-too-large (413); 8,000 bytes save",
    async () => {
      const before = await counts();
      // The shared image and the private copy alike: the save names no kind,
      // and the document's kind sets the limit.
      assert.equal((await row(image.id)).visibility, "shared");
      assert.equal((await row(copyId)).visibility, "private");
      for (const id of [image.id, copyId])
        await rejectsWith(save(alice, id, sized(picture.hash, 8001)), [
          "content-too-large",
        ]);
      // Through the mounted save route it is HTTP 413.
      const refused = await call(
        port,
        `/api/v1/documents/${image.id}/revisions`,
        {
          method: "POST",
          headers: unsafeHeaders(alice, {
            "If-Match": await etagOf(image.id),
          }),
          body: JSON.stringify({
            expectedRevisionId: (await row(image.id)).head_revision_id,
            yaml: sized(picture.hash, 8001),
            schemaVersion: "1",
            summary: "Too large",
          }),
        },
      );
      assertError(refused, 413, "request-too-large");
      assert.deepEqual(await counts(), before);
      // At the limit each saves a valid revision linking the same object.
      for (const id of [image.id, copyId]) {
        const text = sized(picture.hash, 8000);
        await save(alice, id, text);
        const saved = (await row(id)).head_revision_id;
        assert.deepEqual(await revisionRow(saved), {
          schema_version: "1",
          valid: true,
          text,
        });
        assert.deepEqual(await linksOf(saved), [picture.id]);
      }
      assert.equal((await counts()).revisions, before.revisions + 2);
      // A restore meets the same limit. An older revision of the copy is
      // made to hold 8,001 bytes, as one saved before this check could;
      // restoring it is refused and writes nothing.
      const oversize = sized(picture.hash, 8001);
      await db.query("BEGIN");
      await db.query("SET LOCAL session_replication_role = replica");
      await db.query(
        "UPDATE revisions SET source_bytes=convert_to($1,'UTF8'),content_hash=$2 WHERE id=$3",
        [oversize, `sha256:${sha(oversize)}`, copyDraft],
      );
      await db.query("COMMIT");
      const restoring = await counts();
      await rejectsWith(
        history.restore({
          actor: alice,
          documentId: copyId,
          input: {
            revisionId: copyDraft,
            expectedRevisionId: (await row(copyId)).head_revision_id,
            summary: "Oversize",
          },
          ifMatch: await etagOf(copyId),
          requestId: randomUUID(),
        }),
        ["content-too-large"],
      );
      assert.deepEqual(await counts(), restoring);
    },
  );

  await t.test(
    "trash and restore from the trash keep the one linked image object",
    async () => {
      const kept = await imageObject();
      const trashed = (
        await createImage(
          alice,
          personal["personal-diagrams"],
          descriptor(kept.hash),
          kept.id,
        )
      ).value;
      await save(alice, trashed.id, descriptor(kept.hash, "A second caption"));
      const head = (await row(trashed.id)).head_revision_id;
      const all = (
        await db.query(
          "SELECT id FROM revisions WHERE document_id=$1 ORDER BY created_at,id",
          [trashed.id],
        )
      ).rows.map((r) => r.id);
      assert.equal(all.length, 2);
      const deletedAt = async () =>
        (
          await db.query("SELECT deleted_at FROM documents WHERE id=$1", [
            trashed.id,
          ])
        ).rows[0].deleted_at;
      const before = await counts();
      await deletion.deleteDocument({
        actor: alice,
        documentId: trashed.id,
        ifMatch: await etagOf(trashed.id),
        requestId: randomUUID(),
      });
      assert.ok(await deletedAt());
      const tombstone = await deletion.deletedDocument({
        actor: alice,
        documentId: trashed.id,
      });
      assert.equal(tombstone.value.kind, "image");
      await deletion.restoreDeleted({
        actor: alice,
        documentId: trashed.id,
        input: {},
        ifMatch: tombstone.etag,
        requestId: randomUUID(),
      });
      assert.equal(await deletedAt(), null);
      const restored = await row(trashed.id);
      assert.equal(restored.kind, "image");
      assert.equal(restored.head_revision_id, head);
      for (const id of all) assert.deepEqual(await linksOf(id), [kept.id]);
      assert.deepEqual(await counts(), before);
      // The restored image saves again, still linking that one object.
      await save(alice, trashed.id, descriptor(kept.hash, "A third caption"));
      assert.deepEqual(
        await linksOf((await row(trashed.id)).head_revision_id),
        [kept.id],
      );
      assert.equal((await counts()).objects, before.objects);
    },
  );
  // DG-145 step 3: Markdown images with a ws/ destination are references.
  const bob = await employee("Bob"),
    carol = await employee("Carol");
  const withEngine = createContentServices({
    ...settings,
    administratorEvidence,
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
  });
  const resolution = createDocumentResolution({
    ...settings,
    administratorEvidence,
  });
  const usedIn = createUsedIn({ ...settings, administratorEvidence });
  const inbox = createInbox({ ...settings, administratorEvidence, directory });
  /** A top-level restricted folder Alice and Erin own, with further grants. */
  const ownedFolder = (folderName, owners, people) =>
    store.transaction(
      async (tx) => {
        const f = await tx.folders.create({
          name: folderName,
          ownerIds: owners.map((o) => o.id),
          accessMode: "restricted",
          audit: { actorId: owners[0].id, action: "fixture", requestId: "r" },
        });
        for (const [actor, role] of [
          ...owners.map((o) => [o, "folder-owner"]),
          ...people,
        ])
          await tx.grants.add({
            folderId: f.id,
            tenantId,
            principalType: "user",
            objectId: actor.objectId,
            role,
          });
        return f;
      },
      { policyMutation: true },
    );
  const publicationOf = async (id) =>
    (await db.query("SELECT publication_id FROM documents WHERE id=$1", [id]))
      .rows[0].publication_id;
  const pinsOf = async (revisionId) =>
    (
      await db.query(
        "SELECT reference,kind,document_id,dependency_revision_id,source_publication_id FROM revision_dependencies WHERE revision_id=$1 ORDER BY reference",
        [revisionId],
      )
    ).rows;
  const dependencyDiagnostics = async (revisionId) =>
    (
      await db.query("SELECT diagnostics FROM revisions WHERE id=$1", [
        revisionId,
      ])
    ).rows[0].diagnostics.filter((d) => d.stage === "dependency");
  const createDoc = async (actor, folderId, title, text) =>
    (
      await content.create({
        actor,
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
  /** `by` proposes `id`'s head in place; the proposal and its head. */
  async function propose(by, id) {
    const head = (await row(id)).head_revision_id,
      expectedPublicationId = await publicationOf(id);
    const proposal = await review.submit({
      actor: by,
      input: {
        targetDocumentId: id,
        submittedDocumentId: id,
        submittedRevisionId: head,
        expectedPublicationId,
        summary: "Share it.",
      },
      requestId: randomUUID(),
    });
    return { id: proposal.id, head, expectedPublicationId };
  }
  const approve = async (proposal) =>
    review.approve({
      actor: erin,
      proposalId: proposal.id,
      input: {
        expectedPublicationId: proposal.expectedPublicationId,
        submittedRevisionId: proposal.head,
        comment: "Approved.",
      },
      ifMatch: (await review.proposal({ actor: erin, proposalId: proposal.id }))
        .etag,
      idempotencyKey: randomUUID(),
      requestId: randomUUID(),
    });
  const publishInPlace = async (id) => {
    await approve(await propose(alice, id));
    return publicationOf(id);
  };
  const saveInPlace = async (actor, id, text) =>
    save(actor, id, text, {
      reviewBasePublicationId: await publicationOf(id),
    });
  const sessionGet = (actor, path) =>
    call(port, path, {
      headers: {
        Cookie: `__Host-atlas_session=${credentials.get(actor.id).token}`,
      },
    });

  // Gallery: Alice and Erin own it, Bob contributes, Carol has no access.
  // Vault: only Erin.
  const gallery = await ownedFolder(
      "Gallery",
      [alice, erin],
      [[bob, "contributor"]],
    ),
    vault = await ownedFolder("Vault", [erin], []);
  const shownObject = await imageObject(),
    sketchObject = await imageObject("image/jpeg"),
    hiddenObject = await imageObject();
  const shown = (
    await createImage(
      alice,
      gallery.id,
      descriptor(shownObject.hash, "Approved caption"),
      shownObject.id,
    )
  ).value;
  const shownPublication = await publishInPlace(shown.id);
  const sketch = (
    await createImage(
      alice,
      gallery.id,
      descriptor(sketchObject.hash, "Sketch caption"),
      sketchObject.id,
    )
  ).value;
  const hidden = (
    await createImage(
      erin,
      vault.id,
      descriptor(hiddenObject.hash),
      hiddenObject.id,
    )
  ).value;
  const unknown = randomUUID();
  const chart = (
    await withEngine.create({
      actor: alice,
      input: {
        folderId: gallery.id,
        title: "Chart",
        kind: "diagram",
        yaml: 'diagram: "1"\ntitle: Chart\nnodes:\n  - id: a\n',
        schemaVersion: "1",
        dependencySelections: [],
      },
      requestId: randomUUID(),
    })
  ).value;

  let notes;
  await t.test(
    "image references pin as the saver: publication pin, draft pin, ref-missing alike, wrong kinds ref-invalid",
    async () => {
      // A shared document is refused while a reference is in error; the
      // refusal carries the saver's fixed diagnostics at each use.
      const refusedText = [
        "# Draft",
        "",
        `![shown](ws/${shown.id}) ![hidden](ws/${hidden.id}) ![unknown](ws/${unknown})`,
        "",
        `![chart](ws/${chart.id})`,
        "",
        `::include{ref=ws/${shown.id}}`,
        "",
      ].join("\n");
      let refused;
      await assert.rejects(
        createDoc(alice, gallery.id, "Draft", refusedText),
        (error) => {
          refused = error;
          return error.code === "invalid-content";
        },
      );
      const found = [...refused.diagnostics].sort(
        (a, b) => a.range[0] - b.range[0],
      );
      const quoted = (d) => refusedText.slice(d.range[0], d.range[1]);
      // DG-331: each refusal names its use, the reference as written and the find kind.
      const image = (id, message) =>
        `The Markdown image "ws/${id}": ${message} To find one you may use, use find with kind=image.`;
      assert.deepEqual(
        found.map((d) => [d.code, d.message, quoted(d)]),
        [
          [
            "ref-missing",
            image(hidden.id, REFERENCE_MESSAGES.missing),
            `ws/${hidden.id}`,
          ],
          [
            "ref-missing",
            image(unknown, REFERENCE_MESSAGES.missing),
            `ws/${unknown}`,
          ],
          [
            "ref-invalid",
            image(chart.id, REFERENCE_MESSAGES.wrongKind.image),
            `ws/${chart.id}`,
          ],
          [
            "ref-invalid",
            `Directive 0 (::include ref="ws/${shown.id}"): ${wrongKindMessage({ name: "include" })} To find one you may use, use find with kind=include.`,
            found[3] ? quoted(found[3]) : null,
          ],
        ],
      );
      assert.match(quoted(found[3]), /^::include/);
      // Unknown and unreadable: identical apart from where they stand and the reference the
      // author wrote (DG-331: the message quotes it).
      const plain = ({ range: _range, ...rest }, id) =>
        JSON.stringify(rest).replaceAll(id, "<id>");
      assert.equal(plain(found[0], hidden.id), plain(found[1], unknown));
      for (const d of found)
        assert.ok(!JSON.stringify(d).includes(hiddenObject.id));

      const text = [
        "# Notes",
        "",
        `![shown](ws/${shown.id}) and [a link](ws/${carol.id})`,
        "",
        `![sketch](ws/${sketch.id}) \`![code](ws/${unknown})\``,
        "",
        `![shown again](<ws/${shown.id}>)`,
        "",
      ].join("\n");
      notes = await createDoc(alice, gallery.id, "Notes", text);
      const head = (await row(notes.id)).head_revision_id;
      const [shownRevision, sketchRevision] = [
        (
          await db.query("SELECT revision_id FROM publications WHERE id=$1", [
            shownPublication,
          ])
        ).rows[0].revision_id,
        (await row(sketch.id)).head_revision_id,
      ];
      assert.deepEqual(
        await pinsOf(head),
        [
          {
            reference: `ws/${shown.id}`,
            kind: "image",
            document_id: shown.id,
            dependency_revision_id: shownRevision,
            source_publication_id: shownPublication,
          },
          {
            reference: `ws/${sketch.id}`,
            kind: "image",
            document_id: sketch.id,
            dependency_revision_id: sketchRevision,
            source_publication_id: null,
          },
        ].sort((x, y) => (x.reference < y.reference ? -1 : 1)),
      );
      assert.deepEqual(await dependencyDiagnostics(head), []);
    },
  );

  let ledger, ledgerHead;
  await t.test(
    "the resolver lists each image once; a restricted entry carries only reference and status",
    async () => {
      const head = (await row(notes.id)).head_revision_id;
      const references = await resolution.revisionReferences({
        actor: alice,
        documentId: notes.id,
        revisionId: head,
        view: "live",
      });
      const byReference = Object.fromEntries(
        references.images.map((e) => [e.reference, e]),
      );
      assert.deepEqual(
        references.images.map((e) => [e.reference, e.status]),
        [
          [`ws/${shown.id}`, "published"],
          [`ws/${sketch.id}`, "draft"],
        ],
      );
      assert.deepEqual(byReference[`ws/${shown.id}`].image, {
        assetId: shownObject.id,
        contentType: "image/png",
        title: "Network overview",
        alt: "Boxes and arrows",
        caption: "Approved caption",
      });
      assert.equal(
        byReference[`ws/${shown.id}`].target.publicationId,
        shownPublication,
      );
      assert.equal(byReference[`ws/${sketch.id}`].target.publicationId, null);
      assert.equal(
        byReference[`ws/${sketch.id}`].image.contentType,
        "image/jpeg",
      );
      // Erin's ledger pins her Vault image; Bob may read the ledger, not the image.
      ledger = await createDoc(
        erin,
        gallery.id,
        "Ledger",
        `# Ledger\n\n![hidden](ws/${hidden.id})\n\n![shown](ws/${shown.id})\n`,
      );
      ledgerHead = (await row(ledger.id)).head_revision_id;
      const read = (actor) =>
        resolution.revisionReferences({
          actor,
          documentId: ledger.id,
          revisionId: ledgerHead,
          view: "live",
        });
      const asBob = await read(bob),
        asErin = await read(erin);
      assert.deepEqual(
        asBob.images.map((e) => [e.reference, e.status]),
        [
          [`ws/${hidden.id}`, "restricted"],
          [`ws/${shown.id}`, "published"],
        ],
      );
      assert.deepEqual(asBob.images[0], {
        reference: `ws/${hidden.id}`,
        status: "restricted",
      });
      const flat = JSON.stringify(asBob.images[0]);
      for (const secret of [
        hiddenObject.id,
        hiddenObject.hash,
        "Network overview",
        "caption",
        "revision",
      ])
        assert.ok(!flat.includes(secret), secret);
      assert.equal(asErin.images[0].status, "draft");
      assert.equal(asErin.images[0].image.assetId, hiddenObject.id);
    },
  );

  let story, storyPublication;
  await t.test(
    "approval is refused while a pinned image is the author's draft and the same proposal succeeds once it is published",
    async () => {
      const text = (more = "") =>
        `# Story\n\n![shown](ws/${shown.id})\n\n![sketch](ws/${sketch.id})\n${more}`;
      story = await createDoc(alice, gallery.id, "Story", text());
      const first = await propose(alice, story.id);
      await rejectsWith(approve(first), ["dependency-unpublished"]);
      assert.equal(await publicationOf(story.id), null);
      // DG-315 (owner decision 2026-11-05: no saving again and proposing
      // again): once the image is published, the same proposal is
      // approved, its published revision pinning the image's publication.
      // Before, this approval was refused until Alice saved again.
      const sketchPublication = await publishInPlace(sketch.id);
      await approve(first);
      storyPublication = await publicationOf(story.id);
      assert.ok(storyPublication);
      const { revision_id: published } = (
        await db.query("SELECT revision_id FROM publications WHERE id=$1", [
          storyPublication,
        ])
      ).rows[0];
      const pins = await pinsOf(published);
      assert.deepEqual(
        pins.map((p) => [p.document_id, p.source_publication_id]).sort(),
        [
          [shown.id, shownPublication],
          [sketch.id, sketchPublication],
        ].sort(),
      );
    },
  );

  let bobsDoc;
  await t.test(
    "Used in lists the documents that pin an image; a new image version reaches their owners' inbox",
    async () => {
      bobsDoc = await createDoc(
        bob,
        gallery.id,
        "Bob's page",
        `# Bob\n\n![shown](ws/${shown.id})\n`,
      );
      const uses = (await usedIn.usedIn({ actor: alice, documentId: shown.id }))
        .items;
      const listed = uses.map((u) => u.documentId);
      for (const id of [notes.id, story.id, bobsDoc.id])
        assert.ok(listed.includes(id), id);
      assert.ok(uses.every((u) => u.kind === "doc"));
      // Alice publishes a new caption; Erin approves. Bob owns a using
      // document and is neither: he gets the entry, of kind image.
      await saveInPlace(
        alice,
        shown.id,
        descriptor(shownObject.hash, "New caption"),
      );
      const before = (await inbox.list({ actor: bob })).items.length;
      const republished = await publishInPlace(shown.id);
      assert.notEqual(republished, shownPublication);
      const entries = (await inbox.list({ actor: bob })).items;
      assert.equal(entries.length, before + 1);
      assert.equal(entries[0].event, "part-republished");
      assert.deepEqual(entries[0].document, {
        documentId: bobsDoc.id,
        title: "Bob's page",
      });
      assert.equal(entries[0].part.kind, "image");
      assert.equal(entries[0].part.documentId, shown.id);
      assert.equal(entries[0].part.publicationId, republished);
    },
  );

  await t.test(
    "the live view shows the new caption, the as-approved view the approved one",
    async () => {
      const captionOf = async (view) =>
        (
          await resolution.publicationReferences({
            actor: bob,
            publicationId: storyPublication,
            view,
          })
        ).images.find((e) => e.reference === `ws/${shown.id}`);
      const live = await captionOf("live"),
        approved = await captionOf("approved");
      assert.equal(live.image.caption, "New caption");
      assert.equal(live.target.changedSinceApproval, true);
      assert.equal(approved.image.caption, "Approved caption");
      assert.equal(approved.target.publicationId, shownPublication);
      assert.equal(approved.image.assetId, shownObject.id);
    },
  );

  await t.test(
    "a reader of the image reads its bytes through the content routes; anyone else gets 404",
    async () => {
      const publicationRoute = `/api/v1/publications/${await publicationOf(shown.id)}/assets/${shownObject.id}/content`;
      const ok = await sessionGet(bob, publicationRoute);
      assert.equal(ok.status, 200, ok.body);
      const draftRevision = (await row(notes.id)).head_revision_id;
      const sketchRevision = (await pinsOf(draftRevision)).find(
        (p) => p.document_id === sketch.id,
      ).dependency_revision_id;
      const draftRoute = `/api/v1/assets/${sketchObject.id}/content?revisionId=${sketchRevision}`;
      const draft = await sessionGet(alice, draftRoute);
      assert.equal(draft.status, 200, draft.body);
      for (const path of [publicationRoute, draftRoute]) {
        const refused = await sessionGet(carol, path);
        assertError(refused, 404, "not-found");
      }
      const vaultRoute = `/api/v1/assets/${hiddenObject.id}/content?revisionId=${(await row(hidden.id)).head_revision_id}`;
      assertError(await sessionGet(bob, vaultRoute), 404, "not-found");
      // A `ws/` reference does not make an image object readable through the referencing
      // document's own asset route: the Ledger's revision links no object, so Bob's request for
      // the Vault image's object (or even the readable image's) through it is the same 404 as an
      // unknown id's.
      const throughLedger = (assetId) =>
        sessionGet(
          bob,
          `/api/v1/assets/${assetId}/content?revisionId=${ledgerHead}`,
        );
      for (const assetId of [hiddenObject.id, shownObject.id, randomUUID()])
        assertError(await throughLedger(assetId), 404, "not-found");
    },
  );

  await t.test(
    "an image someone else linked 1,001 times still resolves, saves and reads; to a person who cannot read it the answer is the same as with one link",
    async () => {
      // Carol cannot read the shown image. Her save naming it is refused
      // exactly as one naming an unknown id, before and after the links.
      const carolsDiagrams = (
        await personalFolders(folders, {
          actor: carol,
          requestId: randomUUID(),
        })
      ).children["personal-diagrams"].id;
      const missing = randomUUID();
      const probeText = `# Probe\n\n![a](ws/${shown.id})\n\n![b](ws/${missing})\n`;
      const probe = async () => {
        let refused;
        await assert.rejects(
          createDoc(carol, carolsDiagrams, "Probe", probeText),
          (error) => {
            refused = error;
            return true;
          },
        );
        assert.equal(refused.code, "invalid-content", refused.code);
        return [...refused.diagnostics]
          .sort((a, b) => a.range[0] - b.range[0])
          .map(({ range: _range, ...rest }) => rest);
      };
      const before = await probe();
      assert.equal(before.length, 2);
      // Identical apart from the reference each quotes (DG-331).
      const masked = (diagnostic, id) =>
        JSON.stringify(diagnostic).replaceAll(id, "<id>");
      assert.equal(masked(before[0], shown.id), masked(before[1], missing));
      assert.equal(before[0].code, "ref-missing");
      assert.equal(
        before[1].message,
        `The Markdown image "ws/${missing}": ${REFERENCE_MESSAGES.missing} To find one you may use, use find with kind=image.`,
      );

      // Bob may read the published image. He copies it into his Personal
      // area and saves the copy 1,000 times (appended here in one
      // transaction); every revision links the same image object.
      const current = await publicationOf(shown.id);
      const bobsDiagrams = (
        await personalFolders(folders, {
          actor: bob,
          requestId: randomUUID(),
        })
      ).children["personal-diagrams"].id;
      const copied = await content.copy({
        actor: bob,
        input: {
          sourcePublicationId: current,
          destinationFolderId: bobsDiagrams,
        },
        destinationFolderId: bobsDiagrams,
        requestId: randomUUID(),
      });
      const bobsCopy = copied.value.documentId;
      const head = await row(bobsCopy);
      assert.deepEqual(await linksOf(head.head_revision_id), [shownObject.id]);
      const { renderer_version: rendererVersion } = (
        await db.query("SELECT renderer_version FROM revisions WHERE id=$1", [
          head.head_revision_id,
        ])
      ).rows[0];
      await store.transaction(async (tx) => {
        let d = {
          version: head.version,
          headRevisionId: head.head_revision_id,
        };
        for (let i = 0; i < 1000; i++)
          d = await tx.documents.append({
            documentId: bobsCopy,
            expectedVersion: d.version,
            expectedHeadRevisionId: d.headRevisionId,
            revision: {
              sourceBytes: Buffer.from(
                descriptor(shownObject.hash, `Copy ${i}`),
              ),
              actorId: bob.id,
              schemaVersion: "1",
              rendererVersion,
              valid: true,
              summary: "Copy",
              assetIds: [shownObject.id],
            },
            audit: { actorId: bob.id, action: "fixture", requestId: "r" },
          });
      });
      const links = (
        await db.query(
          "SELECT count(*)::int AS n FROM revision_assets WHERE asset_id=$1",
          [shownObject.id],
        )
      ).rows[0].n;
      assert.ok(links >= 1001, String(links));

      // Alice created none of those links. Her document using the image
      // still resolves it, through the mounted references route...
      const notesHead = (await row(notes.id)).head_revision_id;
      const references = await sessionGet(
        alice,
        `/api/v1/documents/${notes.id}/revisions/${notesHead}/references`,
      );
      assert.equal(references.status, 200, references.body);
      const shownEntry = references.json.images.find(
        (e) => e.reference === `ws/${shown.id}`,
      );
      assert.equal(shownEntry?.status, "published", references.body);
      assert.equal(shownEntry.image.assetId, shownObject.id);
      assert.equal(shownEntry.target.publicationId, current);
      for (const e of references.json.images)
        assert.ok(["published", "draft"].includes(e.status), e.status);
      // ...still saves (201), pinning it again...
      const text = `# Notes\n\n![shown](ws/${shown.id}) after the copies\n`;
      const saved = await call(
        port,
        `/api/v1/documents/${notes.id}/revisions`,
        {
          method: "POST",
          headers: unsafeHeaders(alice, { "If-Match": await etagOf(notes.id) }),
          body: JSON.stringify({
            expectedRevisionId: notesHead,
            yaml: text,
            schemaVersion: "1",
            summary: "After the copies",
          }),
        },
      );
      assert.equal(saved.status, 201, saved.body);
      const savedHead = (await row(notes.id)).head_revision_id;
      assert.notEqual(savedHead, notesHead);
      assert.deepEqual(
        (await pinsOf(savedHead)).map((p) => [
          p.document_id,
          p.source_publication_id,
        ]),
        [[shown.id, current]],
      );
      // ...and reads its bytes.
      const bytes = await sessionGet(
        alice,
        `/api/v1/publications/${current}/assets/${shownObject.id}/content`,
      );
      assert.equal(bytes.status, 200, bytes.body);
      // Carol's answer has not changed.
      assert.deepEqual(await probe(), before);
    },
  );
});
