import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { rmSync } from "node:fs";
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  BACKUP_MANIFEST_NAME,
  backupManifestFiles,
} from "../server/managed/backup-export-services.mjs";
import {
  describeBackupError,
  listTree,
  loadBackupEnvironment,
  openBackup,
} from "./backup-managed.mjs";
import { CliError, writeExclusive } from "./managed-output.mjs";

/**
 * The scheduled nightly backup job: `node scripts/backup-nightly.mjs`, no
 * arguments. It runs the backup export (scripts/backup-managed.mjs) into a
 * fresh private temp directory, replaces the working tree of the separate
 * private backup repository with it, commits only when something changed and
 * pushes. Git history versions the backups; a document deleted in Atlas
 * disappears from the next commit but stays in earlier ones.
 *
 * Environment (besides the ATLAS_BACKUP_DATABASE_* and ATLAS_BACKUP_TENANT_ID
 * variables of the export):
 * - ATLAS_BACKUP_GIT_URL: an SSH URL (git@github.com:org/atlas-backup.git or
 *   ssh://git@host[:port]/path). Anything else, file:// included, is refused;
 *   local tests inject file:// remotes through a test-only option.
 * - ATLAS_BACKUP_GIT_SSH_KEY: the private deploy key text (required for SSH).
 *   Written to a 0600 file in the private temp directory and deleted
 *   afterwards in every case; never logged or passed in an environment.
 * - ATLAS_BACKUP_GIT_BRANCH (default main).
 * - ATLAS_BACKUP_GIT_KNOWN_HOSTS (default GitHub's published host keys;
 *   strict host key checking, never accept-new).
 * - ATLAS_BACKUP_GIT_AUTHOR_NAME / ATLAS_BACKUP_GIT_AUTHOR_EMAIL.
 *
 * Git runs as the system `git` binary with argument arrays, never through a
 * shell, with an explicit minimal environment: a private HOME and empty
 * global configuration, no system configuration, no credential helpers or
 * agent, no terminal prompt, only the URL's transport allowed. Prints one
 * JSON line; any failure exits non-zero so the scheduled job shows failed.
 *
 * The backup_runs row (destination 'git', with the commit) is recorded last:
 * only after the pushed commit, or for an unchanged backup the existing one,
 * is confirmed as the remote branch head. A failed export or push records
 * nothing. SIGTERM, SIGINT and SIGHUP kill the running git process groups,
 * remove the deploy key and the temp directory and exit non-zero, and a
 * start-up sweep removes temp directories of earlier runs that died without
 * cleaning up (for example after SIGKILL).
 */
export const DEFAULT_BRANCH = "main";
export const DEFAULT_AUTHOR = Object.freeze({
  name: "Atlas backup",
  email: "atlas-backup@noreply.invalid",
});
/**
 * GitHub's published SSH host keys (docs.github.com, "GitHub's SSH key
 * fingerprints"): SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU
 * (Ed25519), SHA256:p2QAMXNIC1TJYWeIOttrVc98/R1BUFWu3/LiyKgUfQM (ECDSA) and
 * SHA256:uNiVztksCsDhcc0u9e8BujQXVUpKZIDTMczCvj3tD2s (RSA). A unit test
 * recomputes these fingerprints from the keys below.
 */
export const GITHUB_KNOWN_HOSTS = [
  "github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl",
  "github.com ecdsa-sha2-nistp256 AAAAE2VjZHNhLXNoYTItbmlzdHAyNTYAAAAIbmlzdHAyNTYAAABBBEmKSENjQEezOmxkZMy7opKgwFB9nkt5YRrYMjNuG5N87uRgg6CLrbo5wAdT/y6v0mKV0U2w0WZ2YB/++Tpockg=",
  "github.com ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABgQCj7ndNxQowgcQnjshcLrqPEiiphnt+VTTvDP6mHBL9j1aNUkY4Ue1gvwnGLVlOhGeYrnZaMgRK6+PKCUXaDbC7qtbW8gIkhL7aGCsOr/C56SJMy/BCZfxd1nWzAOxSDPgVsmerOBYfNqltV9/hWCqBywINIR+5dIg6JTJ72pcEpEjcYgXkE2YEFXV1JHnsKgbLWNlhScqb2UmyRkQyytRLtL+38TGxkxCflmO+5Z8CSSNY7GidjMIZ7Q4zMjA2n1nGrlTDkzwDCsw+wqFPGQA179cnfGWOWRVruj16z6XyvxvjJwbz0wQZ75XK5tKSb7FNyeIEs4TT4jk+S4dhPeAUC5y+bDYirYgM4GC7uEnztnZyaVWQ7B381AK4Qdrwt51ZqExKbQpTUNn+EjqoTwvqNj4kqx5QUCI0ThS/YkOxJCXmPUWZbhjpCg56i+2aB6CmK2JGhn57K5mj0MNdBXA4/WnwH6XoPWJzK5Nyu2zB3nAZp+S5hpQs+p1vN1/wsjk=",
].join("\n");
const GIT_URL_INVALID =
  "ATLAS_BACKUP_GIT_URL must be an SSH URL such as git@github.com:org/atlas-backup.git.";
const SEGMENT = "[A-Za-z0-9_][A-Za-z0-9._-]*";
const HOST =
  "[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*";
const USER = "[a-z_][a-z0-9_-]{0,31}";
const SCP_URL = new RegExp(
  `^(${USER})@(${HOST}):(${SEGMENT}(?:/${SEGMENT})*)$`,
);
const SSH_URL = new RegExp(
  `^ssh://(${USER})@(${HOST})(?::([1-9][0-9]{0,4}))?/(${SEGMENT}(?:/${SEGMENT})*)$`,
);
const FILE_URL = new RegExp(`^file://(/(?:${SEGMENT}/)*${SEGMENT})$`);
// Paths that git hands to ssh through a shell (GIT_SSH_COMMAND) must not need quoting.
const SHELL_SAFE_PATH = /^\/[A-Za-z0-9/._-]+$/;

/**
 * The validated remote: SSH (scp-like or ssh://); anything else is refused.
 * `allowFile` admits file:/// remotes for local tests only; the nightly job's
 * entry point never sets it.
 */
export function parseGitUrl(value, { allowFile = false } = {}) {
  if (typeof value !== "string" || value.length > 512)
    throw new CliError("git-url-invalid", GIT_URL_INVALID);
  const traversal = (path) =>
    path.split("/").some((s) => s === "." || s === "..");
  let match = SCP_URL.exec(value);
  if (match && !traversal(match[3]))
    return Object.freeze({ url: value, transport: "ssh", host: match[2] });
  match = SSH_URL.exec(value);
  if (match && !traversal(match[4]) && Number(match[3] ?? 22) <= 65535)
    return Object.freeze({ url: value, transport: "ssh", host: match[2] });
  match = allowFile === true ? FILE_URL.exec(value) : null;
  if (match && !traversal(match[1]))
    return Object.freeze({ url: value, transport: "file", host: null });
  throw new CliError("git-url-invalid", GIT_URL_INVALID);
}

const BRANCH =
  /^(?!.*\.\.)(?!.*\.lock(?:\/|$))(?!.*\/\.)[A-Za-z0-9][A-Za-z0-9._-]*(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)*$/;
const oneLine = (value, max) =>
  typeof value === "string" &&
  value.length >= 1 &&
  value.length <= max &&
  value.trim() === value &&
  ![...value].some((ch) => ch.codePointAt(0) < 32 || ch.codePointAt(0) === 127);

/** Git settings of the nightly job; the database settings are validated by the export's loader. */
export function loadNightlyEnvironment(env, { allowFileRemote = false } = {}) {
  const remote = parseGitUrl(env.ATLAS_BACKUP_GIT_URL, {
    allowFile: allowFileRemote === true,
  });
  const branch = env.ATLAS_BACKUP_GIT_BRANCH || DEFAULT_BRANCH;
  if (branch.length > 100 || !BRANCH.test(branch) || branch.endsWith("."))
    throw new CliError(
      "git-branch-invalid",
      "ATLAS_BACKUP_GIT_BRANCH must be a plain branch name.",
    );
  let sshKey = env.ATLAS_BACKUP_GIT_SSH_KEY || null;
  if (sshKey !== null) {
    if (
      sshKey.length > 16384 ||
      sshKey.includes("\0") ||
      !/^-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----\r?\n/.test(sshKey) ||
      !/-----END [A-Z0-9 ]*PRIVATE KEY-----\s*$/.test(sshKey)
    )
      throw new CliError(
        "git-key-invalid",
        "ATLAS_BACKUP_GIT_SSH_KEY must hold one private key in OpenSSH or PEM text form.",
      );
    if (!sshKey.endsWith("\n")) sshKey += "\n";
  } else if (remote.transport === "ssh")
    throw new CliError(
      "git-key-required",
      "Set ATLAS_BACKUP_GIT_SSH_KEY to the deploy key of the backup repository.",
    );
  let knownHosts = env.ATLAS_BACKUP_GIT_KNOWN_HOSTS || GITHUB_KNOWN_HOSTS;
  if (
    knownHosts.length > 65536 ||
    knownHosts.includes("\0") ||
    !knownHosts.split(/\r?\n/).some((line) => /^\S+ \S+ \S+/.test(line))
  )
    throw new CliError(
      "git-known-hosts-invalid",
      "ATLAS_BACKUP_GIT_KNOWN_HOSTS must hold known_hosts lines.",
    );
  if (!knownHosts.endsWith("\n")) knownHosts += "\n";
  const name = env.ATLAS_BACKUP_GIT_AUTHOR_NAME || DEFAULT_AUTHOR.name,
    email = env.ATLAS_BACKUP_GIT_AUTHOR_EMAIL || DEFAULT_AUTHOR.email;
  if (!oneLine(name, 100) || /[<>]/.test(name))
    throw new CliError(
      "git-author-invalid",
      "ATLAS_BACKUP_GIT_AUTHOR_NAME must be one line without angle brackets.",
    );
  if (!oneLine(email, 254) || !/^[^\s<>@]+@[^\s<>@]+$/.test(email))
    throw new CliError(
      "git-author-invalid",
      "ATLAS_BACKUP_GIT_AUTHOR_EMAIL must be an email address.",
    );
  return Object.freeze({
    remote,
    branch,
    sshKey,
    knownHosts,
    author: Object.freeze({ name, email }),
  });
}

/** OpenSSH client configuration: this key only, strict host keys, nothing interactive or forwarded. */
export function sshConfigText({ keyPath, knownHostsPath }) {
  for (const path of [keyPath, knownHostsPath])
    if (!SHELL_SAFE_PATH.test(path))
      throw new CliError(
        "work-dir-unsafe",
        "The temporary directory path is not usable for ssh.",
      );
  return [
    "Host *",
    `  IdentityFile ${keyPath}`,
    "  IdentitiesOnly yes",
    "  IdentityAgent none",
    "  BatchMode yes",
    "  StrictHostKeyChecking yes",
    `  UserKnownHostsFile ${knownHostsPath}`,
    "  GlobalKnownHostsFile /dev/null",
    "  UpdateHostKeys no",
    "  CheckHostIP no",
    "  HashKnownHosts no",
    "  PubkeyAuthentication yes",
    "  PasswordAuthentication no",
    "  KbdInteractiveAuthentication no",
    "  ForwardAgent no",
    "  ForwardX11 no",
    "  ClearAllForwardings yes",
    "  PermitLocalCommand no",
    "  ControlMaster no",
    "  ControlPath none",
    "  ProxyCommand none",
    "  ProxyJump none",
    "  RequestTTY no",
    "  ConnectTimeout 30",
    "  ServerAliveInterval 30",
    "  ServerAliveCountMax 4",
    "  LogLevel ERROR",
    "",
  ].join("\n");
}

/**
 * The complete environment of every git process: nothing is inherited except
 * PATH (to find git and ssh). No database variables, no key text.
 */
export function gitEnvironment({
  path,
  home,
  globalConfig,
  ceiling,
  sshConfigPath,
  transport,
  author,
}) {
  const env = {
    PATH: path || "/usr/local/bin:/usr/bin:/bin",
    HOME: home,
    XDG_CONFIG_HOME: join(home, ".config"),
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: globalConfig,
    GIT_CEILING_DIRECTORIES: ceiling,
    GIT_TERMINAL_PROMPT: "0",
    GCM_INTERACTIVE: "never",
    GIT_ALLOW_PROTOCOL: transport,
    GIT_AUTHOR_NAME: author.name,
    GIT_AUTHOR_EMAIL: author.email,
    GIT_COMMITTER_NAME: author.name,
    GIT_COMMITTER_EMAIL: author.email,
    LANG: "C",
    LC_ALL: "C",
    TZ: "UTC",
  };
  if (sshConfigPath) {
    if (!SHELL_SAFE_PATH.test(sshConfigPath))
      throw new CliError(
        "work-dir-unsafe",
        "The temporary directory path is not usable for ssh.",
      );
    env.GIT_SSH_COMMAND = `ssh -F ${sshConfigPath}`;
    env.GIT_SSH_VARIANT = "ssh";
  }
  return env;
}

/** Options every git invocation carries, so no repository or default can change its behavior. */
export function gitOptions(transport) {
  return [
    "-c",
    "core.autocrlf=false",
    "-c",
    "core.safecrlf=false",
    "-c",
    "core.fsmonitor=false",
    "-c",
    "core.quotePath=false",
    "-c",
    "credential.helper=",
    "-c",
    "commit.gpgSign=false",
    "-c",
    "gc.auto=0",
    "-c",
    "maintenance.auto=false",
    "-c",
    "advice.detachedHead=false",
    "-c",
    "protocol.allow=never",
    "-c",
    `protocol.${transport}.allow=always`,
  ];
}

const GIT_OUTPUT_LIMIT = 64 * 1024 * 1024;
/** Kills a whole process group (git and the ssh it started); gone is fine. */
export function killProcessGroup(pid) {
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    /* already gone */
  }
}
/**
 * Runs git without a shell; output is captured (bounded) and never logged.
 * Each git runs as the leader of its own process group, recorded in `groups`
 * while it runs, so a timeout, an output overflow or a signal handler kills
 * git together with the ssh it started instead of leaving ssh orphaned.
 */
export function createGitRunner({
  env,
  transport,
  binary = "git",
  groups = new Set(),
}) {
  return (args, { cwd, timeoutMs = 300000 } = {}) =>
    new Promise((done, fail) => {
      const child = spawn(binary, [...gitOptions(transport), ...args], {
        cwd,
        env,
        shell: false,
        detached: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
      if (child.pid) groups.add(child.pid);
      const out = [];
      let size = 0,
        overflow = false;
      child.stdout.on("data", (chunk) => {
        size += chunk.byteLength;
        if (size > GIT_OUTPUT_LIMIT) {
          overflow = true;
          killProcessGroup(child.pid);
        } else out.push(chunk);
      });
      child.stderr.resume();
      const timer = setTimeout(() => {
        overflow = "timeout";
        killProcessGroup(child.pid);
      }, timeoutMs);
      child.on("error", () => {
        clearTimeout(timer);
        groups.delete(child.pid);
        fail(new CliError("git-unavailable", "The git binary is unavailable."));
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        groups.delete(child.pid);
        if (overflow)
          fail(
            new CliError(
              overflow === "timeout" ? "git-timeout" : "git-output-limit",
              "A git command did not complete.",
            ),
          );
        else done({ code, stdout: Buffer.concat(out) });
      });
    });
}

const NETWORK_TIMEOUT_MS = 900000;
async function mustGit(git, args, options, code, message) {
  const result = await git(args, options);
  if (result.code !== 0) throw new CliError(code, message);
  return result;
}

/** Git object ID of a blob with these bytes, in the repository's object format. */
export function gitBlobId(bytes, format = "sha1") {
  return createHash(format)
    .update(`blob ${bytes.byteLength}\0`)
    .update(bytes)
    .digest("hex");
}

/**
 * Proves the commit holds exactly the export: the committed manifest is the
 * recorded one, every manifest item is committed with its content hash, and
 * nothing else is committed except a kept README.md. Every file is read once,
 * hashed both as SHA-256 and as a git blob, and compared with `git ls-tree`.
 */
async function verifyCommit(git, repo, { manifestDigest, keepReadme }) {
  const format =
    (
      await mustGit(
        git,
        ["rev-parse", "--show-object-format"],
        { cwd: repo },
        "git-verify-failed",
        "Could not read the backup repository.",
      )
    ).stdout
      .toString("utf8")
      .trim() || "sha1";
  if (!["sha1", "sha256"].includes(format))
    throw new CliError(
      "git-verify-failed",
      "The backup repository uses an unknown object format.",
    );
  const listing = (
    await mustGit(
      git,
      ["ls-tree", "-r", "-z", "--full-tree", "HEAD"],
      { cwd: repo },
      "git-verify-failed",
      "Could not read the backup commit.",
    )
  ).stdout
    .toString("utf8")
    .split("\0")
    .filter(Boolean);
  const committed = new Map();
  for (const line of listing) {
    const tab = line.indexOf("\t"),
      [mode, type, oid] = line.slice(0, tab).split(" ");
    if (mode !== "100644" || type !== "blob")
      throw new CliError(
        "git-verify-failed",
        "The backup commit holds an unexpected entry.",
      );
    committed.set(line.slice(tab + 1), oid);
  }
  const files = await listTree(repo, new Set([".git"]));
  const manifestBytes = await readFile(join(repo, BACKUP_MANIFEST_NAME));
  if (
    `sha256:${createHash("sha256").update(manifestBytes).digest("hex")}` !==
    manifestDigest
  )
    throw new CliError(
      "git-verify-failed",
      "The committed manifest is not the recorded one.",
    );
  // Documents, hosted catalog sources and comment files (DG-203).
  const expected = new Map(
    backupManifestFiles(JSON.parse(manifestBytes.toString("utf8"))).map((i) => [
      i.path,
      i.contentHash,
    ]),
  );
  expected.set(BACKUP_MANIFEST_NAME, manifestDigest);
  const allowed = new Set([...expected.keys()]);
  if (keepReadme) allowed.add("README.md");
  if (
    files.length !== allowed.size ||
    committed.size !== allowed.size ||
    files.some((f) => !allowed.has(f) || !committed.has(f))
  )
    throw new CliError(
      "git-verify-failed",
      "The backup commit does not hold exactly the backup.",
    );
  for (const file of files) {
    const bytes = await readFile(join(repo, ...file.split("/")));
    if (gitBlobId(bytes, format) !== committed.get(file))
      throw new CliError(
        "git-verify-failed",
        "A committed file differs from the backup.",
      );
    if (
      expected.has(file) &&
      `sha256:${createHash("sha256").update(bytes).digest("hex")}` !==
        expected.get(file)
    )
      throw new CliError(
        "git-verify-failed",
        "A committed file differs from its recorded hash.",
      );
  }
}

/**
 * Clones the backup repository's branch into `<work>/repo`, or starts it from
 * an empty history when the branch does not exist yet. Returns the clone's
 * path: its files are the previous backup.
 */
export async function prepareBackupRepository({ git, work, remote, branch }) {
  const repo = join(work, "repo"),
    template = join(work, "template");
  await mkdir(template, { mode: 0o700 });
  const heads = await git(
    ["ls-remote", "--heads", "--exit-code", remote.url, `refs/heads/${branch}`],
    { cwd: work, timeoutMs: NETWORK_TIMEOUT_MS },
  );
  if (heads.code === 0)
    await mustGit(
      git,
      [
        "clone",
        "--quiet",
        "--depth",
        "1",
        "--single-branch",
        "--no-tags",
        `--template=${template}`,
        "--branch",
        branch,
        "--",
        remote.url,
        repo,
      ],
      { cwd: work, timeoutMs: NETWORK_TIMEOUT_MS },
      "git-clone-failed",
      "Could not clone the backup repository.",
    );
  else if (heads.code === 2) {
    // The branch does not exist yet: start it from an empty history.
    await mustGit(
      git,
      [
        "init",
        "--quiet",
        `--template=${template}`,
        `--initial-branch=${branch}`,
        repo,
      ],
      { cwd: work },
      "git-init-failed",
      "Could not prepare the backup repository.",
    );
    await mustGit(
      git,
      ["remote", "add", "origin", remote.url],
      { cwd: repo },
      "git-init-failed",
      "Could not prepare the backup repository.",
    );
  } else
    throw new CliError(
      "git-remote-unavailable",
      "Could not reach the backup repository.",
    );
  return repo;
}

/**
 * Replaces the branch content in the clone `repo` with the export in
 * `exportDir` and pushes when something changed. Returns the outcome.
 */
export async function syncBackupRepository({
  git,
  work,
  repo,
  exportDir,
  remote,
  branch,
  report,
}) {
  // Replace the working tree: keep only .git and a README.md the owner added.
  let keepReadme = false;
  for (const name of await readdir(repo)) {
    if (name === ".git") continue;
    if (name === "README.md" && (await lstat(join(repo, name))).isFile()) {
      keepReadme = true;
      continue;
    }
    await rm(join(repo, name), { recursive: true, force: true });
  }
  for (const name of await readdir(exportDir)) {
    if (name === ".git" || name === "README.md")
      throw new CliError(
        "git-verify-failed",
        "The backup holds a reserved name.",
      );
    await rename(join(exportDir, name), join(repo, name));
  }
  await mustGit(
    git,
    ["add", "--all", "--force", "--", "."],
    { cwd: repo },
    "git-commit-failed",
    "Could not stage the backup.",
  );
  const diff = await git(["diff", "--cached", "--quiet"], { cwd: repo });
  if (![0, 1].includes(diff.code))
    throw new CliError("git-commit-failed", "Could not compare the backup.");
  const changed = diff.code === 1;
  if (changed)
    await mustGit(
      git,
      [
        "commit",
        "--quiet",
        "--no-verify",
        "--no-gpg-sign",
        "-m",
        `Atlas backup ${report.startedAt.slice(0, 10)}: ${report.documentCount} documents, run ${report.runId}`,
        "-m",
        `Backup run ${report.runId}\nManifest ${report.manifestDigest}\nBytes ${report.totalBytes}`,
      ],
      { cwd: repo },
      "git-commit-failed",
      "Could not commit the backup.",
    );
  await verifyCommit(git, repo, {
    manifestDigest: report.manifestDigest,
    keepReadme,
  });
  const head = (
    await mustGit(
      git,
      ["rev-parse", "HEAD"],
      { cwd: repo },
      "git-verify-failed",
      "Could not read the backup commit.",
    )
  ).stdout
    .toString("utf8")
    .trim();
  if (!changed) {
    // Nothing to push: the clone's head must still be the remote branch head.
    await confirmRemoteHead(git, work, remote, branch, head, {
      code: "git-remote-changed",
      message: "The backup repository changed during the run.",
    });
    return { backup: "unchanged", commit: null, head };
  }
  await mustGit(
    git,
    [
      "push",
      "--porcelain",
      "--no-verify",
      "origin",
      `HEAD:refs/heads/${branch}`,
    ],
    { cwd: repo, timeoutMs: NETWORK_TIMEOUT_MS },
    "git-push-rejected",
    "The backup repository refused the push or could not be reached.",
  );
  await confirmRemoteHead(git, work, remote, branch, head, {
    code: "git-push-unverified",
    message: "The backup repository does not hold the pushed backup.",
  });
  return { backup: "pushed", commit: head, head };
}

/** The remote branch head must be exactly `head`; otherwise the run fails. */
async function confirmRemoteHead(git, work, remote, branch, head, failure) {
  const listed = await git(
    ["ls-remote", "--heads", "--exit-code", remote.url, `refs/heads/${branch}`],
    { cwd: work, timeoutMs: NETWORK_TIMEOUT_MS },
  );
  const lines = listed.stdout.toString("utf8").trim().split("\n");
  if (
    listed.code !== 0 ||
    lines.length !== 1 ||
    lines[0] !== `${head}\trefs/heads/${branch}`
  )
    throw new CliError(failure.code, failure.message);
}

async function writePrivate(path, text) {
  await writeExclusive(path, Buffer.from(text, "utf8"));
}

const WORK_PREFIX = "atlas-backup-";
const WORK_NAME = /^atlas-backup-[A-Za-z0-9._-]{6}$/;
const OWNER_FILE = "owner.pid";
// No run lives this long: every git step and the export are bounded far below it.
const STALE_AFTER_MS = 24 * 60 * 60 * 1000;
// A directory this young may be a run that has not written its owner file yet.
const YOUNG_MS = 60 * 1000;
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
};

/**
 * Removes temp directories of earlier runs that ended without cleaning up
 * (SIGKILL, a crash, power loss): real directories named like ours, owned by
 * this user, whose recorded process is gone, or that are older than any run
 * can be. A live run's directory is kept. Returns the removed names.
 */
export async function sweepStaleWorkDirs(
  root,
  {
    now = Date.now(),
    uid = typeof process.getuid === "function" ? process.getuid() : null,
  } = {},
) {
  if (uid === null) return [];
  const removed = [];
  for (const name of await readdir(root).catch(() => [])) {
    if (!WORK_NAME.test(name)) continue;
    const path = join(root, name);
    const info = await lstat(path).catch(() => null);
    if (!info?.isDirectory() || info.isSymbolicLink() || info.uid !== uid)
      continue;
    const age = now - info.mtimeMs;
    let owner = null;
    try {
      const text = await readFile(join(path, OWNER_FILE), "utf8");
      if (/^[1-9][0-9]{0,9}\n$/.test(text)) owner = Number(text);
    } catch {
      /* no owner file */
    }
    const stale =
      age > STALE_AFTER_MS ||
      (owner === null
        ? age > YOUNG_MS
        : owner !== process.pid && !alive(owner));
    if (!stale) continue;
    await rm(path, { recursive: true, force: true });
    removed.push(name);
  }
  return removed;
}

// Runs in progress in this process, for the signal handlers.
const ACTIVE = new Set();

/**
 * Synchronous emergency cleanup for signal handlers: kills every running git
 * process group, then removes each run's deploy key and temp directory
 * (exported content included).
 */
export function cleanupActiveRuns() {
  for (const run of ACTIVE) {
    for (const pid of run.groups) killProcessGroup(pid);
    if (run.keyPath)
      try {
        rmSync(run.keyPath, { force: true });
      } catch {
        /* removed with the directory below */
      }
    try {
      rmSync(run.work, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 50,
      });
    } catch {
      /* the next run's start-up sweep removes it */
    }
  }
  ACTIVE.clear();
}

export const SIGNAL_EXIT_CODES = Object.freeze({
  SIGHUP: 129,
  SIGINT: 130,
  SIGTERM: 143,
});
/**
 * The job's signal handlers: SIGTERM (scheduler timeout, container stop),
 * SIGINT and SIGHUP clean up synchronously, print one fixed line and exit
 * with 128 + the signal number.
 */
export function installSignalHandlers({
  exit = (code) => process.exit(code),
  log = (line) => console.error(line),
} = {}) {
  for (const [signal, code] of Object.entries(SIGNAL_EXIT_CODES))
    process.on(signal, () => {
      cleanupActiveRuns();
      log(
        JSON.stringify({
          backup: "failed",
          code: "interrupted",
          message: `The backup was interrupted (${signal}); its temporary files were removed and nothing was recorded.`,
        }),
      );
      exit(code);
    });
}

/**
 * One nightly run. `deps` replaces the backup (`openBackup`), the git runner
 * or the temp root, and admits file:// remotes (`allowFileRemote`), for
 * tests only. The private temp directory, and with it the deploy key and the
 * exported content, is removed in every case. The run row is recorded last,
 * with the commit confirmed as the remote branch head.
 */
export async function runNightlyBackup({ env, argv = [], deps = {} }) {
  if (argv.length)
    throw new CliError(
      "usage",
      "Usage: node scripts/backup-nightly.mjs (no arguments; configured by environment).",
    );
  const config = loadNightlyEnvironment(env, {
    allowFileRemote: deps.allowFileRemote === true,
  });
  // The database settings are checked before any work starts.
  loadBackupEnvironment(env);
  const root = deps.tmpRoot ?? tmpdir();
  await sweepStaleWorkDirs(root);
  const backup = await (deps.openBackup ?? openBackup)({ env });
  const run = { work: null, keyPath: null, groups: new Set() };
  try {
    run.work = await mkdtemp(join(root, WORK_PREFIX));
    ACTIVE.add(run);
    const work = run.work;
    await chmod(work, 0o700);
    await writePrivate(join(work, OWNER_FILE), `${process.pid}\n`);
    if (!SHELL_SAFE_PATH.test(work))
      throw new CliError(
        "work-dir-unsafe",
        "The temporary directory path is not usable for ssh.",
      );
    const home = join(work, "home"),
      ssh = join(work, "ssh");
    for (const dir of [home, join(home, ".config"), ssh])
      await mkdir(dir, { mode: 0o700 });
    const globalConfig = join(home, "gitconfig");
    await writePrivate(globalConfig, "");
    let sshConfigPath = null;
    if (config.sshKey !== null) {
      run.keyPath = join(ssh, "deploy_key");
      const knownHostsPath = join(ssh, "known_hosts");
      await writePrivate(run.keyPath, config.sshKey);
      await writePrivate(knownHostsPath, config.knownHosts);
      sshConfigPath = join(ssh, "config");
      await writePrivate(
        sshConfigPath,
        sshConfigText({ keyPath: run.keyPath, knownHostsPath }),
      );
    }
    const gitEnv = gitEnvironment({
      path: env.PATH,
      home,
      globalConfig,
      ceiling: dirname(work),
      sshConfigPath,
      transport: config.remote.transport,
      author: config.author,
    });
    const git = (deps.createGitRunner ?? createGitRunner)({
      env: gitEnv,
      transport: config.remote.transport,
      groups: run.groups,
    });
    const repo = await prepareBackupRepository({
      git,
      work,
      remote: config.remote,
      branch: config.branch,
    });
    const exportDir = join(work, "export");
    // Written and verified, but not recorded yet. Unchanged history comes
    // from the previous backup in the clone, not from the database. This
    // directory is deleted below and only the push has to last, so its files
    // are not synced to the disk one by one: with 15,000 files that took
    // most of the night's time.
    const exported = await backup.exportTo(exportDir, {
      previous: repo,
      durable: false,
    });
    const outcome = await syncBackupRepository({
      git,
      work,
      repo,
      exportDir,
      remote: config.remote,
      branch: config.branch,
      report: exported,
    });
    // Only now does the destination verifiably hold the backup.
    const recorded = await backup.record({
      exported,
      destination: "git",
      gitCommit: outcome.head,
    });
    return {
      backup: outcome.backup,
      runId: recorded.runId,
      documentCount: recorded.documentCount,
      totalBytes: recorded.totalBytes,
      // How much of the review history and content details came from the
      // previous backup instead of the database.
      ...(exported.historyFileCount === undefined
        ? {}
        : {
            historyFileCount: exported.historyFileCount,
            reusedFileCount: exported.reusedFileCount,
          }),
      manifestDigest: recorded.manifestDigest,
      commit: outcome.commit,
      gitCommit: recorded.gitCommit,
      completedAt: recorded.completedAt,
    };
  } finally {
    ACTIVE.delete(run);
    for (const pid of run.groups) killProcessGroup(pid);
    // The key first and explicitly, then everything else, in every case.
    if (run.keyPath) await rm(run.keyPath, { force: true }).catch(() => {});
    if (run.work) await rm(run.work, { recursive: true, force: true });
    await backup.close();
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  installSignalHandlers();
  try {
    const result = await runNightlyBackup({
      env: process.env,
      argv: process.argv.slice(2),
    });
    console.log(JSON.stringify(result));
  } catch (error) {
    const { code, message } = describeBackupError(error);
    console.error(JSON.stringify({ backup: "failed", code, message }));
    process.exitCode = code === "usage" ? 2 : 1;
  }
}
