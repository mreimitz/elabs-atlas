import { personalFolders } from "./personal-folders.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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
import {
  AREA_CHILD_AUDIT_ACTIONS,
  PUBLIC_ROOT_AUDIT_ACTION,
  createFolderServices,
} from "../../server/managed/folder-services.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createDeletionServices } from "../../server/managed/deletion-services.mjs";
import { createImportServices } from "../../server/managed/import-services.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import {
  FRESH_MIGRATION,
  MIGRATION_FILES,
  prefixMigration,
  addFixtureAccessMarks,
  addFixtureFolderTrash,
  dropFixtureFolderTrash,
  addFixtureStarterDeliveries,
  dropFixtureStarterDeliveries,
  addFixtureDesignTables,
  addFixtureSubjectColumns,
  addFixtureTagTables,
  dropFixtureAccessMarks,
  addFixtureFolderGrantTime,
  dropFixtureDesignTables,
  dropFixtureFolderGrantTime,
  dropFixtureSubjectColumns,
  dropFixtureTagTables,
} from "./migration-expectations.mjs";
import { configInput, tenantId } from "../tests/helpers/identity-harness.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";

/**
 * The reference index on PostgreSQL (DG-143 step 1): migration 027 fills
 * `reference_edges` from every document's head and current publication pins,
 * and its deferred triggers keep the table equal to a recomputation from the
 * pins after every create, save, copy, restore, import, component
 * replacement and approval. A trashed source keeps its rows; a dry-run save
 * changes nothing.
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
const enc = (text) => new Uint8Array(Buffer.from(text, "utf8"));

/**
 * The index recomputed from the pins, independently of the table: one row per
 * (source, role, target) of every document's head revision pins and current
 * publication pins of kind 'diagram' or 'doc'. Trashed sources count too.
 */
const RECOMPUTED = `
SELECT d.id AS source_document_id, 'head' AS role, p.document_id AS target_document_id,
       min(p.kind) AS kind, d.head_revision_id AS revision_id, NULL::uuid AS publication_id
  FROM documents d JOIN revision_dependencies p ON p.revision_id = d.head_revision_id
 WHERE p.kind IN ('diagram', 'doc')
 GROUP BY d.id, p.document_id, d.head_revision_id
UNION ALL
SELECT d.id, 'publication', p.document_id, min(p.kind), NULL::uuid, d.publication_id
  FROM documents d JOIN publication_dependencies p ON p.publication_id = d.publication_id
 WHERE p.kind IN ('diagram', 'doc')
 GROUP BY d.id, p.document_id, d.publication_id`;
const STORED = `SELECT source_document_id, role, target_document_id, kind, revision_id, publication_id FROM reference_edges`;
const key = (r) =>
  [
    r.source_document_id,
    r.role,
    r.target_document_id,
    r.kind,
    r.revision_id ?? "-",
    r.publication_id ?? "-",
  ].join(" ");

async function serve(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-reference-edges-db-"));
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

test("the reference index on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_ref_edges_${randomUUID().replaceAll("-", "")}`;
  const fresh = `atlas_ref_edges_fresh_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  const prefixDirectory = await mkdtemp(
    join(tmpdir(), "atlas-reference-edges-migrations-"),
  );
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  t.after(async () => {
    await db.end();
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.query(`DROP DATABASE IF EXISTS ${fresh}`);
    await admin.end();
    await rm(prefixDirectory, { recursive: true, force: true });
  });

  // The database stops at schema 26 (before the index) through the real runner.
  const migrationsDirectory = new URL(
    "../../server/managed/migrations/",
    import.meta.url,
  );
  const BEFORE = MIGRATION_FILES.slice(0, 26);
  assert.equal(MIGRATION_FILES[26], "027-reference-edges.sql");
  for (const file of BEFORE)
    await writeFile(
      join(prefixDirectory, file),
      await readFile(new URL(file, migrationsDirectory)),
    );
  assert.deepEqual(
    await migrateManaged({
      connectionString: url.href,
      ssl: false,
      directory: prefixDirectory,
    }),
    prefixMigration(BEFORE),
  );

  assert.equal(
    (
      await db.query(
        "SELECT to_regclass('public.reference_edges') IS NULL AS absent",
      )
    ).rows[0].absent,
    true,
  );
  // Today's Personal provisioning gives the area a Documents folder (DG-180), whose slot the
  // schema-26 slot constraints refuse. The fixture widens exactly those two constraints with
  // migration 036's own statement; 036 re-creates them and skips the Documents folder that already
  // exists. (The Public area below is written as schema 26 made it.)
  const sections = (
    await readFile(
      new URL("036-documents-sections.sql", migrationsDirectory),
      "utf8",
    )
  ).match(/ALTER TABLE public\.folders\s[\s\S]*?;\n/);
  assert.ok(sections, "migration 036 widens the folder slot constraints");
  await db.query(sections[0]);
  // Today's services also read the DG-319 tag tables (see addFixtureTagTables).
  await addFixtureTagTables(db);
  // ...and the DG-325 design defaults (see addFixtureDesignTables).
  await addFixtureDesignTables(db);
  // ...read with the Design area's live folders (see addFixtureFolderTrash).
  await addFixtureFolderTrash(db);
  // ...and the release story design's delivery (see addFixtureStarterDeliveries).
  await addFixtureStarterDeliveries(db);
  // ...and the comment marker colour of each session's subject (see addFixtureSubjectColumns).
  await addFixtureSubjectColumns(db);
  // ...and the access mark an approval writes (see addFixtureAccessMarks).
  await addFixtureAccessMarks(db);
  // ...and the grant time a folder create writes (see addFixtureFolderGrantTime).
  await addFixtureFolderGrantTime(db);

  const now = Date.now();
  const adminGroup = randomUUID();
  const evidence = new Map();
  const actors = new Map();
  const credentials = new Map();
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
    bob = await employee("Bob"),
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
  const compatibility = {
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
  };
  const folders = createFolderServices({
    ...settings,
    directory,
    administratorEvidence,
  });
  const content = createContentServices({
    ...settings,
    administratorEvidence,
    ...compatibility,
  });
  // The fixture below is built at schema 26 with today's approval and trash, whose owner-inbox
  // hook (DG-143 step 3) reads reference_edges and writes notification_entries, both created by
  // migration 027. Until that migration runs, the hook's statements return no rows; nothing else
  // at schema 26 names either table. The running server refuses any schema but the current one.
  let beforeIndex = true;
  const INDEX_TABLES = /\b(reference_edges|notification_entries)\b/;
  const indexStore = {
    ...store,
    transaction: (fn, options) =>
      store.transaction(
        (tx) =>
          fn(
            beforeIndex
              ? {
                  ...tx,
                  query: (sql, values) =>
                    INDEX_TABLES.test(sql)
                      ? Promise.resolve({ rows: [], rowCount: 0 })
                      : tx.query(sql, values),
                }
              : tx,
          ),
        options,
      ),
  };
  const review = createReviewServices({
    ...settings,
    store: indexStore,
    administratorEvidence,
  });
  const deletion = createDeletionServices({
    ...settings,
    store: indexStore,
    administratorEvidence,
  });
  const imports = createImportServices({
    ...settings,
    administratorEvidence,
    ...compatibility,
    contentServices: content,
  });

  // The Public area is written with the repository calls the schema-26
  // provisioning made: today's provisioning also creates Public › Projects
  // (DG-260, migration 047), whose slot migration 036 re-creates its
  // constraints without, so that folder cannot exist before 036 runs.
  const publicFolders = await store.transaction(
    async (tx) => {
      const audit = (action, details) => ({
        actorId: erin.id,
        action,
        requestId: randomUUID(),
        details,
      });
      const ownerGrant = () => ({
        id: randomUUID(),
        role: "folder-owner",
        principal: { tenantId, type: "user", objectId: erin.objectId },
      });
      const root = (
        await tx.folders.createPublicRoot({
          ownerId: erin.id,
          grants: [
            ownerGrant(),
            {
              id: randomUUID(),
              role: "reader",
              principal: {
                tenantId,
                type: "everyone-signed-in",
                objectId: tenantId,
              },
            },
          ],
          tenantId,
          audit: audit(PUBLIC_ROOT_AUDIT_ACTION, {
            kind: "public-root",
            authority: "fixture",
          }),
        })
      ).value;
      const diagrams = (
        await tx.folders.createSlotChild({
          parentId: root.id,
          slot: "public-diagrams",
          name: "Diagrams",
          ownerId: erin.id,
          grants: [ownerGrant()],
          tenantId,
          audit: audit(AREA_CHILD_AUDIT_ACTIONS.create, {
            slot: "public-diagrams",
          }),
        })
      ).value;
      return { "public-diagrams": diagrams.id };
    },
    { policyMutation: true },
  );
  const bobPersonal = Object.fromEntries(
    Object.entries(
      (
        await personalFolders(folders, {
          actor: bob,
          requestId: randomUUID(),
        })
      ).children,
    ).map(([slot, f]) => [slot, f.id]),
  );
  const team = await store.transaction(
    async (tx) => {
      const f = await tx.folders.create({
        name: "Team",
        ownerIds: [alice.id],
        accessMode: "restricted",
        audit: { actorId: alice.id, action: "fixture", requestId: "r" },
      });
      for (const [actor, role] of [
        [alice, "folder-owner"],
        [bob, "contributor"],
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

  const row = async (id) =>
    (
      await db.query(
        "SELECT head_revision_id,publication_id,version,deleted_at FROM documents WHERE id=$1",
        [id],
      )
    ).rows[0];
  const etagOf = async (id) =>
    aggregateEtag({
      tenantId,
      kind: "document",
      id,
      version: (await row(id)).version,
    });
  const create = async (actor, title, kind, yaml, extra = {}) =>
    (
      await content.create({
        actor,
        input: {
          folderId: team.id,
          title,
          kind,
          yaml,
          schemaVersion: "1",
          dependencySelections: [],
          ...extra,
        },
        requestId: randomUUID(),
      })
    ).value;
  const saveInput = async (id, yaml, extra) => ({
    documentId: id,
    input: {
      expectedRevisionId: (await row(id)).head_revision_id,
      yaml,
      schemaVersion: "1",
      summary: "Save",
      ...extra,
    },
    ifMatch: await etagOf(id),
    requestId: randomUUID(),
  });
  const save = async (actor, id, yaml, extra = {}) =>
    content.save({ actor, ...(await saveInput(id, yaml, extra)) });
  /**
   * Publishes a document's head in place. Alice wrote every head published here, and only a
   * revision's author may submit it; as the folder owner she approves it too.
   */
  async function publishInPlace(id) {
    const head = (await row(id)).head_revision_id;
    const base = (
      await db.query(
        "SELECT review_base_publication_id FROM revisions WHERE id=$1",
        [head],
      )
    ).rows[0].review_base_publication_id;
    const proposal = await review.submit({
      actor: alice,
      input: {
        targetDocumentId: id,
        submittedDocumentId: id,
        submittedRevisionId: head,
        expectedPublicationId: base,
        summary: "Publish",
      },
      requestId: randomUUID(),
    });
    const current = await review.proposal({
      actor: alice,
      proposalId: proposal.id,
    });
    await review.approve({
      actor: alice,
      proposalId: proposal.id,
      input: {
        expectedPublicationId: base,
        submittedRevisionId: head,
        comment: "Approved.",
      },
      ifMatch: current.etag,
      idempotencyKey: randomUUID(),
      requestId: randomUUID(),
    });
    const published = (await row(id)).publication_id;
    assert.ok(published);
    assert.notEqual(published, base);
    return published;
  }

  /** The whole table equals the recomputation from the pins; returns its rows' keys. */
  async function assertExact(label) {
    const [stored, recomputed] = await Promise.all([
      db.query(STORED),
      db.query(RECOMPUTED),
    ]);
    const s = stored.rows.map(key).sort();
    const r = recomputed.rows.map(key).sort();
    assert.equal(new Set(r).size, r.length, `${label}: recomputation is a set`);
    assert.deepEqual(s, r, `${label}: reference_edges equals the pins`);
    return s;
  }
  /** One source's rows as [role, target, kind], sorted. */
  const edgesOf = async (id) =>
    (
      await db.query(
        "SELECT role,target_document_id,kind FROM reference_edges WHERE source_document_id=$1",
        [id],
      )
    ).rows
      .map((r) => [r.role, r.target_document_id, r.kind])
      .sort((a, b) => a.join().localeCompare(b.join()));
  const sorted = (rows) =>
    [...rows].sort((a, b) => a.join().localeCompare(b.join()));

  // Fixture at schema 26. Only pins of publications can be published, so the part, the map and
  // the guide are published first: a component; a diagram pinning its publication twice (head
  // and publication); two Markdown documents, one pinning the diagram and the other document; a
  // published document whose current publication pins the diagram while its head pins the
  // guide; and a trashed document.
  const part = await create(
    alice,
    "Part",
    "component",
    `diagram: "1"\ntitle: Part\ncomponent:\n  description: ""\nnodes:\n  - id: x\n`,
  );
  const partPublication = await publishInPlace(part.id);
  const partPin = (reference) => ({
    kind: "diagram",
    reference,
    source: { type: "publication", publicationId: partPublication },
  });
  const map = await create(
    alice,
    "Map",
    "diagram",
    `diagram: "1"\ntitle: Map\nnodes:\n  - id: a\n    ref: ws/components/part\n  - id: b\n    ref: ws/components/again\n`,
    {
      dependencySelections: [
        partPin("ws/components/part"),
        partPin("ws/components/again"),
      ],
    },
  );
  const mapPublication = await publishInPlace(map.id);
  const guide = await create(alice, "Guide", "doc", "# Guide\n\nBody.\n");
  await publishInPlace(guide.id);
  const notes = await create(
    alice,
    "Notes",
    "doc",
    `# Notes\n\n::diagram{ref=ws/${map.id}}\n\n::element{ref=ws/${map.id} node=a}\n\n::include{ref=ws/${guide.id}}\n`,
  );
  const notesFirst = notes.headRevisionId;
  const page = await create(
    alice,
    "Page",
    "doc",
    `# Page\n\n::diagram{ref=ws/${map.id}}\n`,
  );
  const pagePublication = await publishInPlace(page.id);
  await save(alice, page.id, `# Page\n\n::include{ref=ws/${guide.id}}\n`, {
    reviewBasePublicationId: pagePublication,
  });
  const trashed = await create(
    alice,
    "Trashed",
    "doc",
    `# Trashed\n\n::include{ref=ws/${guide.id}}\n`,
  );
  await deletion.deleteDocument({
    actor: alice,
    documentId: trashed.id,
    ifMatch: await etagOf(trashed.id),
    requestId: randomUUID(),
  });
  assert.ok((await row(trashed.id)).deleted_at);
  const partPins = async (table, column, id) =>
    (
      await db.query(
        `SELECT count(*)::int AS n FROM ${table} WHERE ${column}=$1 AND document_id=$2`,
        [id, part.id],
      )
    ).rows[0].n;
  assert.equal(
    await partPins("revision_dependencies", "revision_id", map.headRevisionId),
    2,
    "two head pins of the map name the part",
  );
  assert.equal(
    await partPins(
      "publication_dependencies",
      "publication_id",
      mapPublication,
    ),
    2,
    "two publication pins of the map name the part",
  );

  await t.test(
    "migration 027 fills the index from every head and current publication",
    async () => {
      await dropFixtureTagTables(db);
      await dropFixtureDesignTables(db);
      await dropFixtureFolderTrash(db);
      await dropFixtureStarterDeliveries(db);
      await dropFixtureSubjectColumns(db);
      await dropFixtureAccessMarks(db);
      await dropFixtureFolderGrantTime(db);
      assert.deepEqual(
        await migrateManaged({ connectionString: url.href, ssl: false }),
        prefixMigration(MIGRATION_FILES, 26),
      );
      beforeIndex = false;
      const rows = await assertExact("backfill");
      assert.equal(rows.length, 7);
      assert.deepEqual(
        sorted(
          (await db.query(STORED)).rows.map((r) => [
            r.source_document_id,
            r.role,
            r.target_document_id,
            r.kind,
          ]),
        ),
        sorted([
          [map.id, "head", part.id, "diagram"],
          [map.id, "publication", part.id, "diagram"],
          [notes.id, "head", map.id, "diagram"],
          [notes.id, "head", guide.id, "doc"],
          [page.id, "head", guide.id, "doc"],
          [page.id, "publication", map.id, "diagram"],
          [trashed.id, "head", guide.id, "doc"],
        ]),
      );
      const pageRows = (
        await db.query(
          "SELECT role,revision_id,publication_id FROM reference_edges WHERE source_document_id=$1 ORDER BY role",
          [page.id],
        )
      ).rows;
      assert.deepEqual(pageRows, [
        {
          role: "head",
          revision_id: (await row(page.id)).head_revision_id,
          publication_id: null,
        },
        {
          role: "publication",
          revision_id: null,
          publication_id: pagePublication,
        },
      ]);
      // Neither function is callable by PUBLIC.
      const executable = (
        await db.query(
          "SELECT has_function_privilege('public','public.refresh_reference_edges()','EXECUTE') AS refresh, has_function_privilege('public','public.reference_edges_of(uuid)','EXECUTE') AS derive, has_table_privilege('public','public.reference_edges','SELECT') AS readable",
        )
      ).rows[0];
      assert.deepEqual(executable, {
        refresh: false,
        derive: false,
        readable: false,
      });
    },
  );

  let added;
  await t.test("a create indexes the new document's pins", async () => {
    added = await create(
      alice,
      "Added",
      "doc",
      `# Added\n\n::diagram{ref=ws/${map.id}}\n`,
    );
    await assertExact("create");
    assert.deepEqual(await edgesOf(added.id), [["head", map.id, "diagram"]]);
  });

  await t.test("a save that drops a reference drops its row", async () => {
    await save(alice, notes.id, `# Notes\n\n::include{ref=ws/${guide.id}}\n`);
    await assertExact("save dropping");
    assert.deepEqual(await edgesOf(notes.id), [["head", guide.id, "doc"]]);
  });

  await t.test("a save that adds a reference adds its row", async () => {
    await save(
      alice,
      notes.id,
      `# Notes\n\n::include{ref=ws/${guide.id}}\n\n::include{ref=ws/${added.id}}\n\n::diagram{ref=ws/${map.id}}\n`,
    );
    await assertExact("save adding");
    assert.deepEqual(
      await edgesOf(notes.id),
      sorted([
        ["head", guide.id, "doc"],
        ["head", added.id, "doc"],
        ["head", map.id, "diagram"],
      ]),
    );
  });

  await t.test("a copy indexes the copy's pins", async () => {
    const copied = await content.copy({
      actor: bob,
      input: {
        sourcePublicationId: pagePublication,
        destinationFolderId: bobPersonal["personal-diagrams"],
      },
      destinationFolderId: bobPersonal["personal-diagrams"],
      requestId: randomUUID(),
    });
    await assertExact("copy");
    assert.deepEqual(await edgesOf(copied.value.documentId), [
      ["head", map.id, "diagram"],
    ]);
  });

  await t.test("a revision restore indexes the restored pins", async () => {
    await content.restoreRevision({
      actor: alice,
      documentId: notes.id,
      input: {
        revisionId: notesFirst,
        expectedRevisionId: (await row(notes.id)).head_revision_id,
        summary: "Restore",
      },
      ifMatch: await etagOf(notes.id),
      requestId: randomUUID(),
    });
    await assertExact("restore");
    assert.deepEqual(
      await edgesOf(notes.id),
      sorted([
        ["head", guide.id, "doc"],
        ["head", map.id, "diagram"],
      ]),
    );
  });

  await t.test("an import indexes the imported document's pins", async () => {
    const request = () => ({
      actor: alice,
      folderId: team.id,
      items: [
        {
          path: "documents/imported.md",
          bytes: enc(`# Imported\n\n::include{ref=ws/${guide.id}}\n`),
        },
      ],
      requestId: randomUUID(),
    });
    const preview = await imports.preview(request());
    const applied = await imports.apply({
      ...request(),
      expectedPlanDigest: preview.planDigest,
    });
    const [made] = applied.items;
    assert.equal(made.result, "created");
    await assertExact("import");
    assert.deepEqual(await edgesOf(made.documentId), [
      ["head", guide.id, "doc"],
    ]);
  });

  await t.test(
    "a component replacement indexes the consumer's new pin",
    async () => {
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
      const send = (who, method, path, body) => {
        const { token, csrf } = credentials.get(who.id);
        const text = body === undefined ? undefined : JSON.stringify(body);
        return call(port, path, {
          method,
          headers: {
            Cookie: `__Host-atlas_session=${token}`,
            ...(method === "GET"
              ? {}
              : {
                  Origin: ORIGIN,
                  "X-CSRF-Token": csrf,
                  "Content-Type": "application/json",
                  "Content-Length": Buffer.byteLength(text ?? ""),
                }),
          },
          body: text,
        });
      };
      const CATALOG = "catalog/aws/ai/sagemaker";
      const answers = await create(
        alice,
        "Acme Answers",
        "component",
        `diagram: "1"\ntitle: Acme Answers\ncomponent:\n  icon: aws/sagemaker\n  catalog: ${CATALOG}\nnodes:\n  - id: internal\n    title: Internal service\n`,
      );
      const answersPublication = await publishInPlace(answers.id);
      const consumer = await create(
        alice,
        "Consumer",
        "diagram",
        `diagram: "1"\ntitle: Consumer\nnodes:\n  - id: one\n    ref: ${CATALOG}\n`,
      );
      await assertExact("consumer created");
      assert.deepEqual(await edgesOf(consumer.id), []);
      let found;
      let cursor = null;
      do {
        const r = await send(
          alice,
          "GET",
          `/api/v1/documents/${answers.id}/component/replacements${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`,
        );
        assert.equal(r.status, 200, r.body);
        assert.equal(r.json.publicationId, answersPublication);
        found ??= r.json.documents.find((d) => d.documentId === consumer.id);
        cursor = r.json.nextCursor;
      } while (cursor && !found);
      assert.ok(found, "the consumer is a replacement candidate");
      const done = await send(
        alice,
        "POST",
        `/api/v1/documents/${answers.id}/component/replace`,
        {
          publicationId: answersPublication,
          documents: [
            {
              documentId: consumer.id,
              revisionId: found.revisionId,
              keys: [found.occurrences[0].key],
            },
          ],
        },
      );
      assert.equal(done.status, 200, done.body);
      assert.deepEqual(done.json.failed, []);
      await assertExact("component replacement");
      assert.deepEqual(await edgesOf(consumer.id), [
        ["head", answers.id, "diagram"],
      ]);
    },
  );

  await t.test(
    "an approval moves the publication rows to the new publication's pins",
    async () => {
      assert.deepEqual(
        await edgesOf(page.id),
        sorted([
          ["head", guide.id, "doc"],
          ["publication", map.id, "diagram"],
        ]),
      );
      const republished = await publishInPlace(page.id);
      await assertExact("approval");
      assert.deepEqual(
        await edgesOf(page.id),
        sorted([
          ["head", guide.id, "doc"],
          ["publication", guide.id, "doc"],
        ]),
      );
      assert.equal(
        (
          await db.query(
            "SELECT publication_id FROM reference_edges WHERE source_document_id=$1 AND role='publication'",
            [page.id],
          )
        ).rows[0].publication_id,
        republished,
      );
    },
  );

  await t.test(
    "an approval into a folder indexes the new document's head and publication",
    async () => {
      const brief = await create(
        alice,
        "Brief",
        "doc",
        `# Brief\n\n::diagram{ref=ws/${map.id}}\n\n::include{ref=ws/${guide.id}}\n`,
      );
      const head = (await row(brief.id)).head_revision_id;
      const proposal = await review.submit({
        actor: alice,
        input: {
          targetFolderId: publicFolders["public-diagrams"],
          submittedDocumentId: brief.id,
          submittedRevisionId: head,
          expectedPublicationId: null,
          summary: "Publish into Public",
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
      const created = (
        await db.query(
          "SELECT id,document_id FROM publications WHERE proposal_id=$1",
          [proposal.id],
        )
      ).rows[0];
      assert.ok(created);
      assert.notEqual(created.document_id, brief.id);
      await assertExact("approval into a folder");
      const pins = [
        ["diagram", map.id],
        ["doc", guide.id],
      ];
      assert.deepEqual(
        await edgesOf(created.document_id),
        sorted(
          pins.flatMap(([kind, target]) => [
            ["head", target, kind],
            ["publication", target, kind],
          ]),
        ),
      );
      const publicationRows = await db.query(
        "SELECT publication_id FROM reference_edges WHERE source_document_id=$1 AND role='publication'",
        [created.document_id],
      );
      assert.equal(publicationRows.rows.length, 2);
      for (const r of publicationRows.rows)
        assert.equal(r.publication_id, created.id);
      assert.deepEqual(
        await edgesOf(brief.id),
        sorted(pins.map(([kind, target]) => ["head", target, kind])),
      );
    },
  );

  await t.test("a trashed source keeps its rows", async () => {
    const before = await edgesOf(notes.id);
    assert.equal(before.length, 2);
    await deletion.deleteDocument({
      actor: alice,
      documentId: notes.id,
      ifMatch: await etagOf(notes.id),
      requestId: randomUUID(),
    });
    assert.ok((await row(notes.id)).deleted_at);
    await assertExact("trash");
    assert.deepEqual(await edgesOf(notes.id), before);
  });

  await t.test("a dry-run save leaves the index unchanged", async () => {
    const before = await assertExact("before dry run");
    const head = (await row(added.id)).head_revision_id;
    const result = await content.save({
      dryRun: true,
      actor: alice,
      ...(await saveInput(added.id, "# Emptied\n", {})),
    });
    assert.equal(result.dryRun, true);
    assert.equal(result.valid, true);
    assert.equal((await row(added.id)).head_revision_id, head);
    assert.deepEqual(await assertExact("after dry run"), before);
    assert.deepEqual(await edgesOf(added.id), [["head", map.id, "diagram"]]);
  });

  await t.test("a fresh database includes schema version 27", async () => {
    await admin.query(`CREATE DATABASE ${fresh}`);
    const freshUrl = new URL(connectionString);
    freshUrl.pathname = `/${fresh}`;
    assert.deepEqual(
      await migrateManaged({ connectionString: freshUrl.href, ssl: false }),
      FRESH_MIGRATION,
    );
    // A later migration (DG-139's 028) builds on 027.
    assert.ok(FRESH_MIGRATION.version >= 27);
    const client = new pg.Client({ connectionString: freshUrl.href });
    await client.connect();
    try {
      assert.equal(
        (
          await client.query(
            "SELECT count(*)::int AS n FROM schema_migrations WHERE version = 27",
          )
        ).rows[0].n,
        1,
      );
      assert.equal(
        (await client.query("SELECT count(*)::int AS n FROM reference_edges"))
          .rows[0].n,
        0,
      );
    } finally {
      await client.end();
    }
  });
});
