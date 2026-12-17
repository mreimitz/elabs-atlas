import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, realpath, stat } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";

/**
 * Output-directory safety shared by the operator export CLI
 * (scripts/export-managed.mjs) and the backup CLIs (scripts/backup-*.mjs):
 * the output directory must not exist and is created by the CLI itself
 * (mode 0700) inside a parent owned by the operator or root that others
 * cannot tamper with; every file is created exclusively (O_CREAT|O_EXCL|
 * O_NOFOLLOW, mode 0600), never through a symlink, and re-read to check its
 * hash. Errors carry a code and a fixed message, never data.
 */
export class CliError extends Error {
  constructor(code, message) {
    super(message ?? code);
    this.code = code;
  }
}

/**
 * Why a parent directory is unsafe to create --out in, or null when it is safe:
 * it must be a real directory owned by the current user or root, and if group
 * or others may write to it, the sticky bit must stop them from replacing
 * entries they do not own. uid is null where POSIX ownership is unavailable;
 * the export then refuses rather than guessing.
 */
export function unsafeParentReason(info, uid) {
  if (!info?.isDirectory())
    return "The parent of --out must be an existing directory.";
  if (uid === null)
    return "Ownership of the parent of --out cannot be verified on this platform.";
  if (info.uid !== uid && info.uid !== 0)
    return "The parent of --out must be owned by you or root.";
  if ((info.mode & 0o022) !== 0 && (info.mode & 0o1000) === 0)
    return "The parent of --out is writable by others without the sticky bit.";
  return null;
}

/**
 * --out must not exist; the export creates it (mode 0700) inside a safe parent.
 * Any existing entry, even an empty directory or a symlink, is refused, so no
 * other process can have prepared or redirected the tree beforehand.
 */
export async function checkOutputDirectory(
  out,
  cwd = process.cwd(),
  uid = typeof process.getuid === "function" ? process.getuid() : null,
) {
  const resolved = resolve(cwd, out),
    name = basename(resolved);
  if (!name || name === "." || name === "..")
    throw new CliError("out-invalid", "--out must name a new directory.");
  let parent;
  try {
    parent = await realpath(dirname(resolved));
  } catch {
    throw new CliError(
      "out-invalid",
      "The parent of --out must be an existing directory.",
    );
  }
  const reason = unsafeParentReason(await stat(parent).catch(() => null), uid);
  if (reason) throw new CliError("out-invalid", reason);
  const absolute = join(parent, name);
  try {
    await lstat(absolute);
  } catch (error) {
    if (error?.code === "ENOENT") return { absolute, uid };
    throw new CliError("out-invalid", "Cannot inspect --out.");
  }
  throw new CliError(
    "out-exists",
    "--out already exists. The export only writes into a directory it creates itself.",
  );
}

/** Relative POSIX path produced by a service; anything else is refused. */
export function safeRelativePath(path) {
  if (
    typeof path !== "string" ||
    !path.length ||
    Buffer.byteLength(path) > 1024 ||
    !path.isWellFormed() ||
    path.startsWith("/") ||
    path.includes("\\") ||
    [...path].some((ch) => ch.codePointAt(0) < 32 || ch.codePointAt(0) === 127)
  )
    throw new CliError("path-invalid", "Refused an unsafe export path.");
  const segments = path.split("/");
  if (segments.some((s) => s === "" || s === "." || s === ".."))
    throw new CliError("path-invalid", "Refused an unsafe export path.");
  return segments;
}

export const hashOf = (bytes) =>
  `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
const EXCLUSIVE =
  constants.O_WRONLY |
  constants.O_CREAT |
  constants.O_EXCL |
  constants.O_NOFOLLOW;

async function realDirectory(path) {
  const info = await lstat(path);
  if (info.isSymbolicLink() || !info.isDirectory())
    throw new CliError("path-invalid", "An export directory was replaced.");
}

/**
 * Creates one file exclusively with mode 0600, never through a symlink, and
 * syncs it to the disk. `durable: false` leaves the sync out, for files in a
 * temporary directory that no one needs after a crash.
 */
export async function writeExclusive(path, bytes, { durable = true } = {}) {
  const handle = await open(path, EXCLUSIVE, 0o600).catch((error) => {
    throw new CliError(
      error?.code === "EEXIST" ? "file-exists" : "write-failed",
      "Could not create an export file exclusively.",
    );
  });
  try {
    await handle.writeFile(bytes);
    if (durable) await handle.sync();
  } finally {
    await handle.close();
  }
}

/** SHA-256 and size of a regular file, read without following a symlink. */
export async function hashFile(path) {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    if (!(await handle.stat()).isFile())
      throw new CliError("path-invalid", "Refused an unsafe export path.");
    const hash = createHash("sha256");
    let size = 0;
    for await (const chunk of handle.createReadStream({ autoClose: false })) {
      hash.update(chunk);
      size += chunk.byteLength;
    }
    return { contentHash: `sha256:${hash.digest("hex")}`, byteLength: size };
  } finally {
    await handle.close();
  }
}

/**
 * Creates the checked output directory non-recursively and exclusively (mode
 * 0700) and proves it is the empty real directory that was checked. Returns
 * its real path.
 */
export async function createOutputRoot(target) {
  await mkdir(target.absolute, { mode: 0o700 }).catch((error) => {
    throw new CliError(
      error?.code === "EEXIST" ? "out-exists" : "write-failed",
      "Could not create --out.",
    );
  });
  const created = await lstat(target.absolute);
  if (
    created.isSymbolicLink() ||
    !created.isDirectory() ||
    (target.uid != null && created.uid !== target.uid)
  )
    throw new CliError("path-invalid", "--out was replaced.");
  const root = await realpath(target.absolute);
  if (root !== target.absolute || (await readdir(root)).length)
    throw new CliError("path-invalid", "--out was replaced.");
  return root;
}

/**
 * Writes one file at a service-produced relative path under root: creates
 * every intermediate directory itself (0700) and refuses any that resolves
 * elsewhere, checks the bytes against contentHash, creates the file
 * exclusively and re-reads it to compare the hash again. `reserved` names
 * top-level entries no document path may start with (the manifest); `durable`
 * is writeExclusive's.
 */
export async function writeTreeFile(
  root,
  { path, bytes, contentHash },
  { reserved = [], durable = true } = {},
) {
  const segments = safeRelativePath(path);
  if (reserved.includes(segments[0]))
    throw new CliError("path-invalid", "Refused an unsafe export path.");
  let dir = root;
  for (const segment of segments.slice(0, -1)) {
    dir = join(dir, segment);
    await mkdir(dir, { mode: 0o700 }).catch((error) => {
      if (error?.code !== "EEXIST") throw error;
    });
    await realDirectory(dir);
  }
  // The parent must resolve exactly where we expect: no symlinked component.
  if ((await realpath(dir)) !== dir)
    throw new CliError(
      "path-invalid",
      "An export directory resolves outside --out.",
    );
  if (hashOf(bytes) !== contentHash)
    throw new CliError("hash-mismatch", "Exported bytes changed.");
  const destination = join(root, ...segments);
  await writeExclusive(destination, bytes, { durable });
  if ((await hashFile(destination)).contentHash !== contentHash)
    throw new CliError(
      "hash-mismatch",
      "A written file does not match its revision hash.",
    );
  return destination;
}
