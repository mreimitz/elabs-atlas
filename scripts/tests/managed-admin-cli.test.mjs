// Operator bootstrap CLI (scripts/admin-managed.mjs): argument and environment
// rules, preview/apply flow, attribution and error codes with stub services.
// The PostgreSQL suite runs the CLI against a real database.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  AdminCliError,
  formatAdminReport,
  loadAdminEnvironment,
  parseAdminArgs,
  runAdminCli,
} from "../admin-managed.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { configInput } from "./helpers/identity-harness.mjs";

const ACTOR = "00000000-0000-4000-8000-0000000000a1";
const OBJECT = "00000000-0000-4000-8000-0000000000c1";
const DIGEST = `sha256:${"b".repeat(64)}`;
const base = [
  "--actor",
  ACTOR,
  "--object-id",
  OBJECT,
  "--grant",
  "--reason",
  "First administrator",
  "--ticket",
  "OPS-1",
];
const usage = (argv) =>
  assert.throws(
    () => parseAdminArgs(argv),
    (e) => e instanceof AdminCliError && e.code === "usage",
    JSON.stringify(argv),
  );

test("arguments: one action, lowercase IDs, reason and ticket, apply only with a digest", () => {
  assert.deepEqual(parseAdminArgs(base), {
    actorId: ACTOR,
    objectId: OBJECT,
    granted: true,
    reason: "First administrator",
    ticketReference: "OPS-1",
    expectPlan: null,
    apply: false,
    json: false,
  });
  const revoke = parseAdminArgs([
    ...base.filter((a) => a !== "--grant"),
    "--revoke",
    "--apply",
    "--expect-plan",
    DIGEST,
    "--json",
  ]);
  assert.equal(revoke.granted, false);
  assert.equal(revoke.apply, true);
  assert.equal(revoke.expectPlan, DIGEST);
  assert.equal(revoke.json, true);
  usage([...base, "--revoke"]);
  usage(base.filter((a) => a !== "--grant"));
  usage(base.map((a) => (a === OBJECT ? OBJECT.toUpperCase() : a)));
  usage(base.map((a) => (a === ACTOR ? "operator" : a)));
  usage(base.slice(0, -2));
  usage([...base, "--apply"]);
  usage([...base, "--expect-plan", DIGEST]);
  usage([...base, "--apply", "--expect-plan", "sha256:short"]);
  usage([...base, "--reason", "again"]);
  usage([...base, "--unknown"]);
  usage([...base, "positional"]);
  usage(["--actor"]);
});

test("environment: explicit database and the operator's own session, nothing ambient", () => {
  const env = {
    ATLAS_ADMIN_DATABASE_URL: "postgresql://u@db/atlas",
    ATLAS_ADMIN_IDENTITY_CONFIG: "identity.json",
    ATLAS_ADMIN_CLIENT_SECRET: "secret",
    ATLAS_ADMIN_SESSION_TOKEN: "token",
  };
  assert.equal(loadAdminEnvironment(env).tls, "verify");
  const inline = loadAdminEnvironment({
    ...env,
    ATLAS_ADMIN_IDENTITY_CONFIG: undefined,
    ATLAS_ADMIN_IDENTITY_CONFIG_JSON: '{"tenantId":"t"}',
  });
  assert.equal(inline.identityConfigPath, null);
  assert.equal(inline.identityConfigJson, '{"tenantId":"t"}');
  assert.equal(
    loadAdminEnvironment({ ...env, ATLAS_ADMIN_DATABASE_TLS: "disable" }).tls,
    "disable",
  );
  for (const [change, code] of [
    [{ ATLAS_ADMIN_DATABASE_URL: undefined }, "database-config-required"],
    [{ ATLAS_ADMIN_DATABASE_TLS: "off" }, "database-config-required"],
    [{ ATLAS_ADMIN_SESSION_TOKEN: undefined }, "identity-required"],
    [{ ATLAS_ADMIN_CLIENT_SECRET: "" }, "identity-required"],
    [{ ATLAS_ADMIN_IDENTITY_CONFIG: undefined }, "identity-required"],
    // Exactly one source of the identity settings.
    [{ ATLAS_ADMIN_IDENTITY_CONFIG_JSON: "{}" }, "identity-required"],
    [
      {
        ATLAS_ADMIN_IDENTITY_CONFIG: undefined,
        ATLAS_ADMIN_IDENTITY_CONFIG_JSON: " ".repeat(65537),
      },
      "identity-required",
    ],
  ])
    assert.throws(
      () => loadAdminEnvironment({ ...env, ...change }),
      (e) => e.code === code,
    );
});

async function harness(t, { actorId = ACTOR, ready = true, plan, apply } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-admin-cli-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { clientSecret: _secret, ...identity } = configInput;
  await writeFile(join(dir, "identity.json"), JSON.stringify(identity));
  const seen = { closed: 0, plan: [], apply: [], sessions: [] };
  const report = {
    planVersion: 1,
    action: "grant",
    effect: "grant",
    target: {
      subjectId: "00000000-0000-4000-8000-0000000000d1",
      objectId: OBJECT,
      displayName: "Erin",
      status: "active",
      eligibility: "eligible",
      administrator: { group: false, atlas: false },
      version: "1",
    },
    atlasAdministrators: { before: 0, after: 1 },
    administratorGroupConfigured: false,
    reason: "First administrator",
    ticketReference: "OPS-1",
  };
  const deps = {
    createStore: (config) => {
      seen.store = config;
      return {
        ready: async () => ready,
        close: async () => {
          seen.closed++;
        },
      };
    },
    createIdentity: ({ config }) => {
      seen.identityConfig = config;
      return {
        authenticate: async ({ sessionToken }) => {
          seen.sessions.push(sessionToken);
          return { id: actorId };
        },
      };
    },
    createAdminServices: (config) => {
      seen.services = config;
      return {
        operator: {
          plan: async (input) => {
            seen.plan.push(input);
            if (plan) return plan(input);
            return { plan: report, planDigest: DIGEST };
          },
          apply: async (input) => {
            seen.apply.push(input);
            if (apply) return apply(input);
            return { plan: report, planDigest: DIGEST, applied: true };
          },
        },
      };
    },
  };
  const env = {
    ATLAS_ADMIN_DATABASE_URL: "postgresql://u@127.0.0.1/atlas",
    ATLAS_ADMIN_DATABASE_TLS: "disable",
    ATLAS_ADMIN_IDENTITY_CONFIG: "identity.json",
    ATLAS_ADMIN_CLIENT_SECRET: "secret",
    ATLAS_ADMIN_SESSION_TOKEN: "operator-session",
  };
  return { dir, deps, env, seen, report };
}

test("preview writes nothing and prints the digest to apply; apply passes it and a server request ID", async (t) => {
  const h = await harness(t);
  const preview = await runAdminCli({
    argv: base,
    env: h.env,
    cwd: h.dir,
    deps: h.deps,
  });
  assert.deepEqual(preview, {
    mode: "preview",
    plan: h.report,
    planDigest: DIGEST,
  });
  assert.equal(h.seen.apply.length, 0);
  assert.equal(h.seen.closed, 1);
  assert.equal(h.seen.store.ssl, false);
  assert.deepEqual(h.seen.sessions, ["operator-session"]);
  assert.equal(h.seen.services.tenantId, configInput.tenantId);
  assert.deepEqual(h.seen.plan[0], {
    actor: { id: ACTOR },
    objectId: OBJECT,
    granted: true,
    reason: "First administrator",
    ticketReference: "OPS-1",
  });
  const text = formatAdminReport(preview);
  assert.match(text, /Plan digest: sha256:b{64}/);
  assert.match(text, /--apply --expect-plan sha256:b{64}/);
  assert.match(text, /Effective Atlas administrators: 0 before, 1 after/);
  const applied = await runAdminCli({
    argv: [...base, "--apply", "--expect-plan", DIGEST],
    env: h.env,
    cwd: h.dir,
    deps: h.deps,
  });
  assert.equal(applied.mode, "apply");
  assert.equal(applied.applied, true);
  assert.equal(h.seen.apply[0].expectedPlanDigest, DIGEST);
  assert.match(h.seen.apply[0].requestId, /^admin-[0-9a-f-]{36}$/);
  assert.match(formatAdminReport(applied), /Applied and audited\./);
  assert.equal(h.seen.closed, 2);
  // Removing the last administrator without a group is called out.
  assert.match(
    formatAdminReport({
      mode: "preview",
      planDigest: DIGEST,
      plan: {
        ...h.report,
        action: "revoke",
        effect: "revoke",
        atlasAdministrators: { before: 1, after: 0 },
      },
    }),
    /Warning: no Atlas administrator remains/,
  );
});

test("identity settings as a JSON value (the atlas-admin job) equal the file's", async (t) => {
  const h = await harness(t);
  await runAdminCli({ argv: base, env: h.env, cwd: h.dir, deps: h.deps });
  const fromFile = h.seen.identityConfig;
  const { clientSecret: _secret, ...identity } = configInput;
  const inline = {
    ...h.env,
    ATLAS_ADMIN_IDENTITY_CONFIG: undefined,
    ATLAS_ADMIN_IDENTITY_CONFIG_JSON: JSON.stringify(identity),
  };
  const preview = await runAdminCli({
    argv: base,
    env: inline,
    cwd: h.dir,
    deps: h.deps,
  });
  assert.equal(preview.mode, "preview");
  assert.deepEqual(h.seen.identityConfig, fromFile);
  for (const value of [
    "{",
    "[]",
    JSON.stringify({ ...identity, tenantId: "x" }),
  ])
    await assert.rejects(
      runAdminCli({
        argv: base,
        env: { ...inline, ATLAS_ADMIN_IDENTITY_CONFIG_JSON: value },
        cwd: h.dir,
        deps: h.deps,
      }),
      (e) => e.code === "identity-required",
    );
});

test("refusals: another operator's session, an unready schema and service errors map to fixed codes", async (t) => {
  const mismatch = await harness(t, {
    actorId: "00000000-0000-4000-8000-0000000000ff",
  });
  await assert.rejects(
    runAdminCli({
      argv: base,
      env: mismatch.env,
      cwd: mismatch.dir,
      deps: mismatch.deps,
    }),
    (e) => e.code === "actor-mismatch",
  );
  assert.equal(mismatch.seen.plan.length, 0);
  assert.equal(mismatch.seen.closed, 1);
  const unready = await harness(t, { ready: false });
  await assert.rejects(
    runAdminCli({
      argv: base,
      env: unready.env,
      cwd: unready.dir,
      deps: unready.deps,
    }),
    (e) => e.code === "store-not-ready",
  );
  for (const [error, code] of [
    [new StoreError("not-found"), "subject-unknown"],
    [new StoreError("conflict"), "target-ineligible"],
    [new StoreError("precondition-failed"), "plan-changed"],
    [new StoreError("invalid-input"), "input-invalid"],
    [new IdentityError("authentication-required"), "session-invalid"],
    [new IdentityError("session-read-only"), "session-read-only"],
    [new Error("boom"), "admin-failed"],
  ]) {
    const h = await harness(t, {
      plan: async () => {
        throw error;
      },
    });
    await assert.rejects(
      runAdminCli({ argv: base, env: h.env, cwd: h.dir, deps: h.deps }),
      (e) =>
        e instanceof AdminCliError &&
        e.code === code &&
        !/postgresql:|secret|operator-session/.test(e.message),
    );
    assert.equal(h.seen.closed, 1);
  }
  const broken = await harness(t);
  await writeFile(join(broken.dir, "identity.json"), "{not json");
  await assert.rejects(
    runAdminCli({
      argv: base,
      env: broken.env,
      cwd: broken.dir,
      deps: broken.deps,
    }),
    (e) => e.code === "identity-required",
  );
});
