import { createHash } from "node:crypto";
import { StoreError } from "./store-errors.mjs";

/**
 * What every part of the nightly backup export shares: the checks on the
 * values it reads, the pages it reads them in, and the one writer for files
 * whose bytes are immutable rows. Backup-only (BACKUP_ONLY_MODULES in
 * scripts/build-managed.mjs); no file access.
 */

export const BACKUP_PAGE = Object.freeze({
  metadataRows: 1000,
  documents: 100,
  bytes: 16 * 1024 * 1024,
});
export const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const CONTENT_HASH = /^sha256:[a-f0-9]{64}$/;
export const PICTURE_EXTENSIONS = Object.freeze({
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/svg+xml": "svg",
});

export const sha256 = (bytes) =>
  `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
export const inconsistent = () => new StoreError("backup-inconsistent");
export const capacity = () => new StoreError("backup-capacity-exceeded");
export const asId = (v) => {
  const s = String(v ?? "").toLowerCase();
  if (!UUID.test(s)) throw inconsistent();
  return s;
};
export const asIdOrNull = (v) =>
  v === null || v === undefined ? null : asId(v);
export const asCount = (v) => {
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n < 0) throw inconsistent();
  return n;
};
export const asHash = (v) => {
  if (typeof v !== "string" || !CONTENT_HASH.test(v)) throw inconsistent();
  return v;
};
export const textOrNull = (v) => {
  if (v === null || v === undefined) return null;
  if (typeof v !== "string" || !v.isWellFormed()) throw inconsistent();
  return v;
};
export const iso = (v) => {
  if (v === null || v === undefined) return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw inconsistent();
  return d.toISOString();
};
export const jsonBytes = (value) =>
  Buffer.from(`${JSON.stringify(value, null, 2)}\n`, "utf8");
export const byKey = (key) => (a, b) =>
  a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : 0;

/** Pages of planned items for the byte phase: bounded by count and bytes, at least one item each. */
export function bytePages(items, page = BACKUP_PAGE) {
  const pages = [];
  let current = [],
    bytes = 0;
  for (const item of items) {
    if (
      current.length &&
      (current.length >= page.documents || bytes + item.byteLength > page.bytes)
    ) {
      pages.push(current);
      current = [];
      bytes = 0;
    }
    current.push(item);
    bytes += item.byteLength;
  }
  if (current.length) pages.push(current);
  return pages;
}

/**
 * Reads a statement in keyset pages: `cursorOf(row)` gives the key values the
 * next page starts after (null for the first page) and the page size is the
 * statement's last parameter. `args` come before the cursor.
 */
export async function readPages(tx, sql, cursorOf, take, args = []) {
  for (let cursor = cursorOf(null); ;) {
    const rows = (
      await tx.query(sql, [...args, ...cursor, BACKUP_PAGE.metadataRows])
    ).rows;
    for (const r of rows) take(r);
    if (rows.length < BACKUP_PAGE.metadataRows) break;
    cursor = cursorOf(rows.at(-1));
  }
}

// IDs per statement of readByIds: each ID brings a handful of rows.
const IDS_PER_READ = 200;

/** Reads the rows that belong to a list of IDs, a bounded slice of it at a time. */
export async function readByIds(tx, sql, ids, take) {
  const ordered = [...new Set(ids)].sort();
  for (let i = 0; i < ordered.length; i += IDS_PER_READ)
    for (const r of (await tx.query(sql, [ordered.slice(i, i + IDS_PER_READ)]))
      .rows)
      take(r);
}

/** Counts what a section keeps in memory and fails above its budget. */
export function memoryBudget(limit) {
  let used = 0;
  return (...texts) => {
    for (const t of texts) if (t) used += Buffer.byteLength(t, "utf8");
    if (used > limit) throw capacity();
  };
}

/** A record file of the backup: its bytes are made here and kept in memory. */
export function recordFile(path, value, details = {}) {
  const bytes = jsonBytes(value);
  return {
    path,
    ...details,
    contentHash: sha256(bytes),
    byteLength: bytes.byteLength,
    bytes,
  };
}

/** The people a section names by ID, with the names they had at the backup. */
export function peopleFile(path, { tenantId, personIds, subjects }) {
  const people = {};
  for (const id of [...personIds].sort()) {
    const s = subjects.get(id);
    if (!s || s.tenantId !== tenantId) throw inconsistent();
    people[id] = s.displayName;
  }
  return recordFile(path, {
    format: "atlas-backup-people",
    formatVersion: 1,
    people,
  });
}

/** Stored files by path, each once; two files of one path must be the same bytes. */
export function storedFiles() {
  const byPath = new Map();
  return {
    add(file) {
      const known = byPath.get(file.path);
      if (!known) byPath.set(file.path, file);
      else if (
        known.contentHash !== file.contentHash ||
        known.byteLength !== file.byteLength
      )
        throw inconsistent();
    },
    sorted: () => [...byPath.values()].sort(byKey("path")),
  };
}

// Where the bytes of a stored file come from. Every one of these rows is
// immutable, so they are read after the snapshot closed and checked against
// the hash the snapshot recorded. Each statement is one plain string, so the
// backup role review (managed-db-roles.test.mjs) reads it.
const SOURCES = Object.freeze({
  revision:
    "SELECT id AS key, source_bytes AS body FROM revisions WHERE id=ANY($1::uuid[])",
  block:
    "SELECT id AS key, definition_yaml AS body FROM document_block_revisions WHERE id=ANY($1::uuid[])",
  asset:
    "SELECT b.object_key AS key, b.bytes AS body FROM asset_bytes b WHERE b.object_key=ANY($1::text[])",
  "catalog-part":
    "SELECT DISTINCT ON (s.metadata_hash) s.metadata_hash AS key, s.canonical_metadata AS body FROM revision_catalog_snapshots s WHERE s.metadata_hash=ANY($1::text[]) ORDER BY s.metadata_hash",
  "catalog-image":
    "SELECT name AS key, image_bytes AS body FROM hosted_catalog_images WHERE tenant_id=$2 AND name=ANY($1::text[])",
  "catalog-text-before":
    "SELECT id AS key, old_text AS body FROM hosted_catalog_history WHERE tenant_id=$2 AND id=ANY($1::uuid[])",
  "catalog-text-after":
    "SELECT id AS key, new_text AS body FROM hosted_catalog_history WHERE tenant_id=$2 AND id=ANY($1::uuid[])",
});
const OF_TENANT = new Set([
  "catalog-image",
  "catalog-text-before",
  "catalog-text-after",
]);

/**
 * Writes files `{path, contentHash, byteLength, source, key}`. `reuse(file)`
 * may return the bytes the previous backup holds at that path (or null); they
 * are taken only when length and hash match, so unchanged history is not read
 * from the database again. Returns how many files and bytes were reused.
 */
export async function writeStoredFiles({
  files,
  store,
  tenantId,
  writer,
  page = BACKUP_PAGE,
  reuse = async () => null,
}) {
  let reusedCount = 0,
    reusedBytes = 0;
  const matches = (file, bytes) =>
    bytes.byteLength === file.byteLength && sha256(bytes) === file.contentHash;
  for (const batch of bytePages(files, page)) {
    const bodies = new Map(),
      missing = new Map();
    for (const file of batch) {
      const kept = await reuse(file);
      if (Buffer.isBuffer(kept) && matches(file, kept)) {
        bodies.set(file.path, kept);
        reusedCount++;
        reusedBytes += file.byteLength;
      } else {
        if (!Object.hasOwn(SOURCES, file.source)) throw inconsistent();
        if (!missing.has(file.source)) missing.set(file.source, []);
        missing.get(file.source).push(file);
      }
    }
    for (const [source, wanted] of missing) {
      const keys = [...new Set(wanted.map((f) => f.key))];
      const rows = await store.read(
        async (tx) =>
          (
            await tx.query(
              SOURCES[source],
              OF_TENANT.has(source) ? [keys, tenantId] : [keys],
            )
          ).rows,
      );
      const byRow = new Map(
        rows.map((r) => [
          String(r.key),
          typeof r.body === "string" ? Buffer.from(r.body, "utf8") : r.body,
        ]),
      );
      for (const file of wanted) {
        const bytes = byRow.get(file.key);
        if (!Buffer.isBuffer(bytes)) throw inconsistent();
        if (!matches(file, bytes))
          throw new StoreError("backup-integrity-failed");
        bodies.set(file.path, bytes);
      }
    }
    for (const file of batch)
      await writer.writeDocument({
        path: file.path,
        bytes: bodies.get(file.path),
        contentHash: file.contentHash,
      });
  }
  return { reusedCount, reusedBytes };
}
