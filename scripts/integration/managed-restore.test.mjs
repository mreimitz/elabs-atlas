import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import {
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
  mkdir,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createBackupStore } from "../../server/managed/backup-store.mjs";
import {
  BACKUP_MANIFEST_NAME,
  createBackupExportServices,
} from "../../server/managed/backup-export-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import {
  createRestoreServices,
  RESTORE_AUDIT_ACTIONS,
} from "../../server/managed/restore-services.mjs";
import { createBackupWriter } from "../backup-managed.mjs";
import { runRestoreCli } from "../restore-managed.mjs";

const url = process.env.ATLAS_DB_TEST_URL,
  container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !url?.includes("@127.0.0.1:")
)
  throw Error("Disposable harness required");
const sha = (b) => `sha256:${createHash("sha256").update(b).digest("hex")}`;

test("operator restore of a nightly backup into a running server against actual PostgreSQL", async () => {
  const admin = new pg.Client({ connectionString: url });
  await admin.connect();
  const db = `atlas_restore_${randomUUID().replaceAll("-", "")}`,
    connection = new URL(url);
  connection.pathname = `/${db}`;
  let client, store, temp;
  // DG-80: the CLI connects as a runtime role holding exactly the reviewed
  // production grants (infra/azure/sql/20-runtime-grants.sql), as the Azure
  // restore job does with the runtime credential.
  const runtimeRole = `atlas_rt_${randomUUID().replaceAll("-", "").slice(0, 16)}`,
    runtimePassword = randomUUID();
  let runtimeCreated = false;
  const now = Date.now(),
    tenantId = randomUUID(),
    members = randomUUID(),
    administrators = randomUUID();
  try {
    await admin.query(`CREATE DATABASE ${db}`);
    client = new pg.Client({ connectionString: connection.href });
    await client.connect();
    assert.deepEqual(
      await migrateManaged({ connectionString: connection.href, ssl: false }),
      FRESH_MIGRATION,
    );
    await admin.query(
      `CREATE ROLE ${runtimeRole} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD '${runtimePassword}'`,
    );
    runtimeCreated = true;
    const grantsSql = (
      await readFile(
        new URL("../../infra/azure/sql/20-runtime-grants.sql", import.meta.url),
        "utf8",
      )
    ).replaceAll("atlas_runtime", runtimeRole);
    await client.query(`BEGIN; ${grantsSql}; COMMIT;`);
    const runtimeConnection = new URL(connection.href);
    runtimeConnection.username = runtimeRole;
    runtimeConnection.password = runtimePassword;
    store = createPostgresStore({
      connectionString: connection.href,
      ssl: false,
    });
    temp = await realpath(await mkdtemp(join(tmpdir(), "atlas-restore-db-")));
    await buildManagedEngine({ outDir: join(temp, "engine") });
    const engine = await import(
      pathToFileURL(join(temp, "engine", "content-engine.mjs")).href
    );
    const settings = {
      store,
      tenantId,
      clock: () => now,
      contentCompatibility: createContentCompatibility({
        loadEngine: () => engine,
      }),
      catalogCompatibility: createCatalogCompatibility({
        loadEngine: () => engine,
      }),
      // The production seam counts only the atlas_administrator grant; tests name a group.
      administratorEvidence: createGroupAdministratorEvidence({
        tenantId,
        groupObjectId: administrators,
      }),
    };
    async function person(name, groups = [members]) {
      const s = await store.transaction((tx) =>
          tx.subjects.upsert({
            tenantId,
            objectId: randomUUID(),
            displayName: name,
          }),
        ),
        session = await store.transaction((tx) =>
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
        groupIds: groups,
        verifiedAt: now - 1,
        expiresAt: now + 600000,
        writableUntil: now + 600000,
        identityVersion: "1",
        sessionId: session.id,
        sessionVersion: session.version,
      };
    }
    const operator = await person("Operator", [members, administrators]),
      carol = await person("Carol"),
      bob = await person("Bob");
    const userGrant = (who, role) => ({
      principal: { tenantId, type: "user", objectId: who.objectId },
      role,
    });
    const fixture = (who) => ({
      actorId: who.id,
      action: "fixture",
      requestId: randomUUID(),
    });
    const folder = (name, owner, extra = {}) =>
      store.transaction(
        (tx) =>
          tx.folders.create({
            name,
            ownerIds: [owner.id],
            grants: [userGrant(owner, "folder-owner"), ...(extra.grants ?? [])],
            tenantId,
            accessMode: extra.accessMode ?? "restricted",
            parentId: extra.parentId ?? null,
            audit: fixture(owner),
          }),
        { policyMutation: true },
      );
    const platform = await folder("Platform", carol, {
      grants: [userGrant(operator, "contributor")],
    });
    const archive = await folder("Archive", carol);
    const carolPersonal = await store.transaction(
      async (tx) =>
        (
          await tx.folders.createPersonalRoot({
            ownerId: carol.id,
            grants: [userGrant(carol, "folder-owner")],
            tenantId,
            audit: fixture(carol),
          })
        ).value,
      { policyMutation: true },
    );
    const operatorPersonal = await store.transaction(
      async (tx) =>
        (
          await tx.folders.createPersonalRoot({
            ownerId: operator.id,
            grants: [userGrant(operator, "folder-owner")],
            tenantId,
            audit: fixture(operator),
          })
        ).value,
      { policyMutation: true },
    );
    const yaml = (title, extra = "") =>
      `diagram: "1"\ntitle: ${title}\nnodes:\n  - id: a${extra}\nedges: []\n`;
    const create = (who, f, title, text, extra = {}) =>
      store.transaction((tx) =>
        tx.documents.createWithRevision({
          folderId: f.id,
          ownerId: who.id,
          title,
          kind: extra.kind ?? "diagram",
          visibility: extra.visibility ?? "shared",
          revision: {
            sourceBytes: Buffer.from(text, "utf8"),
            actorId: who.id,
            valid: extra.valid ?? true,
            schemaVersion: "1",
            rendererVersion: "fixture",
          },
          audit: {
            actorId: who.id,
            action: "document.create",
            requestId: randomUUID(),
          },
        }),
      );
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
    const exportBackup = async (name) => {
      const out = join(temp, name),
        backupStore = createBackupStore({
          connectionString: connection.href,
          ssl: false,
        });
      try {
        await createBackupExportServices({
          store: backupStore,
          tenantId,
        }).exportBackup({ writer: createBackupWriter(out) });
      } finally {
        await backupStore.close();
      }
      return out;
    };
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
    const edit = (d, who, text) =>
      store.transaction(async (tx) => {
        const cur = await tx.documents.get(d.id);
        return tx.documents.append({
          documentId: d.id,
          expectedHeadRevisionId: cur.headRevisionId,
          expectedVersion: cur.version,
          revision: {
            sourceBytes: Buffer.from(text, "utf8"),
            actorId: who.id,
            valid: true,
            schemaVersion: "1",
            rendererVersion: "fixture",
          },
          audit: {
            actorId: who.id,
            action: "document.update",
            requestId: randomUUID(),
          },
        });
      });
    const remove = (d) =>
      store.transaction(
        async (tx) => {
          const cur = await tx.documents.get(d.id);
          return tx.documents.softDelete({
            id: d.id,
            expectedVersion: cur.version,
            audit: fixture(carol),
          });
        },
        { policyMutation: true },
      );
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

    // --- The CLI: identity and database from explicit configuration. ---
    // The identity settings as JSON, as the Azure restore job passes them.
    const identityJson = JSON.stringify({
      tenantId,
      clientId: "44444444-4444-4444-8444-444444444444",
      origin: "https://atlas.example.test",
      callbackUrl: "https://atlas.example.test/api/auth/callback",
      eligibilityGroupIds: [members],
      membershipMode: "direct",
      readinessObjectId: "66666666-6666-4666-8666-666666666666",
      absoluteSessionMs: 3600000,
      idleSessionMs: 1800000,
      evidenceMaxAgeMs: 300000,
      attemptTtlMs: 600000,
      networkTimeoutMs: 5000,
      maxGraphPages: 10,
      maxGraphResults: 1000,
      maxGraphResponseBytes: 1048576,
    });
    const env = {
      ATLAS_RESTORE_DATABASE_URL: runtimeConnection.href,
      ATLAS_RESTORE_DATABASE_TLS: "disable",
      ATLAS_RESTORE_IDENTITY_CONFIG_JSON: identityJson,
      ATLAS_RESTORE_CLIENT_SECRET: "secret",
      ATLAS_RESTORE_SESSION_TOKEN: "token",
    };
    const cli = (who, argv, dir = backup) =>
      runRestoreCli({
        argv: ["--backup", dir, "--actor", who.id, ...argv],
        env,
        deps: {
          createIdentity: () => ({ authenticate: async () => who }),
          administratorEvidence: settings.administratorEvidence,
          createRestoreServices: (config) =>
            createRestoreServices({
              ...settings,
              ...config,
              store: config.store,
            }),
        },
      });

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
  } finally {
    await store?.close();
    await client?.end();
    if (temp) await rm(temp, { recursive: true, force: true });
    await admin.query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
    if (runtimeCreated) await admin.query(`DROP ROLE IF EXISTS ${runtimeRole}`);
    await admin.end();
  }
});
