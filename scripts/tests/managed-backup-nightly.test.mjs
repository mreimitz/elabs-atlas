import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKUP_MANIFEST_NAME } from "../../server/managed/backup-export-services.mjs";
import {
  DEFAULT_AUTHOR,
  GITHUB_KNOWN_HOSTS,
  createGitRunner,
  gitBlobId,
  gitEnvironment,
  loadNightlyEnvironment,
  parseGitUrl,
  runNightlyBackup,
  sshConfigText,
  sweepStaleWorkDirs,
} from "../backup-nightly.mjs";
import { fakeBackup } from "./helpers/backup-fakes.mjs";

const tenant = "33333333-3333-4333-8333-333333333333";
const code = (c) => (e) => e.code === c;
const KEY =
  "-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAAc2VjcmV0LWtleS1tYXRlcmlhbA==\n-----END OPENSSH PRIVATE KEY-----\n";
const dbEnv = {
  ATLAS_BACKUP_DATABASE_URL:
    "postgresql://atlas_backup:db-secret@127.0.0.1:5432/atlas",
  ATLAS_BACKUP_DATABASE_TLS: "disable",
  ATLAS_BACKUP_TENANT_ID: tenant,
};
const hasGit = spawnSync("git", ["--version"]).status === 0;
const hasSsh = spawnSync("ssh", ["-V"]).status === 0;

test("only SSH URLs are accepted as the backup repository; file:// only through the test option", () => {
  for (const url of [
    "git@github.com:quark/atlas-backup.git",
    "git@github.com:quark/atlas-backup",
    "ssh://git@github.com/quark/atlas-backup.git",
    "ssh://git@ssh.github.com:443/quark/atlas-backup.git",
  ]) {
    assert.equal(parseGitUrl(url).transport, "ssh", url);
    assert.equal(parseGitUrl(url, { allowFile: true }).transport, "ssh", url);
  }
  // file:// is refused unless a test injects the option explicitly.
  assert.throws(
    () => parseGitUrl("file:///tmp/atlas/backup.git"),
    code("git-url-invalid"),
  );
  assert.throws(
    () => parseGitUrl("file:///tmp/atlas/backup.git", { allowFile: "yes" }),
    code("git-url-invalid"),
  );
  assert.equal(
    parseGitUrl("file:///tmp/atlas/backup.git", { allowFile: true }).transport,
    "file",
  );
  for (const url of [
    "file://relative/path",
    "file:///tmp/../etc",
    "file:///tmp/a b",
  ])
    assert.throws(
      () => parseGitUrl(url, { allowFile: true }),
      code("git-url-invalid"),
      url,
    );
  for (const url of [
    undefined,
    "",
    "https://github.com/quark/atlas-backup.git",
    "http://github.com/quark/atlas-backup.git",
    "git://github.com/quark/atlas-backup.git",
    "ext::sh -c touch% /tmp/pwned",
    "-oProxyCommand=touch /tmp/pwned@github.com:a/b",
    "git@-oProxyCommand=x:a/b.git",
    "git@github.com:-upload-pack=x",
    "git@github.com:../escape.git",
    "git@github.com:quark/../escape.git",
    "git@github.com:/absolute/path.git",
    "git@github.com:quark/atlas backup.git",
    "git@github.com:quark/atlas-backup.git\n",
    "git@github.com:quark/atlas-backup.git#main",
    "ssh://git@github.com:99999/quark/atlas-backup.git",
    "ssh://github.com/quark/atlas-backup.git",
    "file://relative/path",
    "file:///tmp/../etc",
    "file:///tmp/a b",
    "/tmp/atlas/backup.git",
    "../backup.git",
  ])
    assert.throws(() => parseGitUrl(url), code("git-url-invalid"), String(url));
});

test("nightly settings: key required for SSH, plain branch, strict known hosts, valid author", () => {
  const ssh = { ATLAS_BACKUP_GIT_URL: "git@github.com:quark/atlas-backup.git" };
  assert.throws(() => loadNightlyEnvironment(ssh), code("git-key-required"));
  const config = loadNightlyEnvironment({
    ...ssh,
    ATLAS_BACKUP_GIT_SSH_KEY: KEY.trimEnd(),
  });
  assert.equal(config.sshKey, KEY);
  assert.equal(config.branch, "main");
  assert.equal(config.knownHosts, `${GITHUB_KNOWN_HOSTS}\n`);
  assert.deepEqual({ ...config.author }, DEFAULT_AUTHOR);
  // file:// is refused from the environment; a test may inject it, and
  // then it needs no key.
  assert.throws(
    () => loadNightlyEnvironment({ ATLAS_BACKUP_GIT_URL: "file:///tmp/b.git" }),
    code("git-url-invalid"),
  );
  assert.equal(
    loadNightlyEnvironment(
      { ATLAS_BACKUP_GIT_URL: "file:///tmp/b.git" },
      { allowFileRemote: true },
    ).sshKey,
    null,
  );
  const withKey = { ...ssh, ATLAS_BACKUP_GIT_SSH_KEY: KEY };
  for (const [env, c] of [
    [{ ...withKey, ATLAS_BACKUP_GIT_SSH_KEY: "not a key" }, "git-key-invalid"],
    [{ ...withKey, ATLAS_BACKUP_GIT_SSH_KEY: `${KEY}\0` }, "git-key-invalid"],
    [{ ...withKey, ATLAS_BACKUP_GIT_BRANCH: "--force" }, "git-branch-invalid"],
    [{ ...withKey, ATLAS_BACKUP_GIT_BRANCH: "a..b" }, "git-branch-invalid"],
    [
      { ...withKey, ATLAS_BACKUP_GIT_BRANCH: "main.lock" },
      "git-branch-invalid",
    ],
    [{ ...withKey, ATLAS_BACKUP_GIT_BRANCH: "x y" }, "git-branch-invalid"],
    [
      { ...withKey, ATLAS_BACKUP_GIT_KNOWN_HOSTS: "nothing" },
      "git-known-hosts-invalid",
    ],
    [
      { ...withKey, ATLAS_BACKUP_GIT_AUTHOR_NAME: "Eve <x@y>" },
      "git-author-invalid",
    ],
    [
      { ...withKey, ATLAS_BACKUP_GIT_AUTHOR_NAME: "two\nlines" },
      "git-author-invalid",
    ],
    [
      { ...withKey, ATLAS_BACKUP_GIT_AUTHOR_EMAIL: "nobody" },
      "git-author-invalid",
    ],
  ]) {
    let error;
    try {
      loadNightlyEnvironment(env);
    } catch (e) {
      error = e;
    }
    assert.equal(error?.code, c);
    assert.equal(error.message.includes("secret-key-material"), false);
  }
  assert.equal(
    loadNightlyEnvironment({
      ...withKey,
      ATLAS_BACKUP_GIT_BRANCH: "backups/nightly",
    }).branch,
    "backups/nightly",
  );
});

test("the embedded GitHub host keys match GitHub's published fingerprints", () => {
  const published = {
    "ssh-ed25519": "SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU",
    "ecdsa-sha2-nistp256": "SHA256:p2QAMXNIC1TJYWeIOttrVc98/R1BUFWu3/LiyKgUfQM",
    "ssh-rsa": "SHA256:uNiVztksCsDhcc0u9e8BujQXVUpKZIDTMczCvj3tD2s",
  };
  const lines = GITHUB_KNOWN_HOSTS.split("\n");
  assert.equal(lines.length, 3);
  for (const line of lines) {
    const [host, type, key] = line.split(" ");
    assert.equal(host, "github.com");
    const fingerprint = `SHA256:${createHash("sha256")
      .update(Buffer.from(key, "base64"))
      .digest("base64")
      .replace(/=+$/, "")}`;
    assert.equal(fingerprint, published[type], type);
  }
});

test("ssh runs with this key only, strict host keys and nothing interactive", async (t) => {
  const text = sshConfigText({
    keyPath: "/tmp/atlas-backup-x/ssh/deploy_key",
    knownHostsPath: "/tmp/atlas-backup-x/ssh/known_hosts",
  });
  for (const line of [
    "IdentitiesOnly yes",
    "IdentityAgent none",
    "BatchMode yes",
    "StrictHostKeyChecking yes",
    "GlobalKnownHostsFile /dev/null",
    "UpdateHostKeys no",
    "PasswordAuthentication no",
    "ForwardAgent no",
    "ProxyCommand none",
  ])
    assert.ok(text.includes(`  ${line}\n`), line);
  assert.equal(/accept-new|StrictHostKeyChecking no/.test(text), false);
  for (const unsafe of [
    "/tmp/a b/key",
    "/tmp/$(x)/key",
    "relative/key",
    "/tmp/a'b",
  ])
    assert.throws(
      () => sshConfigText({ keyPath: unsafe, knownHostsPath: "/tmp/k" }),
      code("work-dir-unsafe"),
    );
  if (!hasSsh) return t.skip("ssh is not installed");
  // ssh parses the configuration without connecting anywhere (-G).
  const dir = await mkdtemp(join(tmpdir(), "atlas-ssh-config-"));
  try {
    const real = await realpath(dir);
    const config = join(real, "config");
    await writeFile(
      config,
      sshConfigText({
        keyPath: join(real, "key"),
        knownHostsPath: join(real, "kh"),
      }),
    );
    const resolved = execFileSync("ssh", ["-G", "-F", config, "github.com"], {
      encoding: "utf8",
    });
    assert.match(resolved, /^stricthostkeychecking true$/m);
    assert.match(resolved, /^batchmode yes$/m);
    assert.match(resolved, /^identitiesonly yes$/m);
    assert.match(
      resolved,
      new RegExp(`^userknownhostsfile ${join(real, "kh")}$`, "m"),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("git gets an explicit minimal environment without database settings or key text", () => {
  const env = gitEnvironment({
    path: "/usr/bin:/bin",
    home: "/tmp/w/home",
    globalConfig: "/tmp/w/home/gitconfig",
    ceiling: "/tmp",
    sshConfigPath: "/tmp/w/ssh/config",
    transport: "ssh",
    author: DEFAULT_AUTHOR,
  });
  assert.deepEqual(Object.keys(env).sort(), [
    "GCM_INTERACTIVE",
    "GIT_ALLOW_PROTOCOL",
    "GIT_AUTHOR_EMAIL",
    "GIT_AUTHOR_NAME",
    "GIT_CEILING_DIRECTORIES",
    "GIT_COMMITTER_EMAIL",
    "GIT_COMMITTER_NAME",
    "GIT_CONFIG_GLOBAL",
    "GIT_CONFIG_NOSYSTEM",
    "GIT_SSH_COMMAND",
    "GIT_SSH_VARIANT",
    "GIT_TERMINAL_PROMPT",
    "HOME",
    "LANG",
    "LC_ALL",
    "PATH",
    "TZ",
    "XDG_CONFIG_HOME",
  ]);
  assert.equal(env.GIT_TERMINAL_PROMPT, "0");
  assert.equal(env.GIT_ALLOW_PROTOCOL, "ssh");
  assert.equal(env.GIT_SSH_COMMAND, "ssh -F /tmp/w/ssh/config");
  assert.throws(
    () =>
      gitEnvironment({
        home: "/tmp/w",
        sshConfigPath: "/tmp/a b/config",
        transport: "ssh",
        author: DEFAULT_AUTHOR,
      }),
    code("work-dir-unsafe"),
  );
});

test("git blob IDs match git's own object hashing", { skip: !hasGit }, () => {
  const bytes = Buffer.from("\ufefftitle: x\r\n\0", "utf8");
  const dir = execFileSync("git", ["hash-object", "--stdin"], { input: bytes })
    .toString("utf8")
    .trim();
  assert.equal(gitBlobId(bytes, "sha1"), dir);
});

const git = (cwd, ...args) =>
  execFileSync("git", ["-c", "init.defaultBranch=main", ...args], {
    cwd,
    encoding: "utf8",
    env: { PATH: process.env.PATH, HOME: cwd, GIT_CONFIG_NOSYSTEM: "1" },
  }).trim();

test(
  "the nightly sync commits only on change, removes deleted files and fails on a rejected push",
  { skip: !hasGit },
  async () => {
    const base = await realpath(
      await mkdtemp(join(tmpdir(), "atlas-nightly-")),
    );
    try {
      const remote = join(base, "remote.git"),
        work = join(base, "tmp");
      await mkdir(work, { mode: 0o700 });
      git(base, "init", "--quiet", "--bare", remote);
      const env = {
        ...dbEnv,
        ATLAS_BACKUP_GIT_URL: `file://${remote}`,
        PATH: process.env.PATH,
      };
      const rows = [];
      const run = (documents, extra = {}) =>
        runNightlyBackup({
          env,
          deps: {
            tmpRoot: work,
            allowFileRemote: true,
            openBackup: fakeBackup(documents, rows),
            ...extra,
          },
        });
      const remoteHead = () =>
        git(base, "--git-dir", remote, "rev-parse", "main");
      const commits = () =>
        Number(git(base, "--git-dir", remote, "rev-list", "--count", "main"));
      const tree = (rev = "main") =>
        git(base, "--git-dir", remote, "ls-tree", "-r", "--name-only", rev)
          .split("\n")
          .sort();
      const docs = {
        "team/diagrams/Platform/Overview.yaml":
          "diagram: '1'\r\ntitle: Overview # kept  \r\n",
        "personal/Ada-00000001/diagrams/Idea.yaml": "\ufefftitle: Idea\n",
      };
      // First run into an empty repository: one commit with everything.
      const first = await run(docs);
      assert.equal(first.backup, "pushed");
      assert.match(first.commit, /^[0-9a-f]{40}$/);
      assert.equal(commits(), 1);
      // Recorded last, with the commit that is now the remote branch head.
      assert.deepEqual(rows, [
        { runId: first.runId, destination: "git", gitCommit: remoteHead() },
      ]);
      assert.equal(first.gitCommit, remoteHead());
      assert.deepEqual(
        tree(),
        [BACKUP_MANIFEST_NAME, ...Object.keys(docs)].sort(),
      );
      // Exact bytes, CRLF and BOM included.
      assert.equal(
        execFileSync("git", [
          "--git-dir",
          remote,
          "show",
          `main:team/diagrams/Platform/Overview.yaml`,
        ]).toString("utf8"),
        docs["team/diagrams/Platform/Overview.yaml"],
      );
      const message = git(
        base,
        "--git-dir",
        remote,
        "log",
        "-1",
        "--format=%B",
        "main",
      );
      assert.match(
        message,
        /^Atlas backup 2026-10-05: 2 documents, run 00000000-0000-4000-8000-\d{12}\n/,
      );
      assert.equal(message.includes("Overview"), false);
      assert.equal(
        git(
          base,
          "--git-dir",
          remote,
          "log",
          "-1",
          "--format=%an <%ae>",
          "main",
        ),
        "Atlas backup <atlas-backup@noreply.invalid>",
      );
      // Nothing changed: no commit, nothing pushed.
      const second = await run(docs);
      assert.deepEqual([second.backup, second.commit], ["unchanged", null]);
      assert.equal(commits(), 1);
      // Still recorded, with the confirmed existing head.
      assert.deepEqual(rows.at(-1), {
        runId: second.runId,
        destination: "git",
        gitCommit: remoteHead(),
      });
      assert.equal(rows.length, 2);
      // A README.md the owner adds survives; other stray files do not.
      const clone = join(base, "clone");
      git(base, "clone", "--quiet", remote, clone);
      await writeFile(join(clone, "README.md"), "Atlas backups. Private.\n");
      await writeFile(join(clone, "stray.txt"), "remove me\n");
      git(clone, "add", "README.md", "stray.txt");
      git(
        clone,
        "-c",
        "user.name=Owner",
        "-c",
        "user.email=owner@example.invalid",
        "commit",
        "--quiet",
        "-m",
        "Add README",
      );
      git(clone, "push", "--quiet", "origin", "main");
      const third = await run(docs);
      assert.equal(third.backup, "pushed");
      assert.ok(tree().includes("README.md"));
      assert.equal(tree().includes("stray.txt"), false);
      assert.equal(commits(), 3);
      // A deleted document disappears from the next commit but stays in history.
      const {
        ["personal/Ada-00000001/diagrams/Idea.yaml"]: _gone,
        ...remaining
      } = docs;
      const fourth = await run(remaining);
      assert.equal(fourth.backup, "pushed");
      assert.equal(
        tree().includes("personal/Ada-00000001/diagrams/Idea.yaml"),
        false,
      );
      assert.ok(
        tree("main~1").includes("personal/Ada-00000001/diagrams/Idea.yaml"),
      );
      // A rejected push fails the run loudly and changes nothing remotely.
      const hook = join(remote, "hooks", "pre-receive");
      await writeFile(hook, "#!/bin/sh\nexit 1\n");
      await chmod(hook, 0o755);
      const before = git(base, "--git-dir", remote, "rev-parse", "main");
      const recordedBefore = rows.length;
      await assert.rejects(
        run({ ...remaining, "team/diagrams/New.yaml": "title: New\n" }),
        code("git-push-rejected"),
      );
      assert.equal(git(base, "--git-dir", remote, "rev-parse", "main"), before);
      // A rejected push records nothing.
      assert.equal(rows.length, recordedBefore);
      await rm(hook);
      // An unchanged backup whose remote moved during the run records nothing:
      // someone pushes between the clone and the head confirmation.
      let lsRemote = 0;
      await assert.rejects(
        run(remaining, {
          createGitRunner: (options) => {
            const real = createGitRunner(options);
            return async (args, runOptions) => {
              if (args[0] === "ls-remote" && ++lsRemote === 2) {
                git(clone, "pull", "--quiet", "--rebase", "origin", "main");
                await writeFile(join(clone, "README.md"), "Moved meanwhile.\n");
                git(clone, "add", "README.md");
                git(
                  clone,
                  "-c",
                  "user.name=Owner",
                  "-c",
                  "user.email=owner@example.invalid",
                  "commit",
                  "--quiet",
                  "-m",
                  "Concurrent edit",
                );
                git(clone, "push", "--quiet", "origin", "main");
              }
              return real(args, runOptions);
            };
          },
        }),
        code("git-remote-changed"),
      );
      assert.equal(lsRemote, 2);
      assert.equal(rows.length, recordedBefore);
      // Every run removed its private temp directory, export included.
      assert.deepEqual(await readdir(work), []);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  },
);

test(
  "the deploy key file is 0600 while git runs and removed in every case, never logged",
  { skip: !hasGit },
  async () => {
    const base = await realpath(
      await mkdtemp(join(tmpdir(), "atlas-nightly-key-")),
    );
    try {
      const work = join(base, "tmp");
      await mkdir(work, { mode: 0o700 });
      const env = {
        ...dbEnv,
        ATLAS_BACKUP_GIT_URL: "git@github.com:quark/atlas-backup.git",
        ATLAS_BACKUP_GIT_SSH_KEY: KEY,
        PATH: process.env.PATH,
      };
      for (const failAt of ["export", "git"]) {
        const seen = [];
        const deps = {
          tmpRoot: work,
          openBackup: fakeBackup(
            { "team/diagrams/a.yaml": "a: 1\n" },
            [],
            failAt === "export"
              ? {
                  failExport: Object.assign(new Error(KEY), {
                    code: "store-unavailable",
                  }),
                }
              : {},
          ),
          createGitRunner:
            ({ env: gitEnv }) =>
            async (args) => {
              const config = gitEnv.GIT_SSH_COMMAND.split(" ").at(-1);
              const keyPath = (await readFile(config, "utf8")).match(
                /IdentityFile (\S+)/,
              )[1];
              const info = await lstat(keyPath);
              seen.push({
                keyPath,
                mode: info.mode & 0o777,
                dirMode: (await stat(join(keyPath, ".."))).mode & 0o777,
                text: await readFile(keyPath, "utf8"),
                args,
                gitEnv,
              });
              // Unreachable, or a repository without the branch yet.
              const status =
                failAt === "git" ? 128 : args[0] === "ls-remote" ? 2 : 0;
              return { code: status, stdout: Buffer.alloc(0) };
            },
        };
        const error = await runNightlyBackup({ env, deps }).then(
          () => null,
          (e) => e,
        );
        assert.equal(
          error.code,
          failAt === "export" ? "store-unavailable" : "git-remote-unavailable",
        );
        if (failAt === "git") {
          assert.equal(seen.length, 1);
        }
        // The clone comes first: it holds the previous backup.
        assert.equal(seen[0].args[0], "ls-remote");
        for (const call of seen) {
          assert.equal(call.mode, 0o600);
          assert.equal(call.text, KEY);
          assert.equal(call.dirMode, 0o700);
          // The key never travels as text: not in arguments or the git environment.
          assert.equal(
            JSON.stringify(call.args).includes("secret-key-material"),
            false,
          );
          assert.equal(
            JSON.stringify(call.gitEnv).includes("BEGIN OPENSSH"),
            false,
          );
          assert.equal(
            JSON.stringify(call.gitEnv).includes("db-secret"),
            false,
          );
          await assert.rejects(lstat(call.keyPath), code("ENOENT"));
        }
        // Removed in every case, with the whole private directory.
        assert.deepEqual(await readdir(work), []);
      }
      // What the job prints on failure: a code and a fixed message only.
      const script = join(process.cwd(), "scripts", "backup-nightly.mjs");
      const result = spawnSync(process.execPath, [script], {
        env: {
          ...env,
          // Nothing listens there: the run ends before it reaches any host.
          ATLAS_BACKUP_GIT_URL: "ssh://git@127.0.0.1:9/quark/atlas-backup.git",
          ATLAS_BACKUP_DATABASE_URL:
            "postgresql://atlas_backup:db-secret@127.0.0.1:9/atlas",
          TMPDIR: work,
        },
        encoding: "utf8",
        timeout: 60000,
      });
      assert.equal(result.status, 1);
      assert.equal(result.stdout, "");
      const printed = JSON.parse(result.stderr);
      assert.equal(printed.backup, "failed");
      assert.equal(printed.code, "git-remote-unavailable");
      for (const secret of [
        "BEGIN OPENSSH",
        "c2VjcmV0LWtleS1tYXRlcmlhbA",
        "db-secret",
      ])
        assert.equal(result.stderr.includes(secret), false, secret);
      assert.deepEqual(await readdir(work), []);
      // Arguments are a usage error.
      const usage = spawnSync(process.execPath, [script, "--now"], {
        env,
        encoding: "utf8",
      });
      assert.equal(usage.status, 2);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  },
);

test(
  "a git timeout kills the whole process group, so no child is left behind",
  { skip: process.platform === "win32" },
  async () => {
    const base = await realpath(
      await mkdtemp(join(tmpdir(), "atlas-nightly-group-")),
    );
    try {
      // A stand-in for git that starts a grandchild (like git starting ssh)
      // and then hangs.
      const fake = join(base, "fake-git");
      const pidFile = join(base, "grandchild.pid");
      await writeFile(
        fake,
        `#!/bin/sh\nsleep 60 &\necho $! > ${pidFile}\nwait\n`,
      );
      await chmod(fake, 0o755);
      const groups = new Set();
      const run = createGitRunner({
        env: { PATH: process.env.PATH },
        transport: "ssh",
        binary: fake,
        groups,
      });
      const pending = run(["ls-remote"], { cwd: base, timeoutMs: 3000 });
      // The grandchild exists before the timeout fires.
      for (let i = 0; i < 50; i++) {
        if (await readFile(pidFile, "utf8").catch(() => "")) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      assert.equal(groups.size, 1, "git runs as its own process group");
      await assert.rejects(pending, code("git-timeout"));
      assert.equal(groups.size, 0);
      const grandchild = Number(await readFile(pidFile, "utf8"));
      assert.ok(grandchild > 0);
      let alive = true;
      for (let i = 0; i < 50 && alive; i++) {
        try {
          process.kill(grandchild, 0);
          await new Promise((r) => setTimeout(r, 50));
        } catch {
          alive = false;
        }
      }
      assert.equal(alive, false, "the grandchild must die with the group");
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  },
);

test("the start-up sweep removes only stale work directories of this user", async () => {
  const base = await realpath(
    await mkdtemp(join(tmpdir(), "atlas-nightly-sweep-")),
  );
  try {
    const dead = spawnSync(process.execPath, ["-e", "process.pid"]).pid;
    const make = async (name, owner, ageMs = 0) => {
      const dir = join(base, name);
      await mkdir(dir, { mode: 0o700 });
      await writeFile(join(dir, "export.yaml"), "private\n");
      if (owner !== null) await writeFile(join(dir, "owner.pid"), `${owner}\n`);
      if (ageMs) {
        const then = new Date(Date.now() - ageMs);
        await utimes(dir, then, then);
      }
    };
    await make("atlas-backup-dead00", dead);
    await make("atlas-backup-live00", process.ppid);
    await make("atlas-backup-self00", process.pid);
    await make("atlas-backup-young0", null);
    await make("atlas-backup-orphan", null, 2 * 60 * 1000);
    await make("atlas-backup-old000", process.ppid, 25 * 60 * 60 * 1000);
    await make("atlas-backup-other-name-kept", dead);
    await writeFile(join(base, "atlas-backup-file00"), "not a directory\n");
    const removed = await sweepStaleWorkDirs(base);
    assert.deepEqual(removed.sort(), [
      "atlas-backup-dead00",
      "atlas-backup-old000",
      "atlas-backup-orphan",
    ]);
    assert.deepEqual((await readdir(base)).sort(), [
      "atlas-backup-file00",
      "atlas-backup-live00",
      "atlas-backup-other-name-kept",
      "atlas-backup-self00",
      "atlas-backup-young0",
    ]);
    // Someone else's directory is never touched (checked by owner uid).
    const uid = process.getuid?.();
    if (uid !== undefined) {
      await make("atlas-backup-their0", dead);
      assert.deepEqual(await sweepStaleWorkDirs(base, { uid: uid + 1 }), []);
    }
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test(
  "SIGTERM during git removes the deploy key and the export, kills git and ssh, and exits non-zero",
  { skip: !hasGit || !hasSsh },
  async () => {
    const base = await realpath(
      await mkdtemp(join(tmpdir(), "atlas-nightly-signal-")),
    );
    // An SSH "server" on a local port that accepts and never answers, so ssh
    // waits for the banner until it is killed. Nothing leaves the machine.
    const sockets = new Set();
    const server = createServer((socket) => {
      sockets.add(socket);
      socket.on("close", () => sockets.delete(socket));
      socket.on("error", () => {});
      // Flowing, so the peer's close is seen; nothing is ever sent back.
      socket.resume();
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const port = server.address().port;
    try {
      const connected = new Promise((r) => server.once("connection", r));
      const child = spawn(
        process.execPath,
        [
          join(process.cwd(), "scripts/tests/helpers/backup-nightly-child.mjs"),
          base,
          String(port),
        ],
        { stdio: ["ignore", "pipe", "pipe"] },
      );
      let stdout = "",
        stderr = "";
      child.stdout.on("data", (d) => (stdout += d));
      child.stderr.on("data", (d) => (stderr += d));
      const exited = new Promise((r) =>
        child.on("exit", (code, signal) => r({ code, signal })),
      );
      let timer;
      await Promise.race([
        connected,
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(new Error("ssh never connected")),
            30000,
          );
        }),
      ]).finally(() => clearTimeout(timer));
      // ssh is running inside git's process group; the key and the export exist.
      const [work] = (await readdir(base)).filter((n) =>
        n.startsWith("atlas-backup-"),
      );
      assert.ok(work);
      const key = join(base, work, "ssh", "deploy_key");
      assert.equal((await lstat(key)).mode & 0o777, 0o600);
      await lstat(join(base, work, "owner.pid"));
      const running = () =>
        execFileSync("ps", ["-A", "-o", "args="], {
          encoding: "utf8",
          // A busy machine lists more than Node's 1 MiB default.
          maxBuffer: 64 * 1024 * 1024,
        })
          .split("\n")
          .filter((line) => line.includes(join(base, work)));
      assert.ok(running().some((line) => line.startsWith("ssh ")));
      child.kill("SIGTERM");
      const { code: exitCode } = await exited;
      assert.equal(exitCode, 143);
      assert.equal(stdout, "");
      const printed = JSON.parse(stderr.trim());
      assert.equal(printed.backup, "failed");
      assert.equal(printed.code, "interrupted");
      for (const secret of ["BEGIN OPENSSH", "c2VjcmV0LWtleS1tYXRlcmlhbA"])
        assert.equal(stderr.includes(secret), false, secret);
      // The key and the whole work directory (export included) are gone.
      assert.deepEqual(await readdir(base), []);
      // git and ssh died with their process group; the connection closed.
      for (let i = 0; i < 50 && (running().length || sockets.size); i++)
        await new Promise((r) => setTimeout(r, 50));
      assert.deepEqual(running(), []);
      assert.equal(sockets.size, 0);
    } finally {
      for (const socket of sockets) socket.destroy();
      await new Promise((r) => server.close(r));
      await rm(base, { recursive: true, force: true });
    }
  },
);
