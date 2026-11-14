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
import { EVERYONE_SIGNED_IN } from "../../server/managed/policy.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import {
  MIGRATION_FILES,
  SUPPORTED_SCHEMA_VERSION,
  migratedFrom,
  prefixMigration,
} from "./migration-expectations.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

/**
 * Migration "Catalog as its own top-level area" (DG-299, owner decision
 * 2026-11-01) on PostgreSQL. A database stopped just before it, through the
 * real runner, holds a Public root owned by Alice (an administrator) and
 * readable by everyone signed in, with a Catalog section (slot
 * public-catalog) owned by Erin alone, a plain folder below the section and a
 * registered shared catalog entry in the section. After the full migration:
 * the section keeps its id, name, contents and registration and becomes the
 * Catalog root (slot catalog-root, no parent, restricted), its version
 * advanced by one with one folder.area.promote audit row (acted by its first
 * owner by id, naming the old and new slot and the former parent); it holds
 * the Public root's owners (with their folder-owner grants) and every other
 * Public root grant beside its own, so nobody loses or gains access; one
 * folder.policy.changed event is emitted and the policy epoch advances once;
 * everything else is unchanged. The checks refuse a new public-catalog
 * folder and a second Catalog root; an entry registers in any folder of the
 * Catalog area, and a registered entry may move within the area but not out
 * of it. A rerun applies nothing. A database without a Catalog section
 * changes nothing but the checks, and an administrator's first visit then
 * creates the Catalog root.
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
const REQUEST = "migration-064-catalog-area";
// Found by name, not number: the file is renumbered when branches merge.
const CATALOG_FILE = MIGRATION_FILES.find((f) =>
  f.endsWith("-catalog-area.sql"),
);
const position = MIGRATION_FILES.indexOf(CATALOG_FILE);
const desc = (role, vendor) => ({ format: "atlas-catalog-v1", role, vendor });

/** A fresh database migrated to just before the Catalog area migration. */
async function databaseBefore(t, label) {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_catalog_area_${label}_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  const prefixDirectory = await mkdtemp(
    join(tmpdir(), "atlas-catalog-area-migrations-"),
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
  const everyoneReader = () => ({
    id: randomUUID(),
    role: "reader",
    principal: { tenantId, type: EVERYONE_SIGNED_IN, objectId: tenantId },
  });
  const audit = (who, action = "catalog.fixture", details) => ({
    actorId: who.id,
    action,
    requestId: randomUUID(),
    details,
  });
  const fixture = (work) => store.transaction(work, { policyMutation: true });
  const createRoot = () =>
    fixture(
      async (tx) =>
        (
          await tx.folders.createPublicRoot({
            ownerId: alice.id,
            grants: [ownerGrant(alice), everyoneReader()],
            tenantId,
            audit: audit(alice, PUBLIC_ROOT_AUDIT_ACTION, {
              kind: "public-root",
              authority: "fixture",
            }),
          })
        ).value,
    );
  const administratorEvidence = createGroupAdministratorEvidence({
    tenantId,
    groupObjectId: adminGroup,
  });
  // The directory a folder create inspects its named owners through: each
  // employee, current and eligible.
  const people = new Map([alice, erin].map((who) => [who.objectId, who]));
  const directory = {
    operationTimeoutMs: 1000,
    async inspect(objectId) {
      const found = people.get(objectId);
      if (!found) throw new IdentityError("authentication-required");
      return { ...found, sessionId: undefined, sessionVersion: undefined };
    },
    async inspectGroup() {
      return undefined;
    },
  };
  const folders = createFolderServices({
    store,
    tenantId,
    clock: Date.now,
    administratorEvidence,
    directory,
  });
  const selection = (who) => ({
    type: "user",
    tenantId,
    objectId: who.objectId,
  });
  // An ordinary folder `who` creates and owns alone, through the service.
  const plainFolder = async (who, parentId, name) =>
    (
      await folders.create({
        actor: who,
        input: {
          parentId,
          name,
          accessMode: "inherited",
          owners: [selection(who)],
          grants: [{ principal: selection(who), role: "folder-owner" }],
        },
        requestId: randomUUID(),
      })
    ).value;
  const catalogEntry = (folderId, descriptor) =>
    store.transaction((tx) =>
      tx.documents.create({
        folderId,
        ownerId: alice.id,
        title: `Entry ${descriptor.vendor}`,
        kind: "catalog-entry",
        visibility: "shared",
        catalogSource: descriptor,
        revision: {
          sourceBytes: Buffer.from(`name: ${descriptor.vendor}\n`),
          actorId: alice.id,
          schemaVersion: "1",
          rendererVersion: "fixture",
          valid: true,
        },
        audit: audit(alice),
      }),
    );
  const register = (documentId, descriptor) =>
    fixture((tx) =>
      tx.catalogs.register({ documentId, descriptor, audit: audit(alice) }),
    );
  const table = async (sql, values) => (await db.query(sql, values)).rows;
  const scalar = async (sql) => (await db.query(sql)).rows[0].v;
  const snapshot = async () => ({
    folders: await table(
      "SELECT id,parent_id,name,slot,access_mode,personal_owner_id,version,policy_revision,updated_at FROM folders ORDER BY id",
    ),
    documents: await table(
      "SELECT id,folder_id,version,head_revision_id,publication_id,updated_at FROM documents ORDER BY id",
    ),
    registrations: await table(
      "SELECT role,vendor,document_id,generation FROM catalog_registrations ORDER BY document_id",
    ),
    grants: await table(
      "SELECT folder_id,tenant_id,principal_type,object_id,role FROM folder_grants ORDER BY folder_id,principal_type,object_id,role",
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
  const migrate = async () =>
    assert.deepEqual(
      await migrateManaged({ connectionString: url.href, ssl: false }),
      migratedFrom(position),
    );
  return {
    db,
    url,
    store,
    alice,
    erin,
    ownerGrant,
    audit,
    fixture,
    createRoot,
    folders,
    catalogEntry,
    register,
    table,
    snapshot,
    migrate,
    selection,
    plainFolder,
  };
}

test("migration Catalog area: the Public Catalog section becomes the Catalog root on PostgreSQL", async (t) => {
  assert.ok(CATALOG_FILE, "the Catalog area migration exists");
  const {
    db,
    url,
    alice,
    erin,
    ownerGrant,
    audit,
    fixture,
    createRoot,
    folders,
    plainFolder,
    catalogEntry,
    register,
    table,
    snapshot,
    migrate,
  } = await databaseBefore(t, "promote");

  // Fixtures written with the repository calls the earlier provisioning made.
  const root = await createRoot();
  const section = await fixture(
    async (tx) =>
      (
        await tx.folders.createSlotChild({
          parentId: root.id,
          slot: "public-catalog",
          name: "Catalog",
          ownerId: erin.id,
          grants: [ownerGrant(erin)],
          tenantId,
          audit: audit(erin, AREA_CHILD_AUDIT_ACTIONS.create, {
            slot: "public-catalog",
          }),
        })
      ).value,
  );
  // Erin owns the section alone; she adds the plain folder below it, written like the
  // others: today's services no longer know the former section slot.
  const clouds = await fixture((tx) =>
    tx.folders.create({
      parentId: section.id,
      name: "Clouds",
      accessMode: "inherited",
      ownerIds: [erin.id],
      grants: [ownerGrant(erin)],
      tenantId,
      audit: audit(erin, "folder.create"),
    }),
  );
  const aws = desc("vendor", "aws");
  const entryId = (await catalogEntry(section.id, aws)).id;
  await register(entryId, aws);

  const before = await snapshot();
  const sectionBefore = before.folders.find((f) => f.id === section.id);
  assert.equal(sectionBefore.slot, "public-catalog");
  assert.equal(sectionBefore.parent_id, root.id);
  assert.equal(before.registrations.length, 1);

  await migrate();
  const after = await snapshot();
  const promoted = after.folders.find((f) => f.id === section.id);

  await t.test("the migration applies and records its version", async () => {
    assert.equal(
      (await table("SELECT max(version)::int AS v FROM schema_migrations"))[0]
        .v,
      SUPPORTED_SCHEMA_VERSION,
    );
  });

  await t.test(
    "the section becomes the Catalog root and keeps its id and name",
    async () => {
      assert.equal(promoted.slot, "catalog-root");
      assert.equal(promoted.parent_id, null);
      assert.equal(promoted.access_mode, "restricted");
      assert.equal(promoted.name, "Catalog");
      assert.equal(Number(promoted.version), Number(sectionBefore.version) + 1);
      assert.notEqual(promoted.policy_revision, sectionBefore.policy_revision);
      assert.equal(after.folders.length, before.folders.length);
      assert.equal(
        after.folders.filter((f) => f.slot === "catalog-root").length,
        1,
      );
      assert.equal(
        after.folders.filter((f) => f.slot === "public-catalog").length,
        0,
      );
    },
  );

  await t.test(
    "it holds the Public root's owners and grants beside its own",
    async () => {
      assert.deepEqual(
        after.owners
          .filter((o) => o.folder_id === section.id)
          .map((o) => o.subject_id),
        [alice.id, erin.id].sort(),
      );
      const grants = after.grants
        .filter((g) => g.folder_id === section.id)
        .map((g) => `${g.principal_type}:${g.object_id}:${g.role}`)
        .sort();
      assert.deepEqual(
        grants,
        [
          `user:${alice.objectId}:folder-owner`,
          `user:${erin.objectId}:folder-owner`,
          `everyone-signed-in:${tenantId}:reader`,
        ].sort(),
      );
      // The Public root itself is unchanged.
      const rootOnly = (s) => s.filter((g) => g.folder_id === root.id);
      assert.deepEqual(rootOnly(after.grants), rootOnly(before.grants));
      assert.deepEqual(rootOnly(after.owners), rootOnly(before.owners));
    },
  );

  await t.test(
    "one audited folder change, one policy event, one epoch step",
    async () => {
      assert.deepEqual(
        await table(
          "SELECT actor_id,resource_id,resource_version,details FROM audit WHERE action='folder.area.promote' AND request_id=$1",
          [REQUEST],
        ),
        [
          {
            actor_id: [alice.id, erin.id].sort()[0],
            resource_id: section.id,
            resource_version: String(Number(sectionBefore.version) + 1),
            details: {
              slot: "public-catalog",
              newSlot: "catalog-root",
              from: "migration-064",
              parentId: root.id,
            },
          },
        ],
      );
      assert.deepEqual(
        await table(
          "SELECT type,resource_id FROM event_outbox WHERE request_id=$1",
          [REQUEST],
        ),
        [{ type: "folder.policy.changed", resource_id: section.id }],
      );
      assert.equal(after.epoch, before.epoch + 1n);
      assert.equal(after.sequence, before.sequence + 1n);
      assert.equal(after.audit, before.audit + 1);
    },
  );

  await t.test(
    "contents, registrations and every other folder stay unchanged",
    async () => {
      assert.deepEqual(after.documents, before.documents);
      assert.deepEqual(after.registrations, before.registrations);
      const others = (s) => s.folders.filter((f) => f.id !== section.id);
      assert.deepEqual(others(after), others(before));
      const otherRows = (rows) =>
        rows.filter((r) => r.folder_id !== section.id);
      assert.deepEqual(otherRows(after.grants), otherRows(before.grants));
      assert.deepEqual(otherRows(after.owners), otherRows(before.owners));
      assert.equal(
        after.folders.find((f) => f.id === clouds.id).parent_id,
        section.id,
      );
    },
  );

  await t.test(
    "the checks refuse a new public-catalog section and a second Catalog root",
    async () => {
      const insert = (parentId, slot, accessMode) =>
        db.query(
          "INSERT INTO folders(id,parent_id,name,slot,access_mode,policy_revision) VALUES($1,$2,'Catalog',$3,$4,gen_random_uuid())",
          [randomUUID(), parentId, slot, accessMode],
        );
      await assert.rejects(insert(root.id, "public-catalog", "inherited"), {
        code: "23514",
      });
      await assert.rejects(insert(null, "catalog-root", "restricted"), (e) =>
        ["23505", "23514"].includes(e.code),
      );
      await assert.rejects(insert(root.id, "catalog-root", "inherited"), (e) =>
        ["23505", "23514"].includes(e.code),
      );
    },
  );

  await t.test(
    "an entry registers in any Catalog folder and moves only within the area",
    async () => {
      const gcp = desc("vendor", "gcp");
      const nested = await catalogEntry(clouds.id, gcp);
      await register(nested.id, gcp);
      assert.equal(
        (
          await table(
            "SELECT 1 FROM catalog_registrations WHERE document_id=$1",
            [nested.id],
          )
        ).length,
        1,
      );
      // Outside the Catalog area a registration is refused.
      const azure = desc("vendor", "azure");
      const outside = await plainFolder(alice, root.id, "Elsewhere");
      await assert.rejects(
        catalogEntry(outside.id, azure).then((d) => register(d.id, azure)),
        (e) =>
          [e, e.cause].some((x) =>
            /registration requires a live shared catalog descriptor in the Catalog/.test(
              String(x?.message),
            ),
          ),
      );
      // The place guard alone, each move rolled back.
      const move = async (folderId) => {
        await db.query("BEGIN");
        try {
          await db.query(
            "UPDATE documents SET folder_id=$1, version=version+1 WHERE id=$2",
            [folderId, entryId],
          );
        } finally {
          await db.query("ROLLBACK");
        }
      };
      await move(clouds.id);
      await assert.rejects(move(outside.id), {
        code: "23514",
        message: "registered catalog entry stays in the Catalog",
      });
    },
  );

  await t.test("a rerun applies nothing", async () => {
    assert.deepEqual(
      await migrateManaged({ connectionString: url.href, ssl: false }),
      migratedFrom(SUPPORTED_SCHEMA_VERSION),
    );
  });
});

test("migration Catalog area: a database without a Catalog section changes only its checks", async (t) => {
  assert.ok(CATALOG_FILE, "the Catalog area migration exists");
  const { alice, erin, createRoot, folders, snapshot, migrate } =
    await databaseBefore(t, "empty");
  await createRoot();
  const before = await snapshot();
  assert.equal(
    before.folders.filter((f) => f.slot === "public-catalog").length,
    0,
  );
  await migrate();
  assert.deepEqual(await snapshot(), before);

  // The runtime creates the Catalog root on an administrator's first visit;
  // nobody else may create it.
  await assert.rejects(
    folders.ensureCatalogArea({ actor: erin, requestId: randomUUID() }),
    { code: "forbidden" },
  );
  const created = (
    await folders.ensureCatalogArea({ actor: alice, requestId: randomUUID() })
  ).value;
  assert.equal(created.slot, "catalog-root");
  assert.equal(created.parentId, null);
  assert.equal(created.accessMode, "restricted");
});

test("migration Catalog area: only an own owner grant on an ordinary Catalog folder curates", async (t) => {
  // `ownsInCatalog` (DG-299), the catalog page's write gate hint: a
  // folder-owner grant of the person's own on a slot-less folder whose root
  // is the Catalog root. A grant on a fixed folder (the Public or Catalog
  // root) or on a folder outside the Catalog tree does not count.
  const { store, alice, erin, createRoot, folders, migrate } =
    await databaseBefore(t, "curators");
  const root = await createRoot();
  await migrate();
  const catalog = (
    await folders.ensureCatalogArea({ actor: alice, requestId: randomUUID() })
  ).value;
  const owns = (who) =>
    store.read((tx) =>
      tx.readModels
        .withMetadataBudget({ maxBytes: "16000000" })
        .folders.ownsInCatalog({ tenantId, objectId: who.objectId }),
    );
  const selection = (who) => ({
    type: "user",
    tenantId,
    objectId: who.objectId,
  });
  const create = async (parentId, name, owners) =>
    (
      await folders.create({
        actor: alice,
        input: {
          parentId,
          name,
          accessMode: "inherited",
          owners: owners.map(selection),
          grants: owners.map((who) => ({
            principal: selection(who),
            role: "folder-owner",
          })),
        },
        requestId: randomUUID(),
      })
    ).value;
  // Alice owns the Public and the Catalog root: fixed folders only.
  assert.equal(await owns(alice), false);
  assert.equal(await owns(erin), false);
  // A grant on an ordinary Public folder is outside the Catalog tree.
  await create(root.id, "Team", [alice, erin]);
  assert.equal(await owns(alice), false);
  assert.equal(await owns(erin), false);
  // A grant on an ordinary Catalog folder counts, also two levels down.
  const vendors = await create(catalog.id, "Vendors", [alice]);
  assert.equal(await owns(alice), true);
  assert.equal(await owns(erin), false);
  await create(vendors.id, "Cloud", [alice, erin]);
  assert.equal(await owns(erin), true);
});
