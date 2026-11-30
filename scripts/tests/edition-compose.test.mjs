// The edition template's reference deploy target (DG-393 milestone 3, contract C4):
// edition-template/deploy/compose. Static checks only; the stack itself is run by hand
// (docs/edition-repository.md, "Step 3"), never by a unit test.
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { parse } from "yaml";
import {
  API_KEY_ENVIRONMENT,
  BETTER_AUTH_GOOGLE_ENVIRONMENT,
  BETTER_AUTH_IDENTITY_ENVIRONMENT,
  CURSOR_ENVIRONMENT,
  IDENTITY_ENVIRONMENT,
  RENDER_SERVICE_ENVIRONMENT,
  STORE_ENVIRONMENT,
  loadManagedConfig,
} from "../../server/managed/config.mjs";
import { validateBetterAuthIdentityConfig } from "../../server/managed/identity-config.mjs";

const root = new URL("../../", import.meta.url).pathname;
const folder = join(root, "edition-template/deploy/compose");
const text = (name) => readFileSync(join(folder, name), "utf8");
// Merge keys (`<<: *job`) as Docker Compose applies them.
const compose = parse(text("compose.yaml"), { merge: true });
const services = compose.services;

/** env.example as `{key: value}`; comments and blank lines skipped. */
const example = Object.fromEntries(
  text("env.example")
    .split("\n")
    .filter((line) => line.trim() && !line.startsWith("#"))
    .map((line) => [
      line.slice(0, line.indexOf("=")),
      line.slice(line.indexOf("=") + 1),
    ]),
);

/** Every `${KEY}`, `${KEY:-default}` or `${KEY:?message}` in compose.yaml. */
const interpolated = [
  ...text("compose.yaml").matchAll(/\$\{([A-Z_][A-Z0-9_]*)(:?[-?][^}]*)?\}/g),
].map((m) => ({ key: m[1], rule: m[2] ?? "" }));

test("deploy/compose holds the C4 files, its deploy kit, and nothing of the fixture remains", () => {
  assert.deepEqual(readdirSync(folder).sort(), [
    ".gitignore",
    "compose.yaml",
    "deploy.sh",
    "env.example",
    "init-tls.sh",
    "settings.json",
  ]);
  // The fixture the template started from is gone entirely, its .dockerignore included.
  assert.ok(
    !existsSync(join(root, "scripts/tests/fixtures/edition-repository")),
  );
  assert.match(text(".gitignore"), /^\.env$/m);
});

test("the stack is the edition, atlas-ops, atlas-render and PostgreSQL, in order", () => {
  assert.deepEqual(Object.keys(services), [
    "tls",
    "db",
    "db-roles-init",
    "migrate",
    "db-grants",
    "render",
    "atlas",
  ]);
  assert.equal(services.db.image, "postgres:16");
  assert.equal(
    services.atlas.image,
    "${EDITION_IMAGE:?set EDITION_IMAGE in .env}",
  );
  for (const job of ["db-roles-init", "migrate", "db-grants"])
    assert.equal(
      services[job].image,
      "${ATLAS_OPS_IMAGE:?set ATLAS_OPS_IMAGE in .env}",
      job,
    );
  assert.equal(
    services.render.image,
    "${ATLAS_RENDER_IMAGE:?set ATLAS_RENDER_IMAGE in .env}",
  );
  const after = (name) =>
    Object.entries(services[name].depends_on ?? {}).map(
      ([dep, { condition }]) => `${dep}:${condition}`,
    );
  assert.deepEqual(after("db"), ["tls:service_completed_successfully"]);
  assert.deepEqual(after("db-roles-init"), ["db:service_healthy"]);
  assert.deepEqual(after("migrate"), [
    "db-roles-init:service_completed_successfully",
  ]);
  assert.deepEqual(after("db-grants"), [
    "migrate:service_completed_successfully",
  ]);
  assert.deepEqual(after("atlas"), [
    "db-grants:service_completed_successfully",
    "render:service_healthy",
  ]);
  assert.deepEqual(services.migrate.command, [
    "node",
    "scripts/migrate-managed.mjs",
  ]);
});

test("only the app is published, on 127.0.0.1; its health check is readiness, not liveness", () => {
  for (const [name, service] of Object.entries(services))
    if (name !== "atlas") assert.equal(service.ports, undefined, name);
  assert.deepEqual(services.atlas.ports, [
    "127.0.0.1:${EDITION_PORT:?set EDITION_PORT in .env}:8080",
  ]);
  const probe = services.atlas.healthcheck.test.join(" ");
  assert.match(probe, /\/health\/ready/);
  assert.doesNotMatch(probe, /\/health\/live/);
  for (const name of [
    "db-roles-init",
    "migrate",
    "db-grants",
    "render",
    "atlas",
  ]) {
    assert.equal(services[name].read_only, true, name);
    assert.deepEqual(services[name].cap_drop, ["ALL"], name);
    assert.deepEqual(
      services[name].security_opt,
      ["no-new-privileges:true"],
      name,
    );
  }
  assert.equal(services.tls.network_mode, "none");
});

test("every database connection verifies TLS against the stack's own CA", () => {
  const env = services.atlas.environment;
  assert.equal(env.ATLAS_DATABASE_TLS, "verify");
  assert.equal(env.NODE_EXTRA_CA_CERTS, "/run/atlas-tls/ca.crt");
  assert.match(
    env.ATLAS_DATABASE_URL,
    /^postgresql:\/\/atlas_runtime:\$\{ATLAS_DB_RUNTIME_PASSWORD\}@db:5432\/atlas$/,
  );
  assert.equal(
    services.migrate.environment.ATLAS_MIGRATION_DATABASE_CA,
    "/run/atlas-tls/ca.crt",
  );
  assert.equal(
    services["db-roles-init"].environment.ATLAS_DB_ADMIN_CA,
    "/run/atlas-tls/ca.crt",
  );
  assert.ok(services.db.command.includes("ssl=on"));
  assert.match(text("init-tls.sh"), /^hostssl all {2}all {2}0\.0\.0\.0\/0/m);
  assert.doesNotMatch(
    text("init-tls.sh"),
    /^host\s/m,
    "no plain network connection",
  );
});

// The keys the Better Auth kind shares with Entra (config.mjs IDENTITY_ENVIRONMENT); the
// Entra tenant, client, group, directory and Graph keys are refused beside this kind.
const SHARED_IDENTITY = [
  "ATLAS_PUBLIC_ORIGIN",
  "ATLAS_SESSION_ABSOLUTE_MS",
  "ATLAS_SESSION_IDLE_MS",
  "ATLAS_IDENTITY_EVIDENCE_MAX_AGE_MS",
  "ATLAS_LOGIN_ATTEMPT_TTL_MS",
];

test("the app gets every key the server needs for readiness, each required from .env", () => {
  const env = services.atlas.environment;
  const required = (value) => /^\$\{[A-Z_0-9]+:\?/.test(value);
  const optional = (key) => env[key] === "${" + key + ":-}";
  // Sign-in is the Better Auth kind: no cloud account (RS-35, the compose tier).
  assert.equal(env.ATLAS_IDENTITY_PROVIDER, "better-auth");
  // Its secret is required; its pool size is optional (empty: the adapter's default).
  const [secret, pool] = BETTER_AUTH_IDENTITY_ENVIRONMENT;
  assert.ok(required(env[secret]), `${secret} is required`);
  assert.ok(optional(pool), `${pool} is optional`);
  // Google: both keys reach the app, each optional; config.mjs refuses one alone.
  for (const key of Object.values(BETTER_AUTH_GOOGLE_ENVIRONMENT))
    assert.ok(optional(key), `${key} is optional`);
  for (const key of IDENTITY_ENVIRONMENT)
    if (SHARED_IDENTITY.includes(key)) {
      assert.ok(Object.hasOwn(env, key), `${key} reaches the app`);
      // ATLAS_PUBLIC_ORIGIN is required once, by the render service that shares it.
      if (key !== "ATLAS_PUBLIC_ORIGIN")
        assert.ok(required(env[key]), `${key} is required`);
    } else assert.ok(!Object.hasOwn(env, key), `${key} does not reach the app`);
  for (const key of Object.keys(env))
    assert.doesNotMatch(key, /^ATLAS_(ENTRA|GRAPH)_/, `${key} is Entra's`);
  assert.ok(
    interpolated.some(
      (v) => v.key === "ATLAS_PUBLIC_ORIGIN" && v.rule.startsWith(":?"),
    ),
  );
  assert.ok(required(env[CURSOR_ENVIRONMENT]), CURSOR_ENVIRONMENT);
  for (const key of [
    API_KEY_ENVIRONMENT,
    ...Object.values(RENDER_SERVICE_ENVIRONMENT),
  ])
    assert.ok(Object.hasOwn(env, key), key);
  // Every store key reaches the app: the URL as atlas_runtime, TLS verified, the pool optional.
  for (const key of STORE_ENVIRONMENT)
    assert.ok(Object.hasOwn(env, key), `${key} reaches the app`);
  assert.equal(env.ATLAS_DATABASE_TLS, "verify");
  assert.ok(optional("ATLAS_DATABASE_POOL_MAX"));
});

/** The app's environment, each `${KEY...}` replaced from `values`; a key left unset is dropped. */
function appEnvironment(values) {
  const env = {};
  for (const [name, raw] of Object.entries(services.atlas.environment)) {
    let unset = false;
    const value = String(raw).replace(
      /\$\{([A-Z_][A-Z0-9_]*)(:?[-?][^}]*)?\}/g,
      (_, key, rule = "") => {
        if (Object.hasOwn(values, key)) return values[key];
        if (rule.startsWith(":-")) return rule.slice(2);
        unset = true;
        return "";
      },
    );
    if (!unset) env[name] = value;
  }
  return env;
}

/** A filled-in .env: env.example's values, a generated value for each empty secret. */
function filledEnv() {
  const values = { ...example };
  for (const key of [
    "ATLAS_DB_RUNTIME_PASSWORD",
    "ATLAS_API_KEY_PEPPER",
    "ATLAS_RENDER_SERVICE_TOKEN",
    "ATLAS_AUTH_SECRET",
  ])
    values[key] = `${"a1".repeat(24)}`;
  values.ATLAS_CURSOR_KEYS = `k1:${"A".repeat(43)}`;
  return values;
}

/** The service inputs the server reads from the app's environment (non-enumerable). */
const serverInputs = (values) =>
  Object.getOwnPropertyDescriptor(
    loadManagedConfig(appEnvironment(values)),
    "services",
  ).value;

test("the app's required keys are the readiness keys plus exactly the named feature and deploy keys", () => {
  // Required anywhere in compose.yaml (a key the app shares, such as ATLAS_PUBLIC_ORIGIN, may
  // carry its `:?` in another service), and read by the app's service.
  const requiredAnywhere = new Set(
    interpolated.filter((v) => v.rule.startsWith(":?")).map((v) => v.key),
  );
  const readByApp = new Set(
    [...JSON.stringify(services.atlas).matchAll(/\$\{([A-Z_][A-Z0-9_]*)/g)].map(
      (m) => m[1],
    ),
  );
  const appRequired = [...readByApp]
    .filter((key) => requiredAnywhere.has(key))
    .sort();
  // /health/ready is 503 without one of these (store, policy, identity probes).
  const readiness = [
    "ATLAS_DB_RUNTIME_PASSWORD",
    CURSOR_ENVIRONMENT,
    "ATLAS_AUTH_SECRET",
    ...SHARED_IDENTITY,
  ];
  // Required by this target for features readiness never checks (config.mjs): personal API
  // keys and /mcp, and the render service, which does not start without its token.
  const features = [API_KEY_ENVIRONMENT, RENDER_SERVICE_ENVIRONMENT.token];
  // The image and the published port.
  const deploy = ["EDITION_IMAGE", "EDITION_PORT"];
  assert.deepEqual(appRequired, [...readiness, ...features, ...deploy].sort());
});

test("a filled-in .env passes the server's sign-in check, and fails it without each required key", () => {
  const filled = filledEnv();
  const inputs = serverInputs(filled);
  assert.equal(inputs.identityProvider, "better-auth");
  assert.equal(inputs.store.tls, "verify");
  assert.equal(typeof inputs.cursorKeys, "string");
  const identity = validateBetterAuthIdentityConfig(inputs.identity);
  assert.equal(identity.google, null, "email and password only");
  assert.equal(identity.origin, filled.ATLAS_PUBLIC_ORIGIN);
  // The app's `:?` keys, each read from .env.
  const appRequired = new Set(
    Object.values(services.atlas.environment).flatMap((value) =>
      [...String(value).matchAll(/\$\{([A-Z_][A-Z0-9_]*):\?/g)].map(
        (m) => m[1],
      ),
    ),
  );
  for (const key of ["ATLAS_AUTH_SECRET", ...SHARED_IDENTITY]) {
    if (key !== "ATLAS_PUBLIC_ORIGIN")
      assert.ok(appRequired.has(key), `${key} is required for the app`);
    const without = { ...filled };
    delete without[key];
    assert.throws(
      () => validateBetterAuthIdentityConfig(serverInputs(without).identity),
      { code: "identity-unavailable" },
      `without ${key} the sign-in check refuses`,
    );
  }
  // One Google key alone stops the server, naming the missing one.
  assert.throws(
    () => serverInputs({ ...filled, ATLAS_AUTH_GOOGLE_CLIENT_ID: "client" }),
    /ATLAS_AUTH_GOOGLE_CLIENT_SECRET is not set/,
  );
});

test("env.example lists every key compose.yaml reads, and values no secret", () => {
  for (const { key } of interpolated)
    assert.ok(Object.hasOwn(example, key), `${key} is in env.example`);
  // Nothing in env.example that compose.yaml does not read.
  const read = new Set(interpolated.map((v) => v.key));
  for (const key of Object.keys(example))
    assert.ok(read.has(key), `${key} is read`);
  for (const key of [
    "ATLAS_DB_ADMIN_PASSWORD",
    "ATLAS_DB_MIGRATOR_PASSWORD",
    "ATLAS_DB_RUNTIME_PASSWORD",
    "ATLAS_DB_BACKUP_PASSWORD",
    "ATLAS_CURSOR_KEYS",
    "ATLAS_API_KEY_PEPPER",
    "ATLAS_RENDER_SERVICE_TOKEN",
    "ATLAS_AUTH_SECRET",
    "ATLAS_AUTH_GOOGLE_CLIENT_SECRET",
  ])
    assert.equal(example[key], "", `${key} is named, never valued`);
  for (const key of ["EDITION_IMAGE", "ATLAS_OPS_IMAGE", "ATLAS_RENDER_IMAGE"])
    assert.match(
      example[key],
      /@sha256:<digest>$/,
      `${key} is pinned by digest`,
    );
});

test("settings.json holds no secret", () => {
  const settings = JSON.parse(text("settings.json"));
  assert.equal(settings.target, "compose");
  assert.doesNotMatch(
    JSON.stringify(Object.keys(settings)),
    /password|secret|token|pepper|key/i,
  );
});

test("settings.json repeats nothing .env sets: the project, port and origin live in .env only", () => {
  const settings = JSON.parse(text("settings.json"));
  assert.deepEqual(Object.keys(settings).sort(), ["$comment", "target"]);
  const values = new Set(Object.values(example).filter(Boolean));
  for (const [key, value] of Object.entries(settings))
    if (key !== "$comment")
      assert.ok(!values.has(String(value)), `${key} repeats env.example`);
  for (const key of [
    "COMPOSE_PROJECT_NAME",
    "EDITION_PORT",
    "ATLAS_PUBLIC_ORIGIN",
  ])
    assert.ok(example[key], `${key} is set in env.example`);
});

test("db-grants gets only the administrator login and the CA", () => {
  assert.deepEqual(Object.keys(services["db-grants"].environment).sort(), [
    "ATLAS_DB_ADMIN_CA",
    "ATLAS_DB_ADMIN_URL",
  ]);
  assert.equal(
    services["db-grants"].environment.ATLAS_DB_ADMIN_URL,
    services["db-roles-init"].environment.ATLAS_DB_ADMIN_URL,
  );
  assert.equal(
    services["db-grants"].environment.ATLAS_DB_ADMIN_CA,
    "/run/atlas-tls/ca.crt",
  );
});

test("each service joins only the networks it needs; the database network has no route out", () => {
  const joined = Object.fromEntries(
    Object.entries(services).map(([name, service]) => [
      name,
      service.network_mode ?? [...(service.networks ?? ["default"])].sort(),
    ]),
  );
  assert.deepEqual(joined, {
    tls: "none",
    db: ["db"],
    "db-roles-init": ["db"],
    migrate: ["db"],
    "db-grants": ["db"],
    render: ["render"],
    atlas: ["db", "render"],
  });
  assert.deepEqual(Object.keys(compose.networks).sort(), ["db", "render"]);
  assert.equal(compose.networks.db.internal, true);
  // The render service loads pages from ATLAS_PUBLIC_ORIGIN, through the proxy: it reaches out.
  assert.notEqual(compose.networks.render?.internal, true);
});
