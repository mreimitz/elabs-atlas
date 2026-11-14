import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  OPERATOR_EXPORT_LIMITS,
  createOperatorExportServices,
  exportDeadline,
  operatorExportTimeLimit,
} from "../../server/managed/operator-export-services.mjs";
import { REVOCATION_LIMITS } from "../../server/managed/identity-config.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import {
  EXPORT_TIME_LIMIT_MINUTES,
  mainExportCli,
  outOfTimeMessage,
  parseExportArgs,
} from "../export-managed.mjs";

// DG-270: an operator export stops as a whole after an overall time limit.
const actor = "22222222-2222-4222-8222-222222222222",
  folder = "11111111-1111-4111-8111-111111111111",
  tenant = "33333333-3333-4333-8333-333333333333";
const code = (c) => (e) => e.code === c;

test("the overall limit is 15 minutes, the eligibility re-check window", () => {
  assert.equal(OPERATOR_EXPORT_LIMITS.maxDurationMs, 15 * 60000);
  assert.equal(
    OPERATOR_EXPORT_LIMITS.maxDurationMs,
    REVOCATION_LIMITS.recheckWindowMs,
  );
  assert.equal(EXPORT_TIME_LIMIT_MINUTES, 15);
});

test("the export deadline fails once the time limit has passed", () => {
  let now = 5000;
  const check = exportDeadline({ timeLimitMs: 100, monotonic: () => now });
  now += 100;
  check();
  now += 1;
  assert.throws(check, code("deadline-exceeded"));
});

test("an operator may only shorten the time limit, never lengthen it", () => {
  const settings = {
    store: { read() {}, transaction() {} },
    tenantId: tenant,
  };
  for (const timeLimitMs of [
    OPERATOR_EXPORT_LIMITS.maxDurationMs + 1,
    3600000,
    0,
    -1,
    1.5,
    "1000",
    null,
    Infinity,
  ]) {
    assert.throws(
      () => operatorExportTimeLimit(timeLimitMs),
      code("invalid-input"),
      String(timeLimitMs),
    );
    assert.throws(
      () => createOperatorExportServices({ ...settings, timeLimitMs }),
      code("invalid-input"),
      String(timeLimitMs),
    );
  }
  assert.throws(
    () => createOperatorExportServices({ ...settings, monotonic: 1 }),
    code("invalid-input"),
  );
  assert.equal(operatorExportTimeLimit(1), 1);
  assert.equal(operatorExportTimeLimit(300000), 300000);
  assert.equal(
    operatorExportTimeLimit(OPERATOR_EXPORT_LIMITS.maxDurationMs),
    OPERATOR_EXPORT_LIMITS.maxDurationMs,
  );
  assert.equal(
    operatorExportTimeLimit(undefined),
    OPERATOR_EXPORT_LIMITS.maxDurationMs,
  );
  createOperatorExportServices({ ...settings, timeLimitMs: 1 });
  createOperatorExportServices(settings);
});

test("an export out of time opens no further transaction", async () => {
  let opened = 0,
    now = 0;
  const store = {
    read: async () => {
      opened++;
      throw new Error("must not read");
    },
    transaction: async () => {
      opened++;
      throw new Error("must not write");
    },
  };
  const services = createOperatorExportServices({
    store,
    tenantId: tenant,
    timeLimitMs: 1000,
    // The limit has passed by the time the first transaction would open.
    monotonic: () => {
      const t = now;
      now += 1001;
      return t;
    },
  });
  const request = {
    actor: { id: actor, tenantId: tenant },
    requestId: "r",
  };
  await assert.rejects(services.preview(request), code("deadline-exceeded"));
  now = 0;
  await assert.rejects(
    services.preview({ ...request, folderId: folder, includeHistory: true }),
    code("deadline-exceeded"),
  );
  now = 0;
  await assert.rejects(
    services.apply({
      ...request,
      expectedPlanDigest: `sha256:${"a".repeat(64)}`,
    }),
    code("deadline-exceeded"),
  );
  assert.equal(opened, 0);
});

test("the export command's --time-limit only shortens the limit", () => {
  const base = ["--actor", actor, "--out", "o"];
  assert.equal(parseExportArgs(base).timeLimitMinutes, null);
  assert.equal(
    parseExportArgs([...base, "--time-limit", "15"]).timeLimitMinutes,
    15,
  );
  assert.equal(
    parseExportArgs([...base, "--time-limit", "1"]).timeLimitMinutes,
    1,
  );
  for (const value of ["16", "60", "0", "1.5", "-1", "five", "015", "1e1"])
    assert.throws(
      () => parseExportArgs([...base, "--time-limit", value]),
      (e) =>
        e.code === "usage" &&
        /may only shorten .* 15 minutes, never lengthen it/.test(e.message),
      value,
    );
  assert.throws(
    () => parseExportArgs([...base, "--time-limit"]),
    code("usage"),
  );
  assert.throws(
    () => parseExportArgs([...base, "--time-limit", "5", "--time-limit", "5"]),
    code("usage"),
  );
});

test("the out-of-time message says how to export a smaller part", () => {
  const all = outOfTimeMessage({
    minutes: 15,
    folderId: null,
    includeHistory: false,
  });
  assert.match(all, /ran out of time/);
  assert.match(all, /15 minutes/);
  assert.match(
    all,
    /Nothing was recorded and no file or directory was written/,
  );
  assert.match(all, /--folder <folder uuid>/);
  assert.doesNotMatch(all, /--include-history/);
  const scoped = outOfTimeMessage({
    minutes: 1,
    folderId: folder,
    includeHistory: true,
  });
  assert.match(scoped, /1 minute,/);
  assert.match(scoped, /--folder <subfolder uuid>/);
  assert.match(scoped, /leave out --include-history/);
});

test("the export command out of time exits 1, says so and writes nothing", async () => {
  const dir = await mkdtemp(join(tmpdir(), "atlas-export-deadline-"));
  try {
    await writeFile(
      join(dir, "identity.json"),
      JSON.stringify({
        tenantId: tenant,
        clientId: "44444444-4444-4444-8444-444444444444",
        origin: "https://atlas.example.test",
        callbackUrl: "https://atlas.example.test/api/auth/callback",
        eligibilityGroupIds: ["55555555-5555-4555-8555-555555555555"],
        membershipMode: "direct",
        readinessObjectId: "66666666-6666-4666-8666-666666666666",
        absoluteSessionMs: 3600000,
        idleSessionMs: 1800000,
        evidenceMaxAgeMs: 300000,
        attemptTtlMs: 600000,
        networkTimeoutMs: 5000,
        maxGraphPages: 10,
        maxGraphResults: 1000,
        maxGraphResponseBytes: 1048576,
      }),
    );
    const env = {
      ATLAS_EXPORT_DATABASE_URL: "postgresql://atlas@db.example.test/atlas",
      ATLAS_EXPORT_IDENTITY_CONFIG: "identity.json",
      ATLAS_EXPORT_CLIENT_SECRET: "secret",
      ATLAS_EXPORT_SESSION_TOKEN: "token",
    };
    const configs = [];
    let closed = 0;
    const deps = {
      createStore: () => ({
        ready: async () => true,
        close: async () => void closed++,
      }),
      createIdentity: () => ({ authenticate: async () => ({ id: actor }) }),
      createOperatorExportServices(config) {
        configs.push(config);
        return {
          preview: async () => {
            throw new StoreError("deadline-exceeded");
          },
          apply: async () => {
            throw new StoreError("deadline-exceeded");
          },
        };
      },
    };
    const digest = `sha256:${"1".repeat(64)}`;
    const run = async (extra) => {
      const out = [],
        err = [];
      const exit = await mainExportCli({
        argv: ["--actor", actor, "--out", "out", ...extra],
        env,
        cwd: dir,
        deps,
        stdout: (t) => out.push(t),
        stderr: (t) => err.push(t),
      });
      return { exit, out: out.join("\n"), err: err.join("\n") };
    };
    for (const extra of [
      [],
      ["--include-history"],
      ["--apply", "--expect-plan", digest],
      ["--folder", folder, "--include-history", "--apply"],
    ]) {
      const args =
        extra.includes("--apply") && !extra.includes("--expect-plan")
          ? [...extra, "--expect-plan", digest]
          : extra;
      const result = await run(args);
      assert.equal(result.exit, 1, args.join(" "));
      assert.equal(result.out, "");
      assert.match(result.err, /ran out of time/);
      assert.match(result.err, /15 minutes/);
      assert.match(result.err, /--folder/);
      assert.equal(
        /--include-history/.test(result.err),
        args.includes("--include-history"),
      );
      // No output directory, not even an empty one.
      assert.deepEqual((await readdir(dir)).sort(), ["identity.json"]);
    }
    // The default limit is the service's own; --time-limit shortens it.
    assert.equal(
      configs.some((c) => "timeLimitMs" in c),
      false,
    );
    const shortened = await run(["--time-limit", "5"]);
    assert.equal(shortened.exit, 1);
    assert.match(shortened.err, /overall time limit of 5 minutes/);
    assert.equal(configs.at(-1).timeLimitMs, 300000);
    const json = await run(["--json"]);
    assert.equal(json.exit, 1);
    assert.deepEqual(JSON.parse(json.err), {
      export: "failed",
      code: "deadline-exceeded",
    });
    // A longer limit is a usage error before any database work.
    const before = configs.length;
    const longer = await run(["--time-limit", "30"]);
    assert.equal(longer.exit, 2);
    assert.match(longer.err, /never lengthen it/);
    assert.equal(configs.length, before);
    assert.equal(closed, 6);
    assert.deepEqual((await readdir(dir)).sort(), ["identity.json"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
