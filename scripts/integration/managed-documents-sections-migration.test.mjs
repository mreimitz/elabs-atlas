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
import {
  AREA_CHILD_AUDIT_ACTIONS,
  PERSONAL_ROOT_AUDIT_ACTION,
  PUBLIC_ROOT_AUDIT_ACTION,
  createFolderServices,
} from "../../server/managed/folder-services.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import {
  MIGRATION_FILES,
  SUPPORTED_SCHEMA_VERSION,
  addFixtureFolderGrantTime,
  addFixtureSubjectColumns,
  dropFixtureFolderGrantTime,
  dropFixtureSubjectColumns,
  prefixMigration,
} from "./migration-expectations.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

/**
 * Migration 036, the Documents sections (DG-180, owner decision 2026-10-19),
 * on PostgreSQL. A database stopped at schema 35 through the real runner holds
 * one Public area (its root owned by Alice, its fixed children provisioned by
 * Erin, as when a second administrator's visit completed the area) and two
 * complete Personal areas (Bob's with Catalog, Carol's without), plus Dave's
 * Personal root with no fixed child yet. Bob has Markdown documents at his
 * Personal root and in Personal/Diagrams. After the full migration: version
 * 36 is recorded with the file's checksum; the Public root and every Personal
 * root have exactly one Documents folder (slot public-documents or
 * personal-documents), inherited, owned as the runtime would own it (the
 * area's owner; for Public the owners of Public/Diagrams) with exactly the
 * matching folder-owner grant, one folder.area.create audit row and one
 * folder.policy.changed event each, and one policy epoch advance; no document
 * and no existing folder changed; the next visit to a Personal area creates
 * nothing and moves nothing; the slot checks accept only the fixed name under
 * the right parent; a rerun applies nothing.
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
const SECTIONS_FILE = "036-documents-sections.sql";
const REQUEST = "migration-036-documents-sections";
const rejectsWith = async (promise, code, constraint) => {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code, error.message);
    if (constraint) assert.equal(error.constraint, constraint, error.message);
    return true;
  });
};

test("migration 036: Documents sections in Public and every Personal area on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_doc_sections_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  const prefixDirectory = await mkdtemp(
    join(tmpdir(), "atlas-documents-sections-migrations-"),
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

  // The database stops at schema 35 (before the Documents slots).
  const migrationsDirectory = new URL(
    "../../server/managed/migrations/",
    import.meta.url,
  );
  const position = MIGRATION_FILES.indexOf(SECTIONS_FILE);
  assert.equal(position, 35);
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

  // Today's session recheck reads the subject's comment marker colour (see addFixtureSubjectColumns).
  await addFixtureSubjectColumns(db);
  // ...and the grant time the folder tree reads (see addFixtureFolderGrantTime).
  await addFixtureFolderGrantTime(db);

  // Fixtures at schema 35. The areas are written with the repository calls
  // the schema-35 provisioning made (today's provisioning would also create
  // the Documents slots, which schema 35 refuses); the documents through the
  // real content service.
  const now = Date.now();
  async function employee(displayName) {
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
    return {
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
  }
  const alice = await employee("Alice"),
    erin = await employee("Erin"),
    bob = await employee("Bob"),
    carol = await employee("Carol"),
    dave = await employee("Dave");
  const ownerGrant = (who) => ({
    id: randomUUID(),
    role: "folder-owner",
    principal: { tenantId, type: "user", objectId: who.objectId },
  });
  const audit = (who, action, details) => ({
    actorId: who.id,
    action,
    requestId: randomUUID(),
    details,
  });
  const fixture = (work) => store.transaction(work, { policyMutation: true });
  const OLD_PUBLIC = {
    "public-diagrams": "Diagrams",
    "public-components": "Components",
    "public-templates": "Templates",
    "public-examples": "Examples",
    "public-catalog": "Catalog",
  };
  const publicRoot = await fixture(async (tx) => {
    const root = (
      await tx.folders.createPublicRoot({
        ownerId: alice.id,
        grants: [
          ownerGrant(alice),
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
        audit: audit(alice, PUBLIC_ROOT_AUDIT_ACTION, {
          kind: "public-root",
          authority: "fixture",
        }),
      })
    ).value;
    for (const [slot, folderName] of Object.entries(OLD_PUBLIC))
      await tx.folders.createSlotChild({
        parentId: root.id,
        slot,
        name: folderName,
        ownerId: erin.id,
        grants: [ownerGrant(erin)],
        tenantId,
        audit: audit(erin, AREA_CHILD_AUDIT_ACTIONS.create, { slot }),
      });
    return root;
  });
  async function personalArea(who, slots) {
    return fixture(async (tx) => {
      const root = (
        await tx.folders.createPersonalRoot({
          ownerId: who.id,
          grants: [ownerGrant(who)],
          tenantId,
          audit: audit(who, PERSONAL_ROOT_AUDIT_ACTION, {
            kind: "personal-root",
          }),
        })
      ).value;
      const children = {};
      for (const [slot, folderName] of slots)
        children[slot] = (
          await tx.folders.createSlotChild({
            parentId: root.id,
            slot,
            name: folderName,
            ownerId: who.id,
            grants: [ownerGrant(who)],
            tenantId,
            audit: audit(who, AREA_CHILD_AUDIT_ACTIONS.create, { slot }),
          })
        ).value;
      return { root, children };
    });
  }
  const bobArea = await personalArea(bob, [
    ["personal-diagrams", "Diagrams"],
    ["personal-components", "Components"],
    ["personal-catalog", "Catalog"],
  ]);
  const carolArea = await personalArea(carol, [
    ["personal-diagrams", "Diagrams"],
    ["personal-components", "Components"],
  ]);
  const daveArea = await personalArea(dave, []);
  const content = createContentServices({
    store,
    tenantId,
    clock: Date.now,
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
  });
  const createDoc = async (actor, folderId, title) =>
    (
      await content.create({
        actor,
        input: {
          folderId,
          title,
          kind: "doc",
          yaml: `# ${title}\n`,
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value;
  const atRoot = await createDoc(bob, bobArea.root.id, "Root notes");
  const inDiagrams = await createDoc(
    bob,
    bobArea.children["personal-diagrams"].id,
    "Runbook",
  );
  const carolsRoot = await createDoc(carol, carolArea.root.id, "Carol notes");

  const documentsTable = async () =>
    (
      await db.query(
        "SELECT id,folder_id,version,head_revision_id,updated_at FROM documents ORDER BY id",
      )
    ).rows;
  const foldersTable = async () =>
    (
      await db.query(
        "SELECT id,parent_id,name,slot,access_mode,version,policy_revision,updated_at FROM folders ORDER BY id",
      )
    ).rows;
  const grantsTable = async () =>
    (
      await db.query(
        "SELECT folder_id,tenant_id,principal_type,object_id,role FROM folder_grants ORDER BY folder_id,object_id,role",
      )
    ).rows;
  const scalar = async (sql) => (await db.query(sql)).rows[0].v;
  const before = {
    documents: await documentsTable(),
    folders: await foldersTable(),
    grants: await grantsTable(),
    epoch: await scalar(
      "SELECT epoch::text AS v FROM policy_state WHERE singleton",
    ),
    sequence: await scalar(
      "SELECT sequence::text AS v FROM event_clock WHERE singleton",
    ),
    audit: await scalar("SELECT count(*)::int AS v FROM audit"),
  };
  assert.equal(before.folders.length, 1 + 5 + 4 + 3 + 1);
  assert.deepEqual(
    [atRoot, inDiagrams, carolsRoot].map(
      (d) => before.documents.find((r) => r.id === d.id).folder_id,
    ),
    [
      bobArea.root.id,
      bobArea.children["personal-diagrams"].id,
      carolArea.root.id,
    ],
  );

  // The migration applies 036 and every later migration up to 058. DG-297:
  // migration 059 releases every Personal slot, the Documents ones 036 adds
  // included, so the 036 checks below stop at 058, where its Personal slots
  // still hold; managed-free-personal-migration checks what 059 does to them.
  // (Before DG-297 this ran the full directory, migratedFrom(position).)
  const RELEASE_FILE = "059-free-form-personal.sql";
  const UP_TO_RELEASE = MIGRATION_FILES.slice(
    0,
    MIGRATION_FILES.indexOf(RELEASE_FILE),
  );
  assert.equal(UP_TO_RELEASE.length, 58);
  await dropFixtureSubjectColumns(db);
  await dropFixtureFolderGrantTime(db);
  for (const file of UP_TO_RELEASE.slice(position))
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
    prefixMigration(UP_TO_RELEASE, position),
  );
  // Of those, only 047 (DG-260) and 056 (DG-256) write area folders:
  // Public › Projects and Public › Products, each in a policy change of its
  // own (one folder, its owner grant, one audit row, one event, one epoch
  // advance), checked by managed-projects-migration and
  // managed-products-migration. The checks below leave them out.
  const later = (
    await db.query(
      "SELECT id FROM folders WHERE slot IN ('public-projects','public-products')",
    )
  ).rows.map((r) => r.id);
  assert.equal(later.length, 2);
  const LATER = { epoch: 2n, sequence: 2n, audit: 2, folders: later };

  await t.test("the migration applies and records version 36", async () => {
    assert.ok(SUPPORTED_SCHEMA_VERSION >= 36);
    const sql = await readFile(new URL(SECTIONS_FILE, migrationsDirectory));
    assert.deepEqual(
      (
        await db.query(
          "SELECT version,name,checksum FROM schema_migrations WHERE version=36",
        )
      ).rows,
      [
        {
          version: 36,
          name: SECTIONS_FILE,
          checksum: createHash("sha256").update(sql.toString()).digest("hex"),
        },
      ],
    );
  });

  const sectionOf = async (rootId) =>
    (
      await db.query(
        "SELECT id,name,slot,access_mode,personal_owner_id,version FROM folders WHERE parent_id=$1 AND slot IN ('public-documents','personal-documents')",
        [rootId],
      )
    ).rows;
  const expected = [
    [publicRoot.id, "public-documents", erin],
    [bobArea.root.id, "personal-documents", bob],
    [carolArea.root.id, "personal-documents", carol],
    [daveArea.root.id, "personal-documents", dave],
  ];
  const created = [];

  await t.test(
    "every area gains exactly one Documents folder, owned as provisioning would own it",
    async () => {
      for (const [rootId, slot, owner] of expected) {
        const rows = await sectionOf(rootId);
        assert.equal(rows.length, 1, slot);
        const [row] = rows;
        assert.deepEqual(
          {
            name: row.name,
            slot: row.slot,
            access_mode: row.access_mode,
            personal_owner_id: row.personal_owner_id,
            version: String(row.version),
          },
          {
            name: "Documents",
            slot,
            access_mode: "inherited",
            personal_owner_id: null,
            version: "1",
          },
        );
        created.push(row.id);
        assert.deepEqual(
          (
            await db.query(
              "SELECT subject_id FROM folder_owners WHERE folder_id=$1",
              [row.id],
            )
          ).rows.map((r) => r.subject_id),
          [owner.id],
          `${slot} is owned by ${owner.displayName}`,
        );
        assert.deepEqual(
          (
            await db.query(
              "SELECT tenant_id,principal_type,object_id,role FROM folder_grants WHERE folder_id=$1",
              [row.id],
            )
          ).rows,
          [
            {
              tenant_id: tenantId,
              principal_type: "user",
              object_id: owner.objectId,
              role: "folder-owner",
            },
          ],
        );
        assert.deepEqual(
          (
            await db.query(
              "SELECT actor_id,action,resource_version::text AS version,request_id,details FROM audit WHERE resource_id=$1",
              [row.id],
            )
          ).rows,
          [
            {
              actor_id: owner.id,
              action: AREA_CHILD_AUDIT_ACTIONS.create,
              version: "1",
              request_id: REQUEST,
              details: { slot, from: "migration-036" },
            },
          ],
        );
      }
      // The Public Documents folder follows Public/Diagrams' owners (Erin),
      // not the root's (Alice).
      assert.notEqual(erin.id, alice.id);
    },
  );

  await t.test(
    "one policy change: one epoch advance and one event per folder",
    async () => {
      assert.equal(
        BigInt(
          await scalar(
            "SELECT epoch::text AS v FROM policy_state WHERE singleton",
          ),
        ),
        BigInt(before.epoch) + 1n + LATER.epoch,
      );
      assert.equal(
        BigInt(
          await scalar(
            "SELECT sequence::text AS v FROM event_clock WHERE singleton",
          ),
        ),
        BigInt(before.sequence) + 4n + LATER.sequence,
      );
      const events = (
        await db.query(
          "SELECT sequence::text AS sequence,type,resource_id FROM event_outbox WHERE request_id=$1 ORDER BY sequence",
          [REQUEST],
        )
      ).rows;
      assert.deepEqual(
        events.map((e) => [e.type, e.resource_id]).sort(),
        created.map((id) => ["folder.policy.changed", id]).sort(),
      );
      assert.deepEqual(
        events.map((e) => BigInt(e.sequence) - BigInt(before.sequence)),
        [1n, 2n, 3n, 4n],
      );
      assert.equal(
        await scalar("SELECT count(*)::int AS v FROM audit"),
        before.audit + 4 + LATER.audit,
      );
    },
  );

  await t.test(
    "no document and no existing folder or grant changes",
    async () => {
      assert.deepEqual(await documentsTable(), before.documents);
      const folders = await foldersTable();
      const added = [...created, ...LATER.folders];
      assert.deepEqual(
        folders.filter((f) => !added.includes(f.id)),
        before.folders,
      );
      assert.equal(
        folders.length,
        before.folders.length + 4 + LATER.folders.length,
      );
      const grants = await grantsTable();
      assert.deepEqual(
        grants.filter((g) => !added.includes(g.folder_id)),
        before.grants,
      );
    },
  );

  await t.test(
    "the next visit to a Personal area creates nothing and moves nothing",
    async () => {
      const folders = createFolderServices({
        store,
        tenantId,
        clock: Date.now,
      });
      for (const [who, area] of [
        [bob, bobArea],
        [carol, carolArea],
        [dave, daveArea],
      ]) {
        const result = await folders.ensurePersonalArea({
          actor: who,
          requestId: randomUUID(),
        });
        assert.equal(result.value.id, area.root.id);
        // DG-297: today's visit provisions no child (before: it answered the
        // fixed children, Documents among them, and added a missing Catalog).
        assert.equal(result.children, undefined);
      }
      // The visit sorts nothing into Documents and creates no second one.
      assert.deepEqual(await documentsTable(), before.documents);
      assert.equal(
        (await sectionOf(daveArea.root.id)).length,
        1,
        "still one Documents folder",
      );
    },
  );

  await t.test(
    "the slot checks take only the fixed name under the right parent",
    async () => {
      const insert = (parentId, folderName, slot) =>
        db.query(
          "INSERT INTO folders(id,parent_id,name,access_mode,policy_revision,slot) VALUES(gen_random_uuid(),$1,$2,'inherited',gen_random_uuid(),$3)",
          [parentId, folderName, slot],
        );
      await db.query("BEGIN");
      try {
        await rejectsWith(
          insert(bobArea.root.id, "Docs", "personal-documents"),
          "23514",
          "folders_slot_name",
        );
      } finally {
        await db.query("ROLLBACK");
      }
      await db.query("BEGIN");
      try {
        await rejectsWith(
          insert(bobArea.root.id, "Documents", "personal-documents"),
          "23505",
        );
      } finally {
        await db.query("ROLLBACK");
      }
      await db.query("BEGIN");
      try {
        await rejectsWith(
          insert(bobArea.root.id, "Documents", "public-documents"),
          "23514",
        );
      } finally {
        await db.query("ROLLBACK");
      }
      await db.query("BEGIN");
      try {
        await rejectsWith(
          insert(publicRoot.id, "Documents", "personal-documents"),
          "23514",
        );
      } finally {
        await db.query("ROLLBACK");
      }
    },
  );

  await t.test("a rerun applies nothing", async () => {
    assert.deepEqual(
      await migrateManaged({
        connectionString: url.href,
        ssl: false,
        directory: prefixDirectory,
      }),
      prefixMigration(UP_TO_RELEASE, UP_TO_RELEASE.length),
    );
    for (const [rootId] of expected)
      assert.equal((await sectionOf(rootId)).length, 1);
  });
});
