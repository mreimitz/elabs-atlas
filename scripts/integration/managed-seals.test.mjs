import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { migrateManaged } from "../migrate-managed.mjs";
import { prefixMigration } from "./migration-expectations.mjs";

// This suite keeps its historical restore contract on migrations 001+002.
const SEAL_MIGRATIONS = [
  "001-foundation.sql",
  "002-permanent-manifest-seals.sql",
];

if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(
    process.env.ATLAS_DB_TEST_CONTAINER ?? "",
  ) ||
  !process.env.ATLAS_DB_TEST_URL?.includes("@127.0.0.1:") ||
  !/^postgres@sha256:[a-f0-9]{64}$/.test(
    process.env.ATLAS_DB_TEST_IMAGE_DIGEST ?? "",
  )
)
  throw new Error("Run only via scripts/test-managed-db.mjs");
const digest = process.env.ATLAS_DB_TEST_IMAGE_DIGEST;
const password = randomBytes(24).toString("hex");
const user = "atlas_seals_test",
  database = "atlas_seals_test";
const owned = [],
  clients = [];
const bytes = Buffer.from("\uFEFF# Zürich 東京 😀\r\nname: sealed  \r\n\r\n");
const contentHash = `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
const denied = (error) => error.code === "23514";
function docker(args, input) {
  const result = spawnSync("docker", args, {
    input,
    maxBuffer: 32 * 1024 * 1024,
  });
  if (result.status !== 0)
    throw new Error("Own disposable seal fixture Docker command failed");
  return result.stdout;
}
async function connect(connectionString) {
  const client = new pg.Client({
    connectionString,
    connectionTimeoutMillis: 1000,
    statement_timeout: 5000,
    lock_timeout: 1000,
  });
  await client.connect();
  clients.push(client);
  return client;
}
async function cluster(label) {
  const name = `atlas-manifest-seal-test-${label}-${randomUUID()}`;
  docker([
    "run",
    "--detach",
    "--name",
    name,
    "--label",
    "atlas.test=manifest-seals",
    "--publish",
    "127.0.0.1::5432",
    "--env",
    `POSTGRES_USER=${user}`,
    "--env",
    `POSTGRES_PASSWORD=${password}`,
    "--env",
    `POSTGRES_DB=${database}`,
    digest,
  ]);
  owned.push(name);
  const binding = JSON.parse(
    docker([
      "inspect",
      name,
      "--format",
      "{{json .NetworkSettings.Ports}}",
    ]).toString(),
  )["5432/tcp"];
  assert.equal(binding.length, 1);
  assert.equal(binding[0].HostIp, "127.0.0.1");
  const connectionString = `postgresql://${user}:${password}@127.0.0.1:${binding[0].HostPort}/${database}`;
  for (let i = 0; i < 100; i++) {
    try {
      return {
        name,
        connectionString,
        client: await connect(connectionString),
      };
    } catch {
      if (i === 99) throw new Error("Own seal fixture unavailable");
      await new Promise((r) => setTimeout(r, 100));
    }
  }
}
async function audit(client, subject, resource, version = null) {
  await client.query(
    "INSERT INTO audit(id,actor_id,action,resource_id,resource_version,request_id) VALUES($1,$2,'seal.fixture',$3,$4,$5)",
    [randomUUID(), subject, resource, version, randomUUID()],
  );
}
async function identity(client) {
  const subject = randomUUID(),
    folder = randomUUID();
  await client.query("BEGIN");
  await client.query(
    "INSERT INTO subjects(id,tenant_id,object_id,display_name) VALUES($1,$2,$3,'seal fixture')",
    [subject, randomUUID(), randomUUID()],
  );
  await client.query(
    "INSERT INTO folders(id,name,access_mode,policy_revision) VALUES($1,'seal fixture','restricted',$2)",
    [folder, randomUUID()],
  );
  await client.query("INSERT INTO folder_owners VALUES($1,$2)", [
    folder,
    subject,
  ]);
  await client.query("COMMIT");
  return { subject, folder };
}
async function document(
  client,
  who,
  id,
  revision,
  visibility = "private",
  target = id,
  base = null,
) {
  await client.query(
    "INSERT INTO documents(id,folder_id,owner_id,title,kind,visibility,head_revision_id) VALUES($1,$2,$3,'seal fixture','diagram',$4,$5)",
    [id, who.folder, who.subject, visibility, revision],
  );
  await client.query(
    "INSERT INTO revisions(id,document_id,actor_id,source_bytes,content_hash,schema_version,renderer_version,valid,diagnostics,review_target_id,review_base_publication_id) VALUES($1,$2,$3,$4,$5,'1','seal-test',true,'[]',$6,$7)",
    [revision, id, who.subject, bytes, contentHash, target, base],
  );
  await audit(client, who.subject, id, 1);
}
// Caller owns BEGIN/COMMIT; all affected parent kinds share one creation_xid.
async function fixture(client, who) {
  const f = Object.fromEntries(
    [
      "privateDocument",
      "privateRevision",
      "document",
      "revision",
      "proposal",
      "publication",
      "assetA",
      "assetB",
    ].map((k) => [k, randomUUID()]),
  );
  await document(client, who, f.privateDocument, f.privateRevision);
  await document(client, who, f.document, f.revision, "shared");
  for (const asset of [f.assetA, f.assetB])
    await client.query(
      "INSERT INTO asset_objects(id,object_key,content_hash,byte_length,content_type,status) VALUES($1,$2,$3,$4,'text/plain','validated')",
      [asset, asset, contentHash, bytes.length],
    );
  await client.query("INSERT INTO revision_assets VALUES($1,$2)", [
    f.revision,
    f.assetA,
  ]);
  await client.query(
    "INSERT INTO revision_dependencies VALUES($1,'diagram:fixture','diagram',$2,$3,$4,'yaml-bytes')",
    [f.revision, f.privateDocument, f.privateRevision, contentHash],
  );
  await client.query(
    "INSERT INTO proposals(id,target_document_id,submitted_document_id,submitted_revision_id,author_id,status) VALUES($1,$2,$2,$3,$4,'submitted')",
    [f.proposal, f.document, f.revision, who.subject],
  );
  await audit(client, who.subject, f.proposal, 1);
  await client.query(
    "INSERT INTO publications(id,document_id,number,revision_document_id,revision_id,proposal_id,author_id,approver_id,renderer_version) VALUES($1,$2,1,$2,$3,$4,$5,$5,'seal-test')",
    [f.publication, f.document, f.revision, f.proposal, who.subject],
  );
  await audit(client, who.subject, f.publication);
  await client.query(
    "INSERT INTO publication_dependencies VALUES($1,'diagram:fixture','diagram',$2,$3,$4,'yaml-bytes')",
    [f.publication, f.privateDocument, f.privateRevision, contentHash],
  );
  return f;
}
const childQueries = (f) => [
  [
    "revision assets",
    "INSERT INTO revision_assets VALUES($1,$2)",
    [f.revision, f.assetB],
  ],
  [
    "revision dependencies",
    "INSERT INTO revision_dependencies VALUES($1,'diagram:late','diagram',$2,$3,$4,'yaml-bytes')",
    [f.revision, f.privateDocument, f.privateRevision, contentHash],
  ],
  [
    "publication dependencies",
    "INSERT INTO publication_dependencies VALUES($1,'diagram:late','diagram',$2,$3,$4,'yaml-bytes')",
    [f.publication, f.privateDocument, f.privateRevision, contentHash],
  ],
  [
    "copy origin",
    "INSERT INTO copy_origins VALUES($1,$2,$3,$4)",
    [f.privateDocument, f.document, f.publication, f.revision],
  ],
];
async function rejectChildren(client, f, inTransaction = false) {
  for (const [label, sql, values] of childQueries(f)) {
    if (inTransaction) await client.query("SAVEPOINT seal_probe");
    await assert.rejects(client.query(sql, values), denied, label);
    if (inTransaction) await client.query("ROLLBACK TO SAVEPOINT seal_probe");
  }
}
async function coverage(client) {
  const result = await client.query(
    "SELECT (SELECT count(*) FROM documents d LEFT JOIN document_manifest_seals s ON s.document_id=d.id WHERE s.document_id IS NULL)::int AS documents,(SELECT count(*) FROM revisions r LEFT JOIN revision_manifest_seals s ON s.revision_id=r.id WHERE s.revision_id IS NULL)::int AS revisions,(SELECT count(*) FROM publications p LEFT JOIN publication_manifest_seals s ON s.publication_id=p.id WHERE s.publication_id IS NULL)::int AS publications",
  );
  assert.deepEqual(result.rows[0], {
    documents: 0,
    revisions: 0,
    publications: 0,
  });
}
async function runtime(client) {
  await client.query("CREATE ROLE atlas_seal_runtime");
  await client.query("GRANT USAGE ON SCHEMA public TO atlas_seal_runtime");
  await client.query(
    "GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO atlas_seal_runtime",
  );
  await client.query(
    "REVOKE INSERT,UPDATE,DELETE ON document_manifest_seals,revision_manifest_seals,publication_manifest_seals FROM atlas_seal_runtime",
  );
  await client.query("SET ROLE atlas_seal_runtime");
}

test("permanent manifest sealing and real fresh-cluster logical restore", async (t) => {
  let directory;
  const cleanupFailures = [];
  let primaryFailure;
  try {
    const source = await cluster("source"),
      target = await cluster("target");
    console.log(
      JSON.stringify({
        sealEvidence: {
          imageDigest: digest,
          version: (await source.client.query("SELECT version()")).rows[0]
            .version,
          containers: owned,
          loopbackOnly: true,
        },
      }),
    );
    directory = await mkdtemp(join(tmpdir(), "atlas-seal-migrations-"));
    const migration001 = await readFile(
      new URL(
        "../../server/managed/migrations/001-foundation.sql",
        import.meta.url,
      ),
      "utf8",
    );
    await writeFile(join(directory, "001-foundation.sql"), migration001);
    await migrateManaged({
      connectionString: source.connectionString,
      ssl: false,
      directory,
    });
    const who = await identity(source.client);
    // Naturally allocate a source XID ahead of the independent target cluster.
    for (let i = 0; i < 1200; i++)
      await source.client.query("SELECT pg_current_xact_id()");
    await source.client.query("BEGIN");
    const legacy = await fixture(source.client, who);
    const historicalXid = (
      await source.client.query(
        "SELECT creation_xid::text AS xid FROM revisions WHERE id=$1",
        [legacy.revision],
      )
    ).rows[0].xid;
    await source.client.query("COMMIT");
    const migration002 = await readFile(
      new URL(
        "../../server/managed/migrations/002-permanent-manifest-seals.sql",
        import.meta.url,
      ),
      "utf8",
    );
    await writeFile(
      join(directory, "002-permanent-manifest-seals.sql"),
      migration002,
    );
    await t.test(
      "upgrade backfills all existing parents without migration001 checksum drift; rerun is empty",
      async () => {
        assert.deepEqual(
          await migrateManaged({
            connectionString: source.connectionString,
            ssl: false,
            directory,
          }),
          prefixMigration(SEAL_MIGRATIONS, 1),
        );
        await coverage(source.client);
        assert.deepEqual(
          await migrateManaged({
            connectionString: source.connectionString,
            ssl: false,
            directory,
          }),
          prefixMigration(SEAL_MIGRATIONS, 2),
        );
        assert.equal(
          (
            await source.client.query(
              "SELECT checksum FROM schema_migrations WHERE version=1",
            )
          ).rows[0].checksum,
          createHash("sha256").update(migration001).digest("hex"),
        );
        const migration002 = await readFile(
          new URL(
            "../../server/managed/migrations/002-permanent-manifest-seals.sql",
            import.meta.url,
          ),
          "utf8",
        );
        await writeFile(
          join(directory, "002-permanent-manifest-seals.sql"),
          `${migration002}\n-- checksum drift\n`,
        );
        await assert.rejects(
          migrateManaged({
            connectionString: source.connectionString,
            ssl: false,
            directory,
          }),
          (error) => error.code === "migration-checksum-drift",
        );
        await writeFile(
          join(directory, "002-permanent-manifest-seals.sql"),
          migration002,
        );
        await rejectChildren(source.client, legacy);
      },
    );
    await t.test(
      "least-privilege runtime builds every legitimate child and origin; owner trigger seals at commit",
      async () => {
        await runtime(source.client);
        await source.client.query("BEGIN");
        const fresh = await fixture(source.client, who);
        const copy = randomUUID(),
          copyRevision = randomUUID();
        // Origin is added before its revision, retaining the real repository order.
        await source.client.query(
          "INSERT INTO documents(id,folder_id,owner_id,title,kind,visibility,head_revision_id) VALUES($1,$2,$3,'copy','diagram','private',$4)",
          [copy, who.folder, who.subject, copyRevision],
        );
        await source.client.query(
          "INSERT INTO copy_origins VALUES($1,$2,$3,$4)",
          [copy, fresh.document, fresh.publication, fresh.revision],
        );
        await source.client.query(
          "INSERT INTO revisions(id,document_id,actor_id,source_bytes,content_hash,schema_version,renderer_version,valid,diagnostics,review_target_id,review_base_publication_id) VALUES($1,$2,$3,$4,$5,'1','seal-test',true,'[]',$6,$7)",
          [
            copyRevision,
            copy,
            who.subject,
            bytes,
            contentHash,
            fresh.document,
            fresh.publication,
          ],
        );
        await audit(source.client, who.subject, copy, 1);
        assert.equal(
          (
            await source.client.query(
              "SELECT count(*)::int AS n FROM revision_manifest_seals WHERE revision_id=$1",
              [fresh.revision],
            )
          ).rows[0].n,
          0,
        );
        await source.client.query("COMMIT");
        await coverage(source.client);
        await rejectChildren(source.client, fresh);
        for (const [table, key, id] of [
          ["document_manifest_seals", "document_id", fresh.document],
          ["revision_manifest_seals", "revision_id", fresh.revision],
          ["publication_manifest_seals", "publication_id", fresh.publication],
        ]) {
          for (const sql of [
            `INSERT INTO ${table} VALUES($1)`,
            `UPDATE ${table} SET ${key}=$1 WHERE ${key}=$1`,
            `DELETE FROM ${table} WHERE ${key}=$1`,
          ])
            await assert.rejects(
              source.client.query(sql, [id]),
              (e) => e.code === "42501",
            );
        }
        for (const sql of [
          "CREATE TABLE forbidden_seal_ddl(id int)",
          "ALTER TABLE revisions DISABLE TRIGGER ALL",
          "SELECT public.commit_manifest_seal()",
        ])
          await assert.rejects(
            source.client.query(sql),
            (e) => e.code === "42501",
          );
        await source.client.query("RESET ROLE");
      },
    );
    await t.test(
      "forced early deferred sealing closes the same transaction; broad DML cannot mutate or manufacture old seals",
      async () => {
        await source.client.query(
          "GRANT INSERT,UPDATE,DELETE ON document_manifest_seals,revision_manifest_seals,publication_manifest_seals TO atlas_seal_runtime",
        );
        await source.client.query("SET ROLE atlas_seal_runtime");
        await source.client.query("BEGIN");
        const early = await fixture(source.client, who);
        await source.client.query("SET CONSTRAINTS ALL IMMEDIATE");
        await rejectChildren(source.client, early, true);
        await source.client.query("COMMIT");
        for (const [table, key, id] of [
          ["document_manifest_seals", "document_id", early.document],
          ["revision_manifest_seals", "revision_id", early.revision],
          ["publication_manifest_seals", "publication_id", early.publication],
        ]) {
          await assert.rejects(
            source.client.query(
              `UPDATE ${table} SET ${key}=$1 WHERE ${key}=$1`,
              [id],
            ),
            denied,
          );
          await assert.rejects(
            source.client.query(`DELETE FROM ${table} WHERE ${key}=$1`, [id]),
            denied,
          );
          await assert.rejects(
            source.client.query(`INSERT INTO ${table} VALUES($1)`, [
              randomUUID(),
            ]),
            denied,
          );
          await assert.rejects(
            source.client.query(`INSERT INTO ${table} VALUES($1)`, [
              legacy[
                key === "document_id"
                  ? "document"
                  : key === "revision_id"
                    ? "revision"
                    : "publication"
              ],
            ]),
            denied,
          );
        }
        await source.client.query("RESET ROLE");
        await source.client.query(
          "REVOKE INSERT,UPDATE,DELETE ON document_manifest_seals,revision_manifest_seals,publication_manifest_seals FROM atlas_seal_runtime",
        );
      },
    );
    await t.test(
      "failed deferred audit rolls back parents, children, seals, audit and terminal outbox counter",
      async () => {
        const before = (
          await source.client.query("SELECT sequence FROM event_clock")
        ).rows[0].sequence;
        await source.client.query("BEGIN");
        const failed = await fixture(source.client, who);
        const missing = randomUUID(),
          missingRevision = randomUUID();
        await source.client.query(
          "INSERT INTO documents(id,folder_id,owner_id,title,kind,visibility,head_revision_id) VALUES($1,$2,$3,'missing audit','diagram','private',$4)",
          [missing, who.folder, who.subject, missingRevision],
        );
        await source.client.query(
          "INSERT INTO revisions(id,document_id,actor_id,source_bytes,content_hash,schema_version,renderer_version,valid,diagnostics,review_target_id) VALUES($1,$2,$3,$4,$5,'1','seal-test',true,'[]',$2)",
          [missingRevision, missing, who.subject, bytes, contentHash],
        );
        await source.client.query(
          "UPDATE event_clock SET sequence=sequence+1 RETURNING sequence",
        );
        await source.client.query(
          "INSERT INTO event_outbox(sequence,id,type,resource_id,request_id) SELECT sequence,$1,'document.changed',$2,'failed-seal' FROM event_clock",
          [randomUUID(), failed.document],
        );
        await assert.rejects(source.client.query("COMMIT"), denied);
        await source.client.query("ROLLBACK");
        for (const table of [
          "documents",
          "revisions",
          "publications",
          "audit",
          "document_manifest_seals",
          "revision_manifest_seals",
          "publication_manifest_seals",
          "revision_assets",
          "revision_dependencies",
          "publication_dependencies",
        ]) {
          const key =
            table === "audit"
              ? "resource_id"
              : table.startsWith("document_manifest")
                ? "document_id"
                : table.startsWith("revision_")
                  ? "revision_id"
                  : table.startsWith("publication_")
                    ? "publication_id"
                    : "id";
          const id =
            key === "revision_id" || table === "revisions"
              ? failed.revision
              : key === "publication_id" || table === "publications"
                ? failed.publication
                : failed.document;
          assert.equal(
            (
              await source.client.query(
                `SELECT count(*)::int AS n FROM ${table} WHERE ${key}=$1`,
                [id],
              )
            ).rows[0].n,
            0,
          );
        }
        assert.equal(
          (await source.client.query("SELECT sequence FROM event_clock"))
            .rows[0].sequence,
          before,
        );
        assert.equal(
          (
            await source.client.query(
              "SELECT count(*)::int AS n FROM event_outbox WHERE request_id='failed-seal'",
            )
          ).rows[0].n,
          0,
        );
      },
    );
    await t.test(
      "deferred seals do not wait on another resource after the terminal outbox counter lock",
      async () => {
        const other = await connect(source.connectionString);
        await source.client.query("BEGIN");
        const fresh = await fixture(source.client, who);
        await other.query("BEGIN");
        await other.query("SELECT id FROM documents WHERE id=$1 FOR UPDATE", [
          legacy.document,
        ]);
        try {
          await source.client.query(
            "UPDATE event_clock SET sequence=sequence+1 RETURNING sequence",
          );
          await source.client.query(
            "INSERT INTO event_outbox(sequence,id,type,resource_id,request_id) SELECT sequence,$1,'document.changed',$2,'seal-lock-order' FROM event_clock",
            [randomUUID(), fresh.document],
          );
          await source.client.query("COMMIT");
          await coverage(source.client);
        } finally {
          await other.query("ROLLBACK");
          await other.end();
        }
      },
    );
    await t.test(
      "permanent seals survive an actual own-cluster PostgreSQL restart",
      async () => {
        await source.client.end();
        docker(["restart", source.name]);
        // Docker may answer the port list empty for a moment after a
        // restart, before it publishes the new binding; wait for it.
        let binding = [];
        for (let i = 0; i < 50 && binding.length === 0; i++) {
          if (i > 0) await new Promise((r) => setTimeout(r, 100));
          binding =
            JSON.parse(
              docker([
                "inspect",
                source.name,
                "--format",
                "{{json .NetworkSettings.Ports}}",
              ]).toString(),
            )["5432/tcp"] ?? [];
        }
        assert.equal(binding.length, 1);
        assert.equal(binding[0].HostIp, "127.0.0.1");
        const url = new URL(source.connectionString);
        url.port = binding[0].HostPort;
        source.connectionString = url.href;
        for (let i = 0; i < 100; i++) {
          try {
            source.client = await connect(source.connectionString);
            break;
          } catch {
            if (i === 99)
              throw new Error("Restarted own seal fixture unavailable");
            await new Promise((r) => setTimeout(r, 100));
          }
        }
        await coverage(source.client);
        await rejectChildren(source.client, legacy);
        assert.deepEqual(
          (
            await source.client.query(
              "SELECT source_bytes FROM revisions WHERE id=$1",
              [legacy.revision],
            )
          ).rows[0].source_bytes,
          bytes,
        );
      },
    );
    await t.test(
      "full dump/restore preserves seals; actual historical XID collision denies all four runtime insert paths",
      async () => {
        const dump = docker([
          "exec",
          source.name,
          "pg_dump",
          "-U",
          user,
          "-d",
          database,
          "--format=custom",
          "--no-owner",
          "--no-privileges",
        ]);
        docker(
          [
            "exec",
            "-i",
            target.name,
            "pg_restore",
            "-U",
            user,
            "-d",
            database,
            "--no-owner",
            "--no-privileges",
            "--exit-on-error",
          ],
          dump,
        );
        await coverage(target.client);
        assert.deepEqual(
          await migrateManaged({
            connectionString: target.connectionString,
            ssl: false,
            directory,
          }),
          prefixMigration(SEAL_MIGRATIONS, 2),
        );
        const restored = (
          await target.client.query(
            "SELECT creation_xid::text,xmin::text,source_bytes,content_hash FROM revisions WHERE id=$1",
            [legacy.revision],
          )
        ).rows[0];
        assert.equal(restored.creation_xid, historicalXid);
        assert.deepEqual(restored.source_bytes, bytes);
        assert.equal(restored.content_hash, contentHash);
        await runtime(target.client);
        await rejectChildren(target.client, legacy);
        let xid = BigInt(
          (
            await target.client.query(
              "SELECT pg_current_xact_id()::text AS xid",
            )
          ).rows[0].xid,
        );
        const initialXid = xid.toString();
        assert(
          xid < BigInt(historicalXid),
          "historical fixture must be ahead of fresh target",
        );
        while (xid < BigInt(historicalXid) - 1n)
          xid = BigInt(
            (
              await target.client.query(
                "SELECT pg_current_xact_id()::text AS xid",
              )
            ).rows[0].xid,
          );
        await target.client.query("BEGIN");
        assert.equal(
          (
            await target.client.query(
              "SELECT pg_current_xact_id()::text AS xid",
            )
          ).rows[0].xid,
          historicalXid,
        );
        await rejectChildren(target.client, legacy, true);
        await target.client.query("COMMIT");
        assert.equal(
          (
            await target.client.query(
              "SELECT count(*)::int AS n FROM revision_assets WHERE revision_id=$1",
              [legacy.revision],
            )
          ).rows[0].n,
          1,
        );
        assert.equal(
          (
            await target.client.query(
              "SELECT count(*)::int AS n FROM copy_origins WHERE document_id=$1",
              [legacy.privateDocument],
            )
          ).rows[0].n,
          0,
        );
        console.log(
          JSON.stringify({
            restoreSealEvidence: {
              fullLogicalRestore: "succeeded",
              historicalXid,
              restoredCreationXid: restored.creation_xid,
              restoredPhysicalXmin: restored.xmin,
              targetInitialXid: initialXid,
              collisionXid: historicalXid,
              runtimeInsertPaths: "all-four-denied",
              exactBytesAndHash: "unchanged",
              sealCoverage: "complete",
            },
          }),
        );
        await target.client.query("RESET ROLE");
      },
    );
  } catch (error) {
    primaryFailure = error;
  } finally {
    if (directory) {
      try {
        await rm(directory, { recursive: true, force: true });
      } catch (error) {
        cleanupFailures.push(error);
      }
    }
    for (const client of clients) {
      try {
        await client.end();
      } catch (error) {
        cleanupFailures.push(error);
      }
    }
    for (const name of owned) {
      try {
        docker(["rm", "--force", "--volumes", name]);
        console.log(
          JSON.stringify({
            cleanup: "removed-own-container-and-volume",
            container: name,
          }),
        );
      } catch (error) {
        cleanupFailures.push(error);
      }
    }
  }
  if (primaryFailure || cleanupFailures.length)
    throw new AggregateError(
      [...(primaryFailure ? [primaryFailure] : []), ...cleanupFailures],
      "Seal fixture or own cleanup failed",
    );
});
