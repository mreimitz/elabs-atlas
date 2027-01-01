// DG-399 D7a (criterion 6, owner decision 2026-12-01): an administrator
// changes the single sign-on settings after setup. The services over an
// in-memory store with the setup repository's semantics, a stub probe and a
// real keyring: who may act, which deployments may change them, a field an
// environment key fixes, secrets never answered, the test before a save,
// the audit, and the test sign-in's callback. No database, no network
// beyond a loopback server for the callback; the PostgreSQL suite
// (scripts/integration/managed-db-roles.test.mjs, "atlas_runtime spends a
// reserved deployment setting once, by its held value") covers the
// spend-once swap on the real table.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { parseCursorKeyring } from "../../server/managed/cursors.mjs";
import { createDeploymentSettingSeal } from "../../server/managed/token-seal.mjs";
import { keyWithCertificate } from "../saml-certificate.mjs";
import { blockOutboundNetwork } from "./helpers/no-outbound-network.mjs";
import {
  refusalBehind,
  StoreError,
  storeError,
} from "../../server/managed/store-errors.mjs";
import { adminError } from "../../server/managed/routes/admin.mjs";
import { storedEnvironment } from "../../server/managed/setup-apply.mjs";
import {
  SAML_ACS_PATH,
  SSO_CALLBACK_PATH,
} from "../../server/managed/identity-port/better-auth.mjs";
import {
  SIGN_IN_PROBE_COOKIE,
  SIGN_IN_SETTINGS_AUDIT_ACTION,
  SIGN_IN_TEST_KEYS,
  SIGN_IN_TEST_RETURN_PATH,
  createSignInSettingsServices,
  operatorEnvironment,
  signInProbeCookie,
  signInSettingsCallback,
} from "../../server/managed/sign-in-settings.mjs";

const ORIGIN = "https://atlas.example.test";
const TENANT = "00000000-0000-4000-8000-000000000001";
// The administration decision is the real one (as every administrator
// service takes it); only the session check is a seam. Its time is fixed,
// apart from the service's own clock.
const NOW = Date.parse("2026-12-01T09:00:00Z");
const actorOf = (id, objectId) => ({
  id,
  tenantId: TENANT,
  objectId,
  eligible: true,
  complete: true,
  identityVersion: "1",
  sessionVersion: "1",
  groupIds: [],
  verifiedAt: NOW - 1000,
  expiresAt: NOW + 3_600_000,
});
const ADMIN = actorOf(
  "00000000-0000-4000-8000-0000000000a1",
  "00000000-0000-4000-8000-0000000000b1",
);
const EMPLOYEE = actorOf(
  "00000000-0000-4000-8000-0000000000a2",
  "00000000-0000-4000-8000-0000000000b2",
);
const SUBJECTS = new Map(
  [ADMIN, EMPLOYEE].map((actor) => [
    actor.id,
    {
      id: actor.id,
      tenantId: TENANT,
      objectId: actor.objectId,
      suspendedAt: null,
      atlasAdministrator: actor === ADMIN,
    },
  ]),
);
const subjectOf = async (id) => SUBJECTS.get(id) ?? null;
const SECRET = "stored-client-secret-1";
const ROTATED = "rotated-client-secret-2";
const TESTED_EMAIL = "tested.person@example.test";
const keyring = () =>
  parseCursorKeyring(`k1:${randomBytes(32).toString("base64url")}`);

/** An in-memory store with the setup repository's semantics. */
function fakeStore({ completed = true } = {}) {
  const db = { settings: new Map(), audit: [], completed, writes: 0 };
  const tx = (writable) => {
    const write = () => {
      if (!writable) throw new Error("read-only transaction");
      db.writes += 1;
    };
    return {
      policyEpoch: 1,
      canWrite() {
        return true;
      },
      write() {},
      subjects: { get: subjectOf },
      readModels: {
        subjects: { get: async ({ id }) => subjectOf(id) },
        withMetadataBudget: () => ({
          subjects: { get: async ({ id }) => subjectOf(id) },
        }),
      },
      setup: {
        async state() {
          return { completed_at: db.completed ? new Date(0) : null };
        },
        async settings(keys) {
          if (db.failure) throw new Error(db.failure);
          return new Map(
            keys
              .filter((k) => db.settings.has(k))
              .map((k) => [k, { ...db.settings.get(k) }]),
          );
        },
        async putSetting(key, value, sealed) {
          write();
          db.settings.set(key, { value, sealed });
        },
        async replaceSetting(key, expected, value, sealed) {
          write();
          if (db.settings.get(key)?.value !== expected) return false;
          db.settings.set(key, { value, sealed });
          return true;
        },
      },
      audit: {
        async append(entry) {
          write();
          db.audit.push(entry);
        },
      },
    };
  };
  // As postgres.mjs: whatever a callback throws is rolled back and worded by
  // storeError.
  const run = async (callback, writable) => {
    const before = {
      settings: new Map(db.settings),
      audit: db.audit.length,
    };
    try {
      return await callback(tx(writable));
    } catch (error) {
      db.settings = before.settings;
      db.audit.length = before.audit;
      throw storeError(error, "callback");
    }
  };
  return {
    db,
    read: (callback) => run(callback, false),
    transaction: (callback) => run(callback, true),
  };
}

/** A stub probe: OIDC or SAML start, then the result `outcome` gives. */
function stubProbes(outcome = () => ({ kind: "success" })) {
  const calls = { begin: [], complete: [] };
  return {
    calls,
    async beginSignIn(connection, redirectUri) {
      calls.begin.push({ connection, redirectUri });
      return {
        start: {
          authorizationUrl: "https://idp.example.test/authorize?client=1",
          state: `state-${calls.begin.length}`,
          nonce: "nonce",
          pkceVerifier: "verifier",
        },
      };
    },
    async completeSignIn(attempt, callbackUrl, state, extra) {
      calls.complete.push({ attempt, callbackUrl, state, extra });
      const { kind } = outcome(attempt);
      return kind === "success"
        ? {
            kind,
            message: "The test sign-in worked.",
            identity: { subject: "tested-subject", email: TESTED_EMAIL },
            groups: "administrator",
          }
        : { kind, message: "The provider refused the sign-in." };
    },
  };
}

/**
 * The services over a deployment that stored OIDC single sign-on at setup
 * (`provider` another kind stores no single sign-on). `env` is the start's
 * setup environment, `storedKeys` the keys of it a stored setting filled.
 */
function harness({
  provider = "enterprise-sso",
  protocol = "oidc",
  completed = true,
  env = {},
  secrets = {},
  storedKeys = [],
  outcome,
  publicOrigin = ORIGIN,
  clock,
  // DG-64 S3a: the services' own connection tests (no probes seam), and
  // the start's private-network policy (config.mjs services.setup).
  defaultProbes = false,
  probePrivateNetworks,
} = {}) {
  const keys = keyring();
  const seal = createDeploymentSettingSeal(keys);
  const store = fakeStore({ completed });
  const put = (key, value, secret = false) =>
    store.db.settings.set(
      key,
      secret
        ? { value: seal.seal({ key, value }), sealed: true }
        : { value, sealed: false },
    );
  put("sign-in.provider", provider);
  if (provider === "enterprise-sso" && protocol === "saml") {
    put("sso.protocol", "saml");
    put("sso.saml-entry-point", "https://idp.example.test/saml/sso");
    put("sso.saml-idp-cert", keyWithCertificate("idp.example.test").pem);
    put("sso.saml-idp-entity-id", "https://idp.example.test/saml");
    put("sso.admission-groups", "atlas-users");
  } else if (provider === "enterprise-sso") {
    put("sso.protocol", "oidc");
    put("sso.issuer", "https://idp.example.test");
    put("sso.client-id", "atlas-client");
    put("sso.client-secret", SECRET, true);
    put("sso.admission-groups", "atlas-users");
    put("sso.groups-claim", "groups");
  }
  const heldSecrets = {};
  for (const [name, value] of Object.entries(secrets))
    Object.defineProperty(heldSecrets, name, { value, enumerable: false });
  const probes = stubProbes(outcome);
  const authorized = [];
  const services = createSignInSettingsServices({
    store,
    tenantId: TENANT,
    setup: {
      environment: env,
      secrets: heldSecrets,
      publicOrigin,
      ...(probePrivateNetworks ? { probePrivateNetworks } : {}),
    },
    storedSetupKeys: storedKeys,
    keys,
    ...(defaultProbes ? {} : { probes }),
    ...(clock ? { clock } : {}),
    context: {
      store,
      settings: { tenantId: TENANT },
      clock: () => NOW,
      authenticate: async (_tx, actor) => {
        authorized.push(actor.id);
        return { now: NOW, readBudget: { metadataBytes: 1_000_000 } };
      },
    },
  });
  const opened = (key) => {
    const row = store.db.settings.get(key);
    if (!row) return undefined;
    return row.sealed && row.value
      ? seal.open({ key, sealed: row.value })
      : row.value;
  };
  return { services, store, probes, authorized, opened };
}

const rejects = (promise, status, code, pattern) =>
  assert.rejects(promise, (error) => {
    assert.equal(error.name, "SignInSettingsError", error.stack);
    assert.equal(error.status, status);
    assert.equal(error.code, code);
    if (pattern) assert.match(error.message, pattern);
    return true;
  });

/** What a person gets for a refused call: the route's status, code, sentence. */
async function answered(promise) {
  const error = await promise.then(
    () => assert.fail("the call was not refused"),
    (refused) => refused,
  );
  const { status, code, message } = adminError(error);
  return { status, code, message };
}

/** Starts a test with `sso` and finishes it through `completeTest`. */
async function passTest(h, sso) {
  const started = await h.services.beginTest({ actor: ADMIN, input: { sso } });
  assert.ok(started.authorizationUrl);
  const state = `state-${h.probes.calls.begin.length}`;
  return h.services.completeTest({
    path: SSO_CALLBACK_PATH,
    search: `?code=c&state=${state}`,
    binding: started.binding,
  });
}

test("only an administrator reads, tests or saves; anyone else changes nothing", async () => {
  const h = harness();
  const before = JSON.stringify([...h.store.db.settings]);
  for (const run of [
    () => h.services.read({ actor: EMPLOYEE }),
    () =>
      h.services.beginTest({
        actor: EMPLOYEE,
        input: { sso: { clientSecret: ROTATED } },
      }),
    () =>
      h.services.save({
        actor: EMPLOYEE,
        input: { sso: { admissionGroups: "everyone" } },
        requestId: "r1",
      }),
  ])
    await assert.rejects(run(), (error) => {
      assert.ok(error instanceof StoreError);
      assert.equal(error.code, "not-found");
      return true;
    });
  assert.deepEqual(h.authorized, [EMPLOYEE.id, EMPLOYEE.id, EMPLOYEE.id]);
  assert.equal(h.probes.calls.begin.length, 0);
  assert.equal(h.store.db.writes, 0);
  assert.equal(JSON.stringify([...h.store.db.settings]), before);
  assert.deepEqual(h.store.db.audit, []);
});

test("a deployment not on single sign-on, or whose setup stored nothing, is told so and saves nothing", async () => {
  const entra = harness({ provider: "entra" });
  const view = await entra.services.read({ actor: ADMIN });
  assert.equal(view.provider, "entra");
  assert.equal(view.editable, false);
  assert.equal(view.reason, "sso-not-configured");
  assert.match(view.message, /does not sign people in with enterprise/);
  assert.equal(view.sso, null);
  assert.equal(view.signInTest, null);
  const environmentOnly = harness({ completed: false });
  const unstored = await environmentOnly.services.read({ actor: ADMIN });
  assert.equal(unstored.editable, false);
  assert.equal(unstored.reason, "settings-not-stored");
  for (const [h, code] of [
    [entra, "sso-not-configured"],
    [environmentOnly, "settings-not-stored"],
  ]) {
    await rejects(
      h.services.save({
        actor: ADMIN,
        input: { sso: { admissionGroups: "everyone" } },
        requestId: "r1",
      }),
      409,
      code,
    );
    await rejects(
      h.services.beginTest({
        actor: ADMIN,
        input: { sso: { admissionGroups: "everyone" } },
      }),
      409,
      code,
    );
    assert.equal(h.store.db.writes, 0);
    assert.equal(h.probes.calls.begin.length, 0);
  }
  // The sign-in kind is not switched here: only `sso` is a field.
  const h = harness();
  await rejects(
    h.services.save({
      actor: ADMIN,
      input: { provider: "entra", sso: {} },
      requestId: "r1",
    }),
    422,
    "validation-failed",
    /no field "provider"/,
  );
});

test("a field an environment key fixes shows that key and cannot be changed; a stored-filled key is not fixed", async () => {
  const env = {
    ATLAS_AUTH_SSO_ISSUER: "https://idp.example.test",
    ATLAS_AUTH_SSO_ADMISSION_GROUPS: "atlas-users",
  };
  const fixed = harness({
    env,
    storedKeys: ["ATLAS_AUTH_SSO_ADMISSION_GROUPS"],
  });
  const { sso } = await fixed.services.read({ actor: ADMIN });
  assert.deepEqual(sso.issuer.source, {
    kind: "environment",
    key: "ATLAS_AUTH_SSO_ISSUER",
  });
  // The start filled this one from the stored setting: the page may change it.
  assert.deepEqual(sso.admissionGroups.source, { kind: "stored" });
  assert.deepEqual(sso.clientId.source, { kind: "stored" });
  await rejects(
    fixed.services.save({
      actor: ADMIN,
      input: { sso: { issuer: "https://other.example.test" } },
      requestId: "r1",
    }),
    422,
    "validation-failed",
    /ATLAS_AUTH_SSO_ISSUER/,
  );
  await rejects(
    fixed.services.beginTest({
      actor: ADMIN,
      input: { sso: { issuer: "https://other.example.test" } },
    }),
    422,
    "validation-failed",
    /ATLAS_AUTH_SSO_ISSUER/,
  );
  assert.equal(fixed.store.db.writes, 0);
  // Sent unchanged it is accepted, and nothing is written for it.
  const same = await fixed.services.save({
    actor: ADMIN,
    input: {
      sso: { issuer: "https://idp.example.test", admissionGroups: "staff" },
    },
    requestId: "r2",
  });
  assert.deepEqual(same.changed, ["sso.admission-groups"]);
  // A fixed secret: only "" or nothing.
  const secret = harness({ secrets: { ATLAS_AUTH_SSO_CLIENT_SECRET: "env" } });
  const shown = await secret.services.read({ actor: ADMIN });
  assert.deepEqual(shown.sso.clientSecret.source, {
    kind: "environment",
    key: "ATLAS_AUTH_SSO_CLIENT_SECRET",
  });
  await rejects(
    secret.services.save({
      actor: ADMIN,
      input: { sso: { clientSecret: ROTATED } },
      requestId: "r1",
    }),
    422,
    "validation-failed",
    /ATLAS_AUTH_SSO_CLIENT_SECRET/,
  );
  // operatorEnvironment drops exactly the stored-filled names, secrets too.
  const held = {};
  Object.defineProperty(held, "ATLAS_AUTH_SSO_CLIENT_SECRET", {
    value: "s",
    enumerable: false,
  });
  const operator = operatorEnvironment({ environment: env, secrets: held }, [
    "ATLAS_AUTH_SSO_ADMISSION_GROUPS",
    "ATLAS_AUTH_SSO_CLIENT_SECRET",
  ]);
  assert.deepEqual(operator.environment, {
    ATLAS_AUTH_SSO_ISSUER: "https://idp.example.test",
  });
  assert.equal(
    Object.hasOwn(operator.secrets, "ATLAS_AUTH_SSO_CLIENT_SECRET"),
    false,
  );
});

test("a secret is never answered, and an empty one keeps the one held", async () => {
  const h = harness();
  const view = await h.services.read({ actor: ADMIN });
  assert.equal(view.editable, true);
  assert.equal(view.sso.clientSecret.value, "");
  assert.equal(view.sso.clientSecret.secretSet, true);
  assert.ok(!JSON.stringify(view).includes(SECRET));
  const row = { ...h.store.db.settings.get("sso.client-secret") };
  const saved = await h.services.save({
    actor: ADMIN,
    input: { sso: { clientSecret: "", admissionGroups: "atlas-users, staff" } },
    requestId: "r1",
  });
  assert.deepEqual(saved.changed, ["sso.admission-groups"]);
  assert.deepEqual(h.store.db.settings.get("sso.client-secret"), row);
  assert.equal(h.opened("sso.client-secret"), SECRET);
  assert.ok(!JSON.stringify(saved).includes(SECRET));
});

test("a value a test proves needs a passed test of exactly those values; then it saves and asks for a restart", async () => {
  const h = harness();
  // No test at all.
  await rejects(
    h.services.save({
      actor: ADMIN,
      input: { sso: { clientSecret: ROTATED } },
      requestId: "r1",
    }),
    422,
    "validation-failed",
    /Test sign-in with these settings before saving them/,
  );
  // A failed test.
  const failing = harness({ outcome: () => ({ kind: "failure" }) });
  const failed = await passTest(failing, { clientSecret: ROTATED });
  assert.equal(failed.result.kind, "failure");
  await rejects(
    failing.services.save({
      actor: ADMIN,
      input: { sso: { clientSecret: ROTATED } },
      requestId: "r1",
    }),
    422,
    "validation-failed",
  );
  // A passed test of other values.
  const passed = await passTest(h, { clientSecret: ROTATED });
  assert.equal(passed.result.kind, "success");
  assert.equal(passed.result.groups, "administrator");
  assert.equal(passed.result.identity, undefined);
  await rejects(
    h.services.save({
      actor: ADMIN,
      input: { sso: { clientSecret: "another-secret-3" } },
      requestId: "r1",
    }),
    422,
    "validation-failed",
  );
  assert.equal(h.store.db.audit.length, 0);
  // Exactly the tested values: saved, sealed, restart.
  const saved = await h.services.save({
    actor: ADMIN,
    input: { sso: { clientSecret: ROTATED } },
    requestId: "r2",
  });
  assert.equal(saved.restart, true);
  assert.deepEqual(saved.changed, ["sso.client-secret"]);
  assert.equal(h.store.db.settings.get("sso.client-secret").sealed, true);
  assert.equal(h.opened("sso.client-secret"), ROTATED);
  assert.ok(!JSON.stringify(saved).includes(ROTATED));
  assert.equal(saved.settings.signInTest.kind, "success");
  // The tested identity was never stored.
  const record = h.opened(SIGN_IN_TEST_KEYS.result);
  assert.ok(!record.includes(TESTED_EMAIL));
  assert.ok(!record.includes("tested-subject"));
  // The audit names the changed key, never a value.
  assert.equal(h.store.db.audit.length, 1);
  const [entry] = h.store.db.audit;
  assert.equal(entry.action, SIGN_IN_SETTINGS_AUDIT_ACTION);
  assert.equal(entry.resourceId, TENANT);
  assert.equal(entry.actorId, ADMIN.id);
  assert.deepEqual(entry.details, { fields: ["sso.client-secret"] });
  assert.ok(!JSON.stringify(entry).includes(ROTATED));
  assert.ok(!JSON.stringify(entry).includes(SECRET));
  // Saving the same values again changes nothing: no write, no audit.
  const writes = h.store.db.writes;
  const again = await h.services.save({
    actor: ADMIN,
    input: { sso: { clientSecret: ROTATED } },
    requestId: "r3",
  });
  assert.equal(again.restart, false);
  assert.deepEqual(again.changed, []);
  assert.equal(h.store.db.writes, writes);
  assert.equal(h.store.db.audit.length, 1);
});

test("a change to the group mapping alone saves without a test", async () => {
  const h = harness();
  const saved = await h.services.save({
    actor: ADMIN,
    input: {
      sso: {
        admissionGroups: "atlas-users, contractors",
        administratorGroups: "atlas-admins",
        groupsClaim: "roles",
      },
    },
    requestId: "r1",
  });
  assert.equal(saved.restart, true);
  assert.deepEqual([...saved.changed].sort(), [
    "sso.admin-groups",
    "sso.admission-groups",
    "sso.groups-claim",
  ]);
  assert.equal(h.probes.calls.begin.length, 0);
  assert.deepEqual(h.store.db.audit[0].details.fields.sort(), [
    "sso.admin-groups",
    "sso.admission-groups",
    "sso.groups-claim",
  ]);
});

test("an environment key still wins over a stored change at the next start", async () => {
  const h = harness();
  await passTest(h, { clientSecret: ROTATED });
  await h.services.save({
    actor: ADMIN,
    input: { sso: { clientSecret: ROTATED, admissionGroups: "staff" } },
    requestId: "r1",
  });
  const stored = new Map(
    [...h.store.db.settings.keys()]
      .filter((key) => !key.startsWith("sign-in-test."))
      .map((key) => [key, h.opened(key)]),
  );
  assert.equal(stored.get("sso.client-secret"), ROTATED);
  const filled = storedEnvironment(stored, {
    ATLAS_AUTH_SSO_CLIENT_SECRET: "from-environment",
  });
  assert.equal(filled.ATLAS_AUTH_SSO_CLIENT_SECRET, undefined);
  assert.equal(filled.ATLAS_AUTH_SSO_ADMISSION_GROUPS, "staff");
  // The reserved test keys are never something a start applies.
  for (const name of Object.keys(storedEnvironment(h.store.db.settings, {})))
    assert.ok(!name.includes("TEST"), name);
});

const NO_SSO =
  "This deployment does not sign people in with enterprise single sign-on, so there are no single sign-on settings to change here.";
const NOT_STORED =
  "This deployment's sign-in is set by its environment keys only: setup never stored it, so a change here would never apply. Change the environment keys instead.";

test("a refusal thrown inside the store answers its own status, code and sentence, and nothing is stored", async () => {
  const change = { admissionGroups: "everyone" };
  const save = (h, sso) =>
    h.services.save({ actor: ADMIN, input: { sso }, requestId: "r1" });
  const begin = (h, sso) =>
    h.services.beginTest({ actor: ADMIN, input: { sso } });
  for (const [options, code, message] of [
    [{ provider: "entra" }, "sso-not-configured", NO_SSO],
    [{ completed: false }, "settings-not-stored", NOT_STORED],
  ])
    for (const call of [save, begin]) {
      const h = harness(options);
      assert.deepEqual(await answered(call(h, change)), {
        status: 409,
        code,
        message,
      });
      assert.equal(h.store.db.writes, 0);
    }
  const env = {
    ATLAS_AUTH_SSO_ISSUER: "https://idp.example.test",
  };
  for (const call of [save, begin]) {
    const h = harness({ env });
    const wrong = await answered(
      call(h, { issuer: "https://other.example.test" }),
    );
    assert.equal(wrong.status, 422);
    assert.equal(wrong.code, "validation-failed");
    assert.match(wrong.message, /ATLAS_AUTH_SSO_ISSUER/);
    assert.equal(h.store.db.writes, 0);
  }
  const untested = harness();
  assert.deepEqual(await answered(save(untested, { clientSecret: ROTATED })), {
    status: 422,
    code: "validation-failed",
    message: "Test sign-in with these settings before saving them.",
  });
  assert.equal(untested.store.db.writes, 0);
});

test("a store that fails stays a 503 that says nothing about why", async () => {
  const secret = 'relation "deployment_settings" does not exist';
  const h = harness();
  const started = await h.services.beginTest({
    actor: ADMIN,
    input: { sso: { clientSecret: ROTATED } },
  });
  h.store.db.failure = secret;
  for (const run of [
    () => h.services.read({ actor: ADMIN }),
    () => h.services.beginTest({ actor: ADMIN, input: { sso: {} } }),
    () =>
      h.services.save({ actor: ADMIN, input: { sso: {} }, requestId: "r1" }),
    () =>
      h.services.completeTest({
        path: SSO_CALLBACK_PATH,
        search: "?code=c&state=state-1",
        binding: started.binding,
      }),
  ]) {
    const got = await answered(run());
    assert.equal(got.status, 503);
    assert.ok(!got.message.includes("deployment_settings"), got.message);
    // The service hands on the store's own error, not what was behind it.
    await assert.rejects(
      run(),
      (error) =>
        error instanceof StoreError && error.code === "store-unavailable",
    );
  }
});

test("only the direct cause of a store error, of a named class, is handed back", () => {
  class Refused extends Error {}
  const refusal = new Refused("no");
  const worded = storeError(refusal, "callback");
  assert.equal(refusalBehind(worded, [Refused]), refusal);
  assert.equal(refusalBehind(worded, [TypeError]), worded);
  for (const other of [
    new Error("outer", { cause: refusal }),
    storeError(new Error("wrap", { cause: refusal }), "callback"),
    new StoreError("not-found"),
    refusal,
  ])
    assert.equal(refusalBehind(other, [Refused]), other);
});

/** A loopback server that runs only the callback; anything else is 404. */
async function serveCallback(t, services) {
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, "http://localhost").pathname;
    const handled = await signInSettingsCallback({
      req,
      res,
      path,
      requestId: "00000000-0000-4000-8000-0000000000f1",
      dependencies: { signInSettings: services },
      logger: () => {},
    });
    if (!handled) {
      res.writeHead(404, { "X-Next": "identity" });
      res.end();
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}`;
}

test("the test sign-in's callback: only with its cookie and state, spent once, then back to the page", async (t) => {
  const h = harness();
  const base = await serveCallback(t, h.services);
  const started = await h.services.beginTest({
    actor: ADMIN,
    input: { sso: { clientSecret: ROTATED } },
  });
  assert.equal(started.saml, false);
  assert.equal(
    h.probes.calls.begin[0].redirectUri,
    `${ORIGIN}${SSO_CALLBACK_PATH}`,
  );
  assert.match(
    signInProbeCookie(started.binding, false),
    /^__Host-atlas_sign_in_probe=[A-Za-z0-9_-]{43}; Path=\/; Max-Age=900; Secure; HttpOnly; SameSite=Lax$/,
  );
  // The pending test is sealed: neither the state nor the binding in clear.
  const probe = h.store.db.settings.get(SIGN_IN_TEST_KEYS.probe);
  assert.equal(probe.sealed, true);
  assert.ok(!probe.value.includes(started.binding));
  const callback = `${base}${SSO_CALLBACK_PATH}?code=c&state=state-1`;
  const cookie = `${SIGN_IN_PROBE_COOKIE}=${started.binding}`;
  // No cookie, another binding or another state: identity's, untouched.
  for (const [url, headers] of [
    [callback, {}],
    [callback, { Cookie: `${SIGN_IN_PROBE_COOKIE}=${"x".repeat(43)}` }],
    [`${base}${SSO_CALLBACK_PATH}?code=c&state=other`, { Cookie: cookie }],
  ]) {
    const response = await fetch(url, { headers, redirect: "manual" });
    assert.equal(response.headers.get("x-next"), "identity");
  }
  assert.equal(h.probes.calls.complete.length, 0);
  const done = await fetch(callback, {
    headers: { Cookie: cookie },
    redirect: "manual",
  });
  assert.equal(done.status, 303);
  assert.equal(done.headers.get("location"), SIGN_IN_TEST_RETURN_PATH);
  assert.equal(done.headers.get("cache-control"), "no-store");
  assert.match(
    done.headers.get("set-cookie"),
    /__Host-atlas_sign_in_probe=; .*Max-Age=0/,
  );
  assert.equal(h.probes.calls.complete.length, 1);
  assert.equal(
    h.probes.calls.complete[0].callbackUrl,
    `${ORIGIN}${SSO_CALLBACK_PATH}?code=c&state=state-1`,
  );
  // Spent: the same callback again is identity's.
  const replay = await fetch(callback, {
    headers: { Cookie: cookie },
    redirect: "manual",
  });
  assert.equal(replay.headers.get("x-next"), "identity");
  assert.equal(h.probes.calls.complete.length, 1);
  const view = await h.services.read({ actor: ADMIN });
  assert.deepEqual(view.signInTest, {
    kind: "success",
    message: "The test sign-in worked.",
    groups: "administrator",
  });
  // A SAML post with the cookie that no pending test matches: 400, and the
  // cookie is cleared so the next real sign-in goes to identity.
  const post = await fetch(`${base}${SAML_ACS_PATH}`, {
    method: "POST",
    headers: {
      Cookie: cookie,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "SAMLResponse=eA&RelayState=state-1",
    redirect: "manual",
  });
  assert.equal(post.status, 400);
  assert.match(post.headers.get("set-cookie"), /Max-Age=0; .*SameSite=None/);
  // Without the cookie a SAML post is identity's.
  const real = await fetch(`${base}${SAML_ACS_PATH}`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: "SAMLResponse=eA&RelayState=state-1",
    redirect: "manual",
  });
  assert.equal(real.headers.get("x-next"), "identity");
});

test("an expired pending test is refused and never reaches the provider", async () => {
  let now = Date.parse("2026-12-01T10:00:00Z");
  const h = harness({ clock: () => now });
  const started = await h.services.beginTest({
    actor: ADMIN,
    input: { sso: { clientSecret: ROTATED } },
  });
  now += 15 * 60 * 1000 + 1;
  const result = await h.services.completeTest({
    path: SSO_CALLBACK_PATH,
    search: "?code=c&state=state-1",
    binding: started.binding,
  });
  assert.equal(result, null);
  assert.equal(h.probes.calls.complete.length, 0);
  // Not spent by the refusal; still refused.
  assert.equal(h.store.db.settings.get(SIGN_IN_TEST_KEYS.probe).sealed, true);
});

test("two callbacks for one pending test at once: only the one that wins the swap reaches the provider", async () => {
  const h = harness();
  const started = await h.services.beginTest({
    actor: ADMIN,
    input: { sso: { clientSecret: ROTATED } },
  });
  const finish = () =>
    h.services.completeTest({
      path: SSO_CALLBACK_PATH,
      search: "?code=c&state=state-1",
      binding: started.binding,
    });
  const results = await Promise.all([finish(), finish()]);
  assert.equal(results.filter((r) => r === null).length, 1);
  assert.equal(results.filter((r) => r?.result?.kind === "success").length, 1);
  assert.equal(h.probes.calls.complete.length, 1);
});

test("a callback of the other protocol is not the pending test's: recorded as a failure, never sent to the provider", async () => {
  const h = harness();
  const started = await h.services.beginTest({
    actor: ADMIN,
    input: { sso: { clientSecret: ROTATED } },
  });
  // An OpenID Connect test answered by a SAML post with its state.
  const done = await h.services.completeTest({
    path: SAML_ACS_PATH,
    form: Buffer.from("SAMLResponse=eA&RelayState=state-1"),
    binding: started.binding,
  });
  assert.equal(done.result.kind, "failure");
  assert.match(done.result.message, /could not be finished/);
  assert.equal(h.probes.calls.complete.length, 0);
  const view = await h.services.read({ actor: ADMIN });
  assert.equal(view.signInTest.kind, "failure");
  // Spent: the matching callback afterwards is no longer the test's.
  assert.equal(
    await h.services.completeTest({
      path: SSO_CALLBACK_PATH,
      search: "?code=c&state=state-1",
      binding: started.binding,
    }),
    null,
  );
  assert.equal(h.probes.calls.complete.length, 0);
});

test("a SAML test: the binding cookie is SameSite=None, the provider's post finishes it and the page shows the result", async (t) => {
  const h = harness({ protocol: "saml" });
  const base = await serveCallback(t, h.services);
  const started = await h.services.beginTest({
    actor: ADMIN,
    input: { sso: { samlIdpEntityId: "https://idp.example.test/saml/v2" } },
  });
  assert.equal(started.saml, true);
  assert.equal(
    h.probes.calls.begin[0].redirectUri,
    `${ORIGIN}${SAML_ACS_PATH}`,
  );
  assert.match(
    signInProbeCookie(started.binding, started.saml),
    /^__Host-atlas_sign_in_probe=[A-Za-z0-9_-]{43}; Path=\/; Max-Age=900; Secure; HttpOnly; SameSite=None$/,
  );
  const post = await fetch(`${base}${SAML_ACS_PATH}`, {
    method: "POST",
    headers: {
      Cookie: `${SIGN_IN_PROBE_COOKIE}=${started.binding}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "SAMLResponse=eA&RelayState=state-1",
    redirect: "manual",
  });
  assert.equal(post.status, 303);
  assert.equal(post.headers.get("location"), SIGN_IN_TEST_RETURN_PATH);
  assert.match(
    post.headers.get("set-cookie"),
    /^__Host-atlas_sign_in_probe=; Path=\/; Max-Age=0; .*SameSite=None$/,
  );
  assert.equal(h.probes.calls.complete.length, 1);
  assert.equal(
    h.probes.calls.complete[0].extra.form,
    "SAMLResponse=eA&RelayState=state-1",
  );
  assert.equal(h.probes.calls.complete[0].state, "state-1");
  const view = await h.services.read({ actor: ADMIN });
  assert.deepEqual(view.signInTest, {
    kind: "success",
    message: "The test sign-in worked.",
    groups: "administrator",
  });
  // The tested entity ID saves now; the stored one was never changed by
  // the test.
  assert.equal(
    h.opened("sso.saml-idp-entity-id"),
    "https://idp.example.test/saml",
  );
  const saved = await h.services.save({
    actor: ADMIN,
    input: { sso: { samlIdpEntityId: "https://idp.example.test/saml/v2" } },
    requestId: "r1",
  });
  assert.deepEqual(saved.changed, ["sso.saml-idp-entity-id"]);
});

test("the Sign-in settings single sign-on test refuses a private-network issuer when the start says ATLAS_PROBE_PRIVATE_NETWORKS=deny (DG-64 S3a)", async (t) => {
  // The services' own connection tests, as composition builds them: only
  // setup.probePrivateNetworks reaches them. Sign-in settings has no email
  // test; its connection test is the single sign-on one. A literal address
  // needs no DNS.
  const reached = blockOutboundNetwork(t);
  const h = harness({ defaultProbes: true, probePrivateNetworks: "deny" });
  const begun = await h.services.beginTest({
    actor: ADMIN,
    input: { sso: { issuer: "https://10.0.0.5" } },
  });
  assert.equal(begun.authorizationUrl, undefined);
  assert.equal(begun.result.kind, "failure");
  assert.equal(begun.result.providerCode, "address-refused");
  assert.match(
    begun.result.message,
    /does not connect to the identity provider/,
  );
  assert.deepEqual(reached, []);
});
