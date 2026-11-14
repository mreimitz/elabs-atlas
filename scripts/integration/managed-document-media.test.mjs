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
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { DEFAULT_MAX_IMAGE_BYTES } from "../../server/managed/asset-validation.mjs";
import { FACTS_LIMITS } from "../../server/managed/facts.mjs";
import { createDatabaseByteStore } from "../../server/managed/byte-store.mjs";
import {
  MEDIA_AUDIT_ACTIONS,
  createMediaServices,
} from "../../server/managed/media-services.mjs";
import { suffixedMediaName } from "../../server/managed/repositories/document-media.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { configInput, tenantId } from "../tests/helpers/identity-harness.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";

/**
 * Document Media on PostgreSQL (DG-157 task 3), through the real managed
 * server and composition: listing (a writer's `canWrite`, a reader's
 * read-only view, one 404 for a non-member, a publication-only reader, an
 * unknown and a trashed document), uploads filed with " (2)" suffixes and
 * staged for the save, folders created, renamed and moved (cycle and depth
 * refused), stale and missing ETags, a non-empty folder and a linked
 * picture refused, an unused picture deleted while an older revision keeps
 * it, every refused write writing nothing, parallel uploads beside a save,
 * and the caps (lowered through `mediaLimits`).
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
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-media-db-"));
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
const FOLDER_NAME_TAKEN =
  "Another folder in this folder already has this name. Choose another name.";
const PICTURE_NAME_TAKEN =
  "Another picture in this folder already has this name. Choose another name.";
const storeCode =
  (code, extra = {}) =>
  (error) => {
    assert.equal(error?.code, code, error?.stack);
    for (const [key, value] of Object.entries(extra))
      assert.equal(error[key], value, key);
    return true;
  };

test("document Media on PostgreSQL: list, upload, folders, names and refusals", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const dbName = `atlas_doc_media_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${dbName}`);
  const url = new URL(connectionString);
  url.pathname = `/${dbName}`;
  assert.deepEqual(
    await migrateManaged({ connectionString: url.href, ssl: false }),
    FRESH_MIGRATION,
  );
  assert.ok(FRESH_MIGRATION.version >= 32);
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  t.after(async () => {
    await db.end();
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${dbName}`);
    await admin.end();
  });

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
      createReviewServices: (config) =>
        createReviewServices({ ...config, ...compatibility }),
    },
  });
  t.after(() => composed.close());
  assert.equal(typeof composed.dependencies.media?.upload, "function");
  const content = createContentServices({
    store,
    tenantId,
    clock: Date.now,
    ...compatibility,
  });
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
  // Everything a Media write could change, for "nothing written".
  const snapshot = async () =>
    (
      await db.query(
        "SELECT (SELECT count(*)::int FROM asset_objects) AS objects,(SELECT count(*)::int FROM asset_bytes) AS bytes,(SELECT count(*)::int FROM asset_uploads) AS uploads,(SELECT count(*)::int FROM audit) AS audit,(SELECT jsonb_agg(jsonb_build_array(id,parent_id,name,version) ORDER BY id) FROM document_folders) AS folders,(SELECT jsonb_agg(jsonb_build_array(id,folder_id,name,version) ORDER BY id) FROM document_media_items) AS items",
      )
    ).rows[0];
  // The revision each picture's upload was staged for, by Media item.
  const stagedFor = async (itemIds) =>
    (
      await db.query(
        "SELECT u.expected_revision_id FROM asset_uploads u JOIN document_media_items i ON i.asset_id=u.asset_id AND i.document_id=u.document_id WHERE i.id=ANY($1::uuid[]) ORDER BY array_position($1::uuid[], i.id)",
        [itemIds],
      )
    ).rows.map((r) => r.expected_revision_id);
  const lastAudit = async () =>
    (
      await db.query(
        "SELECT action,actor_id,resource_id,request_id,details FROM audit ORDER BY created_at DESC, id DESC LIMIT 1",
      )
    ).rows[0];
  const cookie = (who) => ({ Cookie: `__Host-atlas_session=${who.token}` });
  const unsafe = (who, extra = {}) => ({
    ...cookie(who),
    Origin: ORIGIN,
    "X-CSRF-Token": who.csrf,
    ...extra,
  });
  const media = (documentId, rest = "") =>
    `/api/v1/documents/${documentId}/media${rest}`;
  const list = (who, documentId) =>
    call(port, media(documentId), { headers: cookie(who) });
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
  const uploadPicture = (who, documentId, options = {}) => {
    const form = multipart([
      { name: "contentType", value: options.contentType ?? "image/png" },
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
    return call(port, media(documentId, "/items"), {
      method: "POST",
      headers: unsafe(who, {
        "Content-Type": form.contentType,
        "Content-Length": String(form.body.length),
      }),
      body: form.body,
    });
  };
  const uploaded = async (who, documentId, options) => {
    const response = await uploadPicture(who, documentId, options);
    assert.equal(response.status, 201, response.body);
    validateManagedModel("MediaItem", response.json);
    assert.equal(response.headers.etag, response.json.etag);
    return response.json;
  };
  const folderCreated = async (who, documentId, name, parentId = null) => {
    const response = await json(who, "POST", media(documentId, "/folders"), {
      name,
      parentId,
    });
    assert.equal(response.status, 201, response.body);
    validateManagedModel("MediaFolder", response.json);
    return response.json;
  };
  const postJson = (who, path, body, extra) =>
    json(who, "POST", path, body, extra);
  const saved = async (who, documentId, text) => {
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
  const create = async (title, kind, text, who = author) =>
    (
      await content.create({
        actor: who.actor,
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
  const guide = await create("Guide", "doc", "# Guide\n");
  const diagram = await create(
    "Diagram",
    "diagram",
    'diagram: "1"\nnodes:\n  - id: a\nedges: []\n',
  );

  await t.test(
    "a writer lists with canWrite, a reader without; everyone else one 404",
    async () => {
      const mine = await list(author, guide.id);
      assert.equal(mine.status, 200, mine.body);
      validateManagedModel("MediaListing", mine.json);
      assert.deepEqual(mine.json, {
        documentId: guide.id,
        revisionId: (await row(guide.id)).head_revision_id,
        canWrite: true,
        limits: {
          maxPictureBytes: Math.min(
            DEFAULT_MAX_IMAGE_BYTES,
            FACTS_LIMITS.maxClosureBytes,
          ),
          maxItems: 1000,
          maxFolders: 100,
          maxDepth: 4,
        },
        folders: [],
        items: [],
      });
      const unknown = await list(author, randomUUID());
      assertError(unknown, 404, "not-found");
      assertSameRefusal(await list(stranger, guide.id), unknown);
      // A folder reader reads a shared document's head only while it is
      // published (policy readScope), so its Media too.
      assertSameRefusal(await list(reader, guide.id), unknown);
      const notes = await create("Notes", "doc", "# Notes\n");
      await publish(notes.id, notes.id, null);
      const theirs = await list(reader, notes.id);
      assert.equal(theirs.status, 200, theirs.body);
      assert.equal(theirs.json.canWrite, false);
      // The reader's listing is decided on the published revision.
      assert.equal(
        theirs.json.revisionId,
        (
          await db.query(
            "SELECT p.revision_id FROM documents d JOIN publications p ON p.id=d.publication_id WHERE d.id=$1",
            [notes.id],
          )
        ).rows[0].revision_id,
      );
      assert.equal((await list(author, notes.id)).json.canWrite, true);
      // A diagram has no Media: 400 once the caller may read it, and a
      // non-member still cannot tell it exists.
      assert.equal((await list(author, diagram.id)).status, 400);
      assertSameRefusal(await list(stranger, diagram.id), unknown);
    },
  );

  // Owner decision 2026-10-17: someone who may not write the document sees
  // in its Media only the pictures its current publication links and the
  // folders on their path, whether or not the head is that revision.
  const shown = await create("Shown", "doc", "# Shown\n");
  const view = {};
  const ids = (rows) => rows.map((r) => r.id).sort();
  const shownTo = async (who) => {
    const response = await list(who, shown.id);
    assert.equal(response.status, 200, response.body);
    validateManagedModel("MediaListing", response.json);
    return response.json;
  };
  await t.test(
    "readers: a document never published lists for nobody but its writers",
    async () => {
      const unknown = await list(author, randomUUID());
      assertSameRefusal(await list(reader, shown.id), unknown);
      assertSameRefusal(await list(stranger, shown.id), unknown);
      assert.equal((await shownTo(author)).canWrite, true);
    },
  );
  await t.test(
    "readers: an unpublished save's pictures stay hidden; the published revision's show",
    async () => {
      view.top = await folderCreated(author, shown.id, "Top");
      view.mid = await folderCreated(author, shown.id, "Mid", view.top.id);
      view.side = await folderCreated(author, shown.id, "Side", view.top.id);
      view.empty = await folderCreated(author, shown.id, "Empty");
      view.hidden = await folderCreated(author, shown.id, "Hidden");
      view.deep = await uploaded(author, shown.id, {
        name: "Deep",
        folderId: view.mid.id,
        file: png(100),
      });
      view.loose = await uploaded(author, shown.id, {
        name: "Loose",
        file: png(101),
      });
      view.unused = await uploaded(author, shown.id, {
        name: "Unused",
        folderId: view.hidden.id,
        file: png(102),
      });
      const linked = (...pictures) =>
        `# Shown\n\n${pictures.map((p) => image(p.assetId)).join("\n\n")}\n`;
      await saved(author, shown.id, linked(view.deep, view.loose));
      view.publication = await publish(shown.id, shown.id, null);
      // A later save links a new picture filed in Top; it is not published.
      view.later = await uploaded(author, shown.id, {
        name: "Later",
        folderId: view.top.id,
        file: png(103),
      });
      await saved(author, shown.id, linked(view.deep, view.loose, view.later));
      const theirs = await shownTo(reader);
      assert.equal(theirs.canWrite, false);
      assert.deepEqual(ids(theirs.items), ids([view.deep, view.loose]));
      // Linked in the revision they read, which is all a reader is told.
      assert.ok(theirs.items.every((i) => i.linkedInHead === true));
      const mine = await shownTo(author);
      assert.equal(
        mine.items.find((i) => i.id === view.later.id).linkedInHead,
        true,
      );
    },
  );
  await t.test(
    "readers: a picture uploaded after publishing is hidden from a reader, listed for a writer",
    async () => {
      view.fresh = await uploaded(author, shown.id, {
        name: "Fresh",
        file: png(104),
      });
      const theirs = await shownTo(reader);
      assert.deepEqual(ids(theirs.items), ids([view.deep, view.loose]));
      const mine = await shownTo(author);
      assert.equal(mine.canWrite, true);
      assert.deepEqual(
        ids(mine.items),
        ids([view.deep, view.loose, view.unused, view.later, view.fresh]),
      );
      assert.deepEqual(
        Object.fromEntries(mine.items.map((i) => [i.id, i.linkedInHead])),
        {
          [view.deep.id]: true,
          [view.loose.id]: true,
          [view.later.id]: true,
          [view.unused.id]: false,
          [view.fresh.id]: false,
        },
      );
    },
  );
  await t.test(
    "readers: only the folders on a shown picture's path, even while the head is published",
    async () => {
      const all = [view.top, view.mid, view.side, view.empty, view.hidden];
      // Mid holds Deep, Top is its parent; Side and Empty are empty, Hidden
      // holds only Unused.
      assert.deepEqual(
        ids((await shownTo(reader)).folders),
        ids([view.top, view.mid]),
      );
      assert.deepEqual(ids((await shownTo(author)).folders), ids(all));
      // Folders order as for a writer: by parent, then name.
      assert.deepEqual(
        (await shownTo(reader)).folders.map((f) => f.id),
        (await shownTo(author)).folders
          .filter((f) => f.id === view.top.id || f.id === view.mid.id)
          .map((f) => f.id),
      );
      // A document whose head is the published revision: a reader still sees
      // only what it links, never a picture uploaded afterwards (an upload
      // creates no revision).
      const head = await create("Head", "doc", "# Head\n");
      const outer = await folderCreated(author, head.id, "Outer");
      const inner = await folderCreated(author, head.id, "Inner", outer.id);
      const other = await folderCreated(author, head.id, "Other");
      const kept = await uploaded(author, head.id, {
        name: "Kept",
        folderId: inner.id,
        file: png(105),
      });
      await uploaded(author, head.id, {
        name: "Spare",
        folderId: other.id,
        file: png(106),
      });
      await saved(author, head.id, `# Head\n\n${image(kept.assetId)}\n`);
      await publish(head.id, head.id, null);
      const after = await uploaded(author, head.id, {
        name: "After",
        folderId: other.id,
        file: png(107),
      });
      const theirs = await list(reader, head.id);
      assert.equal(theirs.status, 200, theirs.body);
      validateManagedModel("MediaListing", theirs.json);
      assert.equal(theirs.json.canWrite, false);
      assert.deepEqual(ids(theirs.json.items), [kept.id]);
      assert.deepEqual(ids(theirs.json.folders), ids([outer, inner]));
      const mine = await list(author, head.id);
      assert.equal(mine.status, 200, mine.body);
      assert.deepEqual(ids(mine.json.folders), ids([outer, inner, other]));
      assert.equal(mine.json.items.length, 3);
      assert.equal(
        mine.json.items.find((i) => i.id === after.id).linkedInHead,
        false,
      );
    },
  );
  await t.test(
    "readers: a writer in a read-only session still lists everything, canWrite false",
    async () => {
      const readOnly = await composed.dependencies.media.list({
        actor: { ...author.actor, writableUntil: Date.now() - 1 },
        documentId: shown.id,
      });
      const full = await shownTo(author);
      assert.equal(readOnly.value.canWrite, false);
      assert.deepEqual(readOnly.value, { ...full, canWrite: false });
    },
  );
  await t.test(
    "readers: a publication-only reader gets the non-member's 404",
    async () => {
      // Copy the publication privately and publish the copy's revision into
      // Shown: Reader reads it only through that publication.
      const copied = await postJson(author, "/api/v1/copies", {
        sourcePublicationId: view.publication.id,
      });
      assert.equal(copied.status, 201, copied.body);
      const copy = copied.json.documentId;
      await uploaded(author, copy, { name: "Copy", file: png(108) });
      await saved(author, copy, "# Shown\n\nFrom the copy.\n");
      const fromCopy = await publish(shown.id, copy, view.publication.id);
      const seen = await call(port, `/api/v1/publications/${fromCopy.id}`, {
        headers: cookie(reader),
      });
      assert.equal(seen.status, 200, seen.body);
      const unknown = await list(author, randomUUID());
      assertSameRefusal(await list(reader, copy), unknown);
      // Shown's current publication is now a revision of the copy, which the
      // direct view never reads: a reader of Shown sees no Media either.
      assertSameRefusal(await list(reader, shown.id), unknown);
      assert.equal((await shownTo(author)).canWrite, true);
    },
  );

  let first;
  await t.test(
    "an upload files a picture, stages it for the save and audits it",
    async () => {
      const before = await snapshot();
      first = await uploaded(author, guide.id, { name: "Overview" });
      assert.equal(first.name, "Overview");
      assert.equal(first.folderId, null);
      assert.equal(first.kind, "picture");
      assert.equal(first.linkedInHead, false);
      assert.deepEqual(first.createdBy, {
        id: author.actor.id,
        displayName: "Author",
      });
      const after = await snapshot();
      assert.equal(after.objects, before.objects + 1);
      assert.ok(after.bytes > before.bytes);
      assert.equal(after.uploads, before.uploads + 1);
      assert.equal(after.audit, before.audit + 1);
      // Staged for the head the upload read.
      assert.deepEqual(await stagedFor([first.id]), [
        (await row(guide.id)).head_revision_id,
      ]);
      const audit = await lastAudit();
      assert.equal(audit.action, MEDIA_AUDIT_ACTIONS.upload);
      assert.equal(audit.actor_id, author.actor.id);
      assert.equal(audit.resource_id, guide.id);
      assert.equal(audit.details.mediaItemId, first.id);
      assert.equal(audit.details.assetId, first.assetId);
      // The save links it as it links an image the old route staged.
      const head = await saved(
        author,
        guide.id,
        `# Guide\n\n${image(first.assetId)}\n`,
      );
      assert.deepEqual(await links(head), [first.assetId]);
      const listed = await list(author, guide.id);
      assert.equal(listed.json.items[0].linkedInHead, true);
      // A wrong declared type is the old upload's own refusal; nothing written.
      const settled = await snapshot();
      const wrong = await uploadPicture(author, guide.id, {
        contentType: "image/svg+xml",
      });
      assert.ok([400, 422].includes(wrong.status), wrong.body);
      assert.deepEqual(await snapshot(), settled);
    },
  );

  await t.test(
    "a taken name gets a suffix ignoring case, a long base is cut to 100 characters",
    async () => {
      const a = await uploaded(author, guide.id, {
        name: "Picture",
        file: png(1),
      });
      const b = await uploaded(author, guide.id, {
        name: "Picture",
        file: png(2),
      });
      const c = await uploaded(author, guide.id, {
        name: "picture",
        file: png(3),
      });
      assert.deepEqual(
        [a.name, b.name, c.name],
        ["Picture", "Picture (2)", "picture (3)"],
      );
      const long = "a".repeat(100);
      await uploaded(author, guide.id, { name: long, file: png(4) });
      const cut = await uploaded(author, guide.id, {
        name: long,
        file: png(5),
      });
      assert.equal(cut.name, `${"a".repeat(96)} (2)`);
      assert.equal([...cut.name].length, 100);
      // A cut that ends in white space drops it.
      const spaced = `${"b".repeat(95)} cccc`;
      await uploaded(author, guide.id, { name: spaced, file: png(6) });
      const trimmed = await uploaded(author, guide.id, {
        name: spaced,
        file: png(7),
      });
      assert.equal(trimmed.name, `${"b".repeat(95)} (2)`);
      assert.equal(suffixedMediaName(spaced, 2), trimmed.name);
      // Items list by folder, then name ignoring case (the database's
      // collation decides ties of punctuation, so only the case rule here).
      const names = (await list(author, guide.id)).json.items.map(
        (i) => i.name,
      );
      // Case-sensitive order would put "Overview" before "aaa…".
      assert.ok(names.indexOf(long) >= 0);
      assert.ok(names.indexOf(long) < names.indexOf("Overview"));
      assert.ok(names.indexOf("Overview") < names.indexOf("Picture"));
      assert.ok(names.indexOf("Picture") < names.indexOf("picture (3)"));
    },
  );

  const folders = {};
  await t.test(
    "folders: create, rename, move; a clash, a cycle and a fifth level are refused",
    async () => {
      folders.a = await folderCreated(author, guide.id, "Alpha");
      folders.b = await folderCreated(author, guide.id, "Beta", folders.a.id);
      folders.c = await folderCreated(author, guide.id, "Gamma", folders.b.id);
      folders.d = await folderCreated(author, guide.id, "Delta", folders.c.id);
      const audit = await lastAudit();
      assert.equal(audit.action, MEDIA_AUDIT_ACTIONS.createFolder);
      assert.equal(audit.resource_id, folders.d.id);
      assert.equal(audit.details.documentId, guide.id);

      const before = await snapshot();
      const fifth = await json(author, "POST", media(guide.id, "/folders"), {
        name: "Epsilon",
        parentId: folders.d.id,
      });
      assertError(fifth, 409, "media-full");
      assert.equal(
        fifth.json.error,
        "Folders in Media cannot be nested any deeper.",
      );
      const clash = await json(author, "POST", media(guide.id, "/folders"), {
        name: "ALPHA",
        parentId: null,
      });
      assertError(clash, 409, "media-name-taken");
      assert.equal(clash.json.error, FOLDER_NAME_TAKEN);
      const foreignParent = await json(
        author,
        "POST",
        media(guide.id, "/folders"),
        {
          name: "Orphan",
          parentId: randomUUID(),
        },
      );
      assertError(foreignParent, 404, "not-found");
      // Alpha into its own grandchild: a cycle.
      const cycle = await json(
        author,
        "PATCH",
        media(guide.id, `/folders/${folders.a.id}`),
        { parentId: folders.c.id },
        { "If-Match": folders.a.etag },
      );
      assertError(cycle, 409, "media-move-invalid");
      assert.match(cycle.json.error, /into itself/);
      // A new top-level folder moved under Delta would be a fifth level.
      assert.deepEqual(await snapshot(), before);
      folders.e = await folderCreated(author, guide.id, "Epsilon");
      const renamedOnto = await json(
        author,
        "PATCH",
        media(guide.id, `/folders/${folders.e.id}`),
        { name: "alpha" },
        { "If-Match": folders.e.etag },
      );
      assertError(renamedOnto, 409, "media-name-taken");
      assert.equal(renamedOnto.json.error, FOLDER_NAME_TAKEN);
      const deep = await json(
        author,
        "PATCH",
        media(guide.id, `/folders/${folders.e.id}`),
        { parentId: folders.d.id },
        { "If-Match": folders.e.etag },
      );
      assertError(deep, 409, "media-move-invalid");
      assert.equal(
        deep.json.error,
        "Folders in Media cannot be nested any deeper.",
      );
      // Moving Beta (three levels: Beta, Gamma, Delta) under Epsilon keeps 4.
      const moved = await json(
        author,
        "PATCH",
        media(guide.id, `/folders/${folders.b.id}`),
        { parentId: folders.e.id, name: "Beta renamed" },
        { "If-Match": folders.b.etag },
      );
      assert.equal(moved.status, 200, moved.body);
      assert.equal(moved.json.parentId, folders.e.id);
      assert.equal(moved.json.name, "Beta renamed");
      assert.notEqual(moved.json.etag, folders.b.etag);
      assert.equal(moved.headers.etag, moved.json.etag);
      const updateAudit = await lastAudit();
      assert.equal(updateAudit.action, MEDIA_AUDIT_ACTIONS.updateFolder);
      assert.equal(updateAudit.resource_id, folders.b.id);
      // The old ETag is stale now; a missing one is required.
      const stale = await json(
        author,
        "PATCH",
        media(guide.id, `/folders/${folders.b.id}`),
        { name: "Again" },
        { "If-Match": folders.b.etag },
      );
      assertError(stale, 412, "precondition-failed");
      const missing = await json(
        author,
        "PATCH",
        media(guide.id, `/folders/${folders.b.id}`),
        { name: "Again" },
      );
      assert.equal(missing.status, 428, missing.body);
      folders.b = moved.json;
      // Top-level folders first, by name; the rest grouped by parent.
      const listed = (await list(author, guide.id)).json.folders;
      assert.deepEqual(
        listed.slice(0, 2).map((f) => f.name),
        ["Alpha", "Epsilon"],
      );
      assert.deepEqual(
        listed
          .slice(2)
          .map((f) => f.name)
          .sort(),
        ["Beta renamed", "Delta", "Gamma"],
      );
    },
  );

  await t.test(
    "pictures move and rename; a non-empty folder and a linked picture stay",
    async () => {
      const second = await uploaded(author, guide.id, {
        name: "Inside",
        folderId: folders.a.id,
        file: png(20),
      });
      assert.equal(second.folderId, folders.a.id);
      const notEmpty = await json(
        author,
        "DELETE",
        media(guide.id, `/folders/${folders.a.id}`),
        undefined,
        { "If-Match": folders.a.etag },
      );
      assertError(notEmpty, 409, "conflict");
      assert.equal(notEmpty.json.error, "The folder is not empty.");
      // Move the picture out under the name a top-level picture holds.
      const clash = await json(
        author,
        "PATCH",
        media(guide.id, `/items/${second.id}`),
        { folderId: null, name: "overview" },
        { "If-Match": second.etag },
      );
      assertError(clash, 409, "media-name-taken");
      assert.equal(clash.json.error, PICTURE_NAME_TAKEN);
      const moved = await json(
        author,
        "PATCH",
        media(guide.id, `/items/${second.id}`),
        { folderId: null, name: "Outside" },
        { "If-Match": second.etag },
      );
      assert.equal(moved.status, 200, moved.body);
      assert.equal(moved.json.folderId, null);
      assert.equal(moved.json.name, "Outside");
      assert.equal((await lastAudit()).action, MEDIA_AUDIT_ACTIONS.updateItem);
      const staleItem = await json(
        author,
        "PATCH",
        media(guide.id, `/items/${second.id}`),
        { name: "Stale" },
        { "If-Match": second.etag },
      );
      assertError(staleItem, 412, "precondition-failed");
      const intoUnknown = await json(
        author,
        "PATCH",
        media(guide.id, `/items/${second.id}`),
        { folderId: randomUUID() },
        { "If-Match": moved.json.etag },
      );
      assertError(intoUnknown, 404, "not-found");
      // Alpha holds Beta? No: Beta moved under Epsilon, so Alpha is empty now.
      const removed = await json(
        author,
        "DELETE",
        media(guide.id, `/folders/${folders.a.id}`),
        undefined,
        { "If-Match": folders.a.etag },
      );
      assert.equal(removed.status, 204, removed.body);
      assert.equal(
        (await lastAudit()).action,
        MEDIA_AUDIT_ACTIONS.deleteFolder,
      );

      // The head links `first`: deleting it is refused.
      const inUse = await json(
        author,
        "DELETE",
        media(guide.id, `/items/${first.id}`),
        undefined,
        {
          "If-Match": (await list(author, guide.id)).json.items.find(
            (i) => i.id === first.id,
          ).etag,
        },
      );
      assertError(inUse, 409, "media-in-use");
      // Saved without it, the picture can go; the older revision keeps it.
      const linking = (await row(guide.id)).head_revision_id;
      await saved(author, guide.id, "# Guide\n\nNo picture.\n");
      const current = (await list(author, guide.id)).json.items.find(
        (i) => i.id === first.id,
      );
      assert.equal(current.linkedInHead, false);
      const objects = (await snapshot()).objects;
      const deleted = await json(
        author,
        "DELETE",
        media(guide.id, `/items/${first.id}`),
        undefined,
        { "If-Match": current.etag },
      );
      assert.equal(deleted.status, 204, deleted.body);
      assert.equal((await lastAudit()).action, MEDIA_AUDIT_ACTIONS.deleteItem);
      assert.equal((await snapshot()).objects, objects);
      assert.deepEqual(await links(linking), [first.assetId]);
      assert.ok(
        !(await list(author, guide.id)).json.items.some(
          (i) => i.id === first.id,
        ),
      );
    },
  );

  await t.test(
    "uploads in parallel with a save: every picture filed once, names distinct",
    async () => {
      const before = (await list(author, guide.id)).json.items.length;
      const headBefore = (await row(guide.id)).head_revision_id;
      let savedAt;
      const results = await Promise.all([
        ...Array.from({ length: 6 }, (_, i) =>
          uploadPicture(author, guide.id, { name: "Burst", file: png(40 + i) }),
        ),
        saved(author, guide.id, "# Guide\n\nDuring the burst.\n").then(
          (head) => {
            savedAt = Date.now();
            return head;
          },
        ),
      ]);
      const responses = results.slice(0, 6);
      for (const response of responses)
        assert.equal(response.status, 201, response.body);
      // Each upload is staged for the head it read under the document row
      // lock: the head before the save or after it, and after it for every
      // upload that took the lock once the save had answered.
      const headAfter = results[6];
      assert.notEqual(headAfter, headBefore);
      const staged = (
        await db.query(
          "SELECT u.expected_revision_id,u.created_at FROM asset_uploads u JOIN document_media_items i ON i.asset_id=u.asset_id AND i.document_id=u.document_id WHERE i.id=ANY($1::uuid[])",
          [responses.map((r) => r.json.id)],
        )
      ).rows;
      assert.equal(staged.length, 6);
      for (const upload of staged) {
        assert.ok(
          [headBefore, headAfter].includes(upload.expected_revision_id),
          upload.expected_revision_id,
        );
        if (new Date(upload.created_at).getTime() >= savedAt)
          assert.equal(upload.expected_revision_id, headAfter);
      }
      // Once the save is done, an upload stages the new head.
      const next = await uploaded(author, guide.id, {
        name: "Burst",
        file: png(46),
      });
      assert.deepEqual(await stagedFor([next.id]), [headAfter]);
      const names = responses.map((r) => r.json.name).sort();
      assert.deepEqual(names, [
        "Burst",
        "Burst (2)",
        "Burst (3)",
        "Burst (4)",
        "Burst (5)",
        "Burst (6)",
      ]);
      assert.equal(
        (await list(author, guide.id)).json.items.length,
        before + 7,
      );
    },
  );

  await t.test(
    "a folder or picture of another document is not found for every write; nothing written",
    async () => {
      const left = await create("Left", "doc", "# Left\n");
      const right = await create("Right", "doc", "# Right\n");
      const leftPicture = await uploaded(author, left.id, {
        name: "Left picture",
        file: png(110),
      });
      // Folder and picture names are unique separately.
      const leftFolder = await folderCreated(author, left.id, "Left picture");
      const rightFolder = await folderCreated(author, right.id, "Right folder");
      const rightPicture = await uploaded(author, right.id, {
        name: "Right picture",
        folderId: rightFolder.id,
        file: png(111),
      });
      const patch = (rest, body, etag) =>
        json(author, "PATCH", media(left.id, rest), body, {
          "If-Match": etag,
        });
      const remove = (rest, etag) =>
        json(author, "DELETE", media(left.id, rest), undefined, {
          "If-Match": etag,
        });
      // The answer for a folder that exists nowhere.
      const unknown = await patch(
        `/folders/${randomUUID()}`,
        { name: "N" },
        leftFolder.etag,
      );
      const before = await snapshot();
      for (const response of [
        // Right's rows through Left's routes, and Left's rows into Right's folder.
        await patch(
          `/folders/${rightFolder.id}`,
          { name: "N" },
          rightFolder.etag,
        ),
        await patch(
          `/folders/${rightFolder.id}`,
          { parentId: leftFolder.id },
          rightFolder.etag,
        ),
        await patch(
          `/folders/${leftFolder.id}`,
          { parentId: rightFolder.id },
          leftFolder.etag,
        ),
        await remove(`/folders/${rightFolder.id}`, rightFolder.etag),
        await patch(
          `/items/${rightPicture.id}`,
          { name: "N" },
          rightPicture.etag,
        ),
        await patch(
          `/items/${rightPicture.id}`,
          { folderId: leftFolder.id },
          rightPicture.etag,
        ),
        await patch(
          `/items/${leftPicture.id}`,
          { folderId: rightFolder.id },
          leftPicture.etag,
        ),
        await remove(`/items/${rightPicture.id}`, rightPicture.etag),
        await json(author, "POST", media(left.id, "/folders"), {
          name: "N",
          parentId: rightFolder.id,
        }),
        await uploadPicture(author, left.id, {
          folderId: rightFolder.id,
          file: png(112),
        }),
      ]) {
        assertError(response, 404, "not-found");
        assertSameRefusal(response, unknown);
      }
      assert.deepEqual(await snapshot(), before);
      // The services refuse an upload into Right's folder the same way.
      await assert.rejects(
        composed.dependencies.media.upload({
          actor: author.actor,
          documentId: left.id,
          folderId: rightFolder.id,
          name: "N",
          contentType: "image/png",
          bytes: png(113),
          requestId: randomUUID(),
        }),
        storeCode("not-found"),
      );
      assert.deepEqual(await snapshot(), before);
    },
  );

  await t.test(
    "a folder holding only a sub-folder is not empty; nothing written",
    async () => {
      const doc = await create("Nested", "doc", "# Nested\n");
      const outer = await folderCreated(author, doc.id, "Outer");
      await folderCreated(author, doc.id, "Inner", outer.id);
      const before = await snapshot();
      const refused = await json(
        author,
        "DELETE",
        media(doc.id, `/folders/${outer.id}`),
        undefined,
        { "If-Match": outer.etag },
      );
      assertError(refused, 409, "conflict");
      assert.equal(refused.json.error, "The folder is not empty.");
      assert.deepEqual(await snapshot(), before);
    },
  );

  await t.test(
    "two folder moves that together would form a cycle: one wins, never a cycle",
    async () => {
      const doc = await create("Cycle", "doc", "# Cycle\n");
      for (let round = 0; round < 3; round++) {
        const x = await folderCreated(author, doc.id, `X${round}`);
        const y = await folderCreated(author, doc.id, `Y${round}`);
        const before = await snapshot();
        const moves = await Promise.all([
          json(
            author,
            "PATCH",
            media(doc.id, `/folders/${x.id}`),
            { parentId: y.id },
            { "If-Match": x.etag },
          ),
          json(
            author,
            "PATCH",
            media(doc.id, `/folders/${y.id}`),
            { parentId: x.id },
            { "If-Match": y.etag },
          ),
        ]);
        const won = moves.filter((m) => m.status === 200);
        assert.equal(won.length, 1, moves.map((m) => m.body).join(" "));
        const lost = moves.find((m) => m.status !== 200);
        assertError(lost, 409, "media-move-invalid");
        assert.match(lost.json.error, /into itself/);
        assert.equal((await snapshot()).audit, before.audit + 1);
        const parents = new Map(
          (
            await db.query(
              "SELECT id,parent_id FROM document_folders WHERE document_id=$1",
              [doc.id],
            )
          ).rows.map((r) => [r.id, r.parent_id]),
        );
        // Every folder reaches the top level.
        for (const id of parents.keys()) {
          let at = id;
          for (let steps = 0; at !== null; steps++) {
            assert.ok(steps <= parents.size, `cycle through ${id}`);
            at = parents.get(at);
          }
        }
      }
    },
  );

  await t.test(
    "the upload service itself refuses a reader, a non-member and a read-only session; nothing written",
    async () => {
      const put = (actor) =>
        composed.dependencies.media.upload({
          actor,
          documentId: shown.id,
          folderId: null,
          name: "Direct",
          contentType: "image/png",
          bytes: png(120),
          requestId: randomUUID(),
        });
      const before = await snapshot();
      // Reader reads Shown's publication; Stranger is no member.
      await assert.rejects(put(reader.actor), storeCode("not-found"));
      await assert.rejects(put(stranger.actor), storeCode("not-found"));
      await assert.rejects(
        put({ ...author.actor, writableUntil: Date.now() - 1 }),
        (error) =>
          error?.name === "IdentityError" && error.code === "session-read-only",
      );
      assert.deepEqual(await snapshot(), before);
    },
  );

  await t.test(
    "a reader, a non-member, a publication-only reader and a trashed document: every write refused, nothing written",
    async () => {
      // Publish Guide, copy the publication privately, propose the copy's
      // revision into Guide: its publication is a revision of the copy, which
      // Reader reads only through the publication.
      const published = await publish(guide.id, guide.id, null);
      const copied = await postJson(author, "/api/v1/copies", {
        sourcePublicationId: published.id,
      });
      assert.equal(copied.status, 201, copied.body);
      const copy = copied.json.documentId;
      const copyPicture = await uploaded(author, copy, {
        name: "Copy",
        file: png(60),
      });
      const copyFolder = await folderCreated(author, copy, "Copy folder");
      await saved(author, copy, "# Guide\n\nFrom the copy.\n");
      const fromCopy = await publish(guide.id, copy, published.id);
      const seen = await call(port, `/api/v1/publications/${fromCopy.id}`, {
        headers: cookie(reader),
      });
      assert.equal(seen.status, 200, seen.body);

      const trashed = await create("Trashed", "doc", "# Trashed\n");
      const trashedPicture = await uploaded(author, trashed.id, {
        name: "Gone",
        file: png(61),
      });
      const trashedFolder = await folderCreated(
        author,
        trashed.id,
        "Gone folder",
      );
      const trash = await json(
        owner,
        "DELETE",
        `/api/v1/documents/${trashed.id}`,
        undefined,
        {
          "If-Match": await etagOf(trashed.id),
        },
      );
      assert.ok(trash.status < 300, trash.body);

      const guideListing = (await list(author, guide.id)).json;
      const guidePicture = guideListing.items[0];
      const guideFolder = guideListing.folders[0];
      const writes = (who, documentId, picture, folder) => [
        () => uploadPicture(who, documentId, { file: png(70) }),
        () =>
          json(who, "POST", media(documentId, "/folders"), {
            name: "Nope",
            parentId: null,
          }),
        () =>
          json(
            who,
            "PATCH",
            media(documentId, `/folders/${folder.id}`),
            { name: "Nope" },
            {
              "If-Match": folder.etag,
            },
          ),
        () =>
          json(
            who,
            "DELETE",
            media(documentId, `/folders/${folder.id}`),
            undefined,
            {
              "If-Match": folder.etag,
            },
          ),
        () =>
          json(
            who,
            "PATCH",
            media(documentId, `/items/${picture.id}`),
            { name: "Nope" },
            {
              "If-Match": picture.etag,
            },
          ),
        () =>
          json(
            who,
            "DELETE",
            media(documentId, `/items/${picture.id}`),
            undefined,
            {
              "If-Match": picture.etag,
            },
          ),
      ];
      const unknown = await list(author, randomUUID());
      const before = await snapshot();
      const cases = [
        [reader, guide.id, guidePicture, guideFolder],
        [stranger, guide.id, guidePicture, guideFolder],
        [reader, copy, copyPicture, copyFolder],
        [author, trashed.id, trashedPicture, trashedFolder],
      ];
      for (const [who, documentId, picture, folder] of cases) {
        if (who !== reader || documentId !== guide.id)
          assertSameRefusal(await list(who, documentId), unknown);
        for (const write of writes(who, documentId, picture, folder)) {
          const response = await write();
          assertError(response, 404, "not-found");
          assertSameRefusal(response, unknown);
        }
      }
      assert.deepEqual(await snapshot(), before);
    },
  );

  await t.test(
    "the caps: items, folders and depth, decided under the Media lock",
    async () => {
      const capped = createMediaServices({
        store,
        tenantId,
        clock: Date.now,
        byteStore: createDatabaseByteStore({ store }),
        mediaLimits: { maxItems: 3, maxFolders: 3, maxDepth: 2 },
      });
      assert.deepEqual(capped.limits, {
        maxPictureBytes: Math.min(
          DEFAULT_MAX_IMAGE_BYTES,
          FACTS_LIMITS.maxClosureBytes,
        ),
        maxItems: 3,
        maxFolders: 3,
        maxDepth: 2,
      });
      const doc = await create("Caps", "doc", "# Caps\n");
      const put = (i) =>
        capped.upload({
          actor: author.actor,
          documentId: doc.id,
          folderId: null,
          name: "Cap",
          contentType: "image/png",
          bytes: png(80 + i),
          requestId: randomUUID(),
        });
      // Four at once against a cap of three: exactly one is refused.
      const settled = await Promise.allSettled([0, 1, 2, 3].map(put));
      assert.equal(settled.filter((s) => s.status === "fulfilled").length, 3);
      const refused = settled.filter((s) => s.status === "rejected");
      assert.equal(refused.length, 1);
      storeCode("media-full", { limit: "items" })(refused[0].reason);
      const folder = (name, parentId = null) =>
        capped.createFolder({
          actor: author.actor,
          documentId: doc.id,
          input: { name, parentId },
          requestId: randomUUID(),
        });
      const top = (await folder("Top")).value;
      await assert.rejects(
        folder("Deeper", (await folder("Child", top.id)).value.id),
        storeCode("media-full", { limit: "depth" }),
      );
      await folder("Third");
      await assert.rejects(
        folder("Fourth"),
        storeCode("media-full", { limit: "folders" }),
      );
      const listing = await capped.list({
        actor: author.actor,
        documentId: doc.id,
      });
      assert.equal(listing.value.canWrite, true);
      await assert.rejects(
        capped.list({ actor: reader.actor, documentId: doc.id }),
        storeCode("not-found"),
      );
      assert.equal(listing.value.items.length, 3);
      assert.equal(listing.value.folders.length, 3);
      // A read-only session is refused before anything is written.
      const before = await snapshot();
      const readOnly = { ...author.actor, writableUntil: Date.now() - 1 };
      await assert.rejects(
        capped.createFolder({
          actor: readOnly,
          documentId: doc.id,
          input: { name: "Late", parentId: null },
          requestId: randomUUID(),
        }),
        (error) =>
          error?.name === "IdentityError" && error.code === "session-read-only",
      );
      assert.deepEqual(await snapshot(), before);
      assert.throws(
        () =>
          createMediaServices({
            store,
            tenantId,
            byteStore: createDatabaseByteStore({ store }),
            mediaLimits: { maxItems: 1001 },
          }),
        /maxItems/,
      );
    },
  );

  await t.test(
    "every Media audit row carries IDs and facts only, never a name",
    async () => {
      const rows = (
        await db.query(
          "SELECT action,details FROM audit WHERE action=ANY($1::text[]) OR (action=$2 AND details ? 'mediaItemId') ORDER BY created_at,id",
          [
            Object.entries(MEDIA_AUDIT_ACTIONS)
              .filter(([key]) => key !== "upload")
              .map(([, action]) => action),
            MEDIA_AUDIT_ACTIONS.upload,
          ],
        )
      ).rows;
      const keys = {
        [MEDIA_AUDIT_ACTIONS.upload]: [
          "assetId",
          "byteLength",
          "contentHash",
          "contentType",
          "folderId",
          "mediaItemId",
        ],
        [MEDIA_AUDIT_ACTIONS.createFolder]: ["documentId", "parentId"],
        [MEDIA_AUDIT_ACTIONS.updateFolder]: [
          "documentId",
          "moved",
          "parentId",
          "renamed",
        ],
        [MEDIA_AUDIT_ACTIONS.deleteFolder]: ["documentId", "parentId"],
        [MEDIA_AUDIT_ACTIONS.updateItem]: [
          "assetId",
          "documentId",
          "folderId",
          "moved",
          "renamed",
        ],
        [MEDIA_AUDIT_ACTIONS.deleteItem]: ["assetId", "documentId", "folderId"],
      };
      // Every action of this suite left rows.
      assert.deepEqual(
        [...new Set(rows.map((r) => r.action))].sort(),
        Object.keys(keys).sort(),
      );
      const uuid =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
      for (const { action, details } of rows) {
        assert.deepEqual(Object.keys(details).sort(), keys[action], action);
        for (const [key, value] of Object.entries(details))
          if (key === "renamed" || key === "moved")
            assert.equal(typeof value, "boolean", `${action} ${key}`);
          else if (key === "byteLength")
            assert.ok(Number.isSafeInteger(value), `${action} ${key}`);
          else if (key === "contentType")
            assert.match(value, /^image\/(png|jpeg|webp|svg\+xml)$/);
          else if (key === "contentHash")
            assert.match(value, /^sha256:[a-f0-9]{64}$/);
          else
            assert.ok(
              value === null || uuid.test(value),
              `${action} ${key}: ${value}`,
            );
      }
      // No name this suite gave a folder or picture appears in any of them.
      const names = new Set([
        "Overview",
        "Alpha",
        "Inside",
        "Outside",
        ...(
          await db.query(
            "SELECT name FROM document_folders UNION SELECT name FROM document_media_items",
          )
        ).rows.map((r) => r.name),
      ]);
      const stored = JSON.stringify(rows.map((r) => r.details));
      for (const name of names)
        if ([...name].length >= 4)
          assert.ok(!stored.includes(name), `audit details hold ${name}`);
    },
  );
});
