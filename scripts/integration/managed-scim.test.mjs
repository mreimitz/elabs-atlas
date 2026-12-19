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
import { callRoute } from "../tests/helpers/webauthn.mjs";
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
        "SELECT last_used_at, revoked_at FROM provisioning_tokens WHERE id = $1",
        [id],
      )
    ).rows[0];

  const token = await createToken();
  let userId;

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
      const rows = (await db.query('SELECT email, name FROM "auth"."user"'))
        .rows;
      assert.deepEqual(rows, [
        { email: "pat@example.test", name: "Pat Provisioned" },
      ]);
      assert.equal(await count('"auth"."scimUser"'), 1);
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
