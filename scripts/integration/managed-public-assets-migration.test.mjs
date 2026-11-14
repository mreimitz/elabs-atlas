import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import {
  AREA_CHILD_AUDIT_ACTIONS,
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
  migratedFrom,
  prefixMigration,
} from "./migration-expectations.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

/**
 * Migration "Public's five sections" (DG-298, owner decision 2026-11-01)
 * on PostgreSQL. A database stopped just before it, through the real
 * runner, holds a Public root owned by Alice with the former sections
 * Diagrams (owned by Erin alone), Documents and Components (Alice), a
 * plain folder below Components and Templates, and a document in Diagrams.
 * After the full migration: the Public root has a new Assets child (slot
 * public-assets) owned exactly by the root's owners, with one
 * folder.area.create audit row; the three former sections sit below Assets
 * without a slot and keep their id, name, access mode, owners, grants and
 * contents, their version advanced by one with one folder.area.release
 * audit row each (acted by the folder's own first owner, naming the old
 * slot and the new parent); each changed folder emits one
 * folder.policy.changed event and the policy epoch advances once;
 * Templates, the plain folder, documents, revisions and publications are
 * unchanged; the slot checks admit public-assets and none of the three
 * former slots; a former section can be renamed, moved and deleted like
 * any Public folder; a later Public visit finds the same Assets; a rerun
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
const ASSETS_FILE = MIGRATION_FILES.find((f) =>
  f.endsWith("-public-assets.sql"),
);
const FORMER_SECTIONS = {
  "public-diagrams": "Diagrams",
  "public-documents": "Documents",
  "public-components": "Components",
};

test("migration Public assets: the former Public sections move below a new Assets section on PostgreSQL", async (t) => {
  assert.ok(ASSETS_FILE, "the Public assets migration exists");
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_public_assets_mig_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  const prefixDirectory = await mkdtemp(
    join(tmpdir(), "atlas-public-assets-migrations-"),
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
  const position = MIGRATION_FILES.indexOf(ASSETS_FILE);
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

  const now = Date.now();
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
    return {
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
  }
  const adminGroup = randomUUID();
  const alice = await employee("Alice", [adminGroup]),
    erin = await employee("Erin");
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
  const area = await fixture(async (tx) => {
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
    const children = {};
    for (const [slot, name, who] of [
      ["public-diagrams", "Diagrams", erin],
      ["public-documents", "Documents", alice],
      ["public-components", "Components", alice],
      ["public-templates", "Templates", alice],
    ])
      children[slot] = (
        await tx.folders.createSlotChild({
          parentId: root.id,
          slot,
          name,
          ownerId: who.id,
          grants: [ownerGrant(who)],
          tenantId,
          audit: audit(who, AREA_CHILD_AUDIT_ACTIONS.create, { slot }),
        })
      ).value;
    return { root, children };
  });
  const administratorEvidence = createGroupAdministratorEvidence({
    tenantId,
    groupObjectId: adminGroup,
  });
  const settings = { store, tenantId, clock: Date.now };
  const folders = createFolderServices({ ...settings, administratorEvidence });
  const moves = createMoveServices({ ...settings, administratorEvidence });
  // A plain folder Alice owns below Components, written like the others.
  const gearSet = await fixture((tx) =>
    tx.folders.create({
      parentId: area.children["public-components"].id,
      name: "Gear set",
      accessMode: "inherited",
      ownerIds: [alice.id],
      grants: [ownerGrant(alice)],
      tenantId,
      audit: audit(alice, "folder.create"),
    }),
  );
  // A document in the Diagrams section, stored as a save at this schema left it: today's
  // services no longer know the former section slots, so they are not asked to write there.
  const runbook = await fixture((tx) =>
    tx.documents.createWithRevision({
      folderId: area.children["public-diagrams"].id,
      ownerId: erin.id,
      title: "Runbook",
      kind: "doc",
      visibility: "shared",
      revision: {
        sourceBytes: Buffer.from("# Runbook\n"),
        actorId: erin.id,
        valid: true,
        schemaVersion: "1",
        rendererVersion: "fixture",
      },
      audit: audit(erin, "public-assets-migration.fixture", {}),
    }),
  );

  const released = [
    [erin, "public-diagrams"],
    [alice, "public-documents"],
    [alice, "public-components"],
  ].map(([who, slot]) => [who, slot, area.children[slot]]);
  const releasedIds = new Set(released.map(([, , f]) => f.id));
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
  assert.equal(before.folders.length, 1 + 4 + 1);
  assert.equal(
    before.folders.filter((f) => f.slot === "public-assets").length,
    0,
  );

  assert.deepEqual(
    await migrateManaged({ connectionString: url.href, ssl: false }),
    migratedFrom(position),
  );
  const after = await snapshot();
  const assets = after.folders.find((f) => f.slot === "public-assets");

  await t.test("the migration applies and records its version", async () => {
    assert.equal(
      Number(
        await scalar("SELECT max(version)::int AS v FROM schema_migrations"),
      ),
      SUPPORTED_SCHEMA_VERSION,
    );
  });

  await t.test(
    "Assets is a fixed child of the Public root, owned by the root's owners",
    async () => {
      assert.ok(assets, "Assets exists");
      assert.equal(assets.parent_id, area.root.id);
      assert.equal(assets.name, "Assets");
      assert.equal(assets.access_mode, "inherited");
      assert.equal(after.folders.length, before.folders.length + 1);
      assert.deepEqual(
        after.owners.filter((o) => o.folder_id === assets.id),
        [{ folder_id: assets.id, subject_id: alice.id }],
      );
      assert.deepEqual(
        after.grants.filter((g) => g.folder_id === assets.id),
        [
          {
            folder_id: assets.id,
            tenant_id: tenantId,
            principal_type: "user",
            object_id: alice.objectId,
            role: "folder-owner",
          },
        ],
      );
      assert.deepEqual(
        await table(
          `SELECT actor_id,resource_version,request_id,details FROM audit WHERE action='folder.area.create' AND resource_id='${assets.id}'`,
        ),
        [
          {
            actor_id: alice.id,
            resource_version: "1",
            request_id: "migration-063-public-assets",
            details: { slot: "public-assets", from: "migration-063" },
          },
        ],
      );
    },
  );

  await t.test(
    "every former section moves below Assets and keeps everything but its slot",
    async () => {
      assert.equal(
        after.folders.filter((f) => FORMER_SECTIONS[f.slot]).length,
        0,
      );
      for (const old of before.folders) {
        const now = after.folders.find((f) => f.id === old.id);
        if (!releasedIds.has(old.id)) {
          assert.deepEqual(now, old, old.name);
          continue;
        }
        const next = BigInt(old.version) + 1n;
        const { updated_at: movedAt, ...rest } = now;
        const { updated_at: oldAt, ...previous } = old;
        assert.deepEqual(rest, {
          ...previous,
          parent_id: assets.id,
          slot: null,
          version:
            typeof old.version === "string" ? String(next) : Number(next),
        });
        assert.equal(rest.name, FORMER_SECTIONS[old.slot]);
        assert.ok(new Date(movedAt) >= new Date(oldAt), old.name);
      }
      // The plain folder below Components and the document in Diagrams
      // stay where they were, one level deeper.
      assert.equal(
        after.folders.find((f) => f.id === gearSet.id).parent_id,
        area.children["public-components"].id,
      );
      assert.equal(
        after.documents.find((d) => d.id === runbook.id).folder_id,
        area.children["public-diagrams"].id,
      );
      for (const key of ["documents", "revisions", "publications"])
        assert.deepEqual(after[key], before[key], key);
      const withoutAssets = (rows) =>
        rows.filter((r) => r.folder_id !== assets.id);
      assert.deepEqual(withoutAssets(after.grants), before.grants);
      assert.deepEqual(withoutAssets(after.owners), before.owners);
    },
  );

  await t.test(
    "one audit row and one event per changed folder, one epoch advance",
    async () => {
      const changed = released.length + 1;
      assert.equal(after.audit, before.audit + changed);
      assert.equal(after.epoch, before.epoch + 1n);
      assert.equal(after.sequence, before.sequence + BigInt(changed));
      const rows = await table(
        "SELECT actor_id,resource_id,resource_version,request_id,details FROM audit WHERE action='folder.area.release' ORDER BY resource_id",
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
            request_id: "migration-063-public-assets",
            details: { slot, from: "migration-063", parentId: assets.id },
          }))
          .sort((a, b) => a.resource_id.localeCompare(b.resource_id)),
      );
      const events = await table(
        `SELECT resource_id FROM event_outbox WHERE type='folder.policy.changed' AND sequence>${before.sequence} ORDER BY sequence`,
      );
      assert.deepEqual(
        events.map((e) => e.resource_id),
        [assets.id, ...releasedIds].sort(),
      );
    },
  );

  await t.test(
    "the slot checks admit public-assets and no former section",
    async () => {
      const definitions = await table(
        "SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname IN ('folders_slot_check','folders_slot_name') ORDER BY conname",
      );
      assert.equal(definitions.length, 2);
      for (const { def } of definitions) {
        for (const slot of Object.keys(FORMER_SECTIONS))
          assert.ok(!def.includes(slot), def);
        assert.ok(def.includes("public-assets"), def);
        assert.ok(def.includes("public-products"), def);
      }
      for (const [slot, name] of Object.entries(FORMER_SECTIONS))
        await assert.rejects(
          fixture((tx) =>
            tx.folders.createSlotChild({
              parentId: area.root.id,
              slot,
              name,
              ownerId: alice.id,
              grants: [ownerGrant(alice)],
              tenantId,
              audit: audit(alice, AREA_CHILD_AUDIT_ACTIONS.create, { slot }),
            }),
          ),
          slot,
        );
    },
  );

  const etagOf = async (id) =>
    aggregateEtag({
      tenantId,
      kind: "folder",
      id,
      version: (await db.query("SELECT version FROM folders WHERE id=$1", [id]))
        .rows[0].version,
    });

  await t.test(
    "a later Public visit finds the same Assets and no former section",
    async () => {
      const visited = await folders.ensurePublicArea({
        actor: alice,
        requestId: randomUUID(),
      });
      assert.equal(visited.value.id, area.root.id);
      assert.equal(visited.children["public-assets"].id, assets.id);
      for (const slot of Object.keys(FORMER_SECTIONS))
        assert.equal(visited.children[slot], undefined, slot);
      assert.equal(
        (
          await db.query(
            "SELECT count(*)::int AS n FROM folders WHERE slot='public-assets'",
          )
        ).rows[0].n,
        1,
      );
    },
  );

  await t.test(
    "a former section is renamed, moved and deleted like any Public folder",
    async () => {
      const diagrams = area.children["public-diagrams"].id;
      const components = area.children["public-components"].id;
      const documents = area.children["public-documents"].id;
      const templates = area.children["public-templates"].id;
      await folders.rename({
        actor: erin,
        folderId: diagrams,
        input: { name: "Architecture" },
        ifMatch: await etagOf(diagrams),
        requestId: randomUUID(),
      });
      const preview = await moves.preview({
        actor: alice,
        kind: "folder",
        resourceId: components,
        destinationFolderId: templates,
        requestId: randomUUID(),
      });
      await moves.commit({
        actor: alice,
        kind: "folder",
        resourceId: components,
        input: {
          previewId: preview.id,
          destinationFolderId: templates,
          expectedDestinationEtag: preview.destinationEtag,
          acknowledgeExposure: preview.broadensAccess,
        },
        ifMatch: preview.sourceEtag,
        requestId: randomUUID(),
      });
      assert.deepEqual(
        await table(
          `SELECT id,name,parent_id,slot FROM folders WHERE id IN ('${diagrams}','${components}') ORDER BY name`,
        ),
        [
          {
            id: diagrams,
            name: "Architecture",
            parent_id: assets.id,
            slot: null,
          },
          {
            id: components,
            name: "Components",
            parent_id: templates,
            slot: null,
          },
        ].sort((a, b) => a.name.localeCompare(b.name)),
      );
      await folders.deleteFolder({
        actor: alice,
        folderId: documents,
        ifMatch: await etagOf(documents),
        requestId: randomUUID(),
      });
      assert.equal(
        // GitHub #16: a deleted folder is in the Trash.
        (
          await db.query(
            "SELECT 1 FROM folders WHERE id=$1 AND deleted_at IS NULL",
            [documents],
          )
        ).rowCount,
        0,
      );
    },
  );

  await t.test("a rerun applies nothing", async () => {
    assert.deepEqual(
      await migrateManaged({ connectionString: url.href, ssl: false }),
      migratedFrom(SUPPORTED_SCHEMA_VERSION),
    );
  });
});
