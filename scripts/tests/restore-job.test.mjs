import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  BACKUP_FORMAT,
  BACKUP_FORMAT_VERSION,
  BACKUP_MANIFEST_NAME,
} from "../../server/managed/backup-export-services.mjs";
import {
  loadRestoreJobEnvironment,
  parseRestoreJobArgs,
  formatRestoreJobReport,
  runRestoreJob,
} from "../restore-job.mjs";
import { readVerifiedBackup } from "../restore-managed.mjs";

/**
 * DG-80: the Azure restore job's command. It fetches one exact backup commit
 * with the read-only deploy key, runs the restore on that checkout and
 * removes the key and the checkout in every case.
 */

const A = "00000000-0000-4000-8000-00000000000a";
const T = "00000000-0000-4000-8000-0000000000aa";
const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const KEY =
  "-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n-----END OPENSSH PRIVATE KEY-----\n";
const code = (expected) => (error) => {
  assert.equal(error.code, expected);
  return true;
};
let hasGit = true;
try {
  execFileSync("git", ["--version"], { stdio: "ignore" });
} catch {
  hasGit = false;
}

test("arguments: a full commit ID, the restore's own checks, no --backup or --json", () => {
  const ok = parseRestoreJobArgs(["--commit", COMMIT, "--actor", A, "--all"]);
  assert.equal(ok.commit, COMMIT);
  assert.deepEqual(ok.restoreArgs, ["--actor", A, "--all"]);
  for (const argv of [
    ["--actor", A, "--all"],
    ["--commit", COMMIT.slice(0, 12), "--actor", A, "--all"],
    ["--commit", COMMIT.toUpperCase(), "--actor", A, "--all"],
    ["--commit", "main", "--actor", A, "--all"],
    ["--commit", COMMIT, "--commit", COMMIT, "--actor", A, "--all"],
    ["--commit", COMMIT, "--actor", A, "--all", "--backup", "/tmp/x"],
    ["--commit", COMMIT, "--actor", A, "--all", "--json"],
    // The restore's own rules: a selection, --apply only with --expect-plan.
    ["--commit", COMMIT, "--actor", A],
    ["--commit", COMMIT, "--actor", A, "--all", "--apply"],
  ])
    assert.throws(
      () => parseRestoreJobArgs(argv),
      code("usage"),
      argv.join(" "),
    );
});

test("arguments: --test needs a commit, --record-database-test takes none", () => {
  const base = ["--commit", COMMIT, "--actor", A, "--all"];
  assert.equal(parseRestoreJobArgs(base).test, undefined);
  const tested = parseRestoreJobArgs([...base, "--test"]);
  assert.equal(tested.test, true);
  assert.deepEqual(tested.restoreArgs, ["--actor", A, "--all", "--test"]);
  const record = ["--actor", A, "--record-database-test", "passed"];
  assert.deepEqual(parseRestoreJobArgs(record), {
    commit: null,
    restoreArgs: record,
  });
  for (const argv of [
    ["--actor", A, "--all", "--test"],
    [...base, "--test", "--apply", "--expect-plan", `sha256:${"a".repeat(64)}`],
    ["--commit", COMMIT, ...record],
    [...record, "--all"],
    ["--actor", A, "--record-database-test", "perhaps"],
  ])
    assert.throws(
      () => parseRestoreJobArgs(argv),
      code("usage"),
      argv.join(" "),
    );
});

test("a recorded database test needs no git setting and starts no git", async () => {
  const argv = ["--actor", A, "--record-database-test", "failed"];
  const calls = [];
  await runRestoreJob({
    argv,
    env: { ATLAS_RESTORE_SESSION_TOKEN: "t", ATLAS_BACKUP_GIT_SSH_KEY: KEY },
    deps: {
      createGitRunner: () => assert.fail("no git"),
      runRestore: async (input) => void calls.push(input),
    },
  });
  assert.deepEqual(calls, [
    { argv, env: { ATLAS_RESTORE_SESSION_TOKEN: "t" } },
  ]);
});

test("environment: the read-only key is required and the push key is never read", () => {
  const url = "git@github.com:example/atlas-backup.git";
  assert.equal(
    loadRestoreJobEnvironment({
      ATLAS_RESTORE_GIT_URL: url,
      ATLAS_RESTORE_GIT_SSH_KEY: KEY,
    }).sshKey,
    KEY,
  );
  // The nightly job's push key never stands in for the read-only key.
  assert.throws(
    () =>
      loadRestoreJobEnvironment({
        ATLAS_RESTORE_GIT_URL: url,
        ATLAS_BACKUP_GIT_SSH_KEY: KEY,
      }),
    (error) => {
      assert.equal(error.code, "git-read-key-required");
      assert.match(error.message, /atlas-backup-git-read-key/);
      return true;
    },
  );
  assert.throws(
    () => loadRestoreJobEnvironment({ ATLAS_BACKUP_GIT_URL: url }),
    code("git-url-required"),
  );
  assert.throws(
    () =>
      loadRestoreJobEnvironment({
        ATLAS_RESTORE_GIT_URL: "https://github.com/example/atlas-backup.git",
        ATLAS_RESTORE_GIT_SSH_KEY: KEY,
      }),
    code("git-url-invalid"),
  );
  assert.throws(
    () =>
      loadRestoreJobEnvironment({
        ATLAS_RESTORE_GIT_URL: url,
        ATLAS_RESTORE_GIT_SSH_KEY: "not a key",
      }),
    code("git-key-invalid"),
  );
  // file:// only through the test option.
  assert.throws(
    () =>
      loadRestoreJobEnvironment({ ATLAS_RESTORE_GIT_URL: "file:///tmp/b.git" }),
    code("git-url-invalid"),
  );
  // Statically: the job's source never names the push key's variable.
  const source = readFileSync(
    new URL("../restore-job.mjs", import.meta.url),
    "utf8",
  );
  assert.equal(source.includes("ATLAS_BACKUP_GIT_SSH_KEY"), false);
});

const git = (cwd, ...args) =>
  execFileSync("git", ["-c", "init.defaultBranch=main", ...args], {
    cwd,
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      HOME: cwd,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "t",
      GIT_AUTHOR_EMAIL: "t@example.invalid",
      GIT_COMMITTER_NAME: "t",
      GIT_COMMITTER_EMAIL: "t@example.invalid",
    },
  }).trim();
const sha = (bytes) =>
  `sha256:${createHash("sha256").update(bytes).digest("hex")}`;

test(
  "the job restores exactly the named commit and removes its checkout",
  { skip: !hasGit },
  async () => {
    const base = await realpath(await mkdtemp(join(tmpdir(), "atlas-rjob-")));
    try {
      const remote = join(base, "remote.git"),
        seed = join(base, "seed"),
        work = join(base, "tmp");
      await mkdir(work, { mode: 0o700 });
      git(base, "init", "--quiet", "--bare", remote);
      git(base, "init", "--quiet", seed);
      // Two backup commits; the job must restore the older one.
      const commitBackup = async (text) => {
        const bytes = Buffer.from(text);
        await mkdir(join(seed, "team"), { recursive: true });
        await writeFile(join(seed, "team", "a.yaml"), bytes);
        await writeFile(
          join(seed, BACKUP_MANIFEST_NAME),
          JSON.stringify({
            format: BACKUP_FORMAT,
            formatVersion: BACKUP_FORMAT_VERSION,
            tenantId: T,
            items: [
              {
                documentId: A,
                path: "team/a.yaml",
                contentHash: sha(bytes),
                byteLength: bytes.byteLength,
              },
            ],
          }),
        );
        git(seed, "add", "-A");
        git(seed, "commit", "--quiet", "-m", "backup");
        return git(seed, "rev-parse", "HEAD");
      };
      const older = await commitBackup("title: older\r\n");
      await commitBackup("title: newer\n");
      git(seed, "push", "--quiet", remote, "main");

      const env = {
        ATLAS_RESTORE_GIT_URL: `file://${remote}`,
        ATLAS_RESTORE_DATABASE_URL: "postgres://x",
        ATLAS_RESTORE_IDENTITY_CONFIG_JSON: "{}",
        ATLAS_RESTORE_CLIENT_SECRET: "s",
        ATLAS_RESTORE_SESSION_TOKEN: "t",
        ATLAS_BACKUP_GIT_SSH_KEY: KEY,
        ATLAS_DATABASE_URL: "postgres://runtime",
        ATLAS_TABLE_ROWS_PER_TABLE: "500",
        PATH: process.env.PATH,
      };
      const calls = [];
      const result = await runRestoreJob({
        argv: ["--commit", older, "--actor", A, "--all"],
        env,
        deps: {
          tmpRoot: work,
          allowFileRemote: true,
          runRestore: async (input) => {
            const dir = input.argv[input.argv.indexOf("--backup") + 1];
            const verified = await readVerifiedBackup(dir);
            calls.push({
              input,
              text: await readFile(join(dir, "team", "a.yaml"), "utf8"),
              items: verified.manifest.items.length,
              mode: (await stat(dir)).mode & 0o777,
              parentMode: (await stat(join(dir, ".."))).mode & 0o777,
            });
            return { mode: "preview", items: [] };
          },
        },
      });
      assert.equal(result.mode, "preview");
      assert.equal(calls.length, 1);
      // The older commit's exact bytes, CRLF included, verified against its manifest.
      assert.equal(calls[0].text, "title: older\r\n");
      assert.equal(calls[0].items, 1);
      assert.equal(calls[0].parentMode, 0o700);
      assert.deepEqual(calls[0].input.argv.slice(0, 3), [
        "--actor",
        A,
        "--all",
      ]);
      // Only the restore's own variables and the limits on tables reach it.
      assert.deepEqual(Object.keys(calls[0].input.env).sort(), [
        "ATLAS_RESTORE_CLIENT_SECRET",
        "ATLAS_RESTORE_DATABASE_URL",
        "ATLAS_RESTORE_IDENTITY_CONFIG_JSON",
        "ATLAS_RESTORE_SESSION_TOKEN",
        "ATLAS_TABLE_ROWS_PER_TABLE",
      ]);
      // Nothing is left behind.
      assert.deepEqual(await readdir(work), []);

      // A commit that is not in the repository fails, and nothing is left.
      await assert.rejects(
        runRestoreJob({
          argv: ["--commit", "f".repeat(40), "--actor", A, "--all"],
          env,
          deps: {
            tmpRoot: work,
            allowFileRemote: true,
            runRestore: async () => assert.fail("must not restore"),
          },
        }),
        code("git-fetch-failed"),
      );
      assert.deepEqual(await readdir(work), []);

      // A restore test is told instead: that fault is what it looks for.
      const tests = [];
      for (const commit of [older, "f".repeat(40)])
        await runRestoreJob({
          argv: ["--commit", commit, "--actor", A, "--all", "--test"],
          env,
          deps: {
            tmpRoot: work,
            allowFileRemote: true,
            runRestore: async (input) =>
              void tests.push([input.commit, input.failure?.code ?? null]),
          },
        });
      assert.deepEqual(tests, [
        [older, null],
        ["f".repeat(40), "git-fetch-failed"],
      ]);
      assert.deepEqual(await readdir(work), []);

      // A failing restore still removes the checkout.
      await assert.rejects(
        runRestoreJob({
          argv: ["--commit", older, "--actor", A, "--all"],
          env,
          deps: {
            tmpRoot: work,
            allowFileRemote: true,
            runRestore: async () => {
              throw Object.assign(new Error("x"), { code: "session-too-old" });
            },
          },
        }),
        code("session-too-old"),
      );
      assert.deepEqual(await readdir(work), []);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  },
);

test(
  "the read-only key is written privately for git and removed before the restore runs",
  { skip: !hasGit },
  async () => {
    const base = await realpath(await mkdtemp(join(tmpdir(), "atlas-rjob-")));
    try {
      const work = join(base, "tmp");
      await mkdir(work, { mode: 0o700 });
      const seen = [];
      await runRestoreJob({
        argv: ["--commit", COMMIT, "--actor", A, "--all"],
        env: {
          ATLAS_RESTORE_GIT_URL: "git@github.com:example/atlas-backup.git",
          ATLAS_RESTORE_GIT_SSH_KEY: KEY,
          PATH: process.env.PATH,
        },
        deps: {
          tmpRoot: work,
          // A git that answers every command as asked, without a network.
          createGitRunner: ({ env }) => {
            return async (args, { cwd }) => {
              const config = env.GIT_SSH_COMMAND.split(" ")[2];
              const keyPath = join(config, "..", "read_key");
              const key = await stat(keyPath);
              seen.push({
                args,
                keyMode: key.mode & 0o777,
                key: await readFile(keyPath, "utf8"),
                env,
              });
              if (args[0] === "init") await mkdir(args.at(-1));
              return {
                code: 0,
                stdout: Buffer.from(
                  args[0] === "rev-parse" ? `${COMMIT}\n` : "",
                ),
              };
            };
          },
          runRestore: async (input) => {
            const dir = input.argv[input.argv.indexOf("--backup") + 1];
            const files = await readdir(join(dir, "..", "ssh"));
            seen.push({ restoreSees: files.sort() });
            return { mode: "preview", items: [] };
          },
        },
      });
      const gitCalls = seen.filter((s) => s.args);
      assert.deepEqual(
        gitCalls.map((s) => s.args[0]),
        ["init", "remote", "fetch", "checkout", "rev-parse"],
      );
      assert.deepEqual(gitCalls[2].args.slice(-2), ["origin", COMMIT]);
      for (const call of gitCalls) {
        assert.equal(call.keyMode, 0o600);
        assert.equal(call.key, KEY);
        // The key is a file, never an argument or an environment value.
        assert.equal(
          call.args.some((a) => a.includes("PRIVATE KEY")),
          false,
        );
        assert.equal(
          Object.values(call.env).some((v) => v.includes("PRIVATE KEY")),
          false,
        );
        assert.equal(call.env.GIT_ALLOW_PROTOCOL, "ssh");
      }
      // Gone before the restore (and its database connection) starts.
      assert.deepEqual(seen.at(-1).restoreSees, ["config", "known_hosts"]);
      assert.deepEqual(await readdir(work), []);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  },
);

test("the job's console report names documents by ID, never by path or title", () => {
  const id = "00000000-0000-4000-8000-0000000000e5";
  const text = formatRestoreJobReport({
    mode: "preview",
    manifestHash: `sha256:${"a".repeat(64)}`,
    planDigest: `sha256:${"b".repeat(64)}`,
    scope: { notRestored: [] },
    summary: { create: 1 },
    items: [
      {
        action: "create",
        sourceDocumentId: id,
        path: "team/Hidden plans.yaml",
        title: "Hidden plans",
        folderSource: "original",
        folderId: "00000000-0000-4000-8000-0000000000f6",
        visibility: "private",
      },
    ],
  });
  assert.match(text, new RegExp(id));
  assert.equal(text.includes("Hidden"), false);
});
