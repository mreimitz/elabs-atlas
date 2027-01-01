import { rmSync } from "node:fs";
import { chmod, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  createGitRunner,
  gitEnvironment,
  GITHUB_KNOWN_HOSTS,
  killProcessGroup,
  parseGitUrl,
  SIGNAL_EXIT_CODES,
  sshConfigText,
} from "./backup-nightly.mjs";
import { TABLE_LIMIT_SETTINGS } from "../server/managed/table-rows.mjs";
import { CliError, writeExclusive } from "./managed-output.mjs";
import {
  formatRestoreReport,
  formatRestoreTest,
  parseRestoreArgs,
  RestoreCliError,
  restoreFailed,
  runRestoreCli,
} from "./restore-managed.mjs";

/**
 * DG-80 restore job: the command of the Azure job `atlas-restore`, started
 * only by hand (scripts/deploy/start-restore.sh). It fetches one exact commit
 * of the backup repository with the read-only deploy key and runs the
 * operator restore (scripts/restore-managed.mjs) on that checkout, into the
 * running server, never overwriting anything (owner decision 2026-11-24).
 *
 *   node scripts/restore-job.mjs --commit <40-hex backup commit> \
 *     --actor <subject uuid> (--document <uuid>... | --path <path>... | --all) \
 *     [--fallback-folder <uuid>] [--skip-review-history] \
 *     [--without-table-rows] [--test | --apply --expect-plan <digest>]
 *   node scripts/restore-job.mjs --actor <subject uuid> \
 *     --record-database-test passed|failed
 *
 * --test is a restore test (DG-572): it writes no content and records how it
 * ended, also when the commit cannot be fetched. --record-database-test only
 * records a test restore of the database, so it takes no commit and runs no
 * git.
 *
 * Environment:
 * - ATLAS_RESTORE_GIT_URL: the backup repository's SSH URL (the same rules
 *   as the nightly job's; anything else is refused).
 * - ATLAS_RESTORE_GIT_SSH_KEY: the private key of the repository's
 *   read-only deploy key (Key Vault secret atlas-backup-git-read-key). It is
 *   required, and the nightly job's push key is never read in its place.
 * - ATLAS_RESTORE_GIT_KNOWN_HOSTS (default GitHub's published host keys).
 * - The restore's own ATLAS_RESTORE_DATABASE_*, _IDENTITY_CONFIG_JSON,
 *   _CLIENT_SECRET and _SESSION_TOKEN; only these reach the restore.
 *
 * The key and the checkout live in a private temp directory (0700, files
 * 0600) that is removed in every case, also on SIGTERM (the job's replica
 * timeout). The report names documents by ID only: the console log goes to
 * Log Analytics, and no title or path goes with it. --backup (the checkout is
 * the backup) and --json (it would carry titles and paths) are refused.
 */
const COMMIT = /^[0-9a-f]{40}$/;
const USAGE =
  "Usage: node scripts/restore-job.mjs --commit <40-hex commit> --actor <uuid> (--document <uuid>... | --path <path>... | --all) [--fallback-folder <uuid>] [--skip-review-history] [--without-table-rows] [--test | --apply --expect-plan <digest>]\n       node scripts/restore-job.mjs --actor <uuid> --record-database-test passed|failed";
const SHELL_SAFE_PATH = /^\/[A-Za-z0-9/._-]+$/;
const NETWORK_TIMEOUT_MS = 900000;
const WORK_PREFIX = "atlas-restore-";
const FETCH_FAULTS = new Set(["git-fetch-failed", "git-commit-mismatch"]);
// The restore's own variables and the limits on tables: nothing else of the job's environment reaches it.
const RESTORE_VARIABLES = [
  "ATLAS_RESTORE_DATABASE_URL",
  "ATLAS_RESTORE_DATABASE_TLS",
  "ATLAS_RESTORE_DATABASE_CA",
  "ATLAS_RESTORE_IDENTITY_CONFIG_JSON",
  "ATLAS_RESTORE_CLIENT_SECRET",
  "ATLAS_RESTORE_SESSION_TOKEN",
  // The server's limits on tables, where the operator changed them: a restored
  // text may rewrite a table's cells (DG-593).
  ...Object.values(TABLE_LIMIT_SETTINGS),
];

/** `--commit` and the restore's own arguments, checked before any git work. */
export function parseRestoreJobArgs(argv) {
  let commit = null;
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--commit") {
      if (commit !== null)
        throw new RestoreCliError("usage", "--commit was given twice.");
      commit = argv[++i] ?? "";
    } else if (arg === "--backup" || arg === "--json")
      throw new RestoreCliError(
        "usage",
        `${arg} is not accepted by the restore job. ${USAGE}`,
      );
    else rest.push(arg);
  }
  if (commit === null && rest.includes("--record-database-test")) {
    parseRestoreArgs(rest);
    return Object.freeze({ commit, restoreArgs: Object.freeze(rest) });
  }
  if (!COMMIT.test(commit ?? ""))
    throw new RestoreCliError(
      "usage",
      `--commit must be a full 40-character commit ID of the backup repository. ${USAGE}`,
    );
  // The restore's own checks, against a stand-in for the checkout.
  const { test } = parseRestoreArgs([...rest, "--backup", "checkout"]);
  return Object.freeze({
    commit,
    restoreArgs: Object.freeze(rest),
    ...(test ? { test } : {}),
  });
}

/** The read-only Git settings; the push key's variable is never read. */
export function loadRestoreJobEnvironment(
  env,
  { allowFileRemote = false } = {},
) {
  if (!env.ATLAS_RESTORE_GIT_URL)
    throw new CliError(
      "git-url-required",
      "Set ATLAS_RESTORE_GIT_URL to the backup repository's SSH URL.",
    );
  const remote = parseGitUrl(env.ATLAS_RESTORE_GIT_URL, {
    allowFile: allowFileRemote === true,
  });
  let sshKey = env.ATLAS_RESTORE_GIT_SSH_KEY || null;
  if (sshKey === null && remote.transport === "ssh")
    throw new CliError(
      "git-read-key-required",
      "The restore job has no read-only deploy key. Add the backup repository's read-only deploy key as the Key Vault secret atlas-backup-git-read-key and deploy with restoreJob enabled; the restore never uses the backup job's push key.",
    );
  if (sshKey !== null) {
    if (
      sshKey.length > 16384 ||
      sshKey.includes("\0") ||
      !/^-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----\r?\n/.test(sshKey) ||
      !/-----END [A-Z0-9 ]*PRIVATE KEY-----\s*$/.test(sshKey)
    )
      throw new CliError(
        "git-key-invalid",
        "ATLAS_RESTORE_GIT_SSH_KEY must hold one private key in OpenSSH or PEM text form.",
      );
    if (!sshKey.endsWith("\n")) sshKey += "\n";
  }
  let knownHosts = env.ATLAS_RESTORE_GIT_KNOWN_HOSTS || GITHUB_KNOWN_HOSTS;
  if (
    knownHosts.length > 65536 ||
    knownHosts.includes("\0") ||
    !knownHosts.split(/\r?\n/).some((line) => /^\S+ \S+ \S+/.test(line))
  )
    throw new CliError(
      "git-known-hosts-invalid",
      "ATLAS_RESTORE_GIT_KNOWN_HOSTS must hold known_hosts lines.",
    );
  if (!knownHosts.endsWith("\n")) knownHosts += "\n";
  return Object.freeze({ remote, sshKey, knownHosts });
}

async function mustGit(git, args, options, code, message) {
  const result = await git(args, options);
  if (result.code !== 0) throw new CliError(code, message);
  return result;
}

/** Fetches exactly `commit` (shallow) into `repo` and checks it out detached. */
export async function fetchBackupCommit({ git, work, repo, remote, commit }) {
  const template = join(work, "template");
  await mkdir(template, { mode: 0o700 });
  const failed = ["git-fetch-failed", "Could not fetch that backup commit."];
  await mustGit(
    git,
    ["init", "--quiet", `--template=${template}`, repo],
    { cwd: work },
    "git-init-failed",
    "Could not prepare the checkout.",
  );
  await mustGit(
    git,
    ["remote", "add", "origin", remote.url],
    { cwd: repo },
    "git-init-failed",
    "Could not prepare the checkout.",
  );
  await mustGit(
    git,
    ["fetch", "--quiet", "--depth", "1", "--no-tags", "origin", commit],
    { cwd: repo, timeoutMs: NETWORK_TIMEOUT_MS },
    ...failed,
  );
  await mustGit(
    git,
    ["checkout", "--quiet", "--detach", "FETCH_HEAD"],
    { cwd: repo },
    ...failed,
  );
  const head = await mustGit(
    git,
    ["rev-parse", "--verify", "HEAD^{commit}"],
    { cwd: repo },
    ...failed,
  );
  if (head.stdout.toString("utf8").trim() !== commit)
    throw new CliError(
      "git-commit-mismatch",
      "The checkout is not the requested commit.",
    );
}

// Runs in progress in this process, for the signal handlers.
const ACTIVE = new Set();
export function cleanupActiveRestoreJobs() {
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
      /* the replica's file system goes with it */
    }
  }
  ACTIVE.clear();
}

/**
 * One job execution. `deps` replaces the temp root, the git runner, the
 * restore itself (`runRestore`) and admits file:// remotes
 * (`allowFileRemote`), for tests only.
 */
/**
 * The job's report: documents by ID only, never a path or title, because the
 * console log goes to Log Analytics.
 */
export const formatRestoreJobReport = (report) =>
  (report.test ? formatRestoreTest : formatRestoreReport)(report, {
    titles: false,
  });

export async function runRestoreJob({ argv, env, deps = {} }) {
  const args = parseRestoreJobArgs(argv);
  const config =
    args.commit === null
      ? null
      : loadRestoreJobEnvironment(env, {
          allowFileRemote: deps.allowFileRemote === true,
        });
  const restoreEnv = Object.fromEntries(
    RESTORE_VARIABLES.filter((name) => env[name] !== undefined).map((name) => [
      name,
      env[name],
    ]),
  );
  const runRestore = deps.runRestore ?? runRestoreCli;
  if (args.commit === null)
    return runRestore({ argv: args.restoreArgs, env: restoreEnv });
  const run = { work: null, keyPath: null, groups: new Set() };
  try {
    run.work = await mkdtemp(join(deps.tmpRoot ?? tmpdir(), WORK_PREFIX));
    ACTIVE.add(run);
    const work = run.work;
    await chmod(work, 0o700);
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
    await writeExclusive(globalConfig, Buffer.alloc(0));
    let sshConfigPath = null;
    if (config.sshKey !== null) {
      run.keyPath = join(ssh, "read_key");
      const knownHostsPath = join(ssh, "known_hosts");
      await writeExclusive(run.keyPath, Buffer.from(config.sshKey, "utf8"));
      await writeExclusive(knownHostsPath, Buffer.from(config.knownHosts));
      sshConfigPath = join(ssh, "config");
      await writeExclusive(
        sshConfigPath,
        Buffer.from(sshConfigText({ keyPath: run.keyPath, knownHostsPath })),
      );
    }
    const git = (deps.createGitRunner ?? createGitRunner)({
      env: gitEnvironment({
        path: env.PATH,
        home,
        globalConfig,
        ceiling: dirname(work),
        sshConfigPath,
        transport: config.remote.transport,
        // Nothing is committed; git only needs some identity.
        author: {
          name: "Atlas restore",
          email: "atlas-restore@noreply.invalid",
        },
      }),
      transport: config.remote.transport,
      groups: run.groups,
    });
    const repo = join(work, "backup");
    let failure = null;
    try {
      await fetchBackupCommit({
        git,
        work,
        repo,
        remote: config.remote,
        commit: args.commit,
      });
    } catch (error) {
      // A backup that cannot be fetched is what a restore test is there to find.
      if (!args.test || !FETCH_FAULTS.has(error?.code)) throw error;
      failure = error;
    }
    // The key is not needed once the commit is checked out.
    if (run.keyPath) await rm(run.keyPath, { force: true });
    return await runRestore({
      argv: [...args.restoreArgs, "--backup", repo],
      env: restoreEnv,
      cwd: work,
      ...(args.test ? { commit: args.commit, failure } : {}),
    });
  } finally {
    ACTIVE.delete(run);
    for (const pid of run.groups) killProcessGroup(pid);
    if (run.keyPath) await rm(run.keyPath, { force: true }).catch(() => {});
    if (run.work) await rm(run.work, { recursive: true, force: true });
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  for (const [signal, code] of Object.entries(SIGNAL_EXIT_CODES))
    process.on(signal, () => {
      cleanupActiveRestoreJobs();
      console.error(
        `The restore was interrupted (${signal}); the key and the checkout were removed. Items already applied stay applied; a preview reruns safely.`,
      );
      process.exit(code);
    });
  try {
    const report = await runRestoreJob({
      argv: process.argv.slice(2),
      env: process.env,
    });
    console.log(formatRestoreJobReport(report));
    if (restoreFailed(report)) process.exitCode = 1;
  } catch (error) {
    // Codes and fixed messages only: never a connection string, key, token or YAML.
    const code =
      typeof error?.code === "string" ? error.code : "restore-failed";
    const message =
      error instanceof RestoreCliError || error instanceof CliError
        ? error.message
        : `Restore failed (${code}).`;
    console.error(`${message} (${code})`);
    process.exitCode = code === "usage" ? 2 : 1;
  }
}
