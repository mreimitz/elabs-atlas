import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import {
  openConfiguration,
  repository,
  branch,
} from "../../infra/local/operations/config.mjs";
import { newer, checkRelease } from "../../infra/local/operations/github.mjs";
import { createOperationsService } from "../../infra/local/operations/server.mjs";
import { installRelease } from "../../infra/local/operations/update.mjs";

async function temporary(t) {
  const directory = await mkdtemp(join(tmpdir(), "atlas-operations-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}
test("credentials are authenticated encrypted, persisted atomically and cleared explicitly", async (t) => {
  const directory = await temporary(t);
  const key = randomBytes(32).toString("base64url");
  const config = await openConfiguration({ directory, key });
  await Promise.all([
    config.update("updates", { token: "private-secret" }),
    config.update("backup", { token: "other-secret" }),
  ]);
  const bytes = await readFile(join(directory, "configuration.enc"), "utf8");
  assert.ok(!bytes.includes("secret"));
  assert.ok(!bytes.includes("mreimitz"));
  const reopened = await openConfiguration({ directory, key });
  assert.equal(reopened.get().updates.token, "private-secret");
  assert.equal(reopened.get().backup.token, "other-secret");
  await assert.rejects(
    openConfiguration({
      directory,
      key: randomBytes(32).toString("base64url"),
    }),
    { code: "configuration-unreadable" },
  );
  await reopened.update("updates", { token: "" });
  assert.equal(reopened.get().updates.token, "");
});
test("repository, branch and version bounds refuse injection and downgrades", () => {
  for (const value of [
    "https://github.com/a/b",
    "a/b/../../root",
    "a/b.git",
    "-a/b",
  ])
    assert.throws(() => repository(value));
  for (const value of ["../main", "main.lock", "foo//bar", "main/"])
    assert.throws(() => branch(value));
  assert.equal(newer("v2.0.0", "v1.9.9"), true);
  assert.equal(newer("v1.0.0", "v1.0.0"), false);
  assert.equal(newer("v0.1.0", "v1.0.0"), false);
  assert.equal(newer("v1.0.0-rc.1", "local"), false);
  assert.equal(newer("v1.0.0", "unrecognised"), false);
});
test("release checks use fixed HTTPS host, no redirects, token header and stable releases", async () => {
  const result = await checkRelease(
    { repository: "owner/repo", token: "secret" },
    "v1.0.0",
    async (url, options) => {
      assert.equal(
        url,
        "https://api.github.com/repos/owner/repo/releases/latest",
      );
      assert.equal(options.redirect, "error");
      assert.equal(options.headers.Authorization, "Bearer secret");
      return new Response(
        JSON.stringify({ tag_name: "v1.1.0", prerelease: false, draft: false }),
      );
    },
  );
  assert.equal(result.availableVersion, "v1.1.0");
  await assert.rejects(
    checkRelease(
      { repository: "owner/repo" },
      "local",
      async () =>
        new Response(JSON.stringify({ tag_name: "v2.0.0", prerelease: true })),
    ),
    { code: "stable-release-invalid" },
  );
});
async function fixture(t, extra = {}) {
  const env = {
    ATLAS_OPERATIONS_TOKEN: randomBytes(32).toString("base64url"),
    ATLAS_OPERATIONS_KEY: randomBytes(32).toString("base64url"),
    ATLAS_OPERATIONS_STATE_DIR: await temporary(t),
  };
  const service = await createOperationsService({
    env,
    deps: {
      runningVersion: async () => "v1.0.0",
      checkRelease: async () => ({
        availableVersion: "v1.1.0",
        releaseUrl: "https://github.com/owner/repo/releases/tag/v1.1.0",
      }),
      ...extra.deps,
    },
    clock: extra.clock,
  });
  const server = createServer(service.handler);
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(async () => {
    await service.close();
    await new Promise((done) => server.close(done));
  });
  const request = (path, method = "GET", body, auth = true) =>
    fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(auth
          ? { Authorization: `Bearer ${env.ATLAS_OPERATIONS_TOKEN}` }
          : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  return { service, request, env };
}
test("operations authenticate every route, reject unknown fields, never return credentials", async (t) => {
  const { request } = await fixture(t);
  assert.equal(
    (await request("/v1/status", "GET", undefined, false)).status,
    401,
  );
  assert.equal((await request("/v1/status?anything=true")).status, 404);
  assert.equal(
    (
      await request("/v1/updates", "PUT", {
        repository: "owner/repo",
        command: "rm",
      })
    ).status,
    400,
  );
  const response = await request("/v1/updates", "PUT", {
    repository: "owner/repo",
    token: "secret_value",
  });
  assert.equal(response.status, 200);
  const text = await response.text();
  assert.ok(!text.includes("secret_value"));
  assert.equal(JSON.parse(text).updates.tokenConfigured, true);
  assert.equal(
    (await request("/v1/updates/install", "POST", { version: "v9.0.0" }))
      .status,
    409,
  );
});
test("automatic checks never install; install requires checked version and serializes all jobs", async (t) => {
  let now = 0,
    installs = 0,
    release;
  const blocked = new Promise((done) => {
    release = done;
  });
  const { service, request } = await fixture(t, {
    clock: () => now,
    deps: {
      installRelease: async () => {
        installs++;
        await blocked;
        return { currentVersion: "v1.1.0" };
      },
    },
  });
  await service.tick();
  await service.settled();
  assert.equal(installs, 0);
  assert.equal(service.status().updates.availableVersion, "v1.1.0");
  assert.equal(
    (await request("/v1/updates/install", "POST", { version: "v1.1.0" }))
      .status,
    202,
  );
  assert.equal((await request("/v1/updates/check", "POST", {})).status, 409);
  assert.equal(
    (await request("/v1/updates", "PUT", { repository: "other/repo" })).status,
    409,
  );
  release();
  await service.settled();
  assert.equal(service.status().updates.currentVersion, "v1.1.0");
  now = 25 * 60 * 60 * 1000;
  await service.tick();
  await service.settled();
  assert.equal(installs, 1);
});
test("failed background operations redact raw errors and persist terminal status", async (t) => {
  const { service, request, env } = await fixture(t, {
    deps: {
      checkRelease: async () => {
        throw new Error("Authorization private-secret");
      },
    },
  });
  assert.equal((await request("/v1/updates/check", "POST", {})).status, 202);
  await service.settled();
  assert.equal(service.status().updates.error, "operation-failed");
  assert.equal(
    JSON.parse(
      await readFile(
        join(env.ATLAS_OPERATIONS_STATE_DIR, "status.json"),
        "utf8",
      ),
    ).updates.state,
    "failed",
  );
});
test("installer pins commit, builds sequentially and restores previous app after failed health", async (t) => {
  const directory = await temporary(t);
  const commit = "a".repeat(40),
    image = `sha256:${"b".repeat(64)}`;
  const commands = [];
  let checks = 0;
  await assert.rejects(
    installRelease({
      config: { repository: "owner/repo", token: "private-secret" },
      version: "v1.1.0",
      env: {
        ATLAS_OPERATIONS_STATE_DIR: directory,
        ATLAS_OPERATIONS_KEY: randomBytes(32).toString("base64url"),
      },
      deps: {
        template: join(process.cwd(), "compose.yaml"),
        verifySource: async () => {},
        readReleaseSchema: async () => 13,
        runningVersion: async () => "v1.0.0",
        fetcher: async (url) =>
          new Response(
            JSON.stringify(
              url.includes("/commits/")
                ? { sha: commit }
                : { tag_name: "v1.1.0", draft: false, prerelease: false },
            ),
          ),
        run: async (command, args) => {
          commands.push([command, ...args]);
          if (args.includes("rev-parse")) return commit;
          if (args[0] === "ps") return "c".repeat(12);
          if (args[0] === "exec") return "13";
          if (args[0] === "inspect") return JSON.stringify([{ Image: image }]);
          return "";
        },
        verify: async (version) => {
          checks++;
          if (checks === 1) throw new Error("unhealthy");
          assert.equal(version, "v1.0.0");
        },
      },
    }),
    /unhealthy/,
  );
  assert.equal(checks, 2);
  assert.deepEqual(
    commands
      .filter((c) => c[1] === "build")
      .map((c) =>
        c.includes("--target") ? c[c.indexOf("--target") + 1] : "app",
      ),
    ["runtime", "ops", "app"],
  );
  assert.equal(commands.filter((c) => c.includes("up")).length, 2);
  assert.ok(!JSON.stringify(commands).includes("private-secret"));
  assert.ok(
    commands.some(
      (c) => c[0] === "git" && c.includes(commit) && c.includes("fetch"),
    ),
  );
});

test("nightly backup catches up, uses 02:00 UTC and never repeats the same due slot", async (t) => {
  let now = Date.parse("2026-10-08T01:00:00Z");
  let backups = 0;
  const { service, request } = await fixture(t, {
    clock: () => now,
    deps: {
      runGitHubBackup: async () => {
        backups++;
        return { lastCommit: "a".repeat(40) };
      },
    },
  });
  await service.tick();
  await service.settled();
  assert.equal(
    (
      await request("/v1/backup", "PUT", {
        repository: "owner/backup",
        branch: "main",
        token: "token_value",
        enabled: true,
      })
    ).status,
    200,
  );
  await service.tick();
  await service.settled();
  assert.equal(backups, 1);
  await service.tick();
  await service.settled();
  assert.equal(backups, 1);
  now = Date.parse("2026-10-08T02:00:01Z");
  await service.tick();
  await service.settled();
  assert.equal(backups, 2);
  await service.tick();
  await service.settled();
  assert.equal(backups, 2);
  now = Date.parse("2026-10-09T02:00:01Z");
  await service.tick();
  await service.settled(); // Release check is due first.
  await service.tick();
  await service.settled();
  assert.equal(backups, 3);
});

test("failed migration leaves previous app running without restart or data restore", async (t) => {
  const commit = "a".repeat(40),
    image = `sha256:${"b".repeat(64)}`;
  const commands = [];
  await assert.rejects(
    installRelease({
      config: { repository: "owner/repo" },
      version: "v1.1.0",
      env: {
        ATLAS_OPERATIONS_STATE_DIR: await temporary(t),
        ATLAS_OPERATIONS_KEY: randomBytes(32).toString("base64url"),
      },
      deps: {
        template: join(process.cwd(), "compose.yaml"),
        verifySource: async () => {},
        readReleaseSchema: async () => 13,
        runningVersion: async () => "v1.0.0",
        verify: async () => {},
        fetcher: async (url) =>
          new Response(
            JSON.stringify(
              url.includes("/commits/")
                ? { sha: commit }
                : { tag_name: "v1.1.0" },
            ),
          ),
        run: async (command, args) => {
          commands.push([command, ...args]);
          if (args.includes("rev-parse")) return commit;
          if (args[0] === "ps") return "c".repeat(12);
          if (args[0] === "exec") return "13";
          if (args[0] === "inspect") return JSON.stringify([{ Image: image }]);
          if (args.includes("migrate")) throw new Error("migration failed");
          return "";
        },
      },
    }),
    /migration failed/,
  );
  assert.equal(commands.filter((command) => command.includes("up")).length, 0);
  assert.ok(
    !commands.some(
      (command) => command.includes("down") || command.includes("volume"),
    ),
  );
});

test("accessible repositories without stable releases are a successful empty check", async () => {
  const result = await checkRelease(
    { repository: "owner/repo" },
    "local",
    async (url) =>
      new Response(JSON.stringify({}), {
        status: url.endsWith("/latest") ? 404 : 200,
      }),
  );
  assert.deepEqual(result, { availableVersion: null, releaseUrl: null });
  await assert.rejects(
    checkRelease(
      { repository: "owner/private" },
      "local",
      async () => new Response("{}", { status: 404 }),
    ),
    { code: "repository-or-release-not-found" },
  );
});

test("restart recovery finalizes healthy candidate, restores unhealthy candidate, and rejects tampering", async (t) => {
  const { saveRecovery, recoverInstallation, recoveryPath } =
    await import("../../infra/local/operations/recovery.mjs");
  const env = {
    ATLAS_OPERATIONS_STATE_DIR: await temporary(t),
    ATLAS_OPERATIONS_KEY: randomBytes(32).toString("base64url"),
  };
  const journal = {
    project: "elabs-local",
    version: "v1.1.0",
    commit: "a".repeat(40),
    previousVersion: "v1.0.0",
    previousCommit: "b".repeat(40),
    candidate: { name: "elabs-local" },
    previous: {
      name: "elabs-local",
      services: {
        atlas: { image: `sha256:${"c".repeat(64)}` },
        "db-grants": { image: `sha256:${"d".repeat(64)}` },
      },
    },
  };
  await saveRecovery(env, journal);
  const healthy = await recoverInstallation({
    env,
    run: async () => assert.fail("healthy candidate must not restart"),
    verify: async (version, commit) => {
      assert.equal(version, journal.version);
      assert.equal(commit, journal.commit);
    },
  });
  assert.equal(healthy.state, "succeeded");
  await assert.rejects(readFile(recoveryPath(env)), { code: "ENOENT" });
  await saveRecovery(env, journal);
  let checks = 0,
    runs = 0;
  const rolledBack = await recoverInstallation({
    env,
    run: async (command, args) => {
      runs++;
      assert.equal(command, "docker");
      assert.ok(["atlas", "db-grants"].includes(args.at(-1)));
      assert.ok(args.includes("--no-deps"));
    },
    verify: async (version) => {
      checks++;
      if (checks === 1) throw new Error("unhealthy");
      assert.equal(version, "v1.0.0");
    },
  });
  assert.equal(rolledBack.error, "update-interrupted-restored");
  assert.equal(runs, 2);
  await saveRecovery(env, journal);
  await assert.rejects(
    recoverInstallation({
      env,
      run: async () => {
        throw new Error("daemon unavailable");
      },
      verify: async () => {
        throw new Error("unhealthy");
      },
    }),
    { code: "update-rollback-failed" },
  );
  assert.ok((await readFile(recoveryPath(env), "utf8")).includes("mac"));
  const { writeFile } = await import("node:fs/promises");
  const corrupted = JSON.parse(await readFile(recoveryPath(env), "utf8"));
  corrupted.data = corrupted.data.replace("v1.1.0", "v9.9.9");
  await writeFile(recoveryPath(env), JSON.stringify(corrupted));
  await assert.rejects(
    recoverInstallation({
      env,
      run: async () => assert.fail(),
      verify: async () => assert.fail(),
    }),
    { code: "recovery-journal-invalid" },
  );
});

test("saving settings clears prior operation errors and changing backup destination clears its result", async (t) => {
  const { service, request } = await fixture(t, {
    deps: {
      checkRelease: async () => {
        throw Object.assign(new Error(), { code: "github-access-denied" });
      },
      runGitHubBackup: async () => ({ lastCommit: "a".repeat(40) }),
    },
  });
  await request("/v1/updates/check", "POST", {});
  await service.settled();
  assert.equal(service.status().updates.error, "github-access-denied");
  await request("/v1/updates", "PUT", {
    repository: "owner/new",
    token: "new_token",
  });
  assert.equal(service.status().updates.error, null);
  assert.equal(service.status().updates.state, "idle");
  assert.equal(service.status().updates.stage, null);
  await request("/v1/backup", "PUT", {
    repository: "owner/old",
    branch: "main",
    token: "new_token",
    enabled: true,
  });
  await request("/v1/backup/run", "POST", {});
  await service.settled();
  assert.equal(service.status().backup.lastCommit, "a".repeat(40));
  await request("/v1/backup", "PUT", {
    repository: "owner/new",
    branch: "main",
    enabled: true,
  });
  assert.equal(service.status().backup.lastCommit, null);
  assert.equal(service.status().backup.lastRunAt, null);
  assert.equal(service.status().backup.state, "idle");
});

test("automatic update refuses schema changes before building, migrating or replacing the app", async (t) => {
  const commit = "a".repeat(40),
    commands = [];
  await assert.rejects(
    installRelease({
      config: { repository: "owner/repo" },
      version: "v1.1.0",
      env: {
        ATLAS_OPERATIONS_STATE_DIR: await temporary(t),
        ATLAS_OPERATIONS_KEY: randomBytes(32).toString("base64url"),
      },
      deps: {
        runningVersion: async () => "v1.0.0",
        verifySource: async () => {},
        readReleaseSchema: async () => 14,
        fetcher: async (url) =>
          new Response(
            JSON.stringify(
              url.includes("/commits/")
                ? { sha: commit }
                : { tag_name: "v1.1.0" },
            ),
          ),
        run: async (command, args) => {
          commands.push([command, ...args]);
          if (args.includes("rev-parse")) return commit;
          if (args[0] === "ps") return "c".repeat(12);
          if (args[0] === "exec") return "13";
          return "";
        },
      },
    }),
    { code: "schema-change-needs-manual-update" },
  );
  assert.ok(
    !commands.some(
      (command) =>
        command.includes("build") ||
        command.includes("migrate") ||
        command.includes("up"),
    ),
  );
});

test("release schema inspection accepts only the import-free integer contract without executing it", async (t) => {
  const { readReleaseSchema } =
    await import("../../infra/local/operations/update.mjs");
  const { mkdir, writeFile } = await import("node:fs/promises");
  const root = await temporary(t);
  await mkdir(join(root, "server/managed"), { recursive: true });
  const file = join(root, "server/managed/schema-version.mjs");
  await writeFile(
    file,
    "/** schema contract */\nexport const SUPPORTED_SCHEMA_VERSION = 13;\n",
  );
  assert.equal(await readReleaseSchema(root), 13);
  await writeFile(
    file,
    'export const SUPPORTED_SCHEMA_VERSION = (()=>{throw Error("must not execute");})();',
  );
  await assert.rejects(readReleaseSchema(root), {
    code: "release-schema-invalid",
  });
});

test("first unversioned install restores local metadata and prior grants before restoring app", async (t) => {
  const directory = await temporary(t),
    commit = "a".repeat(40),
    image = `sha256:${"b".repeat(64)}`;
  const env = {
    ATLAS_OPERATIONS_STATE_DIR: directory,
    ATLAS_OPERATIONS_KEY: randomBytes(32).toString("base64url"),
  };
  const order = [];
  let checks = 0;
  await assert.rejects(
    installRelease({
      config: { repository: "owner/repo" },
      version: "v1.1.0",
      env,
      deps: {
        template: join(process.cwd(), "compose.yaml"),
        verifySource: async () => {},
        readReleaseSchema: async () => 13,
        runningVersion: async () => null,
        fetcher: async (url) =>
          new Response(
            JSON.stringify(
              url.includes("/commits/")
                ? { sha: commit }
                : { tag_name: "v1.1.0" },
            ),
          ),
        run: async (command, args) => {
          if (args.includes("rev-parse")) return commit;
          if (args[0] === "ps") return "c".repeat(12);
          if (args[0] === "exec") return "13";
          if (args[0] === "inspect") return JSON.stringify([{ Image: image }]);
          if (args[0] === "compose") {
            const file = args[args.indexOf("--file") + 1];
            const definition = JSON.parse(await readFile(file, "utf8"));
            if (args.includes("run")) {
              assert.ok(
                await readFile(join(directory, "update-recovery.json"), "utf8"),
                "journal predates setup",
              );
              order.push(
                definition.services["db-grants"].image === image
                  ? "previous-grants"
                  : args.at(-1),
              );
            }
            if (args.includes("up")) {
              order.push(
                definition.services.atlas.image === image
                  ? "previous-app"
                  : "candidate-app",
              );
              if (definition.services.atlas.image === image)
                assert.equal(
                  definition.services.atlas.environment.ATLAS_RELEASE_VERSION,
                  "local",
                );
            }
          }
          return "";
        },
        verify: async (version) => {
          checks++;
          if (checks === 1) throw new Error("unhealthy candidate");
          assert.equal(version, "local");
        },
      },
    }),
    /unhealthy candidate/,
  );
  assert.deepEqual(order, [
    "db-roles-init",
    "migrate",
    "db-grants",
    "candidate-app",
    "previous-grants",
    "previous-app",
  ]);
  await assert.rejects(readFile(join(directory, "update-recovery.json")), {
    code: "ENOENT",
  });
});

test("later updates restore the last installed grants image instead of an obsolete bootstrap job", async (t) => {
  const { writeFile } = await import("node:fs/promises");
  const directory = await temporary(t),
    commit = "a".repeat(40),
    appImage = `sha256:${"b".repeat(64)}`,
    opsImage = `sha256:${"d".repeat(64)}`;
  const appTag = "elabs-local-release-cccccccccccc-app:local",
    opsTag = "elabs-local-release-cccccccccccc-ops:local";
  await writeFile(
    join(directory, "installed-compose.json"),
    JSON.stringify({
      services: { atlas: { image: appTag }, "db-grants": { image: opsTag } },
    }),
  );
  let restored = false;
  await assert.rejects(
    installRelease({
      config: { repository: "owner/repo" },
      version: "v1.2.0",
      env: {
        ATLAS_OPERATIONS_STATE_DIR: directory,
        ATLAS_OPERATIONS_KEY: randomBytes(32).toString("base64url"),
      },
      deps: {
        template: join(process.cwd(), "compose.yaml"),
        verifySource: async () => {},
        readReleaseSchema: async () => 13,
        runningVersion: async () => "v1.1.0",
        verify: async () => {},
        fetcher: async (url) =>
          new Response(
            JSON.stringify(
              url.includes("/commits/")
                ? { sha: commit }
                : { tag_name: "v1.2.0" },
            ),
          ),
        run: async (command, args) => {
          if (args.includes("rev-parse")) return commit;
          if (args[0] === "ps") {
            assert.ok(
              !args.includes("--all"),
              "must not reuse obsolete bootstrap grants",
            );
            return "c".repeat(12);
          }
          if (args[0] === "exec") return "13";
          if (args[0] === "inspect")
            return JSON.stringify([{ Image: appImage }]);
          if (args[0] === "image")
            return args[2] === appTag ? appImage : opsImage;
          if (args.includes("migrate")) throw new Error("setup failed");
          if (args[0] === "compose" && args.at(-1) === "db-grants") {
            const definition = JSON.parse(
              await readFile(args[args.indexOf("--file") + 1], "utf8"),
            );
            assert.equal(definition.services["db-grants"].image, opsImage);
            restored = true;
          }
          return "";
        },
      },
    }),
    /setup failed/,
  );
  assert.equal(restored, true);
});
