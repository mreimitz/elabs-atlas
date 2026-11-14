/**
 * DG-26 (1b.3) — the catalog the build ships: the same merge as the dev server's
 * `/api/catalog/all`, from the release catalog sources (DG-103: hosted mode ships them too).
 * First paint, `vite preview`, static builds, hosted mode and the spec-check page compile catalog
 * references against it; in local mode the live catalog (catalog-service.ts) replaces it once it
 * loads.
 */
import { parse } from "yaml";
import { applyHierarchy, validateHierarchy } from "../../server/catalog-hierarchy.mjs";
import { catalogLookupOf, type CatalogLookup } from "../spec/dialect/catalog-refs";
import type { CatalogEntry } from "./catalog-entry";
import { mergeCatalog, type IndexIcon } from "./catalog-merge";
import { RELEASE_CATALOG } from "./release-catalog";
import index from "../icons/icon-index";
import { ICON_NAMES } from "../icons/icon-names";

const merged = mergeCatalog({
  index: index as Record<string, IndexIcon>,
  iconNames: ICON_NAMES,
  vendors: { ...RELEASE_CATALOG.vendors },
  parts: { ...RELEASE_CATALOG.parts },
});

export const BUNDLED_HIERARCHY = validateHierarchy(parse(RELEASE_CATALOG.hierarchy));
export const BUNDLED_CATALOG = {
  ...merged,
  entries: applyHierarchy(merged.entries, BUNDLED_HIERARCHY),
};

/**
 * The bundled catalog as a lookup (deterministic: the spec-check rows use it). Excludes the
 * generic glyphs (`catalogLookupOf`): a `ref:` never names one (Ruling 7), so a glyph name
 * here must miss and report `ref-missing`, not resolve.
 */
export function bundledCatalog(): CatalogLookup {
  return catalogLookupOf(BUNDLED_CATALOG.entries);
}

let live: CatalogLookup | null = null;
const listeners = new Set<() => void>();
/** DG-26 — a counter `setCatalogEntries` bumps: the inspector keys its form on it (1b.6). */
let version = 0;

/** catalog-service.ts calls this after every successful load; listeners are told. */
export function setCatalogEntries(entries: readonly CatalogEntry[]): void {
  live = catalogLookupOf(entries);
  version += 1;
  for (const fn of listeners) fn();
}

export function onCatalogChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The live catalog once loaded, else the bundled one. compileText's default. */
export function currentCatalog(): CatalogLookup {
  return live ?? bundledCatalog();
}

/** Bumped by every `setCatalogEntries`; a live snapshot for `useSyncExternalStore`. */
export function catalogVersion(): number {
  return version;
}
