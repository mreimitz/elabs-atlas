import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { BACKUP_MANIFEST_NAME } from "../../server/managed/backup-export-services.mjs";
import { RESTORE_AUDIT_ACTIONS } from "../../server/managed/restore-services.mjs";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { recordRestoreTestStatus } from "../../server/managed/restore-test-status.mjs";
import { withRestoreWorld } from "./helpers/restore-world.mjs";

const sha = (b) => `sha256:${createHash("sha256").update(b).digest("hex")}`;

test("operator restore of a nightly backup into a running server against actual PostgreSQL", () =>
  withRestoreWorld(async (world) => {
    const {
      client,
      store,
      members,
      administrators,
      person,
      userGrant,
      fixture,
      folder,
      personalRoot,
      yaml,
      create,
      edit,
      exportBackup,
    } = world;
    const operator = await person("Operator", [members, administrators]),
      carol = await person("Carol"),
      bob = await person("Bob");
    const platform = await folder("Platform", carol, {
      grants: [userGrant(operator, "contributor")],
    });
    const archive = await folder("Archive", carol);
    const carolPersonal = await personalRoot(carol);
    const operatorPersonal = await personalRoot(operator);
    const docs = {
      edited: await create(carol, platform, "Edited", yaml("Edited")),
      same: await create(carol, platform, "Same", yaml("Same")),
      deleted: await create(
        carol,
        carolPersonal,
        "Deleted note",
        `${String.fromCodePoint(0xfeff)}# exact bytes\r\n${yaml("Deleted note")}`,
        { visibility: "private" },
      ),
      archived: await create(carol, archive, "Archived", yaml("Archived")),
    };

    // --- The nightly backup, exactly as the backup CLI writes it. ---
    const backup = await exportBackup("backup");
    const manifest = JSON.parse(
      await readFile(join(backup, BACKUP_MANIFEST_NAME), "utf8"),
    );
    const itemOf = (d) =>
      manifest.items.find((i) => i.documentId === d.id) ??
      assert.fail(`${d.id} is not in the backup`);
    assert.equal(manifest.items.length, 4);

    // Items a backup of an earlier state would hold: a document that no longer
    // exists at all (it keeps its id), one whose folder is gone, one whose text
    // the operator's check finds invalid, and a Markdown document.
    const extra = async (path, text, fields) => {
      const bytes = Buffer.from(text, "utf8");
      await mkdir(join(backup, ...path.split("/").slice(0, -1)), {
        recursive: true,
      });
      await writeFile(join(backup, ...path.split("/")), bytes);
      const item = {
        path,
        area: "team",
        documentId: randomUUID(),
        revisionId: randomUUID(),
        contentHash: sha(bytes),
        byteLength: bytes.byteLength,
        kind: "diagram",
        visibility: "shared",
        title: path,
        owner: { id: carol.id, displayName: "Carol" },
        author: { id: carol.id, displayName: "Carol" },
        folderId: platform.id,
        folderPath: "Platform",
        catalogSource: null,
        ...fields,
      };
      manifest.items.push(item);
      return item;
    };
    const absent = await extra("team/Platform/absent.yaml", yaml("Absent"), {
      title: "Absent",
    });
    const homeless = await extra("team/Gone/homeless.yaml", yaml("Homeless"), {
      title: "Homeless",
      folderId: randomUUID(),
    });
    const broken = await extra(
      "team/Platform/broken.yaml",
      'diagram: "1"\nnodes: [\n',
      { title: "Broken" },
    );
    const markdown = await extra(
      "team/Platform/notes.md",
      "# Notes\n\nRestored text.\n",
      { title: "Notes", kind: "doc" },
    );
    const strangerOwned = await extra(
      "team/Platform/stranger.yaml",
      yaml("Stranger"),
      { title: "Stranger", owner: { id: randomUUID(), displayName: "X" } },
    );
    const presentation = await extra(
      "team/Platform/deck.yaml",
      "slides: []\n",
      { title: "Deck", kind: "presentation" },
    );
    const writeManifest = () =>
      writeFile(
        join(backup, BACKUP_MANIFEST_NAME),
        `${JSON.stringify(manifest, null, 2)}\n`,
      );
    await writeManifest();

    // --- What happened after the backup. ---
    const remove = (d) => world.remove(d, carol);
    const cli = (who, argv, dir = backup) => world.cli(who, argv, dir);
    await edit(docs.edited, carol, yaml("Edited", "\n  - id: later"));
    await remove(docs.deleted);
    await remove(docs.archived);
    await store.transaction(
      (tx) =>
        tx.folders.trash({
          rootId: archive.id,
          ids: [archive.id],
          actorId: carol.id,
          audit: { ...fixture(carol), action: "folder.delete" },
        }),
      { policyMutation: true },
    );

    const auditRows = async () =>
      (
        await client.query(
          "SELECT action, resource_id, actor_id, details FROM audit WHERE action = ANY($1) ORDER BY created_at, id",
          [Object.values(RESTORE_AUDIT_ACTIONS)],
        )
      ).rows;
    const counts = async () =>
      (
        await client.query(
          "SELECT (SELECT count(*) FROM documents)::int AS documents, (SELECT count(*) FROM revisions)::int AS revisions, (SELECT count(*) FROM audit)::int AS audit",
        )
      ).rows[0];

    // A session signed in more than 15 minutes ago is refused before any
    // plan (DG-80: the job's token is readable by execution readers).
    const stale = await person("Stale operator", [members, administrators]);
    await client.query(
      "UPDATE sessions SET created_at = created_at - interval '16 minutes' WHERE id=$1",
      [stale.sessionId],
    );
    // Only an administrator may restore; the refusal writes nothing.
    const before = await counts();
    await assert.rejects(cli(stale, ["--all"]), { code: "session-too-old" });
    assert.deepEqual(await counts(), before);
    await assert.rejects(cli(bob, ["--all"]), {
      code: "administrator-required",
    });
    assert.deepEqual(await counts(), before);

    // --- Preview: writes nothing, decides every item. ---
    const preview = await cli(operator, ["--all"]);
    assert.equal(preview.mode, "preview");
    assert.deepEqual(await counts(), before);
    const row = (entry) =>
      preview.items.find((i) => i.sourceDocumentId === entry.documentId);
    const editedItem = itemOf(docs.edited);
    assert.equal(row(editedItem).action, "append");
    assert.equal(row(editedItem).targetDocumentId, docs.edited.id);
    assert.equal(row(editedItem).restoredFromRevisionId, editedItem.revisionId);
    assert.deepEqual(
      [row(itemOf(docs.same)).action, row(itemOf(docs.same)).reason],
      ["skip-identical", "current"],
    );
    const deletedRow = row(itemOf(docs.deleted));
    assert.equal(deletedRow.action, "create");
    assert.equal(deletedRow.targetDocumentId, null);
    assert.equal(deletedRow.folderId, carolPersonal.id);
    assert.equal(deletedRow.ownerId, carol.id);
    assert.equal(deletedRow.visibility, "private");
    // A document whose folder is in the Trash, without a fallback, is refused.
    assert.deepEqual(
      [row(itemOf(docs.archived)).action, row(itemOf(docs.archived)).reason],
      ["rejected", "folder-missing"],
    );
    assert.equal(row(absent).action, "create");
    assert.equal(row(absent).targetDocumentId, absent.documentId);
    assert.equal(row(absent).visibility, "shared");
    assert.deepEqual(
      [row(homeless).action, row(homeless).reason],
      ["rejected", "folder-missing"],
    );
    assert.equal(row(broken).action, "create");
    assert.equal(row(broken).disposition, "private-draft");
    assert.equal(row(broken).visibility, "private");
    assert.equal(row(broken).ownerId, carol.id);
    assert.equal(row(markdown).action, "create");
    assert.deepEqual(
      [row(strangerOwned).action, row(strangerOwned).reason],
      ["rejected", "owner-missing"],
    );
    assert.deepEqual(
      [row(presentation).action, row(presentation).reason],
      ["rejected", "kind-not-restorable"],
    );

    // With a fallback folder, the documents whose folder is gone go there.
    const withFallback = await cli(operator, [
      "--all",
      "--fallback-folder",
      platform.id,
    ]);
    assert.notEqual(withFallback.planDigest, preview.planDigest);
    for (const entry of [itemOf(docs.archived), homeless]) {
      const r = withFallback.items.find(
        (i) => i.sourceDocumentId === entry.documentId,
      );
      assert.deepEqual(
        [r.action, r.folderId, r.folderSource],
        ["create", platform.id, "fallback"],
      );
    }
    // Another person's Personal area is never a fallback.
    const intoOperator = await cli(operator, [
      "--document",
      homeless.documentId,
      "--fallback-folder",
      operatorPersonal.id,
    ]);
    assert.equal(
      intoOperator.items[0].reason,
      "fallback-folder-not-owners-area",
    );

    // --- A tampered backup is refused before the database is touched. ---
    const tampered = await exportBackup("tampered");
    const tamperedManifest = JSON.parse(
      await readFile(join(tampered, BACKUP_MANIFEST_NAME), "utf8"),
    );
    await writeFile(
      join(tampered, ...tamperedManifest.items[0].path.split("/")),
      "diagram: '1'\ntitle: injected\n",
    );
    await assert.rejects(cli(operator, ["--all"], tampered), {
      code: "backup-integrity-failed",
    });
    assert.deepEqual(await counts(), before);

    // --- Apply needs the reviewed plan; a changed plan writes nothing. ---
    await assert.rejects(
      cli(operator, [
        "--all",
        "--fallback-folder",
        platform.id,
        "--apply",
        "--expect-plan",
        preview.planDigest,
      ]),
      { code: "precondition-failed" },
    );
    assert.deepEqual(await counts(), before);

    const applied = await cli(operator, [
      "--all",
      "--apply",
      "--expect-plan",
      preview.planDigest,
    ]);
    assert.equal(applied.mode, "apply");
    const result = (entry) =>
      applied.items.find((i) => i.sourceDocumentId === entry.documentId);
    assert.equal(
      applied.items.filter((i) => i.result === "failed").length,
      0,
      JSON.stringify(applied.items.filter((i) => i.result === "failed")),
    );

    // The edited document: a new version with the backed-up bytes, nothing overwritten.
    const editedHistory = (
      await client.query(
        "SELECT id, revision_kind AS kind, parent_revision_id, restored_from_revision_id, content_hash, actor_id FROM revisions WHERE document_id=$1 ORDER BY created_at, id",
        [docs.edited.id],
      )
    ).rows;
    assert.equal(editedHistory.length, 3);
    const restoredRevision = editedHistory[2];
    assert.equal(result(editedItem).result, "appended");
    assert.equal(restoredRevision.id, result(editedItem).revisionId);
    assert.equal(restoredRevision.kind, "restore");
    assert.equal(
      restoredRevision.restored_from_revision_id,
      editedItem.revisionId,
    );
    assert.equal(restoredRevision.parent_revision_id, editedHistory[1].id);
    assert.equal(restoredRevision.content_hash, editedItem.contentHash);
    assert.equal(restoredRevision.actor_id, operator.id);

    // The deleted note: a new document, original owner, folder and exact bytes;
    // the deleted one stays in the Trash untouched.
    const created = await store.read((tx) =>
      tx.documents.get(result(itemOf(docs.deleted)).documentId),
    );
    assert.notEqual(created.id, docs.deleted.id);
    assert.equal(created.ownerId, carol.id);
    assert.equal(created.folderId, carolPersonal.id);
    assert.equal(created.visibility, "private");
    const createdBytes = (
      await client.query("SELECT content_hash FROM revisions WHERE id=$1", [
        created.headRevisionId,
      ])
    ).rows[0].content_hash;
    assert.equal(createdBytes, itemOf(docs.deleted).contentHash);
    assert.ok(
      (
        await client.query("SELECT deleted_at FROM documents WHERE id=$1", [
          docs.deleted.id,
        ])
      ).rows[0].deleted_at,
    );
    // The absent document came back under its own id, so references to it resolve.
    assert.equal(result(absent).documentId, absent.documentId);
    assert.equal(result(absent).result, "created");
    // The invalid text became Carol's private draft.
    const draft = await store.read((tx) =>
      tx.documents.get(result(broken).documentId),
    );
    assert.equal(draft.visibility, "private");
    assert.equal(draft.ownerId, carol.id);
    assert.equal(result(markdown).result, "created");
    for (const entry of [itemOf(docs.same), itemOf(docs.archived), homeless])
      assert.equal(result(entry).result, "not-applied");

    // One audit row per write, by the operator, naming the backed-up revision.
    const writes = applied.items.filter((i) =>
      ["created", "appended"].includes(i.result),
    );
    const audits = await auditRows();
    assert.equal(audits.length, writes.length);
    for (const w of writes) {
      const a = audits.filter((r) => r.resource_id === w.documentId);
      assert.equal(a.length, 1, w.path);
      assert.equal(a[0].actor_id, operator.id);
      assert.equal(
        a[0].action,
        w.result === "created"
          ? RESTORE_AUDIT_ACTIONS.create
          : RESTORE_AUDIT_ACTIONS.append,
      );
      assert.equal(a[0].details.sourceDocumentId, w.sourceDocumentId);
      assert.equal(a[0].details.sourceRevisionId, w.sourceRevisionId);
      assert.equal(a[0].details.contentHash, w.contentHash);
      assert.equal(a[0].details.planDigest, preview.planDigest);
    }

    // --- A rerun is idempotent: everything written is now identical. ---
    const again = await cli(operator, ["--all"]);
    for (const entry of [
      editedItem,
      itemOf(docs.same),
      absent,
      broken,
      markdown,
    ])
      assert.equal(
        again.items.find((i) => i.sourceDocumentId === entry.documentId).action,
        "skip-identical",
        entry.path,
      );
    const deletedAgain = again.items.find(
      (i) => i.sourceDocumentId === itemOf(docs.deleted).documentId,
    );
    assert.deepEqual(
      [deletedAgain.action, deletedAgain.reason, deletedAgain.targetDocumentId],
      ["skip-identical", "restored-earlier", created.id],
    );
    const afterApply = await counts();
    const rerun = await cli(operator, [
      "--all",
      "--apply",
      "--expect-plan",
      again.planDigest,
    ]);
    assert.equal(
      rerun.items.some((i) => ["created", "appended"].includes(i.result)),
      false,
    );
    assert.deepEqual(await counts(), afterApply);

    // A later edit of the restored copy is restored onto that copy, not a third document.
    await edit(created, carol, yaml("Deleted note", "\n  - id: edited"));
    const onto = await cli(operator, [
      "--document",
      itemOf(docs.deleted).documentId,
    ]);
    assert.deepEqual(
      [
        onto.items[0].action,
        onto.items[0].targetDocumentId,
        onto.items[0].onto,
      ],
      ["append", created.id, "earlier-restore"],
    );
    assert.equal(onto.items[0].restoredFromRevisionId, null);

    // A shared document is never given invalid text: the append is refused and reported.
    const sharedBroken = await create(
      carol,
      platform,
      "Shared",
      yaml("Shared"),
    );
    const bad = await extra(
      "team/Platform/shared.yaml",
      'diagram: "1"\nnodes: [\n',
      {
        documentId: sharedBroken.id,
        title: "Shared",
      },
    );
    await writeManifest();
    const refused = await cli(operator, ["--document", bad.documentId]);
    assert.deepEqual(
      [refused.items[0].action, refused.items[0].reason],
      ["rejected", "invalid-content-on-shared-document"],
    );
  }));

test("a restore test is recorded without writing content, and the daily line of the app reads it", () =>
  withRestoreWorld(async (world) => {
    const { client, members, administrators, person, folder, yaml } = world;
    const operator = await person("Operator", [members, administrators]),
      carol = await person("Carol");
    const platform = await folder("Platform", carol);
    await world.create(carol, platform, "Kept", yaml("Kept"));
    const backup = await world.exportBackup("tested");
    const commit = "c".repeat(40);

    // The line as the running server writes it: its own role, its own read.
    const app = createPostgresStore({
      connectionString: world.runtimeUrl,
      ssl: false,
    });
    const status = async (days = 0) => {
      const lines = [];
      // The database dates the tests, so its clock counts the days: the engine's
      // may run ahead of this machine's, and 91 days would then read as 90.
      const {
        rows: [{ now }],
      } = await client.query("SELECT clock_timestamp() AS now");
      await recordRestoreTestStatus({
        store: app,
        tenantId: world.tenantId,
        log: (line) => lines.push(line),
        limitDays: 90,
        clock: () => now.getTime() + days * 86400000,
      });
      const [{ restoreTest, kinds, documentsPassDays, databasePassDays }] =
        lines;
      return [restoreTest, kinds, documentsPassDays, databasePassDays];
    };
    const content = async () =>
      (
        await client.query(
          "SELECT (SELECT count(*) FROM documents)::int AS documents, (SELECT count(*) FROM revisions)::int AS revisions, (SELECT count(*) FROM event_outbox)::int AS events",
        )
      ).rows[0];
    const recorded = async () =>
      (
        await client.query(
          "SELECT actor_id, resource_id, details FROM audit WHERE action='operator.restore.test' ORDER BY created_at, id",
        )
      ).rows;
    try {
      // No test yet: the days count from the first migration.
      const both = ["documents", "database"];
      assert.deepEqual(await status(), ["never", both, null, null]);
      assert.deepEqual(await status(91), ["overdue", both, null, null]);

      const before = await content();
      const passed = await world.cli(operator, ["--all", "--test"], backup, {
        commit,
      });
      assert.deepEqual(passed.test, {
        kind: "documents",
        outcome: "passed",
        counts: { restorable: 1, heldBack: 0, unusable: 0 },
        recorded: true,
      });
      assert.deepEqual(await content(), before);
      const [first] = await recorded();
      assert.equal(first.actor_id, operator.id);
      assert.equal(first.resource_id, world.tenantId);
      assert.deepEqual(first.details, {
        kind: "documents",
        outcome: "passed",
        commit,
        manifestHash: passed.report.manifestHash,
        counts: passed.test.counts,
      });
      // The documents passed; the database was never tested.
      assert.deepEqual(await status(), ["never", ["database"], 0, null]);
      assert.deepEqual(await status(91), ["overdue", both, 91, null]);

      // A failed database test stays failed until one of the same kind passes.
      const database = (outcome) =>
        world.cli(operator, ["--record-database-test", outcome], null);
      await database("failed");
      assert.deepEqual(await status(), ["failed", ["database"], 0, null]);
      await world.cli(operator, ["--all", "--test"], backup, { commit });
      assert.deepEqual(await status(), ["failed", ["database"], 0, null]);
      await database("passed");
      assert.deepEqual(await status(), ["passed", both, 0, 0]);

      // A damaged backup is a recorded, failed test.
      const { items } = JSON.parse(
        await readFile(join(backup, BACKUP_MANIFEST_NAME), "utf8"),
      );
      await writeFile(join(backup, ...items[0].path.split("/")), "changed\n");
      const damaged = await world.cli(operator, ["--all", "--test"], backup, {
        commit,
      });
      assert.equal(damaged.test.code, "backup-integrity-failed");
      assert.equal(damaged.test.recorded, true);
      assert.deepEqual(await status(), ["failed", ["documents"], 0, 0]);

      // Nobody but an administrator records one.
      const rows = (await recorded()).length;
      assert.equal(rows, 5);
      await assert.rejects(
        world.cli(carol, ["--record-database-test", "passed"], null),
      );
      assert.equal((await recorded()).length, rows);
      assert.deepEqual(await content(), before);
    } finally {
      await app.close();
    }
  }));
