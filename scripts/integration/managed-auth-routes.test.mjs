import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import pg from "pg";
import * as oidc from "openid-client";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import {
  identityHarness,
  configInput,
  tenantId,
} from "../tests/helpers/identity-harness.mjs";

const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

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

/** Composes one "slot": real PostgreSQL store, isolated OIDC/Graph transport. */
function composeSlot(h, store) {
  const factory = () =>
    oidc.discovery(
      new URL(h.config.issuer),
      h.config.clientId,
      {
        client_secret: h.config.clientSecret,
        id_token_signed_response_alg: "RS256",
      },
      oidc.ClientSecretPost(h.config.clientSecret),
      { [oidc.customFetch]: h.transport },
    );
  return composeManagedServices({
    services: {
      store: null,
      identity: configInput,
      cursorKeys: `test:${Buffer.alloc(32, 7).toString("base64url")}`,
    },
    seams: { store, oidcConfigurationFactory: factory, directory: h.directory },
  });
}

async function serve(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-auth-db-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "dist"));
  await writeFile(join(dir, "dist/index.html"), "<!doctype html>");
  await writeFile(
    join(dir, "dist/.atlas-managed-build.json"),
    '{"version":1,"mode":"managed"}',
  );
  const server = await createManagedServer({
    config: { ...loadManagedConfig({}), distDir: join(dir, "dist"), port: 0 },
    dependencies,
    logger: () => {},
    probeTimeoutMs: 5000,
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => shutdownManagedServer(server, { graceMs: 100 }));
  return server.address().port;
}

function call(port, path, { method = "GET", headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path, method, headers, agent: false },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString(),
          }),
        );
      },
    );
    req.on("error", reject);
    req.end();
  });
}

const cookieValue = (response, name) =>
  (response.headers["set-cookie"] ?? [])
    .find((line) => line.startsWith(`${name}=`))
    ?.split(";")[0]
    .slice(name.length + 1);

async function signIn(port, h) {
  const login = await call(port, "/api/auth/login?returnPath=%2Fdiagram");
  assert.equal(login.status, 302, login.body);
  const binding = cookieValue(login, "__Host-atlas_login");
  const attempt = h.callbackFor({
    authorizationUrl: login.headers.location,
    cookies: [{ value: binding }],
  });
  const target = new URL(attempt.callbackUrl);
  const callback = await call(port, target.pathname + target.search, {
    headers: { Cookie: `__Host-atlas_login=${binding}` },
  });
  assert.equal(callback.status, 303, callback.body);
  return {
    session: cookieValue(callback, "__Host-atlas_session"),
    csrf: cookieValue(callback, "__Host-atlas_csrf"),
  };
}

test("composed managed server runs the session lifecycle against real PostgreSQL", async (t) => {
  await migrateManaged({ connectionString, ssl: false });
  const storeA = createPostgresStore({ connectionString, ssl: false });
  const storeB = createPostgresStore({ connectionString, ssl: false });
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  t.after(async () => {
    await admin.end();
    await storeA.close();
    await storeB.close();
  });
  const a = instrument(storeA);
  const b = instrument(storeB);
  const h = identityHarness({ store: a });
  const slotB = identityHarness({ store: b });
  const portA = await serve(t, composeSlot(h, a).dependencies);
  const portB = await serve(t, composeSlot(slotB, b).dependencies);

  await t.test(
    "readiness is 200 only because real store, policy and identity probes pass",
    async () => {
      const ready = await call(portA, "/health/ready");
      assert.equal(ready.status, 200, ready.body);
      // The hosted MCP operator switch is off here (not composed).
      assert.deepEqual(JSON.parse(ready.body), {
        status: "ready",
        mode: "managed",
        mcp: "disabled",
      });
    },
  );

  await t.test(
    "anonymous login removes a bounded batch of expired attempts in its own transaction",
    async () => {
      await admin.query("DELETE FROM login_attempts");
      const hex = (i) => i.toString(16).padStart(64, "0");
      await admin.query(
        "INSERT INTO login_attempts(state_hash,binding_hash,nonce,pkce_verifier,return_path,expires_at) SELECT lpad(to_hex(i),64,'0'),lpad(to_hex(i),64,'0'),'n','v','/',clock_timestamp()-interval '1 hour' FROM generate_series(1,150) AS i",
      );
      await admin.query(
        "INSERT INTO login_attempts(state_hash,binding_hash,nonce,pkce_verifier,return_path,expires_at) VALUES($1,$1,'n','v','/',clock_timestamp()+interval '1 hour')",
        [hex(999)],
      );
      const counts = async () =>
        (
          await admin.query(
            "SELECT count(*) FILTER (WHERE expires_at<=clock_timestamp())::int AS expired, count(*) FILTER (WHERE expires_at>clock_timestamp())::int AS live, count(*) FILTER (WHERE state_hash=$1)::int AS kept FROM login_attempts",
            [hex(999)],
          )
        ).rows[0];
      assert.equal((await call(portA, "/api/auth/login")).status, 302);
      assert.deepEqual(await counts(), { expired: 50, live: 2, kept: 1 });
      assert.equal((await call(portB, "/api/auth/login")).status, 302);
      assert.deepEqual(await counts(), { expired: 0, live: 3, kept: 1 });
      await admin.query("DELETE FROM login_attempts");
    },
  );

  const tokens = await signIn(portA, h);
  await t.test(
    "Session v2 comes from the policy-checked read service on either slot",
    async () => {
      for (const port of [portA, portB]) {
        const response = await call(port, "/api/session", {
          headers: { Cookie: `__Host-atlas_session=${tokens.session}` },
        });
        assert.equal(response.status, 200, response.body);
        const body = JSON.parse(response.body);
        validateManagedModel("Session", body);
        assert.equal(body.version, 2);
        assert.equal(body.subject.tenantId, tenantId);
        assert.equal(body.subject.displayName, "Test employee");
        assert.equal(body.deploymentRole, "employee");
        assert.deepEqual(body.capabilities, {
          "session.read": { allowed: true, reason: "allowed" },
        });
        const row = (
          await admin.query(
            // Earlier suites share this database and subject; match this cookie.
            "SELECT s.id FROM sessions s WHERE s.subject_id=$1 AND s.token_hash=$2 AND s.revoked_at IS NULL",
            [body.subject.id, h.digest(tokens.session)],
          )
        ).rows;
        assert.equal(row.length, 1);
      }
      const csrf = await call(portB, "/api/auth/csrf", {
        headers: {
          Cookie: `__Host-atlas_session=${tokens.session}; __Host-atlas_csrf=${tokens.csrf}`,
        },
      });
      assert.equal(csrf.status, 200, csrf.body);
      assert.deepEqual(JSON.parse(csrf.body), { token: tokens.csrf });
    },
  );

  await t.test(
    "logout on one slot revokes the shared session for the other",
    async () => {
      const out = await call(portB, "/api/auth/logout", {
        method: "POST",
        headers: {
          Cookie: `__Host-atlas_session=${tokens.session}`,
          Origin: configInput.origin,
          "X-CSRF-Token": tokens.csrf,
        },
      });
      assert.equal(out.status, 204, out.body);
      const after = await call(portA, "/api/session", {
        headers: { Cookie: `__Host-atlas_session=${tokens.session}` },
      });
      assert.equal(after.status, 401);
      assert.equal(JSON.parse(after.body).code, "authentication-required");
      const revoked = await admin.query(
        "SELECT count(*)::int AS n FROM sessions WHERE revoked_at IS NOT NULL",
      );
      assert(revoked.rows[0].n >= 1);
    },
  );

  await t.test(
    "persisted idle expiry is refused over HTTP on another slot",
    async () => {
      // A session past its absolute lifetime, as one signed in before a long run is by the
      // time the run gets here: an idle expiry set on every session would break its
      // idle_expires_at<=absolute_expires_at check, so only this test's session moves.
      const old = await signIn(portA, h);
      const aged = await admin.query(
        "UPDATE sessions SET absolute_expires_at=clock_timestamp()-interval '1 minute', idle_expires_at=clock_timestamp()-interval '2 minutes' WHERE token_hash=$1 AND revoked_at IS NULL",
        [h.digest(old.session)],
      );
      assert.equal(aged.rowCount, 1);
      const next = await signIn(portA, h);
      const expired = await admin.query(
        "UPDATE sessions SET idle_expires_at=clock_timestamp()-interval '1 second' WHERE token_hash=$1 AND revoked_at IS NULL",
        [h.digest(next.session)],
      );
      assert.equal(expired.rowCount, 1);
      const response = await call(portB, "/api/session", {
        headers: { Cookie: `__Host-atlas_session=${next.session}` },
      });
      assert.equal(response.status, 401);
    },
  );
});

test("readiness stays 503 against a database without the expected migrations", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_unmigrated_${process.pid}`;
  await admin.query(`DROP DATABASE IF EXISTS ${name}`);
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  const store = createPostgresStore({
    connectionString: url.href,
    ssl: false,
  });
  t.after(async () => {
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
  });
  const h = identityHarness({ store: instrument(store) });
  const composed = composeSlot(h, instrument(store));
  assert.equal(await composed.dependencies.store.health(), false);
  assert.equal(await composed.dependencies.policy.health(), false);
  assert.equal(await composed.dependencies.identity.health(), false);
  const port = await serve(t, composed.dependencies);
  const ready = await call(port, "/health/ready");
  assert.equal(ready.status, 503);
  assert.equal(JSON.parse(ready.body).code, "service-unavailable");
  const login = await call(port, "/api/auth/login");
  assert.equal(login.status, 503);
});
