import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createFolderPublicationServices } from "../../server/managed/folder-publication-services.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import {
  MIGRATION_FILES,
  NO_MIGRATION,
  migratedFrom,
  prefixMigration,
  addFixtureAccessMarks,
  addFixtureFolderTrash,
  dropFixtureFolderTrash,
  addFixtureDesignTables,
  addFixtureFolderGrantTime,
  addFixtureSubjectColumns,
  addFixtureTagTables,
  dropFixtureAccessMarks,
  dropFixtureDesignTables,
  dropFixtureFolderGrantTime,
  dropFixtureSubjectColumns,
  dropFixtureTagTables,
  fixturePublisherOwnsCopy,
} from "./migration-expectations.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

/**
 * Migration 037, folder publications (DG-181, owner decisions 2026-10-19),
 * on PostgreSQL. A database stopped at schema 36 through the real runner
 * holds a folder proposal Erin approved (Alice's Personal diagram copied to
 * Public/Diagrams, its one-time publication link set) and a later
 * single-document proposal of that diagram into its copy, approved. After
 * the full migration: exactly 037 applies and is recorded with the file's
 * checksum; 001-036 keep their checksums; every proposal keeps every value
 * (the rebuilt generated publication columns included) and gains an empty
 * approved revision; documents and publications are unchanged; the three
 * folder publication tables start empty; the folder publication services
 * work on the upgraded database; a rerun applies nothing.
 */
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
const HOUR_MS = 60 * 60 * 1000;
const FILE = "037-folder-publications.sql";

test("migration 037: folder publications on an upgraded PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_folder_pub_mig_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  const prefixDirectory = await mkdtemp(
    join(tmpdir(), "atlas-folder-publications-migrations-"),
  );
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  t.after(async () => {
    await db.end();
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
    await rm(prefixDirectory, { recursive: true, force: true });
  });

  // The database stops at schema 36.
  const migrationsDirectory = new URL(
    "../../server/managed/migrations/",
    import.meta.url,
  );
  const position = MIGRATION_FILES.indexOf(FILE);
  assert.equal(position, 36);
  const BEFORE = MIGRATION_FILES.slice(0, position);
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
  const priorChecks = (
    await db.query(
      "SELECT version,name,checksum FROM schema_migrations ORDER BY version",
    )
  ).rows;
  assert.equal(priorChecks.length, 36);

  const now = Date.now();
  const adminGroup = randomUUID();
  const evidence = new Map();
  async function employee(displayName, groupIds = []) {
    const subject = await store.transaction((tx) =>
      tx.subjects.upsert({ tenantId, objectId: randomUUID(), displayName }),
    );
    const session = await store.transaction((tx) =>
      tx.sessions.create({
        subjectId: subject.id,
        tokenHash: sha(opaque()),
        csrfHash: sha(opaque()),
        absoluteExpiresAt: new Date(now + HOUR_MS),
        idleExpiresAt: new Date(now + HOUR_MS),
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
  const settings = {
    store,
    tenantId,
    clock: Date.now,
    administratorEvidence: createGroupAdministratorEvidence({
      tenantId,
      groupObjectId: adminGroup,
    }),
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
  };
  const folders = createFolderServices({ ...settings, directory });
  const content = createContentServices(settings);
  const review = createReviewServices(settings);
  const row = async (id) =>
    (
      await db.query(
        "SELECT version,head_revision_id,publication_id,published_as FROM documents WHERE id=$1",
        [id],
      )
    ).rows[0];

  // Fixtures at schema 36, through the real services. Today's provisioning
  // also gives Public a Projects folder (DG-260), a Products folder (DG-256)
  // and an Assets folder (DG-298) instead of Diagrams, Documents and
  // Components, whose slots the schema-36 slot constraints refuse; the
  // fixture widens exactly those two constraints with migration 063's own
  // first statement (which admits every slot 056 admits, and Assets).
  // Migration 047 re-creates them without public-products and
  // public-assets on the way, so the fixture then removes the Products and
  // Assets folders (as a runtime before DG-256 never made them), and 056
  // and 063 create them again; 047 skips the Projects folder that already
  // exists. The fixtures publish into Public › Examples.
  const assetsFile = MIGRATION_FILES.find((f) =>
    f.endsWith("-public-assets.sql"),
  );
  assert.ok(assetsFile, "the Public assets migration exists");
  const assetsSlot = (
    await readFile(new URL(assetsFile, migrationsDirectory), "utf8")
  ).match(/ALTER TABLE public\.folders\s[\s\S]*?;\n/);
  assert.ok(assetsSlot, "migration 063 widens the folder slot constraints");
  assert.ok(assetsSlot[0].includes("'public-products'"), assetsSlot[0]);
  const productsSlot = (
    await readFile(
      new URL("056-products-slot.sql", migrationsDirectory),
      "utf8",
    )
  ).match(/ALTER TABLE public\.folders\s[\s\S]*?;\n/);
  assert.ok(productsSlot, "migration 056 widens the folder slot constraints");
  await db.query(productsSlot[0]);
  await db.query(assetsSlot[0]);
  // Today's services also read the DG-319 tag tables (see addFixtureTagTables).
  await addFixtureTagTables(db);
  // ...and the DG-325 design defaults (see addFixtureDesignTables).
  await addFixtureDesignTables(db);
  // ...read with the Design area's live folders (see addFixtureFolderTrash).
  await addFixtureFolderTrash(db);
  // ...and the comment marker colour of each session's subject (see addFixtureSubjectColumns).
  await addFixtureSubjectColumns(db);
  // ...and the access mark an approval writes (see addFixtureAccessMarks).
  await addFixtureAccessMarks(db);
  // ...and the grant time the folder tree reads (see addFixtureFolderGrantTime).
  await addFixtureFolderGrantTime(db);
  // ...and own an approved copy as its publisher (see fixturePublisherOwnsCopy).
  await fixturePublisherOwnsCopy(db);
  const publicArea = await folders.ensurePublicArea({
    actor: erin,
    requestId: randomUUID(),
  });
  const removed = [
    publicArea.children["public-products"].id,
    publicArea.children["public-assets"].id,
  ];
  await db.query("BEGIN");
  try {
    // The area-slot guard keeps a fixed child; a fixture removal skips it.
    await db.query("SET LOCAL session_replication_role = replica");
    for (const sql of [
      "DELETE FROM folder_grants WHERE folder_id=$1",
      "DELETE FROM folder_owners WHERE folder_id=$1",
      "DELETE FROM folders WHERE id=$1",
    ])
      for (const id of removed) await db.query(sql, [id]);
    await db.query("COMMIT");
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }
  // DG-297: a Personal area has no fixed folders; the fixtures use its root
  // (before: Personal › Diagrams).
  const personal = await folders.ensurePersonalArea({
    actor: alice,
    requestId: randomUUID(),
  });
  const text = (title) => `diagram: "1"\ntitle: ${title}\nnodes:\n  - id: a\n`;
  const legacy = (
    await content.create({
      actor: alice,
      input: {
        folderId: personal.value.id,
        title: "Legacy",
        kind: "diagram",
        yaml: text("Legacy"),
        schemaVersion: "1",
        dependencySelections: [],
      },
      requestId: randomUUID(),
    })
  ).value;
  const approveIt = async (proposal, expectedPublicationId, revisionId) =>
    review.approve({
      actor: erin,
      proposalId: proposal.id,
      input: {
        expectedPublicationId,
        submittedRevisionId: revisionId,
        comment: "Approved.",
      },
      ifMatch: (await review.proposal({ actor: erin, proposalId: proposal.id }))
        .etag,
      idempotencyKey: randomUUID(),
      requestId: randomUUID(),
    });
  const folderProposal = await review.submit({
    actor: alice,
    input: {
      targetFolderId: publicArea.children["public-examples"].id,
      submittedDocumentId: legacy.id,
      submittedRevisionId: legacy.headRevisionId,
      expectedPublicationId: null,
      summary: "Share it.",
    },
    requestId: randomUUID(),
  });
  await approveIt(folderProposal, null, legacy.headRevisionId);
  const copyId = (await row(legacy.id)).published_as;
  assert.ok(copyId);
  await content.save({
    actor: alice,
    documentId: legacy.id,
    input: {
      expectedRevisionId: (await row(legacy.id)).head_revision_id,
      yaml: text("Legacy two"),
      schemaVersion: "1",
      summary: "Two",
    },
    ifMatch: aggregateEtag({
      tenantId,
      kind: "document",
      id: legacy.id,
      version: (await row(legacy.id)).version,
    }),
    requestId: randomUUID(),
  });
  const copy = await row(copyId);
  const head = (await row(legacy.id)).head_revision_id;
  const documentProposal = await review.submit({
    actor: alice,
    input: {
      targetDocumentId: copyId,
      submittedDocumentId: legacy.id,
      submittedRevisionId: head,
      expectedPublicationId: copy.publication_id,
      summary: "Two.",
    },
    requestId: randomUUID(),
  });
  // DG-315: approving a suggestion now writes it into the Public document's
  // head and records approved_revision_id, a column 037 adds, so today's
  // code cannot approve a document proposal on a 036 database. The proposal
  // waits across the upgrade and is approved on the upgraded one below.
  const snapshot = async () =>
    (
      await db.query(
        "SELECT (SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM proposals p) AS proposals,(SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM publications p) AS publications,(SELECT jsonb_agg(to_jsonb(d) ORDER BY id) FROM documents d) AS documents,(SELECT count(*)::int FROM audit) AS audit",
      )
    ).rows[0];
  const before = await snapshot();
  assert.equal(before.proposals.length, 2);
  assert.equal(before.publications.length, 1);

  // The full migration applies exactly 037.
  await dropFixtureTagTables(db);
  await dropFixtureDesignTables(db);
  await dropFixtureFolderTrash(db);
  await dropFixtureSubjectColumns(db);
  await dropFixtureAccessMarks(db);
  await dropFixtureFolderGrantTime(db);
  assert.deepEqual(
    await migrateManaged({ connectionString: url.href, ssl: false }),
    migratedFrom(position),
  );

  await t.test(
    "037 is recorded with its checksum and 001-036 are unchanged",
    async () => {
      const sql = await readFile(new URL(FILE, migrationsDirectory));
      const rows = (
        await db.query(
          "SELECT version,name,checksum FROM schema_migrations ORDER BY version",
        )
      ).rows;
      assert.deepEqual(rows.slice(0, 36), priorChecks);
      // Later migrations (038 onward) may follow; this test owns only 037.
      assert.deepEqual(rows.slice(36, 37), [
        {
          version: 37,
          name: FILE,
          checksum: createHash("sha256").update(sql.toString()).digest("hex"),
        },
      ]);
    },
  );

  await t.test(
    "every proposal keeps its values and gains an empty approved revision",
    async () => {
      const after = await snapshot();
      assert.deepEqual(
        after.proposals,
        // 098 (DG-437) adds proposals.resealed_revision_id and 178 (DG-610)
        // proposals.redraw_design, empty here.
        before.proposals.map((p) => ({
          ...p,
          approved_revision_id: null,
          resealed_revision_id: null,
          redraw_design: null,
        })),
      );
      assert.deepEqual(after.publications, before.publications);
      // 073 (GitHub #16) adds documents.deleted_with_folder_id and 136
      // (DG-574) documents.parent_document_id, both empty here; 173 (DG-587)
      // adds documents.position and documents.trashed_alone.
      assert.deepEqual(
        after.documents,
        before.documents.map((d) => ({
          ...d,
          deleted_with_folder_id: null,
          parent_document_id: null,
          position: null,
          trashed_alone: false,
        })),
      );
      // The audit rows later migrations write: 056 (DG-256) creates the
      // Products folder and 063 (DG-298) the Assets folder the fixture
      // removed; 063 finds no former section to move.
      for (const request of [
        "migration-056-products-slot",
        "migration-063-public-assets",
      ])
        assert.equal(
          (
            await db.query(
              "SELECT count(*)::int AS n FROM audit WHERE request_id=$1",
              [request],
            )
          ).rows[0].n,
          1,
          request,
        );
      assert.equal(after.audit, before.audit + 2);
      for (const table of [
        "folder_publications",
        "folder_publication_folders",
        "folder_publication_items",
      ])
        assert.equal(
          (await db.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n,
          0,
          table,
        );
    },
  );

  await t.test(
    "the folder publication services work on the upgraded database",
    async () => {
      const project = (
        await folders.create({
          actor: alice,
          input: {
            parentId: personal.value.id,
            name: "Project",
            accessMode: "inherited",
            owners: [{ type: "user", tenantId, objectId: alice.objectId }],
            grants: [
              {
                principal: { type: "user", tenantId, objectId: alice.objectId },
                role: "folder-owner",
              },
            ],
          },
          requestId: randomUUID(),
        })
      ).value;
      await content.create({
        actor: alice,
        input: {
          folderId: project.id,
          title: "New",
          kind: "diagram",
          yaml: text("New"),
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      });
      const publications = createFolderPublicationServices({
        ...settings,
        reviewServices: review,
      });
      const plan = await publications.preview({
        actor: alice,
        folderId: project.id,
        input: {
          destinationFolderId: publicArea.children["public-examples"].id,
        },
        requestId: randomUUID(),
      });
      assert.equal(plan.mode, "request");
      assert.deepEqual(plan.blockers, []);
      const created = await publications.create({
        actor: alice,
        input: {
          sourceFolderId: project.id,
          destinationFolderId: publicArea.children["public-examples"].id,
        },
        requestId: randomUUID(),
      });
      const approved = await publications.approve({
        actor: erin,
        folderPublicationId: created.value.id,
        input: { comment: "Yes." },
        ifMatch: created.etag,
        idempotencyKey: randomUUID(),
        requestId: randomUUID(),
      });
      assert.equal(approved.value.status, "approved");
    },
  );

  await t.test(
    "a proposal that waited across the upgrade is approved on it",
    async () => {
      await approveIt(documentProposal, copy.publication_id, head);
      const decided = (
        await db.query(
          "SELECT status,approved_revision_id FROM proposals WHERE id=$1",
          [documentProposal.id],
        )
      ).rows[0];
      assert.equal(decided.status, "approved");
      assert.ok(decided.approved_revision_id);
      assert.notEqual((await row(copyId)).publication_id, copy.publication_id);
    },
  );

  await t.test("a rerun applies nothing", async () => {
    assert.deepEqual(
      await migrateManaged({ connectionString: url.href, ssl: false }),
      NO_MIGRATION,
    );
  });
});
