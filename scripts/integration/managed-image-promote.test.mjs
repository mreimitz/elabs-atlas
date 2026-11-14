import { personalFolders } from "./personal-folders.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { crc32, deflateSync } from "node:zlib";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import {
  PROMOTE_OPERATION,
  writeImageDescriptor,
} from "../../server/managed/image-asset-services.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { configInput, tenantId } from "../tests/helpers/identity-harness.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";

/**
 * Promoting a document image to an Image asset on PostgreSQL (DG-145 step 2),
 * through the real managed server and composition:
 * `POST /api/v1/documents/{documentId}/image-assets`. An author promotes an
 * image linked to a Markdown document's head, and a staged, unsaved upload
 * of their own: 201 Document, the new image document links the same object,
 * its descriptor names the object's hash, no bytes are copied and the source
 * head is unchanged. Another document's image, someone else's staging, an
 * expired staging, a reader, a non-member and a non-Markdown source are one
 * 404 with an unknown id's exact body. A folder the author may not create in
 * is refused as create refuses it; Components and Catalog folders are 400.
 * The same key replays the same document; another body with that key is 409;
 * the key is the caller's own (another person reusing it creates their own
 * document); two concurrent duplicates serialize on the key's lock and the
 * second replays the first. Write access lost between the usability check
 * and the write is refused by the write transaction's own recheck. Transport
 * validation is 400 and writes nothing. A reader's private copy of a
 * publication links the publication's image, but promoting it from the copy
 * is 409 `conflict` and writes nothing (review round 2). While someone
 * else holds a live draft lock on the source (DG-204), the promote is 409
 * `locked` naming them and writes nothing; after release it succeeds.
 */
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

function pngChunk(type, data = Buffer.alloc(0)) {
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, "latin1");
  data.copy(chunk, 8);
  chunk.writeUInt32BE(
    crc32(chunk.subarray(4, 8 + data.length)),
    8 + data.length,
  );
  return chunk;
}
/** A one-pixel RGBA PNG; `red` varies the bytes, so each object is distinct. */
function png(red = 255) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(1, 0);
  header.writeUInt32BE(1, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(Buffer.from([0, red, 0, 0, 255]))),
    pngChunk("IEND"),
  ]);
}
function multipart(parts, boundary = `atlas-${randomUUID()}`) {
  const chunks = [];
  for (const part of parts) {
    const headers = [
      `Content-Disposition: form-data; name="${part.name}"${part.filename ? `; filename="${part.filename}"` : ""}`,
      ...(part.type ? [`Content-Type: ${part.type}`] : []),
    ];
    chunks.push(
      Buffer.from(`--${boundary}\r\n${headers.join("\r\n")}\r\n\r\n`),
      Buffer.isBuffer(part.value) ? part.value : Buffer.from(part.value),
      Buffer.from("\r\n"),
    );
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return {
    body: Buffer.concat(chunks),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

async function serve(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-promote-db-"));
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
        const parts = [];
        res.on("data", (chunk) => parts.push(chunk));
        res.on("end", () => {
          const bytes = Buffer.concat(parts);
          const json = /^application\/json/.test(
            res.headers["content-type"] ?? "",
          );
          resolve({
            status: res.statusCode,
            headers: res.headers,
            bytes,
            body: bytes.toString(),
            json: json && bytes.length ? JSON.parse(bytes) : undefined,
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
/** Two refusals that must not be told apart: status, the headers that matter, and the body but its request id. */
function assertSameRefusal(a, b, label) {
  assert.equal(a.status, b.status, label);
  for (const header of ["content-type", "content-length", "cache-control"])
    assert.equal(a.headers[header], b.headers[header], `${label}: ${header}`);
  assert.deepEqual(
    { ...a.json, requestId: null },
    { ...b.json, requestId: null },
    label,
  );
}

test("promote a document image to an Image asset on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_image_promote_${randomUUID().replaceAll("-", "")}`;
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
  const actors = new Map();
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
    stranger = await employee("Stranger"),
    curator = await employee("Curator", [adminGroup]);
  /** A restricted folder owned by Owner with the given members. */
  const restricted = (folderName, members) =>
    store.transaction(
      async (tx) => {
        const f = await tx.folders.create({
          audit: {
            actorId: owner.actor.id,
            action: "image-promote.fixture",
            requestId: randomUUID(),
          },
          name: folderName,
          ownerIds: [owner.actor.id],
          accessMode: "restricted",
        });
        for (const [who, role] of [[owner, "folder-owner"], ...members])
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
  const shared = await restricted("Shared", [
    [author, "contributor"],
    [reader, "reader"],
  ]);
  const readOnly = await restricted("Read only", [[author, "reader"]]);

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
  const compatibility = {
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
  };
  // A test seam on the composed content services: a one-shot hook run after
  // the promote's usability check and create preparation, before its write
  // transaction (the window the in-transaction write recheck closes).
  let afterPrepare = null;
  const withPrepareHook = (services) =>
    Object.freeze({
      ...services,
      preparedCommands: Object.freeze({
        ...services.preparedCommands,
        async prepareCreateImage(args) {
          const handle =
            await services.preparedCommands.prepareCreateImage(args);
          const hook = afterPrepare;
          afterPrepare = null;
          if (hook) await hook();
          return handle;
        },
      }),
    });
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
        withPrepareHook(createContentServices({ ...config, ...compatibility })),
      createReviewServices: (config) =>
        createReviewServices({ ...config, ...compatibility }),
    },
  });
  t.after(() => composed.close());
  // DG-313: the adapter also carries MCP image_create's addImage (no route).
  assert.deepEqual(Object.keys(composed.dependencies.imageAssets), [
    "promoteImage",
    "addImage",
  ]);
  const settings = { store, tenantId, clock: Date.now, administratorEvidence };
  const content = createContentServices({ ...settings, ...compatibility });
  const folders = createFolderServices({ ...settings, directory });
  const review = createReviewServices({ ...settings, ...compatibility });
  const port = await serve(t, {
    ...composed.dependencies,
    identity: {
      ...composed.dependencies.identity,
      authenticateUnsafe(input) {
        return unsafeThenAuthenticate(this, input);
      },
      authenticate: async ({ sessionToken }) => {
        const actor = actors.get(sessionToken);
        if (!actor) throw new IdentityError("authentication-required");
        return actor;
      },
    },
  });

  const area = await personalFolders(folders, {
    actor: author.actor,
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
  const etagOf = async (id) =>
    aggregateEtag({
      tenantId,
      kind: "document",
      id,
      version: String((await row(id)).version),
    });
  const links = async (revisionId) =>
    (
      await db.query(
        "SELECT asset_id FROM revision_assets WHERE revision_id=$1 ORDER BY asset_id",
        [revisionId],
      )
    ).rows.map((r) => r.asset_id);
  const sourceText = async (revisionId) =>
    (
      await db.query(
        "SELECT convert_from(source_bytes,'UTF8') AS text FROM revisions WHERE id=$1",
        [revisionId],
      )
    ).rows[0].text;
  const hashOf = async (assetId) =>
    (
      await db.query("SELECT content_hash FROM asset_objects WHERE id=$1", [
        assetId,
      ])
    ).rows[0].content_hash;
  const counts = async () =>
    (
      await db.query(
        "SELECT (SELECT count(*)::int FROM documents) AS documents,(SELECT count(*)::int FROM revisions) AS revisions,(SELECT count(*)::int FROM asset_objects) AS objects,(SELECT count(*)::int FROM asset_bytes) AS bytes,(SELECT count(*)::int FROM asset_uploads) AS uploads,(SELECT count(*)::int FROM revision_assets) AS links,(SELECT count(*)::int FROM audit) AS audit,(SELECT count(*)::int FROM idempotency_results) AS keys,(SELECT jsonb_agg(jsonb_build_array(id,head_revision_id,version) ORDER BY id) FROM documents) AS heads",
      )
    ).rows[0];
  const unsafeHeaders = (who, extra = {}) => ({
    Cookie: `__Host-atlas_session=${who.token}`,
    Origin: ORIGIN,
    "X-CSRF-Token": who.csrf,
    ...extra,
  });
  async function staged(who, documentId, file) {
    const form = multipart([
      {
        name: "expectedRevisionId",
        value: (await row(documentId)).head_revision_id,
      },
      { name: "contentType", value: "image/png" },
      {
        name: "file",
        filename: "pasted.bin",
        type: "application/octet-stream",
        value: file,
      },
    ]);
    const response = await call(
      port,
      `/api/v1/documents/${documentId}/assets`,
      {
        method: "POST",
        headers: {
          ...unsafeHeaders(who),
          "If-Match": await etagOf(documentId),
          "Content-Type": form.contentType,
          "Content-Length": String(form.body.length),
        },
        body: form.body,
      },
    );
    assert.equal(response.status, 201, response.body);
    return response.json.id;
  }
  const postJson = (who, path, body, extra = {}) => {
    const text = typeof body === "string" ? body : JSON.stringify(body);
    const headers = unsafeHeaders(who, {
      "Content-Type": "application/json",
      "Content-Length": String(Buffer.byteLength(text)),
      ...extra,
    });
    for (const [key, value] of Object.entries(headers))
      if (value === undefined) delete headers[key];
    return call(port, path, { method: "POST", headers, body: text });
  };
  async function save(who, documentId, text) {
    const response = await postJson(
      who,
      `/api/v1/documents/${documentId}/revisions`,
      {
        expectedRevisionId: (await row(documentId)).head_revision_id,
        yaml: text,
        schemaVersion: "1",
        summary: "Save",
      },
      { "If-Match": await etagOf(documentId) },
    );
    assert.equal(response.status, 201, response.body);
    return (await row(documentId)).head_revision_id;
  }
  const promotePath = (documentId) =>
    `/api/v1/documents/${documentId}/image-assets`;
  const promote = (who, documentId, body, key = randomUUID(), extra = {}) =>
    postJson(who, promotePath(documentId), body, {
      "Idempotency-Key": key,
      ...extra,
    });
  const createDoc = async (title, kind, text) =>
    (
      await content.create({
        actor: author.actor,
        input: {
          folderId: shared.id,
          title,
          kind,
          yaml: text,
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value;
  const figure = (id) => `![figure](asset:${id})`;

  // Fixtures: Guide (Markdown, an image linked to its head), Other
  // (Markdown, its own linked image) and a diagram, all in Shared by Author.
  const guide = await createDoc("Guide", "doc", "# Guide\n");
  const other = await createDoc("Other", "doc", "# Other\n");
  const diagram = await createDoc(
    "Diagram",
    "diagram",
    'diagram: "1"\nnodes:\n  - id: a\nedges: []\n',
  );
  const linked = await staged(author, guide.id, png(10));
  const guideHead = await save(
    author,
    guide.id,
    `# Guide\n\n${figure(linked)}\n`,
  );
  assert.deepEqual(await links(guideHead), [linked]);
  const otherImage = await staged(author, other.id, png(11));
  await save(author, other.id, `# Other\n\n${figure(otherImage)}\n`);
  const body = (assetId, extra = {}) => ({
    assetId,
    folderId: personal["personal-diagrams"],
    title: "Figure",
    ...extra,
  });

  await t.test(
    "an image linked to the source's head: 201, the same object, no bytes copied, the source unchanged",
    async () => {
      const before = await counts();
      const sourceBefore = await row(guide.id);
      const response = await promote(
        author,
        guide.id,
        body(linked, {
          alt: "A one-pixel figure",
          caption: 'Line one\nwith "quotes"',
          credit: "Atlas",
        }),
      );
      assert.equal(response.status, 201, response.body);
      const created = response.json;
      assert.match(created.id, UUID);
      assert.equal(created.kind, "image");
      assert.equal(created.title, "Figure");
      const stored = await row(created.id);
      assert.equal(stored.kind, "image");
      assert.equal(stored.folder_id, personal["personal-diagrams"]);
      // Folder-governed, as every created document (the column says "private"
      // only for a private copy); private to Author through the Personal area.
      assert.equal(stored.visibility, "shared");
      assert.equal(response.headers.etag, await etagOf(created.id));
      assert.equal(response.headers["cache-control"], "no-store");
      // The new head links the very object, and its descriptor names the
      // object's hash: canonical key order, every optional field present.
      assert.deepEqual(await links(stored.head_revision_id), [linked]);
      const hash = await hashOf(linked);
      assert.match(hash, /^sha256:[0-9a-f]{64}$/);
      assert.equal(
        await sourceText(stored.head_revision_id),
        writeImageDescriptor({
          asset: hash,
          title: "Figure",
          alt: "A one-pixel figure",
          caption: 'Line one\nwith "quotes"',
          credit: "Atlas",
        }),
      );
      const after = await counts();
      assert.equal(after.objects, before.objects, "no new image object");
      assert.equal(after.bytes, before.bytes, "no bytes copied");
      assert.equal(after.uploads, before.uploads);
      assert.equal(after.documents, before.documents + 1);
      assert.equal(after.revisions, before.revisions + 1);
      assert.equal(after.links, before.links + 1);
      assert.equal(after.keys, before.keys + 1);
      // The source document: same head, same version.
      assert.deepEqual(await row(guide.id), sourceBefore);
      // Audit: the create plus the promote, naming the source and object.
      const audit = (
        await db.query(
          "SELECT action,actor_id,details FROM audit WHERE resource_id=$1 ORDER BY created_at,id",
          [created.id],
        )
      ).rows;
      assert.deepEqual(
        audit.map((r) => r.action),
        ["document.create", PROMOTE_OPERATION],
      );
      for (const r of audit) assert.equal(r.actor_id, author.actor.id);
      assert.deepEqual(audit[1].details, {
        sourceDocumentId: guide.id,
        assetId: linked,
      });
      assert.equal(after.audit, before.audit + 2);
    },
  );

  await t.test(
    "the uploader promotes a staged, unsaved upload of their own",
    async () => {
      const pending = await staged(author, guide.id, png(12));
      const sourceBefore = await row(guide.id);
      const response = await promote(
        author,
        guide.id,
        body(pending, { title: "Pending" }),
      );
      assert.equal(response.status, 201, response.body);
      const stored = await row(response.json.id);
      assert.deepEqual(await links(stored.head_revision_id), [pending]);
      assert.equal(
        await sourceText(stored.head_revision_id),
        writeImageDescriptor({
          asset: await hashOf(pending),
          title: "Pending",
        }),
      );
      assert.deepEqual(await row(guide.id), sourceBefore);
    },
  );

  await t.test(
    "another document's image, someone else's staging, an expired staging, a reader, a non-member and a diagram source: one 404 with an unknown id's body",
    async () => {
      const ownerImage = await staged(owner, guide.id, png(13));
      // Since DG-157 an upload is filed in the Media and Promote accepts any
      // Media picture: someone else's staging is refused once the Media no
      // longer holds it (managed-document-media-save.test.mjs: when it does).
      await db.query("DELETE FROM document_media_items WHERE asset_id=$1", [
        ownerImage,
      ]);
      // An expired staging of Author's for Guide, written directly (the
      // table refuses UPDATE, so it is inserted already past).
      const expired = randomUUID();
      const bytes = png(14);
      const objectKey = `image/${randomUUID()}`;
      await db.query(
        "INSERT INTO asset_objects(id,object_key,content_hash,byte_length,content_type,status) VALUES($1,$2,$3,$4,'image/png','validated')",
        [expired, objectKey, `sha256:${sha(bytes)}`, bytes.length],
      );
      await db.query(
        "INSERT INTO asset_bytes(object_key,bytes) VALUES($1,$2)",
        [objectKey, bytes],
      );
      await db.query(
        "INSERT INTO asset_uploads(asset_id,document_id,subject_id,expected_revision_id,created_at,expires_at) VALUES($1,$2,$3,$4,$5,$6)",
        [
          expired,
          guide.id,
          author.actor.id,
          (await row(guide.id)).head_revision_id,
          new Date(Date.now() - 2 * 3600000),
          new Date(Date.now() - 3600000),
        ],
      );
      const before = await counts();
      const unknown = await promote(author, guide.id, body(randomUUID()));
      assertError(unknown, 404, "not-found");
      const cases = [
        ["another document's image", author, guide.id, otherImage],
        ["someone else's staging", author, guide.id, ownerImage],
        ["an expired staging", author, guide.id, expired],
        ["a reader of the source", reader, guide.id, linked],
        ["a non-member", stranger, guide.id, linked],
        ["an unknown source", author, randomUUID(), linked],
      ];
      for (const [label, who, documentId, assetId] of cases) {
        const response = await promote(who, documentId, body(assetId));
        assertError(response, 404, "not-found");
        assertSameRefusal(response, unknown, label);
      }
      // A diagram is no Markdown source: refused as invalid input, with
      // no store work done.
      const notMarkdown = await promote(author, diagram.id, body(linked));
      assert.equal(notMarkdown.status, 400, notMarkdown.body);
      assert.deepEqual(await counts(), before, "nothing written");
    },
  );

  await t.test(
    "a folder Author may not create in, and Components and Catalog folders, are refused",
    async () => {
      const before = await counts();
      assertError(
        await promote(
          author,
          guide.id,
          body(linked, { folderId: readOnly.id }),
        ),
        404,
        "not-found",
      );
      assertError(
        await promote(
          author,
          guide.id,
          body(linked, { folderId: randomUUID() }),
        ),
        404,
        "not-found",
      );
      assert.deepEqual(await counts(), before, "nothing written");
      // DG-297: the author's folders named Components and Catalog are
      // ordinary Personal folders, so an image is promoted into each
      // (before: 400 invalid-request as Personal Components and Catalog).
      for (const slot of ["personal-components", "personal-catalog"]) {
        const placed = await promote(
          author,
          guide.id,
          body(linked, { folderId: personal[slot] }),
        );
        assert.equal(placed.status, 201, placed.body);
        assert.equal((await row(placed.json.id)).folder_id, personal[slot]);
      }
    },
  );

  await t.test(
    "the same key replays the same document; another body with that key is 409",
    async () => {
      const key = randomUUID();
      const first = await promote(
        author,
        guide.id,
        body(linked, { title: "Keyed" }),
        key,
      );
      assert.equal(first.status, 201, first.body);
      const between = await counts();
      const again = await promote(
        author,
        guide.id,
        body(linked, { title: "Keyed" }),
        key,
      );
      assert.equal(again.status, 201, again.body);
      assert.deepEqual(again.json, first.json);
      assert.equal(again.headers.etag, first.headers.etag);
      assert.deepEqual(await counts(), between, "a replay writes nothing");
      assertError(
        await promote(
          author,
          guide.id,
          body(linked, { title: "Changed" }),
          key,
        ),
        409,
        "conflict",
      );
      assert.deepEqual(await counts(), between, "a refusal writes nothing");
      // The key is scoped to the actor: Owner (who may save Guide and create
      // in Shared) reusing Author's key makes Owner's own request, a new
      // document. A key shared across people would be 409 here: the stored
      // fingerprint names Author and Author's body.
      const shareBody = body(linked, { title: "Keyed", folderId: shared.id });
      const owned = await promote(owner, guide.id, shareBody, key);
      assert.equal(owned.status, 201, owned.body);
      assert.match(owned.json.id, UUID);
      assert.notEqual(owned.json.id, first.json.id);
      assert.equal((await row(owned.json.id)).folder_id, shared.id);
      const afterOwner = await counts();
      assert.equal(afterOwner.documents, between.documents + 1);
      assert.equal(afterOwner.revisions, between.revisions + 1);
      assert.equal(afterOwner.links, between.links + 1);
      assert.equal(afterOwner.keys, between.keys + 1, "Owner's own key row");
      assert.equal(afterOwner.audit, between.audit + 2);
      // Each person's key row replays their own document.
      const ownerAgain = await promote(owner, guide.id, shareBody, key);
      assert.equal(ownerAgain.status, 201, ownerAgain.body);
      assert.deepEqual(ownerAgain.json, owned.json);
      const authorAgain = await promote(
        author,
        guide.id,
        body(linked, { title: "Keyed" }),
        key,
      );
      assert.equal(authorAgain.status, 201, authorAgain.body);
      assert.deepEqual(authorAgain.json, first.json);
      // Reader with the key is refused by the image check (a reader may not
      // save Guide), before any key is read: the uniform 404.
      assertError(
        await promote(reader, guide.id, body(linked, { title: "Keyed" }), key),
        404,
        "not-found",
      );
      assert.deepEqual(
        await counts(),
        afterOwner,
        "replays and refusals write nothing",
      );
    },
  );

  await t.test(
    "two concurrent promotes with one key: the second waits on the key's lock and replays the first",
    async () => {
      const key = randomUUID();
      const lockKey = JSON.stringify([
        tenantId,
        author.actor.id,
        PROMOTE_OPERATION,
        key,
      ]);
      const before = await counts();
      // Hold the very advisory lock the promote's write transaction takes
      // (repositories/platform.mjs idempotency.lockOnly), so both requests
      // pass the read-side key check and then queue on the lock.
      const blocker = new pg.Client({ connectionString: url.href });
      await blocker.connect();
      let answers;
      try {
        await blocker.query("BEGIN");
        await blocker.query(
          "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
          [lockKey],
        );
        const concurrent = body(linked, { title: "Concurrent" });
        answers = Promise.all([
          promote(author, guide.id, concurrent, key),
          promote(author, guide.id, concurrent, key),
        ]);
        const waiting = async () =>
          (
            await db.query(
              "SELECT count(*)::int AS n FROM pg_locks l, (SELECT hashtextextended($1,0) AS h) k WHERE l.locktype='advisory' AND NOT l.granted AND l.objsubid=1 AND l.database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND l.classid=((k.h>>32)&4294967295)::oid AND l.objid=(k.h&4294967295)::oid",
              [lockKey],
            )
          ).rows[0].n;
        const deadline = Date.now() + 10000;
        while ((await waiting()) < 2) {
          assert.ok(
            Date.now() < deadline,
            "both promotes wait on the key's lock within 10 s",
          );
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        await blocker.query("COMMIT");
        const [a, b] = await answers;
        assert.equal(a.status, 201, a.body);
        assert.equal(b.status, 201, b.body);
        assert.deepEqual(a.json, b.json, "one document for both");
        assert.equal(a.headers.etag, b.headers.etag);
        assert.match(a.json.id, UUID);
        const after = await counts();
        assert.equal(after.documents, before.documents + 1);
        assert.equal(after.keys, before.keys + 1);
      } finally {
        // Ending the session releases its transaction lock (no ROLLBACK
        // needed); only then can the queued promotes finish, so a failed
        // assertion never leaves them running into the next subtest.
        await blocker.end();
        if (answers) await answers.catch(() => {});
      }
    },
  );

  await t.test(
    "write access lost after the usability check: the write transaction's recheck refuses (404), nothing written",
    async () => {
      const setRole = (role) =>
        db.query(
          "UPDATE folder_grants SET role=$3 WHERE folder_id=$1 AND object_id=$2",
          [shared.id, author.actor.objectId, role],
        );
      const before = await counts();
      let revoked = false;
      afterPrepare = async () => {
        await setRole("reader");
        revoked = true;
      };
      try {
        const response = await promote(
          author,
          guide.id,
          body(linked, { title: "Revoked" }),
        );
        assert.equal(revoked, true, "the hook ran before the write");
        assertError(response, 404, "not-found");
        assert.deepEqual(await counts(), before, "nothing written");
      } finally {
        afterPrepare = null;
        await setRole("contributor");
      }
      // Restored: Author promotes again.
      const again = await promote(
        author,
        guide.id,
        body(linked, { title: "Restored" }),
      );
      assert.equal(again.status, 201, again.body);
    },
  );

  await t.test(
    "request validation: a missing key, an unknown body key, an over-long field and a non-UUID id are 400",
    async () => {
      const before = await counts();
      const refusals = [
        await promote(author, guide.id, body(linked), undefined, {
          "Idempotency-Key": undefined,
        }),
        await promote(author, guide.id, { ...body(linked), extra: true }),
        await promote(
          author,
          guide.id,
          body(linked, { title: "x".repeat(501) }),
        ),
        await promote(
          author,
          guide.id,
          body(linked, { alt: "x".repeat(1001) }),
        ),
        await promote(
          author,
          guide.id,
          body(linked, { caption: "x".repeat(2001) }),
        ),
        await promote(
          author,
          guide.id,
          body(linked, { credit: "x".repeat(501) }),
        ),
        await promote(author, guide.id, body(linked, { title: "" })),
        await promote(author, "not-a-uuid", body(linked)),
        await promote(author, guide.id, body("not-a-uuid")),
        await promote(author, guide.id, body(linked), "not-a-uuid"),
        await promote(author, guide.id, body(linked), undefined, {
          "If-Match": await etagOf(guide.id),
        }),
      ];
      for (const response of refusals)
        assertError(response, 400, "invalid-request");
      assert.deepEqual(await counts(), before, "nothing written");
    },
  );

  await t.test(
    "DG-145 review: an Image asset proposed into Public; its reviewer reads the kind and the bytes from the proposal route, nobody else does",
    async () => {
      const pub = Object.fromEntries(
        Object.entries(
          (
            await folders.ensurePublicArea({
              actor: curator.actor,
              requestId: randomUUID(),
            })
          ).children,
        ).map(([slot, f]) => [slot, f.id]),
      );
      const bytes = png(42);
      const upload = await staged(author, guide.id, bytes);
      const created = await promote(
        author,
        guide.id,
        body(upload, { title: "Shared figure" }),
      );
      assert.equal(created.status, 201, created.body);
      const imageId = created.json.id;
      const head = (await row(imageId)).head_revision_id;
      assert.deepEqual(await links(head), [upload]);
      const proposal = await review.submit({
        actor: author.actor,
        input: {
          targetFolderId: pub["public-assets"],
          submittedDocumentId: imageId,
          submittedRevisionId: head,
          expectedPublicationId: null,
          summary: "Share the figure.",
        },
        requestId: randomUUID(),
      });
      const as = (who) => ({
        headers: { Cookie: `__Host-atlas_session=${who.token}` },
      });
      // The reviewer cannot read the author's Personal folder, so not the image document.
      assert.equal(
        (await call(port, `/api/v1/documents/${imageId}`, as(curator))).status,
        404,
      );
      const reviewPath = `/api/v1/proposals/${proposal.id}/review`;
      const read = await call(port, reviewPath, as(curator));
      assert.equal(read.status, 200, read.body);
      assert.equal(read.json.proposal.kind, "image");
      assert.equal(read.json.proposal.targetDocumentId, null);
      assert.equal(read.json.base, null);
      const route = `/api/v1/proposals/${proposal.id}/assets/${upload}/content`;
      assert.deepEqual(read.json.submitted.assets.length, 1);
      assert.equal(read.json.submitted.assets[0].id, upload);
      assert.equal(read.json.submitted.assets[0].contentUrl, route);
      const picture = await call(port, route, as(curator));
      assert.equal(picture.status, 200, picture.body);
      assert.equal(picture.headers["content-type"], "image/png");
      assert.ok(picture.bytes.equals(bytes), "the exact image bytes");
      // The proposals list names the kind as well.
      const listed = await call(
        port,
        "/api/v1/proposals?view=reviewable",
        as(curator),
      );
      assert.equal(listed.status, 200, listed.body);
      assert.equal(
        listed.json.items.find((item) => item.id === proposal.id)?.kind,
        "image",
      );
      // Outside the proposal's audience: 404 for the review and for the picture.
      for (const path of [route, reviewPath])
        assert.equal((await call(port, path, as(stranger))).status, 404, path);
    },
  );

  await t.test(
    "DG-145 review round 2: a reader's private copy of a publication keeps its image, and promoting it from the copy is 409, writing nothing",
    async () => {
      // Author publishes a Markdown document with a picture in Shared, where
      // Reader may only read; Owner approves it in place.
      const original = await createDoc("Published", "doc", "# Published\n");
      const picture = await staged(author, original.id, png(60));
      const head = await save(
        author,
        original.id,
        `# Published\n\n${figure(picture)}\n`,
      );
      const proposal = await review.submit({
        actor: author.actor,
        input: {
          targetDocumentId: original.id,
          submittedDocumentId: original.id,
          submittedRevisionId: head,
          expectedPublicationId: null,
          summary: "Share it.",
        },
        requestId: randomUUID(),
      });
      await review.approve({
        actor: owner.actor,
        proposalId: proposal.id,
        input: {
          expectedPublicationId: null,
          submittedRevisionId: head,
          comment: "Approved.",
        },
        ifMatch: (
          await review.proposal({ actor: owner.actor, proposalId: proposal.id })
        ).etag,
        idempotencyKey: randomUUID(),
        requestId: randomUUID(),
      });
      const publicationId = (
        await db.query("SELECT publication_id FROM documents WHERE id=$1", [
          original.id,
        ])
      ).rows[0].publication_id;
      assert.ok(publicationId);
      // Reader copies it into their own Personal area: a private copy whose
      // head links the publication's picture.
      const readerDiagrams = (
        await personalFolders(folders, {
          actor: reader.actor,
          requestId: randomUUID(),
        })
      ).children["personal-diagrams"].id;
      const copied = await content.copy({
        actor: reader.actor,
        input: {
          sourcePublicationId: publicationId,
          destinationFolderId: readerDiagrams,
        },
        destinationFolderId: readerDiagrams,
        requestId: randomUUID(),
      });
      const copyId = copied.value.documentId;
      const copy = await row(copyId);
      assert.equal(copy.kind, "doc");
      assert.equal(copy.visibility, "private");
      assert.deepEqual(await links(copy.head_revision_id), [picture]);

      // Promoting the picture from the copy is refused, for a Personal and a
      // Shared destination alike, and writes nothing.
      const before = await counts();
      for (const folderId of [readerDiagrams, shared.id]) {
        const refused = await promote(reader, copyId, {
          assetId: picture,
          folderId,
          title: "Copied figure",
        });
        assertError(refused, 409, "conflict");
        assert.equal(
          refused.json.error,
          "This document is a private copy or draft. Promote the image from the original shared document instead.",
        );
      }
      assert.deepEqual(await counts(), before, "nothing written");
      assert.equal(
        (
          await db.query(
            "SELECT count(*)::int AS n FROM documents WHERE kind='image' AND owner_id=$1",
            [reader.actor.id],
          )
        ).rows[0].n,
        0,
        "Reader owns no Image document",
      );
      // The copy itself is unchanged.
      assert.deepEqual(await row(copyId), copy);
    },
  );

  await t.test(
    "DG-204: someone else's live draft lock on the source is 409 locked naming them, not 404; after release the promote succeeds",
    async () => {
      const locks = composed.dependencies.locks;
      await locks.acquire({
        actor: owner.actor,
        documentId: guide.id,
        requestId: randomUUID(),
      });
      const before = await counts();
      const refused = await promote(
        author,
        guide.id,
        body(linked, { title: "Locked" }),
      );
      assertError(refused, 409, "locked");
      assert.equal(
        refused.json.error,
        "Owner is editing this document. Ask them to hand it over, or try again once their lock expires.",
      );
      assert.deepEqual(await counts(), before, "nothing written");
      await locks.release({ actor: owner.actor, documentId: guide.id });
      const promoted = await promote(
        author,
        guide.id,
        body(linked, { title: "Unlocked" }),
      );
      assert.equal(promoted.status, 201, promoted.body);
    },
  );
});
