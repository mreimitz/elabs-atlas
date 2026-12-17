import { lstat, readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createBackupStore } from "../server/managed/backup-store.mjs";
import {
  BACKUP_HARD_LIMITS,
  BACKUP_MANIFEST_NAME,
  createBackupExportServices,
} from "../server/managed/backup-export-services.mjs";
import {
  CliError,
  checkOutputDirectory,
  createOutputRoot,
  hashFile,
  hashOf,
  writeExclusive,
  writeTreeFile,
} from "./managed-output.mjs";

/**
 * Unattended backup export of every live managed document, private drafts
 * and Personal areas included (owner decisions 2026-10-05), into a new
 * directory. Authority is the dedicated backup database credential
 * (ATLAS_BACKUP_DATABASE_URL, role `atlas_backup`), not a person: no
 * session, no Entra or Graph call, no policy action, no HTTP route.
 *
 *   ATLAS_BACKUP_DATABASE_URL=postgresql://atlas_backup@host/db \
 *   ATLAS_BACKUP_TENANT_ID=<entra tenant uuid> \
 *   node scripts/backup-managed.mjs --out <new dir>
 *
 * --out must not exist; it is created with mode 0700 inside a safe parent,
 * every file is created exclusively with mode 0600 and re-read to check its
 * hash, the manifest is written last, the whole tree is verified, and only
 * then is the run recorded in backup_runs (destination 'directory'). Prints
 * one JSON line. Exit 2 is a usage error, 1 a refused or failed run. Errors
 * print codes and fixed messages only, never YAML, credentials or connection
 * strings.
 */
export const BackupCliError = CliError;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const LOOPBACK = ["127.0.0.1", "localhost", "[::1]", "::1"];
const USAGE =
  "Usage: node scripts/backup-managed.mjs --out <new dir, must not exist>";

export function parseBackupArgs(argv) {
  let out = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--out") {
      const value = argv[++i];
      if (value === undefined || value.startsWith("--"))
        throw new CliError("usage", `--out needs a value. ${USAGE}`);
      if (out !== null) throw new CliError("usage", "--out was given twice.");
      out = value;
    } else throw new CliError("usage", `Unexpected argument. ${USAGE}`);
  }
  if (out === null || !out.length)
    throw new CliError(
      "usage",
      `--out is required: a directory that does not exist yet. ${USAGE}`,
    );
  return { out };
}

const DATABASE_URL_INVALID =
  "ATLAS_BACKUP_DATABASE_URL must be a postgres:// or postgresql:// URL with host, user and database and no query parameters.";
function limitFrom(env, name, max) {
  const raw = env[name];
  if (raw === undefined || raw === "") return undefined;
  if (!/^[1-9][0-9]{0,11}$/.test(raw) || Number(raw) > max)
    throw new CliError(
      "backup-config-invalid",
      `${name} must be a positive integer of at most ${max}.`,
    );
  return Number(raw);
}

/** Explicit configuration only: no PG* defaults and no ambient identity. */
export function loadBackupEnvironment(env) {
  const connectionString = env.ATLAS_BACKUP_DATABASE_URL;
  if (!connectionString)
    throw new CliError(
      "database-config-required",
      "Set ATLAS_BACKUP_DATABASE_URL to the managed database (the atlas_backup role). The backup never falls back to defaults.",
    );
  let url;
  try {
    url = new URL(connectionString);
  } catch {
    throw new CliError("database-config-required", DATABASE_URL_INVALID);
  }
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !url.hostname ||
    !url.username ||
    url.pathname.length < 2 ||
    url.search !== "" ||
    url.hash !== ""
  )
    throw new CliError("database-config-required", DATABASE_URL_INVALID);
  const tls = env.ATLAS_BACKUP_DATABASE_TLS ?? "verify";
  if (!["verify", "disable"].includes(tls))
    throw new CliError(
      "database-config-required",
      "ATLAS_BACKUP_DATABASE_TLS must be verify or disable.",
    );
  if (tls === "disable" && !LOOPBACK.includes(url.hostname))
    throw new CliError(
      "database-config-required",
      "ATLAS_BACKUP_DATABASE_TLS=disable is allowed only for a loopback database.",
    );
  const tenantId = env.ATLAS_BACKUP_TENANT_ID;
  if (!UUID.test(tenantId ?? ""))
    throw new CliError(
      "tenant-required",
      "Set ATLAS_BACKUP_TENANT_ID to the Entra tenant ID (a lowercase UUID).",
    );
  return Object.freeze({
    connectionString,
    caPath: env.ATLAS_BACKUP_DATABASE_CA || null,
    tls,
    tenantId,
    limits: Object.freeze({
      maxDocuments: limitFrom(
        env,
        "ATLAS_BACKUP_MAX_DOCUMENTS",
        BACKUP_HARD_LIMITS.maxDocuments,
      ),
      maxTotalBytes: limitFrom(
        env,
        "ATLAS_BACKUP_MAX_BYTES",
        BACKUP_HARD_LIMITS.maxTotalBytes,
      ),
      maxHistoryFiles: limitFrom(
        env,
        "ATLAS_BACKUP_MAX_HISTORY_FILES",
        BACKUP_HARD_LIMITS.maxHistoryFiles,
      ),
      maxHistoryBytes: limitFrom(
        env,
        "ATLAS_BACKUP_MAX_HISTORY_BYTES",
        BACKUP_HARD_LIMITS.maxHistoryBytes,
      ),
    }),
  });
}

/** Every regular file below root as relative POSIX paths; anything but files and real directories is refused. */
export async function listTree(root, skip = new Set()) {
  const files = [];
  const walk = async (dir, prefix) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (!prefix && skip.has(entry.name)) continue;
      const info = await lstat(join(dir, entry.name));
      if (info.isDirectory()) await walk(join(dir, entry.name), rel);
      else if (info.isFile()) files.push(rel);
      else
        throw new CliError(
          "verify-failed",
          "The backup directory holds an unexpected entry.",
        );
    }
  };
  await walk(root, "");
  return files.sort();
}

/**
 * The file writer the backup service drives. It creates --out on first use
 * (after re-checking it), writes documents and the manifest exclusively, and
 * verify() re-reads the whole tree: exactly the planned files plus the
 * manifest, each with its recorded hash and length. `durable: false` does not
 * sync each file to the disk (the nightly job's temporary directory).
 */
export function createBackupWriter(
  out,
  cwd = process.cwd(),
  { durable = true } = {},
) {
  let root = null;
  const ensureRoot = async () =>
    (root ??= await createOutputRoot(await checkOutputDirectory(out, cwd)));
  return {
    get root() {
      return root;
    },
    async writeDocument(file) {
      await writeTreeFile(await ensureRoot(), file, {
        reserved: [BACKUP_MANIFEST_NAME],
        durable,
      });
    },
    async writeManifest({ name, bytes, digest }) {
      if (name !== BACKUP_MANIFEST_NAME || hashOf(bytes) !== digest)
        throw new CliError("hash-mismatch", "The manifest changed.");
      const path = join(await ensureRoot(), name);
      await writeExclusive(path, bytes, { durable });
      if ((await hashFile(path)).contentHash !== digest)
        throw new CliError(
          "hash-mismatch",
          "The written manifest does not match its digest.",
        );
    },
    async verify({ documents, manifest }) {
      const base = await ensureRoot();
      const expected = new Map(documents.map((d) => [d.path, d]));
      expected.set(manifest.name, {
        contentHash: manifest.digest,
        byteLength: manifest.byteLength,
      });
      const present = await listTree(base);
      if (
        present.length !== expected.size ||
        present.some((p) => !expected.has(p))
      )
        throw new CliError(
          "verify-failed",
          "The backup directory does not hold exactly the planned files.",
        );
      for (const path of present) {
        const want = expected.get(path),
          got = await hashFile(join(base, ...path.split("/")));
        if (
          got.contentHash !== want.contentHash ||
          got.byteLength !== want.byteLength
        )
          throw new CliError(
            "verify-failed",
            "A backup file does not match its recorded hash.",
          );
      }
    },
  };
}

/**
 * Gives the export the files an earlier backup in `root` already holds, so
 * unchanged history is not read from the database again. A file that is
 * missing, not a regular file or of another length is null; the export checks
 * the hash of every file it takes.
 */
export function previousBackup(root) {
  return async ({ path, byteLength }) => {
    const file = join(root, ...path.split("/"));
    try {
      const info = await lstat(file);
      if (!info.isFile() || info.size !== byteLength) return null;
      return await readFile(file);
    } catch {
      return null;
    }
  };
}

/**
 * Opens the backup with the environment's database settings.
 * `exportTo(out, {previous, durable})` writes and verifies one complete backup into
 * the new directory `out`, taking unchanged history from the directory of the
 * previous backup when one is given, and records nothing (`durable` is
 * createBackupWriter's);
 * `record({exported, destination, gitCommit})` then records the run row, and
 * the caller calls it only once the destination holds the backup. Used by this CLI (destination 'directory') and by
 * scripts/backup-nightly.mjs (destination 'git'). Call close() afterwards.
 */
export async function openBackup({ env, cwd = process.cwd(), deps = {} }) {
  const config = loadBackupEnvironment(env);
  let ssl = { rejectUnauthorized: true };
  if (config.tls === "disable") ssl = false;
  else if (config.caPath)
    try {
      ssl = {
        rejectUnauthorized: true,
        ca: await readFile(resolve(cwd, config.caPath), "utf8"),
      };
    } catch {
      throw new CliError(
        "database-config-required",
        "ATLAS_BACKUP_DATABASE_CA is unreadable.",
      );
    }
  const store = (deps.createStore ?? createBackupStore)({
    connectionString: config.connectionString,
    ssl,
  });
  let backups;
  try {
    backups = createBackupExportServices({
      store,
      tenantId: config.tenantId,
      limits: config.limits,
    });
  } catch (error) {
    await store.close();
    throw error;
  }
  return Object.freeze({
    exportTo: (out, { previous = null, durable = true } = {}) =>
      backups.exportBackup({
        writer: createBackupWriter(out, cwd, { durable }),
        ...(previous === null ? {} : { reuse: previousBackup(previous) }),
      }),
    record: ({ exported, destination, gitCommit = null }) =>
      backups.recordRun({ exported, destination, gitCommit }),
    close: () => store.close(),
  });
}

export async function runBackupCli({
  argv,
  env,
  cwd = process.cwd(),
  deps = {},
}) {
  const args = parseBackupArgs(argv);
  loadBackupEnvironment(env);
  // Checked before any database work, and again when the writer creates it.
  await checkOutputDirectory(args.out, cwd);
  const backup = await openBackup({ env, cwd, deps });
  try {
    const exported = await backup.exportTo(args.out);
    // The directory is complete and verified: only now is the run recorded.
    return await backup.record({ exported, destination: "directory" });
  } finally {
    await backup.close();
  }
}

const MESSAGES = Object.freeze({
  "backup-capacity-exceeded":
    "The backup exceeds its document, byte or folder limit. Nothing was recorded; raise ATLAS_BACKUP_MAX_DOCUMENTS or ATLAS_BACKUP_MAX_BYTES deliberately.",
  "backup-history-capacity-exceeded":
    "The review history and content details exceed their file or byte limit. Nothing was recorded; raise ATLAS_BACKUP_MAX_HISTORY_FILES or ATLAS_BACKUP_MAX_HISTORY_BYTES deliberately.",
  "backup-schema-unsupported":
    "The database schema is not the version this backup supports.",
  "backup-grant-missing":
    "The backup database role lacks a required grant (infra/azure/sql/30-backup-role.sql).",
  "backup-inconsistent":
    "The database returned inconsistent content. Nothing was recorded.",
  "backup-integrity-failed":
    "Stored bytes do not match their content hash. Nothing was recorded.",
  "invalid-store-config": "The backup database configuration is invalid.",
  "store-unavailable": "The backup database is unavailable.",
  "transaction-retry-required":
    "The backup database timed out or asked for a retry.",
});
/** One fixed line for an error: a code and a fixed message, never data. */
export function describeBackupError(error) {
  const code = typeof error?.code === "string" ? error.code : "backup-failed";
  const message =
    error instanceof CliError
      ? error.message
      : (MESSAGES[code] ?? `Backup failed (${code}).`);
  return { code, message };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    const report = await runBackupCli({
      argv: process.argv.slice(2),
      env: process.env,
    });
    console.log(JSON.stringify(report));
  } catch (error) {
    const { code, message } = describeBackupError(error);
    console.error(JSON.stringify({ backup: "failed", code, message }));
    process.exitCode = code === "usage" ? 2 : 1;
  }
}
