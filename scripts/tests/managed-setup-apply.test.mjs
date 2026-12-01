import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import {
  ManagedConfigError,
  loadManagedConfig,
  organizationOverride,
} from "../../server/managed/config.mjs";
import { parseCursorKeyring } from "../../server/managed/cursors.mjs";
import {
  SETUP_READ_RETRY_MS,
  STORED_SETUP_ALLOWLIST,
  configWithStoredSetup,
  readStoredSetup,
  storedEnvironment,
} from "../../server/managed/setup-apply.mjs";
import { startupConfig } from "../../server/managed/start.mjs";
import {
  currentOrganization,
  setOrganizationOverride,
} from "../../server/managed/organization.mjs";
import { inviteEmail, shareEmail } from "../../server/managed/atlas-email.mjs";
import { createDeploymentSettingSeal } from "../../server/managed/token-seal.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";

// DG-401 slice C1: a completed setup's stored settings applied at start
// (owner decisions 2026-11-30): only keys on the setup allowlist, the
// environment always wins, a stored secret that cannot be opened stops the
// start in plain words, and without a completed setup nothing changes.
const keyringText = () => `k1:${randomBytes(32).toString("base64url")}`;
const TENANT = "11111111-2222-4333-8444-555555555555";
const SECRET = "entra~stored.secret";

/** A fake read transaction over `rows` (deployment_settings) and `state`. */
function fakeQuery({ completed = true, rows = [], missing = false } = {}) {
  const seen = [];
  const query = async (sql, values) => {
    seen.push({ sql, values });
    if (/setup_state/.test(sql)) {
      if (missing)
        throw Object.assign(new Error("no table"), { code: "42P01" });
      return { rows: [{ completed_at: completed ? new Date() : null }] };
    }
    return { rows: rows.filter((row) => values[0].includes(row.key)) };
  };
  return { query, seen };
}

const sealed = (keyring, key, value) => ({
  key,
  value: createDeploymentSettingSeal(parseCursorKeyring(keyring)).seal({
    key,
    value,
  }),
  sealed: true,
});

test("only allowlisted keys are filled, and an environment value always wins", () => {
  // Whatever a stored row maps to, it never sets the database, keyring,
  // pepper or any other key outside the setup allowlist.
  const hostile = () => ({
    ATLAS_DATABASE_URL: "postgres://elsewhere/db",
    ATLAS_CURSOR_KEYS: "k9:attacker",
    ATLAS_API_KEY_PEPPER: "pepper",
    ATLAS_AUTH_SECRET: "auth-secret",
    ATLAS_ENTRA_TENANT_ID: TENANT,
  });
  assert.deepEqual(storedEnvironment(new Map(), {}, { map: hostile }), {
    ATLAS_ENTRA_TENANT_ID: TENANT,
  });
  assert.ok(!STORED_SETUP_ALLOWLIST.includes("ATLAS_DATABASE_URL"));
  assert.ok(!STORED_SETUP_ALLOWLIST.includes("ATLAS_CURSOR_KEYS"));
  // The environment wins, also over the organization names.
  const stored = new Map([
    ["entra.tenant-id", TENANT],
    ["entra.nested-groups", "true"],
    ["mail.smtp-security", "tls"],
    ["organization.name", "Stored Org"],
    ["organization.short-name", "SO"],
  ]);
  assert.deepEqual(
    storedEnvironment(stored, {
      ATLAS_ENTRA_TENANT_ID: "99999999-2222-4333-8444-555555555555",
      ATLAS_ORGANIZATION_NAME: "Environment Org",
    }),
    {
      ATLAS_ENTRA_MEMBERSHIP_MODE: "transitive",
      ATLAS_MAIL_SMTP_TLS: "implicit",
      ATLAS_ORGANIZATION_SHORT_NAME: "SO",
    },
  );
  // A blank environment value is not set: the stored one fills it.
  assert.equal(
    storedEnvironment(stored, { ATLAS_ENTRA_TENANT_ID: "" })
      .ATLAS_ENTRA_TENANT_ID,
    TENANT,
  );
});

// DG-509: the wizard's email-and-password choice is applied at start like the
// other sign-in values; the environment's ATLAS_AUTH_EMAIL_PASSWORD wins, and
// unset or empty is on (true).
test("a stored email-and-password choice fills ATLAS_AUTH_EMAIL_PASSWORD at start; the environment wins", async () => {
  const keyring = keyringText();
  const env = {
    ATLAS_DATABASE_URL: "postgres://atlas@db.example.test/atlas",
    ATLAS_CURSOR_KEYS: keyring,
    ATLAS_AUTH_SECRET: "s".repeat(40),
    ATLAS_PUBLIC_ORIGIN: "https://atlas.example.test",
  };
  const rows = (choice) => [
    { key: "sign-in.provider", value: "better-auth", sealed: false },
    { key: "google.client-id", value: "google-client", sealed: false },
    sealed(keyring, "google.client-secret", "google-secret"),
    { key: "personal.email-password", value: choice, sealed: false },
  ];
  const start = (environment, choice) =>
    configWithStoredSetup(environment, {
      connect: async () => ({
        query: fakeQuery({ rows: rows(choice) }).query,
        close: async () => {},
      }),
    });
  const off = await start(env, "false");
  assert.equal(
    off.services.setup.environment.ATLAS_AUTH_EMAIL_PASSWORD,
    "false",
  );
  assert.equal(off.services.identity.emailPassword, false);
  const on = await start(env, "true");
  assert.equal(on.services.identity.emailPassword, true);
  const overridden = await start(
    { ...env, ATLAS_AUTH_EMAIL_PASSWORD: "true" },
    "false",
  );
  assert.equal(overridden.services.identity.emailPassword, true);
  assert.ok(STORED_SETUP_ALLOWLIST.includes("ATLAS_AUTH_EMAIL_PASSWORD"));
});

// DG-509: "off needs Google or single sign-on" is checked once the stored
// settings are in: the environment may say personal sign-in with email and
// password off while Google was saved only in the wizard. Without a
// completed setup the environment alone must still satisfy it.
test("email and password off in the environment with Google saved only by the wizard starts; without that setup it stops", async () => {
  const keyring = keyringText();
  const env = {
    ATLAS_DATABASE_URL: "postgres://atlas@db.example.test/atlas",
    ATLAS_CURSOR_KEYS: keyring,
    ATLAS_AUTH_SECRET: "s".repeat(40),
    ATLAS_PUBLIC_ORIGIN: "https://atlas.example.test",
    ATLAS_IDENTITY_PROVIDER: "better-auth",
    ATLAS_AUTH_EMAIL_PASSWORD: "false",
  };
  // Through the process's own entry point (start.mjs), which reaches
  // configWithStoredSetup only with a database configured.
  const start = (rows, options = {}) =>
    startupConfig(env, {
      connect: async () => ({
        query: fakeQuery({ rows, ...options }).query,
        close: async () => {},
      }),
    });
  const config = await start([
    { key: "google.client-id", value: "google-client", sealed: false },
    sealed(keyring, "google.client-secret", "google-secret"),
  ]);
  assert.equal(config.services.identity.emailPassword, false);
  assert.equal(config.services.identity.google.clientId, "google-client");
  await assert.rejects(
    start([], { completed: false }),
    (error) =>
      error instanceof ManagedConfigError &&
      /ATLAS_AUTH_EMAIL_PASSWORD is false, but neither sign-in with Google nor single sign-on/.test(
        error.message,
      ),
  );
  await assert.rejects(
    start([], { missing: true }),
    (error) => error instanceof ManagedConfigError,
  );
  // Without a database the environment alone decides, and it has no Google.
  const { ATLAS_DATABASE_URL: _url, ...noDatabase } = env;
  await assert.rejects(
    startupConfig(noDatabase),
    (error) =>
      error instanceof ManagedConfigError &&
      /neither sign-in with Google nor single sign-on/.test(error.message),
  );
});

test("without a completed setup or setup tables nothing is read or applied", async () => {
  const unmigrated = fakeQuery({ missing: true });
  assert.equal(
    await readStoredSetup(unmigrated.query, { keyring: null, env: {} }),
    null,
  );
  const open = fakeQuery({
    completed: false,
    rows: [{ key: "entra.tenant-id", value: TENANT, sealed: false }],
  });
  assert.equal(
    await readStoredSetup(open.query, { keyring: null, env: {} }),
    null,
  );
  assert.equal(open.seen.length, 1);
  // No database configured: no connection at all.
  let connected = false;
  const config = await configWithStoredSetup(
    { ATLAS_ORGANIZATION_NAME: "Env Org" },
    {
      connect: async () => {
        connected = true;
      },
    },
  );
  assert.equal(connected, false);
  assert.equal(organizationOverride(config).name, "Env Org");
});

test("a stored secret opens with the keyring that sealed it; a missing or other keyring stops the start, naming the key", async () => {
  const keyring = keyringText();
  const rows = [
    { key: "entra.tenant-id", value: TENANT, sealed: false },
    sealed(keyring, "entra.client-secret", SECRET),
  ];
  const stored = await readStoredSetup(fakeQuery({ rows }).query, {
    keyring,
    env: {},
  });
  assert.equal(stored.get("entra.client-secret"), SECRET);
  assert.equal(stored.get("entra.tenant-id"), TENANT);
  for (const [other, setting] of [
    [keyringText(), "ATLAS_ENTRA_CLIENT_SECRET"],
    [null, "ATLAS_CURSOR_KEYS"],
    ["not a keyring", "ATLAS_CURSOR_KEYS"],
  ])
    await assert.rejects(
      readStoredSetup(fakeQuery({ rows }).query, { keyring: other, env: {} }),
      (error) => {
        assert.ok(error instanceof ManagedConfigError);
        assert.equal(error.reason, "setup-secret-unopened");
        assert.equal(error.setting, setting);
        assert.match(error.message, /ATLAS_ENTRA_CLIENT_SECRET/);
        assert.ok(!error.message.includes(SECRET));
        return true;
      },
    );
  // An environment value for the key wins and needs no opening.
  const fixed = await readStoredSetup(fakeQuery({ rows }).query, {
    keyring: null,
    env: { ATLAS_ENTRA_CLIENT_SECRET: "from-environment" },
  });
  assert.equal(fixed.has("entra.client-secret"), false);
});

test("at start the stored values fill the configuration; an unreadable database or secret stops it, the connection always closed", async () => {
  const keyring = keyringText();
  const env = {
    ATLAS_DATABASE_URL: "postgres://atlas@db.example.test/atlas",
    ATLAS_CURSOR_KEYS: keyring,
  };
  const rows = [
    { key: "sign-in.provider", value: "entra", sealed: false },
    { key: "entra.tenant-id", value: TENANT, sealed: false },
    sealed(keyring, "entra.client-secret", SECRET),
    { key: "organization.name", value: "Stored <Org> & Co", sealed: false },
  ];
  let closed = 0;
  const connect = (query) => async (store) => {
    assert.equal(store.connectionString, env.ATLAS_DATABASE_URL);
    return {
      query,
      close: async () => {
        closed += 1;
      },
    };
  };
  const config = await configWithStoredSetup(env, {
    connect: connect(fakeQuery({ rows }).query),
  });
  assert.equal(closed, 1);
  const { services } = config;
  assert.equal(services.identityProvider, "entra");
  assert.equal(services.setup.environment.ATLAS_ENTRA_TENANT_ID, TENANT);
  assert.equal(services.identity.tenantId, TENANT);
  assert.equal(services.identity.clientSecret, SECRET);
  assert.equal(organizationOverride(config).name, "Stored <Org> & Co");
  // The secret never reaches a serialized configuration.
  assert.ok(!JSON.stringify(config).includes(SECRET));
  // DG-399 D7a: the keys a stored setting filled are named, never a value,
  // so the single sign-on settings page shows only the operator's own
  // environment keys as fixed.
  assert.deepEqual([...services.storedSetupKeys].sort(), [
    "ATLAS_ENTRA_CLIENT_SECRET",
    "ATLAS_ENTRA_TENANT_ID",
    "ATLAS_IDENTITY_PROVIDER",
    "ATLAS_ORGANIZATION_NAME",
  ]);
  assert.ok(!JSON.stringify(services.storedSetupKeys).includes(SECRET));
  // A database that cannot be read: no start, in plain words.
  for (const failing of [
    async () => {
      throw new Error("ECONNREFUSED");
    },
    connect(async () => {
      throw Object.assign(new Error("permission denied"), { code: "42501" });
    }),
  ])
    await assert.rejects(
      configWithStoredSetup(env, { connect: failing, retryFor: 0 }),
      (error) => {
        assert.ok(error instanceof ManagedConfigError);
        assert.equal(error.reason, "setup-unreadable");
        assert.equal(error.setting, "ATLAS_DATABASE_URL");
        assert.ok(!error.message.includes("permission denied"));
        return true;
      },
    );
  assert.equal(closed, 2);
  await assert.rejects(
    configWithStoredSetup(
      { ...env, ATLAS_CURSOR_KEYS: keyringText() },
      { connect: connect(fakeQuery({ rows }).query) },
    ),
    { reason: "setup-secret-unopened" },
  );
  assert.equal(closed, 3);
});

test("the server start reads the stored setup only with a database, and fails closed when it is unreachable", async () => {
  const plain = await startupConfig({ ATLAS_ORGANIZATION_NAME: "Env Org" });
  assert.equal(organizationOverride(plain).name, "Env Org");
  await assert.rejects(
    startupConfig(
      {
        ATLAS_DATABASE_URL: "postgres://atlas@127.0.0.1:1/atlas",
        ATLAS_DATABASE_TLS: "disable",
      },
      { retryFor: 0 },
    ),
    { reason: "setup-unreadable" },
  );
});

test("database settings that name no database start as before, at once, neither retried nor stopping the start", async () => {
  let slept = 0;
  const fast = {
    sleep: async () => {
      slept += 1;
    },
    now: (() => {
      let at = 0;
      return () => (at += 1_000);
    })(),
  };
  for (const env of [
    {
      ATLAS_DATABASE_URL: "postgres://atlas@db.example.test/atlas",
      ATLAS_DATABASE_TLS: "sometimes",
    },
    { ATLAS_DATABASE_POOL_MAX: "4" },
    { ATLAS_DATABASE_URL: "mysql://atlas@db.example.test/atlas" },
  ]) {
    const config = await startupConfig(env, fast);
    assert.deepEqual(
      config.services.store,
      loadManagedConfig(env).services.store,
    );
  }
  assert.equal(slept, 0);
  let tries = 0;
  const config = await configWithStoredSetup(
    { ATLAS_DATABASE_URL: "postgres://atlas@db.example.test/atlas" },
    {
      ...fast,
      connect: async () => {
        tries += 1;
        throw new StoreError("invalid-store-config");
      },
    },
  );
  assert.equal(tries, 1);
  assert.equal(slept, 0);
  assert.equal(
    config.services.setup.environment.ATLAS_ENTRA_TENANT_ID,
    undefined,
  );
});

test("an unreadable database is tried again for about 30 s before the start stops; an unopened secret is not", async () => {
  assert.equal(SETUP_READ_RETRY_MS, 30_000);
  const keyring = keyringText();
  const env = {
    ATLAS_DATABASE_URL: "postgres://atlas@db.example.test/atlas",
    ATLAS_CURSOR_KEYS: keyring,
  };
  const rows = [{ key: "entra.tenant-id", value: TENANT, sealed: false }];
  // A clock the pauses move forward.
  const clock = () => {
    let at = 0;
    const pauses = [];
    return {
      now: () => at,
      sleep: async (ms) => {
        pauses.push(ms);
        at += ms;
      },
      pauses,
    };
  };
  // A failover: the first two tries fail, the third reads the setup.
  let tries = 0;
  const recovering = clock();
  const config = await configWithStoredSetup(env, {
    ...recovering,
    connect: async () => {
      tries += 1;
      if (tries < 3) throw new Error("ECONNREFUSED");
      return { query: fakeQuery({ rows }).query, close: async () => {} };
    },
  });
  assert.equal(tries, 3);
  assert.equal(config.services.setup.environment.ATLAS_ENTRA_TENANT_ID, TENANT);
  assert.equal(recovering.pauses.length, 2);
  // Never readable: it stops once the window is spent, not before.
  tries = 0;
  const down = clock();
  await assert.rejects(
    configWithStoredSetup(env, {
      ...down,
      connect: async () => {
        tries += 1;
        throw new Error("ECONNREFUSED");
      },
    }),
    { reason: "setup-unreadable" },
  );
  const waited = down.pauses.reduce((sum, ms) => sum + ms, 0);
  assert.ok(
    waited <= SETUP_READ_RETRY_MS && waited >= SETUP_READ_RETRY_MS - 2_000,
    String(waited),
  );
  assert.equal(tries, down.pauses.length + 1);
  assert.ok(tries > 1);
  // A keyring that cannot open the stored secret is refused at once.
  tries = 0;
  const refused = clock();
  await assert.rejects(
    configWithStoredSetup(
      { ...env, ATLAS_CURSOR_KEYS: keyringText() },
      {
        ...refused,
        connect: async () => {
          tries += 1;
          return {
            query: fakeQuery({
              rows: [sealed(keyring, "entra.client-secret", SECRET)],
            }).query,
            close: async () => {},
          };
        },
      },
    ),
    { reason: "setup-secret-unopened" },
  );
  assert.equal(tries, 1);
  assert.deepEqual(refused.pauses, []);
});

test("the organization override is one line of plain text", async () => {
  const config = await configWithStoredSetup({
    ATLAS_ORGANIZATION_NAME: "Line one\r\nBcc: x@example.test",
    ATLAS_ORGANIZATION_SHORT_NAME: "‮  ",
  });
  assert.deepEqual(organizationOverride(config), {
    name: "Line one Bcc: x@example.test",
    shortName: null,
  });
  assert.deepEqual(organizationOverride(undefined), {
    name: null,
    shortName: null,
  });
});

test("a stored organization name reaches the emails escaped, and never adds a line to a subject", async (t) => {
  t.after(() => setOrganizationOverride());
  const config = await configWithStoredSetup({
    ATLAS_ORGANIZATION_NAME: 'Ada <b>Labs</b> & "Co"\r\nBcc: x@example.test',
  });
  setOrganizationOverride(organizationOverride(config));
  assert.equal(
    currentOrganization().name,
    'Ada <b>Labs</b> & "Co" Bcc: x@example.test',
  );
  const emails = [
    inviteEmail({ inviterName: "Gail", origin: "https://atlas.example.test" }),
    shareEmail({
      sharerName: "Gail",
      folderName: "Plans",
      role: "reader",
      place: "shared",
      origin: "https://atlas.example.test",
    }),
  ];
  for (const email of emails) {
    assert.ok(!/[\r\n]/.test(email.subject), email.subject);
    assert.ok(!email.html.includes("<b>Labs</b>"));
    assert.ok(!email.html.includes("Bcc: x@example.test\r"));
  }
  assert.ok(
    emails[0].html.includes(
      "your Ada &lt;b&gt;Labs&lt;/b&gt; &amp; &quot;Co&quot; Bcc: x@example.test account",
    ) ||
      emails[0].html.includes(
        'your Ada &lt;b&gt;Labs&lt;/b&gt; &amp; "Co" Bcc: x@example.test account',
      ),
  );
  // The name itself, even unchecked, is escaped where the email places it.
  setOrganizationOverride({ name: "A <i>\n& B" });
  const raw = inviteEmail({
    inviterName: "Gail",
    origin: "https://atlas.example.test",
  });
  assert.ok(!raw.html.includes("<i>"));
  assert.ok(raw.html.includes("A &lt;i&gt;"));
  // Unset again: the organization pack's name.
  setOrganizationOverride();
  assert.notEqual(currentOrganization().name, "A <i>\n& B");
});

// DG-399 D1: stored enterprise single sign-on applies at start; each
// environment key wins over the stored key of the same name only, and a
// combination neither would make alone stops the start (owner Q4).
const SSO_STORED_SECRET = "sso~stored.secret";
const ssoBase = (keyring) => ({
  ATLAS_DATABASE_URL: "postgres://atlas@db.example.test/atlas",
  ATLAS_CURSOR_KEYS: keyring,
  ATLAS_AUTH_SECRET: "s".repeat(40),
  ATLAS_PUBLIC_ORIGIN: "https://atlas.example.test",
});
const ssoRows = (keyring) => [
  { key: "sign-in.provider", value: "enterprise-sso", sealed: false },
  { key: "sso.protocol", value: "oidc", sealed: false },
  { key: "sso.issuer", value: "https://login.example.org", sealed: false },
  { key: "sso.client-id", value: "atlas-client", sealed: false },
  sealed(keyring, "sso.client-secret", SSO_STORED_SECRET),
  { key: "sso.admission-groups", value: "atlas-users", sealed: false },
  { key: "sso.admin-groups", value: "atlas-admins", sealed: false },
];
const ssoConnect = (rows) => async () => ({
  query: fakeQuery({ rows }).query,
  close: async () => {},
});

test("stored single sign-on fills its keys at start, and an environment key wins over the stored key of the same name", async () => {
  const opened = new Map([
    ["sign-in.provider", "enterprise-sso"],
    ["sso.protocol", "oidc"],
    ["sso.issuer", "https://login.example.org"],
    ["sso.client-id", "atlas-client"],
    ["sso.client-secret", SSO_STORED_SECRET],
    ["sso.admission-groups", "atlas-users"],
  ]);
  assert.deepEqual(
    storedEnvironment(opened, {
      ATLAS_AUTH_SSO_ISSUER: "https://idp.example.org",
    }),
    {
      ATLAS_IDENTITY_PROVIDER: "better-auth",
      ATLAS_AUTH_SSO_PROTOCOL: "oidc",
      ATLAS_AUTH_SSO_CLIENT_ID: "atlas-client",
      ATLAS_AUTH_SSO_CLIENT_SECRET: SSO_STORED_SECRET,
      ATLAS_AUTH_SSO_ADMISSION_GROUPS: "atlas-users",
    },
  );
  for (const name of [
    "ATLAS_AUTH_SSO_PROTOCOL",
    "ATLAS_AUTH_SSO_ISSUER",
    "ATLAS_AUTH_SSO_CLIENT_ID",
    "ATLAS_AUTH_SSO_CLIENT_SECRET",
    "ATLAS_AUTH_SSO_ADMISSION_GROUPS",
    "ATLAS_AUTH_SSO_ADMIN_GROUPS",
    "ATLAS_AUTH_SSO_GROUPS_CLAIM",
    "ATLAS_AUTH_SSO_SAML_ENTRY_POINT",
    "ATLAS_AUTH_SSO_SAML_IDP_CERT",
    "ATLAS_AUTH_SSO_SAML_IDP_ENTITY_ID",
  ])
    assert.ok(STORED_SETUP_ALLOWLIST.includes(name), name);

  const keyring = keyringText();
  const env = ssoBase(keyring);
  const config = await configWithStoredSetup(env, {
    connect: ssoConnect(ssoRows(keyring)),
  });
  assert.equal(config.services.identityProvider, "better-auth");
  assert.deepEqual(config.services.identity.sso, {
    issuer: "https://login.example.org",
    clientId: "atlas-client",
    clientSecret: SSO_STORED_SECRET,
    admissionGroups: ["atlas-users"],
    administratorGroups: ["atlas-admins"],
  });
  assert.ok(!JSON.stringify(config).includes(SSO_STORED_SECRET));

  const won = await configWithStoredSetup(
    {
      ...env,
      ATLAS_AUTH_SSO_ISSUER: "https://idp.example.org",
      ATLAS_AUTH_SSO_ADMISSION_GROUPS: "staff",
    },
    { connect: ssoConnect(ssoRows(keyring)) },
  );
  assert.equal(won.services.identity.sso.issuer, "https://idp.example.org");
  assert.deepEqual(won.services.identity.sso.admissionGroups, ["staff"]);
  assert.equal(won.services.identity.sso.clientId, "atlas-client");
});

test("an environment single sign-on protocol other than the stored one stops the start, naming the stored key, never a value", async () => {
  const keyring = keyringText();
  for (const [extra, named] of [
    [{ ATLAS_AUTH_SSO_PROTOCOL: "saml" }, "ATLAS_AUTH_SSO_ISSUER"],
    [
      { ATLAS_AUTH_SSO_SAML_ENTRY_POINT: "https://login.example.org/saml" },
      "ATLAS_AUTH_SSO_SAML_ENTRY_POINT",
    ],
  ])
    await assert.rejects(
      configWithStoredSetup(
        { ...ssoBase(keyring), ...extra },
        { connect: ssoConnect(ssoRows(keyring)) },
      ),
      (error) => {
        assert.ok(error instanceof ManagedConfigError, String(error));
        assert.equal(error.reason, "setup-stored-conflict");
        assert.match(error.message, new RegExp(named));
        assert.match(error.message, /Setup stored ATLAS_AUTH_SSO_/);
        assert.ok(!error.message.includes(SSO_STORED_SECRET));
        assert.ok(!error.message.includes("atlas-client"));
        return true;
      },
      named,
    );
});

test("a stored enterprise-sso without its single sign-on rows stops the start, naming ATLAS_AUTH_SSO_ISSUER, and is inert under an environment Entra", async () => {
  // Every single sign-on field came from the environment at save, and
  // those keys were removed later: the start must not run personal
  // sign-in in silence (review D1 round 1).
  const keyring = keyringText();
  const rows = [
    { key: "sign-in.provider", value: "enterprise-sso", sealed: false },
    { key: "sign-in.admission", value: "directory-groups", sealed: false },
  ];
  await assert.rejects(
    configWithStoredSetup(ssoBase(keyring), { connect: ssoConnect(rows) }),
    (error) => {
      assert.match(error.message, /^ATLAS_AUTH_SSO_ISSUER is not set\./);
      assert.ok(!error.message.includes("enterprise-sso"));
      assert.ok(!error.message.includes("directory-groups"));
      return true;
    },
  );
  // The stored protocol is the one named.
  await assert.rejects(
    configWithStoredSetup(ssoBase(keyring), {
      connect: ssoConnect([
        ...rows,
        { key: "sso.protocol", value: "saml", sealed: false },
      ]),
    }),
    { message: /^ATLAS_AUTH_SSO_SAML_ENTRY_POINT is not set\./ },
  );
  // An environment Entra wins over the stored kind; the filled protocol
  // key changes nothing there.
  const entra = await configWithStoredSetup(
    { ...ssoBase(keyring), ATLAS_IDENTITY_PROVIDER: "entra" },
    {
      connect: ssoConnect([
        ...rows,
        { key: "entra.tenant-id", value: TENANT, sealed: false },
        sealed(keyring, "entra.client-secret", SECRET),
      ]),
    },
  );
  assert.equal(entra.services.identityProvider, "entra");
  assert.equal(entra.services.identity.tenantId, TENANT);
  assert.equal(entra.services.identity.sso, undefined);
});
