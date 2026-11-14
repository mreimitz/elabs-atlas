/**
 * DG-245: the hosted catalog is merged once per exact set of inputs, not on every read.
 *
 * `mergeCatalog` (YAML-parsing about 390 KB into about 1,460 entries) took about 80 ms of blocking
 * CPU on every find `catalog`, `catalog_get` and `GET /api/catalog/all`. This cache keeps:
 *
 * - the base: the tenant's stored catalog at one `hosted_catalog_versions.version` (or the
 *   engine's release catalog before seeding), as texts, images and the icon index. Every change
 *   to a stored source or image bumps that version in the same transaction, and the version
 *   never goes back, so `v<version>` names exactly one set of texts. A hit costs one row read.
 * - the merge: `mergeCatalog`'s result for a base plus the person's overlay, the exact
 *   `(slot, documentId, revisionId)` of every own or shared catalog file placed over it.
 *   Revisions are immutable, so two people with the same overlay share one merge, and a person
 *   with a different overlay (or none) never matches another's key.
 *
 * Only the parse and merge are cached. Authentication and the per-file authorization of the
 * person's own and shared files (`personalCatalog`) still run on every request; they decide the
 * overlay, and the overlay is part of the key. A merge is deeply frozen before anyone sees it,
 * so a caller cannot change what the next caller reads. Bounded and per services instance (one
 * tenant, one process); an engine change drops everything.
 */
import { indexForSearch, mergeCatalog } from "../catalog-core.mjs";

/** Merges kept at once (most people share the overlay-free one). */
export const CATALOG_CACHE_LIMIT = 32;
/** Bases kept at once: the current version and the one before it, for reads still in flight. */
const BASE_LIMIT = 2;

/** Freezes `value` and everything reachable from it (plain objects and arrays). */
export function deepFreeze(value) {
  if (value === null || typeof value !== "object" || Object.isFrozen(value))
    return value;
  Object.freeze(value);
  for (const key of Object.keys(value)) deepFreeze(value[key]);
  return value;
}

/** The base key: `release` before seeding, else `v<version>`. */
export const baseKeyOf = (version) =>
  version === null || version === undefined ? "release" : `v${version}`;

/**
 * The overlay key: the slots an overlay replaced, each with the exact document and revision
 * that now fills it, sorted so placement order never matters. `""` when nothing was placed.
 */
export function overlayKeyOf(placed) {
  return JSON.stringify(
    [...placed]
      .map(({ slot, documentId, revisionId }) => [
        String(slot),
        String(documentId),
        String(revisionId),
      ])
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
}

/** A Map used as a least-recently-used list of at most `limit` values. */
function touch(map, key, value, limit, evicted = () => {}) {
  map.delete(key);
  map.set(key, value);
  while (map.size > limit) {
    const [oldest] = map.keys();
    map.delete(oldest);
    evicted(oldest);
  }
}

/**
 * `createCatalogCache({ limit?, merge? })`: `merge` is `mergeCatalog` (a seam for tests to
 * count merges). Returns `{ base(engine, key, load), merged(engine, key, input), size() }`.
 */
export function createCatalogCache({
  limit = CATALOG_CACHE_LIMIT,
  merge = mergeCatalog,
} = {}) {
  if (!Number.isSafeInteger(limit) || limit < 1)
    throw new Error("The catalog cache needs a positive limit.");
  let engine = null;
  const bases = new Map(),
    merges = new Map();
  /** A different engine invalidates every cached value: its icon index is an input. */
  function forEngine(next) {
    if (next === engine) return;
    engine = next;
    bases.clear();
    merges.clear();
  }
  const dropMergesOf = (baseKey) => {
    for (const key of [...merges.keys()])
      if (key.startsWith(`${baseKey}|`)) merges.delete(key);
  };
  return Object.freeze({
    /**
     * The base for `key`, or `load()`'s `{ key, value }` (whose key wins: it names the
     * version the texts were read at). `value` is kept as given; the caller never mutates it.
     */
    async base(next, key, load) {
      forEngine(next);
      const hit = bases.get(key);
      if (hit) {
        touch(bases, key, hit, BASE_LIMIT, dropMergesOf);
        return hit;
      }
      const loaded = await load();
      // The engine changed while the texts were read: answer, but do not keep it.
      if (next === engine)
        touch(bases, loaded.key, loaded.value, BASE_LIMIT, dropMergesOf);
      return loaded.value;
    },
    /**
     * The frozen merge of `input` (mergeCatalog's arguments) under `baseKey` and `overlayKey`,
     * merging only on a miss. Each entry's search text is indexed once (`indexForSearch`).
     */
    merged(next, baseKey, overlayKey, input) {
      forEngine(next);
      const key = `${baseKey}|${overlayKey}`;
      const hit = merges.get(key);
      if (hit) {
        touch(merges, key, hit, limit);
        return hit;
      }
      const value = deepFreeze(merge(input));
      indexForSearch(value.entries);
      // A merge of a base no longer kept is answered but not stored.
      if (bases.has(baseKey)) touch(merges, key, value, limit);
      return value;
    },
    /** Kept merges, for tests. */
    size: () => merges.size,
  });
}
