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
import {
  ASSET_CONTENT_SECURITY_POLICY,
  DEFAULT_MAX_IMAGE_BYTES,
  assetEtag,
  validateImageUpload,
} from "../../server/managed/asset-validation.mjs";
import {
  IMAGE_MESSAGES,
  STAGED_IMAGE_TTL_MS,
  createAssetServices,
} from "../../server/managed/asset-services.mjs";
import {
  FACTS_LIMITS,
  createFactsLoader,
  normalizeFactsConfig,
} from "../../server/managed/facts.mjs";
import { MAX_UPLOAD_BODY_BYTES } from "../../server/managed/routes/table.mjs";
import { createDatabaseByteStore } from "../../server/managed/byte-store.mjs";
import { createReadSlots } from "../../server/managed/read-slots.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { configInput, tenantId } from "../tests/helpers/identity-harness.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";

/**
 * Document images on PostgreSQL (DG-139 step 5), through the real managed
 * server and composition: an author stages an image for a Markdown document
 * (201 StagedAsset, the document ETag); a reader, a non-member and an unknown
 * document get one 404; oversize is 413, a wrong declared type 400, wrong or
 * unsafe content 422; CSRF, Origin and the preconditions (428, 412, 409)
 * refuse and write nothing; a save links a staged image (revision_assets);
 * another document's image, someone else's staging, an expired staging and an
 * unknown id are one diagnostic; a reader reads the bytes with the exact
 * headers, a publication reader and a reviewer through their own routes,
 * every refusal the same 404; a copy and a restore keep their images; a
 * client's assetIds stay 400; the bytes table checks length and hash, and
 * both tables refuse UPDATE and DELETE.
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
const DAY_MS = 24 * 60 * 60 * 1000;

// Image fixtures: a one-pixel PNG (the validation suite's builder), a safe
// SVG and an SVG with a script.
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
const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);
/** A valid RGBA PNG of random pixels, stored uncompressed: about 4 bytes a pixel. */
function noisePng(width, height) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  const raw = randomBytes((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) raw[y * (width * 4 + 1)] = 0;
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(raw, { level: 0 })),
    pngChunk("IEND"),
  ]);
}
function png(red = 255) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(1, 0);
  header.writeUInt32BE(1, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(Buffer.from([0, red, 0, 0, 255]))),
    pngChunk("IEND"),
  ]);
}
const SVG_NS = "http://www.w3.org/2000/svg";
const SAFE_SVG = Buffer.from(
  `<svg xmlns="${SVG_NS}" viewBox="0 0 10 10" width="10" height="10"><rect width="10" height="10" fill="#009845"/></svg>`,
);
const UNSAFE_SVG = Buffer.from(
  `<svg xmlns="${SVG_NS}"><script>alert(1)</script></svg>`,
);

/** A multipart/form-data body with the named parts, in order. */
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
const uploadForm = ({ expectedRevisionId, contentType, file }) =>
  multipart([
    { name: "expectedRevisionId", value: expectedRevisionId },
    { name: "contentType", value: contentType },
    {
      name: "file",
      filename: "pasted.bin",
      type: "application/octet-stream",
      value: file,
    },
  ]);

async function serve(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-assets-db-"));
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

/**
 * One request. `chunks` streams the body with chunked transfer encoding (no
 * Content-Length); a write error after the server answered is ignored, the
 * response decides.
 */
function call(port, path, { method = "GET", headers = {}, body, chunks } = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const req = request(
      { host: "127.0.0.1", port, path, method, headers, agent: false },
      (res) => {
        const parts = [];
        res.on("data", (chunk) => parts.push(chunk));
        res.on("end", () => {
          settled = true;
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
    req.on("error", (error) => {
      if (!settled && !chunks) reject(error);
    });
    if (chunks) {
      for (const chunk of chunks) if (!req.destroyed) req.write(chunk);
      req.end();
    } else req.end(body);
  });
}

function assertError(response, status, code) {
  assert.equal(response.status, status, response.body);
  assert.deepEqual(Object.keys(response.json), ["error", "code", "requestId"]);
  assert.equal(response.json.code, code);
  assert.equal(response.headers["cache-control"], "no-store");
}
/** Two refusals that must not be told apart: the same status, headers that matter and body but its request id. */
function assertSameRefusal(a, b) {
  assert.equal(a.status, b.status);
  for (const header of ["content-type", "content-length", "cache-control"])
    assert.equal(a.headers[header], b.headers[header], header);
  assert.deepEqual(
    { ...a.json, requestId: null },
    { ...b.json, requestId: null },
  );
}

test("document images on PostgreSQL: stage, link and serve", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_doc_assets_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await t.test("a fresh database includes schema version 28", async () => {
    assert.deepEqual(
      await migrateManaged({ connectionString: url.href, ssl: false }),
      FRESH_MIGRATION,
    );
    // Later migrations (DG-145's 030) build on 028.
    assert.ok(FRESH_MIGRATION.version >= 28);
    assert.equal(FRESH_MIGRATION.applied, FRESH_MIGRATION.version);
  });
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  t.after(async () => {
    await db.end();
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
  });
  assert.equal(
    (await db.query("SELECT max(version)::int AS v FROM schema_migrations"))
      .rows[0].v,
    FRESH_MIGRATION.version,
  );
  assert.deepEqual(
    (
      await db.query(
        "SELECT relname FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind='r' AND relname IN ('asset_bytes','asset_uploads') ORDER BY relname",
      )
    ).rows.map((r) => r.relname),
    ["asset_bytes", "asset_uploads"],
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
    reader2 = await employee("Second reader"),
    stranger = await employee("Stranger");
  const shared = await store.transaction(
    async (tx) => {
      const f = await tx.folders.create({
        audit: {
          actorId: owner.actor.id,
          action: "document-assets.fixture",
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
        [reader2, "reader"],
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
  assert.deepEqual(Object.keys(composed.dependencies.assets).sort(), [
    "authorizeUpload",
    "content",
    "upload",
  ]);
  // Content services built as the composition builds them, for fixtures and
  // for the save diagnostics (the HTTP 422 carries none).
  const content = createContentServices({
    store,
    tenantId,
    clock: Date.now,
    ...compatibility,
  });
  const port = await serve(t, {
    ...composed.dependencies,
    // The cookie maps to the stored session; Origin and CSRF go through the
    // real composed identity against PostgreSQL, and every service rechecks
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

  const row = async (id) =>
    (
      await db.query(
        "SELECT kind,visibility,head_revision_id,publication_id,version FROM documents WHERE id=$1",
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
  const counts = async () =>
    (
      await db.query(
        "SELECT (SELECT count(*)::int FROM asset_objects) AS objects,(SELECT count(*)::int FROM asset_bytes) AS bytes,(SELECT count(*)::int FROM asset_uploads) AS uploads,(SELECT count(*)::int FROM revision_assets) AS links,(SELECT count(*)::int FROM revisions) AS revisions,(SELECT count(*)::int FROM audit) AS audit,(SELECT jsonb_agg(jsonb_build_array(id,head_revision_id,version) ORDER BY id) FROM documents) AS heads",
      )
    ).rows[0];
  const unsafeHeaders = (who, extra = {}) => ({
    Cookie: `__Host-atlas_session=${who.token}`,
    Origin: ORIGIN,
    "X-CSRF-Token": who.csrf,
    ...extra,
  });
  /** POST an image for `documentId`; `form` and `headers` override the defaults. */
  async function upload(who, documentId, options = {}) {
    const d = await row(documentId);
    const form =
      options.form ??
      uploadForm({
        expectedRevisionId:
          options.expectedRevisionId ?? d?.head_revision_id ?? randomUUID(),
        contentType: options.contentType ?? "image/png",
        file: options.file ?? png(),
      });
    const headers = {
      ...unsafeHeaders(who),
      "If-Match": d
        ? await etagOf(documentId)
        : aggregateEtag({
            tenantId,
            kind: "document",
            id: documentId,
            version: "1",
          }),
      "Content-Type": form.contentType,
      "Content-Length": String(form.body.length),
      ...options.headers,
    };
    for (const [key, value] of Object.entries(headers))
      if (value === undefined) delete headers[key];
    return call(port, `/api/v1/documents/${documentId}/assets`, {
      method: "POST",
      headers,
      body: form.body,
    });
  }
  const staged = async (who, documentId, options) => {
    const response = await upload(who, documentId, options);
    assert.equal(response.status, 201, response.body);
    return response.json.id;
  };
  const postJson = (who, path, body, extra = {}) => {
    const text = JSON.stringify(body);
    return call(port, path, {
      method: "POST",
      headers: unsafeHeaders(who, {
        "Content-Type": "application/json",
        "Content-Length": String(Buffer.byteLength(text)),
        ...extra,
      }),
      body: text,
    });
  };
  const saveHttp = async (who, documentId, text, extra = {}) =>
    postJson(
      who,
      `/api/v1/documents/${documentId}/revisions`,
      {
        expectedRevisionId: (await row(documentId)).head_revision_id,
        yaml: text,
        schemaVersion: "1",
        summary: "Save",
        ...extra,
      },
      { "If-Match": await etagOf(documentId) },
    );
  const saved = async (who, documentId, text) => {
    const response = await saveHttp(who, documentId, text);
    assert.equal(response.status, 201, response.body);
    return (await row(documentId)).head_revision_id;
  };
  const get = (who, path, extra = {}) =>
    call(port, path, {
      headers: who
        ? { Cookie: `__Host-atlas_session=${who.token}`, ...extra }
        : extra,
    });
  const assetPath = (id) => `/api/v1/assets/${id}/content`;
  /** The exact image response: status, every safe header and the bytes. */
  function assertImage(response, bytes, contentType) {
    assert.equal(response.status, 200, response.body);
    const hash = `sha256:${sha(bytes)}`;
    const headers = response.headers;
    assert.equal(headers["content-type"], contentType);
    assert.equal(headers["content-length"], String(bytes.length));
    assert.equal(headers["x-content-type-options"], "nosniff");
    assert.equal(
      headers["content-security-policy"],
      ASSET_CONTENT_SECURITY_POLICY,
    );
    assert.equal(headers["cache-control"], "no-store");
    assert.equal(headers["cross-origin-resource-policy"], "same-origin");
    assert.equal(
      headers["content-disposition"],
      `inline; filename="${
        {
          "image/png": "image.png",
          "image/svg+xml": "image.svg",
        }[contentType]
      }"`,
    );
    assert.equal(headers.etag, assetEtag(hash));
    assert.ok(response.bytes.equals(bytes), "the stored bytes, unchanged");
  }
  const image = (id) => `![figure](asset:${id})`;

  // Fixtures: two Markdown documents in Shared by Author (Guide with two
  // revisions, Other), and a diagram.
  const create = async (title, kind, text) =>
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
  const guide = await create("Guide", "doc", "# Guide\n");
  const firstRevision = guide.headRevisionId;
  await saved(author, guide.id, "# Guide\n\nSecond revision.\n");
  const other = await create("Other", "doc", "# Other\n");
  const diagram = await create(
    "Diagram",
    "diagram",
    'diagram: "1"\nnodes:\n  - id: a\nedges: []\n',
  );
  assert.equal((await row(guide.id)).visibility, "shared");

  const PNG = png();
  let first;
  await t.test(
    "an author stages an image: 201 StagedAsset and the document ETag",
    async () => {
      const before = await counts();
      const d = await row(guide.id);
      const response = await upload(author, guide.id);
      assert.equal(response.status, 201, response.body);
      assert.equal(response.headers["cache-control"], "no-store");
      assert.equal(response.headers.etag, await etagOf(guide.id));
      assert.equal((await row(guide.id)).version, d.version);
      validateManagedModel("StagedAsset", response.json);
      first = response.json;
      assert.match(first.id, UUID);
      assert.deepEqual(first, {
        id: first.id,
        documentId: guide.id,
        expectedRevisionId: d.head_revision_id,
        contentType: "image/png",
        byteLength: PNG.length,
        contentHash: `sha256:${sha(PNG)}`,
        createdAt: first.createdAt,
        expiresAt: new Date(
          Date.parse(first.createdAt) + STAGED_IMAGE_TTL_MS,
        ).toISOString(),
        status: "validated",
      });
      assert.equal(STAGED_IMAGE_TTL_MS, DAY_MS);
      assert.ok(Math.abs(Date.parse(first.createdAt) - Date.now()) < 60000);
      // One asset row, its exact bytes, the staging row and the audit row.
      const object = (
        await db.query(
          "SELECT object_key,content_hash,byte_length::int AS n,content_type,status FROM asset_objects WHERE id=$1",
          [first.id],
        )
      ).rows[0];
      assert.match(object.object_key, /^image\/[0-9a-f-]{36}$/);
      assert.deepEqual(
        { ...object, object_key: null },
        {
          object_key: null,
          content_hash: first.contentHash,
          n: PNG.length,
          content_type: "image/png",
          status: "validated",
        },
      );
      const bytes = (
        await db.query("SELECT bytes FROM asset_bytes WHERE object_key=$1", [
          object.object_key,
        ])
      ).rows[0].bytes;
      assert.ok(bytes.equals(PNG));
      assert.deepEqual(
        (
          await db.query(
            "SELECT document_id,subject_id,expected_revision_id,expires_at-created_at=interval '24 hours' AS day FROM asset_uploads WHERE asset_id=$1",
            [first.id],
          )
        ).rows,
        [
          {
            document_id: guide.id,
            subject_id: author.actor.id,
            expected_revision_id: d.head_revision_id,
            day: true,
          },
        ],
      );
      const audit = (
        await db.query(
          "SELECT actor_id,resource_id,details FROM audit WHERE action='asset.write'",
        )
      ).rows;
      assert.equal(audit.length, 1);
      assert.equal(audit[0].actor_id, author.actor.id);
      assert.equal(audit[0].resource_id, guide.id);
      assert.equal(audit[0].details.assetId, first.id);
      const after = await counts();
      assert.deepEqual(
        [after.objects, after.bytes, after.uploads, after.audit],
        [
          before.objects + 1,
          before.bytes + 1,
          before.uploads + 1,
          before.audit + 1,
        ],
      );
      assert.equal(after.revisions, before.revisions);
      assert.deepEqual(after.heads, before.heads);

      // The uploader previews the staged image, and since DG-157 (owner
      // decision 9) so does another writer, from the document's Media; a
      // reader and a non-member do not.
      assertImage(await get(author, assetPath(first.id)), PNG, "image/png");
      assertImage(await get(owner, assetPath(first.id)), PNG, "image/png");
      const unknown = await get(author, assetPath(randomUUID()));
      assertError(unknown, 404, "not-found");
      for (const who of [reader, stranger])
        assertSameRefusal(await get(who, assetPath(first.id)), unknown);
    },
  );

  await t.test(
    "a reader, a non-member and an unknown document get one 404; nothing is written",
    async () => {
      const before = await counts();
      const refusals = [
        await upload(reader, guide.id),
        await upload(stranger, guide.id),
        await upload(author, randomUUID()),
      ];
      assertError(refusals[0], 404, "not-found");
      for (const response of refusals.slice(1))
        assertSameRefusal(response, refusals[0]);
      // Authorized before the body is read: a body a writer gets 422 for
      // (an unsafe SVG) is the reader's same 404, never parsed or validated.
      const unsafe = { file: UNSAFE_SVG, contentType: "image/svg+xml" };
      assertError(
        await upload(author, guide.id, unsafe),
        422,
        "validation-failed",
      );
      for (const who of [reader, stranger])
        assertSameRefusal(await upload(who, guide.id, unsafe), refusals[0]);
      assert.deepEqual(await counts(), before);
    },
  );

  await t.test(
    "refusals write nothing: 413, 400, 422, 403, 428, 412, 409",
    async () => {
      const before = await counts();
      // Oversize: a declared length over the route limit, a chunked body
      // past it, and an image over 16 MiB inside the limit.
      assertError(
        await call(port, `/api/v1/documents/${guide.id}/assets`, {
          method: "POST",
          headers: {
            ...unsafeHeaders(author),
            "If-Match": await etagOf(guide.id),
            "Content-Type": "multipart/form-data; boundary=x",
            "Content-Length": String(MAX_UPLOAD_BODY_BYTES + 1),
          },
        }),
        413,
        "request-too-large",
      );
      const big = uploadForm({
        expectedRevisionId: (await row(guide.id)).head_revision_id,
        contentType: "image/png",
        file: Buffer.concat([PNG, Buffer.alloc(MAX_UPLOAD_BODY_BYTES)]),
      });
      assert.ok(big.body.length > MAX_UPLOAD_BODY_BYTES);
      const pieces = [];
      for (let at = 0; at < big.body.length; at += 1 << 20)
        pieces.push(big.body.subarray(at, at + (1 << 20)));
      assertError(
        await call(port, `/api/v1/documents/${guide.id}/assets`, {
          method: "POST",
          headers: {
            ...unsafeHeaders(author),
            "If-Match": await etagOf(guide.id),
            "Content-Type": big.contentType,
            "Transfer-Encoding": "chunked",
          },
          chunks: pieces,
        }),
        413,
        "request-too-large",
      );
      // The effective cap is the smaller of 16 MiB and the closure limit a
      // save checks (12,000,000 bytes): an image no save could link is 413.
      const cap = Math.min(
        DEFAULT_MAX_IMAGE_BYTES,
        FACTS_LIMITS.maxClosureBytes,
      );
      assert.equal(cap, 12000000);
      for (const size of [16 << 20, cap + 1]) {
        const tooLarge = Buffer.concat([PNG_SIGNATURE, Buffer.alloc(size - 8)]);
        const tooLargeCheck = validateImageUpload({
          bytes: tooLarge,
          declaredType: "image/png",
          maxBytes: cap,
        });
        assert.equal(tooLargeCheck.status, 413);
        const largeResponse = await upload(author, guide.id, {
          file: tooLarge,
        });
        assertError(largeResponse, 413, "request-too-large");
        assert.equal(largeResponse.json.error, tooLargeCheck.message);
      }

      // The declared type: outside the four, or with parameters, is 400.
      for (const contentType of ["image/gif", "image/png; charset=utf-8", ""]) {
        const response = await upload(author, guide.id, { contentType });
        assertError(response, 400, "invalid-request");
      }
      // The content: not the declared type, not an image, an unsafe SVG.
      for (const [file, contentType] of [
        [PNG, "image/jpeg"],
        [Buffer.from("<!doctype html><p>hello</p>"), "image/png"],
        [UNSAFE_SVG, "image/svg+xml"],
      ]) {
        const expected = validateImageUpload({
          bytes: file,
          declaredType: contentType,
        });
        assert.equal(expected.ok, false);
        assert.equal(expected.status, 422);
        const response = await upload(author, guide.id, { file, contentType });
        assertError(response, 422, "validation-failed");
        assert.equal(response.json.error, expected.message);
      }
      assert.equal(
        validateImageUpload({ bytes: PNG, declaredType: "image/jpeg" }).reason,
        "type-mismatch",
      );

      // The multipart shape: an unknown part, a missing part.
      const extra = multipart([
        { name: "expectedRevisionId", value: guide.headRevisionId },
        { name: "contentType", value: "image/png" },
        { name: "file", filename: "a.png", value: PNG },
        { name: "note", value: "x" },
      ]);
      assertError(
        await upload(author, guide.id, { form: extra }),
        400,
        "invalid-request",
      );
      const missing = multipart([
        { name: "contentType", value: "image/png" },
        { name: "file", filename: "a.png", value: PNG },
      ]);
      assertError(
        await upload(author, guide.id, { form: missing }),
        400,
        "invalid-request",
      );

      // CSRF and Origin.
      for (const headers of [
        { Origin: "https://evil.example" },
        { Origin: undefined },
        { "X-CSRF-Token": undefined },
        { "X-CSRF-Token": owner.csrf },
      ])
        assertError(
          await upload(author, guide.id, { headers }),
          403,
          "csrf-invalid",
        );
      // No session at all.
      assertError(
        await upload(author, guide.id, { headers: { Cookie: undefined } }),
        401,
        "authentication-required",
      );

      // Preconditions: none (428), a stale ETag (412), a stale head (409).
      assertError(
        await upload(author, guide.id, { headers: { "If-Match": undefined } }),
        428,
        "precondition-required",
      );
      const d = await row(guide.id);
      assertError(
        await upload(author, guide.id, {
          headers: {
            "If-Match": aggregateEtag({
              tenantId,
              kind: "document",
              id: guide.id,
              version: String(Number(d.version) - 1),
            }),
          },
        }),
        412,
        "precondition-failed",
      );
      assert.notEqual(firstRevision, d.head_revision_id);
      assertError(
        await upload(author, guide.id, { expectedRevisionId: firstRevision }),
        409,
        "conflict",
      );
      // Only a Markdown document takes images.
      assertError(await upload(author, diagram.id), 400, "invalid-request");
      assert.deepEqual(await counts(), before);
    },
  );

  let linkedRevision;
  await t.test(
    "a save links a staged image; a reader reads the exact bytes and headers",
    async () => {
      linkedRevision = await saved(
        author,
        guide.id,
        `# Guide\n\n${image(first.id)}\n`,
      );
      assert.deepEqual(await links(linkedRevision), [first.id]);
      assert.equal(
        (
          await db.query("SELECT valid FROM revisions WHERE id=$1", [
            linkedRevision,
          ])
        ).rows[0].valid,
        true,
      );
      // The folder owner reads the unpublished head that links the image.
      const read = await get(owner, assetPath(first.id));
      assertImage(read, PNG, "image/png");
      // No 304: a matching If-None-Match still gets the bytes.
      assertImage(
        await get(owner, assetPath(first.id), {
          "If-None-Match": read.headers.etag,
        }),
        PNG,
        "image/png",
      );
      assertImage(
        await get(owner, `${assetPath(first.id)}?revisionId=${linkedRevision}`),
        PNG,
        "image/png",
      );
      // A non-reader (a stranger; a folder reader of an unpublished
      // revision) gets exactly the 404 of an unknown id.
      const unknown = await get(reader, assetPath(randomUUID()));
      assertError(unknown, 404, "not-found");
      for (const response of [
        await get(stranger, assetPath(first.id)),
        await get(reader, assetPath(first.id)),
        await get(
          reader,
          `${assetPath(first.id)}?revisionId=${linkedRevision}`,
        ),
        await get(
          stranger,
          `${assetPath(first.id)}?revisionId=${linkedRevision}`,
        ),
        await get(owner, `${assetPath(first.id)}?revisionId=${firstRevision}`),
        await get(owner, `${assetPath(first.id)}?revisionId=${randomUUID()}`),
      ])
        assertSameRefusal(response, unknown);
      // The query: one canonical revisionId, nothing else.
      for (const query of [
        "revisionId=not-a-uuid",
        `revisionId=${linkedRevision.toUpperCase()}`,
        `revisionId=${linkedRevision}&revisionId=${linkedRevision}`,
        `revisionId=${linkedRevision}&x=1`,
        "x=1",
        "revisionId=",
      ])
        assertError(
          await get(owner, `${assetPath(first.id)}?${query}`),
          400,
          "invalid-request",
        );
      assertError(
        await get(
          owner,
          `/api/v1/publications/${randomUUID()}/assets/${first.id}/content?revisionId=${linkedRevision}`,
        ),
        400,
        "invalid-request",
      );
      assertError(
        await get(null, assetPath(first.id)),
        401,
        "authentication-required",
      );
      assertError(
        await get(reader, "/api/v1/assets/not-a-uuid/content"),
        400,
        "invalid-request",
      );
    },
  );

  await t.test("a client's assetIds on a document save stay 400", async () => {
    const before = await counts();
    assertError(
      await saveHttp(author, guide.id, `# Guide\n\n${image(first.id)}\n`, {
        assetIds: [first.id],
      }),
      400,
      "invalid-request",
    );
    assert.deepEqual(await counts(), before);
  });

  await t.test(
    "another document's image, someone else's staging, an expired staging and an unknown id: one diagnostic",
    async () => {
      const otherImage = await staged(author, other.id, { file: png(1) });
      const ownerImage = await staged(owner, guide.id, { file: png(2) });
      // Since DG-157 an upload is filed in the Media, and a save accepts any
      // Media picture: someone else's staging is refused once the Media no
      // longer holds it (managed-document-media-save.test.mjs: when it does).
      await db.query("DELETE FROM document_media_items WHERE asset_id=$1", [
        ownerImage,
      ]);
      // An expired staging of Author's for this very document, written
      // directly (the table refuses UPDATE, so it is inserted already past).
      const expired = randomUUID();
      const bytes = png(3);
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
      const diagnostics = [],
        responses = [];
      const ids = [otherImage, ownerImage, expired, randomUUID()];
      for (const id of ids) {
        const text = `# Guide\n\n${image(id)}\n`;
        let caught;
        await assert.rejects(
          content.save({
            actor: author.actor,
            documentId: guide.id,
            input: {
              expectedRevisionId: (await row(guide.id)).head_revision_id,
              yaml: text,
              schemaVersion: "1",
              summary: "Save",
            },
            ifMatch: await etagOf(guide.id),
            requestId: randomUUID(),
          }),
          (error) => {
            caught = error;
            return error.code === "invalid-content";
          },
        );
        assert.equal(caught.diagnostics.length, 1);
        const [d] = caught.diagnostics;
        assert.equal(text.slice(d.range[0], d.range[1]), `asset:${id}`);
        diagnostics.push(d);
        responses.push(await saveHttp(author, guide.id, text));
      }
      assert.deepEqual(diagnostics[0], {
        severity: "error",
        stage: "dependency",
        code: "ref-missing",
        // DG-331: the message quotes the image as written and names the finder call.
        message: `The Markdown image "asset:${ids[0]}": ${IMAGE_MESSAGES.missing} To find one you may use, use find with kind=image.`,
        range: diagnostics[0].range,
      });
      // Every id stands at the same place: whole diagnostics are identical once the id the
      // author wrote is masked.
      const masked = (d, i) => JSON.stringify(d).replaceAll(ids[i], "<id>");
      for (const i of [1, 2, 3])
        assert.equal(masked(diagnostics[i], i), masked(diagnostics[0], 0));
      assertError(responses[0], 422, "validation-failed");
      for (const response of responses.slice(1))
        assertSameRefusal(response, responses[0]);
      assert.deepEqual(await counts(), before);
      // Owner, who staged one of them, may link it to the same document.
      const ownerSave = await saved(
        owner,
        guide.id,
        `# Guide\n\n${image(first.id)}\n\n${image(ownerImage)}\n`,
      );
      assert.deepEqual(await links(ownerSave), [first.id, ownerImage].sort());
      linkedRevision = ownerSave;
    },
  );

  let proposal, publication, second;
  await t.test(
    "a reviewer reads through the proposal route, a publication reader through the publication route",
    async () => {
      // A proposal submits a revision its author wrote: the head is Owner's
      // (the last subtest), so Author saves the image once more first.
      const head = await saved(
        author,
        guide.id,
        `# Guide\n\nTo publish.\n\n${image(first.id)}\n`,
      );
      assert.deepEqual(await links(head), [first.id]);
      const submitted = await postJson(author, "/api/v1/proposals", {
        targetDocumentId: guide.id,
        submittedDocumentId: guide.id,
        submittedRevisionId: head,
        expectedPublicationId: null,
        summary: "Publish the guide.",
      });
      assert.equal(submitted.status, 201, submitted.body);
      proposal = submitted.json;
      const proposalPath = (id, p = proposal.id) =>
        `/api/v1/proposals/${p}/assets/${id}/content`;
      assertImage(await get(owner, proposalPath(first.id)), PNG, "image/png");
      const unknownProposal = await get(
        owner,
        proposalPath(first.id, randomUUID()),
      );
      assertError(unknownProposal, 404, "not-found");
      for (const response of [
        await get(stranger, proposalPath(first.id)),
        await get(reader, proposalPath(first.id)),
        await get(owner, proposalPath(randomUUID())),
        await get(owner, proposalPath(other.id)),
      ])
        assertSameRefusal(response, unknownProposal);

      const current = await get(owner, `/api/v1/proposals/${proposal.id}`);
      assert.equal(current.status, 200, current.body);
      const approved = await postJson(
        owner,
        `/api/v1/proposals/${proposal.id}/approve`,
        {
          expectedPublicationId: null,
          submittedRevisionId: head,
          comment: "Approved.",
        },
        { "If-Match": current.headers.etag, "Idempotency-Key": randomUUID() },
      );
      assert.equal(approved.status, 201, approved.body);
      publication = approved.json;
      assert.equal(publication.revisionId, head);

      // A later image is linked to the head, not to the publication.
      second = await staged(author, guide.id, {
        file: SAFE_SVG,
        contentType: "image/svg+xml",
      });
      const later = await saved(
        author,
        guide.id,
        `# Guide\n\n${image(first.id)}\n\n${image(second)}\n`,
      );
      assert.deepEqual(await links(later), [first.id, second].sort());
      assertImage(
        await get(owner, assetPath(second)),
        SAFE_SVG,
        "image/svg+xml",
      );
      // The client names the revision it shows: the head, or an older revision
      // linking the image that the reader may read (DG-139 step 6).
      assertImage(
        await get(author, `${assetPath(first.id)}?revisionId=${later}`),
        PNG,
        "image/png",
      );
      for (const revisionId of [head, linkedRevision])
        assertImage(
          await get(owner, `${assetPath(first.id)}?revisionId=${revisionId}`),
          PNG,
          "image/png",
        );

      // A folder reader who never copied the document: the head (unpublished)
      // links the image too, so the read falls back to the newest
      // publication linking it; a named revision is decided exactly.
      const readerPath = (query = "") => `${assetPath(first.id)}${query}`;
      assertImage(await get(reader2, readerPath()), PNG, "image/png");
      assertImage(
        await get(reader2, readerPath(`?revisionId=${publication.revisionId}`)),
        PNG,
        "image/png",
      );
      const unknownRead = await get(reader2, assetPath(randomUUID()));
      for (const response of [
        await get(reader2, readerPath(`?revisionId=${later}`)),
        // An older revision that is neither the head nor published: a reader
        // without history.read gets the uniform refusal.
        await get(reader2, readerPath(`?revisionId=${linkedRevision}`)),
        await get(reader2, assetPath(second)),
        await get(
          reader2,
          `${assetPath(second)}?revisionId=${publication.revisionId}`,
        ),
      ])
        assertSameRefusal(response, unknownRead);

      const publicationPath = (id, p = publication.id) =>
        `/api/v1/publications/${p}/assets/${id}/content`;
      assertImage(
        await get(reader, publicationPath(first.id)),
        PNG,
        "image/png",
      );
      const unknownImage = await get(reader, publicationPath(randomUUID()));
      assertError(unknownImage, 404, "not-found");
      for (const response of [
        await get(reader, publicationPath(second)),
        await get(stranger, publicationPath(first.id)),
        await get(reader, publicationPath(first.id, randomUUID())),
      ])
        assertSameRefusal(response, unknownImage);
    },
  );

  await t.test("a copy and a restore keep their images", async () => {
    const copied = await postJson(reader, "/api/v1/copies", {
      sourcePublicationId: publication.id,
    });
    assert.equal(copied.status, 201, copied.body);
    const copy = await row(copied.json.documentId);
    assert.equal(copy.visibility, "private");
    const published = await links(publication.revisionId);
    assert.ok(published.includes(first.id));
    assert.deepEqual(await links(copy.head_revision_id), published);
    // The copy's owner saves it again with the same image: still linked.
    const resaved = await saved(
      reader,
      copied.json.documentId,
      `# My guide\n\n${image(first.id)}\n`,
    );
    assert.deepEqual(await links(resaved), [first.id]);

    // Restore: a save without images, then the revision with both.
    const withBoth = (await row(guide.id)).head_revision_id;
    const plain = await saved(author, guide.id, "# Guide\n\nNo images.\n");
    assert.deepEqual(await links(plain), []);
    const restored = await postJson(
      author,
      `/api/v1/documents/${guide.id}/restore`,
      { revisionId: withBoth, expectedRevisionId: plain, summary: "Restore" },
      { "If-Match": await etagOf(guide.id) },
    );
    assert.equal(restored.status, 201, restored.body);
    const head = (await row(guide.id)).head_revision_id;
    assert.notEqual(head, withBoth);
    assert.deepEqual(await links(head), await links(withBoth));
    assert.deepEqual(await links(head), [first.id, second].sort());
    assertImage(await get(owner, assetPath(second)), SAFE_SVG, "image/svg+xml");
    // The copy's owner reads the image through the copy's revision.
    assertImage(
      await get(reader, `${assetPath(first.id)}?revisionId=${resaved}`),
      PNG,
      "image/png",
    );
    assertImage(await get(reader, assetPath(first.id)), PNG, "image/png");

    // DG-139 review: images only an earlier revision links, re-added by someone who did not
    // stage them, are checked and linked; a made-up id beside them stays the one diagnostic
    // (it is looked up with the others in one statement, never checked on its own).
    const cleared = await saved(owner, guide.id, "# Guide\n\nNo images.\n");
    assert.deepEqual(await links(cleared), []);
    const madeUp = randomUUID();
    const mixed = `# Guide\n\n${image(first.id)}\n\n${image(madeUp)}\n\n${image(second)}\n`;
    let caught;
    await assert.rejects(
      content.save({
        actor: owner.actor,
        documentId: guide.id,
        input: {
          expectedRevisionId: cleared,
          yaml: mixed,
          schemaVersion: "1",
          summary: "Save",
        },
        ifMatch: await etagOf(guide.id),
        requestId: randomUUID(),
      }),
      (error) => {
        caught = error;
        return error.code === "invalid-content";
      },
    );
    assert.deepEqual(
      caught.diagnostics.map((d) => [
        d.code,
        mixed.slice(d.range[0], d.range[1]),
      ]),
      [["ref-missing", `asset:${madeUp}`]],
    );
    const relinked = await saved(
      owner,
      guide.id,
      `# Guide\n\n${image(first.id)}\n\n${image(second)}\n`,
    );
    assert.deepEqual(await links(relinked), [first.id, second].sort());
  });

  await t.test(
    "a read costs the same however many copies link the image; infrastructure failures are not 404",
    async () => {
      const settings = normalizeFactsConfig({ tenantId });
      const loads = [];
      let failure = null;
      const counting = createAssetServices({
        store,
        tenantId,
        clock: Date.now,
        byteStore: createDatabaseByteStore({ store }),
        factsLoader: {
          load(tx, request) {
            loads.push(request.action);
            if (failure) throw failure;
            return createFactsLoader(settings).load(tx, request);
          },
        },
      });
      const read = async (who) => {
        loads.length = 0;
        const image = await counting.content({
          actor: who.actor,
          assetId: first.id,
          scope: { type: "revision" },
        });
        const parts = [];
        for await (const part of image.body) parts.push(part);
        assert.ok(Buffer.concat(parts).equals(PNG));
        return loads.length;
      };
      const before = await read(reader2);
      assert.ok(before <= 2, `${before} facts loads`);
      for (const who of [reader, reader, owner]) {
        const copied = await postJson(who, "/api/v1/copies", {
          sourcePublicationId: publication.id,
        });
        assert.equal(copied.status, 201, copied.body);
      }
      assert.ok(
        (
          await db.query(
            "SELECT count(DISTINCT r.document_id)::int AS n FROM revision_assets a JOIN revisions r ON r.id=a.revision_id WHERE a.asset_id=$1",
            [first.id],
          )
        ).rows[0].n >= 5,
      );
      assert.equal(await read(reader2), before);
      assertImage(await get(reader2, assetPath(first.id)), PNG, "image/png");
      // DG-151: a read takes one of the person's read slots after the
      // decision and frees it when its body ends; past the limit it waits.
      const limited = createAssetServices({
        store,
        tenantId,
        clock: Date.now,
        byteStore: createDatabaseByteStore({ store }),
        readSlots: createReadSlots({ perPerson: 1 }),
      });
      const readOf = () =>
        limited.content({
          actor: reader2.actor,
          assetId: first.id,
          scope: { type: "revision" },
        });
      const holding = await readOf();
      let second = null;
      const waiting = readOf().then((image) => (second = image));
      await new Promise((resolve) => setTimeout(resolve, 50));
      assert.equal(second, null, "the second read waits for the slot");
      const parts = [];
      for await (const part of holding.body) parts.push(part);
      assert.ok(Buffer.concat(parts).equals(PNG));
      await waiting;
      parts.length = 0;
      for await (const part of second.body) parts.push(part);
      assert.ok(Buffer.concat(parts).equals(PNG));
      // A database or Node failure, an infrastructure StoreError and a fact
      // failure are rethrown, never the 404 of a refusal: on the read through
      // a revision (Second reader) and on the uploader's staging (Author, who
      // staged the image). The store maps a raw 57014 or 55P03 to its
      // retryable error with the original as the cause (store-errors.mjs).
      const failures = () => [
        Object.assign(new Error("canceling statement"), { code: "57014" }),
        Object.assign(new Error("lock timeout"), { code: "55P03" }),
        new StoreError("policy-unavailable"),
        new StoreError("read-budget-exceeded"),
        new StoreError("transaction-retry-required"),
        new StoreError("capacity-exceeded"),
        new StoreError("store-unavailable"),
      ];
      // Every case is checked, then all wrong answers are reported at once.
      const wrong = [];
      for (const [who, action] of [
        [reader2, "history.read"],
        [author, "document.write"],
      ])
        for (const error of failures()) {
          failure = error;
          loads.length = 0;
          let thrown = null;
          try {
            await counting.content({
              actor: who.actor,
              assetId: first.id,
              scope: { type: "revision" },
            });
          } catch (caught) {
            thrown = caught;
          }
          const rethrown =
            error instanceof StoreError
              ? thrown === error
              : thrown?.code === "transaction-retry-required" &&
                thrown.cause === error;
          if (!rethrown || loads[0] !== action)
            wrong.push(
              `${action} ${error.code}: ${thrown?.code ?? "no error"} after ${loads.join(",")}`,
            );
        }
      failure = null;
      assert.deepEqual(wrong, []);
    },
  );

  await t.test(
    "an upload past the configured closure limit is 413 at once",
    async () => {
      const big = noisePng(40, 40);
      assert.ok(big.length < 16 << 20);
      // One byte past the cap.
      const limits = { ...FACTS_LIMITS, maxClosureBytes: big.length - 1 };
      const small = createAssetServices({
        store,
        tenantId,
        clock: Date.now,
        limits,
        byteStore: createDatabaseByteStore({ store }),
      });
      const before = await counts();
      assert.equal(
        validateImageUpload({ bytes: big, declaredType: "image/png" }).ok,
        true,
      );
      await assert.rejects(
        small.upload({
          actor: author.actor,
          documentId: guide.id,
          expectedRevisionId: (await row(guide.id)).head_revision_id,
          declaredType: "image/png",
          bytes: big,
          ifMatch: await etagOf(guide.id),
          requestId: randomUUID(),
        }),
        (error) =>
          error.code === "invalid-upload" &&
          error.upload.status === 413 &&
          error.upload.code === "request-too-large",
      );
      assert.deepEqual(await counts(), before);
    },
  );

  await t.test(
    "a copy of a document whose images pass half the closure limit copies, saves and serves them",
    async () => {
      const big = await create("Big", "doc", "# Big\n");
      const files = [noisePng(1000, 800), noisePng(1000, 800)];
      const total = files[0].length + files[1].length;
      assert.ok(
        total > FACTS_LIMITS.maxClosureBytes / 2 &&
          total < FACTS_LIMITS.maxClosureBytes - 100000,
      );
      const ids = [];
      for (const file of files)
        ids.push(await staged(author, big.id, { file }));
      const text = `# Big\n\n${image(ids[0])}\n\n${image(ids[1])}\n`;
      const head = await saved(author, big.id, text);
      assert.deepEqual(await links(head), [...ids].sort());
      const submitted = await postJson(author, "/api/v1/proposals", {
        targetDocumentId: big.id,
        submittedDocumentId: big.id,
        submittedRevisionId: head,
        expectedPublicationId: null,
        summary: "Publish.",
      });
      assert.equal(submitted.status, 201, submitted.body);
      const current = await get(
        owner,
        `/api/v1/proposals/${submitted.json.id}`,
      );
      const approved = await postJson(
        owner,
        `/api/v1/proposals/${submitted.json.id}/approve`,
        {
          expectedPublicationId: null,
          submittedRevisionId: head,
          comment: "Approved.",
        },
        { "If-Match": current.headers.etag, "Idempotency-Key": randomUUID() },
      );
      assert.equal(approved.status, 201, approved.body);
      const copied = await postJson(reader, "/api/v1/copies", {
        sourcePublicationId: approved.json.id,
      });
      assert.equal(copied.status, 201, copied.body);
      const copyId = copied.json.documentId;
      assert.deepEqual(
        await links((await row(copyId)).head_revision_id),
        [...ids].sort(),
      );
      const resaved = await saved(reader, copyId, `# My copy\n\n${text}`);
      assert.deepEqual(await links(resaved), [...ids].sort());
      for (const [i, id] of ids.entries()) {
        const response = await get(
          reader,
          `${assetPath(id)}?revisionId=${resaved}`,
        );
        assert.equal(response.status, 200, response.body);
        assert.ok(response.bytes.equals(files[i]));
      }
    },
  );

  await t.test(
    "the bytes table checks length and hash; both tables refuse UPDATE and DELETE",
    async () => {
      const bytes = png(9);
      const insertObject = async (hash, length) => {
        const objectKey = `image/${randomUUID()}`;
        await db.query(
          "INSERT INTO asset_objects(id,object_key,content_hash,byte_length,content_type,status) VALUES($1,$2,$3,$4,'image/png','validated')",
          [randomUUID(), objectKey, hash, length],
        );
        return objectKey;
      };
      const wrongHash = await insertObject(
        `sha256:${sha(png(8))}`,
        bytes.length,
      );
      const wrongLength = await insertObject(
        `sha256:${sha(bytes)}`,
        bytes.length + 1,
      );
      for (const objectKey of [wrongHash, wrongLength, `image/${randomUUID()}`])
        await assert.rejects(
          db.query("INSERT INTO asset_bytes(object_key,bytes) VALUES($1,$2)", [
            objectKey,
            bytes,
          ]),
          (error) => ["23514", "23503"].includes(error.code),
        );
      await assert.rejects(
        db.query("INSERT INTO asset_bytes(object_key,bytes) VALUES($1,$2)", [
          wrongHash,
          bytes,
        ]),
        { code: "23514", message: "asset bytes mismatch" },
      );
      await assert.rejects(
        db.query("INSERT INTO asset_bytes(object_key,bytes) VALUES($1,$2)", [
          wrongLength,
          bytes,
        ]),
        { code: "23514", message: "asset bytes mismatch" },
      );
      for (const sql of [
        "UPDATE asset_bytes SET bytes=bytes",
        "DELETE FROM asset_bytes",
        "UPDATE asset_uploads SET expires_at=created_at+interval '1 hour'",
        "DELETE FROM asset_uploads",
      ])
        await assert.rejects(db.query(sql), {
          code: "23514",
          message: "immutable record",
        });
      assert.ok(
        (await db.query("SELECT count(*)::int AS n FROM asset_uploads")).rows[0]
          .n >= 4,
      );
    },
  );
});
