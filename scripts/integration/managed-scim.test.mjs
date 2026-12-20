// DG-400 S1: SCIM provisioning on PostgreSQL, in a database of its own, with
// the engine and Atlas's store connected as a runtime role holding exactly
// infra/azure/sql/20-runtime-grants.sql. The identity port is assembled with
// its default engine wiring (the real Better Auth engine with
// `@better-auth/scim` over the PostgreSQL pool), so the run proves what the
// unit files (managed-scim-adapter, managed-better-auth-scim) cannot: the
// plugin's tables and the token table exist with the grants the plugin and
// the lookup need, a token stored in public.provisioning_tokens reaches the
// engine, a SCIM create writes auth."user" and the plugin's records, a
// revoked token is 401 at once and writes nothing, the token's last use is
// recorded, and the token is no session and no personal API key. A second
// engine on an adapter without native transactions is refused before any
// token lookup: every SCIM path is 503, logged once, and nothing commits.
// Revert proof: with the start-up check of scim.mjs removed
// (supportsNativeScimTransactions answering true), the last subtest fails.
import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { createAdapterFactory } from "better-auth/adapters";
import { migrateManaged } from "../migrate-managed.mjs";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { validateDevelopmentBetterAuthIdentityConfig } from "../../server/managed/identity-config.mjs";
import {
  createBetterAuthDirectory,
  createBetterAuthEngine,
  createBetterAuthIdentity,
} from "../../server/managed/identity-port/better-auth.mjs";
import { hashProvisioningSecret } from "../../server/managed/identity-port/scim.mjs";
import { createProvisioningTokenLookup } from "../../server/managed/provisioning-tokens.mjs";
import {
  createApiKeyAuthentication,
  registerApiKeyRevocation,
} from "../../server/managed/api-keys.mjs";
import { createCredentialRevocations } from "../../server/managed/identity.mjs";
import { betterAuthInput } from "../tests/helpers/better-auth-fake.mjs";
import { startOidcProvider } from "../tests/helpers/oidc-provider.mjs";
import { callRoute, jar } from "../tests/helpers/webauthn.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";

const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const root = fileURLToPath(new URL("../../", import.meta.url));
const ORIGIN = "http://localhost:4173";
// Literals, not the adapter's exports (revert proofs).
const SCIM_BASE = "/api/identity/better-auth/scim/v2";
const SCIM_ERROR = "urn:ietf:params:scim:api:messages:2.0:Error";
const CLIENT = { clientId: "atlas-scim-db", clientSecret: "scim-db" };
const GROUPS = {
  admissionGroups: ["atlas-users"],
  administratorGroups: ["atlas-admins"],
};
const DAY = 86400000;

const newSecret = () => `atlas-scim-${randomBytes(32).toString("base64url")}`;

// A response header by name, whatever its case: the engine writes lower
// case, Atlas's own SCIM refusals the canonical capitals.
const header = (res, name) =>
  Object.entries(res.headers).find(([key]) => key.toLowerCase() === name)?.[1];

function assertScimError(res, status) {
  assert.equal(res.status, status, res.body);
  assert.match(String(header(res, "content-type")), /^application\/scim\+json/);
  const body = JSON.parse(res.body);
  assert.deepEqual(body.schemas, [SCIM_ERROR]);
  assert.equal(body.status, String(status));
}

const user = (email, externalId) =>
  JSON.stringify({
    schemas: ["urn:ietf:params:scim:schemas:core:2.0:User"],
    userName: email,
    externalId,
    name: { givenName: "Pat", familyName: "Provisioned" },
    emails: [{ value: email, primary: true }],
  });

test("SCIM on PostgreSQL: tokens in public, the plugin's tables in auth, the runtime role's grants", async (t) => {
  const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const database = `atlas_scim_${suffix}`;
  const role = `atlas_scim_rt_${suffix}`;
  const rolePassword = randomUUID();
  const at = (name, password) => {
    const url = new URL(connectionString);
    if (name) {
      url.username = name;
      url.password = password;
    }
    url.pathname = `/${database}`;
    return url.href;
  };
  const suUrl = at();
  const runtimeUrl = at(role, rolePassword);
  const su = new pg.Client({ connectionString });
  await su.connect();
  await su.query(`CREATE DATABASE ${database}`);
  const db = new pg.Client({ connectionString: suUrl });
  const cleanups = [];
  t.after(async () => {
    for (const cleanup of cleanups.reverse())
      await Promise.resolve()
        .then(cleanup)
        .catch(() => {});
    await db.end().catch(() => {});
    await su.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
    await su.query(`DROP ROLE IF EXISTS ${role}`);
    await su.end();
  });
  await db.connect();
  assert.deepEqual(
    await migrateManaged({ connectionString: suUrl, ssl: false }),
    FRESH_MIGRATION,
  );
  await su.query(
    `CREATE ROLE ${role} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD '${rolePassword}'`,
  );
  const grantsSql = (
    await readFile(join(root, "infra/azure/sql/20-runtime-grants.sql"), "utf8")
  ).replaceAll("atlas_runtime", role);
  await db.query(`BEGIN; ${grantsSql}; COMMIT;`);

  const provider = await startOidcProvider(t, CLIENT);
  const config = validateDevelopmentBetterAuthIdentityConfig(
    betterAuthInput({
      origin: ORIGIN,
      callbackUrl: `${ORIGIN}/api/auth/callback`,
      sso: { issuer: provider.issuer, ...CLIENT, ...GROUPS },
    }),
  );
  const tenantId = config.tenantId;
  const store = createPostgresStore({
    connectionString: runtimeUrl,
    ssl: false,
  });
  cleanups.push(() => store.close());
  const logs = [];
  // The default wiring: the engine over the runtime role's pool, the token
  // lookup over the Atlas store (createBetterAuthIdentity builds both).
  const identity = createBetterAuthIdentity({
    config,
    store,
    readinessCacheMs: 0,
    database: { connectionString: runtimeUrl, ssl: false },
    scimLog: (event) => logs.push(event),
  });
  cleanups.push(() => identity.close?.());
  let clients = 0;
  const call = (who, method, path, { secret, body, headers = {} } = {}) => {
    clients += 1;
    return callRoute(who, method, path, {
      address: `198.51.100.${clients % 250}`,
      headers: {
        ...(secret ? { authorization: [`Bearer ${secret}`] } : {}),
        ...(body === undefined
          ? {}
          : { "content-type": ["application/scim+json"] }),
        ...headers,
      },
      body,
    });
  };
  const count = async (table) =>
    (await db.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n;

  // A platform administrator, as the token's creator.
  const adminId = randomUUID();
  await db.query(
    "INSERT INTO subjects(id,tenant_id,object_id,display_name) VALUES($1,$2,$3,'Gail Admin')",
    [adminId, tenantId, randomUUID()],
  );
  // The token row as createProvisioningTokenServices writes it (its
  // operations, audit and five-token cap: the managed-administration suite),
  // written here through the repository as the runtime role.
  const createToken = async (overrides = {}) => {
    const secret = newSecret();
    const id = randomUUID();
    const now = new Date();
    await store.transaction((tx) =>
      tx.provisioningTokens.create({
        id,
        tenantId,
        name: "Directory",
        prefix: secret.slice(0, 17),
        secretHash: hashProvisioningSecret(secret),
        createdBy: adminId,
        createdAt: now,
        expiresAt: new Date(now.getTime() + 365 * DAY),
        ...overrides,
      }),
    );
    return { id, secret };
  };
  const tokenRow = async (id) =>
    (
      await db.query(
        "SELECT last_used_at, revoked_at, first_write_at FROM provisioning_tokens WHERE id = $1",
        [id],
      )
    ).rows[0];

  // DG-617: the `scim.in-use` audit rows, the switch to SCIM groups.
  const inUseAudits = async () =>
    (
      await db.query(
        "SELECT actor_id,resource_id,details FROM audit WHERE action='scim.in-use' ORDER BY created_at, id",
      )
    ).rows;
  const token = await createToken();
  let userId;
  // The engine user the SCIM resource maps to (the hook's userId and the
  // subject's object_id); the SCIM resource id is the plugin's own.
  let engineUserId;

  await t.test(
    "a stored token reaches the engine and records its last use",
    async () => {
      assert.equal((await tokenRow(token.id)).last_used_at, null);
      const res = await call(
        identity,
        "GET",
        `${SCIM_BASE}/ServiceProviderConfig`,
        { secret: token.secret },
      );
      assert.equal(res.status, 200, res.body);
      assert.equal(JSON.parse(res.body).bulk.supported, false);
      assert.ok((await tokenRow(token.id)).last_used_at instanceof Date);
      // DG-617: a token and a read do not put SCIM in use.
      assert.equal((await tokenRow(token.id)).first_write_at, null);
      assert.deepEqual(await inUseAudits(), []);
    },
  );

  await t.test(
    "a SCIM create writes the engine user and the plugin's records as the runtime role",
    async () => {
      const subjects = await count("subjects");
      const res = await call(identity, "POST", `${SCIM_BASE}/Users`, {
        secret: token.secret,
        body: user("pat@example.test", "ext-pat"),
      });
      assert.equal(res.status, 201, res.body);
      const created = JSON.parse(res.body);
      assert.equal(created.userName, "pat@example.test");
      userId = created.id;
      engineUserId = (
        await db.query('SELECT "userId" FROM "auth"."scimUser" WHERE id=$1', [
          userId,
        ])
      ).rows[0].userId;
      const rows = (await db.query('SELECT email, name FROM "auth"."user"'))
        .rows;
      assert.deepEqual(rows, [
        { email: "pat@example.test", name: "Pat Provisioned" },
      ]);
      assert.equal(await count('"auth"."scimUser"'), 1);
      // DG-617: the first successful write puts SCIM in use, audited once
      // on the tenant with the token's creator as actor.
      const firstWrite = (await tokenRow(token.id)).first_write_at;
      assert.ok(firstWrite instanceof Date);
      assert.deepEqual(await inUseAudits(), [
        {
          actor_id: adminId,
          resource_id: tenantId,
          details: { tokenId: token.id },
        },
      ]);
      // The same userName again: 409 uniqueness, nothing more written.
      const again = await call(identity, "POST", `${SCIM_BASE}/Users`, {
        secret: token.secret,
        body: user("pat@example.test", "ext-pat-2"),
      });
      assertScimError(again, 409);
      assert.equal(JSON.parse(again.body).scimType, "uniqueness");
      assert.equal(await count('"auth"."user"'), 1);
      // A filtered list and a read.
      const listed = await call(
        identity,
        "GET",
        `${SCIM_BASE}/Users?filter=${encodeURIComponent('userName eq "pat@example.test"')}`,
        { secret: token.secret },
      );
      assert.equal(listed.status, 200, listed.body);
      assert.equal(JSON.parse(listed.body).totalResults, 1);
      const read = await call(identity, "GET", `${SCIM_BASE}/Users/${userId}`, {
        secret: token.secret,
      });
      assert.equal(read.status, 200, read.body);
      // Atlas's subject is made at the first sign-in, never by SCIM.
      assert.equal(await count("subjects"), subjects);
      // DG-617: later answers keep the first write's time and audit nothing.
      assert.deepEqual((await tokenRow(token.id)).first_write_at, firstWrite);
      assert.equal((await inUseAudits()).length, 1);
    },
  );

  await t.test(
    "a group with a member is stored in the plugin's group tables",
    async () => {
      const res = await call(identity, "POST", `${SCIM_BASE}/Groups`, {
        secret: token.secret,
        body: JSON.stringify({
          schemas: ["urn:ietf:params:scim:schemas:core:2.0:Group"],
          displayName: "Atlas users",
          externalId: "atlas-users",
          members: [{ value: userId }],
        }),
      });
      assert.equal(res.status, 201, res.body);
      const group = JSON.parse(res.body);
      assert.deepEqual(
        group.members.map((member) => member.value),
        [userId],
      );
      assert.equal(await count('"auth"."scimGroup"'), 1);
      assert.equal(await count('"auth"."scimGroupMember"'), 1);
      // DG-400 S3: the group's externalId is an admission group, so the
      // engine's admission decision for Pat is written in the same SCIM
      // transaction and audited once, after it committed, by the token's
      // creator.
      assert.deepEqual(
        (
          await db.query(
            'SELECT "administrator" FROM "auth"."atlasSsoMember" WHERE "userId"=$1',
            [engineUserId],
          )
        ).rows,
        [{ administrator: false }],
      );
      assert.deepEqual(
        (
          await db.query(
            "SELECT actor_id,resource_id,details FROM audit WHERE action='scim.admission.change'",
          )
        ).rows,
        [
          {
            actor_id: adminId,
            resource_id: tenantId,
            details: {
              userId: engineUserId,
              admitted: true,
              administrator: false,
            },
          },
        ],
      );
    },
  );

  // DG-400 S2: deactivation. Pat (the SCIM user above) is known to Atlas,
  // as after a first sign-in: a subject, two sessions, two API keys and the
  // engine's SSO admission record.
  const patch = (active) =>
    JSON.stringify({
      schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],
      Operations: [{ op: "replace", path: "active", value: active }],
    });
  const setActive = (active, secret = token.secret) =>
    call(identity, "PATCH", `${SCIM_BASE}/Users/${userId}`, {
      secret,
      body: patch(active),
    });
  const patId = randomUUID();
  const addSession = () =>
    db.query(
      "INSERT INTO sessions(id,subject_id,token_hash,csrf_hash,absolute_expires_at,idle_expires_at) VALUES($1,$2,$3,$3,now()+interval '1 hour',now()+interval '1 hour')",
      [randomUUID(), patId, randomBytes(32).toString("hex")],
    );
  const addKey = () =>
    db.query(
      "INSERT INTO api_keys(id,tenant_id,subject_id,name,prefix,secret_hash,created_at,expires_at,eligibility_checked_at,eligibility_identity_version,eligibility_group_ids) VALUES($1,$2,$3,'Pat key','atlas_PATKEY',$4,now(),NULL,now(),'v','[]')",
      [randomUUID(), tenantId, patId, randomBytes(32).toString("hex")],
    );
  const patState = async () =>
    (
      await db.query(
        `SELECT
           (SELECT count(*)::int FROM sessions WHERE subject_id=$1 AND revoked_at IS NULL) AS sessions,
           (SELECT count(*)::int FROM api_keys WHERE subject_id=$1 AND revoked_at IS NULL) AS keys,
           (SELECT count(*)::int FROM api_keys WHERE subject_id=$1 AND revoke_reason='suspension') AS suspended_keys,
           (SELECT count(*)::int FROM subject_directory_blocks WHERE subject_id=$1) AS blocks,
           (SELECT count(*)::int FROM audit WHERE action LIKE 'scim.user.%') AS audits,
           (SELECT count(*)::int FROM "auth"."atlasSsoMember" WHERE "userId"=$2) AS members,
           (SELECT suspended_at IS NOT NULL FROM subjects WHERE id=$1) AS suspended`,
        [patId, engineUserId],
      )
    ).rows[0];
  // An administrator's suspension (or its end) as the administration
  // service writes it: complete, advancing the administration version, with
  // the audit row for that version in the same transaction.
  const adminSuspension = async (suspend) => {
    await db.query("BEGIN");
    try {
      await db.query(
        suspend
          ? "UPDATE subjects SET suspended_at=now(),suspended_by=$2,suspension_reason='Left the team',admin_version=admin_version+1 WHERE id=$1"
          : "UPDATE subjects SET suspended_at=NULL,suspended_by=NULL,suspension_reason=NULL,admin_version=admin_version+1 WHERE id=$1",
        suspend ? [patId, adminId] : [patId],
      );
      await db.query(
        "INSERT INTO audit(id,actor_id,action,resource_id,resource_version,request_id) SELECT $1,$2,'subject.suspension.fixture',id,admin_version,$3 FROM subjects WHERE id=$4",
        [randomUUID(), adminId, randomUUID(), patId],
      );
      await db.query("COMMIT");
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    }
  };
  const refuses = async (promise, pattern) => {
    const error = await promise.then(
      () => null,
      (caught) => caught,
    );
    assert.ok(error, "the database accepted the statement");
    assert.match(error.message, pattern);
  };

  await t.test(
    "a SCIM deactivation revokes the person's sessions and keys, blocks, audits once and ends the engine admission",
    async () => {
      await db.query(
        "INSERT INTO subjects(id,tenant_id,object_id,display_name) VALUES($1,$2,$3,'Pat Provisioned')",
        [patId, tenantId, engineUserId.toLowerCase()],
      );
      await addSession();
      await addSession();
      await addKey();
      await addKey();
      // The engine's admission decision is the group's (S3, above).
      assert.deepEqual(await patState(), {
        sessions: 2,
        keys: 2,
        suspended_keys: 0,
        blocks: 0,
        audits: 0,
        members: 1,
        suspended: false,
      });
      const res = await setActive(false);
      assert.equal(res.status, 200, res.body);
      assert.equal(JSON.parse(res.body).active, false);
      assert.deepEqual(await patState(), {
        sessions: 0,
        keys: 0,
        suspended_keys: 2,
        blocks: 1,
        audits: 1,
        members: 0,
        suspended: false,
      });
      const [audit] = (
        await db.query(
          "SELECT actor_id,action,resource_id,details FROM audit WHERE action LIKE 'scim.user.%'",
        )
      ).rows;
      assert.deepEqual(audit, {
        actor_id: adminId,
        action: "scim.user.deactivate",
        resource_id: tenantId,
        details: { subjectId: patId, tokenId: token.id },
      });
      const [block] = (
        await db.query(
          "SELECT tenant_id,token_id FROM subject_directory_blocks WHERE subject_id=$1",
          [patId],
        )
      ).rows;
      assert.deepEqual(block, { tenant_id: tenantId, token_id: token.id });
      // The same deactivation again converges: 200, no second audit.
      const again = await setActive(false);
      assert.equal(again.status, 200, again.body);
      assert.equal((await patState()).audits, 1);
    },
  );

  await t.test(
    "while blocked the database refuses a new session, a new key and a rewrite of the block",
    async () => {
      await refuses(addSession(), /subject blocked by the directory/);
      await refuses(addKey(), /subject blocked by the directory/);
      await refuses(
        db.query(
          "UPDATE subject_directory_blocks SET blocked_at=now() WHERE subject_id=$1",
          [patId],
        ),
        /directory block is never rewritten/,
      );
      // Sign-in's session issuance reads the block through the store.
      assert.equal(
        await store.read((tx) => tx.directoryBlocks.blocked(patId)),
        true,
      );
    },
  );

  await t.test(
    "a reactivation lifts only the directory block: an administrator's suspension and the revoked credentials stay",
    async () => {
      await adminSuspension(true);
      const res = await setActive(true);
      assert.equal(res.status, 200, res.body);
      assert.deepEqual(await patState(), {
        sessions: 0,
        keys: 0,
        suspended_keys: 2,
        blocks: 0,
        audits: 2,
        // S3: active again and still in the admission group, so SCIM
        // decides the admission again.
        members: 1,
        suspended: true,
      });
      const [audit] = (
        await db.query(
          "SELECT actor_id,action,resource_id,details FROM audit WHERE action='scim.user.reactivate'",
        )
      ).rows;
      assert.deepEqual(audit, {
        actor_id: adminId,
        action: "scim.user.reactivate",
        resource_id: tenantId,
        details: { subjectId: patId, tokenId: token.id },
      });
      // The administrator's suspension still refuses a session; once it
      // ends, nothing blocks one: the database takes a session again.
      await refuses(addSession(), /subject suspended/);
      await adminSuspension(false);
      await addSession();
      await db.query(
        "UPDATE sessions SET revoked_at=now() WHERE subject_id=$1",
        [patId],
      );
    },
  );

  await t.test(
    "an Atlas failure answers 500 and changes nothing in either schema; the retry converges",
    async () => {
      await addSession();
      await addKey();
      // Pat's admission decision is SCIM's since the reactivation (S3).
      // The block's insert fails (a trigger installed for this test only),
      // after the sessions and keys were revoked in the same transaction.
      await db.query(`
        CREATE FUNCTION scim_test_fail_block() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'test failure'; END $$;
        CREATE TRIGGER test_fail_block BEFORE INSERT ON subject_directory_blocks
          FOR EACH ROW EXECUTE FUNCTION scim_test_fail_block();
      `);
      try {
        const before = await patState();
        const failed = await setActive(false);
        assertScimError(failed, 500);
        assert.deepEqual(await patState(), before);
        assert.deepEqual(before, {
          sessions: 1,
          keys: 1,
          suspended_keys: 2,
          blocks: 0,
          audits: 2,
          members: 1,
          suspended: false,
        });
        const read = await call(
          identity,
          "GET",
          `${SCIM_BASE}/Users/${userId}`,
          { secret: token.secret },
        );
        assert.equal(JSON.parse(read.body).active, true);
      } finally {
        await db.query(
          "DROP TRIGGER test_fail_block ON subject_directory_blocks; DROP FUNCTION scim_test_fail_block()",
        );
      }
      // The identity provider's retry converges.
      const retried = await setActive(false);
      assert.equal(retried.status, 200, retried.body);
      assert.deepEqual(await patState(), {
        sessions: 0,
        keys: 0,
        suspended_keys: 3,
        blocks: 1,
        audits: 3,
        members: 0,
        suspended: false,
      });
    },
  );

  // A statement-level trigger that fails one engine step after the hook,
  // installed for one request only.
  const failEngineStep = (table, events) =>
    db.query(`
      CREATE FUNCTION scim_test_fail_engine() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'test engine failure'; END $$;
      CREATE TRIGGER scim_test_fail_engine BEFORE ${events} ON ${table}
        FOR EACH STATEMENT EXECUTE FUNCTION scim_test_fail_engine();
    `);
  const restoreEngineStep = (table) =>
    db.query(
      `DROP TRIGGER scim_test_fail_engine ON ${table}; DROP FUNCTION scim_test_fail_engine()`,
    );
  const engineActive = async () => {
    const read = await call(identity, "GET", `${SCIM_BASE}/Users/${userId}`, {
      secret: token.secret,
    });
    assert.equal(read.status, 200, read.body);
    return JSON.parse(read.body).active;
  };

  await t.test(
    "a reactivation whose engine commit fails after Atlas unblocked: 500, the engine user stays inactive, the repeat converges",
    async () => {
      assert.equal(await engineActive(), false);
      const before = await patState();
      assert.equal(before.blocks, 1);
      // The connection fence runs after the hook: its update fails.
      await failEngineStep('"auth"."scimConnectionBinding"', "UPDATE");
      const failed = await setActive(true).finally(() =>
        restoreEngineStep('"auth"."scimConnectionBinding"'),
      );
      assertScimError(failed, 500);
      // Atlas committed the unblock; the engine rolled back, so the person
      // stays inactive there with no admission decision: sign-in refused.
      assert.deepEqual(await patState(), {
        ...before,
        blocks: 0,
        audits: before.audits + 1,
      });
      assert.equal(await engineActive(), false);
      assert.equal((await patState()).members, 0);
      const again = await setActive(true);
      assert.equal(again.status, 200, again.body);
      assert.equal(await engineActive(), true);
      assert.equal((await patState()).audits, before.audits + 1);
    },
  );

  await t.test(
    "a deactivation whose engine session deletion fails after the hook: 500, Atlas already blocked, the repeat converges without a second audit",
    async () => {
      await addSession();
      await addKey();
      // An engine session, so that its deletion has a row to end.
      await db.query(
        `INSERT INTO "auth"."session"("expiresAt","token","updatedAt","userId") VALUES(now()+interval '1 hour',$1,now(),$2)`,
        [randomBytes(16).toString("hex"), engineUserId],
      );
      const before = await patState();
      assert.equal(before.blocks, 0);
      await failEngineStep('"auth"."session"', "UPDATE OR DELETE");
      const failed = await setActive(false).finally(() =>
        restoreEngineStep('"auth"."session"'),
      );
      assertScimError(failed, 500);
      // Fails closed: Atlas committed the block and the revocations.
      assert.deepEqual(await patState(), {
        ...before,
        sessions: 0,
        keys: 0,
        suspended_keys: before.suspended_keys + 1,
        blocks: 1,
        audits: before.audits + 1,
      });
      assert.equal(await engineActive(), true);
      const again = await setActive(false);
      assert.equal(again.status, 200, again.body);
      assert.equal(await engineActive(), false);
      assert.equal((await patState()).audits, before.audits + 1);
    },
  );

  await t.test(
    "a SCIM write that does not change active writes nothing in Atlas",
    async () => {
      const before = await patState();
      const res = await call(
        identity,
        "PATCH",
        `${SCIM_BASE}/Users/${userId}`,
        {
          secret: token.secret,
          body: JSON.stringify({
            schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],
            Operations: [
              { op: "replace", path: "name.givenName", value: "Patricia" },
            ],
          }),
        },
      );
      assert.equal(res.status, 200, res.body);
      assert.deepEqual(await patState(), before);
    },
  );

  // DG-400 S3: SCIM groups decide admission and linking. From here on the
  // deployment has a provisioning token, so the single sign-on claim no
  // longer admits anyone: only SCIM's decision does.
  const PREFIX = "/api/identity/better-auth";
  const scimUserOf = async (scimId) =>
    (
      await db.query('SELECT "userId" FROM "auth"."scimUser" WHERE id=$1', [
        scimId,
      ])
    ).rows[0].userId;
  const memberOf = async (engineId) =>
    (
      await db.query(
        'SELECT "administrator" FROM "auth"."atlasSsoMember" WHERE "userId"=$1',
        [engineId],
      )
    ).rows;
  const admissionAudits = async (engineId) =>
    (
      await db.query(
        "SELECT actor_id,resource_id,details FROM audit WHERE action='scim.admission.change' AND details->>'userId'=$1 ORDER BY created_at, id",
        [engineId],
      )
    ).rows.map((row) => {
      assert.equal(row.actor_id, adminId);
      assert.equal(row.resource_id, tenantId);
      return [row.details.admitted, row.details.administrator];
    });
  const groupBody = (displayName, externalId, members) =>
    JSON.stringify({
      schemas: ["urn:ietf:params:scim:schemas:core:2.0:Group"],
      displayName,
      ...(externalId ? { externalId } : {}),
      members: members.map((value) => ({ value })),
    });
  const createScimUser = async (email, externalId) => {
    const res = await call(identity, "POST", `${SCIM_BASE}/Users`, {
      secret: token.secret,
      body: user(email, externalId),
    });
    assert.equal(res.status, 201, res.body);
    const scimId = JSON.parse(res.body).id;
    return { scimId, engineId: await scimUserOf(scimId) };
  };
  let kim;
  let adminsGroup;

  await t.test(
    "S3: SCIM groups decide admission by externalId only, audited once per change",
    async () => {
      kim = await createScimUser("kim@example.test", "ext-kim");
      assert.deepEqual(await memberOf(kim.engineId), []);
      // SCIM recorded the address it asserted for Kim.
      assert.deepEqual(
        (
          await db.query(
            'SELECT "email","source" FROM "auth"."atlasAssertedEmail" WHERE "userId"=$1',
            [kim.engineId],
          )
        ).rows,
        [{ email: "kim@example.test", source: "scim" }],
      );
      const created = await call(identity, "POST", `${SCIM_BASE}/Groups`, {
        secret: token.secret,
        body: groupBody("Atlas admins", "atlas-admins", [kim.scimId]),
      });
      assert.equal(created.status, 201, created.body);
      adminsGroup = JSON.parse(created.body).id;
      assert.deepEqual(await memberOf(kim.engineId), [{ administrator: true }]);
      assert.deepEqual(await admissionAudits(kim.engineId), [[true, true]]);

      // A display name equal to an admission group, without externalId:
      // no decision changes, nothing audited, the group is logged by ID.
      const unnamed = await call(identity, "POST", `${SCIM_BASE}/Groups`, {
        secret: token.secret,
        body: groupBody("atlas-users", null, [kim.scimId]),
      });
      assert.equal(unnamed.status, 201, unnamed.body);
      const unnamedId = JSON.parse(unnamed.body).id;
      assert.deepEqual(await memberOf(kim.engineId), [{ administrator: true }]);
      assert.equal((await admissionAudits(kim.engineId)).length, 1);
      const unmatched = logs.filter(
        (entry) => entry.event === "scim-group-unmatched",
      );
      assert.equal(unmatched.length, 1);
      assert.equal(unmatched[0].reason, "no-external-id");
      assert.equal(unmatched[0].groupId, unnamedId);
      assert.equal(JSON.stringify(unmatched).includes("atlas-users"), false);

      // Removed from the group: the decision is deleted and audited.
      const removed = await call(
        identity,
        "PUT",
        `${SCIM_BASE}/Groups/${adminsGroup}`,
        {
          secret: token.secret,
          body: groupBody("Atlas admins", "atlas-admins", []),
        },
      );
      assert.equal(removed.status, 200, removed.body);
      assert.deepEqual(await memberOf(kim.engineId), []);
      assert.deepEqual(await admissionAudits(kim.engineId), [
        [true, true],
        [false, false],
      ]);
      const back = await call(
        identity,
        "PUT",
        `${SCIM_BASE}/Groups/${adminsGroup}`,
        {
          secret: token.secret,
          body: groupBody("Atlas admins", "atlas-admins", [kim.scimId]),
        },
      );
      assert.equal(back.status, 200, back.body);
      assert.deepEqual(await memberOf(kim.engineId), [{ administrator: true }]);
      // A SCIM write that changes no decision audits nothing.
      const renamed = await call(
        identity,
        "PATCH",
        `${SCIM_BASE}/Users/${kim.scimId}`,
        {
          secret: token.secret,
          body: JSON.stringify({
            schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],
            Operations: [
              { op: "replace", path: "name.givenName", value: "Kimberly" },
            ],
          }),
        },
      );
      assert.equal(renamed.status, 200, renamed.body);
      assert.equal((await admissionAudits(kim.engineId)).length, 3);
    },
  );

  await t.test(
    "S3: a group add for an inactive person writes no decision and audits nothing",
    async () => {
      // Pat is inactive (deactivated above).
      assert.equal(await engineActive(), false);
      const audits = (await admissionAudits(engineUserId)).length;
      const res = await call(
        identity,
        "PUT",
        `${SCIM_BASE}/Groups/${adminsGroup}`,
        {
          secret: token.secret,
          body: groupBody("Atlas admins", "atlas-admins", [kim.scimId, userId]),
        },
      );
      assert.equal(res.status, 200, res.body);
      assert.deepEqual(await memberOf(engineUserId), []);
      assert.equal((await admissionAudits(engineUserId)).length, audits);
      assert.deepEqual(await memberOf(kim.engineId), [{ administrator: true }]);
    },
  );

  // Single sign-on through the real engine and the fake OpenID provider.
  const ssoRows = async () =>
    (
      await db.query(
        'SELECT (SELECT count(*)::int FROM "auth"."user") AS users, (SELECT count(*)::int FROM "auth"."account") AS accounts, (SELECT count(*)::int FROM "auth"."atlasSsoMember") AS members, (SELECT count(*)::int FROM public.subjects) AS subjects',
      )
    ).rows[0];
  const oidcSignIn = async (claims) => {
    const login = await identity.beginLogin({ returnPath: "/" });
    const state = new URL(login.authorizationUrl).searchParams.get("state");
    const cookies = jar();
    const begun = await call(identity, "POST", `${PREFIX}/sign-in/sso`, {
      headers: {
        origin: [ORIGIN],
        "content-type": ["application/json"],
      },
      body: JSON.stringify({
        providerId: "oidc",
        callbackURL: `${PREFIX}/bridge?state=${state}`,
      }),
    });
    assert.equal(begun.status, 200, begun.body);
    cookies.take(begun.headers["Set-Cookie"]);
    const granted = provider.authorize(JSON.parse(begun.body).url, claims);
    const answer = await call(
      identity,
      "GET",
      `${PREFIX}/sso/callback/oidc?code=${granted.code}&state=${granted.state}`,
      { headers: { cookie: [cookies.header()] } },
    );
    cookies.take(answer.headers["Set-Cookie"]);
    assert.equal(answer.status, 302, answer.body);
    const landing = new URL(answer.headers.Location, ORIGIN).pathname;
    if (landing !== `${PREFIX}/bridge`) return { landing };
    const callbackUrl = await identity.betterAuth.bridge({
      state,
      bindingToken: login.cookies[0].value,
      headers: new Headers({ cookie: cookies.header() }),
    });
    const result = await identity.completeLogin({
      callbackUrl,
      bindingToken: login.cookies[0].value,
    });
    return {
      landing,
      groupIds: result.actor.groupIds,
      tokens: {
        sessionToken: result.cookies[0].value,
        csrfToken: result.cookies[1].value,
      },
    };
  };
  // The evidence every recheck reads (the 15-minute re-check asks it).
  const recheck = (engineId) =>
    createBetterAuthDirectory({
      config,
      engine: identity.betterAuth.engine,
      clock: Date.now,
    }).inspect(engineId);
  const refusedSignIn = async (label, claims) => {
    const before = await ssoRows();
    const { landing } = await oidcSignIn(claims);
    assert.equal(landing, `${PREFIX}/error`, label);
    assert.deepEqual(await ssoRows(), before, label);
  };

  await t.test(
    "S3: with a token, single sign-on admits by SCIM's decision, never by the claim, and links to the directory's person",
    async () => {
      // Kim (SCIM: administrator) signs in with no group in the claim: the
      // new account links to Kim's engine user, keeping the directory's
      // formatted name ("Pat Provisioned": the givenName PATCH above leaves
      // name.formatted as it was), never the claim's; the sign-in writes no
      // decision.
      const before = await ssoRows();
      const signedIn = await oidcSignIn({
        sub: "kim-sub",
        email: "kim@example.test",
        name: "Kim From The Claim",
        groups: [],
      });
      assert.equal(signedIn.landing, `${PREFIX}/bridge`);
      const principal = await identity.authenticate(signedIn.tokens);
      assert.ok(principal, "Kim has an Atlas session");
      const after = await ssoRows();
      assert.deepEqual(after, {
        ...before,
        accounts: before.accounts + 1,
        subjects: before.subjects + 1,
      });
      assert.deepEqual(
        (
          await db.query(
            'SELECT u."name", a."providerId", a."accountId" FROM "auth"."user" u JOIN "auth"."account" a ON a."userId"=u."id" WHERE u."id"=$1',
            [kim.engineId],
          )
        ).rows,
        [
          {
            name: "Pat Provisioned",
            providerId: "oidc",
            accountId: "kim-sub",
          },
        ],
      );
      assert.deepEqual(await memberOf(kim.engineId), [{ administrator: true }]);
      // SCIM's administrator group makes Kim an Atlas administrator, at
      // sign-in and at the re-check.
      assert.equal(signedIn.groupIds.length, 2);
      assert.ok(signedIn.groupIds.includes(identity.administratorGroupId));
      assert.deepEqual(
        (await recheck(kim.engineId)).groupIds,
        signedIn.groupIds,
      );
      assert.deepEqual(
        (
          await db.query(
            'SELECT "email","source" FROM "auth"."atlasAssertedEmail" WHERE "userId"=$1',
            [kim.engineId],
          )
        ).rows,
        [{ email: "kim@example.test", source: "sso" }],
      );

      // The claim admits nobody SCIM did not: a stranger in the admission
      // group, and a provisioned person in no group.
      await refusedSignIn("stranger with the admission claim", {
        sub: "lee-sub",
        email: "lee@example.test",
        groups: ["atlas-users", "atlas-admins"],
      });
      const max = await createScimUser("max@example.test", "ext-max");
      await refusedSignIn("provisioned without a group", {
        sub: "max-sub",
        email: "max@example.test",
        groups: ["atlas-admins"],
      });
      // The admission group (created above) admits Max, refused above, as a
      // member only.
      const found = await call(
        identity,
        "GET",
        `${SCIM_BASE}/Groups?filter=${encodeURIComponent('externalId eq "atlas-users"')}`,
        { secret: token.secret },
      );
      assert.equal(found.status, 200, found.body);
      const [usersGroup] = JSON.parse(found.body).Resources;
      const added = await call(
        identity,
        "PATCH",
        `${SCIM_BASE}/Groups/${usersGroup.id}`,
        {
          secret: token.secret,
          body: JSON.stringify({
            schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],
            Operations: [
              { op: "add", path: "members", value: [{ value: max.scimId }] },
            ],
          }),
        },
      );
      assert.equal(added.status, 200, added.body);
      const maxIn = await oidcSignIn({
        sub: "max-sub",
        email: "max@example.test",
        groups: ["atlas-admins"],
      });
      assert.equal(maxIn.landing, `${PREFIX}/bridge`);
      assert.equal(maxIn.groupIds.length, 1);
      assert.ok(!maxIn.groupIds.includes(identity.administratorGroupId));
      assert.deepEqual(await memberOf(max.engineId), [
        { administrator: false },
      ]);

      // SCIM removes Kim from the group: the claim cannot keep Kim in.
      const removed = await call(
        identity,
        "PUT",
        `${SCIM_BASE}/Groups/${adminsGroup}`,
        {
          secret: token.secret,
          body: groupBody("Atlas admins", "atlas-admins", [userId]),
        },
      );
      assert.equal(removed.status, 200, removed.body);
      // The next re-check ends Kim's admission, whatever the claim says.
      await assert.rejects(recheck(kim.engineId));
      await refusedSignIn("removed by SCIM, admitted by the claim", {
        sub: "kim-sub",
        email: "kim@example.test",
        groups: ["atlas-admins"],
      });
    },
  );

  await t.test(
    "S3: a SCIM create links to a single sign-on person with the asserted address, never to the owner, a password person or an unasserted address",
    async () => {
      const seed = async (
        email,
        { providerId = "oidc", marker = true, owner = false } = {},
      ) => {
        const id = randomUUID();
        await db.query(
          'INSERT INTO "auth"."user"("id","name","email","emailVerified","atlasOwner") VALUES($1,$2,$3,false,$4)',
          [id, "Before Scim", email, owner],
        );
        await db.query(
          'INSERT INTO "auth"."account"("accountId","providerId","userId","updatedAt") VALUES($1,$2,$3,now())',
          [`${email}-sub`, providerId, id],
        );
        if (marker)
          await db.query(
            `INSERT INTO "auth"."atlasAssertedEmail"("userId","email","source","assertedAt") VALUES($1,$2,'sso',now())`,
            [id, email],
          );
        return id;
      };
      const sam = await seed("sam@example.test");
      const users = await count('"auth"."user"');
      const linked = await createScimUser("sam@example.test", "ext-sam");
      assert.equal(linked.engineId, sam);
      assert.equal(await count('"auth"."user"'), users);
      assert.deepEqual(
        (await db.query('SELECT "name" FROM "auth"."user" WHERE id=$1', [sam]))
          .rows,
        [{ name: "Pat Provisioned" }],
      );
      for (const [label, email, options] of [
        ["no marker", "nina@example.test", { marker: false }],
        ["owner", "otto@example.test", { owner: true }],
        ["password person", "pia@example.test", { providerId: "credential" }],
        ["Google person", "gil@example.test", { providerId: "google" }],
      ]) {
        const id = await seed(email, options);
        const res = await call(identity, "POST", `${SCIM_BASE}/Users`, {
          secret: token.secret,
          body: user(email, `ext-${label}`),
        });
        assertScimError(res, 409);
        assert.equal(JSON.parse(res.body).scimType, "uniqueness", label);
        assert.equal(
          (
            await db.query(
              'SELECT count(*)::int AS n FROM "auth"."scimUser" WHERE "userId"=$1',
              [id],
            )
          ).rows[0].n,
          0,
          label,
        );
      }
    },
  );

  await t.test(
    "the database refuses a directory block that leaves a session unrevoked",
    async () => {
      const otherId = randomUUID();
      await db.query(
        "INSERT INTO subjects(id,tenant_id,object_id,display_name) VALUES($1,$2,$3,'Other')",
        [otherId, tenantId, randomUUID()],
      );
      await db.query(
        "INSERT INTO sessions(id,subject_id,token_hash,csrf_hash,absolute_expires_at,idle_expires_at) VALUES($1,$2,$3,$3,now()+interval '1 hour',now()+interval '1 hour')",
        [randomUUID(), otherId, randomBytes(32).toString("hex")],
      );
      await db.query("BEGIN");
      try {
        await db.query(
          "INSERT INTO subject_directory_blocks(subject_id,tenant_id,token_id,blocked_at) VALUES($1,$2,$3,now())",
          [otherId, tenantId, token.id],
        );
      } catch (error) {
        await db.query("ROLLBACK");
        throw error;
      }
      await refuses(
        db.query("COMMIT"),
        /directory block must revoke every session/,
      );
      assert.equal(
        (
          await db.query(
            "SELECT count(*)::int AS n FROM subject_directory_blocks WHERE subject_id=$1",
            [otherId],
          )
        ).rows[0].n,
        0,
      );
      // Another tenant's token is refused too.
      await refuses(
        db.query(
          "INSERT INTO subject_directory_blocks(subject_id,tenant_id,token_id,blocked_at) VALUES($1,$2,$3,now())",
          [otherId, randomUUID(), token.id],
        ),
        /directory block tenant/,
      );
    },
  );

  await t.test(
    "the provisioning token is no session and no personal API key",
    async () => {
      await assert.rejects(
        identity.authenticate({
          sessionToken: token.secret,
          csrfToken: token.secret,
        }),
        (error) => error?.code === "authentication-required",
      );
      const keyAuth = createApiKeyAuthentication({
        store,
        config,
        principals: identity.principals,
        pepper: Buffer.alloc(32, 7),
        credentialRevocations: registerApiKeyRevocation(
          createCredentialRevocations(),
        ),
      });
      await assert.rejects(
        keyAuth.authenticateApiKey(token.secret, { requestId: randomUUID() }),
        (error) => error?.code === "authentication-required",
      );
    },
  );

  await t.test(
    "revoked or expired: 401 at once, nothing written, no last use",
    async () => {
      const revokedAt = new Date();
      assert.equal(
        await store.transaction((tx) =>
          tx.provisioningTokens.revoke({ tenantId, id: token.id, revokedAt }),
        ),
        true,
      );
      const usedBefore = (await tokenRow(token.id)).last_used_at;
      const users = await count('"auth"."user"');
      for (const [method, path, body] of [
        ["GET", `${SCIM_BASE}/Users`],
        ["POST", `${SCIM_BASE}/Users`, user("lee@example.test", "ext-lee")],
        ["GET", `${SCIM_BASE}/ServiceProviderConfig`],
      ]) {
        const res = await call(identity, method, path, {
          secret: token.secret,
          body,
        });
        assertScimError(res, 401);
        assert.match(
          String(header(res, "www-authenticate")),
          /^Bearer realm="SCIM"/,
        );
      }
      assert.equal(await count('"auth"."user"'), users);
      assert.deepEqual(
        (await tokenRow(token.id)).last_used_at,
        usedBefore,
        "a revoked token's use is not recorded",
      );
      // An expired token: stored with its expiry already past.
      const past = Date.now() - 2 * DAY;
      const expired = await createToken({
        createdAt: new Date(past),
        expiresAt: new Date(past + DAY),
      });
      const res = await call(identity, "POST", `${SCIM_BASE}/Users`, {
        secret: expired.secret,
        body: user("lee@example.test", "ext-lee"),
      });
      assertScimError(res, 401);
      assert.equal(await count('"auth"."user"'), users);
      assert.equal((await tokenRow(expired.id)).last_used_at, null);
      assert.deepEqual(
        logs.filter((event) => event.event === "scim-unavailable"),
        [],
      );
    },
  );

  await t.test(
    "the server log over create, SCIM requests and revoke holds no token, hash or Authorization header",
    async () => {
      const requests = logs.filter((event) => event.event === "scim-request");
      assert.ok(requests.length >= 5, "the SCIM requests above were logged");
      const text = JSON.stringify(logs);
      for (const secret of [token.secret]) {
        const hash = hashProvisioningSecret(secret);
        for (const needle of [
          secret,
          secret.slice(17),
          hash.toString("hex"),
          hash.toString("base64"),
          hash.toString("base64url"),
        ]) {
          assert.equal(text.includes(needle), false, "a secret in the log");
        }
      }
      assert.doesNotMatch(text, /bearer|authorization/i);
    },
  );

  await t.test(
    "an engine adapter without native transactions on PostgreSQL: 503, logged once, no lookup, nothing committed",
    async () => {
      const live = await createToken();
      // An adapter whose writes really commit on the runtime role's pool,
      // so that a plugin mounted anyway would leave rows behind.
      const pool = new pg.Pool({ connectionString: runtimeUrl, max: 2 });
      cleanups.push(() => pool.end());
      const quote = (name) => `"${String(name).replaceAll('"', '""')}"`;
      const noTransactions = createAdapterFactory({
        config: { adapterId: "pg-without-transactions", transaction: false },
        adapter: () => ({
          create: async ({ model, data }) => {
            const columns = Object.keys(data);
            await pool.query(
              `INSERT INTO "auth".${quote(model)} (${columns.map(quote).join(",")}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(",")})`,
              columns.map((column) => data[column]),
            );
            return data;
          },
          findOne: async () => null,
          findMany: async () => [],
          count: async () => 0,
          update: async () => null,
          updateMany: async () => 0,
          delete: async () => {},
          deleteMany: async () => 0,
        }),
      });
      const unavailable = [];
      const lookups = [];
      const lookup = createProvisioningTokenLookup({ store, tenantId });
      const engine = createBetterAuthEngine({
        config,
        load: { adapter: async () => noTransactions },
        admission: { admit: async () => false },
        breakGlass: { record: async () => {} },
        scim: {
          lookupToken: (query) => {
            lookups.push(query.prefix);
            return lookup(query);
          },
          log: (event) => unavailable.push(event),
        },
      });
      cleanups.push(() => engine.close());
      const without = createBetterAuthIdentity({
        config,
        store,
        readinessCacheMs: 0,
        engine,
      });
      const users = await count('"auth"."user"');
      const scimUsers = await count('"auth"."scimUser"');
      for (let round = 0; round < 2; round += 1) {
        const res = await call(without, "POST", `${SCIM_BASE}/Users`, {
          secret: live.secret,
          body: user(`kim${round}@example.test`, `ext-kim-${round}`),
        });
        assertScimError(res, 503);
      }
      const config503 = await call(
        without,
        "GET",
        `${SCIM_BASE}/ServiceProviderConfig`,
        { secret: live.secret },
      );
      assertScimError(config503, 503);
      assert.deepEqual(lookups, []);
      // Logged once, at start-up; each refused request has its own
      // scim-request line (503, no token, so no lookup happened).
      assert.deepEqual(
        unavailable.filter((event) => event.event !== "scim-request"),
        [{ event: "scim-unavailable", reason: "no-native-transactions" }],
      );
      assert.deepEqual(
        unavailable
          .filter((event) => event.event === "scim-request")
          .map(({ status, tokenId }) => ({ status, tokenId })),
        [
          { status: 503, tokenId: null },
          { status: 503, tokenId: null },
          { status: 503, tokenId: null },
        ],
      );
      assert.equal(await count('"auth"."user"'), users);
      assert.equal(await count('"auth"."scimUser"'), scimUsers);
      assert.equal((await tokenRow(live.id)).last_used_at, null);
    },
  );
});
