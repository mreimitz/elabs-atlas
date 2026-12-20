import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createDeletionServices } from "../../server/managed/deletion-services.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import {
  PURGE_FOREIGN_KEYS,
  readPurgeSchema,
  runTrashPurge,
} from "../../server/managed/trash-purge.mjs";
import {
  addRows,
  createStore,
  setRows,
} from "../../server/managed/table-rows.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { groupId, tenantId } from "../tests/helpers/identity-harness.mjs";

/**
 * DG-125 milestones 2 and 3: the permanent Trash purge on PostgreSQL. Built
 * and switched off (owner decision 2026-12-01): without a period it refuses;
 * with one (here 30 days, a test value, never a recorded policy) it removes
 * only entries deleted at or before the cutoff, never a revision or image a
 * kept document still uses, never an area slot (DG-126), one transaction per
 * entry with a receipt and an audit row. Migration 123's unlock lets a
 * DELETE through only in the transaction that wrote its own receipt, and
 * neither atlas_runtime nor atlas_backup can write one.
 */
const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const PERIOD = 30;
const code = (c) => (e) => e.code === c;
const sha = (text) =>
  `sha256:${createHash("sha256").update(text).digest("hex")}`;
const revision = (actorId) => ({
  sourceBytes: Buffer.from("diagram: '1'\n"),
  actorId,
  valid: true,
  schemaVersion: "1",
  rendererVersion: "fixture",
});

async function database(t, label) {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_${label}_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const purger = new pg.Client({ connectionString: url.href });
  await purger.connect();
  await db.query("SET TIME ZONE 'UTC'");
  const cleanups = [];
  t.after(async () => {
    await purger.end();
    await db.end();
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    for (const cleanup of cleanups.reverse()) await cleanup(admin);
    await admin.end();
  });
  return { store, db, purger, cleanups };
}

test("Trash purge on PostgreSQL: off without a period, cutoff boundary, kept references, slots, races, receipts, unlock scope", async (t) => {
  const { store, db, purger, cleanups } = await database(t, "trash_purge");
  const now = Date.now();
  /** Fixture writes that bypass the history guards (as managed-locks does). */
  const fixture = async (sql, values) => {
    await db.query("BEGIN");
    try {
      await db.query("SET LOCAL session_replication_role = replica");
      const result = await db.query(sql, values);
      await db.query("COMMIT");
      return result;
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    }
  };
  async function person(displayName) {
    const s = await store.transaction((tx) =>
      tx.subjects.upsert({ tenantId, objectId: randomUUID(), displayName }),
    );
    const session = await store.transaction((tx) =>
      tx.sessions.create({
        subjectId: s.id,
        tokenHash: createHash("sha256").update(randomUUID()).digest("hex"),
        csrfHash: "b".repeat(64),
        absoluteExpiresAt: new Date(now + 3600000),
        idleExpiresAt: new Date(now + 3600000),
      }),
    );
    return {
      ...s,
      eligible: true,
      complete: true,
      groupIds: [groupId],
      verifiedAt: now - 1,
      expiresAt: now + 600000,
      writableUntil: now + 600000,
      identityVersion: "1",
      sessionId: session.id,
      sessionVersion: session.version,
    };
  }
  const owner = await person("Owner");
  const operator = await person("Operator");
  await fixture("UPDATE subjects SET atlas_administrator=true WHERE id=$1", [
    operator.id,
  ]);
  const evidence = new Map(
    [owner, operator].map((a) => [
      a.objectId,
      { ...a, sessionId: undefined, sessionVersion: undefined },
    ]),
  );
  const settings = {
    store,
    tenantId,
    directory: {
      operationTimeoutMs: 1000,
      async inspect(id) {
        return evidence.get(id);
      },
    },
    clock: Date.now,
  };
  const folders = createFolderServices(settings);
  const deletion = createDeletionServices(settings);
  const audit = () => ({
    actorId: owner.id,
    action: "fixture",
    requestId: randomUUID(),
  });
  async function folder(name, parentId = null) {
    return store.transaction(
      async (tx) => {
        const f = await tx.folders.create({
          name,
          parentId,
          ownerIds: [owner.id],
          accessMode: parentId === null ? "restricted" : "inherited",
          audit: audit(),
        });
        await tx.grants.add({
          folderId: f.id,
          tenantId,
          principalType: "user",
          objectId: owner.objectId,
          role: "folder-owner",
        });
        return f;
      },
      { policyMutation: true },
    );
  }
  const doc = (folderId, title) =>
    store.transaction((tx) =>
      tx.documents.createWithRevision({
        folderId,
        ownerId: owner.id,
        title,
        kind: "diagram",
        visibility: "shared",
        revision: revision(owner.id),
        audit: audit(),
      }),
    );
  const head = async (id) =>
    (await db.query("SELECT head_revision_id FROM documents WHERE id=$1", [id]))
      .rows[0].head_revision_id;
  async function trashDocument(id) {
    const { version } = (
      await db.query("SELECT version FROM documents WHERE id=$1", [id])
    ).rows[0];
    await deletion.deleteDocument({
      actor: owner,
      documentId: id,
      ifMatch: aggregateEtag({ tenantId, kind: "document", id, version }),
      requestId: randomUUID(),
    });
  }
  async function trashFolder(row) {
    const { version } = (
      await db.query("SELECT version FROM folders WHERE id=$1", [row.id])
    ).rows[0];
    await folders.deleteFolder({
      actor: owner,
      folderId: row.id,
      ifMatch: aggregateEtag({ tenantId, kind: "folder", id: row.id, version }),
      requestId: randomUUID(),
    });
  }
  /** Moves an entry's deletion time (and its members') to `at`. */
  async function deletedAt(id, at) {
    await fixture(
      "UPDATE documents SET deleted_at=$2::timestamptz WHERE id=$1 OR deleted_with_folder_id=$1",
      [id, at],
    );
    await fixture(
      "UPDATE folders SET deleted_at=$2::timestamptz WHERE deleted_root_id=$1",
      [id, at],
    );
  }
  async function asset(label) {
    const id = randomUUID();
    const objectKey = `assets/${id}`;
    await fixture(
      "INSERT INTO asset_objects(id,object_key,content_hash,byte_length,content_type,status) VALUES($1,$2,$3,4,'image/png','validated')",
      [id, objectKey, sha(label)],
    );
    await fixture("INSERT INTO asset_bytes(object_key,bytes) VALUES($1,$2)", [
      objectKey,
      Buffer.from(label.padEnd(4, "_").slice(0, 4)),
    ]);
    return { id, objectKey };
  }
  const uses = (revisionId, assetId) =>
    fixture("INSERT INTO revision_assets(revision_id,asset_id) VALUES($1,$2)", [
      revisionId,
      assetId,
    ]);
  const exists = async (tableName, id) =>
    (await db.query(`SELECT 1 FROM ${tableName} WHERE id=$1`, [id]))
      .rowCount === 1;
  const count = async (sql, values) => (await db.query(sql, values)).rows[0].n;
  const purge = (options) =>
    runTrashPurge({
      client: purger,
      actorId: operator.id,
      purgeAfterDays: PERIOD,
      ...options,
    });
  const byId = (report, id) => report.entries.find((e) => e.id === id);
  const audits = (entryId) =>
    db
      .query(
        "SELECT action, details FROM audit WHERE resource_id=$1 AND action LIKE 'operator.trash.%' ORDER BY created_at",
        [entryId],
      )
      .then((r) => r.rows);

  const team = await folder("Team");
  const kept = await doc(team.id, "Kept");
  const keptHead = await head(kept.id);

  await t.test(
    "no period set: refuses before reading or writing anything",
    async () => {
      const before = await count("SELECT count(*)::int AS n FROM audit");
      for (const purgeAfterDays of [undefined, null])
        await assert.rejects(
          runTrashPurge({
            client: {
              query: () => assert.fail("no query without a period"),
            },
            actorId: operator.id,
            purgeAfterDays,
            apply: true,
            expectPlan: sha("x"),
          }),
          code("purge-period-unset"),
        );
      assert.equal(await count("SELECT count(*)::int AS n FROM audit"), before);
    },
  );

  await t.test("only an active Atlas administrator may run it", async () => {
    await assert.rejects(
      purge({ actorId: owner.id }),
      code("administrator-required"),
    );
  });

  await t.test(
    "cutoff: one second or one microsecond before the period ends keeps; at the period it purges; the database clock by default",
    async () => {
      const a = await doc(team.id, "Old");
      const aHead = await head(a.id);
      const own = await asset("own");
      const shared = await asset("shared");
      await uses(aHead, own.id);
      await uses(aHead, shared.id);
      await uses(keptHead, shared.id);
      await db.query(
        "INSERT INTO home_featured(position,document_id,featured_by) VALUES (1,$1,$3),(2,$2,$3)",
        [a.id, kept.id, operator.id],
      );
      // DG-552: sample sets name the purged document on either side; one row does not name it.
      const sample = await doc(team.id, "Sample");
      await db.query(
        "INSERT INTO design_samples(design_document_id,position,document_id) VALUES ($1,0,$2),($2,0,$1),($2,1,$3)",
        [a.id, kept.id, sample.id],
      );
      await trashDocument(a.id);
      await deletedAt(a.id, "2024-01-01 00:00:00+00");
      for (const early of [
        "2024-01-30 23:59:59+00",
        "2024-01-30 23:59:59.999999+00",
      ]) {
        const report = await purge({ now: early });
        assert.equal(byId(report, a.id), undefined, early);
      }
      const due = await purge({ now: "2024-01-31 00:00:00+00" });
      assert.equal(due.cutoff, "2024-01-01 00:00:00+00");
      assert.deepEqual(
        due.entries.map((e) => [e.id, e.result]),
        [[a.id, "purge"]],
      );
      assert.equal(due.purge, "preview");
      assert.ok(await exists("documents", a.id), "a preview removes nothing");
      assert.deepEqual(
        (
          await db.query(
            "SELECT document_id FROM home_featured ORDER BY position",
          )
        ).rows.map((row) => row.document_id),
        [a.id, kept.id],
      );
      // Without an injected clock the cutoff is the database's now().
      const lower = (
        await db.query("SELECT (now() - make_interval(days => $1)) AS t", [
          PERIOD,
        ])
      ).rows[0].t;
      const live = await purge({});
      const upper = (
        await db.query(
          "SELECT (clock_timestamp() - make_interval(days => $1)) AS t",
          [PERIOD],
        )
      ).rows[0].t;
      const cutoff = new Date(
        live.cutoff.replace(" ", "T").replace("+00", "Z"),
      );
      assert.ok(cutoff >= new Date(lower.getTime() - 1000) && cutoff <= upper);

      const applied = await purge({
        now: "2024-01-31 00:00:00+00",
        apply: true,
        expectPlan: due.planDigest,
      });
      assert.deepEqual(applied.counts, {
        due: 1,
        purged: 1,
        skipped: 0,
        failed: 0,
      });
      assert.equal(await exists("documents", a.id), false);
      assert.deepEqual(
        (
          await db.query(
            "DELETE FROM design_samples RETURNING design_document_id AS design,document_id AS sample",
          )
        ).rows,
        [{ design: kept.id, sample: sample.id }],
      );
      assert.deepEqual(
        (
          await db.query(
            "SELECT document_id FROM home_featured ORDER BY position",
          )
        ).rows.map((row) => row.document_id),
        [kept.id],
        "purging a featured document removes only its Home entry",
      );
      assert.equal(
        await count(
          "SELECT count(*)::int AS n FROM revisions WHERE document_id=$1",
          [a.id],
        ),
        0,
      );
      // The image only it used is gone with its bytes; the one the kept
      // document also uses stays, bytes and all.
      assert.equal(await exists("asset_objects", own.id), false);
      assert.equal(
        await count(
          "SELECT count(*)::int AS n FROM asset_bytes WHERE object_key=$1",
          [own.objectKey],
        ),
        0,
      );
      assert.ok(await exists("asset_objects", shared.id));
      assert.equal(
        await count(
          "SELECT count(*)::int AS n FROM asset_bytes WHERE object_key=$1",
          [shared.objectKey],
        ),
        1,
      );
      assert.equal(
        await count(
          "SELECT count(*)::int AS n FROM revision_assets WHERE revision_id=$1",
          [keptHead],
        ),
        1,
      );
      assert.ok(await exists("documents", kept.id));
      // One receipt and one audit row; the document's own history stays.
      const receipt = (
        await db.query(
          "SELECT run_id::text, actor_id::text, entry_kind, purge_after_days, cutoff::text FROM trash_purges WHERE entry_id=$1",
          [a.id],
        )
      ).rows;
      assert.deepEqual(receipt, [
        {
          run_id: applied.runId,
          actor_id: operator.id,
          entry_kind: "document",
          purge_after_days: PERIOD,
          cutoff: "2024-01-01 00:00:00+00",
        },
      ]);
      const audited = await audits(a.id);
      assert.deepEqual(
        audited.map((row) => row.action),
        ["operator.trash.purge"],
      );
      assert.equal(audited[0].details.assets, 1);
      assert.ok(
        (await count(
          "SELECT count(*)::int AS n FROM audit WHERE resource_id=$1 AND action NOT LIKE 'operator.%'",
          [a.id],
        )) > 0,
      );
    },
  );

  await t.test(
    "a revision a kept document depends on keeps its whole entry, audited as skipped",
    async () => {
      const b = await doc(team.id, "Needed");
      const bHead = await head(b.id);
      await fixture(
        "INSERT INTO revision_dependencies(revision_id,reference,kind,document_id,dependency_revision_id,content_hash,hash_meaning) VALUES($1,$2,'diagram',$3,$4,$5,'yaml-bytes')",
        [keptHead, `ws/${b.id}`, b.id, bHead, sha("b")],
      );
      await trashDocument(b.id);
      await deletedAt(b.id, "2024-02-01 00:00:00+00");
      const at = "2024-03-02 00:00:00+00";
      const preview = await purge({ now: at });
      assert.equal(byId(preview, b.id).result, "skip");
      assert.match(
        byId(preview, b.id).reason,
        /^referenced:revision_dependencies\./,
      );
      const applied = await purge({
        now: at,
        apply: true,
        expectPlan: preview.planDigest,
      });
      assert.equal(byId(applied, b.id).result, "skipped");
      assert.ok(await exists("documents", b.id));
      assert.ok(await exists("revisions", bHead));
      assert.equal(
        await count(
          "SELECT count(*)::int AS n FROM trash_purges WHERE entry_id=$1",
          [b.id],
        ),
        0,
      );
      const audited = await audits(b.id);
      assert.equal(audited.at(-1).action, "operator.trash.purge-skipped");
      assert.match(audited.at(-1).details.reason, /^referenced:/);
    },
  );

  await t.test(
    "a deleted folder goes with its sub-folders and documents; its parent stays",
    async () => {
      const c = await folder("Old project", team.id);
      const inner = await folder("Inner", c.id);
      const d1 = await doc(c.id, "One");
      const d2 = await doc(inner.id, "Two");
      await trashFolder(c);
      await deletedAt(c.id, "2024-04-01 00:00:00+00");
      const at = "2024-05-01 00:00:00+00";
      const preview = await purge({ now: at });
      assert.equal(byId(preview, c.id).result, "purge");
      const applied = await purge({
        now: at,
        apply: true,
        expectPlan: preview.planDigest,
      });
      assert.equal(byId(applied, c.id).result, "purged");
      for (const [tableName, id] of [
        ["folders", c.id],
        ["folders", inner.id],
        ["documents", d1.id],
        ["documents", d2.id],
      ])
        assert.equal(await exists(tableName, id), false, `${tableName} ${id}`);
      assert.ok(await exists("folders", team.id));
      assert.ok(await exists("documents", kept.id));
      assert.deepEqual(
        (await audits(c.id)).map((row) => [row.action, row.details.documents]),
        [["operator.trash.purge", 2]],
      );
    },
  );

  await t.test(
    "DG-629: an original goes although a kept copy records its publication; the copy stays and names no source",
    async () => {
      const original = await doc(team.id, "Original");
      const copy = await doc(team.id, "Copy");
      const originalHead = await head(original.id);
      const proposal = randomUUID();
      const publication = randomUUID();
      await fixture(
        "INSERT INTO proposals(id,target_document_id,submitted_document_id,submitted_revision_id,author_id,status,comment) VALUES($1,$2,$2,$3,$4,'approved','fixture')",
        [proposal, original.id, originalHead, owner.id],
      );
      await fixture(
        "INSERT INTO publications(id,document_id,number,revision_document_id,revision_id,proposal_id,author_id,approver_id,renderer_version) VALUES($1,$2,1,$2,$3,$4,$5,$5,'fixture')",
        [publication, original.id, originalHead, proposal, owner.id],
      );
      // Every proposal and publication carries its display metadata (migration 004's deferred
      // `*_display_required` triggers, which `fixture` does not run): trashing the original
      // reads its publication as a shared document's revision authority, which needs both.
      await fixture(
        "INSERT INTO proposal_display_metadata(proposal_id,tenant_id,status,submitted_title,submitted_kind,submission_summary) VALUES($1,$2,'recorded','Original','diagram','fixture')",
        [proposal, tenantId],
      );
      await fixture(
        "INSERT INTO publication_display_metadata(publication_id,tenant_id,source_reviewed_proposal_id,status,title,kind) VALUES($1,$2,$3,'recorded','Original','diagram')",
        [publication, tenantId, proposal],
      );
      await fixture("UPDATE documents SET publication_id=$2 WHERE id=$1", [
        original.id,
        publication,
      ]);
      await fixture(
        "INSERT INTO design_copy_sources(document_id,source_publication_id) VALUES($1,$2)",
        [copy.id, publication],
      );
      const sourceOf = () =>
        store.read((tx) => tx.designRecords.copySources([copy.id]));
      assert.equal((await sourceOf()).get(copy.id), publication);
      await trashDocument(original.id);
      await deletedAt(original.id, "2024-05-15 00:00:00+00");
      const at = "2024-06-15 00:00:00+00";
      const preview = await purge({ now: at });
      assert.equal(
        byId(preview, original.id).result,
        "purge",
        byId(preview, original.id).reason,
      );
      const applied = await purge({
        now: at,
        apply: true,
        expectPlan: preview.planDigest,
      });
      assert.equal(byId(applied, original.id).result, "purged");
      assert.equal(await exists("documents", original.id), false);
      assert.equal(await exists("publications", publication), false);
      assert.ok(await exists("documents", copy.id), "the copy stays");
      assert.equal(
        await count(
          "SELECT count(*)::int AS n FROM design_copy_sources WHERE document_id=$1",
          [copy.id],
        ),
        0,
      );
      assert.equal((await sourceOf()).size, 0, "the copy names no source");
    },
  );

  await t.test(
    "DG-611: a design system goes although a kept folder names it; the folder stays and names none",
    async () => {
      const chooser = await folder("Chooses a design", team.id);
      const pkg = await doc(team.id, "Design system");
      await fixture("UPDATE documents SET kind='design-package' WHERE id=$1", [
        pkg.id,
      ]);
      await fixture(
        "INSERT INTO folder_design_systems(folder_id,package_id,set_by) VALUES($1,$2,$3)",
        [chooser.id, pkg.id, owner.id],
      );
      const settings = () =>
        count(
          "SELECT count(*)::int AS n FROM folder_design_systems WHERE folder_id=$1",
          [chooser.id],
        );
      assert.equal(await settings(), 1);
      await trashDocument(pkg.id);
      await deletedAt(pkg.id, "2024-05-15 00:00:00+00");
      const at = "2024-06-15 00:00:00+00";
      const preview = await purge({ now: at });
      assert.equal(
        byId(preview, pkg.id).result,
        "purge",
        byId(preview, pkg.id).reason,
      );
      const applied = await purge({
        now: at,
        apply: true,
        expectPlan: preview.planDigest,
      });
      assert.equal(byId(applied, pkg.id).result, "purged");
      assert.equal(await exists("documents", pkg.id), false);
      assert.ok(await exists("folders", chooser.id), "the folder stays");
      assert.equal(await settings(), 0, "the folder names no design system");
    },
  );

  await t.test(
    "a document in an area slot goes; the slot folder (DG-126) stays",
    async () => {
      const slot = await store.transaction(
        async (tx) => {
          const grants = () => [
            {
              id: randomUUID(),
              role: "folder-owner",
              principal: { tenantId, type: "user", objectId: owner.objectId },
            },
          ];
          const root = (
            await tx.folders.createPublicRoot({
              ownerId: owner.id,
              grants: grants(),
              tenantId,
              audit: audit(),
            })
          ).value;
          return (
            await tx.folders.createSlotChild({
              parentId: root.id,
              slot: "public-projects",
              name: "Projects",
              ownerId: owner.id,
              grants: grants(),
              tenantId,
              audit: audit(),
            })
          ).value;
        },
        { policyMutation: true },
      );
      const inSlot = await doc(slot.id, "In the slot");
      await fixture(
        "UPDATE documents SET deleted_at='2024-06-01 00:00:00+00' WHERE id=$1",
        [inSlot.id],
      );
      const at = "2024-07-01 00:00:00+00";
      const preview = await purge({ now: at });
      assert.equal(byId(preview, inSlot.id).result, "purge");
      const applied = await purge({
        now: at,
        apply: true,
        expectPlan: preview.planDigest,
      });
      assert.equal(byId(applied, inSlot.id).result, "purged");
      assert.equal(await exists("documents", inSlot.id), false);
      // The slot folder and its area root stay, unchanged.
      assert.deepEqual(
        (
          await db.query("SELECT slot, deleted_at FROM folders WHERE id=$1", [
            slot.id,
          ])
        ).rows,
        [{ slot: "public-projects", deleted_at: null }],
      );
    },
  );

  await t.test(
    "a restore between preview and apply: a changed plan refuses; a restore inside the run is a skip",
    async () => {
      const e1 = await doc(team.id, "Restored before");
      const e2 = await doc(team.id, "Restored during");
      const e3 = await doc(team.id, "Purged");
      for (const id of [e1.id, e2.id, e3.id]) {
        await trashDocument(id);
        await deletedAt(id, "2024-08-01 00:00:00+00");
      }
      const at = "2024-09-01 00:00:00+00";
      const restore = async (id) =>
        deletion.restoreDeleted({
          actor: owner,
          documentId: id,
          input: {},
          ifMatch: (
            await deletion.deletedDocument({ actor: owner, documentId: id })
          ).etag,
          requestId: randomUUID(),
        });
      const preview = await purge({ now: at });
      await restore(e1.id);
      await assert.rejects(
        purge({ now: at, apply: true, expectPlan: preview.planDigest }),
        code("precondition-failed"),
      );
      assert.ok(await exists("documents", e2.id));
      assert.ok(await exists("documents", e3.id));
      const again = await purge({ now: at });
      const applied = await purge({
        now: at,
        apply: true,
        expectPlan: again.planDigest,
        hooks: {
          async beforeEntry(entry) {
            if (entry.id === e2.id) await restore(e2.id);
          },
        },
      });
      assert.deepEqual(byId(applied, e2.id), {
        ...byId(again, e2.id),
        result: "skipped",
        reason: "not-in-trash-or-not-due",
      });
      assert.equal(byId(applied, e3.id).result, "purged");
      for (const id of [e1.id, e2.id])
        assert.equal(
          (await db.query("SELECT deleted_at FROM documents WHERE id=$1", [id]))
            .rows[0].deleted_at,
          null,
        );
      assert.equal(await exists("documents", e3.id), false);
    },
  );

  await t.test(
    "one entry failing rolls back alone, is audited and counted as failed",
    async () => {
      const f1 = await doc(team.id, "Fails");
      const f2 = await doc(team.id, "Goes");
      for (const id of [f1.id, f2.id]) {
        await trashDocument(id);
        await deletedAt(id, "2024-10-01 00:00:00+00");
      }
      const at = "2024-11-01 00:00:00+00";
      const preview = await purge({ now: at });
      const applied = await purge({
        now: at,
        apply: true,
        expectPlan: preview.planDigest,
        hooks: {
          async beforeCommit(entry) {
            if (entry.id === f1.id)
              throw Object.assign(new Error("x"), { code: "injected" });
          },
        },
      });
      assert.equal(applied.counts.failed, 1);
      assert.equal(byId(applied, f1.id).result, "failed");
      assert.equal(byId(applied, f1.id).code, "injected");
      assert.equal(byId(applied, f2.id).result, "purged");
      assert.ok(await exists("documents", f1.id));
      assert.ok(await exists("revisions", await head(f1.id)));
      assert.equal(await exists("documents", f2.id), false);
      assert.equal(
        await count(
          "SELECT count(*)::int AS n FROM trash_purges WHERE entry_id=$1",
          [f1.id],
        ),
        0,
      );
      assert.deepEqual(
        (await audits(f1.id)).map((row) => row.action),
        ["operator.trash.purge-failed"],
      );
    },
  );

  await t.test(
    "the classification matches the schema; an unknown key refuses the run",
    async () => {
      const schema = await readPurgeSchema(db);
      assert.deepEqual(schema.unclassified, []);
      // The unlock names exactly the purgeable tables the immutability
      // trigger guards.
      const { definition } = (
        await db.query(
          `SELECT pg_get_functiondef('public.forbid_immutable_change()'::regprocedure) AS definition`,
        )
      ).rows[0];
      const unlocked = [
        ...definition
          .match(/ANY\(ARRAY\[([\s\S]*?)\]\)/)[1]
          .matchAll(/'([a-z_]+)'/g),
      ]
        .map((m) => m[1])
        .sort();
      const guarded = (
        await db.query(
          `SELECT DISTINCT c.relname AS name FROM pg_trigger g JOIN pg_class c ON c.oid=g.tgrelid
           JOIN pg_proc p ON p.oid=g.tgfoid WHERE p.proname='forbid_immutable_change'
            AND NOT g.tgisinternal AND (g.tgtype & 1)=1 AND (g.tgtype & 8)=8 ORDER BY 1`,
        )
      ).rows.map((row) => row.name);
      assert.deepEqual(
        unlocked,
        guarded.filter((name) => schema.purgeable.includes(name)),
      );
      assert.ok(Object.keys(PURGE_FOREIGN_KEYS).length > 0);
      await db.query(
        "CREATE TABLE public.purge_probe(id uuid PRIMARY KEY, document_id uuid REFERENCES public.documents(id), other_folder_id uuid)",
      );
      try {
        assert.deepEqual((await readPurgeSchema(db)).unclassified, [
          "purge_probe.other_folder_id",
          "purge_probe.purge_probe_document_id_fkey",
        ]);
        await assert.rejects(purge({}), code("purge-schema-unclassified"));
      } finally {
        await db.query("DROP TABLE public.purge_probe");
      }
    },
  );

  await t.test(
    "the unlock: only the receipt's own transaction, only DELETE, only the listed tables",
    async () => {
      const receipt = async () => {
        const id = randomUUID();
        await db.query(
          "INSERT INTO trash_purges(id,run_id,actor_id,entry_kind,entry_id,deleted_at,purge_after_days,cutoff) VALUES($1,$2,$3,'document',$4,'2024-01-01Z',30,'2024-01-01Z')",
          [id, randomUUID(), operator.id, randomUUID()],
        );
        return id;
      };
      const refused = async (statements) => {
        await db.query("BEGIN");
        try {
          for (const [sql, values] of statements) await db.query(sql, values);
          assert.fail("refused");
        } catch (error) {
          return error;
        } finally {
          await db.query("ROLLBACK");
        }
      };
      const immutable = (error) =>
        error?.code === "23514" && /immutable record/.test(error.message);
      // A receipt committed by another transaction unlocks nothing.
      const other = await receipt();
      let error = await refused([
        ["SELECT set_config('atlas.purge_run',$1,true)", [other]],
        ["DELETE FROM revisions WHERE id=$1", [keptHead]],
      ]);
      assert.ok(immutable(error), error?.message);
      // Inside its own transaction: UPDATE, an unlisted table and TRUNCATE
      // stay refused, and so does the receipt itself.
      for (const statement of [
        ["UPDATE revisions SET valid=valid WHERE id=$1", [keptHead]],
        ["DELETE FROM audit WHERE resource_id=$1", [kept.id]],
        ["DELETE FROM trash_purges", []],
        ["TRUNCATE trash_purges", []],
      ]) {
        await db.query("BEGIN");
        try {
          const own = await receipt();
          await db.query("SELECT set_config('atlas.purge_run',$1,true)", [own]);
          await assert.rejects(db.query(...statement), immutable, statement[0]);
        } finally {
          await db.query("ROLLBACK");
        }
      }
      assert.ok(await exists("revisions", keptHead));
    },
  );

  await t.test(
    "atlas_runtime and atlas_backup cannot write a receipt or delete history",
    async () => {
      const created = [];
      const admin = new pg.Client({ connectionString });
      await admin.connect();
      try {
        for (const role of ["atlas_runtime", "atlas_backup"])
          if (
            !(
              await admin.query("SELECT 1 FROM pg_roles WHERE rolname=$1", [
                role,
              ])
            ).rowCount
          ) {
            await admin.query(`CREATE ROLE ${role} NOLOGIN`);
            created.push(role);
          }
      } finally {
        await admin.end();
      }
      cleanups.push(async (client) => {
        for (const role of created)
          await client.query(`DROP ROLE IF EXISTS ${role}`);
      });
      for (const file of ["20-runtime-grants.sql", "30-backup-role.sql"])
        await db.query(
          readFileSync(
            new URL(`../../infra/azure/sql/${file}`, import.meta.url),
            "utf8",
          ),
        );
      const committed = randomUUID();
      await db.query(
        "INSERT INTO trash_purges(id,run_id,actor_id,entry_kind,entry_id,deleted_at,purge_after_days,cutoff) VALUES($1,$2,$3,'document',$4,'2024-01-01Z',30,'2024-01-01Z')",
        [committed, randomUUID(), operator.id, randomUUID()],
      );
      const unlocked = [
        ...readFileSync(
          new URL(
            "../../server/managed/migrations/124-trash-purge.sql",
            import.meta.url,
          ),
          "utf8",
        )
          .match(/ANY\(ARRAY\[([\s\S]*?)\]\)/)[1]
          .matchAll(/'([a-z_]+)'/g),
      ].map((m) => m[1]);
      for (const role of ["atlas_runtime", "atlas_backup"]) {
        const as = async (fn) => {
          await db.query("BEGIN");
          try {
            await db.query(`SET LOCAL ROLE ${role}`);
            return await fn();
          } finally {
            await db.query("ROLLBACK");
          }
        };
        // It cannot write a receipt of its own...
        await as(() =>
          assert.rejects(
            db.query(
              "INSERT INTO trash_purges(id,run_id,actor_id,entry_kind,entry_id,deleted_at,purge_after_days,cutoff) VALUES($1,$2,$3,'document',$4,'2024-01-01Z',30,'2024-01-01Z')",
              [randomUUID(), randomUUID(), operator.id, randomUUID()],
            ),
            code("42501"),
            role,
          ),
        );
        // ...holds DELETE on none of the unlocked tables...
        const deletable = (
          await db.query(
            "SELECT t FROM unnest($2::text[]) t WHERE has_table_privilege($1, format('public.%I', t), 'DELETE')",
            [role, unlocked],
          )
        ).rows.map((row) => row.t);
        assert.deepEqual(deletable, [], role);
        // ...and naming a committed receipt still deletes nothing.
        await as(async () => {
          await db.query("SELECT set_config('atlas.purge_run',$1,true)", [
            committed,
          ]);
          await assert.rejects(
            db.query("DELETE FROM revisions WHERE id=$1", [keptHead]),
            (e) => e.code === "42501" || e.code === "23514",
            role,
          );
        });
      }
      assert.ok(await exists("revisions", keptHead));
    },
  );

  await t.test(
    "DG-584: a purged table takes its row store along (rows of the partitioned table by store, the change log, its links); DG-594: a kept table's link into it goes, its cells stay",
    async () => {
      const COLUMNS = [{ key: "Name", type: "text" }];
      const guard = async () => ({
        actorId: owner.id,
        epoch: Number(
          (await db.query("SELECT epoch FROM policy_state WHERE singleton"))
            .rows[0].epoch,
        ),
        credential: {
          kind: "session",
          id: owner.sessionId,
          version: owner.sessionVersion,
        },
      });
      async function table(title, rows) {
        const d = await doc(team.id, title);
        await fixture("UPDATE documents SET kind='table' WHERE id=$1", [d.id]);
        const { storeId } = await createStore(db, { documentId: d.id });
        const added = await addRows(db, {
          storeId,
          guard: await guard(),
          columns: COLUMNS,
          via: "browser",
          rows: Array.from({ length: rows }, (_, i) => ({
            cells: { Name: `${title} ${i + 1}` },
          })),
        });
        return { id: d.id, storeId, rows: added.rows };
      }
      const gone = await table("Purged table", 4);
      const keptTable = await table("Kept table", 3);
      await setRows(db, {
        storeId: gone.storeId,
        guard: await guard(),
        columns: COLUMNS,
        via: "mcp",
        rows: [{ id: gone.rows[0].id, version: 1, cells: { Name: "renamed" } }],
      });
      // A link inside the purged table, and one from the kept table into it.
      await db.query(
        "INSERT INTO table_links(store_id,row_id,column_key,target_store_id,target_row_id) VALUES($1,$2,'Next',$1,$3)",
        [gone.storeId, gone.rows[0].id, gone.rows[1].id],
      );
      await db.query(
        "INSERT INTO table_links(store_id,row_id,column_key,target_store_id,target_row_id) VALUES($1,$2,'Source',$3,$4)",
        [
          keptTable.storeId,
          keptTable.rows[0].id,
          gone.storeId,
          gone.rows[2].id,
        ],
      );
      const of = async (storeId) =>
        (
          await db.query(
            "SELECT (SELECT count(*)::int FROM table_stores WHERE id=$1) AS stores, (SELECT count(*)::int FROM table_rows WHERE store_id=$1) AS rows, (SELECT count(*)::int FROM table_row_changes WHERE store_id=$1) AS changes, (SELECT count(*)::int FROM table_links WHERE store_id=$1) AS links",
            [storeId],
          )
        ).rows[0];
      assert.deepEqual(await of(gone.storeId), {
        stores: 1,
        rows: 4,
        changes: 5,
        links: 1,
      });
      const keptBefore = await of(keptTable.storeId);
      const keptRows = (
        await db.query(
          "SELECT id, cells FROM table_rows WHERE store_id=$1 ORDER BY id",
          [keptTable.storeId],
        )
      ).rows;
      await deletedAt(gone.id, "2024-01-01 00:00:00+00");
      const at = "2024-01-31 00:00:00+00";
      const run = async () => {
        const preview = await purge({ now: at });
        return purge({ now: at, apply: true, expectPlan: preview.planDigest });
      };
      // DG-594: the kept table's link into it no longer blocks the purge:
      // its index entry goes with the purged store (counted apart), and the
      // kept table's cells stay as they were (the name stays as text).
      const applied = await run();
      assert.equal(byId(applied, gone.id).result, "purged");
      assert.equal(byId(applied, gone.id).rows["table_links:unlinked"], 1);
      assert.equal(byId(applied, gone.id).rows.table_links, 1);
      assert.equal(await exists("documents", gone.id), false);
      assert.deepEqual(await of(gone.storeId), {
        stores: 0,
        rows: 0,
        changes: 0,
        links: 0,
      });
      // The kept table is whole: its store, rows (other partitions hold rows
      // at the same ctid) and change log.
      assert.deepEqual(await of(keptTable.storeId), {
        ...keptBefore,
        links: 0,
      });
      assert.deepEqual(
        (
          await db.query(
            "SELECT id, cells FROM table_rows WHERE store_id=$1 ORDER BY id",
            [keptTable.storeId],
          )
        ).rows,
        keptRows,
      );
    },
  );
});
