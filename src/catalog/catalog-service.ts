import { catalogEntryNames } from "../../server/catalog-hierarchy.mjs";
/**
 * DG-24 — the catalog read model (plan §4.1, V9). One instance for the whole app: the catalog
 * pages, DG-25's details card, DG-28's language service, DG-29's palette and DG-23's health
 * tile read it. The dev server merges `public/icons/index.json`, `catalog/<vendor>.yaml` and
 * `catalog/parts/<vendor>.yaml` (`server/catalog-fs.mjs`); this module fetches the result and
 * reloads it on the server's `catalog` event. It creates shared folders; product metadata is written by
 * the MCP fill loop and corrected by hand in the YAML.
 *
 * Without the dev server (`vite preview`, a static build) there is no `/api/catalog`: the
 * service falls back to the bundled catalog (DG-26 1b.3: every icon plus the catalog files as
 * built, `live: false`).
 *
 * DG-129: a hosted session reads one of two scopes (`setScope`): "public", the published Public
 * catalog (the default), or "mine", that plus the catalog files shared with the person and their
 * own Personal catalog files on top. `files` names the document behind each file of the view.
 */
import { useMemo, useSyncExternalStore } from "react";
import { nearestName } from "../spec/dialect/nearest-name";
import { onServerEvent } from "../state/workspace-events"; // DG-219
import { BUNDLED_CATALOG, BUNDLED_HIERARCHY, setCatalogEntries } from "./catalog-bundle"; // DG-26
import type { CatalogEntry } from "./catalog-entry"; // DG-26
import { syncIconLibrary } from "../icons/library-sync"; // DG-97
import { sharedPollCadence } from "../state/poll-cadence";
import { catalogHosted, catalogLive } from "./catalog-source";
import {
  catalogProbeNeedsLoad,
  catalogRevisionChanged,
  catalogScopeQuery,
  shouldPollCatalog,
  type CatalogFile,
  type CatalogScope,
} from "./catalog-access";
import type { IconIndexEntry } from "../icons/register-packs";
import {
  catalogRoots,
  type CatalogHierarchy,
  type CatalogRoot,
} from "../../server/catalog-hierarchy.mjs";

export type { CatalogEntry, CatalogPart } from "./catalog-entry"; // DG-26
export type { CatalogFile, CatalogScope } from "./catalog-access"; // DG-129

export const CATALOG_URL = "/api/catalog";
/** The named server event (local mode's `watchCatalog`, removed by DG-113). */
export const CATALOG_EVENT = "catalog";
/** Generic glyphs: in the catalog as icons, never filled or edited. */
export const LUCIDE_VENDOR = "lucide";

interface CatalogState {
  folders: Readonly<Record<string, string>>;
  /** Top-level display layout from `.folders.yaml` (`roots`, `labels`); never part of a path. */
  roots: NonNullable<CatalogHierarchy["roots"]>;
  labels: Readonly<Record<string, string>>;
  revision: string;
  entries: ReadonlyMap<string, CatalogEntry>;
  /** Files or entries the server skipped (a YAML error, a part without a known icon). */
  problems: readonly string[];
  /** `true` once the first load settled. */
  loaded: boolean;
  /** `true` once the dev server's merged catalog loaded; `false` on the index fallback. */
  live: boolean;
  /** Last live-source failure. Bundled entries may still be usable. */
  error: string | null;
  /**
   * DG-129, hosted only: the catalog shown ("public" by default, or the person's "mine" view) and
   * the catalog file behind each slot of it. The palette and the editor read the same view.
   */
  scope: CatalogScope;
  files: readonly CatalogFile[];
}

let state: CatalogState = {
  folders: BUNDLED_HIERARCHY.folders,
  roots: BUNDLED_HIERARCHY.roots ?? [],
  labels: BUNDLED_HIERARCHY.labels ?? {},
  revision: "",
  entries: new Map(),
  problems: [],
  loaded: false,
  live: false,
  error: null,
  scope: "public",
  files: [],
};
const listeners = new Set<() => void>();

function set(next: Partial<CatalogState>) {
  state = { ...state, ...next };
  for (const fn of listeners) fn();
}

/**
 * One catalog write. Hosted: the session-bound CSRF token rides in `X-CSRF-Token` (the browser
 * adds the exact Origin), and a text write in the Mine view changes the person's own file
 * (`?scope=mine`); local: unchanged.
 */
async function send(
  path: string,
  method: string,
  body: unknown,
  scoped = true,
): Promise<Response> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (catalogHosted()) {
    const csrf = await fetch("/api/auth/csrf", { cache: "no-store", credentials: "same-origin" });
    const issued = (await csrf.json().catch(() => null)) as { token?: unknown } | null;
    if (!csrf.ok || typeof issued?.token !== "string" || !issued.token)
      throw new Error("The catalog could not confirm your session. Reload the page and try again.");
    headers["X-CSRF-Token"] = issued.token;
  }
  const query = scoped ? catalogScopeQuery(state.scope, catalogHosted()) : "";
  return fetch(`${CATALOG_URL}${path}${query}`, {
    method,
    headers,
    credentials: "same-origin",
    body: JSON.stringify(body),
  });
}

async function errorOf(res: Response): Promise<Error> {
  const body = (await res.json().catch(() => null)) as {
    error?: string;
  } | null;
  return new Error(body?.error ?? `The catalog answered ${res.status}.`);
}

// DG-26 — two overlapping load()s (a fast reload while the first is in flight) could resolve
// out of order and install stale entries; a request ignores its own result once a later one
// has started.
let loadSeq = 0;

function installBundled(error: string | null): void {
  set({
    entries: new Map(BUNDLED_CATALOG.entries.map((e) => [e.name, e])),
    problems: BUNDLED_CATALOG.problems,
    loaded: true,
    error,
  });
}

async function load(onlyIfChanged = false): Promise<void> {
  const seq = ++loadSeq;
  // Hosted mode: the bundled catalog, without asking (`catalog-source.ts`).
  if (!catalogLive()) {
    if (!state.loaded) installBundled(null);
    return;
  }
  try {
    const res = await fetch(
      `${CATALOG_URL}/all${catalogScopeQuery(state.scope, catalogHosted())}`,
      catalogHosted() ? { cache: "no-store", credentials: "same-origin" } : undefined,
    );
    if (seq !== loadSeq) return;
    if (!res.ok) throw await errorOf(res);
    const body = (await res.json()) as {
      entries: CatalogEntry[];
      problems: string[];
      folders: Record<string, string>;
      roots?: CatalogHierarchy["roots"];
      labels?: Record<string, string>;
      revision: string;
      /** DG-97: uploaded images, `custom/<slug>` → index entry. */
      images?: Record<string, IconIndexEntry>;
      /** DG-129, hosted: the catalog file behind each slot. */
      files?: CatalogFile[];
    };
    if (seq !== loadSeq) return;
    if (onlyIfChanged && state.live && !catalogRevisionChanged(state.revision, body.revision)) return;
    syncIconLibrary(body.images ?? {}, body.entries);
    set({
      entries: new Map(body.entries.map((e) => [e.name, e])),
      problems: body.problems,
      folders: body.folders,
      roots: body.roots ?? [],
      labels: body.labels ?? {},
      revision: body.revision,
      files: body.files ?? [],
      loaded: true,
      live: true,
      error: null,
    });
    setCatalogEntries(body.entries); // DG-26 — keeps catalog references live (1b.4)
  } catch (error) {
    if (seq !== loadSeq) return;
    // A failed reload keeps the merged catalog it has; only the first load falls back.
    if (!state.live) {
      installBundled(error instanceof Error ? error.message : "The catalog could not be loaded.");
    } else {
      set({
        error: error instanceof Error ? error.message : "The catalog could not be refreshed.",
      });
    }
  }
}

let first: Promise<void> | null = null;
function ensureLoaded(): Promise<void> {
  first ??= load();
  return first;
}

onServerEvent(CATALOG_EVENT, () => void load());

// Hosted hosts have no change events: poll the revision on the shared 30 s cadence (visible tab
// only, DG-338), and on focus.
let stopCadence: (() => void) | null = null;
// The last probed catalog version: `/api/catalog/revision` reads one row, `/all` the whole
// catalog, which is fetched only when the version differs.
let probedRevision: string | null = null;
async function probe(): Promise<void> {
  try {
    const res = await fetch(`${CATALOG_URL}/revision`, {
      cache: "no-store",
      credentials: "same-origin",
    });
    if (!res.ok) return;
    const body = (await res.json()) as { revision?: unknown };
    if (typeof body.revision !== "string") return;
    if (!catalogProbeNeedsLoad(probedRevision, body.revision)) return;
    probedRevision = null; // a failed load is retried at the next tick
    await load(true);
    if (state.live) probedRevision = body.revision;
  } catch {
    // A failed probe keeps what is on screen; the next tick tries again.
  }
}
function pollNow(): void {
  if (shouldPollCatalog({ hosted: catalogHosted(), visibility: document.visibilityState }))
    void probe();
}
function startPolling(): void {
  if (stopCadence !== null || typeof document === "undefined" || !catalogHosted()) return;
  // DG-339: a `catalog.changed` event (each catalog revision bump) probes at once.
  stopCadence = sharedPollCadence.register(
    () => {
      if (catalogHosted()) return probe();
    },
    { wake: [{ type: "catalog.changed" }] },
  );
  window.addEventListener("focus", pollNow);
}
function stopPolling(): void {
  if (stopCadence === null) return;
  stopCadence();
  stopCadence = null;
  window.removeEventListener("focus", pollNow);
}

const fillable = (e: CatalogEntry) => e.vendor !== LUCIDE_VENDOR;

export const catalogService = {
  async createFolder(parent: string, name: string): Promise<string> {
    const res = await send("/folders", "POST", { parent, name, revision: state.revision });
    if (!res.ok) {
      const error = await errorOf(res);
      await load();
      throw error;
    }
    const body = (await res.json()) as { path: string };
    await load();
    return body.path;
  },
  /** Owner round 3: edit one entry's fields in its vendor file, then reload. */
  async editEntry(input: {
    vendor: string;
    slug: string;
    part: boolean;
    fields: {
      name: string;
      capability: string;
      description: string;
      docs: string;
      tags: string[];
      aliases: string[];
      curated: boolean;
      /** DG-97: the entry's image; `null` restores a product's own (absent: unchanged). */
      icon?: string | null;
    };
  }): Promise<void> {
    const res = await send("/entry", "PUT", input);
    if (!res.ok) throw await errorOf(res);
    await load();
  },
  /**
   * DG-97: upload an SVG or PNG (a base64 data URL) as `custom/<name>`; it joins the library
   * once the catalog reloads. Resolves to the new icon name.
   */
  async uploadImage(name: string, data: string): Promise<string> {
    // Images are the Public catalog's (administrators only): never scoped.
    const res = await send("/image", "POST", { name, data }, false);
    if (!res.ok) throw await errorOf(res);
    const body = (await res.json()) as { name: string };
    await load();
    return body.name;
  },
  /**
   * Owner 2026-10-28 (the explorer's "Upload icon…" in a vendor's folder): a new item of `vendor`
   * drawn by an uploaded SVG or PNG, filed in `folder`. Administrators only, never scoped.
   * Resolves to the new item's name (`<vendor>/<slug>`) once the catalog reloaded.
   */
  async createEntry(input: {
    vendor: string;
    folder: string;
    name: string;
    data: string;
  }): Promise<string> {
    const res = await send("/entry", "POST", input, false);
    if (!res.ok) {
      const error = await errorOf(res);
      // A later step that failed keeps the earlier ones: show what did land.
      await load();
      throw error;
    }
    const body = (await res.json()) as { name: string };
    await load();
    return body.name;
  },
  /** Owner round 3: remove one entry from its vendor file, then reload. */
  async removeEntry(input: { vendor: string; slug: string; part: boolean }): Promise<void> {
    const res = await send("/entry", "DELETE", input);
    if (!res.ok) throw await errorOf(res);
    await load();
  },
  /** Resolves once the first load settled (merged catalog, or the index fallback). */
  ready(): Promise<void> {
    return ensureLoaded();
  },
  /**
   * DG-129, hosted: show `scope` ("public" or "mine") and reload. Resolves once the new view
   * loaded; when it fails, the last view stays on screen with its error and its scope.
   */
  async setScope(scope: CatalogScope): Promise<void> {
    if (scope === state.scope) return;
    const previous = state.scope;
    set({ scope });
    probedRevision = null;
    await load();
    if (state.error !== null && state.scope === scope) set({ scope: previous });
  },
  /** Retry the live source while retaining the last usable catalog. */
  retry(): Promise<void> {
    return load();
  },
  state(): CatalogState {
    return state;
  },
  get(name: string): CatalogEntry | undefined {
    return (
      state.entries.get(name) ?? [...state.entries.values()].find((e) => catalogEntryNames(e).includes(name))
    );
  },
  all(): CatalogEntry[] {
    return [...state.entries.values()];
  },
  search(
    q: string,
    opts: { vendor?: string; tags?: string[]; limit?: number } = {},
  ): CatalogEntry[] {
    const needle = q.trim().toLowerCase();
    const out: CatalogEntry[] = [];
    for (const e of state.entries.values()) {
      if (opts.vendor && e.vendor !== opts.vendor) continue;
      if (opts.tags?.length && !opts.tags.every((t) => e.tags.includes(t))) continue;
      const hay = [e.name, e.label, ...e.aliases, ...e.tags].join(" ").toLowerCase();
      if (needle && !hay.includes(needle)) continue;
      out.push(e);
      if (opts.limit !== undefined && out.length >= opts.limit) break;
    }
    return out;
  },
  /** The nearest icon name (not a part: a node's `icon:` must be an icon). */
  suggest(name: string): string | undefined {
    const icons = [...state.entries.values()].filter((e) => !e.part).map((e) => e.name);
    return nearestName(name, icons);
  },
  vendors(): { vendor: string; count: number }[] {
    const counts = new Map<string, number>();
    for (const e of state.entries.values()) {
      counts.set(e.vendor, (counts.get(e.vendor) ?? 0) + 1);
    }
    return [...counts]
      .map(([vendor, count]) => ({ vendor, count }))
      .sort((a, b) => a.vendor.localeCompare(b.vendor));
  },
  /** Health (DG-23's tile): generic `lucide/*` glyphs are never counted. */
  stats(): {
    total: number;
    withoutDescription: number;
    docsUnverified: number;
  } {
    let total = 0;
    let withoutDescription = 0;
    let docsUnverified = 0;
    for (const e of state.entries.values()) {
      if (!fillable(e)) continue;
      total++;
      if (!e.description) withoutDescription++;
      if (e.docsUnverified) docsUnverified++;
    }
    return { total, withoutDescription, docsUnverified };
  },
  subscribe(fn: () => void): () => void {
    void ensureLoaded();
    listeners.add(fn);
    startPolling();
    return () => {
      listeners.delete(fn);
      if (listeners.size === 0) stopPolling();
    };
  },
};

/** One entry, live (`undefined` while loading or for an unknown name). */
export function useCatalogEntry(name: string | undefined): CatalogEntry | undefined {
  return useSyncExternalStore(catalogService.subscribe, () =>
    name === undefined ? undefined : catalogService.get(name),
  );
}

/** The whole catalog state, live (the catalog pages). */
export function useCatalog(): CatalogState {
  return useSyncExternalStore(catalogService.subscribe, catalogService.state, catalogService.state);
}

/**
 * The catalog's top-level folders in display order (`.folders.yaml` `roots`): vendor roots and
 * at most one group root holding the remaining vendors. Display only; references keep the vendor.
 */
export function useCatalogRoots(): CatalogRoot[] {
  const { entries, roots, labels } = useCatalog();
  return useMemo(
    () =>
      catalogRoots(
        { roots, labels },
        new Set(
          [...entries.values()].map((e) => e.vendor).filter((vendor) => vendor !== LUCIDE_VENDOR),
        ),
      ),
    [entries, roots, labels],
  );
}
