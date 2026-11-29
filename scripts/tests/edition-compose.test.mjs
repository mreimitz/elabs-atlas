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
  CURSOR_ENVIRONMENT,
  IDENTITY_ENVIRONMENT,
  RENDER_SERVICE_ENVIRONMENT,
} from "../../server/managed/config.mjs";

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

test("deploy/compose holds the C4 files and nothing of the fixture remains", () => {
  assert.deepEqual(readdirSync(folder).sort(), [
    ".gitignore",
    "compose.yaml",
    "env.example",
    "init-tls.sh",
    "settings.json",
  ]);
  assert.ok(
    !existsSync(join(root, "scripts/tests/fixtures/edition-repository/deploy")),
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

test("the app gets every key the server needs for readiness, each required from .env", () => {
  const env = services.atlas.environment;
  const required = (value) => /^\$\{[A-Z_0-9]+:\?/.test(value);
  for (const key of [...IDENTITY_ENVIRONMENT, CURSOR_ENVIRONMENT]) {
    assert.ok(Object.hasOwn(env, key), `${key} reaches the app`);
    // ATLAS_PUBLIC_ORIGIN is required once, by the render service that shares it; an empty
    // ATLAS_ENTRA_DIRECTORY_ACCESS is the server's default, application.
    if (key === "ATLAS_ENTRA_DIRECTORY_ACCESS")
      assert.equal(env[key], "${ATLAS_ENTRA_DIRECTORY_ACCESS:-}");
    else if (key !== "ATLAS_PUBLIC_ORIGIN")
      assert.ok(required(env[key]), `${key} is required`);
  }
  assert.ok(
    interpolated.some(
      (v) => v.key === "ATLAS_PUBLIC_ORIGIN" && v.rule.startsWith(":?"),
    ),
  );
  for (const key of [
    API_KEY_ENVIRONMENT,
    ...Object.values(RENDER_SERVICE_ENVIRONMENT),
  ])
    assert.ok(Object.hasOwn(env, key), key);
  assert.ok(Object.hasOwn(env, "ATLAS_DATABASE_URL"));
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
    "ATLAS_ENTRA_CLIENT_SECRET",
  ])
    assert.equal(example[key], "", `${key} is named, never valued`);
  for (const key of ["EDITION_IMAGE", "ATLAS_OPS_IMAGE", "ATLAS_RENDER_IMAGE"])
    assert.match(
      example[key],
      /@sha256:<digest>$/,
      `${key} is pinned by digest`,
    );
});

test("settings.json holds names and addresses only", () => {
  const settings = JSON.parse(text("settings.json"));
  assert.equal(settings.target, "compose");
  assert.doesNotMatch(
    JSON.stringify(Object.keys(settings)),
    /password|secret|token|pepper|key/i,
  );
});
