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
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { MEDIA_LOCK_CLASS } from "../../server/managed/repositories/document-media.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { configInput, tenantId } from "../tests/helpers/identity-harness.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";

/**
 * Document Media and the document's own writes on PostgreSQL (DG-157 task
 * 4), through the real managed server and composition: a save accepts a
 * picture filed in the document's Media whoever uploaded it, and files
 * again ("Picture N") a picture it may link that the Media no longer holds
 * (owner decision 10), so every picture the head links is in the Media,
 * also when a save and a Media delete race; the content route serves an
 * unsaved Media picture to a writer only (owner decision 9); the older
 * upload route files into the Media; Promote takes any Media picture; a
 * copy's Media holds exactly the pictures its text links (owner decision 8).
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
/** A one-pixel PNG; `red` varies the bytes. */
function png(red = 255) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(1, 0);
  header.writeUInt32BE(1, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(Buffer.from([0, red & 255, 0, 0, 255]))),
    pngChunk("IEND"),
  ]);
}
function multipart(parts, boundary = `atlas-${randomUUID()}`) {
  const chunks = [];
  for (const part of parts) {
    const headers = [
      `Content-Disposition: form-data; name="${part.name}"${part.filename === undefined ? "" : `; filename="${part.filename}"`}`,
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
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-media-save-db-"));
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
}
function assertSameRefusal(a, b) {
  assert.equal(a.status, b.status, a.body);
  for (const header of ["content-type", "content-length", "cache-control"])
    assert.equal(a.headers[header], b.headers[header], header);
  assert.deepEqual(
    { ...a.json, requestId: null },
    { ...b.json, requestId: null },
  );
}

test("document Media on PostgreSQL: saves, reads, the older upload, Promote and copies", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const dbName = `atlas_media_save_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${dbName}`);
  const url = new URL(connectionString);
  url.pathname = `/${dbName}`;
  assert.deepEqual(
    await migrateManaged({ connectionString: url.href, ssl: false }),
    FRESH_MIGRATION,
  );
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  // Holds locks for the forced race orders below.
  const locker = new pg.Client({ connectionString: url.href });
  await locker.connect();
  t.after(async () => {
    await locker.end();
    await db.end();
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${dbName}`);
    await admin.end();
  });

  const now = Date.now();
  const actors = new Map();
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
    second = await employee("Second"),
    reader = await employee("Reader"),
    stranger = await employee("Stranger");
  const shared = await store.transaction(
    async (tx) => {
      const f = await tx.folders.create({
        audit: {
          actorId: owner.actor.id,
          action: "document-media.fixture",
          requestId: randomUUID(),
        },
        name: "Shared",
        ownerIds: [owner.actor.id],
        accessMode: "restricted",
      });
      for (const [who, role] of [
        [owner, "folder-owner"],
        [author, "contributor"],
        [second, "contributor"],
        [reader, "reader"],
      ])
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

  const compatibility = {
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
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
  assert.equal(typeof composed.dependencies.media?.upload, "function");
  assert.equal(
    typeof composed.dependencies.imageAssets?.promoteImage,
    "function",
  );
  const settings = { store, tenantId, clock: Date.now };
  const content = createContentServices({ ...settings, ...compatibility });
  const folders = createFolderServices({ ...settings, directory });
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

  const row = async (id) =>
    (
      await db.query(
        "SELECT head_revision_id,version FROM documents WHERE id=$1",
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
  /** `{ [assetId]: [folderId, name, createdBy] }` of a document's Media. */
  const mediaOf = async (documentId) =>
    Object.fromEntries(
      (
        await db.query(
          "SELECT asset_id,folder_id,name,created_by FROM document_media_items WHERE document_id=$1",
          [documentId],
        )
      ).rows.map((r) => [r.asset_id, [r.folder_id, r.name, r.created_by]]),
    );
  /** The invariant: every picture the head links is in the document's Media. */
  const assertHeadInMedia = async (documentId) => {
    const held = await mediaOf(documentId);
    for (const id of await links((await row(documentId)).head_revision_id))
      assert.ok(held[id], `head links ${id}, which the Media does not hold`);
  };
  const cookie = (who) => ({ Cookie: `__Host-atlas_session=${who.token}` });
  const unsafe = (who, extra = {}) => ({
    ...cookie(who),
    Origin: ORIGIN,
    "X-CSRF-Token": who.csrf,
    ...extra,
  });
  const media = (documentId, rest = "") =>
    `/api/v1/documents/${documentId}/media${rest}`;
  const json = (who, method, path, body, extra = {}) => {
    const text = body === undefined ? undefined : JSON.stringify(body);
    return call(port, path, {
      method,
      headers: unsafe(who, {
        ...(text === undefined
          ? {}
          : {
              "Content-Type": "application/json",
              "Content-Length": String(Buffer.byteLength(text)),
            }),
        ...extra,
      }),
      body: text,
    });
  };
  const postJson = (who, path, body, extra) =>
    json(who, "POST", path, body, extra);
  const send = (who, path, parts, extra = {}) => {
    const form = multipart(parts);
    return call(port, path, {
      method: "POST",
      headers: unsafe(who, {
        "Content-Type": form.contentType,
        "Content-Length": String(form.body.length),
        ...extra,
      }),
      body: form.body,
    });
  };
  /** A picture uploaded into the Media (uploadMedia): the MediaItem. */
  const uploaded = async (who, documentId, options = {}) => {
    const response = await send(who, media(documentId, "/items"), [
      { name: "contentType", value: "image/png" },
      { name: "name", value: options.name ?? "Picture" },
      ...(options.folderId
        ? [{ name: "folderId", value: options.folderId }]
        : []),
      {
        name: "file",
        filename: "picture.png",
        type: "application/octet-stream",
        value: options.file ?? png(),
      },
    ]);
    assert.equal(response.status, 201, response.body);
    validateManagedModel("MediaItem", response.json);
    return response.json;
  };
  const folderCreated = async (who, documentId, name) => {
    const response = await postJson(who, media(documentId, "/folders"), {
      name,
      parentId: null,
    });
    assert.equal(response.status, 201, response.body);
    return response.json;
  };
  const deleteItem = (who, documentId, item) =>
    json(who, "DELETE", media(documentId, `/items/${item.id}`), undefined, {
      "If-Match": item.etag,
    });
  /** A save request built from the head and ETag read now. */
  const save = async (who, documentId, text) =>
    postJson(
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
  const saved = async (who, documentId, text) => {
    const response = await save(who, documentId, text);
    assert.equal(response.status, 201, response.body);
    assert.equal(response.json.valid, true, response.body);
    return (await row(documentId)).head_revision_id;
  };
  /** A proposal of `submitted`'s head into `target`, approved by Owner. */
  const publish = async (target, submitted, expectedPublicationId) => {
    const revisionId = (await row(submitted)).head_revision_id;
    const proposal = await postJson(author, "/api/v1/proposals", {
      targetDocumentId: target,
      submittedDocumentId: submitted,
      submittedRevisionId: revisionId,
      expectedPublicationId,
      summary: "Publish.",
    });
    assert.equal(proposal.status, 201, proposal.body);
    const current = await call(port, `/api/v1/proposals/${proposal.json.id}`, {
      headers: cookie(owner),
    });
    const approved = await postJson(
      owner,
      `/api/v1/proposals/${proposal.json.id}/approve`,
      {
        expectedPublicationId,
        submittedRevisionId: revisionId,
        comment: "Yes.",
      },
      { "If-Match": current.headers.etag, "Idempotency-Key": randomUUID() },
    );
    assert.equal(approved.status, 201, approved.body);
    return approved.json;
  };
  const image = (id) => `![figure](asset:${id})`;
  const linking = (...ids) => `# Doc\n\n${ids.map(image).join("\n\n")}\n`;
  const create = async (title, who = author) =>
    (
      await content.create({
        actor: who.actor,
        input: {
          folderId: shared.id,
          title,
          kind: "doc",
          yaml: `# ${title}\n`,
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value;
  const bytesOf = (who, assetId, revisionId) =>
    call(
      port,
      `/api/v1/assets/${assetId}/content${revisionId ? `?revisionId=${revisionId}` : ""}`,
      { headers: cookie(who) },
    );
  /** Polls until `count` backends of this database wait for a lock. */
  const waiting = async (count) => {
    for (let i = 0; i < 500; i++) {
      const found = (
        await db.query(
          "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=$1 AND wait_event_type='Lock' AND pid<>pg_backend_pid()",
          [dbName],
        )
      ).rows[0].n;
      if (found >= count) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(`fewer than ${count} backends waited for a lock`);
  };

  await t.test(
    "an older revision still shows a picture deleted from Media, by its revisionId",
    async () => {
      const doc = await create("Older");
      const picture = await uploaded(author, doc.id, { file: png(1) });
      const first = await saved(author, doc.id, linking(picture.assetId));
      await saved(author, doc.id, "# Older\n\nNo picture.\n");
      assert.equal((await deleteItem(author, doc.id, picture)).status, 204);
      assert.deepEqual(await mediaOf(doc.id), {});
      // Second writes the document but never uploaded the picture: the
      // revision that links it still serves it, and nothing else does.
      const older = await bytesOf(second, picture.assetId, first);
      assert.equal(older.status, 200, older.body);
      assert.deepEqual(older.bytes, png(1));
      const unknown = await bytesOf(second, randomUUID());
      assertError(unknown, 404, "not-found");
      assertSameRefusal(await bytesOf(second, picture.assetId), unknown);
    },
  );

  await t.test(
    "a second writer saves with a picture the first uploaded into Media",
    async () => {
      const doc = await create("Shared picture");
      const picture = await uploaded(author, doc.id, { file: png(2) });
      const head = await saved(second, doc.id, linking(picture.assetId));
      assert.deepEqual(await links(head), [picture.assetId]);
      // Filed once, by its uploader; the save files nothing again.
      assert.deepEqual(await mediaOf(doc.id), {
        [picture.assetId]: [null, "Picture", author.actor.id],
      });
      // A stranger still cannot: the document is not theirs to save.
      assertError(
        await save(stranger, doc.id, linking(picture.assetId)),
        404,
        "not-found",
      );
    },
  );

  await t.test(
    "a save that shows a picture deleted from Media succeeds and files it again as Picture N",
    async () => {
      const doc = await create("Refiled");
      const taken = await uploaded(author, doc.id, {
        name: "Picture 1",
        file: png(3),
      });
      const picture = await uploaded(author, doc.id, {
        name: "Diagram",
        file: png(4),
      });
      assert.equal((await deleteItem(author, doc.id, picture)).status, 204);
      const head = await saved(
        author,
        doc.id,
        linking(taken.assetId, picture.assetId),
      );
      assert.deepEqual(
        await links(head),
        [taken.assetId, picture.assetId].sort(),
      );
      // Back at the top level as the next free "Picture N", by the saver.
      assert.deepEqual(await mediaOf(doc.id), {
        [taken.assetId]: [null, "Picture 1", author.actor.id],
        [picture.assetId]: [null, "Picture 2", author.actor.id],
      });
      const audit = (
        await db.query(
          "SELECT action,details FROM audit WHERE resource_id=$1 ORDER BY created_at DESC,id DESC LIMIT 1",
          [doc.id],
        )
      ).rows[0];
      const item = (
        await db.query(
          "SELECT id FROM document_media_items WHERE document_id=$1 AND asset_id=$2",
          [doc.id, picture.assetId],
        )
      ).rows[0];
      assert.deepEqual(audit, {
        action: "document.write",
        details: { mediaItemIds: [item.id], assetIds: [picture.assetId] },
      });
      // A later save of the same text files nothing twice.
      await saved(author, doc.id, linking(taken.assetId, picture.assetId));
      assert.equal(Object.keys(await mediaOf(doc.id)).length, 2);
    },
  );

  await t.test(
    "a save racing a delete: the delete is refused once the save commits, or the save files the picture again",
    async () => {
      // Forced order 1: the delete commits first (it holds the row FOR SHARE
      // while it waits for the Media lock; the save waits for the row), so
      // the save files the picture again.
      {
        const doc = await create("Delete first");
        const picture = await uploaded(author, doc.id, { file: png(5) });
        await locker.query("BEGIN");
        await locker.query(
          `SELECT pg_advisory_xact_lock(${MEDIA_LOCK_CLASS}, hashtext($1))`,
          [doc.id],
        );
        const deleting = deleteItem(author, doc.id, picture);
        await waiting(1);
        const saving = save(author, doc.id, linking(picture.assetId));
        await waiting(2);
        await locker.query("COMMIT");
        const [deleted, savedResponse] = await Promise.all([deleting, saving]);
        assert.equal(deleted.status, 204, deleted.body);
        assert.equal(savedResponse.status, 201, savedResponse.body);
        assert.deepEqual(await mediaOf(doc.id), {
          [picture.assetId]: [null, "Picture 1", author.actor.id],
        });
        await assertHeadInMedia(doc.id);
      }
      // Forced order 2: the save takes the row first, so the delete sees a
      // head that links the picture and is refused.
      {
        const doc = await create("Save first");
        const picture = await uploaded(author, doc.id, { file: png(6) });
        await locker.query("BEGIN");
        await locker.query("SELECT 1 FROM documents WHERE id=$1 FOR UPDATE", [
          doc.id,
        ]);
        const saving = save(author, doc.id, linking(picture.assetId));
        await waiting(1);
        const deleting = deleteItem(author, doc.id, picture);
        await waiting(2);
        await locker.query("COMMIT");
        const [savedResponse, deleted] = await Promise.all([saving, deleting]);
        assert.equal(savedResponse.status, 201, savedResponse.body);
        assertError(deleted, 409, "media-in-use");
        assert.deepEqual(await mediaOf(doc.id), {
          [picture.assetId]: [null, "Picture", author.actor.id],
        });
        await assertHeadInMedia(doc.id);
      }
      // A picture only the Media admits (Second never uploaded it): when the
      // delete commits first, the save is 412 and links nothing.
      {
        const doc = await create("Media only");
        const picture = await uploaded(author, doc.id, { file: png(7) });
        const before = await row(doc.id);
        await locker.query("BEGIN");
        await locker.query(
          `SELECT pg_advisory_xact_lock(${MEDIA_LOCK_CLASS}, hashtext($1))`,
          [doc.id],
        );
        const deleting = deleteItem(author, doc.id, picture);
        await waiting(1);
        const saving = save(second, doc.id, linking(picture.assetId));
        await waiting(2);
        await locker.query("COMMIT");
        const [deleted, refused] = await Promise.all([deleting, saving]);
        assert.equal(deleted.status, 204, deleted.body);
        assertError(refused, 412, "precondition-failed");
        assert.deepEqual(await row(doc.id), before);
        assert.deepEqual(await mediaOf(doc.id), {});
      }
      // The same race for a picture an earlier revision links: the 412 wrote
      // nothing, so the same request sent again is valid. It finds the picture
      // through that revision, links it and files it again.
      {
        const doc = await create("Media, then earlier");
        const picture = await uploaded(author, doc.id, { file: png(11) });
        await saved(author, doc.id, linking(picture.assetId));
        await saved(author, doc.id, "# Doc\n\nNo picture.\n");
        const before = await row(doc.id);
        const sendSave = () => save(second, doc.id, linking(picture.assetId));
        await locker.query("BEGIN");
        await locker.query(
          `SELECT pg_advisory_xact_lock(${MEDIA_LOCK_CLASS}, hashtext($1))`,
          [doc.id],
        );
        const deleting = deleteItem(author, doc.id, picture);
        await waiting(1);
        const saving = sendSave();
        await waiting(2);
        await locker.query("COMMIT");
        const [deleted, refused] = await Promise.all([deleting, saving]);
        assert.equal(deleted.status, 204, deleted.body);
        assertError(refused, 412, "precondition-failed");
        assert.deepEqual(await row(doc.id), before);
        assert.deepEqual(await mediaOf(doc.id), {});
        const again = await sendSave();
        assert.equal(again.status, 201, again.body);
        assert.equal(again.json.valid, true, again.body);
        const head = (await row(doc.id)).head_revision_id;
        assert.notEqual(head, before.head_revision_id);
        assert.deepEqual(await links(head), [picture.assetId]);
        assert.deepEqual(await mediaOf(doc.id), {
          [picture.assetId]: [null, "Picture 1", second.actor.id],
        });
        const shown = await bytesOf(second, picture.assetId, head);
        assert.equal(shown.status, 200, shown.body);
        assert.deepEqual(shown.bytes, png(11));
      }
      // Unforced: several rounds at once; either outcome (the forced orders
      // above cover each one), never a head linking a picture absent from
      // the Media.
      for (let round = 0; round < 6; round++) {
        const doc = await create(`Race ${round}`);
        const picture = await uploaded(author, doc.id, {
          file: png(20 + round),
        });
        const request = save(author, doc.id, linking(picture.assetId));
        const [savedResponse, deleted] = await Promise.all([
          request,
          deleteItem(author, doc.id, picture),
        ]);
        assert.equal(savedResponse.status, 201, savedResponse.body);
        if (deleted.status !== 204) assertError(deleted, 409, "media-in-use");
        assert.deepEqual(await links((await row(doc.id)).head_revision_id), [
          picture.assetId,
        ]);
        await assertHeadInMedia(doc.id);
      }
    },
  );

  await t.test(
    "a preview without revisionId: a writer gets an unsaved Media picture, a reader only through a revision it reads",
    async () => {
      const doc = await create("Preview");
      const published = await uploaded(author, doc.id, { file: png(8) });
      const publishedHead = await saved(
        author,
        doc.id,
        linking(published.assetId),
      );
      const publication = await publish(doc.id, doc.id, null);
      const unsaved = await uploaded(author, doc.id, { file: png(9) });
      // Second writes the document and never uploaded it.
      const preview = await bytesOf(second, unsaved.assetId);
      assert.equal(preview.status, 200, preview.body);
      assert.deepEqual(preview.bytes, png(9));
      assert.equal(preview.headers["content-type"], "image/png");
      assert.equal((await bytesOf(author, unsaved.assetId)).status, 200);
      const unknown = await bytesOf(reader, randomUUID());
      assertError(unknown, 404, "not-found");
      // A folder reader: 404 for the unsaved picture, with or without the
      // published revision; the published picture through that revision.
      assertSameRefusal(await bytesOf(reader, unsaved.assetId), unknown);
      assertSameRefusal(
        await bytesOf(reader, unsaved.assetId, publishedHead),
        unknown,
      );
      const shown = await bytesOf(reader, published.assetId, publishedHead);
      assert.equal(shown.status, 200, shown.body);
      assert.deepEqual(shown.bytes, png(8));
      assertSameRefusal(await bytesOf(stranger, unsaved.assetId), unknown);
      // A publication-only reader: Author copies the publication, files a
      // picture into the copy's Media and publishes the copy's revision
      // into Preview, which Reader then reads only through that publication.
      const copied = await postJson(author, "/api/v1/copies", {
        sourcePublicationId: publication.id,
      });
      assert.equal(copied.status, 201, copied.body);
      const copy = copied.json.documentId;
      const fresh = await uploaded(author, copy, { file: png(10) });
      await saved(author, copy, linking(published.assetId));
      const fromCopy = await publish(doc.id, copy, publication.id);
      const viaPublication = await call(
        port,
        `/api/v1/publications/${fromCopy.id}/assets/${published.assetId}/content`,
        { headers: cookie(reader) },
      );
      assert.equal(viaPublication.status, 200, viaPublication.body);
      assertSameRefusal(await bytesOf(reader, fresh.assetId), unknown);
      assertSameRefusal(
        await bytesOf(
          reader,
          fresh.assetId,
          (await row(copy)).head_revision_id,
        ),
        unknown,
      );
      // The copy is private: its Media pictures preview for Author only.
      assert.equal((await bytesOf(author, fresh.assetId)).status, 200);
      assertSameRefusal(await bytesOf(second, fresh.assetId), unknown);
    },
  );

  await t.test(
    "the older upload route files the picture into Media, named from its file name",
    async () => {
      const doc = await create("Older upload");
      const upload = async (filename, red) => {
        const response = await send(
          author,
          `/api/v1/documents/${doc.id}/assets`,
          [
            {
              name: "expectedRevisionId",
              value: (await row(doc.id)).head_revision_id,
            },
            { name: "contentType", value: "image/png" },
            {
              name: "file",
              filename,
              type: "image/png",
              value: png(red),
            },
          ],
          { "If-Match": await etagOf(doc.id) },
        );
        assert.equal(response.status, 201, response.body);
        validateManagedModel("StagedAsset", response.json);
        return response.json.id;
      };
      const first = await upload("Überblick  Diagramm.final.png", 11);
      const again = await upload("Überblick  Diagramm.final.png", 12);
      const unnamed = await upload(undefined, 13);
      const pasted = await upload("image.png", 14);
      assert.deepEqual(await mediaOf(doc.id), {
        [first]: [null, "Überblick Diagramm.final", author.actor.id],
        [again]: [null, "Überblick Diagramm.final (2)", author.actor.id],
        [unnamed]: [null, "Picture", author.actor.id],
        [pasted]: [null, "image", author.actor.id],
      });
      const audit = (
        await db.query(
          "SELECT details FROM audit WHERE action='asset.write' AND resource_id=$1 AND details->>'assetId'=$2",
          [doc.id, first],
        )
      ).rows[0].details;
      const item = (
        await db.query(
          "SELECT id FROM document_media_items WHERE asset_id=$1",
          [first],
        )
      ).rows[0];
      assert.equal(audit.mediaItemId, item.id);
      assert.equal(audit.folderId, null);
      // The paste flow still saves it, and the save files nothing twice.
      const head = await saved(author, doc.id, linking(first, pasted));
      assert.deepEqual(await links(head), [first, pasted].sort());
      assert.equal(Object.keys(await mediaOf(doc.id)).length, 4);
      // The Media listing shows the picture to the document's writers.
      const listed = await call(port, media(doc.id), {
        headers: cookie(second),
      });
      assert.equal(listed.status, 200, listed.body);
      assert.ok(listed.json.items.some((i) => i.assetId === first));
    },
  );

  await t.test(
    "any writer promotes a Media picture the text does not link",
    async () => {
      const doc = await create("Promote");
      const picture = await uploaded(author, doc.id, { file: png(15) });
      const area = await personalFolders(folders, {
        actor: second.actor,
        requestId: randomUUID(),
      });
      const response = await postJson(
        second,
        `/api/v1/documents/${doc.id}/image-assets`,
        {
          assetId: picture.assetId,
          folderId: area.children["personal-diagrams"].id,
          title: "Figure",
        },
        { "Idempotency-Key": randomUUID() },
      );
      assert.equal(response.status, 201, response.body);
      assert.deepEqual(
        await links((await row(response.json.id)).head_revision_id),
        [picture.assetId],
      );
      // The dry-run save wrote nothing: the source and its Media unchanged.
      assert.deepEqual(await mediaOf(doc.id), {
        [picture.assetId]: [null, "Picture", author.actor.id],
      });
    },
  );

  await t.test(
    "a copy's Media holds exactly the pictures its text links, named as the source names them, else Picture N",
    async () => {
      const doc = await create("Copied");
      const brand = await folderCreated(author, doc.id, "Brand");
      const logo = await uploaded(author, doc.id, {
        name: "Logo",
        folderId: brand.id,
        file: png(16),
      });
      const chart = await uploaded(author, doc.id, {
        name: "Picture 1",
        file: png(17),
      });
      const unused = await uploaded(author, doc.id, {
        name: "Unused",
        file: png(18),
      });
      const loose = await uploaded(author, doc.id, {
        name: "Loose",
        file: png(19),
      });
      await saved(
        author,
        doc.id,
        linking(logo.assetId, chart.assetId, loose.assetId),
      );
      // A picture the source's Media no longer holds (as before the Media
      // existed): the copy names it "Picture N".
      await db.query(
        "DELETE FROM document_media_items WHERE document_id=$1 AND asset_id=$2",
        [doc.id, loose.assetId],
      );
      const publication = await publish(doc.id, doc.id, null);
      const copied = await postJson(reader, "/api/v1/copies", {
        sourcePublicationId: publication.id,
      });
      assert.equal(copied.status, 201, copied.body);
      const copy = copied.json.documentId;
      assert.deepEqual(
        await links((await row(copy)).head_revision_id),
        [logo.assetId, chart.assetId, loose.assetId].sort(),
      );
      assert.deepEqual(await mediaOf(copy), {
        [logo.assetId]: [null, "Logo", reader.actor.id],
        [chart.assetId]: [null, "Picture 1", reader.actor.id],
        [loose.assetId]: [null, "Picture 2", reader.actor.id],
      });
      const listed = await call(port, media(copy), { headers: cookie(reader) });
      assert.equal(listed.status, 200, listed.body);
      assert.equal(listed.json.canWrite, true);
      assert.deepEqual(listed.json.folders, []);
      assert.ok(listed.json.items.every((i) => i.linkedInHead === true));
      // The source keeps its folder and its unused picture.
      assert.deepEqual(
        Object.keys(await mediaOf(doc.id)).sort(),
        [logo.assetId, chart.assetId, unused.assetId].sort(),
      );
    },
  );

  await t.test(
    "a restore that shows a picture deleted from Media files it again as Picture N",
    async () => {
      const doc = await create("Restored");
      const kept = await uploaded(author, doc.id, {
        name: "Kept",
        file: png(30),
      });
      const gone = await uploaded(author, doc.id, {
        name: "Gone",
        file: png(31),
      });
      const both = await saved(
        author,
        doc.id,
        linking(kept.assetId, gone.assetId),
      );
      await saved(author, doc.id, linking(kept.assetId));
      // The head no longer links it, so the Media delete is allowed.
      const deleted = await deleteItem(author, doc.id, gone);
      assert.equal(deleted.status, 204, deleted.body);
      assert.equal((await mediaOf(doc.id))[gone.assetId], undefined);
      const restored = await postJson(
        author,
        `/api/v1/documents/${doc.id}/restore`,
        {
          revisionId: both,
          expectedRevisionId: (await row(doc.id)).head_revision_id,
          summary: "Restore.",
        },
        { "If-Match": await etagOf(doc.id) },
      );
      assert.equal(restored.status, 201, restored.body);
      assert.deepEqual(
        await links((await row(doc.id)).head_revision_id),
        [kept.assetId, gone.assetId].sort(),
      );
      assert.deepEqual(await mediaOf(doc.id), {
        [kept.assetId]: [null, "Kept", author.actor.id],
        [gone.assetId]: [null, "Picture 1", author.actor.id],
      });
    },
  );

  await t.test(
    "approving into a folder files the new document's pictures; its reader previews them through the listing's revision",
    async () => {
      const adminGroup = randomUUID();
      const boss = await employee("Administrator", [adminGroup]);
      const administratorEvidence = createGroupAdministratorEvidence({
        tenantId,
        groupObjectId: adminGroup,
      });
      const review = createReviewServices({
        ...settings,
        ...compatibility,
        administratorEvidence,
      });
      const publicArea = await createFolderServices({
        ...settings,
        directory,
        administratorEvidence,
      }).ensurePublicArea({ actor: boss.actor, requestId: randomUUID() });
      const doc = await create("Shared out");
      const mark = await uploaded(author, doc.id, {
        name: "Brand Mark",
        file: png(32),
      });
      const head = await saved(author, doc.id, linking(mark.assetId));
      const proposal = await review.submit({
        actor: author.actor,
        input: {
          targetFolderId: publicArea.children["public-assets"].id,
          submittedDocumentId: doc.id,
          submittedRevisionId: head,
          expectedPublicationId: null,
          summary: "Share it.",
        },
        requestId: randomUUID(),
      });
      await review.approve({
        actor: boss.actor,
        proposalId: proposal.id,
        input: {
          expectedPublicationId: null,
          submittedRevisionId: head,
          comment: "Approved.",
        },
        ifMatch: (
          await review.proposal({ actor: boss.actor, proposalId: proposal.id })
        ).etag,
        idempotencyKey: randomUUID(),
        requestId: randomUUID(),
      });
      const published = (
        await db.query(
          "SELECT id,document_id,revision_id FROM publications WHERE proposal_id=$1",
          [proposal.id],
        )
      ).rows[0];
      const target = published.document_id;
      assert.equal((await row(target)).head_revision_id, published.revision_id);
      // The approver neither writes the submitted document nor reads it
      // directly (only through the proposal), so no source names.
      assert.deepEqual(await mediaOf(target), {
        [mark.assetId]: [null, "Picture 1", boss.actor.id],
      });
      await assertHeadInMedia(target);
      // Stranger reads the Public document only: the listing names the
      // published revision, which serves the picture; without it, 404.
      const listed = await call(port, media(target), {
        headers: cookie(stranger),
      });
      assert.equal(listed.status, 200, listed.body);
      validateManagedModel("MediaListing", listed.json);
      assert.equal(listed.json.canWrite, false);
      assert.equal(listed.json.revisionId, published.revision_id);
      assert.deepEqual(
        listed.json.items.map((i) => [i.assetId, i.linkedInHead]),
        [[mark.assetId, true]],
      );
      const shown = await bytesOf(
        stranger,
        mark.assetId,
        listed.json.revisionId,
      );
      assert.equal(shown.status, 200, shown.body);
      assert.deepEqual(shown.bytes, png(32));
      assertSameRefusal(
        await bytesOf(stranger, mark.assetId),
        await bytesOf(stranger, randomUUID()),
      );
      // A writer's listing names the head; an unsaved picture previews
      // without revisionId.
      const draft = await uploaded(author, doc.id, {
        name: "Draft",
        file: png(33),
      });
      const own = await call(port, media(doc.id), { headers: cookie(second) });
      assert.equal(own.status, 200, own.body);
      assert.equal(own.json.revisionId, head);
      assert.deepEqual(
        Object.fromEntries(
          own.json.items.map((i) => [i.assetId, i.linkedInHead]),
        ),
        { [mark.assetId]: true, [draft.assetId]: false },
      );
      assert.equal(
        (await bytesOf(second, mark.assetId, own.json.revisionId)).status,
        200,
      );
      const preview = await bytesOf(second, draft.assetId);
      assert.equal(preview.status, 200, preview.body);
      assert.deepEqual(preview.bytes, png(33));
    },
  );

  await t.test(
    "a copier who reads only the publication gets Picture N; one who writes the source gets its Media names",
    async () => {
      const doc = await create("Named");
      const mark = await uploaded(author, doc.id, {
        name: "Brand Mark",
        file: png(34),
      });
      await saved(author, doc.id, linking(mark.assetId));
      const first = await publish(doc.id, doc.id, null);
      const copied = await postJson(author, "/api/v1/copies", {
        sourcePublicationId: first.id,
      });
      assert.equal(copied.status, 201, copied.body);
      const draft = copied.json.documentId;
      await saved(author, draft, linking(mark.assetId));
      // Published from Author's private copy: Reader reads the publication
      // but not its revision's document, so Named's Media is 404 for Reader.
      const latest = await publish(doc.id, draft, first.id);
      assertError(
        await call(port, media(doc.id), { headers: cookie(reader) }),
        404,
        "not-found",
      );
      const byReader = await postJson(reader, "/api/v1/copies", {
        sourcePublicationId: latest.id,
      });
      assert.equal(byReader.status, 201, byReader.body);
      assert.deepEqual(await mediaOf(byReader.json.documentId), {
        [mark.assetId]: [null, "Picture 1", reader.actor.id],
      });
      const byWriter = await postJson(second, "/api/v1/copies", {
        sourcePublicationId: latest.id,
      });
      assert.equal(byWriter.status, 201, byWriter.body);
      assert.deepEqual(await mediaOf(byWriter.json.documentId), {
        [mark.assetId]: [null, "Brand Mark", second.actor.id],
      });
    },
  );

  await t.test(
    "a band's picture named by its image attribute is linked and readers of the publication read it",
    async () => {
      const doc = await create("Opening band");
      const picture = await uploaded(author, doc.id, { file: png(35) });
      const head = await saved(
        author,
        doc.id,
        [
          `:::band{tone="dark" image="asset:${picture.assetId}"}`,
          "# Opening band",
          ":::",
          "",
          "Body text.",
          "",
        ].join("\n"),
      );
      assert.deepEqual(await links(head), [picture.assetId]);
      const publication = await publish(doc.id, doc.id, null);
      assert.equal(publication.revisionId, head);
      const viaPublication = (who, assetId = picture.assetId) =>
        call(
          port,
          `/api/v1/publications/${publication.id}/assets/${assetId}/content`,
          { headers: cookie(who) },
        );
      const read = await viaPublication(reader);
      assert.equal(read.status, 200, read.body);
      assert.deepEqual(read.bytes, png(35));
      assert.equal(read.headers["content-type"], "image/png");
      // Someone without access to the document: the uniform not-found.
      const unknown = await viaPublication(reader, randomUUID());
      assertError(unknown, 404, "not-found");
      assertSameRefusal(await viaPublication(stranger), unknown);
    },
  );
});
