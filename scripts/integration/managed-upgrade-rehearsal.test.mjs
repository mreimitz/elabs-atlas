// DG-531 (upgrade across many releases): the rehearsal from schema 101 and
// the failure rehearsal, on Atlas's own test data.
//
// Needs full git history (CI: `fetch-depth: 0`): the old release is read
// from it. A shallow clone fails the test loudly; it never skips, because a
// skipped rehearsal proves nothing.
//
// The release that ran schema 101 is taken from git (the parent of the
// commit that added migration 102), its private content engine built from
// its own sources, and its own code seeds a throwaway database at schema
// 101: people signed in through the Entra adapter (an isolated OIDC
// provider and directory), a restricted folder with grants, a document and
// a personal API key. A backup of that database is taken, as the documented
// sequence does before the first migration.
//
// Rehearsal from schema 101: the database is migrated to the current schema
// in one run, across migrations 103-107 (the subject key and the identity
// engine) and 113. This release then signs every person in as the same
// subject, the grant rows are unchanged, the grants decide reads as before
// and the API key still acts as its owner.
//
// Failure rehearsal: the backup is restored into a new database, and the
// migration in the middle of the pending range is made to fail after its
// own statements ran. The run stops there, at the schema before it, with
// nothing of the failed migration left; neither this release nor the
// previous one serves the database, the writers' schema check answers no,
// and the previous release's own migration job refuses it. The documented
// recovery then holds: the backup restored into another new database serves
// the previous release as it was, and this release's migration (the fix
// forward) brings that database to a working service.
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
import * as oidc from "openid-client";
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
const FROM_SCHEMA = 101;
const user = decodeURIComponent(new URL(connectionString).username);
const pepper = Buffer.alloc(32, 7);
const yaml = 'diagram: "1"\nnodes:\n  - id: a\nedges: []\n';
// Long sessions, so only directory evidence decides freshness.
const long = {
  absoluteSessionMs: 6 * 3600000,
  idleSessionMs: 6 * 3600000,
  evidenceMaxAgeMs: 300000,
};
// The tables whose rows decide who a person is and what they may do. Their
// rows, over the columns they had at schema 101, must come through every
// migration unchanged.
const IDENTITY_TABLES = [
  "subjects",
  "folder_grants",
  "administrator_grants",
  "api_keys",
];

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

/**
 * A release's code as modules: this checkout (`dir` = root) or the release
 * that ran schema `schema`, extracted from git into a throwaway directory
 * whose node_modules is this checkout's. Each builds its own private
 * content engine (the old release's into its own `.managed`, where its
 * organization module looks for it).
 */
async function release(t, dir) {
  const at = (path) => import(pathToFileURL(join(dir, path)).href);
  const engineDir =
    dir === root
      ? await mkdtemp(join(tmpdir(), "atlas-rehearsal-engine-"))
      : join(dir, ".managed");
  if (dir === root)
    t.after(() => rm(engineDir, { recursive: true, force: true }));
  await (
    await at("scripts/build-managed-engine.mjs")
  ).buildManagedEngine({ outDir: engineDir });
  return {
    dir,
    engine: await import(
      pathToFileURL(join(engineDir, "content-engine.mjs")).href
    ),
    migrate: (await at("scripts/migrate-managed.mjs")).migrateManaged,
    postgres: await at("server/managed/postgres.mjs"),
    apiKeys: await at("server/managed/api-keys.mjs"),
    identity: await at("server/managed/identity.mjs"),
    errors: await at("server/managed/identity-errors.mjs"),
    directory: await at("server/managed/directory.mjs"),
    facts: await at("server/managed/facts.mjs"),
    folders: await at("server/managed/folder-services.mjs"),
    reads: await at("server/managed/read-services.mjs"),
    content: await at("server/managed/content-services.mjs"),
    contentCompat: await at("server/managed/content-compatibility.mjs"),
    catalogCompat: await at("server/managed/catalog-compatibility.mjs"),
    harness: await at("scripts/tests/helpers/identity-harness.mjs"),
    personalFolders: (await at("scripts/integration/personal-folders.mjs"))
      .personalFolders,
  };
}
async function releaseAtSchema(t, schema) {
  const next = MIGRATION_FILES[schema];
  const added = String(
    run("git", [
      "log",
      "-1",
      "--format=%H",
      "--diff-filter=A",
      "--",
      `server/managed/migrations/${next}`,
    ]),
  ).trim();
  assert.ok(added, `the commit that added ${next} is in this history`);
  const dir = await mkdtemp(join(tmpdir(), `atlas-release-${schema}-`));
  t.after(() => rm(dir, { recursive: true, force: true }));
  run("tar", ["-x", "-C", dir], {
    input: run("git", [
      "archive",
      "--format=tar",
      `${added}^`,
      "server",
      "src",
      "schema",
      "pack",
      "catalog",
      "workspace",
      "scripts",
      "package.json",
      "tsconfig.json",
    ]),
  });
  await symlink(join(root, "node_modules"), join(dir, "node_modules"), "dir");
  const migrations = (await readdir(join(dir, "server/managed/migrations")))
    .filter((name) => /^\d{3}-[a-z0-9-]+\.sql$/.test(name))
    .sort();
  assert.deepEqual(migrations, MIGRATION_FILES.slice(0, schema));
  const code = await release(t, dir);
  assert.equal(code.postgres.SUPPORTED_SCHEMA_VERSION, schema);
  return { ...code, migrations };
}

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

/**
 * One release serving one database: its own Entra sign-in (the harness's
 * isolated OIDC provider, a directory that knows `people`), its API keys,
 * folders, content and reads, wired as its personal API key suite wires
 * them.
 */
function serve(code, pgStore, people) {
  const store = instrument(pgStore);
  let now = Date.now();
  const clock = () => now;
  const h = code.harness.identityHarness({ input: long, store });
  const { tenantId } = code.harness;
  const directory = {
    operationTimeoutMs: 1000,
    async ready() {
      return true;
    },
    async inspect(objectId) {
      const id = objectId.toLowerCase();
      const person = people.get(id);
      if (!person)
        throw new code.errors.IdentityError("authentication-required");
      const groupIds = [...person.groupIds].sort(),
        verifiedAt = clock();
      return {
        tenantId,
        objectId: id,
        displayName: person.displayName,
        groupIds,
        eligible: true,
        complete: true,
        identityVersion: code.directory.eligibilityVersion(
          h.config,
          id,
          groupIds,
        ),
        verifiedAt,
        expiresAt: verifiedAt + h.config.evidenceMaxAgeMs,
      };
    },
    async inspectGroup() {
      throw new code.errors.IdentityError("identity-unavailable");
    },
  };
  const identity = code.identity.createEntraIdentity({
    config: h.config,
    store,
    directory,
    clock,
    oidcConfigurationFactory: (config) =>
      oidc.discovery(
        new URL(config.issuer),
        config.clientId,
        {
          client_secret: config.clientSecret,
          id_token_signed_response_alg: "RS256",
        },
        oidc.ClientSecretPost(config.clientSecret),
        { [oidc.customFetch]: h.transport },
      ),
  });
  const settings = { store, tenantId, clock };
  const credentialRevocations = code.apiKeys.registerApiKeyRevocation(
    code.identity.createCredentialRevocations(),
  );
  const loadEngine = () => code.engine;
  return {
    tenantId,
    tick: () => (now = Math.max(now + 1, Date.now())),
    keys: code.apiKeys.createApiKeyServices({
      ...settings,
      pepper,
      credentialRevocations,
    }),
    auth: code.apiKeys.createApiKeyAuthentication({
      store,
      config: h.config,
      principals: identity.principals,
      pepper,
      credentialRevocations,
      clock,
    }),
    folders: code.folders.createFolderServices({
      ...settings,
      directory: identity.principals,
      administratorEvidence: code.facts.createGroupAdministratorEvidence({
        tenantId,
        groupObjectId: ADMIN_GROUP,
      }),
    }),
    reads: code.reads.createManagedReadServices(settings),
    content: code.content.createContentServices({
      ...settings,
      contentCompatibility: code.contentCompat.createContentCompatibility({
        loadEngine,
      }),
      catalogCompatibility: code.catalogCompat.createCatalogCompatibility({
        loadEngine,
      }),
    }),
    personalFolders: code.personalFolders,
    /** Signs `person` in through the Entra adapter; the session's actor. */
    async signIn(person) {
      const login = await identity.beginLogin({ returnPath: "/" });
      h.controls.claims = { oid: person.objectId, sub: person.objectId };
      const attempt = h.callbackFor(login);
      const result = await identity.completeLogin({
        callbackUrl: attempt.callbackUrl,
        bindingToken: attempt.bindingToken,
      });
      return identity.authenticate({ sessionToken: result.cookies[0].value });
    },
  };
}
const ADMIN_GROUP = "44444444-4444-4444-8444-444444444444";

async function columnsOf(client, tables) {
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
/** Row count and a digest of the rows over `columns`, per table. */
async function fingerprint(client, columns) {
  const out = {};
  for (const [table, names] of Object.entries(columns)) {
    const list = names.map((c) => `t."${c}"`).join(",");
    out[table] = (
      await client.query(
        `SELECT count(*)::int AS n, md5(coalesce(string_agg(x, E'\\n' ORDER BY x), '')) AS digest FROM (SELECT ROW(${list})::text AS x FROM public.${table} t) rows`,
      )
    ).rows[0];
  }
  return out;
}
/**
 * A digest of the database's structure: every table and column with its
 * type, index, constraint, trigger and function in the schemas Atlas
 * migrates (public, and auth since migration 105).
 */
async function structure(client) {
  const parts = await client.query(
    `SELECT md5(string_agg(x, E'\\n' ORDER BY x)) AS digest FROM (
       SELECT 'column ' || table_schema || '.' || table_name || '.' || column_name || ' ' || data_type || ' ' || is_nullable || ' ' || coalesce(column_default, '') AS x
         FROM information_schema.columns WHERE table_schema IN ('public','auth')
       UNION ALL SELECT 'index ' || schemaname || ' ' || indexdef FROM pg_indexes WHERE schemaname IN ('public','auth')
       UNION ALL SELECT 'constraint ' || n.nspname || '.' || c.conname || ' ' || pg_get_constraintdef(c.oid)
         FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace WHERE n.nspname IN ('public','auth')
       UNION ALL SELECT 'trigger ' || tgrelid::regclass::text || '.' || tgname || ' ' || tgenabled::text FROM pg_trigger WHERE NOT tgisinternal
       UNION ALL SELECT 'function ' || p.oid::regprocedure::text || ' ' || md5(p.prosrc)
         FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('public','auth')
     ) parts`,
  );
  return parts.rows[0].digest;
}
const schemaVersion = async (client) =>
  (await client.query("SELECT max(version)::int AS v FROM schema_migrations"))
    .rows[0].v;

test("upgrade rehearsal: from schema 101 to the current schema, and a failed migration recovered by restore", async (t) => {
  assert.ok(SUPPORTED_SCHEMA_VERSION > FROM_SCHEMA + 12);
  const previous = await releaseAtSchema(t, FROM_SCHEMA);
  const current = await release(t, root);

  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const databases = [];
  const closers = [];
  t.after(async () => {
    for (const close of closers.reverse()) await close().catch(() => {});
    for (const name of databases)
      await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin.end();
  });
  const database = async (label) => {
    const name = `atlas_rehearsal_${label}_${randomUUID().replaceAll("-", "")}`;
    await admin.query(`CREATE DATABASE ${name}`);
    databases.push(name);
    const url = new URL(connectionString);
    url.pathname = `/${name}`;
    const client = new pg.Client({ connectionString: url.href });
    await client.connect();
    closers.push(() => client.end());
    return { name, url: url.href, client };
  };
  const storeOf = (code, db) => {
    const store = code.postgres.createPostgresStore({
      connectionString: db.url,
      ssl: false,
    });
    closers.push(() => store.close());
    return store;
  };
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

  // The people the directory knows: an administrator, the folder's owner,
  // a reader she granted and a colleague without a grant.
  const people = new Map();
  const person = (displayName, groupIds) => {
    const objectId = randomUUID();
    people.set(objectId, { displayName, groupIds });
    return { objectId, displayName };
  };
  const { groupId } = previous.harness;
  const gail = person("Gail Admin", [groupId, ADMIN_GROUP]),
    alice = person("Alice Owner", [groupId]),
    bob = person("Bob Reader", [groupId]),
    carol = person("Carol Colleague", [groupId]);
  const everyone = [gail, alice, bob, carol];

  // ---- The seed, by the schema 101 release's own code. ----
  const a = await database("a");
  assert.deepEqual(
    await previous.migrate({ connectionString: a.url, ssl: false }),
    { version: FROM_SCHEMA, applied: FROM_SCHEMA },
  );
  const old = serve(previous, storeOf(previous, a), people);
  for (const p of everyone) p.actor = await old.signIn(p);
  for (const p of everyone) p.id = p.actor.id;
  const principal = (p) => ({
    type: "user",
    tenantId: old.tenantId,
    objectId: p.objectId,
  });
  const aliceDocuments = (
    await old.personalFolders(old.folders, {
      actor: alice.actor,
      requestId: randomUUID(),
    })
  ).children["personal-documents"].id;
  const shared = (
    await old.folders.create({
      actor: alice.actor,
      input: {
        parentId: aliceDocuments,
        name: "Shared plans",
        accessMode: "restricted",
        owners: [principal(alice)],
        grants: [
          { principal: principal(alice), role: "folder-owner" },
          { principal: principal(bob), role: "reader" },
        ],
      },
      requestId: randomUUID(),
    })
  ).value;
  const plan = (
    await old.content.create({
      actor: alice.actor,
      input: {
        folderId: shared.id,
        title: "Rehearsed plan",
        kind: "diagram",
        yaml,
        schemaVersion: "1",
        dependencySelections: [],
      },
      requestId: randomUUID(),
    })
  ).value;
  old.tick();
  const key = await old.keys.create({
    actor: alice.actor,
    input: { name: "Assistant", validity: "90d" },
    requestId: randomUUID(),
  });

  /**
   * What the seed promises, through one release serving one database:
   * every person signs in as the subject they had, the grants decide reads
   * as they did (Bob reads the plan, Carol does not), and Alice's key
   * acts as Alice.
   */
  async function servesTheSeed(service, label) {
    for (const p of everyone) {
      const actor = await service.signIn(p);
      assert.equal(
        actor.id,
        p.id,
        `${label}: ${p.displayName} is the same subject`,
      );
    }
    const bobNow = await service.signIn(bob);
    const read = await service.reads.authoringDocument({
      actor: bobNow,
      documentId: plan.id,
    });
    assert.equal(read.id, plan.id, `${label}: the reader's grant still reads`);
    assert.equal(read.title, plan.title);
    assert.equal(read.headRevisionId, plan.headRevisionId);
    await assert.rejects(
      service.reads.authoringDocument({
        actor: await service.signIn(carol),
        documentId: plan.id,
      }),
      (error) => ["not-found", "forbidden"].includes(error?.code),
      `${label}: no grant, no read`,
    );
    const keyActor = await service.auth.authenticateApiKey(key.secret, {
      requestId: randomUUID(),
    });
    assert.equal(keyActor.id, alice.id, `${label}: the key acts as its owner`);
    assert.equal(keyActor.credential, "api-key");
  }
  await servesTheSeed(old, "schema 101, before the upgrade");

  const columns = await columnsOf(a.client, IDENTITY_TABLES);
  for (const table of IDENTITY_TABLES)
    assert.ok(columns[table].length, `${table} exists at schema 101`);
  const seeded = await fingerprint(a.client, columns);
  assert.equal(seeded.subjects.n, everyone.length);
  assert.ok(seeded.folder_grants.n >= 2);
  assert.equal(seeded.api_keys.n, 1);
  // The backup the sequence takes before the first migration.
  const backup = dump(a.name);

  await t.test(
    "rehearsal from schema 101: one migration run, the same people, grants and keys",
    async () => {
      assert.deepEqual(
        await current.migrate({ connectionString: a.url, ssl: false }),
        migratedFrom(FROM_SCHEMA),
      );
      assert.equal(await schemaVersion(a.client), SUPPORTED_SCHEMA_VERSION);
      // Through the subject key (103, 104), the identity engine (105-107)
      // and its single sign-on table (113): no person, grant or key row
      // changed in what schema 101 held.
      assert.deepEqual(await fingerprint(a.client, columns), seeded);
      const store = storeOf(current, a);
      assert.equal(await store.ready(), true);
      await servesTheSeed(serve(current, store, people), "after the upgrade");
      assert.equal(
        (await a.client.query("SELECT count(*)::int AS n FROM subjects"))
          .rows[0].n,
        everyone.length,
        "signing in again made no second subject",
      );
      // The previous release is not served on the upgraded database: a
      // migration it cannot read (111, no-rollback) ran.
      assert.equal(await storeOf(previous, a).ready(), false);
    },
  );

  await t.test(
    "failure rehearsal: a migration fails mid-sequence, the server stays fenced, a restore to a new server serves again",
    async () => {
      // The migration in the middle of the pending range, with its own
      // statements first and then a failure, as a migration that breaks
      // half-way through would.
      const failing = Math.floor((FROM_SCHEMA + SUPPORTED_SCHEMA_VERSION) / 2);
      assert.ok(
        failing > FROM_SCHEMA + 1 && failing < SUPPORTED_SCHEMA_VERSION,
      );
      const broken = await mkdtemp(join(tmpdir(), "atlas-rehearsal-broken-"));
      t.after(() => rm(broken, { recursive: true, force: true }));
      for (const file of MIGRATION_FILES) {
        const sql = await readFile(
          join(root, "server/managed/migrations", file),
        );
        await writeFile(
          join(broken, file),
          Number(file.slice(0, 3)) === failing
            ? `${sql}\nDO $rehearsal$ BEGIN RAISE EXCEPTION 'rehearsed migration failure'; END $rehearsal$;\n`
            : sql,
        );
      }

      // The server being upgraded: the backup restored, then the run.
      const f = await database("failed");
      restore(f.name, backup);
      assert.equal(await schemaVersion(f.client), FROM_SCHEMA);
      await assert.rejects(
        current.migrate({
          connectionString: f.url,
          ssl: false,
          directory: broken,
        }),
        (error) =>
          /rehearsed migration failure/.test(
            `${error?.message} ${error?.cause?.message}`,
          ),
      );
      // The run stopped at the schema before the failed migration, which
      // left no record and nothing of its statements: the structure is
      // exactly that of the backup migrated only that far.
      assert.equal(await schemaVersion(f.client), failing - 1);
      assert.deepEqual(await fingerprint(f.client, columns), seeded);
      const prefix = await mkdtemp(join(tmpdir(), "atlas-rehearsal-prefix-"));
      t.after(() => rm(prefix, { recursive: true, force: true }));
      for (const file of MIGRATION_FILES.slice(0, failing - 1))
        await writeFile(
          join(prefix, file),
          await readFile(join(root, "server/managed/migrations", file)),
        );
      const reference = await database("reference");
      restore(reference.name, backup);
      assert.deepEqual(
        await current.migrate({
          connectionString: reference.url,
          ssl: false,
          directory: prefix,
        }),
        { version: failing - 1, applied: failing - 1 - FROM_SCHEMA },
      );
      assert.equal(
        await structure(f.client),
        await structure(reference.client),
      );

      // Fenced: neither release serves this database, the writers' schema
      // check answers no (the feedback worker and the daily jobs write
      // nothing), and the previous release's own migration job refuses it,
      // so traffic cannot be switched back.
      const failedStore = storeOf(current, f);
      assert.equal(await failedStore.ready(), false);
      assert.equal(await failedStore.schemaServableNow(), false);
      assert.equal(await storeOf(previous, f).ready(), false);
      // Release 101 predates the rollback marks (DG-457): its migration job
      // refuses any database past its own schema as checksum drift (a newer
      // release's job says migration-schema-newer). Either way it applies
      // nothing.
      await assert.rejects(
        previous.migrate({ connectionString: f.url, ssl: false }),
        (error) => error?.code === "migration-checksum-drift",
      );
      assert.equal(await schemaVersion(f.client), failing - 1);

      // The documented recovery: the backup taken before the migration,
      // restored to a new server, serves the previous release as it was.
      const g = await database("restored");
      restore(g.name, backup);
      assert.equal(await schemaVersion(g.client), FROM_SCHEMA);
      assert.deepEqual(await fingerprint(g.client, columns), seeded);
      const restoredOld = storeOf(previous, g);
      assert.equal(await restoredOld.ready(), true);
      await servesTheSeed(
        serve(previous, restoredOld, people),
        "the previous release on the restored server",
      );
      await restoredOld.close();

      // Fixing forward: this release's real migrations on the restored
      // server, and on the failed one, end at the current schema and
      // serve.
      for (const [db, label] of [
        [g, "the restored server, fixed forward"],
        [f, "the failed server, fixed forward"],
      ]) {
        // The previous release served the restored server meanwhile (its
        // sign-ins touch the subjects rows), so the migration is compared
        // with the rows just before it.
        const from = await schemaVersion(db.client);
        const before = await fingerprint(db.client, columns);
        assert.deepEqual(
          await current.migrate({ connectionString: db.url, ssl: false }),
          migratedFrom(from),
        );
        assert.deepEqual(await fingerprint(db.client, columns), before);
        const store = db === f ? failedStore : storeOf(current, db);
        assert.equal(await store.ready(), true);
        assert.equal(await store.schemaServableNow(), true);
        await servesTheSeed(serve(current, store, people), label);
      }
    },
  );
});
