import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { migrateManaged } from "../../migrate-managed.mjs";
import { FRESH_MIGRATION } from "../migration-expectations.mjs";
import { buildManagedEngine } from "../../build-managed-engine.mjs";
import { createPostgresStore } from "../../../server/managed/postgres.mjs";
import { createBackupStore } from "../../../server/managed/backup-store.mjs";
import { createBackupExportServices } from "../../../server/managed/backup-export-services.mjs";
import { createContentCompatibility } from "../../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../../server/managed/catalog-compatibility.mjs";
import { createGroupAdministratorEvidence } from "../../../server/managed/facts.mjs";
import { formTableIn } from "../../../server/managed/form-source-check.mjs";
import { createRestoreServices } from "../../../server/managed/restore-services.mjs";
import { createBackupWriter } from "../../backup-managed.mjs";
import { runRestoreCli } from "../../restore-managed.mjs";

const url = process.env.ATLAS_DB_TEST_URL,
  container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !url?.includes("@127.0.0.1:")
)
  throw Error("Disposable harness required");

/**
 * The nightly backup and the restore CLI over one migrated database, for a suite that builds its
 * content in a world of its own. `client` is a connection to that database, `settings` the
 * services' settings there, `members` a group id. `close` after the database is gone.
 */
export async function restoreTools({
  databaseUrl,
  client,
  temp,
  tenantId,
  members,
  settings,
}) {
  // DG-80: the CLI connects as a runtime role holding exactly the reviewed
  // production grants (infra/azure/sql/20-runtime-grants.sql), as the Azure
  // restore job does with the runtime credential.
  const runtimeRole = `atlas_rt_${randomUUID().replaceAll("-", "").slice(0, 16)}`,
    runtimePassword = randomUUID();
  await client.query(
    `CREATE ROLE ${runtimeRole} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD '${runtimePassword}'`,
  );
  const close = async () => {
    const admin = new pg.Client({ connectionString: url });
    await admin.connect();
    await admin.query(`DROP ROLE IF EXISTS ${runtimeRole}`);
    await admin.end();
  };
  const grantsSql = (
    await readFile(
      new URL(
        "../../../infra/azure/sql/20-runtime-grants.sql",
        import.meta.url,
      ),
      "utf8",
    )
  ).replaceAll("atlas_runtime", runtimeRole);
  await client.query(`BEGIN; ${grantsSql}; COMMIT;`);
  const runtimeConnection = new URL(databaseUrl);
  runtimeConnection.username = runtimeRole;
  runtimeConnection.password = runtimePassword;
  const exportBackup = async (name) => {
    const out = join(temp, name),
      backupStore = createBackupStore({
        connectionString: databaseUrl,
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
  // `dir` null: a run without a backup; `rest`: what the restore job adds.
  const cli = (who, argv, dir, rest = {}) =>
    runRestoreCli({
      ...rest,
      argv: [
        ...(dir === null ? [] : ["--backup", dir]),
        "--actor",
        who.id,
        ...argv,
      ],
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

  /**
   * The documents `list` as if they had never been stored, with everything that is about them:
   * every row that names a lost row by a foreign key is lost as well, and so is a copy made from
   * a lost document. `assetIds`, `artwork` (theme pictures, bare hashes) and `fonts` (theme
   * fonts, bare hashes) name stored files to lose with them. `requestIds` names folder
   * publication requests to lose; a request that names a lost version is lost whole. Returns
   * the ids of all documents that are gone.
   */
  const lose = async (
    list,
    { assetIds = [], artwork = [], fonts = [], requestIds = [] } = {},
  ) => {
    const { rows: keys } = await client.query(
      `SELECT k.conrelid::regclass::text AS child, k.confrelid::regclass::text AS parent,
         (SELECT array_agg(quote_ident(a.attname) ORDER BY c.n) FROM unnest(k.conkey) WITH ORDINALITY c(num, n)
            JOIN pg_attribute a ON a.attrelid=k.conrelid AND a.attnum=c.num)::text[] AS names,
         (SELECT array_agg(quote_ident(a.attname) ORDER BY c.n) FROM unnest(k.confkey) WITH ORDINALITY c(num, n)
            JOIN pg_attribute a ON a.attrelid=k.confrelid AND a.attnum=c.num)::text[] AS of
         FROM pg_constraint k WHERE k.contype='f' AND k.connamespace='public'::regnamespace`,
    );
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = replica");
    await client.query(
      "CREATE TEMP TABLE lost(tbl text, place tid, PRIMARY KEY(tbl, place)) ON COMMIT DROP",
    );
    await client.query(
      "INSERT INTO lost SELECT 'documents', ctid FROM documents WHERE id=ANY($1::uuid[])",
      [list.map((d) => d.id)],
    );
    await client.query(
      "INSERT INTO lost SELECT 'folder_publications', ctid FROM folder_publications WHERE id=ANY($1::uuid[])",
      [requestIds],
    );
    for (let more = 1; more > 0;) {
      more = 0;
      for (const { child, parent, names, of } of keys)
        more += (
          await client.query(
            `INSERT INTO lost SELECT $1, c.ctid FROM ${child} c JOIN ${parent} p ON (${names.map((n) => `c.${n}`).join(",")})=(${of.map((n) => `p.${n}`).join(",")})
               JOIN lost l ON l.tbl=$2 AND l.place=p.ctid ON CONFLICT DO NOTHING`,
            [child, parent],
          )
        ).rowCount;
      more += (
        await client.query(
          "INSERT INTO lost SELECT 'documents', d.ctid FROM documents d JOIN copy_origins o ON o.document_id=d.id JOIN lost l ON l.tbl='copy_origins' AND l.place=o.ctid ON CONFLICT DO NOTHING",
        )
      ).rowCount;
      // A folder request without one of its versions is no request: it goes whole.
      more += (
        await client.query(
          "INSERT INTO lost SELECT DISTINCT 'folder_publications', p.ctid FROM folder_publications p JOIN folder_publication_items i ON i.folder_publication_id=p.id JOIN lost l ON l.tbl='folder_publication_items' AND l.place=i.ctid ON CONFLICT DO NOTHING",
        )
      ).rowCount;
    }
    const documentIds = (
      await client.query(
        "SELECT d.id FROM documents d JOIN lost l ON l.tbl='documents' AND l.place=d.ctid",
      )
    ).rows.map((r) => r.id);
    // Tables that name a document or a version without a foreign key.
    const revisionIds = (
      await client.query(
        "SELECT id FROM revisions WHERE document_id=ANY($1::uuid[])",
        [documentIds],
      )
    ).rows.map((r) => r.id);
    const { rows: columns } = await client.query(
      `SELECT c.table_name, c.column_name FROM information_schema.columns c
         JOIN information_schema.tables t USING (table_schema, table_name)
        WHERE c.table_schema='public' AND t.table_type='BASE TABLE' AND c.data_type='uuid'
          AND c.column_name IN ('document_id','revision_id') AND c.table_name<>'documents'`,
    );
    const { rows: tables } = await client.query(
      "SELECT DISTINCT tbl FROM lost",
    );
    for (const { tbl } of tables)
      await client.query(
        `DELETE FROM ${tbl} t USING lost l WHERE l.tbl=$1 AND l.place=t.ctid`,
        [tbl],
      );
    for (const { table_name: table, column_name: column } of columns)
      await client.query(
        `DELETE FROM "${table}" WHERE "${column}"=ANY($1::uuid[])`,
        [column === "document_id" ? documentIds : revisionIds],
      );
    await client.query(
      "DELETE FROM reference_edges WHERE source_document_id=ANY($1::uuid[]) OR target_document_id=ANY($1::uuid[])",
      [documentIds],
    );
    await client.query(
      "DELETE FROM asset_bytes b USING asset_objects o WHERE o.object_key=b.object_key AND o.id=ANY($1::uuid[])",
      [assetIds],
    );
    await client.query("DELETE FROM asset_objects WHERE id=ANY($1::uuid[])", [
      assetIds,
    ]);
    await client.query(
      "DELETE FROM theme_artwork WHERE content_hash=ANY($1::text[])",
      [artwork],
    );
    await client.query(
      "DELETE FROM theme_fonts WHERE content_hash=ANY($1::text[])",
      [fonts],
    );
    await client.query("COMMIT");
    return documentIds;
  };
  return {
    exportBackup,
    cli,
    lose,
    close,
    // The same database as the app connects to it.
    runtimeUrl: runtimeConnection.href,
  };
}

/**
 * One migrated throwaway database with people, folders, the nightly backup
 * and the restore CLI, for the restore suites. Calls `run` with the helpers
 * and removes everything afterwards.
 */
export async function withRestoreWorld(run, { tenantId = randomUUID() } = {}) {
  const admin = new pg.Client({ connectionString: url });
  await admin.connect();
  const db = `atlas_restore_${randomUUID().replaceAll("-", "")}`,
    connection = new URL(url);
  connection.pathname = `/${db}`;
  let client, store, temp, tools;
  const now = Date.now(),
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
    tools = await restoreTools({
      databaseUrl: connection.href,
      client,
      temp,
      tenantId,
      members,
      settings,
    });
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
    const personalRoot = (who) =>
      store.transaction(
        async (tx) =>
          (
            await tx.folders.createPersonalRoot({
              ownerId: who.id,
              grants: [userGrant(who, "folder-owner")],
              tenantId,
              audit: fixture(who),
            })
          ).value,
        { policyMutation: true },
      );
    const yaml = (title, extra = "") =>
      `diagram: "1"\ntitle: ${title}\nnodes:\n  - id: a${extra}\nedges: []\n`;
    const create = (who, f, title, text, extra = {}) =>
      store.transaction((tx) =>
        tx.documents.createWithRevision({
          ...(extra.id ? { id: extra.id } : {}),
          folderId: f.id,
          ownerId: (extra.owner ?? who).id,
          title,
          kind: extra.kind ?? "diagram",
          visibility: extra.visibility ?? "shared",
          parentDocumentId: extra.parentDocumentId ?? null,
          catalogSource: extra.catalogSource ?? null,
          revision: {
            sourceBytes: Buffer.from(text, "utf8"),
            actorId: who.id,
            valid: extra.valid ?? true,
            schemaVersion: "1",
            rendererVersion: extra.rendererVersion ?? "fixture",
            assetIds: extra.assetIds ?? [],
            // DG-590: no person proved a form's table here, as in an operator's restore.
            ...formTableIn(extra.kind ?? "diagram", text),
            // What the first version shows, written before it is pinned (blocks).
            ...(extra.before
              ? {
                  dependencies: async () => {
                    await extra.before(tx);
                    return [];
                  },
                }
              : {}),
          },
          audit: {
            actorId: who.id,
            action: "document.create",
            requestId: randomUUID(),
          },
        }),
      );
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
            ...formTableIn(cur.kind, text),
          },
          audit: {
            actorId: who.id,
            action: "document.update",
            requestId: randomUUID(),
          },
        });
      });
    const remove = (d, who) =>
      store.transaction(
        async (tx) => {
          const cur = await tx.documents.get(d.id);
          return tx.documents.softDelete({
            id: d.id,
            expectedVersion: cur.version,
            audit: fixture(who),
          });
        },
        { policyMutation: true },
      );
    await run({
      client,
      store,
      settings,
      temp,
      now,
      tenantId,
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
      remove,
      ...tools,
    });
  } finally {
    await store?.close();
    await client?.end();
    if (temp) await rm(temp, { recursive: true, force: true });
    await admin.query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
    await tools?.close();
    await admin.end();
  }
}
