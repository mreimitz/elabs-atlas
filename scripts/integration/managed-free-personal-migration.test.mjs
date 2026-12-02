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
import { createMoveServices } from "../../server/managed/move-services.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import {
  MIGRATION_FILES,
  SUPPORTED_SCHEMA_VERSION,
  addFixtureFolderGrantTime,
  dropFixtureFolderGrantTime,
  migratedFrom,
  prefixMigration,
} from "./migration-expectations.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

/**
 * Migration "free-form Personal" (DG-297, owner decision 2026-11-01) on
 * PostgreSQL. A database stopped just before it, through the real runner,
 * holds a Public area with a fixed child, Bob's complete Personal area (all
 * four fixed folders), Carol's partial one (Diagrams only) and Dave's bare
 * root, with documents in Bob's Documents and Diagrams folders and at
 * Carol's root. After the full migration: the five Personal fixed folders
 * have no slot and keep their id, name, parent, access mode, owners,
 * grants and updated_at, their version advanced by one with one
 * folder.area.release audit row each (acted by the area's owner) and one
 * folder.policy.changed event each, and the policy epoch advanced once;
 * documents, revisions, publications and grants are unchanged; Public is
 * untouched; the slot checks no longer admit a Personal slot; the former
 * fixed folders can be renamed, moved and deleted by their owner; a
 * Personal area visited or provisioned afterwards gets no child; a rerun
 * applies nothing.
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
// Found by name, not number: the file is renumbered when branches merge.
const FREE_FILE = MIGRATION_FILES.find((f) =>
  f.endsWith("-free-form-personal.sql"),
);
const PERSONAL_SLOTS = {
  "personal-diagrams": "Diagrams",
  "personal-documents": "Documents",
  "personal-components": "Components",
  "personal-catalog": "Catalog",
};

test("migration free-form Personal: Personal fixed folders become ordinary folders on PostgreSQL", async (t) => {
  assert.ok(FREE_FILE, "the free-form Personal migration exists");
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_free_personal_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  const prefixDirectory = await mkdtemp(
    join(tmpdir(), "atlas-free-personal-migrations-"),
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

  const migrationsDirectory = new URL(
    "../../server/managed/migrations/",
    import.meta.url,
  );
  const position = MIGRATION_FILES.indexOf(FREE_FILE);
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
  // Today's services read the grant time in the folder tree (see
  // addFixtureFolderGrantTime); 059 leaves the columns alone, so they stay
  // until the later migrations add them as on every upgraded server.
  await addFixtureFolderGrantTime(db);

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
    bob = await employee("Bob"),
    carol = await employee("Carol"),
    dave = await employee("Dave"),
    frank = await employee("Frank");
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
  // Fixtures written with the repository calls the earlier provisioning made.
  const publicDiagrams = await fixture(async (tx) => {
    const root = (
      await tx.folders.createPublicRoot({
        ownerId: alice.id,
        grants: [ownerGrant(alice)],
        tenantId,
        audit: audit(alice, PUBLIC_ROOT_AUDIT_ACTION, {
          kind: "public-root",
          authority: "fixture",
        }),
      })
    ).value;
    return (
      await tx.folders.createSlotChild({
        parentId: root.id,
        slot: "public-diagrams",
        name: "Diagrams",
        ownerId: alice.id,
        grants: [ownerGrant(alice)],
        tenantId,
        audit: audit(alice, AREA_CHILD_AUDIT_ACTIONS.create, {
          slot: "public-diagrams",
        }),
      })
    ).value;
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
      for (const slot of slots)
        children[slot] = (
          await tx.folders.createSlotChild({
            parentId: root.id,
            slot,
            name: PERSONAL_SLOTS[slot],
            ownerId: who.id,
            grants: [ownerGrant(who)],
            tenantId,
            audit: audit(who, AREA_CHILD_AUDIT_ACTIONS.create, { slot }),
          })
        ).value;
      return { root, children };
    });
  }
  const bobArea = await personalArea(bob, Object.keys(PERSONAL_SLOTS));
  const carolArea = await personalArea(carol, ["personal-diagrams"]);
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
  await createDoc(bob, bobArea.children["personal-documents"].id, "Notes");
  await createDoc(bob, bobArea.children["personal-diagrams"].id, "Runbook");
  await createDoc(carol, carolArea.root.id, "Carol notes");

  const released = [
    ...Object.entries(bobArea.children).map(([slot, f]) => [bob, slot, f]),
    [carol, "personal-diagrams", carolArea.children["personal-diagrams"]],
  ];
  const foldersTable = async () =>
    (
      await db.query(
        "SELECT id,parent_id,name,slot,access_mode,personal_owner_id,version,policy_revision,updated_at FROM folders ORDER BY id",
      )
    ).rows;
  const table = async (sql) => (await db.query(sql)).rows;
  const scalar = async (sql) => (await db.query(sql)).rows[0].v;
  const snapshot = async () => ({
    folders: await foldersTable(),
    documents: await table(
      "SELECT id,folder_id,version,head_revision_id,publication_id,updated_at FROM documents ORDER BY id",
    ),
    revisions: await table("SELECT id,document_id FROM revisions ORDER BY id"),
    publications: await table("SELECT id FROM publications ORDER BY id"),
    grants: await table(
      "SELECT folder_id,tenant_id,principal_type,object_id,role FROM folder_grants ORDER BY folder_id,object_id,role",
    ),
    owners: await table(
      "SELECT folder_id,subject_id FROM folder_owners ORDER BY folder_id,subject_id",
    ),
    epoch: BigInt(
      await scalar("SELECT epoch::text AS v FROM policy_state WHERE singleton"),
    ),
    sequence: BigInt(
      await scalar(
        "SELECT sequence::text AS v FROM event_clock WHERE singleton",
      ),
    ),
    audit: await scalar("SELECT count(*)::int AS v FROM audit"),
  });
  const before = await snapshot();
  assert.equal(before.folders.length, 2 + 1 + 4 + 1 + 1 + 1);
  assert.equal(
    before.folders.filter((f) => f.slot?.startsWith("personal-")).length,
    5,
  );

  // Stopped right after this migration: a later one (DG-298, migration
  // 063) moves Public's former sections below Assets, which is its own
  // suite's subject, not this one's.
  await writeFile(
    join(prefixDirectory, FREE_FILE),
    await readFile(new URL(FREE_FILE, migrationsDirectory)),
  );
  assert.deepEqual(
    await migrateManaged({
      connectionString: url.href,
      ssl: false,
      directory: prefixDirectory,
    }),
    prefixMigration([...BEFORE, FREE_FILE], position),
  );
  const after = await snapshot();

  await t.test("the migration applies and records its version", async () => {
    assert.equal(
      Number(
        await scalar("SELECT max(version)::int AS v FROM schema_migrations"),
      ),
      position + 1,
    );
  });

  await t.test(
    "every Personal fixed folder keeps everything but its slot, one version step each",
    async () => {
      assert.equal(after.folders.length, before.folders.length);
      assert.equal(
        after.folders.filter((f) => f.slot?.startsWith("personal-")).length,
        0,
      );
      const ids = new Set(released.map(([, , f]) => f.id));
      for (const old of before.folders) {
        const now = after.folders.find((f) => f.id === old.id);
        if (!ids.has(old.id)) {
          assert.deepEqual(now, old, old.name);
          continue;
        }
        const next = BigInt(old.version) + 1n;
        assert.deepEqual(now, {
          ...old,
          slot: null,
          version:
            typeof old.version === "string" ? String(next) : Number(next),
        });
      }
      // Public keeps its slots.
      assert.equal(
        after.folders.find((f) => f.id === publicDiagrams.id).slot,
        "public-diagrams",
      );
      for (const key of [
        "documents",
        "revisions",
        "publications",
        "grants",
        "owners",
      ])
        assert.deepEqual(after[key], before[key], key);
    },
  );

  await t.test(
    "one audit row and one event per released folder, one epoch advance",
    async () => {
      assert.equal(after.audit, before.audit + released.length);
      assert.equal(after.epoch, before.epoch + 1n);
      assert.equal(after.sequence, before.sequence + BigInt(released.length));
      const rows = await table(
        "SELECT actor_id,resource_id,resource_version,details FROM audit WHERE action='folder.area.release' ORDER BY resource_id",
      );
      assert.deepEqual(
        rows,
        released
          .map(([who, slot, f]) => ({
            actor_id: who.id,
            resource_id: f.id,
            resource_version: String(
              after.folders.find((x) => x.id === f.id).version,
            ),
            details: { slot, from: "migration-059" },
          }))
          .sort((a, b) => a.resource_id.localeCompare(b.resource_id)),
      );
      const events = await table(
        `SELECT resource_id FROM event_outbox WHERE type='folder.policy.changed' AND sequence>${before.sequence} ORDER BY sequence`,
      );
      assert.deepEqual(
        events.map((e) => e.resource_id).sort(),
        released.map(([, , f]) => f.id).sort(),
      );
    },
  );

  await t.test("the slot checks admit no Personal slot", async () => {
    const definitions = await table(
      "SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname IN ('folders_slot_check','folders_slot_name') ORDER BY conname",
    );
    assert.equal(definitions.length, 2);
    for (const { def } of definitions) {
      assert.ok(!def.includes("personal-"), def);
      assert.ok(def.includes("public-products"), def);
    }
    await assert.rejects(
      fixture((tx) =>
        tx.folders.createSlotChild({
          parentId: daveArea.root.id,
          slot: "personal-diagrams",
          name: "Diagrams",
          ownerId: dave.id,
          grants: [ownerGrant(dave)],
          tenantId,
          audit: audit(dave, AREA_CHILD_AUDIT_ACTIONS.create, {
            slot: "personal-diagrams",
          }),
        }),
      ),
    );
  });

  const administratorEvidence = createGroupAdministratorEvidence({
    tenantId,
    groupObjectId: randomUUID(),
  });
  const settings = { store, tenantId, clock: Date.now };
  const folders = createFolderServices({ ...settings, administratorEvidence });
  const moves = createMoveServices({ ...settings, administratorEvidence });
  const etagOf = async (id) =>
    aggregateEtag({
      tenantId,
      kind: "folder",
      id,
      version: (await db.query("SELECT version FROM folders WHERE id=$1", [id]))
        .rows[0].version,
    });

  await t.test("a former fixed folder is renamed like any folder", async () => {
    const components = bobArea.children["personal-components"].id;
    await folders.rename({
      actor: bob,
      folderId: components,
      input: { name: "Parts" },
      ifMatch: await etagOf(components),
      requestId: randomUUID(),
    });
    assert.deepEqual(
      (
        await db.query("SELECT name,parent_id,slot FROM folders WHERE id=$1", [
          components,
        ])
      ).rows[0],
      { name: "Parts", parent_id: bobArea.root.id, slot: null },
    );
  });

  await t.test(
    "a Personal area visited or provisioned afterwards gets no child",
    async () => {
      for (const [who, area] of [
        [dave, daveArea],
        [frank, null],
      ]) {
        const result = await folders.ensurePersonalArea({
          actor: who,
          requestId: randomUUID(),
        });
        if (area) {
          assert.equal(result.value.id, area.root.id);
          assert.equal(result.created, false);
        } else assert.equal(result.created, true);
        assert.equal(result.children, undefined);
        assert.equal(
          (
            await db.query(
              "SELECT count(*)::int AS n FROM folders WHERE parent_id=$1",
              [result.value.id],
            )
          ).rows[0].n,
          0,
        );
      }
    },
  );

  await t.test(
    "the later migrations apply, then a rerun applies nothing; a former fixed folder is then moved and deleted like any folder",
    async () => {
      await dropFixtureFolderGrantTime(db);
      assert.deepEqual(
        await migrateManaged({ connectionString: url.href, ssl: false }),
        migratedFrom(position + 1),
      );
      assert.equal(
        Number(
          await scalar("SELECT max(version)::int AS v FROM schema_migrations"),
        ),
        SUPPORTED_SCHEMA_VERSION,
      );
      assert.deepEqual(
        await migrateManaged({ connectionString: url.href, ssl: false }),
        migratedFrom(SUPPORTED_SCHEMA_VERSION),
      );
      // Moving and deleting need the current schema (GitHub #16, migration
      // 073: a folder move leaves a subfolder in the Trash out of the
      // subtree, and a deleted folder goes to the Trash).
      const components = bobArea.children["personal-components"].id;
      const documents = bobArea.children["personal-documents"].id;
      const preview = await moves.preview({
        actor: bob,
        kind: "folder",
        resourceId: components,
        destinationFolderId: documents,
        requestId: randomUUID(),
      });
      await moves.commit({
        actor: bob,
        kind: "folder",
        resourceId: components,
        input: {
          previewId: preview.id,
          destinationFolderId: documents,
          expectedDestinationEtag: preview.destinationEtag,
          acknowledgeExposure: preview.broadensAccess,
        },
        ifMatch: preview.sourceEtag,
        requestId: randomUUID(),
      });
      assert.deepEqual(
        (
          await db.query(
            "SELECT name,parent_id,slot FROM folders WHERE id=$1",
            [components],
          )
        ).rows[0],
        { name: "Parts", parent_id: documents, slot: null },
      );
      await folders.deleteFolder({
        actor: bob,
        folderId: components,
        ifMatch: await etagOf(components),
        requestId: randomUUID(),
      });
      assert.equal(
        (
          await db.query(
            "SELECT 1 FROM folders WHERE id=$1 AND deleted_at IS NULL",
            [components],
          )
        ).rowCount,
        0,
      );
    },
  );
});
