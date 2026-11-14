import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import {
  AREA_CHILD_AUDIT_ACTIONS,
  DESIGN_ROOT_AUDIT_ACTION,
  createFolderServices,
} from "../../server/managed/folder-services.mjs";
import { DESIGN_AREA_CHILDREN } from "../../server/managed/area-slots.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { everyoneSignedIn } from "../../server/managed/policy.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import {
  readStarterDesigns,
  seedStarterDesigns,
} from "../../server/managed/starter-seed.mjs";
import { stageStarterContent } from "../build-managed.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

/**
 * The Design area on PostgreSQL (DG-320, RS-27 concept §2.1 and §2.3). On a
 * freshly migrated tenant there is no Design root; a non-administrator's
 * first visit is refused and writes nothing, and an administrator's first
 * visit creates the root (slot design-root, restricted, the administrator
 * as owner, an everyone-signed-in reader grant) and its three sections
 * Themes, Story designs and Document designs, exactly once even when two
 * visits race. Everyone signed in then reads the root and every section. A
 * person without a design-owner grant creates nothing there. A person an
 * administrator names as a co-owner of the Design root writes in every
 * section; one named on the Themes section writes in Themes and below it
 * and nowhere else. A design owner cannot name further design owners; only
 * an administrator changes the grants of the root and the sections. The
 * page's `defaults` answer a default only to someone who may read its current
 * publication: null for a reader the design's folder keeps out.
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
const SECTIONS = Object.entries(DESIGN_AREA_CHILDREN);

test("Design area: provisioning, reading and design owners on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_design_area_${randomUUID().replaceAll("-", "")}`;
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
    bob = await employee("Bob"),
    carol = await employee("Carol"),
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
  const folders = createFolderServices({
    ...settings,
    directory,
    administratorEvidence,
  });
  // As composition builds them: with the administrator evidence, so `viewer.administrator`
  // reports Erin's group membership.
  const reads = createManagedReadServices({
    ...settings,
    administratorEvidence,
  });

  const selection = (who) => ({
    type: "user",
    tenantId,
    objectId: who.objectId,
  });
  const ownerGrant = (who) => ({
    principal: selection(who),
    role: "folder-owner",
  });
  const everyoneReader = {
    principal: everyoneSignedIn(tenantId),
    role: "reader",
  };
  const ensure = (who) =>
    folders.ensureDesignArea({ actor: who, requestId: randomUUID() });
  const area = (who) =>
    reads.designArea({ actor: who, position: null, limit: 50 });
  const folderOf = (who, folderId) => reads.folder({ actor: who, folderId });
  const create = (who, parentId, folderName) =>
    folders.create({
      actor: who,
      input: {
        parentId,
        name: folderName,
        accessMode: "inherited",
        owners: [selection(who)],
        grants: [ownerGrant(who)],
      },
      requestId: randomUUID(),
    });
  const setOwners = async (who, folderId, accessMode, owners, extra = []) =>
    folders.setGrants({
      actor: who,
      folderId,
      input: {
        accessMode,
        owners: owners.map(selection),
        grants: [...owners.map(ownerGrant), ...extra],
      },
      ifMatch: (await folderOf(erin, folderId)).etag,
      requestId: randomUUID(),
    });
  const count = async () =>
    (
      await db.query(
        "SELECT (SELECT count(*)::int FROM folders) AS folders,(SELECT count(*)::int FROM folder_grants) AS grants,(SELECT count(*)::int FROM audit) AS audit",
      )
    ).rows[0];
  const audits = async (action) =>
    (await db.query("SELECT details FROM audit WHERE action=$1", [action]))
      .rows;

  // A fresh tenant has no Design root: nobody reads one, and a person who is
  // not an administrator cannot create it and writes nothing by trying.
  const before = await count();
  await assert.rejects(area(alice), { code: "not-found" });
  await assert.rejects(ensure(alice), { code: "forbidden" });
  assert.deepEqual(await count(), before);

  // An administrator's first visit creates the root and the three sections,
  // once, also when two visits race.
  const [first, second] = await Promise.all([ensure(erin), ensure(erin)]);
  assert.equal(first.value.id, second.value.id);
  const rootId = first.value.id;
  const rows = (
    await db.query(
      "SELECT id,parent_id,name,slot,access_mode FROM folders WHERE slot LIKE 'design-%' ORDER BY slot",
    )
  ).rows;
  assert.equal(rows.length, 4);
  const root = rows.find((r) => r.slot === "design-root");
  assert.deepEqual(
    { ...root, id: undefined },
    {
      id: undefined,
      parent_id: null,
      name: "Design",
      slot: "design-root",
      access_mode: "restricted",
    },
  );
  assert.equal(root.id, rootId);
  const sectionIds = {};
  for (const [slot, title] of SECTIONS) {
    const row = rows.find((r) => r.slot === slot);
    assert.ok(row, slot);
    assert.equal(row.parent_id, rootId, slot);
    assert.equal(row.name, title, slot);
    sectionIds[slot] = row.id;
  }
  assert.deepEqual(
    (
      await db.query(
        "SELECT principal_type,role FROM folder_grants WHERE folder_id=$1 ORDER BY principal_type,role",
        [rootId],
      )
    ).rows.map((r) => [r.principal_type, r.role]),
    [
      ["everyone-signed-in", "reader"],
      ["user", "folder-owner"],
    ],
  );
  assert.deepEqual(
    (
      await db.query(
        "SELECT subject_id FROM folder_owners WHERE folder_id=$1",
        [rootId],
      )
    ).rows.map((r) => r.subject_id),
    [erin.id],
  );
  assert.equal((await audits(DESIGN_ROOT_AUDIT_ACTION)).length, 1);
  assert.equal((await audits(AREA_CHILD_AUDIT_ACTIONS.create)).length, 3);
  // A later visit by anyone signed in answers the area and writes nothing.
  const provisioned = await count();
  assert.equal((await ensure(alice)).value.id, rootId);
  assert.equal((await ensure(erin)).value.id, rootId);
  assert.deepEqual(await count(), provisioned);

  // Every signed-in account reads the root and every section.
  for (const who of [alice, bob, carol, erin]) {
    const page = await area(who);
    assert.equal(page.root.value.id, rootId);
    assert.equal(page.root.value.slot, "design-root");
    assert.deepEqual(
      page.items.map((f) => f.slot).sort(),
      Object.keys(DESIGN_AREA_CHILDREN).sort(),
    );
    for (const id of Object.values(sectionIds))
      assert.equal((await folderOf(who, id)).value.id, id);
  }

  // Opening the area names nobody (DG-320 fix round 1): Erin's owner grants
  // on the root and the sections carry the provisioning mark (migration
  // 081), so she is the owner of record but no design owner; she manages the
  // area only through her administrator evidence.
  assert.deepEqual(
    (
      await db.query(
        "SELECT f.slot,g.object_id,g.provisioned FROM folder_grants g JOIN folders f ON f.id=g.folder_id WHERE f.slot LIKE 'design-%' AND g.principal_type='user' ORDER BY f.slot",
      )
    ).rows,
    [...Object.keys(DESIGN_AREA_CHILDREN), "design-root"]
      .sort()
      .map((slot) => ({ slot, object_id: erin.objectId, provisioned: true })),
  );
  const designOwnerGrants = async () =>
    (
      await db.query(
        "SELECT count(*)::int AS n FROM folder_grants g JOIN folders f ON f.id=g.folder_id WHERE f.slot LIKE 'design-%' AND g.principal_type='user' AND g.role='folder-owner' AND NOT g.provisioned",
      )
    ).rows[0].n;
  assert.equal(await designOwnerGrants(), 0);

  // Without a design-owner grant nobody but an administrator writes there.
  // A refused folder command answers 404 like every folder denial
  // (docs/managed-policy.md: a known-resource 403 needs prior authorized
  // existence, and Public's sections answer the same); only opening the
  // area itself refuses a non-administrator with 403.
  for (const id of [rootId, ...Object.values(sectionIds)])
    for (const who of [alice, bob, carol])
      await assert.rejects(create(who, id, "Not mine"), { code: "not-found" });

  // An administrator names Bob a design owner of the whole area and Carol
  // one of Themes alone.
  await setOwners(erin, rootId, "restricted", [erin, bob], [everyoneReader]);
  const themes = sectionIds["design-themes"];
  await setOwners(erin, themes, "inherited", [erin, carol]);

  // Bob writes in every section.
  for (const id of Object.values(sectionIds))
    assert.equal(
      (await create(bob, id, "Bob's work")).value.parentId,
      id,
      "a whole-area design owner writes in every section",
    );
  // Carol writes in Themes and below it, and nowhere else in Design.
  const brand = (await create(carol, themes, "Brand")).value;
  assert.equal(brand.parentId, themes);
  assert.equal(
    (await create(carol, brand.id, "Logos")).value.parentId,
    brand.id,
  );
  for (const id of [
    rootId,
    sectionIds["design-stories"],
    sectionIds["design-documents"],
  ])
    await assert.rejects(create(carol, id, "Elsewhere"), { code: "not-found" });
  // DG-325: the area's viewer hint says the same: who may change which
  // section, who is an administrator, and each section's named design owners
  // as people (Erin's provisioning grant names nobody); no default is set yet.
  const viewerOf = async (who) => {
    const page = await area(who);
    assert.deepEqual(page.defaults, {
      theme: null,
      "story-template": null,
      "document-design": null,
    });
    return {
      administrator: page.viewer.administrator,
      changes: page.viewer.sections
        .filter((v) => v.changes)
        .map((v) => v.folderId)
        .sort(),
      owners: Object.fromEntries(
        page.viewer.sections.map((v) => [
          v.folderId,
          v.owners.map((o) => o.id).sort(),
        ]),
      ),
    };
  };
  const allSections = Object.values(sectionIds).sort();
  const namedOwners = {
    [themes]: [bob.id, carol.id].sort(),
    [sectionIds["design-stories"]]: [bob.id],
    [sectionIds["design-documents"]]: [bob.id],
  };
  assert.deepEqual(await viewerOf(alice), {
    administrator: false,
    changes: [],
    owners: namedOwners,
  });
  assert.deepEqual(await viewerOf(bob), {
    administrator: false,
    changes: allSections,
    owners: namedOwners,
  });
  assert.deepEqual(await viewerOf(carol), {
    administrator: false,
    changes: [themes],
    owners: namedOwners,
  });
  assert.deepEqual(await viewerOf(erin), {
    administrator: true,
    changes: allSections,
    owners: namedOwners,
  });
  // Alice still reads everything and writes nothing.
  assert.equal((await folderOf(alice, brand.id)).value.id, brand.id);
  for (const id of [rootId, ...Object.values(sectionIds), brand.id])
    await assert.rejects(create(alice, id, "Not mine"), { code: "not-found" });

  // A design owner cannot name further design owners: only an administrator
  // changes the grants of the root or a section.
  const stories = sectionIds["design-stories"];
  await assert.rejects(setOwners(bob, stories, "inherited", [erin, alice]), {
    code: "not-found",
  });
  await assert.rejects(
    setOwners(bob, rootId, "restricted", [erin, bob, alice], [everyoneReader]),
    { code: "not-found" },
  );
  await assert.rejects(setOwners(carol, themes, "inherited", [erin, alice]), {
    code: "not-found",
  });
  await assert.rejects(create(alice, stories, "Still not mine"), {
    code: "not-found",
  });

  // Erin leaves the administrators. Her provisioning grant never made her a
  // design owner, so she now creates nothing in the area she opened.
  const dave = await employee("Dave", [adminGroup]);
  erin.groupIds = [];
  evidence.set(erin.objectId, { ...evidence.get(erin.objectId), groupIds: [] });
  for (const id of [rootId, ...Object.values(sectionIds)])
    await assert.rejects(create(erin, id, "Former admin"), {
      code: "not-found",
    });
  assert.equal((await ensure(erin)).value.id, rootId);

  // Another administrator removes Bob and Carol: the area has no design
  // owner at all and keeps working. Erin's kept grant keeps its mark.
  await setOwners(dave, rootId, "restricted", [erin], [everyoneReader]);
  await setOwners(dave, themes, "inherited", [erin]);
  assert.equal(await designOwnerGrants(), 0);
  for (const id of [rootId, ...Object.values(sectionIds)]) {
    for (const who of [alice, bob, carol, erin])
      await assert.rejects(create(who, id, "No owner"), { code: "not-found" });
    assert.equal((await folderOf(alice, id)).value.id, id);
  }
  assert.equal((await area(bob)).root.value.id, rootId);
  assert.equal((await ensure(alice)).value.id, rootId);
  assert.equal(
    (await create(dave, stories, "Dave's work")).value.parentId,
    stories,
    "an administrator writes in an area without design owners",
  );

  // The administrator names Bob again: Bob writes; removing him leaves zero
  // design owners once more, and Bob writes nothing.
  await setOwners(dave, rootId, "restricted", [erin, bob], [everyoneReader]);
  assert.equal(await designOwnerGrants(), 1);
  assert.equal(
    (await create(bob, stories, "Bob again")).value.parentId,
    stories,
  );
  await setOwners(dave, rootId, "restricted", [erin], [everyoneReader]);
  assert.equal(await designOwnerGrants(), 0);
  await assert.rejects(create(bob, stories, "Bob gone"), { code: "not-found" });

  // DG-325: `defaults` names a default only to someone who may read its current publication. On
  // the seeded release designs everyone reads all of them. Policy keeps the Design area's sections
  // readable by everyone (a section is always inherited), so a default turns unreadable only when
  // its design sits in a folder the reader is not admitted to. A move refuses to take the current
  // default out of the area (`design-default-in-use`), but a default can still get there: old
  // default A moves out, then current default B is trashed, so `defaults` falls back to A; a
  // restore after its folder moved does the same. Older data can hold it too. The test goes
  // through the repository to reach that state. Its ID stays with the people that folder admits,
  // and the theme's is unaffected. Moving it back brings it back.
  const starter = await mkdtemp(join(tmpdir(), "atlas-design-area-"));
  t.after(() => rm(starter, { recursive: true, force: true }));
  const staged = join(starter, "starter-content");
  await stageStarterContent({
    from: fileURLToPath(new URL("../../", import.meta.url)),
    outDir: staged,
  });
  await seedStarterDesigns({
    store,
    tenantId,
    directory,
    administratorEvidence,
    actor: dave,
    designs: await readStarterDesigns(staged),
  });
  const seeded = (await area(dave)).defaults;
  assert.ok(seeded.theme);
  assert.ok(seeded["document-design"]);
  assert.deepEqual((await area(alice)).defaults, seeded);
  const closed = (
    await folders.create({
      actor: dave,
      input: {
        parentId: null,
        name: "Carol's closed folder",
        accessMode: "restricted",
        owners: [selection(carol)],
        grants: [ownerGrant(carol)],
      },
      requestId: randomUUID(),
    })
  ).value;
  const moveDefaultDesign = (folderId) =>
    store.transaction(
      async (tx) => {
        const id = seeded["document-design"];
        const { version } = await tx.documents.get(id);
        await tx.documents.move({
          id,
          expectedVersion: version,
          folderId,
          audit: { actorId: dave.id, action: "fixture", requestId: "m" },
        });
      },
      { policyMutation: true },
    );
  const { rows: designHome } = await db.query(
    "SELECT folder_id FROM documents WHERE id=$1",
    [seeded["document-design"]],
  );
  await moveDefaultDesign(closed.id);
  assert.deepEqual((await area(alice)).defaults, {
    ...seeded,
    "document-design": null,
  });
  assert.deepEqual((await area(carol)).defaults, seeded);
  await moveDefaultDesign(designHome[0].folder_id);
  assert.deepEqual((await area(alice)).defaults, seeded);

  // The Design area is never an orphan (DG-320 N6): when its owner of record
  // leaves, its folders stay off the orphan list, which still lists her own
  // team folder (an administrator creates top-level folders; Dave names
  // Erin its only owner).
  const team = (
    await folders.create({
      actor: dave,
      input: {
        parentId: null,
        name: "Erin's team",
        accessMode: "restricted",
        owners: [selection(erin)],
        grants: [ownerGrant(erin)],
      },
      requestId: randomUUID(),
    })
  ).value;
  await db.query(
    "UPDATE subjects SET eligibility_revoked_at=clock_timestamp() WHERE id=$1",
    [erin.id],
  );
  evidence.delete(erin.objectId);
  const listed = [];
  for (let position = null; ;) {
    const page = await folders.listOrphanedFolders({
      actor: dave,
      position,
      limit: 50,
    });
    listed.push(...page.items.map((f) => f.id));
    if (page.exhausted) break;
    position = page.nextPosition;
  }
  assert.ok(listed.includes(team.id), JSON.stringify(listed));
  for (const id of [rootId, ...Object.values(sectionIds)])
    assert.ok(!listed.includes(id), id);
});
