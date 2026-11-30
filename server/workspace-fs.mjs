/**
 * DG-21 — the Atlas workspace on disk (plan V5, V6, §3, §9.1–9.2). Node ESM, no HTTP. Local
 * mode's Vite middleware and MCP server called it until DG-113 removed them; the catalog and
 * component file layers, repository scripts and tests call it now, with the same safety.
 *
 * Safety rules, enforced here and nowhere else:
 * - every path is relative to `ROOT`; `..`, absolute paths and symlinks that resolve outside
 *   `ROOT` are refused with a 400 (`safe`);
 * - nothing is ever removed: `trash` moves to `_trash/<timestamp>-<name>` (git-ignored);
 * - `write` and `move` never replace an existing file with different content unless the call
 *   says so (`overwrite`, or `base` = the mtime the caller last saw);
 * - writes are atomic: a dot-named `.tmp` file beside the target, then `rename`.
 */
import { releasePath } from "./component-lifecycle.mjs";
import { Buffer } from "node:buffer";
import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import process from "node:process";
import { isAlias, isScalar, parseDocument } from "yaml";

const run = promisify(execFile);

/** The workspace folder: `apps/diagram/workspace`. */
export const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../workspace",
);
/** Where `trash` moves things. Git-ignored (`apps/diagram/.gitignore`). */
export const TRASH = "_trash";
/** Where a reusable diagram naturally lives (`ref: ws/components/…`); it cannot be moved or trashed. */
export const COMPONENTS = "components";
/** A diagram's text; the same cap as the app's share links (`io/share-url.ts`). */
export const MAX_TEXT_BYTES = 1_000_000;
/** A thumbnail PNG (a small raster: a few dozen KB; the cap only refuses a runaway). */
export const MAX_THUMB_BYTES = 1_000_000;

const DIAGRAM_FILE = /\.ya?ml$/i;
const THUMB_SUFFIX = ".thumb.png";
const PNG_DATA_URL = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/;
const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);
const SHA = /^[0-9a-f]{7,40}$/i;

/** A refusal with an HTTP status; `extra` is merged into the JSON error body. */
export class WorkspaceError extends Error {
  /**
   * @param {number} status
   * @param {string} message
   * @param {Record<string, unknown>} [extra]
   */
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

const refuse = (message) => new WorkspaceError(400, message);
const notFound = (rel) => new WorkspaceError(404, `Not found: ${rel}`);

/** `examples/a.yaml` → `examples/a.thumb.png`. */
export function thumbPathOf(rel) {
  return rel.replace(DIAGRAM_FILE, THUMB_SUFFIX);
}

/** Read the top-level string title using the same YAML rules as the editor. Invalid or
 * non-string titles fall back to the file name; never expose raw block-scalar syntax. */
export function titleOf(text) {
  try {
    const doc = parseDocument(text);
    if (doc.errors.length > 0) return null;
    const node = doc.get("title", true);
    // Resolve a single scalar alias without expanding collections. Cycles, unresolved aliases
    // and alias-heavy collections cannot trigger recursive expansion in this metadata read.
    const title = isAlias(node) ? node.resolve(doc) : node;
    return isScalar(title) && typeof title.value === "string"
      ? title.value.trim() || null
      : null;
  } catch {
    return null;
  }
}

// The one shape predicate (DG-222) the starter seed and the Home lists share. Loaded on first
// use: a copy of the local server modules without the managed tree (the local test harnesses
// copy `server/` that way) has no manifest to tell apart and lists every YAML file.
let shapePredicate;
async function manifestShape() {
  shapePredicate ??= import("./managed/story-template-shape.mjs").then(
    (module) => module.isPresentationTemplateManifest,
    (error) => {
      if (error?.code === "ERR_MODULE_NOT_FOUND") return () => false;
      throw error;
    },
  );
  return shapePredicate;
}

/** Whether the text is a story-template manifest (DG-222), never a diagram. Invalid YAML
 * (or alias expansion past the YAML library's limit) is not one: it stays listed as before. */
export async function isTemplateManifestText(text) {
  const isManifest = await manifestShape();
  try {
    const doc = parseDocument(text);
    return doc.errors.length === 0 && isManifest(doc.toJS());
  } catch {
    return false;
  }
}

// DG-348 - the active organization pack's starters folder, layered under the workspace for
// reads only (docs/organization-pack.md "Starters"). A workspace file always wins: it is the
// user's data. A pack file with no workspace counterpart is listed and readable; every write,
// move and trash acts on ROOT alone, so the pack folder is never written. The pack files are the
// starter listing's own (`organization-pack-starters.mjs`, links never followed) plus the
// thumbnail beside each. Loaded on first use; a copy of the local server modules without
// `pack/` beside its workspace (the local test harnesses) has no pack layer.
let packLayer;
async function packFiles() {
  packLayer ??= (async () => {
    const appRoot = path.dirname(ROOT);
    if (!(await statOrNull(path.join(appRoot, "pack")))?.isDirectory())
      return new Map();
    const [{ loadOrganizationPack }, starters] = await Promise.all([
      import("./organization-pack.mjs"),
      import("./organization-pack-starters.mjs"),
    ]);
    const pack = loadOrganizationPack({ root: appRoot });
    const files = new Map();
    for (const entry of [
      ...starters.layeredStarterContent({ root: appRoot, pack }),
      ...starters.layeredStarters({ root: appRoot, pack }),
    ]) {
      if (entry.origin === "base") continue;
      files.set(entry.key, entry.file);
      const thumb = thumbPathOf(entry.key);
      const thumbFile = thumbPathOf(entry.file);
      if (
        thumb !== entry.key &&
        (await fs.lstat(thumbFile).catch(() => null))?.isFile()
      )
        files.set(thumb, thumbFile);
    }
    return files;
  })();
  return packLayer;
}

/** The pack file behind a workspace path with no workspace file, or `null`. */
async function packFile(clean) {
  const file = (await packFiles()).get(clean);
  if (!file) return null;
  const stat = await fs.lstat(file).catch(() => null);
  return stat?.isFile() ? { file, stat } : null;
}

let realRoot;
async function rootReal() {
  realRoot ??= await fs.realpath(ROOT);
  return realRoot;
}

async function statOrNull(abs) {
  try {
    return await fs.stat(abs);
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
    throw error;
  }
}

/**
 * Resolve a workspace-relative path. Refuses (400) a non-string, NUL, an absolute path, any
 * `..` segment, and a path whose deepest existing ancestor is a symlink resolving outside ROOT.
 * @param {unknown} rel
 * @param {{ allowRoot?: boolean }} [options]
 * @returns {Promise<{ abs: string, rel: string }>}
 */
export async function safe(rel, { allowRoot = false } = {}) {
  if (typeof rel !== "string") throw refuse("A path is required.");
  if (rel.includes("\0")) throw refuse("The path contains a NUL character.");
  const slashed = rel.replace(/\\/g, "/");
  if (
    path.isAbsolute(rel) ||
    slashed.startsWith("/") ||
    /^[a-zA-Z]:/.test(slashed)
  ) {
    throw refuse("Absolute paths are not allowed.");
  }
  const parts = slashed
    .split("/")
    .filter((part) => part !== "" && part !== ".");
  if (parts.includes(".."))
    throw refuse("'..' is not allowed in a workspace path.");
  if (parts.length === 0 && !allowRoot) throw refuse("A path is required.");
  const abs = path.join(ROOT, ...parts);
  const root = await rootReal();
  for (let probe = abs; ; probe = path.dirname(probe)) {
    let real;
    try {
      real = await fs.realpath(probe);
    } catch (error) {
      if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
      if (path.dirname(probe) === probe) break;
      continue;
    }
    if (real !== root && !real.startsWith(root + path.sep)) {
      throw refuse("The path leaves the workspace.");
    }
    break;
  }
  return { abs, rel: parts.join("/") };
}

/**
 * An absolute path the watcher reported → its workspace path, or `null` when it is outside
 * ROOT, ROOT itself, inside `_trash/`, or a dotfile (atomic-write temp files, `.gitkeep`).
 */
export function relOf(abs) {
  const rel = path.relative(ROOT, abs);
  if (rel === "" || rel.startsWith("..") || path.isAbsolute(rel)) return null;
  const parts = rel.split(path.sep);
  if (parts[0] === TRASH || parts.some((part) => part.startsWith(".")))
    return null;
  return parts.join("/");
}

function refuseTrash(rel) {
  if (rel.split("/")[0] === TRASH)
    throw refuse(`Nothing is written into ${TRASH}/ directly.`);
}

/** Write through a temp file and a rename. DG-24's `catalog-fs.mjs` writes with it too. */
export async function atomicWrite(abs, text) {
  const tmp = path.join(
    path.dirname(abs),
    `.${path.basename(abs)}.${process.pid}.${Date.now()}.tmp`,
  );
  await fs.writeFile(tmp, text, "utf8");
  await fs.rename(tmp, abs);
}

/**
 * Every folder and diagram, sorted; `_trash/`, dotfiles and symlinks are skipped, and so is a
 * story-template manifest (DG-222 starter content the hosted seed publishes as a brand
 * template): it is not a diagram, so it is never listed as one.
 * @returns {Promise<{ folders: string[], files: Array<{ path: string, title: string | null,
 *   kind: "diagram" | "component", mtime: number, size: number, hasThumb: boolean }> }>}
 */
export async function list() {
  const folders = [];
  const files = [];
  async function walk(dirAbs, dirRel) {
    const entries = (await fs.readdir(dirAbs, { withFileTypes: true })).sort(
      (a, b) => a.name.localeCompare(b.name),
    );
    const names = new Set(entries.map((entry) => entry.name));
    for (const entry of entries) {
      if (entry.name.startsWith(".") || entry.isSymbolicLink()) continue;
      const rel = dirRel ? `${dirRel}/${entry.name}` : entry.name;
      if (rel === "atlas.config.yaml") continue;
      const abs = path.join(dirAbs, entry.name);
      if (entry.isDirectory()) {
        if (rel === TRASH) continue;
        folders.push(rel);
        await walk(abs, rel);
      } else if (entry.isFile() && DIAGRAM_FILE.test(entry.name)) {
        const [stat, text] = await Promise.all([
          fs.stat(abs),
          fs.readFile(abs, "utf8"),
        ]);
        if (await isTemplateManifestText(text)) continue;
        files.push({
          path: rel,
          title: titleOf(text),
          kind: rel.startsWith(`${COMPONENTS}/`) ? "component" : "diagram",
          mtime: stat.mtimeMs,
          size: stat.size,
          hasThumb: names.has(thumbPathOf(entry.name)),
        });
      }
    }
  }
  await walk(ROOT, "");
  // DG-348: the pack's starters a workspace file does not shadow, in the same order.
  const listed = new Set(files.map((file) => file.path));
  const known = new Set(folders);
  const layer = await packFiles();
  let added = false;
  for (const [rel, abs] of layer) {
    if (listed.has(rel) || !DIAGRAM_FILE.test(rel)) continue;
    if (await statOrNull(path.join(ROOT, ...rel.split("/")))) continue;
    const [stat, text] = await Promise.all([
      fs.stat(abs),
      fs.readFile(abs, "utf8"),
    ]);
    if (await isTemplateManifestText(text)) continue;
    const thumb = thumbPathOf(rel);
    files.push({
      path: rel,
      title: titleOf(text),
      kind: rel.startsWith(`${COMPONENTS}/`) ? "component" : "diagram",
      mtime: stat.mtimeMs,
      size: stat.size,
      hasThumb:
        layer.has(thumb) ||
        (await statOrNull(path.join(ROOT, ...thumb.split("/")))) !== null,
    });
    const parts = rel.split("/");
    for (let depth = 1; depth < parts.length; depth++) {
      const folder = parts.slice(0, depth).join("/");
      if (known.has(folder)) continue;
      folders.push(folder);
      known.add(folder);
    }
    added = true;
  }
  if (added) {
    // The walk's order: depth first, names compared per folder.
    const order = (a, b) => {
      const x = a.split("/");
      const y = b.split("/");
      for (let i = 0; i < Math.min(x.length, y.length); i++) {
        const byName = x[i].localeCompare(y[i]);
        if (byName !== 0) return byName;
      }
      return x.length - y.length;
    };
    folders.sort(order);
    files.sort((a, b) => order(a.path, b.path));
  }
  return { folders, files };
}

/**
 * The canonical workspace path of an existing file (its on-disk spelling), or for a pack
 * starter with no workspace file, its clean path.
 */
export async function canonicalRel(rel) {
  const { abs, rel: clean } = await safe(rel);
  let real;
  try {
    real = await fs.realpath(abs);
  } catch (error) {
    if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
    if (await packFile(clean)) return clean;
    throw error;
  }
  return path
    .relative(await rootReal(), real)
    .split(path.sep)
    .join("/");
}

/**
 * A file's content and mtime (any regular file inside ROOT: diagrams, thumbnails, README).
 * `text` is the UTF-8 text; a thumbnail is binary, so `bytes` carries the raw content.
 */
export async function read(rel) {
  const { abs, rel: clean } = await safe(rel);
  let stat = await statOrNull(abs);
  let from = abs;
  if (!stat) {
    // DG-348: a pack starter the workspace does not shadow (read-only).
    const shadow = await packFile(clean);
    if (shadow) ({ file: from, stat } = shadow);
  }
  if (!stat?.isFile()) throw notFound(clean);
  const bytes = await fs.readFile(from);
  return {
    path: clean,
    text: bytes.toString("utf8"),
    bytes,
    mtime: stat.mtimeMs,
    size: stat.size,
  };
}

/** The path checks every diagram write makes first: extension, then `_trash/`. */
function checkDiagramPath(clean) {
  if (!DIAGRAM_FILE.test(clean))
    throw refuse("Only .yaml and .yml files can be written.");
  refuseTrash(clean);
}

/** A folder in the way is always refused; with `exclusive`, so is any existing file. */
function checkOccupied(clean, stat, exclusive) {
  if (stat && !stat.isFile())
    throw new WorkspaceError(409, `${clean} is a folder.`);
  if (stat && exclusive) {
    throw new WorkspaceError(409, `${clean} already exists.`, {
      code: "exists",
      mtime: stat.mtimeMs,
    });
  }
}

/**
 * The cheap checks of a create-exclusive write, with no text: the same ones `write` makes
 * (extension, `_trash/`, a folder in the way, an existing file: 409 `exists` with its mtime).
 * `diagram_create` runs it before any mapping so a doomed create fails with the same error.
 */
export async function checkCreate(rel) {
  const { abs, rel: clean } = await safe(rel);
  checkDiagramPath(clean);
  const stat = await statOrNull(abs);
  checkOccupied(clean, stat ?? (await packFile(clean))?.stat, true);
  return clean;
}

/**
 * Write a diagram atomically. An existing file with different content is replaced only when
 * `overwrite` is set, or when `base` equals its current mtime (the autosave's check that
 * nobody else wrote it since); otherwise 409 `{ error, code: "exists" | "changed", mtime }`.
 * With `base` and no file on disk: 409 `code: "missing"` (it was moved or trashed meanwhile).
 * `exclusive` (a new file): any existing file is a 409 `exists`, even with the same text.
 * @param {string} rel
 * @param {string} text
 * @param {{ overwrite?: boolean, base?: number | null, exclusive?: boolean }} [options]
 */
export async function write(
  rel,
  text,
  { overwrite = false, base = null, exclusive = false } = {},
) {
  const { abs, rel: clean } = await safe(rel);
  checkDiagramPath(clean);
  if (typeof text !== "string")
    throw refuse("The body must be the file's text.");
  if (Buffer.byteLength(text, "utf8") > MAX_TEXT_BYTES) {
    throw new WorkspaceError(
      413,
      `The text is larger than ${MAX_TEXT_BYTES} bytes.`,
    );
  }
  const own = await statOrNull(abs);
  // DG-348: a pack starter with no workspace file counts as the current file; saving it writes
  // the workspace copy, never the pack file.
  const shadow = own ? null : await packFile(clean);
  const stat = own ?? shadow?.stat ?? null;
  checkOccupied(clean, stat, exclusive);
  if (!stat && base !== null) {
    throw new WorkspaceError(409, `${clean} is no longer on disk.`, {
      code: "missing",
    });
  }
  if (stat && !overwrite && stat.mtimeMs !== base) {
    const current = await fs.readFile(shadow?.file ?? abs, "utf8");
    if (current === text)
      return { path: clean, mtime: stat.mtimeMs, size: stat.size };
    throw base === null
      ? new WorkspaceError(409, `${clean} already exists.`, {
          code: "exists",
          mtime: stat.mtimeMs,
        })
      : new WorkspaceError(409, `${clean} changed on disk.`, {
          code: "changed",
          mtime: stat.mtimeMs,
        });
  }
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await atomicWrite(abs, text);
  const after = await fs.stat(abs);
  return { path: clean, mtime: after.mtimeMs, size: after.size };
}

/** Whether a file or folder exists at `rel` (a stat, no read). */
export async function exists(rel) {
  const { abs, rel: clean } = await safe(rel);
  return (await statOrNull(abs)) !== null || (await packFile(clean)) !== null;
}

/** Create a folder (and its parents). 409 when a file is in the way. */
export async function mkdir(rel) {
  const { abs, rel: clean } = await safe(rel);
  refuseTrash(clean);
  const stat = await statOrNull(abs);
  if (stat && !stat.isDirectory())
    throw new WorkspaceError(409, `${clean} is a file.`);
  await fs.mkdir(abs, { recursive: true });
  return { path: clean };
}

/**
 * Move or rename a diagram (with its thumbnail) or a folder. An existing target is replaced
 * only with `overwrite`, and then it is trashed first, never lost. `components/` itself stays.
 */
export async function move(from, to, { overwrite = false } = {}) {
  const source = await safe(from);
  const target = await safe(to);
  refuseTrash(target.rel);
  if (source.rel === COMPONENTS)
    throw refuse(`${COMPONENTS}/ cannot be moved.`);
  const stat = await statOrNull(source.abs);
  if (!stat) throw notFound(source.rel);
  if (stat.isFile() && !DIAGRAM_FILE.test(target.rel)) {
    throw refuse("A diagram must keep a .yaml or .yml name.");
  }
  if (target.rel === source.rel) return { from: source.rel, to: target.rel };
  if (target.rel.startsWith(`${source.rel}/`))
    throw refuse("A folder cannot move into itself.");
  const existing = await statOrNull(target.abs);
  // A case-only rename on a case-insensitive disk finds the source itself at the target.
  const sameFile =
    existing !== null &&
    (await fs.realpath(source.abs)) === (await fs.realpath(target.abs));
  if (existing && !sameFile) {
    if (!overwrite) {
      throw new WorkspaceError(409, `${target.rel} already exists.`, {
        code: "exists",
      });
    }
    await trash(target.rel);
  } else if (!existing && !overwrite && (await packFile(target.rel))) {
    // DG-348: a pack starter there is not hidden by a move without `overwrite`.
    throw new WorkspaceError(409, `${target.rel} already exists.`, {
      code: "exists",
    });
  }
  await fs.mkdir(path.dirname(target.abs), { recursive: true });
  await fs.rename(source.abs, target.abs);
  if (stat.isFile()) {
    if (await statOrNull(releasePath(source.abs)))
      await fs.rename(releasePath(source.abs), releasePath(target.abs));
    const thumb = path.join(
      path.dirname(source.abs),
      thumbPathOf(path.basename(source.abs)),
    );
    if (await statOrNull(thumb)) {
      await fs.rename(
        thumb,
        path.join(
          path.dirname(target.abs),
          thumbPathOf(path.basename(target.abs)),
        ),
      );
    }
  }
  return { from: source.rel, to: target.rel };
}

/** Move a diagram (with its thumbnail) or a folder to `_trash/<timestamp>-<name>`. */
export async function trash(rel) {
  const { abs, rel: clean } = await safe(rel);
  if (clean === COMPONENTS) throw refuse(`${COMPONENTS}/ cannot be trashed.`);
  refuseTrash(clean);
  const stat = await statOrNull(abs);
  if (!stat) throw notFound(clean);
  const bin = path.join(ROOT, TRASH);
  await fs.mkdir(bin, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  let name = `${stamp}-${path.basename(abs)}`;
  for (let n = 2; await statOrNull(path.join(bin, name)); n += 1) {
    name = `${stamp}-${n}-${path.basename(abs)}`;
  }
  await fs.rename(abs, path.join(bin, name));
  if (stat.isFile()) {
    if (await statOrNull(releasePath(abs)))
      await fs.rename(releasePath(abs), releasePath(path.join(bin, name)));
    const thumb = path.join(path.dirname(abs), thumbPathOf(path.basename(abs)));
    if (await statOrNull(thumb))
      await fs.rename(thumb, path.join(bin, thumbPathOf(name)));
  }
  return { path: clean, trashedTo: `${TRASH}/${name}` };
}

/**
 * Save `<name>.thumb.png` beside an existing diagram. `png` is a `data:image/png;base64,…`
 * URL (the request body is JSON). A PNG, not the exporter's SVG: the SVG inlines fonts and
 * icons (180–280 KB each), and thumbnails are committed with the diagrams (plan §9.2).
 */
export async function writeThumb(rel, png) {
  const { abs, rel: clean } = await safe(rel);
  if (!DIAGRAM_FILE.test(clean))
    throw refuse("A thumbnail belongs to a .yaml diagram.");
  refuseTrash(clean);
  if (!(await statOrNull(abs))?.isFile()) throw notFound(clean);
  const match = typeof png === "string" ? PNG_DATA_URL.exec(png) : null;
  const bytes = match ? Buffer.from(match[1], "base64") : null;
  if (
    !bytes ||
    !bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)
  ) {
    throw refuse("The thumbnail must be a PNG data URL.");
  }
  if (bytes.length > MAX_THUMB_BYTES) {
    throw new WorkspaceError(
      413,
      `The thumbnail is larger than ${MAX_THUMB_BYTES} bytes.`,
    );
  }
  const thumb = thumbPathOf(clean);
  await atomicWrite(path.join(ROOT, ...thumb.split("/")), bytes);
  return { path: thumb, size: bytes.length };
}

async function gitLog(abs) {
  const { stdout } = await run(
    "git",
    [
      "log",
      "--follow",
      "-n",
      "30",
      "--date=iso",
      "--format=%x1e%H%x1f%ad%x1f%s",
      "--name-only",
      "--",
      abs,
    ],
    { cwd: ROOT, maxBuffer: 4 * 1024 * 1024 },
  );
  return stdout
    .split("\x1e")
    .filter((record) => record.trim() !== "")
    .map((record) => {
      const [head, ...rest] = record.split("\n");
      const [sha, date, subject] = head.split("\x1f");
      // `--follow` crosses renames: the file's repo path at that commit, for `git show`.
      const file = rest.map((line) => line.trim()).find(Boolean) ?? null;
      return { sha, date, subject, file };
    });
}

/**
 * The last 30 commits that touched a file, newest first, across renames (`--follow`: the
 * examples keep their `src/examples/` history). `[]` outside Git or for an untracked file.
 * @returns {Promise<Array<{ sha: string, date: string, subject: string }>>}
 */
export async function versions(rel) {
  const { abs } = await safe(rel);
  try {
    return (await gitLog(abs)).map(({ sha, date, subject }) => ({
      sha,
      date,
      subject,
    }));
  } catch {
    return [];
  }
}

/** The file's text at `sha` (a commit from `versions`). */
export async function readVersion(rel, sha) {
  const { abs, rel: clean } = await safe(rel);
  if (typeof sha !== "string" || !SHA.test(sha))
    throw refuse("sha must be a commit hash.");
  let log;
  try {
    log = await gitLog(abs);
  } catch {
    throw new WorkspaceError(404, "The workspace is not in Git.");
  }
  const entry = log.find((version) =>
    version.sha.startsWith(sha.toLowerCase()),
  );
  if (!entry?.file)
    throw new WorkspaceError(404, `${clean} has no version ${sha}.`);
  const { stdout } = await run("git", ["show", `${entry.sha}:${entry.file}`], {
    cwd: ROOT,
    maxBuffer: 4 * 1024 * 1024,
  });
  return stdout;
}
