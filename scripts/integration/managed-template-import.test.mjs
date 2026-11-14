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
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { MAX_UPLOAD_BODY_BYTES } from "../../server/managed/routes/table.mjs";
import { parseTemplate } from "../../server/managed/story-template.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { configInput, tenantId } from "../tests/helpers/identity-harness.mjs";
import { deck, zip } from "../tests/helpers/presentation-deck.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";

/**
 * DG-222-C: importing a PowerPoint template as a draft brand template on PostgreSQL, through the
 * real managed server and composition: `POST /api/v1/folders/{folderId}/template-imports`. A
 * contributor imports a deck built in the test into a folder they may write: 201 with the new
 * `story-template` document and the import report, one revision holding the draft
 * manifest, nothing published, the create audited. A folder the caller may only read is refused
 * as `POST /api/v1/documents` refuses it, a folder the caller cannot see is the unknown folder's
 * 404, and a Components folder refuses the kind (400); none of them writes anything. A body over
 * the upload cap is 413 and an archive past a reader bound is 413 `request-too-large`; a file
 * that is not a package is 422 `validation-failed`; a missing CSRF token is 403. None writes.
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
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-template-import-"));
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
            body: bytes.toString(),
            json: json && bytes.length ? JSON.parse(bytes) : undefined,
          });
        });
      },
    );
    // The server may answer (413, a refusal) before it has read the whole body.
    req.on("error", (error) =>
      error.code === "EPIPE" || error.code === "ECONNRESET"
        ? undefined
        : reject(error),
    );
    // A connection closed without any response fails the call instead of leaving it pending.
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
  assert.equal(response.headers["cache-control"], "no-store");
}

test("import a PowerPoint template as a draft brand template on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_template_import_${randomUUID().replaceAll("-", "")}`;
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
    stranger = await employee("Stranger");
  const restricted = (folderName, members) =>
    store.transaction(
      async (tx) => {
        const f = await tx.folders.create({
          audit: {
            actorId: owner.actor.id,
            action: "template-import.fixture",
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
  const writable = await restricted("Brand", [[author, "contributor"]]);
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
        createContentServices({ ...config, ...compatibility }),
      createReviewServices: (config) =>
        createReviewServices({ ...config, ...compatibility }),
    },
  });
  t.after(() => composed.close());
  assert.deepEqual(Object.keys(composed.dependencies.templateImports), [
    "authorize",
    "importTemplate",
  ]);
  const settings = { store, tenantId, clock: Date.now, administratorEvidence };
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

  const counts = async () =>
    (
      await db.query(
        "SELECT (SELECT count(*)::int FROM documents) AS documents,(SELECT count(*)::int FROM revisions) AS revisions,(SELECT count(*)::int FROM publications) AS publications,(SELECT count(*)::int FROM audit) AS audit",
      )
    ).rows[0];
  const headers = (who, extra = {}) => ({
    Cookie: `__Host-atlas_session=${who.token}`,
    Origin: ORIGIN,
    "X-CSRF-Token": who.csrf,
    ...extra,
  });
  const upload = (who, folderId, file, { title = "Brand", extra } = {}) => {
    const form = multipart([
      { name: "title", value: title },
      {
        name: "file",
        filename: "brand.potx",
        type: "application/octet-stream",
        value: file,
      },
    ]);
    return call(port, `/api/v1/folders/${folderId}/template-imports`, {
      method: "POST",
      headers: headers(who, { "Content-Type": form.contentType, ...extra }),
      body: form.body,
    });
  };

  // A folder the caller may write: 201, an unpublished story-template draft.
  const before = await counts();
  const created = await upload(author, writable.id, deck(), {
    title: "Imported Brand",
  });
  assert.equal(created.status, 201, created.body);
  assert.deepEqual(Object.keys(created.json), ["document", "report"]);
  const document = created.json.document;
  assert.equal(document.kind, "story-template");
  assert.equal(document.folderId, writable.id);
  assert.equal(document.title, "Imported Brand");
  assert.ok(created.headers.etag);
  const { report } = created.json;
  assert.deepEqual(
    report.layouts.map((l) => [l.name, l.suggested]),
    [
      ["Dark Title, Subtitle and Content", "title-content"],
      ["Quote", "quote"],
    ],
  );
  assert.ok(
    report.notImported.some(
      (n) => n.reason === "grouped shape" && n.label === "quote marks",
    ),
  );
  assert.equal(report.notImportedOmitted, 0);
  assert.equal(report.theme.roles.accent, "accent1");
  assert.ok(report.pieces.every((p) => !("data" in p)));
  const row = (
    await db.query(
      "SELECT d.kind,d.visibility,d.head_revision_id,convert_from(r.source_bytes,'UTF8') AS text,r.schema_version FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1",
      [document.id],
    )
  ).rows[0];
  assert.equal(row.kind, "story-template");
  assert.equal(row.visibility, "shared");
  assert.equal(row.schema_version, "1");
  const draft = parseTemplate(row.text);
  assert.deepEqual(draft.diagnostics, []);
  assert.equal(draft.manifest.template, "imported-brand");
  assert.equal(
    (
      await db.query(
        "SELECT count(*)::int AS n FROM audit WHERE action='document.create' AND resource_id=$1",
        [document.id],
      )
    ).rows[0].n,
    1,
  );
  const after = await counts();
  assert.equal(after.documents, before.documents + 1);
  assert.equal(after.revisions, before.revisions + 1);
  assert.equal(after.publications, before.publications, "nothing published");

  // A folder the caller may only read: refused as createDocument refuses it, nothing written.
  const settled = await counts();
  const asCreate = await call(port, "/api/v1/documents", {
    method: "POST",
    headers: headers(author, { "Content-Type": "application/json" }),
    body: JSON.stringify({
      folderId: readOnly.id,
      title: "Doc",
      kind: "doc",
      yaml: "# Doc\n",
      schemaVersion: "1",
      dependencySelections: [],
    }),
  });
  const forbidden = await upload(author, readOnly.id, deck());
  assertError(forbidden, asCreate.status, asCreate.json.code);
  assert.ok([403, 404].includes(forbidden.status), forbidden.body);
  // A folder the caller cannot see is the unknown folder's refusal.
  const hidden = await upload(stranger, writable.id, deck());
  const unknown = await upload(stranger, randomUUID(), deck());
  assertError(hidden, 404, "not-found");
  assertError(unknown, 404, "not-found");
  assert.deepEqual(await counts(), settled);

  // Oversize: a body declared over the upload cap (refused from its Content-Length before a
  // byte is read, as the document asset routes test it: a client still writing a refused body
  // may see the connection reset before the answer), then archives past a reader bound; a
  // non-package.
  const oversize = await call(
    port,
    `/api/v1/folders/${writable.id}/template-imports`,
    {
      method: "POST",
      headers: headers(author, {
        "Content-Type": "multipart/form-data; boundary=x",
        "Content-Length": String(MAX_UPLOAD_BODY_BYTES + 1),
      }),
    },
  );
  assertError(oversize, 413, "request-too-large");
  const bomb = zip([
    { name: "[Content_Types].xml", data: "<Types/>" },
    { name: "ppt/bomb.xml", data: Buffer.alloc(4 * 1024 * 1024) },
  ]);
  assertError(
    await upload(author, writable.id, bomb),
    413,
    "request-too-large",
  );
  const crowded = zip(
    Array.from({ length: 2001 }, (_, i) => ({ name: `e${i}`, data: "x" })),
  );
  assertError(
    await upload(author, writable.id, crowded),
    413,
    "request-too-large",
  );
  const notPackage = await upload(
    author,
    writable.id,
    Buffer.from("plain text, not a presentation"),
  );
  assertError(notPackage, 422, "validation-failed");
  assert.match(notPackage.json.error, /not-a-package/);
  // CSRF is required.
  assertError(
    await upload(author, writable.id, deck(), {
      extra: { "X-CSRF-Token": opaque() },
    }),
    403,
    "csrf-invalid",
  );
  assert.deepEqual(await counts(), settled);

  // DG-297: the former Components folder is an ordinary Personal folder and
  // takes every kind, so a brand template imports into it like anywhere else.
  const intoFormerComponents = await upload(
    author,
    personal["personal-components"],
    deck(),
  );
  assert.equal(intoFormerComponents.status, 201, intoFormerComponents.body);
  assert.equal(intoFormerComponents.json.document.kind, "story-template");
  assert.equal(
    intoFormerComponents.json.document.folderId,
    personal["personal-components"],
  );
  assert.equal((await counts()).documents, settled.documents + 1);
});
