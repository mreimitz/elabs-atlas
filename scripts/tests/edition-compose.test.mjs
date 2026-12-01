// The edition template's reference deploy target (DG-393 milestone 3, contract C4; the
// candidate and the backup, DG-402): edition-template/deploy/compose. Static checks only; the
// stack itself is run by hand (docs/edition-repository.md, "Step 3"), never by a unit test.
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
    "atlas-backup.service",
    "atlas-backup.timer",
    "backup.cron",
    "backup.sh",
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
    "candidate",
    "backup",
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
  // The candidate is the app on another image (the kit's EDITION_IMAGE): the same image key,
  // the same order after the migration and the grants, the same keys, the same readiness.
  assert.equal(services.candidate.image, services.atlas.image);
  assert.deepEqual(after("candidate"), after("atlas"));
  assert.deepEqual(services.candidate.environment, services.atlas.environment);
  assert.deepEqual(services.candidate.healthcheck, services.atlas.healthcheck);
  assert.deepEqual(services.candidate.volumes, services.atlas.volumes);
  assert.equal(services.candidate.restart, "no");
  // Neither starts with `up`: each needs its profile.
  assert.deepEqual(services.candidate.profiles, ["rollout"]);
  assert.deepEqual(services.backup.profiles, ["backup"]);
  for (const [name, service] of Object.entries(services))
    if (name !== "candidate" && name !== "backup")
      assert.equal(service.profiles, undefined, name);
  assert.equal(
    services.backup.image,
    "${ATLAS_OPS_IMAGE:?set ATLAS_OPS_IMAGE in .env}",
  );
  assert.deepEqual(services.backup.command, [
    "node",
    "scripts/backup-nightly.mjs",
  ]);
  assert.deepEqual(services.migrate.command, [
    "node",
    "scripts/migrate-managed.mjs",
  ]);
});

test("only the app is published, on 127.0.0.1; its health check is readiness, not liveness", () => {
  for (const [name, service] of Object.entries(services))
    if (name !== "atlas" && name !== "candidate")
      assert.equal(service.ports, undefined, name);
  assert.deepEqual(services.atlas.ports, [
    "127.0.0.1:${EDITION_PORT:?set EDITION_PORT in .env}:8080",
  ]);
  // The candidate on a port Docker picks, on 127.0.0.1 too.
  assert.deepEqual(services.candidate.ports, ["127.0.0.1::8080"]);
  const probe = services.atlas.healthcheck.test.join(" ");
  assert.match(probe, /\/health\/ready/);
  assert.doesNotMatch(probe, /\/health\/live/);
  for (const name of [
    "db-roles-init",
    "migrate",
    "db-grants",
    "render",
    "atlas",
    "candidate",
    "backup",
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
    "ATLAS_BACKUP_GIT_SSH_KEY",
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
    candidate: ["db", "render"],
    backup: ["backup", "db"],
  });
  assert.deepEqual(Object.keys(compose.networks).sort(), [
    "backup",
    "db",
    "render",
  ]);
  assert.equal(compose.networks.db.internal, true);
  // The backup pushes to its Git repository over SSH: its own network reaches out.
  assert.notEqual(compose.networks.backup?.internal, true);
  // The render service loads pages from ATLAS_PUBLIC_ORIGIN, through the proxy: it reaches out.
  assert.notEqual(compose.networks.render?.internal, true);
});

test("the backup job reads as atlas_backup over verified TLS, for Atlas's own sign-in tenant, and gets nothing of the app", () => {
  const env = services.backup.environment;
  assert.deepEqual(Object.keys(env).sort(), [
    "ATLAS_BACKUP_DATABASE_CA",
    "ATLAS_BACKUP_DATABASE_URL",
    "ATLAS_BACKUP_GIT_BRANCH",
    "ATLAS_BACKUP_GIT_KNOWN_HOSTS",
    "ATLAS_BACKUP_GIT_SSH_KEY",
    "ATLAS_BACKUP_GIT_URL",
    "ATLAS_BACKUP_TENANT_ID",
  ]);
  assert.equal(
    env.ATLAS_BACKUP_DATABASE_URL,
    "postgresql://atlas_backup:${ATLAS_DB_BACKUP_PASSWORD}@db:5432/atlas",
  );
  assert.equal(env.ATLAS_BACKUP_DATABASE_CA, "/run/atlas-tls/ca.crt");
  // The one tenant of Better Auth (server/managed/identity-config.mjs): the export reads it.
  const identity = readFileSync(
    join(root, "server/managed/identity-config.mjs"),
    "utf8",
  );
  assert.ok(identity.includes(`"${env.ATLAS_BACKUP_TENANT_ID}"`));
  assert.match(env.ATLAS_BACKUP_TENANT_ID, /^[0-9a-f-]{36}$/);
  // Read-only, with a writable /tmp for the export and the Git work tree.
  assert.ok(services.backup.tmpfs.some((mount) => mount.startsWith("/tmp:")));
  assert.equal(services.backup.restart, "no");
});

test("the backup runs daily at 02:00 UTC from the host: a systemd timer or a cron line, both running backup.sh", () => {
  const timer = text("atlas-backup.timer");
  assert.match(timer, /^OnCalendar=\*-\*-\* 02:00:00 UTC$/m);
  assert.match(timer, /^Persistent=true$/m);
  assert.match(timer, /^WantedBy=timers\.target$/m);
  const service = text("atlas-backup.service");
  assert.match(service, /^Type=oneshot$/m);
  assert.match(service, /^ExecStart=\S+\/deploy\/compose\/backup\.sh$/m);
  const cron = text("backup.cron")
    .split("\n")
    .filter((line) => line && !line.startsWith("#"));
  assert.equal(cron[0], "CRON_TZ=UTC");
  assert.match(cron[1], /^0 2 \* \* \* \S+\/deploy\/compose\/backup\.sh /);
  assert.equal(cron.length, 2);
  // The same hour as Atlas's own Azure backup job.
  assert.match(
    readFileSync(join(root, "infra/azure/main.bicep"), "utf8"),
    /backupSchedule\s+string\s*=\s*'0 2 \* \* \*'/,
  );
});

// DG-64 S3c: the development sign-in (server/managed/dev-identity.mjs, test identities and
// no password) loads only with its harness flag. The flag names are read from the module's
// source (importing it outside the harness throws), so a renamed flag fails here too.
const devIdentitySource = readFileSync(
  join(root, "server/managed/dev-identity.mjs"),
  "utf8",
);
const DEV_SIGN_IN_FLAGS = [
  ...devIdentitySource.matchAll(
    /^export const DEVELOPMENT_[A-Z_]+_FLAG = "([A-Z0-9_]+)";$/gm,
  ),
].map((m) => m[1]);
/** Every file of the kit's deploy folder, the entry and every target, as `[path, text]`. */
function deployFiles(dir = join(root, "edition-template/deploy")) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? deployFiles(join(dir, entry.name))
      : [[join(dir, entry.name), readFileSync(join(dir, entry.name), "utf8")]],
  );
}

test("DG-64: no development sign-in flag reaches the kit's app: not in any service's environment, not by env_file or an interpolated variable, and no deploy file names one", () => {
  assert.deepEqual(DEV_SIGN_IN_FLAGS, [
    "ATLAS_DEV_IDENTITY",
    "ATLAS_DEV_IDENTITY_CONTAINER",
  ]);
  const forbidden = (name) =>
    DEV_SIGN_IN_FLAGS.includes(name) || /^ATLAS_DEV_/.test(name);
  for (const [name, service] of Object.entries(services)) {
    // An env_file would hand the container every key of the file, a dev flag included.
    assert.equal(service.env_file, undefined, `${name} has no env_file`);
    const environment = Array.isArray(service.environment)
      ? Object.fromEntries(
          service.environment.map((line) => {
            const at = line.indexOf("=");
            return at < 0
              ? [line, null]
              : [line.slice(0, at), line.slice(at + 1)];
          }),
        )
      : (service.environment ?? {});
    for (const [key, value] of Object.entries(environment)) {
      assert.ok(!forbidden(key), `${name} sets ${key}`);
      for (const m of String(value ?? "").matchAll(/\$\{?([A-Z_][A-Z0-9_]*)/g))
        assert.ok(!forbidden(m[1]), `${name}'s ${key} reads ${m[1]}`);
    }
    // The development sign-in refuses to load in production; nothing may lift that.
    if (name === "atlas" || name === "candidate")
      assert.ok(
        environment.NODE_ENV === undefined ||
          environment.NODE_ENV === "production",
        `${name} keeps NODE_ENV=production`,
      );
  }
  assert.ok(
    interpolated.every((v) => !forbidden(v.key)),
    "compose.yaml interpolates no development flag",
  );
  assert.ok(Object.keys(example).every((key) => !forbidden(key)));
  // The edition image runs in production, so the module refuses even with a flag.
  assert.match(
    readFileSync(join(root, "edition-template/Dockerfile"), "utf8"),
    /^ENV NODE_ENV=production\b/m,
  );
  // The deploy files, and the image and the scripts that build, push and
  // smoke-test it: none names a development flag.
  const files = [
    ...deployFiles(),
    ...["Dockerfile", "build.sh", "push.sh", "smoke.sh"].map((name) => [
      `edition-template/${name}`,
      readFileSync(join(root, "edition-template", name), "utf8"),
    ]),
  ];
  assert.ok(files.length > 14, "the kit's deploy and image files were read");
  for (const [path, body] of files)
    assert.doesNotMatch(body, /ATLAS_DEV_/, `${path} names a development flag`);
});
