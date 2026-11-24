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
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { configInput, tenantId } from "../tests/helpers/identity-harness.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";
import {
  FAKE_CONVERT_PICTURE as PICTURE,
  startFakeConvertService,
} from "../tests/helpers/fake-convert-service.mjs";

/**
 * DG-388 milestone 4: a PDF or Office file imported as a private draft on PostgreSQL, through
 * the real managed server and composition and a fake convert service (protocol v1, node:http on
 * 127.0.0.1): `GET /api/v1/file-import-service` and `POST /api/v1/folders/{folderId}/
 * file-imports`. An import creates one private `doc` with one revision of kind `import` whose
 * text is the engine's Markdown cleaned by convert-import.mjs (page numbers left out, a
 * directive-looking line escaped, the picture as `asset:<id>`, heading ids, the imported-from
 * front matter), stores each picture as a validated asset the revision links, files it in the
 * draft's Media as "Picture 1", audits `document.create`, and answers the report once. The
 * source file is kept as its own asset and `document_import_sources` row (RS-34 D2): its owner
 * downloads the exact bytes from `GET /api/v1/documents/{documentId}/import-source`; a folder
 * reader, a stranger and an unknown document get the same 404, no image route answers it, no
 * revision links it, and a save cannot name it as a picture. A type Atlas does not import is 415 before the service is asked;
 * a file whose bytes are not its type 422; a busy service 429 with Retry-After 30; an encrypted
 * file 422 `convert-encrypted`; a reader 403 and a stranger 404 before the upload is read; none
 * of them writes. Without a convert service the availability read says so and the import is
 * 503 `convert-unavailable` without Retry-After.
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
const CONVERT_TOKEN = `convert-${"t".repeat(40)}`;

/** A PDF as far as the protocol checks: its first bytes, and a marker no stored row may hold. */
const SOURCE_MARKER = `source-${randomUUID()}`;
const PDF = Buffer.from(`%PDF-1.7\n% ${SOURCE_MARKER}\n%%EOF\n`);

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
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-file-import-"));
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
    let responded = false;
    const req = request(
      { host: "127.0.0.1", port, path, method, headers, agent: false },
      (res) => {
        responded = true;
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
    req.on("error", (error) =>
      error.code === "EPIPE" || error.code === "ECONNRESET"
        ? undefined
        : reject(error),
    );
    req.on("close", () => {
      if (!responded)
        reject(new Error(`${method} ${path}: closed without a response`));
    });
    req.end(body);
  });
}

function assertError(response, status, code) {
  assert.equal(response.status, status, response.body);
  assert.deepEqual(Object.keys(response.json), ["error", "code", "requestId"]);
  assert.equal(response.json.code, code);
}

test("import a PDF as a private draft through a convert service, on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_file_import_${randomUUID().replaceAll("-", "")}`;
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
    reader = await employee("Reader"),
    stranger = await employee("Stranger");
  const target = await store.transaction(
    async (tx) => {
      const f = await tx.folders.create({
        audit: {
          actorId: owner.actor.id,
          action: "file-import.fixture",
          requestId: randomUUID(),
        },
        name: "Reports",
        ownerIds: [owner.actor.id],
        accessMode: "restricted",
      });
      for (const [who, role] of [
        [owner, "folder-owner"],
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
    groupObjectId: randomUUID(),
  });
  const compatibility = {
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
  };
  const convert = await startFakeConvertService({ token: CONVERT_TOKEN });
  t.after(() => convert.close());
  async function compose(convertService) {
    const composed = composeManagedServices({
      services: {
        store: null,
        identity: configInput,
        cursorKeys,
        ...(convertService ? { convertService } : {}),
      },
      seams: {
        store,
        oidcConfigurationFactory: async () => {
          throw new Error("no provider in this suite");
        },
        directory,
        administratorEvidence,
        createContentServices: (config) =>
          createContentServices({ ...config, ...compatibility }),
        createReviewServices: (config) =>
          createReviewServices({ ...config, ...compatibility }),
      },
    });
    t.after(() => composed.close());
    assert.deepEqual(Object.keys(composed.dependencies.fileImports), [
      "available",
      "authorize",
      "importFile",
      "source",
      // DG-388 milestone 5: the MCP import's jobs (managed-mcp-file-import.test.mjs).
      "start",
      "status",
      "idle",
    ]);
    return serve(t, {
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
  }
  const port = await compose({ url: convert.url, token: CONVERT_TOKEN });
  const bare = await compose(undefined);

  const counts = async () =>
    (
      await db.query(
        "SELECT (SELECT count(*)::int FROM documents) AS documents,(SELECT count(*)::int FROM revisions) AS revisions,(SELECT count(*)::int FROM asset_objects) AS assets,(SELECT count(*)::int FROM asset_bytes) AS bytes,(SELECT count(*)::int FROM document_media_items) AS media,(SELECT count(*)::int FROM document_import_sources) AS sources,(SELECT count(*)::int FROM audit) AS audit",
      )
    ).rows[0];
  const headers = (who, extra = {}) => ({
    Cookie: `__Host-atlas_session=${who.token}`,
    Origin: ORIGIN,
    "X-CSRF-Token": who.csrf,
    ...extra,
  });
  const upload = (
    who,
    {
      at = port,
      folderId = target.id,
      fileName = "Q3 review.pdf",
      bytes = PDF,
    } = {},
  ) => {
    const form = multipart([
      {
        name: "file",
        filename: fileName,
        type: "application/octet-stream",
        value: bytes,
      },
    ]);
    return call(at, `/api/v1/folders/${folderId}/file-imports`, {
      method: "POST",
      headers: headers(who, {
        "Content-Type": form.contentType,
        "Content-Length": String(form.body.length),
      }),
      body: form.body,
    });
  };

  // Whether this deployment imports files: any signed-in person may ask.
  const available = await call(port, "/api/v1/file-import-service", {
    headers: headers(reader),
  });
  assert.equal(available.status, 200, available.body);
  assert.deepEqual(available.json, { available: true });
  const none = await call(bare, "/api/v1/file-import-service", {
    headers: headers(owner),
  });
  assert.deepEqual(none.json, { available: false });
  assertError(
    await call(port, "/api/v1/file-import-service"),
    401,
    "authentication-required",
  );

  // Refusals before the service is asked write nothing.
  const before = await counts();
  assertError(await upload(reader), 403, "forbidden");
  assertError(await upload(stranger), 404, "not-found");
  assertError(
    await upload(owner, { folderId: randomUUID() }),
    404,
    "not-found",
  );
  assertError(
    await upload(owner, { fileName: "notes.txt" }),
    415,
    "unsupported-media-type",
  );
  // A name that says PDF over bytes that are not one: the request never leaves.
  assertError(
    await upload(owner, { bytes: Buffer.from("plain text, not a PDF") }),
    422,
    "validation-failed",
  );
  assert.equal(convert.requests.length, 0, "the service was never asked");
  // Without a convert service: the setup sentence, not retryable.
  const unconfigured = await upload(owner, { at: bare });
  assertError(unconfigured, 503, "convert-unavailable");
  assert.equal(unconfigured.headers["retry-after"], undefined);
  assert.match(unconfigured.json.error, /\.$/);
  // The service's own refusals.
  convert.mode = "busy";
  const busy = await upload(owner);
  assertError(busy, 429, "capacity-exceeded");
  assert.equal(busy.headers["retry-after"], "30");
  convert.mode = "encrypted";
  const encrypted = await upload(owner);
  assertError(encrypted, 422, "convert-encrypted");
  assert.equal(encrypted.headers["retry-after"], undefined);
  assert.deepEqual(await counts(), before, "no refusal wrote anything");
  assert.equal(convert.requests.length, 2);

  // The import.
  convert.mode = "ok";
  const imported = await upload(owner);
  assert.equal(imported.status, 201, imported.body);
  const sent = convert.requests.at(-1);
  assert.equal(sent.authorization, `Bearer ${CONVERT_TOKEN}`);
  assert.equal(sent.body.fileName, "Q3 review.pdf");
  assert.equal(sent.body.mediaType, "application/pdf");
  assert.equal(sent.body.sha256, sha(PDF));
  assert.equal(
    Buffer.from(sent.body.contentBase64, "base64").equals(PDF),
    true,
  );
  const { documentId, revisionId, title, report } = imported.json;
  assert.deepEqual(Object.keys(imported.json), [
    "documentId",
    "revisionId",
    "title",
    "report",
  ]);
  assert.equal(title, "Quarterly review");
  assert.deepEqual(report, {
    engine: { name: "fake-engine", version: "1.0.0" },
    sourceSha256: sha(PDF),
    pages: 3,
    tables: 1,
    figures: 1,
    uncertainPages: [2],
    headings: 2,
    furniture: { removed: 2, lines: ["1", "2"] },
    headingLevelsRebuilt: 0,
  });

  const after = await counts();
  assert.deepEqual(after, {
    documents: before.documents + 1,
    revisions: before.revisions + 1,
    assets: before.assets + 2,
    bytes: before.bytes + 2,
    media: before.media + 1,
    sources: before.sources + 1,
    audit: after.audit,
  });
  assert.ok(after.audit > before.audit);
  const doc = (
    await db.query(
      "SELECT folder_id, owner_id, title, kind, visibility, head_revision_id, publication_id FROM documents WHERE id=$1",
      [documentId],
    )
  ).rows[0];
  assert.deepEqual(doc, {
    folder_id: target.id,
    owner_id: owner.actor.id,
    title: "Quarterly review",
    kind: "doc",
    visibility: "private",
    head_revision_id: revisionId,
    publication_id: null,
  });
  const rev = (
    await db.query(
      "SELECT convert_from(source_bytes,'UTF8') AS text, revision_kind FROM revisions WHERE id=$1",
      [revisionId],
    )
  ).rows[0];
  assert.equal(rev.revision_kind, "import");
  const linked = (
    await db.query(
      "SELECT asset_id FROM revision_assets WHERE revision_id=$1",
      [revisionId],
    )
  ).rows.map((r) => r.asset_id);
  assert.equal(linked.length, 1);
  const assetId = linked[0];
  const text = rev.text;
  assert.match(
    text,
    new RegExp(
      `^---\\nimported-from: \\{ file: "Q3 review\\.pdf", sha256: "${sha(PDF)}", engine: "fake-engine", version: "1\\.0\\.0" \\}\\n---\\n\\n`,
    ),
  );
  assert.ok(text.includes(`![Revenue chart](asset:${assetId})`), text);
  assert.ok(!text.includes("picture:"), text);
  assert.ok(text.includes("\\::note is the file's text"), text);
  assert.doesNotMatch(text, /^[12]$/m, "page numbers left out");
  assert.match(text, /^# Quarterly review \{#s-[a-z0-9-]+\}$/m);
  assert.match(text, /^## Outlook \{#s-[a-z0-9-]+\}$/m);
  const audit = (
    await db.query(
      "SELECT action FROM audit WHERE resource_id=$1 ORDER BY created_at",
      [documentId],
    )
  ).rows.map((r) => r.action);
  assert.ok(audit.includes("document.create"), String(audit));

  // The picture is the draft's media and its bytes are served to its owner.
  const media = await call(port, `/api/v1/documents/${documentId}/media`, {
    headers: headers(owner),
  });
  assert.equal(media.status, 200, media.body);
  assert.deepEqual(
    media.json.items.map((item) => [item.name, item.assetId, item.contentType]),
    [["Picture 1", assetId, "image/png"]],
  );
  const bytes = await call(
    port,
    `/api/v1/assets/${assetId}/content?revisionId=${revisionId}`,
    { headers: headers(owner) },
  );
  assert.equal(bytes.status, 200, bytes.body);
  assert.ok(bytes.bytes.equals(PICTURE));
  // Private: the folder's reader does not see the draft.
  assert.equal(
    (
      await call(port, `/api/v1/documents/${documentId}/media`, {
        headers: headers(reader),
      })
    ).status,
    404,
  );

  // RS-34 D2: the source file is kept, as its own asset, beside the draft.
  const kept = (
    await db.query(
      "SELECT s.asset_id, s.file_name, s.media_type, s.created_by, a.content_type, a.content_hash, a.byte_length::int AS byte_length FROM document_import_sources s JOIN asset_objects a ON a.id = s.asset_id WHERE s.document_id=$1",
      [documentId],
    )
  ).rows;
  assert.equal(kept.length, 1);
  const sourceId = kept[0].asset_id;
  assert.deepEqual(
    { ...kept[0], asset_id: undefined },
    {
      asset_id: undefined,
      file_name: "Q3 review.pdf",
      media_type: "application/pdf",
      created_by: owner.actor.id,
      content_type: "application/pdf",
      content_hash: `sha256:${sha(PDF)}`,
      byte_length: PDF.length,
    },
  );
  // Its exact bytes are the one stored object holding the file, and nothing else holds them.
  const marker = Buffer.from(SOURCE_MARKER);
  const holding = (
    await db.query(
      "SELECT (SELECT array_agg(a.id) FROM asset_bytes b JOIN asset_objects a ON a.object_key=b.object_key WHERE position($1::bytea in b.bytes) > 0) AS assets,(SELECT count(*)::int FROM revisions WHERE position($1::bytea in source_bytes) > 0) AS revisions,(SELECT count(*)::int FROM audit WHERE details::text LIKE '%' || $2 || '%') AS audit",
      [marker, SOURCE_MARKER],
    )
  ).rows[0];
  assert.deepEqual(holding, { assets: [sourceId], revisions: 0, audit: 0 });
  // It is none of the draft's pictures: no revision links it and its Media does not hold it.
  const outside = (
    await db.query(
      "SELECT (SELECT count(*)::int FROM revision_assets WHERE asset_id=$1) AS links,(SELECT count(*)::int FROM document_media_items WHERE asset_id=$1) AS media,(SELECT count(*)::int FROM asset_uploads WHERE asset_id=$1) AS uploads",
      [sourceId],
    )
  ).rows[0];
  assert.deepEqual(outside, { links: 0, media: 0, uploads: 0 });

  // Its owner downloads the exact file, as an attachment named as uploaded.
  const sourcePath = (id) => `/api/v1/documents/${id}/import-source`;
  const downloaded = await call(port, sourcePath(documentId), {
    headers: headers(owner),
  });
  assert.equal(downloaded.status, 200, downloaded.body);
  assert.ok(downloaded.bytes.equals(PDF));
  assert.equal(downloaded.headers["content-type"], "application/pdf");
  assert.equal(downloaded.headers["content-length"], String(PDF.length));
  assert.equal(
    downloaded.headers["content-disposition"],
    "attachment; filename=\"Q3 review.pdf\"; filename*=UTF-8''Q3%20review.pdf",
  );
  assert.equal(downloaded.headers["x-content-type-options"], "nosniff");
  assert.equal(
    downloaded.headers["content-security-policy"],
    "default-src 'none'; sandbox",
  );
  assert.equal(downloaded.headers["cache-control"], "no-store");
  // Anyone who may not read the draft, an unknown document and a document that was not
  // imported get the same 404; without a session 401; a query 400.
  const refusals = [
    [reader, documentId],
    [stranger, documentId],
    [owner, randomUUID()],
  ];
  for (const [who, id] of refusals)
    assertError(
      await call(port, sourcePath(id), { headers: headers(who) }),
      404,
      "not-found",
    );
  assertError(
    await call(port, sourcePath(documentId)),
    401,
    "authentication-required",
  );
  assertError(
    await call(port, `${sourcePath(documentId)}?revisionId=${revisionId}`, {
      headers: headers(owner),
    }),
    400,
    "invalid-request",
  );
  // No image route answers it, for its owner either.
  for (const path of [
    `/api/v1/assets/${sourceId}/content`,
    `/api/v1/assets/${sourceId}/content?revisionId=${revisionId}`,
  ])
    assertError(
      await call(port, path, { headers: headers(owner) }),
      404,
      "not-found",
    );
  // A save cannot make it a picture of the draft: the save is kept as an invalid draft whose
  // reference is missing, and no revision links the file.
  const current = await call(port, `/api/v1/documents/${documentId}`, {
    headers: headers(owner),
  });
  assert.equal(current.status, 200, current.body);
  const payload = Buffer.from(
    JSON.stringify({
      expectedRevisionId: revisionId,
      yaml: `# Quarterly review\n\n![Source](asset:${sourceId})\n`,
      schemaVersion: "1",
      summary: "Save",
    }),
  );
  const named = await call(port, `/api/v1/documents/${documentId}/revisions`, {
    method: "POST",
    headers: headers(owner, {
      "Content-Type": "application/json",
      "Content-Length": String(payload.length),
      "If-Match": current.headers.etag,
    }),
    body: payload,
  });
  assert.equal(named.status, 201, named.body);
  const saved = JSON.parse(named.body);
  assert.equal(saved.valid, false);
  assert.deepEqual(
    saved.diagnostics.map(({ code }) => code),
    ["ref-missing"],
  );
  assert.equal(
    (
      await db.query(
        "SELECT count(*)::int AS n FROM revision_assets WHERE asset_id=$1",
        [sourceId],
      )
    ).rows[0].n,
    0,
  );
  // A document that was not imported has no source: the stored row is the draft's only.
  assert.equal(
    (
      await db.query(
        "SELECT count(*)::int AS n FROM document_import_sources WHERE asset_id=$1 AND document_id<>$2",
        [sourceId, documentId],
      )
    ).rows[0].n,
    0,
  );
  // The row is immutable.
  await assert.rejects(
    db.query(
      "UPDATE document_import_sources SET file_name='x.pdf' WHERE document_id=$1",
      [documentId],
    ),
  );
  await assert.rejects(
    db.query("DELETE FROM document_import_sources WHERE document_id=$1", [
      documentId,
    ]),
  );
});
