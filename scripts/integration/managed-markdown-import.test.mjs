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
import {
  OKF_FIXTURE,
  filesOf,
  zipOf,
} from "../tests/helpers/markdown-import-zip.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";
import {
  assertStoredWithIds,
  headingIds,
} from "../tests/helpers/stored-heading-ids.mjs";

/**
 * DG-201: importing a Markdown folder (an OKF-shaped bundle zipped by the test) on PostgreSQL,
 * through the real managed server and composition: `POST /api/v1/folders/{folderId}/markdown-
 * imports`. A preview writes nothing; an apply mirrors the archive's folders, creates one `doc`
 * per Markdown file (index.md, log.md and the PDF skipped), rewrites links between imported files
 * to `ws/<id>` with the final ids, keeps front matter and `{#id}` anchors byte-identical, makes
 * the file with broken front matter a private draft, and records one receipt per document. A
 * second identical import writes nothing; a changed file appends exactly one revision; an edit
 * in Atlas is flagged `changedInAtlas`; a document trashed in Atlas is never recreated. A reader
 * is refused 403, a stranger 404, a stale digest 412; none of them writes.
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
const UUID_RE = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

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
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-markdown-import-"));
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

test("import a Markdown folder on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_markdown_import_${randomUUID().replaceAll("-", "")}`;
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
    author = await employee("Author"),
    reader = await employee("Reader"),
    stranger = await employee("Stranger");
  const target = await store.transaction(
    async (tx) => {
      const f = await tx.folders.create({
        audit: {
          actorId: owner.actor.id,
          action: "markdown-import.fixture",
          requestId: randomUUID(),
        },
        name: "Knowledge",
        // Every folder-owner grant names a folder owner.
        ownerIds: [owner.actor.id, author.actor.id],
        accessMode: "restricted",
      });
      for (const [who, role] of [
        [owner, "folder-owner"],
        [author, "folder-owner"],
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
  assert.deepEqual(Object.keys(composed.dependencies.markdownImports), [
    "authorize",
    "preview",
    "apply",
  ]);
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

  const counts = async () =>
    (
      await db.query(
        "SELECT (SELECT count(*)::int FROM folders) AS folders,(SELECT count(*)::int FROM documents) AS documents,(SELECT count(*)::int FROM revisions) AS revisions,(SELECT count(*)::int FROM audit) AS audit",
      )
    ).rows[0];
  const headers = (who, extra = {}) => ({
    Cookie: `__Host-atlas_session=${who.token}`,
    Origin: ORIGIN,
    "X-CSRF-Token": who.csrf,
    ...extra,
  });
  const fixtureFiles = filesOf(OKF_FIXTURE);
  const upload = (
    who,
    folderId,
    {
      mode = "preview",
      digest,
      files = fixtureFiles,
      otherFiles,
      archive = zipOf(files),
    } = {},
  ) => {
    const form = multipart([
      { name: "mode", value: mode },
      ...(digest !== undefined
        ? [{ name: "expectedPlanDigest", value: digest }]
        : []),
      ...(otherFiles !== undefined
        ? [{ name: "otherFiles", value: JSON.stringify(otherFiles) }]
        : []),
      {
        name: "file",
        filename: "okf.zip",
        type: "application/zip",
        value: archive,
      },
    ]);
    return call(port, `/api/v1/folders/${folderId}/markdown-imports`, {
      method: "POST",
      headers: headers(who, { "Content-Type": form.contentType }),
      body: form.body,
    });
  };
  const run = async (who, options = {}) => {
    const preview = await upload(who, target.id, options);
    assert.equal(preview.status, 200, preview.body);
    const applied = await upload(who, target.id, {
      ...options,
      mode: "apply",
      digest: preview.json.planDigest,
    });
    assert.equal(applied.status, 200, applied.body);
    return { preview: preview.json, applied: applied.json };
  };
  const item = (plan, path) => plan.items.find((i) => i.path === path);

  // Refusals first: a reader 403, a stranger 404, an unknown folder 404; none writes.
  const empty = await counts();
  assertError(await upload(reader, target.id), 403, "forbidden");
  assertError(await upload(stranger, target.id), 404, "not-found");
  assertError(await upload(author, randomUUID()), 404, "not-found");
  assertError(
    await upload(author, target.id, { mode: "apply" }),
    400,
    "invalid-request",
  );
  assertError(
    await upload(author, target.id, { archive: Buffer.from("# not a zip\n") }),
    422,
    "validation-failed",
  );
  assertError(
    await upload(author, target.id, { otherFiles: ["../escape.pdf"] }),
    400,
    "invalid-request",
  );

  // Preview: the plan, nothing written.
  const preview = await upload(author, target.id);
  assert.equal(preview.status, 200, preview.body);
  assert.deepEqual(preview.json.summary, {
    new: 4,
    updated: 0,
    unchanged: 0,
    skipped: 6,
    linksToFix: 4,
    needsFixing: 1,
    foldersToCreate: 5,
  });
  assert.deepEqual(preview.json.folders, [
    { path: "Research", action: "create" },
    { path: "Roadmap", action: "create" },
    { path: "Research/RS-01-x", action: "create" },
    { path: "Roadmap/DG-01-y", action: "create" },
    { path: "Research/RS-01-x/notes", action: "create" },
  ]);
  const reasons = Object.fromEntries(
    preview.json.items
      .filter((i) => i.action === "skip")
      .map((i) => [i.path, i.reason]),
  );
  assert.deepEqual(reasons, {
    "Research/RS-01-x/log.md": "generated-log",
    "Research/RS-01-x/sources/paper.pdf": "not-markdown",
    "Research/index.md": "generated-index",
    "Roadmap/index.md": "generated-index",
    "index.md": "generated-index",
    "log.md": "generated-log",
  });
  const broken = item(preview.json, "Roadmap/DG-01-y/broken.md");
  assert.equal(broken.visibility, "private-draft");
  assert.equal(broken.needsFixing, true);
  const topicPlan = item(preview.json, "Research/RS-01-x/topic.md");
  assert.equal(topicPlan.title, "RS-01 Example topic");
  assert.equal(topicPlan.visibility, "shared");
  assert.deepEqual(topicPlan.linksToFix, [
    { target: "sources/paper.pdf", line: 12 },
    { target: "sources/figure.png", line: 25 },
    { target: "../RS-02-missing/topic.md", line: 28 },
  ]);
  assert.deepEqual(await counts(), empty, "a preview writes nothing");

  // A digest that is not the current plan's: 412, nothing written.
  assertError(
    await upload(author, target.id, {
      mode: "apply",
      digest: `sha256:${"0".repeat(64)}`,
    }),
    412,
    "precondition-failed",
  );
  assert.deepEqual(await counts(), empty);

  // Apply.
  const applied = await upload(author, target.id, {
    mode: "apply",
    digest: preview.json.planDigest,
  });
  assert.equal(applied.status, 200, applied.body);
  assert.equal(applied.json.planDigest, preview.json.planDigest);
  const results = Object.fromEntries(
    applied.json.results.map((r) => [r.path, r]),
  );
  for (const path of [
    "Research/RS-01-x/topic.md",
    "Research/RS-01-x/notes/n.md",
    "Roadmap/DG-01-y/item.md",
    "Roadmap/DG-01-y/broken.md",
  ]) {
    assert.equal(results[path].result, "created", path);
    assert.match(results[path].documentId, new RegExp(`^${UUID_RE}$`));
  }
  assert.equal(results["index.md"].result, "skipped");
  const after = await counts();
  assert.equal(after.folders, empty.folders + 5);
  assert.equal(after.documents, empty.documents + 4);
  assert.equal(after.revisions, empty.revisions + 4);

  // The folder tree mirrors the archive, owned by the importer.
  const tree = (
    await db.query(
      `WITH RECURSIVE t AS (
         SELECT id, name::text AS path FROM folders WHERE parent_id=$1
         UNION ALL SELECT f.id, t.path||'/'||f.name FROM folders f JOIN t ON f.parent_id=t.id)
       SELECT path, id FROM t ORDER BY path`,
      [target.id],
    )
  ).rows;
  assert.deepEqual(
    tree.map((r) => r.path),
    [
      "Research",
      "Research/RS-01-x",
      "Research/RS-01-x/notes",
      "Roadmap",
      "Roadmap/DG-01-y",
    ],
  );
  const folderOf = Object.fromEntries(tree.map((r) => [r.path, r.id]));
  const doc = async (id) =>
    (
      await db.query(
        "SELECT d.folder_id,d.title,d.visibility,d.kind,d.head_revision_id,d.version,r.valid,r.revision_kind,convert_from(r.source_bytes,'UTF8') AS text FROM documents d JOIN revisions r ON r.id=d.head_revision_id WHERE d.id=$1",
        [id],
      )
    ).rows[0];
  const ids = Object.fromEntries(
    Object.entries(results)
      .filter(([, r]) => r.documentId)
      .map(([p, r]) => [p, r.documentId]),
  );
  const topic = await doc(ids["Research/RS-01-x/topic.md"]);
  assert.equal(topic.folder_id, folderOf["Research/RS-01-x"]);
  assert.equal(topic.kind, "doc");
  assert.equal(topic.visibility, "shared");
  assert.equal(topic.valid, true);
  assert.equal(topic.revision_kind, "import");
  assert.equal(topic.title, "RS-01 Example topic");
  // Links between imported files name the final ids; DG-317: every heading without an id gets
  // one (`# Citations`); everything else is byte-identical.
  const source = fixtureFiles
    .find((f) => f.name === "Research/RS-01-x/topic.md")
    .data.toString("utf8");
  const itemId = ids["Roadmap/DG-01-y/item.md"],
    noteId = ids["Research/RS-01-x/notes/n.md"];
  assert.match(topic.text, /^# Citations \{#s-[a-z0-9]{3,8}\}$/m);
  assertStoredWithIds(
    topic.text,
    source
      .replace(
        "(../../Roadmap/DG-01-y/item.md#scope)",
        `(ws/${itemId}#section:scope)`,
      )
      .replace('(notes/n.md "The note")', `(ws/${noteId} "The note")`)
      .replace(
        "[ref]: ../../Roadmap/DG-01-y/item.md\n",
        `[ref]: ws/${itemId}\n`,
      ),
  );
  const front = source.slice(0, source.indexOf("\n---\n", 4) + 5);
  assert.ok(topic.text.startsWith(front), "front matter byte-identical");
  assert.ok(topic.text.includes("# Example topic {#overview}\n"));
  assert.ok(topic.text.includes("## Findings {#findings}\n"));
  const itemDoc = await doc(itemId);
  assert.match(itemDoc.text, /^# Example item \{#s-[a-z0-9]{3,8}\}$/m);
  assert.ok(itemDoc.text.includes("## Scope {#scope}\n"));
  assert.ok(
    itemDoc.text.includes(
      `[RS-01](ws/${ids["Research/RS-01-x/topic.md"]}#section:findings)`,
    ),
  );
  assert.ok(itemDoc.text.includes(`[its note](ws/${noteId})`));
  const note = await doc(noteId);
  assert.equal(note.folder_id, folderOf["Research/RS-01-x/notes"]);
  assert.ok(note.text.includes("[log](../log.md)"), "a skipped file stays");
  // Broken front matter: the importer's private draft, kept as uploaded.
  const brokenDoc = await doc(ids["Roadmap/DG-01-y/broken.md"]);
  assert.equal(brokenDoc.visibility, "private");
  assert.equal(brokenDoc.valid, false);
  assert.equal(brokenDoc.revision_kind, "import");
  assert.ok(brokenDoc.text.includes(`See [the item](ws/${itemId}).`));
  assert.match(brokenDoc.text, /^# Broken item \{#s-[a-z0-9]{3,8}\}$/m);
  // One receipt per document, keyed by the target folder and the path; no text in it.
  const receipts = (
    await db.query(
      "SELECT resource_id, details FROM audit WHERE action='import.markdown' ORDER BY details->>'importKey'",
    )
  ).rows;
  assert.deepEqual(
    receipts.map((r) => [r.details.importKey, r.resource_id]),
    Object.entries(ids)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([p, id]) => [p, id]),
  );
  for (const r of receipts) {
    assert.equal(r.details.folderId, target.id);
    assert.ok(!JSON.stringify(r.details).includes("Example"));
  }

  // The same upload again: all unchanged, nothing written (DG-317: compared with the ids the
  // documents were stored with).
  const settled = await counts();
  const again = await run(author);
  assert.deepEqual(again.preview.summary, {
    new: 0,
    updated: 0,
    unchanged: 4,
    skipped: 6,
    linksToFix: 4,
    needsFixing: 0,
    foldersToCreate: 0,
  });
  assert.ok(again.applied.results.every((r) => r.result !== "created"));
  assert.deepEqual(await counts(), settled);

  // One changed file: exactly one new revision on its document.
  const changed = fixtureFiles.map((f) =>
    f.name === "Roadmap/DG-01-y/item.md"
      ? {
          name: f.name,
          data: Buffer.from(`${f.data.toString("utf8")}\nOne more line.\n`),
        }
      : f,
  );
  const second = await run(author, { files: changed });
  assert.equal(second.preview.summary.updated, 1);
  assert.equal(second.preview.summary.unchanged, 3);
  assert.equal(
    item(second.preview, "Roadmap/DG-01-y/item.md").documentId,
    itemId,
  );
  const updated = second.applied.results.find(
    (r) => r.path === "Roadmap/DG-01-y/item.md",
  );
  assert.equal(updated.result, "updated");
  const afterSecond = await counts();
  assert.equal(afterSecond.revisions, settled.revisions + 1);
  assert.equal(afterSecond.documents, settled.documents);
  const itemNow = await doc(itemId);
  assert.equal(itemNow.head_revision_id, updated.revisionId);
  assert.equal(itemNow.revision_kind, "import");
  assert.ok(itemNow.text.endsWith("One more line.\n"));
  // DG-317: the update gives every heading back the id it had, so comments stay on it.
  assert.deepEqual(headingIds(itemNow.text), headingIds(itemDoc.text));

  // An edit in Atlas: the next plan flags it and updates over it.
  const current = await call(port, `/api/v1/documents/${noteId}`, {
    headers: { Cookie: `__Host-atlas_session=${owner.token}` },
  });
  assert.equal(current.status, 200, current.body);
  const edited = note.text.replace("Back to", "Edited in Atlas. Back to");
  const body = JSON.stringify({
    expectedRevisionId: current.json.headRevisionId,
    yaml: edited,
    schemaVersion: "1",
    summary: "Edit.",
  });
  const saved = await call(port, `/api/v1/documents/${noteId}/revisions`, {
    method: "POST",
    headers: headers(owner, {
      "Content-Type": "application/json",
      "If-Match": current.headers.etag,
    }),
    body,
  });
  assert.equal(saved.status, 201, saved.body);
  const flagged = await upload(author, target.id, { files: changed });
  assert.equal(flagged.status, 200, flagged.body);
  const notePlan = item(flagged.json, "Research/RS-01-x/notes/n.md");
  assert.equal(notePlan.action, "update");
  assert.equal(notePlan.changedInAtlas, true);
  assert.equal(
    item(flagged.json, "Roadmap/DG-01-y/item.md").changedInAtlas,
    false,
  );

  // Trashed in Atlas: skipped, never recreated, the rest still imported.
  const topicNow = await call(
    port,
    `/api/v1/documents/${ids["Research/RS-01-x/topic.md"]}`,
    { headers: { Cookie: `__Host-atlas_session=${author.token}` } },
  );
  const trashed = await call(
    port,
    `/api/v1/documents/${ids["Research/RS-01-x/topic.md"]}`,
    {
      method: "DELETE",
      headers: headers(author, { "If-Match": topicNow.headers.etag }),
    },
  );
  assert.ok([200, 204].includes(trashed.status), trashed.body);
  const beforeTrashRun = await counts();
  const third = await run(author, { files: changed });
  const topicItem = item(third.preview, "Research/RS-01-x/topic.md");
  assert.equal(topicItem.action, "skip");
  assert.equal(topicItem.reason, "trashed-in-atlas");
  assert.equal(
    third.applied.results.find((r) => r.path === "Research/RS-01-x/topic.md")
      .result,
    "skipped",
  );
  // The trashed file is no longer a link target: the item's link to it stays as uploaded.
  const itemAfter = await doc(itemId);
  assert.ok(
    itemAfter.text.includes(
      "[RS-01](../../Research/RS-01-x/topic.md#findings)",
    ),
  );
  const afterTrashRun = await counts();
  assert.equal(afterTrashRun.documents, beforeTrashRun.documents);
  assert.equal(
    (
      await db.query(
        "SELECT count(*)::int AS n FROM documents WHERE title='RS-01 Example topic'",
      )
    ).rows[0].n,
    1,
  );
  // Note (edited in Atlas) and item (its link reverted) each got exactly one new revision.
  assert.equal(afterTrashRun.revisions, beforeTrashRun.revisions + 2);

  // DG-610: an off-brand file writes one document.brand-off row with its document, shared or a
  // private draft; an update writes one only when it changes the mode, a repeat none.
  const OFF_FILE = "Brand/off.md",
    DRAFT_FILE = "Brand/draft.md",
    ON_FILE = "Brand/on.md";
  const branded = {
    [OFF_FILE]: "---\nbrand: off\n---\n\n# Off brand\n",
    [DRAFT_FILE]:
      "---\nbrand: off\n---\n\n# Draft\n\n::::columns\n\nNever closed.\n",
    [ON_FILE]: "# On brand\n",
  };
  const entriesOf = (byName) =>
    Object.entries(byName).map(([name, text]) => ({
      name,
      data: Buffer.from(text, "utf8"),
    }));
  const brandRows = async () =>
    (
      await db.query(
        "SELECT a.actor_id,a.resource_id,a.details,d.head_revision_id AS head FROM audit a JOIN documents d ON d.id=a.resource_id WHERE a.action='document.brand-off'",
      )
    ).rows;
  assert.deepEqual(await brandRows(), []);
  const broughtIn = await run(author, { files: entriesOf(branded) });
  const plannedAs = (path) => item(broughtIn.preview, path).visibility;
  assert.equal(plannedAs(OFF_FILE), "shared");
  assert.equal(plannedAs(DRAFT_FILE), "private-draft");
  const idOf = (path) =>
    broughtIn.applied.results.find((r) => r.path === path).documentId;
  const first = await brandRows();
  assert.deepEqual(
    first.map((r) => r.resource_id).sort(),
    [idOf(OFF_FILE), idOf(DRAFT_FILE)].sort(),
  );
  for (const row of first) {
    assert.equal(row.actor_id, author.actor.id);
    assert.deepEqual(row.details, { revisionId: row.head });
  }
  const settledBrand = await counts();
  await run(author, { files: entriesOf(branded) });
  assert.deepEqual(await counts(), settledBrand);
  // On brand until now: this version is the switch. The other off-brand file only changes.
  await run(author, {
    files: entriesOf({
      ...branded,
      [OFF_FILE]: `${branded[OFF_FILE]}\nOne more line.\n`,
      [ON_FILE]: `---\nbrand: off\n---\n\n${branded[ON_FILE]}`,
    }),
  });
  const then = await brandRows();
  assert.equal(then.length, 3);
  assert.equal(then.filter((r) => r.resource_id === idOf(ON_FILE)).length, 1);
});
