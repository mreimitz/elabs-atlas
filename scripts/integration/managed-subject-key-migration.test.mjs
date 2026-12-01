// DG-396 (contract D, criterion 4): the subject key migration
// (`NNN-subject-provider-key.sql`, schema 103) on PostgreSQL.
//
// A seeded database at the previous release's schema is migrated while the
// previous release's own code (taken from git: the parent of the commit that
// added the migration, or HEAD while it is not committed yet) keeps using
// it. The suite proves the migration is add-only (row counts and every
// existing row unchanged), that the previous release's readiness refuses the
// migrated database only for its exact-schema-version rule, that a signed-in
// request through the previous release's identity and service code passes
// after it, that the three constraints refuse a duplicate provider subject,
// a duplicate object ID and a malformed provider name, and that a database
// dump taken before the migration restores and migrates after it while a
// dump taken after it carries the two columns.
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import pg from "pg";
import { migrateManaged } from "../migrate-managed.mjs";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { SUBJECT_COLUMNS } from "../../server/managed/repositories/identity.mjs";
import { createServiceContext } from "../../server/managed/service-context.mjs";
import { identityHarness as currentHarness } from "../tests/helpers/identity-harness.mjs";
import {
  MIGRATION_FILES,
  SUPPORTED_SCHEMA_VERSION,
  migratedFrom,
} from "./migration-expectations.mjs";

const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const root = fileURLToPath(new URL("../../", import.meta.url));
const KEY_FILE = MIGRATION_FILES.find((f) =>
  f.endsWith("-subject-provider-key.sql"),
);
// The subjects columns before the migration, in table order: what the
// previous release reads and what must stay byte for byte the same.
const OLD_COLUMNS = SUBJECT_COLUMNS.filter(
  (c) => c !== "identity_provider" && c !== "external_subject",
);
const user = decodeURIComponent(new URL(connectionString).username);

function run(command, args, { input, cwd = root } = {}) {
  const result = spawnSync(command, args, {
    cwd,
    input,
    maxBuffer: 512 * 1024 * 1024,
  });
  if (result.status !== 0)
    throw new Error(
      `${command} ${args[0]} failed: ${String(result.stderr).slice(0, 2000)}`,
    );
  return result.stdout;
}

// The previous release's code: the parent of the commit that added the key
// migration, or HEAD while the migration is not committed. Extracted into a
// throwaway directory whose node_modules is this checkout's.
async function previousRelease(t) {
  const added = String(
    run("git", [
      "log",
      "-1",
      "--format=%H",
      "--diff-filter=A",
      "--",
      `server/managed/migrations/${KEY_FILE}`,
    ]),
  ).trim();
  const ref = added ? `${added}^` : "HEAD";
  const dir = await mkdtemp(join(tmpdir(), "atlas-previous-release-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const archive = run("git", [
    "archive",
    "--format=tar",
    ref,
    "server",
    "scripts/tests/helpers",
    "scripts/migrate-managed.mjs",
    "src",
    "schema",
    "pack",
    "package.json",
  ]);
  run("tar", ["-x", "-C", dir], { input: archive });
  await symlink(join(root, "node_modules"), join(dir, "node_modules"), "dir");
  const at = (path) => pathToFileURL(join(dir, path)).href;
  const migrations = (await readdir(join(dir, "server/managed/migrations")))
    .filter((name) => /^\d{3}-[a-z0-9-]+\.sql$/.test(name))
    .sort();
  return {
    ref,
    migrations,
    postgres: await import(at("server/managed/postgres.mjs")),
    serviceContext: await import(at("server/managed/service-context.mjs")),
    readServices: await import(at("server/managed/read-services.mjs")),
    harness: await import(at("scripts/tests/helpers/identity-harness.mjs")),
  };
}

// The harness needs to see commits (the OIDC fake checks the attempt was
// committed before the code exchange), as in managed-identity.test.mjs.
function instrument(store) {
  const state = { commits: 0 };
  return {
    state,
    read: (fn) => store.read(fn),
    ready: () => store.ready(),
    transaction: async (fn, options) => {
      const result = await store.transaction(fn, options);
      state.commits++;
      return result;
    },
  };
}
const cookies = (result) => ({
  sessionToken: result.cookies[0].value,
  csrfToken: result.cookies[1].value,
});
const refusedBy = (code, constraint) => (error) =>
  error?.code === code && error?.constraint === constraint;

// Each table's columns before the migration, in table order. The fingerprint
// reads only these, so a later migration that adds a column (DG-396's two on
// subjects, migration 111's parts_built_at on search_index_state) leaves it
// unchanged, while a migration that changes, drops or retypes an existing
// column's value still changes it or fails the read.
async function columnsBefore(client, tables) {
  const out = {};
  for (const table of tables)
    out[table] = (
      await client.query(
        "SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 ORDER BY ordinal_position",
        [table],
      )
    ).rows.map((r) => r.column_name);
  return out;
}

// Every base table's row count and a digest of its rows over the columns it
// had before the migration, except schema_migrations.
async function fingerprint(client, tables, oldColumns) {
  const out = {};
  for (const table of tables) {
    const columns = oldColumns[table].map((c) => `t."${c}"`).join(",");
    const r = (
      await client.query(
        `SELECT count(*)::int AS n, md5(coalesce(string_agg(x, E'\\n' ORDER BY x), '')) AS digest FROM (SELECT ROW(${columns})::text AS x FROM public.${table} t) rows`,
      )
    ).rows[0];
    out[table] = r;
  }
  return out;
}
async function baseTables(client) {
  return (
    await client.query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name<>'schema_migrations' ORDER BY table_name",
    )
  ).rows.map((r) => r.table_name);
}

test("subject key migration: add-only, the previous release keeps signing in, constraints refuse, dumps restore", async (t) => {
  assert.ok(KEY_FILE, "the subject key migration exists");
  const previous = await previousRelease(t);
  // The key migration comes right after the previous release's schema. It
  // was the newest migration when DG-396 added it; DG-397's migrations 104,
  // 105 and 106 follow it, so the suite migrates to the current schema and the
  // newer records it sets aside below are every one after the previous
  // release's.
  assert.equal(Number(KEY_FILE.slice(0, 3)), previous.migrations.length + 1);
  assert.ok(Number(KEY_FILE.slice(0, 3)) <= SUPPORTED_SCHEMA_VERSION);
  // The previous release's schema: every migration it ships, a prefix of
  // this checkout's directory without the key migration.
  assert.deepEqual(
    previous.migrations,
    MIGRATION_FILES.slice(0, previous.migrations.length),
  );
  assert.ok(!previous.migrations.includes(KEY_FILE));
  assert.equal(
    previous.postgres.SUPPORTED_SCHEMA_VERSION,
    previous.migrations.length,
  );

  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const databases = [];
  const database = async (label) => {
    const name = `atlas_subject_key_${label}_${randomUUID().replaceAll("-", "")}`;
    await admin.query(`CREATE DATABASE ${name}`);
    databases.push(name);
    const url = new URL(connectionString);
    url.pathname = `/${name}`;
    const client = new pg.Client({ connectionString: url.href });
    await client.connect();
    return { name, url: url.href, client };
  };
  const closers = [];
  t.after(async () => {
    for (const close of closers.reverse()) await close().catch(() => {});
    for (const name of databases)
      await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin.end();
  });
  const dump = (name) =>
    run("docker", [
      "exec",
      container,
      "pg_dump",
      "-U",
      user,
      "-d",
      name,
      "--format=custom",
      "--no-owner",
      "--no-privileges",
    ]);
  const restore = (name, bytes) =>
    run(
      "docker",
      [
        "exec",
        "-i",
        container,
        "pg_restore",
        "-U",
        user,
        "-d",
        name,
        "--no-owner",
        "--no-privileges",
        "--exit-on-error",
      ],
      { input: bytes },
    );

  // The seeded database at the previous release's schema.
  const a = await database("a");
  closers.push(() => a.client.end());
  const prefix = await mkdtemp(join(tmpdir(), "atlas-subject-key-prefix-"));
  t.after(() => rm(prefix, { recursive: true, force: true }));
  for (const file of previous.migrations)
    await writeFile(
      join(prefix, file),
      await readFile(join(root, "server/managed/migrations", file)),
    );
  assert.deepEqual(
    await migrateManaged({
      connectionString: a.url,
      ssl: false,
      directory: prefix,
    }),
    {
      version: previous.migrations.length,
      applied: previous.migrations.length,
    },
  );
  const previousStore = previous.postgres.createPostgresStore({
    connectionString: a.url,
    ssl: false,
  });
  closers.push(() => previousStore.close());
  assert.equal(await previousStore.ready(), true);

  // Seed through the previous release's own sign-in and repository: the
  // harness person signs in (subject and session), two colleagues are
  // recorded as a grant or invitation records them.
  const h = previous.harness.identityHarness({
    store: instrument(previousStore),
  });
  const signedIn = await h.login();
  const colleagues = [];
  for (const displayName of ["Colleague One", "Colleague Two"])
    colleagues.push(
      await previousStore.transaction((tx) =>
        tx.subjects.upsert({
          tenantId: previous.harness.tenantId,
          objectId: randomUUID(),
          displayName,
        }),
      ),
    );
  const tables = await baseTables(a.client);
  const oldColumns = await columnsBefore(a.client, tables);
  assert.deepEqual(
    oldColumns.subjects,
    OLD_COLUMNS,
    "subjects has the previous release's columns before the migration",
  );
  const before = await fingerprint(a.client, tables, oldColumns);
  assert.equal(before.subjects.n, 3);
  assert.ok(before.sessions.n >= 1);
  const dumpedBefore = dump(a.name);

  // Criterion 1: the migration, while the previous release's pool is open.
  assert.deepEqual(
    await migrateManaged({ connectionString: a.url, ssl: false }),
    migratedFrom(previous.migrations.length),
  );
  const columns = (
    await a.client.query(
      "SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='subjects' ORDER BY ordinal_position",
    )
  ).rows.map((r) => r.column_name);
  assert.deepEqual(columns, SUBJECT_COLUMNS);
  assert.deepEqual(
    columns.slice(0, OLD_COLUMNS.length),
    OLD_COLUMNS,
    "the two columns are added after every existing one",
  );
  // Add-only: no table lost, every pre-existing table's rows unchanged.
  assert.deepEqual(await fingerprint(a.client, tables, oldColumns), before);
  assert.deepEqual(
    (
      await a.client.query(
        "SELECT identity_provider, external_subject, count(*)::int AS n FROM subjects GROUP BY 1,2",
      )
    ).rows,
    [{ identity_provider: "entra", external_subject: null, n: 3 }],
  );

  // The previous release's readiness: its store probe accepts exactly its
  // own schema version (schema-version.mjs; the release upgrade check
  // reports this), so it is not ready on the migrated database. With the
  // newer migration records out of sight, the same probe is ready: every
  // other check it makes (grants, seal coverage, policy epoch, event clock)
  // passes on the migrated schema.
  assert.equal(await previousStore.ready(), false);
  const newer = (
    await a.client.query(
      "SELECT version,name,checksum,applied_at FROM schema_migrations WHERE version>$1 ORDER BY version",
      [previous.migrations.length],
    )
  ).rows;
  assert.equal(
    newer.length,
    SUPPORTED_SCHEMA_VERSION - previous.migrations.length,
  );
  // The records are immutable (schema 1 trigger): this scratch database's
  // superuser session sets them aside with triggers off, and puts the same
  // rows back below.
  await a.client.query("SET session_replication_role = replica");
  try {
    await a.client.query("DELETE FROM schema_migrations WHERE version>$1", [
      previous.migrations.length,
    ]);
  } finally {
    await a.client.query("RESET session_replication_role");
  }
  try {
    assert.equal(await previousStore.ready(), true);
  } finally {
    for (const r of newer)
      await a.client.query(
        "INSERT INTO schema_migrations(version,name,checksum,applied_at) VALUES($1,$2,$3,$4)",
        [r.version, r.name, r.checksum, r.applied_at],
      );
  }
  assert.equal(await previousStore.ready(), false);

  // Criterion 2: a signed-in request through the previous release after the
  // migration: the session cookie authenticates, the service session
  // recheck (its own subject column list, one statement with the session)
  // passes, and the session read answers; a new sign-in of the same person
  // and a person recorded by its repository also work.
  const actor = await h.identity.authenticate(cookies(signedIn));
  assert.equal(actor.id, signedIn.actor.id);
  const at = actor.verifiedAt + 1000;
  const previousContext = previous.serviceContext.createServiceContext({
    store: previousStore,
    tenantId: previous.harness.tenantId,
    clock: () => at,
  });
  const checked = await previousStore.read((tx) =>
    previousContext.authenticate(tx, actor),
  );
  assert.ok(checked);
  const session = await previous.readServices
    .createManagedReadServices({
      store: previousStore,
      clock: () => at,
      tenantId: previous.harness.tenantId,
    })
    .session({ actor, deploymentRole: "employee" });
  assert.equal(session.capabilities["session.read"]?.allowed, true);
  const again = await h.login();
  assert.equal(again.actor.id, signedIn.actor.id);
  const recorded = await previousStore.transaction((tx) =>
    tx.subjects.upsert({
      tenantId: previous.harness.tenantId,
      objectId: randomUUID(),
      displayName: "Recorded by the previous release",
    }),
  );
  assert.equal(recorded.identityProvider, "entra");
  assert.equal(recorded.externalSubject, null);

  // This release on the migrated database: ready, the same person signs in
  // and the recheck reads every subjects column.
  const store = createPostgresStore({ connectionString: a.url, ssl: false });
  closers.push(() => store.close());
  assert.equal(await store.ready(), true);
  const c = currentHarness({ store: instrument(store) });
  const current = await c.login();
  assert.equal(current.actor.id, signedIn.actor.id);
  const currentActor = await c.identity.authenticate(cookies(current));
  const context = createServiceContext({
    store,
    tenantId: previous.harness.tenantId,
    clock: () => currentActor.verifiedAt + 1000,
  });
  await store.read((tx) => context.authenticate(tx, currentActor));
  const person = await store.read((tx) => tx.subjects.get(currentActor.id));
  assert.equal(person.identityProvider, "entra");
  assert.equal(person.externalSubject, null);

  // Criterion 1: the three constraints. Another provider's person with a new
  // object ID is accepted; the same provider subject again, the same object
  // ID again and a malformed provider name are refused.
  const tenant = previous.harness.tenantId;
  const insert = (objectId, provider, external) =>
    a.client.query(
      "INSERT INTO subjects(id,tenant_id,object_id,display_name,identity_provider,external_subject) VALUES($1,$2,$3,'Probe',$4,$5)",
      [randomUUID(), tenant, objectId, provider, external],
    );
  const otherProvider = randomUUID();
  await insert(otherProvider, "better-auth", "person-1");
  await assert.rejects(
    insert(randomUUID(), "better-auth", "person-1"),
    refusedBy("23505", "subjects_provider_subject"),
  );
  await assert.rejects(
    insert(otherProvider, "development", "person-2"),
    refusedBy("23505", "subjects_tenant_id_object_id_key"),
  );
  for (const provider of ["Entra", "1entra", "entra_x", "a".repeat(33), ""])
    await assert.rejects(
      insert(randomUUID(), provider, null),
      refusedBy("23514", "subjects_identity_provider_shape"),
    );
  for (const external of ["", "x".repeat(256)])
    await assert.rejects(
      insert(randomUUID(), "better-auth", external),
      refusedBy("23514", "subjects_external_subject_length"),
    );
  // A provider whose subject is the object ID is keyed by it: a second
  // person naming the signed-in person's object ID as their Entra subject
  // is refused (conformance case 25).
  await assert.rejects(
    insert(randomUUID(), "entra", previous.harness.objectId),
    refusedBy("23505", "subjects_provider_subject"),
  );
  // The same through this release's repository: a refusal, nothing written.
  await assert.rejects(
    store.transaction((tx) =>
      tx.subjects.upsert({
        tenantId: tenant,
        objectId: randomUUID(),
        displayName: "Second person",
        identityProvider: "better-auth",
        externalSubject: "person-1",
      }),
    ),
    (error) => error?.code === "conflict",
  );
  await assert.rejects(
    store.transaction((tx) =>
      tx.subjects.upsert({
        tenantId: tenant,
        objectId: randomUUID(),
        displayName: "Malformed",
        identityProvider: "Better Auth",
      }),
    ),
    (error) => error?.code === "invalid-input",
  );
  // A known person keeps the provider recorded first.
  const kept = await store.transaction((tx) =>
    tx.subjects.upsert({
      tenantId: tenant,
      objectId: otherProvider,
      displayName: "Renamed",
      identityProvider: "development",
    }),
  );
  assert.equal(kept.identityProvider, "better-auth");
  assert.equal(kept.externalSubject, "person-1");
  assert.equal(kept.displayName, "Renamed");

  // Criterion 3: the dump taken before the migration restores into an empty
  // database and migrates there with every row unchanged.
  const b = await database("b");
  closers.push(() => b.client.end());
  restore(b.name, dumpedBefore);
  assert.deepEqual(await fingerprint(b.client, tables, oldColumns), before);
  assert.deepEqual(
    await migrateManaged({ connectionString: b.url, ssl: false }),
    migratedFrom(previous.migrations.length),
  );
  assert.deepEqual(await fingerprint(b.client, tables, oldColumns), before);
  assert.equal(
    (
      await b.client.query(
        "SELECT count(*)::int AS n FROM subjects WHERE identity_provider='entra' AND external_subject IS NULL",
      )
    ).rows[0].n,
    3,
  );
  // A dump taken after it carries both columns and the index.
  const c2 = await database("c");
  closers.push(() => c2.client.end());
  restore(c2.name, dump(a.name));
  assert.deepEqual(
    (
      await c2.client.query(
        "SELECT identity_provider, external_subject, display_name FROM subjects WHERE object_id=$1",
        [otherProvider],
      )
    ).rows,
    [
      {
        identity_provider: "better-auth",
        external_subject: "person-1",
        display_name: "Renamed",
      },
    ],
  );
  assert.deepEqual(
    await migrateManaged({ connectionString: c2.url, ssl: false }),
    migratedFrom(SUPPORTED_SCHEMA_VERSION),
  );
  await assert.rejects(
    c2.client.query(
      "INSERT INTO subjects(id,tenant_id,object_id,display_name,identity_provider,external_subject) VALUES($1,$2,$3,'Probe','better-auth','person-1')",
      [randomUUID(), tenant, randomUUID()],
    ),
    refusedBy("23505", "subjects_provider_subject"),
  );
  assert.ok(colleagues.every((s) => typeof s.id === "string"));
});
