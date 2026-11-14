import { StoreError } from "./store-errors.mjs";
import { assetKind, assetKindMap } from "./asset-kinds.mjs";

/**
 * Readable, deterministic, collision-free relative file paths for exported
 * documents. Shared by the operator export (operator-export-services.mjs) and
 * the backup export (backup-export-services.mjs), so both name files by the
 * same rules. Pure: no I/O.
 */
export const EXPORT_PATH_LIMITS = Object.freeze({
  maxSegmentCodepoints: 64,
  maxSegmentBytes: 160,
  maxRelativePathBytes: 900,
});
/** The top-level directory of each kind (asset-kinds.mjs `exportRoot`). */
export const KIND_ROOTS = assetKindMap("exportRoot");
const RESERVED =
  /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|atlas\.config)(?:\..*)?$/i;

/** Case- and normalization-insensitive key, as on default macOS and Windows file systems. */
export const collisionKey = (path) =>
  path.normalize("NFC").toUpperCase().toLowerCase();

/**
 * One safe file-name segment: NFC letters, marks, digits, space, dot, dash and
 * underscore only; no leading dot/dash, no trailing dot/space, no reserved
 * device names, bounded length. Returns the segment and whether it changed.
 */
export function sanitizeSegment(raw, fallback) {
  const original = typeof raw === "string" ? raw : "";
  let s = original.isWellFormed() ? original.normalize("NFC") : "";
  s = s
    .replace(/[^\p{L}\p{M}\p{N} ._-]/gu, "-")
    .replace(/\s+/gu, " ")
    .replace(/-{2,}/g, "-")
    .replace(/^[\s.-]+/u, "")
    .replace(/[\s.]+$/u, "");
  let out = [...s].slice(0, EXPORT_PATH_LIMITS.maxSegmentCodepoints);
  while (
    out.length &&
    Buffer.byteLength(out.join("")) > EXPORT_PATH_LIMITS.maxSegmentBytes
  )
    out = out.slice(0, -1);
  s = out.join("").replace(/[\s.]+$/u, "");
  if (!s.length) s = fallback;
  if (RESERVED.test(s)) s = `_${s}`;
  return { segment: s, changed: s !== original };
}

const nfc = (v) =>
  typeof v === "string" && v.isWellFormed() ? v.normalize("NFC") : "";
const compareKeys = (ka, kb) => {
  for (let i = 0; i < Math.min(ka.length, kb.length); i++)
    if (ka[i] !== kb[i]) return ka[i] < kb[i] ? -1 : 1;
  return ka.length - kb.length;
};

/**
 * Deterministic, collision-free relative POSIX paths for items
 * `{kind, folderPath:[{id,name}], title, documentId}`:
 * `[<prefix>/]<kind root>/<folder names...>/<title><kind extension>`, where
 * root and extension come from the asset-kind registry (`.yaml` for every
 * kind today). Collisions (including case/normalization-only ones and
 * file/folder clashes) get the document or folder ID appended; over-long
 * paths fall back to `[<prefix>/]<kind root>/_long-paths/<id><kind
 * extension>`. Every change is reported in pathAdjustments. `prefix` is an already allocated safe directory path;
 * `reserved` names further top-level entries (relative to the prefix) that no
 * folder or title may claim, such as a manifest file. The length limit
 * applies to the whole path including the prefix.
 */
export function allocateExportPaths(
  items,
  { prefix = "", reserved = [] } = {},
) {
  const base = prefix ? `${prefix}/` : "";
  // Order by normalized names, then IDs, so the winner of a collision does not
  // depend on input order or Unicode normalization form.
  const sortKey = (i) => [
    assetKind(i.kind)?.exportRoot ?? "",
    ...i.folderPath.flatMap((f) => [nfc(f.name), f.id]),
    nfc(i.title),
    i.documentId,
  ];
  const ordered = [...items].sort((a, b) =>
    compareKeys(sortKey(a), sortKey(b)),
  );
  // Kind roots, their reserved _long-paths directories and the reserved names
  // are taken up front, so no folder or title can claim them.
  const used = new Set([
    ...reserved.map((name) => collisionKey(`${base}${name}`)),
    ...Object.values(KIND_ROOTS).flatMap((r) => [
      collisionKey(`${base}${r}`),
      collisionKey(`${base}${r}/_long-paths`),
    ]),
  ]);
  const dirs = new Map(),
    out = [];
  const fits = (p) =>
    Buffer.byteLength(p) <= EXPORT_PATH_LIMITS.maxRelativePathBytes;
  for (const item of ordered) {
    const kind = assetKind(item.kind);
    if (!kind) throw new StoreError("invalid-input");
    const root = kind.exportRoot,
      extension = kind.exportExtension;
    const adjustments = new Set();
    // Folder directories are allocated tentatively, then committed only if the
    // final path fits, so a too-long item never reserves names.
    let dir = `${base}${root}`,
      dirKey = root;
    const pending = [];
    for (const folder of item.folderPath) {
      dirKey = `${dirKey}\n${folder.id}`;
      const known = dirs.get(dirKey) ?? pending.find((p) => p.key === dirKey);
      if (known) {
        dir = known.path;
        if (known.adjusted) adjustments.add("folder-name");
        continue;
      }
      const { segment, changed } = sanitizeSegment(folder.name, "folder");
      const taken = (p) =>
        used.has(collisionKey(p)) ||
        pending.some((q) => collisionKey(q.path) === collisionKey(p));
      let path = `${dir}/${segment}`,
        adjusted = changed;
      // Every candidate is checked; two folders never share one directory.
      for (const next of [
        `${segment}-${folder.id.slice(0, 8)}`,
        `${segment}-${folder.id}`,
        `_${folder.id}`,
      ]) {
        if (!taken(path)) break;
        path = `${dir}/${next}`;
        adjusted = true;
      }
      if (taken(path)) throw new StoreError("conflict");
      if (adjusted) adjustments.add("folder-name");
      pending.push({ key: dirKey, path, adjusted });
      dir = path;
    }
    const { segment, changed } = sanitizeSegment(item.title, "untitled");
    if (changed) adjustments.add("sanitized");
    let path = `${dir}/${segment}${extension}`;
    for (const suffix of [item.documentId.slice(0, 8), item.documentId])
      if (used.has(collisionKey(path))) {
        path = `${dir}/${segment}-${suffix}${extension}`;
        adjustments.add("collision");
      }
    if (!fits(path) || used.has(collisionKey(path))) {
      // Document IDs are unique, so this reserved directory cannot collide.
      path = `${base}${root}/_long-paths/${item.documentId}${extension}`;
      adjustments.clear();
      adjustments.add("too-long");
      if (used.has(collisionKey(path))) throw new StoreError("conflict");
    } else
      for (const p of pending) {
        dirs.set(p.key, p);
        used.add(collisionKey(p.path));
      }
    used.add(collisionKey(path));
    out.push({ ...item, path, pathAdjustments: [...adjustments].sort() });
  }
  return out;
}
