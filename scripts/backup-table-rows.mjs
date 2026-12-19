import { createReadStream } from "node:fs";
import {
  chmod,
  lstat,
  open,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
} from "node:fs/promises";
import { createInterface } from "node:readline";
import { createGunzip, createGzip } from "node:zlib";
import { once } from "node:events";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  DUMP_FILE,
  dumpFileName,
  readDumpLines,
  writeTableRowsDump,
} from "../server/managed/table-rows-dump.mjs";
import { createBackupStore } from "../server/managed/backup-store.mjs";
import {
  describeBackupError,
  loadBackupEnvironment,
} from "./backup-managed.mjs";
import { CliError } from "./managed-output.mjs";

/**
 * The nightly row dump of user tables (DG-584, contract RS-45 section 4.6),
 * outside git: the rows, their links and their change log of every table, in
 * one file `table-rows-<YYYY-MM-DD>.dump` (gzip of the lines of
 * server/managed/table-rows-dump.mjs). The nightly git export keeps the
 * definitions; this keeps what the git export cannot hold. Same credential
 * and environment as the git export (ATLAS_BACKUP_DATABASE_URL,
 * ATLAS_BACKUP_TENANT_ID: the `atlas_backup` role, SELECT only).
 *
 *   node scripts/backup-table-rows.mjs --out-dir <existing private directory> [--keep-days <n>]
 *
 * The file is written to a hidden partial name (mode 0600, exclusive), read
 * back and verified, and only then renamed into place; a failure leaves no
 * `table-rows-*.dump`. A second run on the same day replaces that day's
 * file. Dumps older than --keep-days (default 35, at most 3650) are deleted
 * after a successful run: that is how an erased row leaves the backups
 * (contract section 4.6). Prints one JSON line; exit 2 is a usage error, 1 a
 * refused or failed run.
 */
export const DEFAULT_KEEP_DAYS = 35;
const USAGE =
  "Usage: node scripts/backup-table-rows.mjs --out-dir <existing private directory> [--keep-days <n>]";

export function parseDumpArgs(argv) {
  let outDir = null,
    keepDays = DEFAULT_KEEP_DAYS;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--out-dir" || arg === "--keep-days") {
      const value = argv[++i];
      if (value === undefined || value.startsWith("--"))
        throw new CliError("usage", `${arg} needs a value. ${USAGE}`);
      if (arg === "--out-dir") {
        if (outDir !== null) throw new CliError("usage", "--out-dir twice.");
        outDir = value;
      } else {
        if (!/^[1-9][0-9]{0,3}$/.test(value) || Number(value) > 3650)
          throw new CliError(
            "usage",
            "--keep-days must be a whole number from 1 to 3650.",
          );
        keepDays = Number(value);
      }
    } else throw new CliError("usage", `Unexpected argument. ${USAGE}`);
  }
  if (!outDir) throw new CliError("usage", `--out-dir is required. ${USAGE}`);
  return { outDir, keepDays };
}

/** The directory must be a real directory that neither group nor others may write to. */
export async function checkDumpDirectory(dir, cwd) {
  const path = resolve(cwd, dir);
  let info;
  try {
    info = await lstat(path);
  } catch {
    throw new CliError("out-dir-missing", "The dump directory does not exist.");
  }
  if (!info.isDirectory() || info.isSymbolicLink())
    throw new CliError("out-dir-unsafe", "The dump path is not a directory.");
  if (process.getuid && info.uid !== process.getuid() && info.uid !== 0)
    throw new CliError("out-dir-unsafe", "The dump directory is not yours.");
  if (info.mode & 0o022)
    throw new CliError(
      "out-dir-unsafe",
      "The dump directory must not be writable by group or others (chmod 700).",
    );
  return await realpath(path);
}

/** The lines of a dump file (gzip), for the check and the restore. */
export async function* dumpFileLines(path) {
  const input = createReadStream(path).pipe(createGunzip());
  const rl = createInterface({ input, crlfDelay: Infinity });
  try {
    for await (const line of rl) yield line;
  } catch {
    throw new CliError(
      "table-rows-dump-invalid",
      "The dump file is unreadable.",
    );
  }
}

/** Reads a dump file back: gzip, shape, digest and counts. Answers `{header, counts}`. */
export async function verifyDumpFile(path) {
  return await readDumpLines(dumpFileLines(path), () => {});
}

export async function runTableRowsDump({
  argv,
  env,
  cwd = process.cwd(),
  now = new Date(),
  deps = {},
}) {
  const args = parseDumpArgs(argv);
  const config = loadBackupEnvironment(env);
  const dir = await checkDumpDirectory(args.outDir, cwd);
  const name = dumpFileName(now);
  const partial = join(dir, `.${name}.partial`);
  let ssl = { rejectUnauthorized: true };
  if (config.tls === "disable") ssl = false;
  else if (config.caPath)
    ssl = {
      rejectUnauthorized: true,
      ca: await readFile(resolve(cwd, config.caPath), "utf8"),
    };
  const store = (deps.createStore ?? createBackupStore)({
    connectionString: config.connectionString,
    ssl,
  });
  let handle = null;
  try {
    await rm(partial, { force: true });
    handle = await open(partial, "wx", 0o600);
    const gzip = createGzip();
    const sink = handle.createWriteStream();
    gzip.pipe(sink);
    const finished = once(sink, "close");
    const written = await store.snapshot(async (tx) =>
      writeTableRowsDump(tx, {
        tenantId: config.tenantId,
        takenAt: now,
        emit: async (text) => {
          if (!gzip.write(text)) await once(gzip, "drain");
        },
      }),
    );
    gzip.end();
    await finished;
    handle = null;
    const back = await verifyDumpFile(partial);
    if (
      back.header.tenantId !== config.tenantId ||
      ["stores", "rows", "links", "changes"].some(
        (k) => back.counts[k] !== written.counts[k],
      )
    )
      throw new CliError(
        "table-rows-dump-invalid",
        "The dump did not read back.",
      );
    await chmod(partial, 0o600);
    await rename(partial, join(dir, name));
    const removed = await pruneDumps(dir, now, args.keepDays);
    return {
      tableRowsDump: "written",
      file: name,
      ...written.counts,
      sha256: written.sha256,
      removed,
    };
  } catch (error) {
    await handle?.close().catch(() => {});
    await rm(partial, { force: true }).catch(() => {});
    throw error;
  } finally {
    await store.close();
  }
}

/** Deletes `table-rows-*.dump` files dated before `keepDays` days ago; answers their names. */
export async function pruneDumps(dir, now, keepDays) {
  const limit = new Date(now);
  limit.setUTCHours(0, 0, 0, 0);
  limit.setUTCDate(limit.getUTCDate() - keepDays);
  const removed = [];
  for (const entry of (await readdir(dir)).sort()) {
    const m = DUMP_FILE.exec(entry);
    if (!m || new Date(`${m[1]}T00:00:00Z`) >= limit) continue;
    const path = join(dir, entry);
    if ((await lstat(path)).isFile()) {
      await rm(path);
      removed.push(entry);
    }
  }
  return removed;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    console.log(
      JSON.stringify(
        await runTableRowsDump({
          argv: process.argv.slice(2),
          env: process.env,
        }),
      ),
    );
  } catch (error) {
    const { code, message } = describeBackupError(error);
    console.error(JSON.stringify({ tableRowsDump: "failed", code, message }));
    process.exitCode = code === "usage" ? 2 : 1;
  }
}
