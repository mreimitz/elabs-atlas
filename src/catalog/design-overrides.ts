/**
 * DG-178 — the tenant's changes to the design pieces and page designs (owner decisions
 * 2026-10-19): an administrator replaces or restores a piece's picture and moves, removes or
 * adds the pictures a page design places; every document using them shows the change at once,
 * and each change can be undone. Hosted only (`GET /api/catalog/design`); local mode has no
 * changes and draws the release's own pictures and layouts.
 *
 * One instance for the app. The paged view and the PDF wait for it (`designOverrides.ready`)
 * before laying out, read a design's layout from it (`designPlacementsOf`) and draw each
 * `design/<slug>` from the URL it names (registered with the page art as the art resolver).
 *
 * An administrator also adds pieces (a name and a picture) and retires them; the tenant's
 * current pieces are installed as the catalog's piece list (`setDesignPieces`), and a retired
 * piece draws nothing anywhere (its URL is null) until an undo brings it back.
 */
import { useSyncExternalStore } from "react";
import { designSrc } from "../../server/managed/design-files.mjs";
import {
  designLayoutProblem,
  type StoredPlacement,
} from "../../server/managed/design-layouts.mjs";
import { sharedPollCadence, type PollWake } from "../state/poll-cadence";
import { setDesignArtResolver } from "../managed/document-export/designs/page-art";
import type { DesignPlacement } from "../managed/document-export/designs/types";
import { catalogHosted } from "./catalog-source";
import { DESIGN_PIECES, setDesignPieces, type DesignPiece } from "./design-catalog";

export interface DesignPieceChange {
  slug: string;
  /** The stored picture's SHA-256; null when the piece shows the release's picture again. */
  revision: string | null;
  mediaType: "image/svg+xml" | "image/png" | null;
  changedAt: string;
  canUndo: boolean;
}

/** A piece an administrator added: its values and the picture it was added with. */
export interface DesignAddedPiece {
  slug: string;
  label: string;
  description: string;
  family: DesignPiece["family"];
  anchor: DesignPiece["anchor"];
  size: number;
  bleed: boolean;
  tone: DesignPiece["tone"];
  revision: string;
  mediaType: "image/svg+xml" | "image/png";
  changedAt: string;
  canUndo: boolean;
}

/** A retired piece; `label` and `revision` are an added piece's (null for a release piece). */
export interface DesignRetiredPiece {
  slug: string;
  label: string | null;
  revision: string | null;
  mediaType: "image/svg+xml" | "image/png" | null;
  changedAt: string;
  canUndo: boolean;
}

export interface DesignLayoutChange {
  /** The design's picture list; null when it uses the release's layout again. */
  placements: StoredPlacement[] | null;
  changedAt: string;
  canUndo: boolean;
}

export interface DesignOverridesState {
  loaded: boolean;
  pieces: ReadonlyMap<string, DesignPieceChange>;
  layouts: Readonly<Record<string, DesignLayoutChange>>;
  added: ReadonlyMap<string, DesignAddedPiece>;
  retired: ReadonlyMap<string, DesignRetiredPiece>;
  /** The person may change the design (an administrator). */
  editable: boolean;
  /** Counts every change installed, so a laid-out view knows to lay out again. */
  version: number;
  error: string | null;
}

const URL_BASE = "/api/catalog";
let state: DesignOverridesState = {
  loaded: false,
  pieces: new Map(),
  layouts: {},
  added: new Map(),
  retired: new Map(),
  editable: false,
  version: 0,
  error: null,
};
const listeners = new Set<() => void>();
function set(next: Partial<DesignOverridesState>) {
  state = { ...state, ...next };
  for (const fn of listeners) fn();
}

interface DesignStateBody {
  pieces: DesignPieceChange[];
  layouts: Record<string, DesignLayoutChange>;
  added?: DesignAddedPiece[];
  retired?: DesignRetiredPiece[];
  editable: boolean;
}

const EXTENSIONS = { "image/svg+xml": "svg", "image/png": "png" } as const;
const storedUrl = (slug: string, revision: string, mediaType: keyof typeof EXTENSIONS) =>
  `${URL_BASE}/design-art/${slug}/${revision}.${EXTENSIONS[mediaType]}`;

/**
 * The tenant's current pieces as catalog entries: the release's without the retired ones, then
 * the added ones (as the server's `/api/catalog/all` `design` lists them).
 */
export function currentDesignPieces(
  added: readonly DesignAddedPiece[],
  retired: readonly DesignRetiredPiece[],
): DesignPiece[] {
  const gone = new Set(retired.map((piece) => piece.slug));
  return [
    ...DESIGN_PIECES.filter((piece) => !gone.has(piece.slug)),
    ...added.map(
      (piece): DesignPiece => ({
        name: `design/${piece.slug}`,
        slug: piece.slug,
        label: piece.label,
        description: piece.description,
        family: piece.family,
        anchor: piece.anchor,
        bleed: piece.bleed,
        size: piece.size,
        tone: piece.tone,
        format: piece.mediaType === "image/png" ? "png" : "svg",
        source: "Added by an administrator",
        curated: false,
        tags: [],
        aliases: [],
        src: storedUrl(piece.slug, piece.revision, piece.mediaType),
      }),
    ),
  ];
}

function install(body: DesignStateBody) {
  const added = body.added ?? [];
  const retired = body.retired ?? [];
  setDesignPieces(currentDesignPieces(added, retired));
  set({
    loaded: true,
    pieces: new Map(body.pieces.map((piece) => [piece.slug, piece])),
    layouts: body.layouts,
    added: new Map(added.map((piece) => [piece.slug, piece])),
    retired: new Map(retired.map((piece) => [piece.slug, piece])),
    editable: body.editable === true,
    version: state.version + 1,
    error: null,
  });
}

/**
 * The picture a piece shows now, retired or not (the shelf's card): the tenant's stored
 * replacement, else the picture an added piece was added with, else the release's file.
 */
export function designPictureUrl(slug: string): string {
  const piece = state.pieces.get(slug);
  if (piece?.revision && piece.mediaType)
    return storedUrl(slug, piece.revision, piece.mediaType);
  const own = state.added.get(slug) ?? state.retired.get(slug);
  if (own?.revision && own.mediaType) return storedUrl(slug, own.revision, own.mediaType);
  return designSrc(slug);
}

/**
 * The URL a `design/<slug>` is drawn from (the art resolver): its current picture, or null when
 * the piece is retired, so nothing is drawn.
 */
export function designArtUrl(slug: string): string | null {
  return state.retired.has(slug) ? null : designPictureUrl(slug);
}
setDesignArtResolver(designArtUrl);

/**
 * The placements design `id` uses: the stored layout when there is a valid one, else `fallback`.
 * A stored layout may name a retired piece (it draws nothing) or an added one.
 */
export function designPlacementsOf(
  id: string,
  fallback: readonly DesignPlacement[],
): readonly DesignPlacement[] {
  const stored = state.layouts[id]?.placements;
  const known = [
    ...DESIGN_PIECES.map((piece) => piece.slug),
    ...state.added.keys(),
    ...state.retired.keys(),
  ];
  if (!stored || designLayoutProblem(stored, known) !== null) return fallback;
  return stored as DesignPlacement[];
}

async function errorOf(res: Response): Promise<Error> {
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  return new Error(body?.error ?? `The design change failed (${res.status}).`);
}

/**
 * DG-279 (owner decision 2026-10-29): an administrator's change reaches pages already open
 * within seconds, without a reload. While a view uses the changes and the tab is visible, the
 * state is asked for again on the shared 30 s poll cadence (DG-338: when the tab comes back, and on window focus), with the last
 * answer's `ETag` as `If-None-Match`: an unchanged state is a 304 with no body. The first 401
 * (the session ended, DG-278, which then shows the sign-in screen) stops the asking for this page.
 */
/** The installed answer's text and `ETag`: a refresh installs only a different state. */
let installedText: string | null = null;
let installedTag: string | null = null;
let refreshStopped = false;

function installText(text: string, tag: string | null): void {
  installedTag = tag;
  if (text === installedText) return;
  install(JSON.parse(text) as DesignStateBody);
  installedText = text;
}

/** One read of the state, conditional once an answer is installed. */
async function read(conditional: boolean): Promise<void> {
  const headers: Record<string, string> = {};
  if (conditional && installedTag) headers["If-None-Match"] = installedTag;
  const res = await fetch(`${URL_BASE}/design`, {
    cache: "no-store",
    credentials: "same-origin",
    headers,
  });
  if (res.status === 304) return;
  if (res.status === 401) {
    refreshStopped = true;
    stopPolling();
  }
  if (!res.ok) throw await errorOf(res);
  installText(await res.text(), res.headers.get("ETag"));
}

let loading: Promise<void> | null = null;
/** Loads the changes once (hosted); local mode settles at once with none. */
function load(): Promise<void> {
  if (!catalogHosted()) {
    if (!state.loaded) set({ loaded: true });
    return Promise.resolve();
  }
  loading ??= read(false)
    .then(() => {
      // A view that subscribed before the session was known starts refreshing now.
      if (listeners.size > 0) startPolling();
    })
    .catch((error: unknown) => {
      // The release's own design is drawn; a later load tries again.
      loading = null;
      set({ loaded: true, error: error instanceof Error ? error.message : String(error) });
    });
  return loading;
}

let refreshing: Promise<void> | null = null;
/**
 * Reads the state again (hosted, after the first load) and installs it when it changed. A failed
 * refresh keeps what is on screen; the next one tries again. Never after a 401.
 */
function refresh(): Promise<void> {
  if (!catalogHosted() || refreshStopped) return Promise.resolve();
  if (!state.loaded || state.error !== null || !installedText) return load();
  refreshing ??= read(true)
    .catch(() => undefined)
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

let stopCadence: (() => void) | null = null;
/** DG-339: the change events that read the design state again. */
export const DESIGN_WAKE: readonly PollWake[] = [
  { type: "design.changed" },
  { type: "publication.created" },
];
/** The window coming back to the front (the cadence itself covers the tab becoming visible). */
function pollNow(): void {
  if (document.visibilityState === "visible") void refresh();
}
function startPolling(): void {
  if (stopCadence !== null || typeof document === "undefined" || !catalogHosted()) return;
  if (refreshStopped) return;
  // DG-339: a new tenant default (`design.changed`) or a new publication, which may be a theme
  // or design version the state answers from (`publication.created`; no `design.changed` is sent
  // for it), reads the state at once; a known generation answers 304.
  stopCadence = sharedPollCadence.register(refresh, { wake: DESIGN_WAKE });
  window.addEventListener("focus", pollNow);
}
function stopPolling(): void {
  if (stopCadence === null) return;
  stopCadence();
  stopCadence = null;
  window.removeEventListener("focus", pollNow);
}

async function send(path: string, method: string, body: unknown): Promise<void> {
  const csrf = await fetch("/api/auth/csrf", { cache: "no-store", credentials: "same-origin" });
  const issued = (await csrf.json().catch(() => null)) as { token?: unknown } | null;
  if (!csrf.ok || typeof issued?.token !== "string" || !issued.token)
    throw new Error("The design could not confirm your session. Reload the page and try again.");
  const res = await fetch(`${URL_BASE}${path}`, {
    method,
    headers: { "Content-Type": "application/json", "X-CSRF-Token": issued.token },
    credentials: "same-origin",
    body: JSON.stringify(body),
  });
  if (!res.ok) throw await errorOf(res);
  // The write's answer is the new state; the next refresh learns its ETag.
  installText(await res.text(), null);
}

function dataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("The file could not be read."));
    reader.readAsDataURL(file);
  });
}

export const designOverrides = {
  load,
  /** Reads the state again and installs it when it changed (the poll's step). */
  refresh,
  /** Settles once the changes loaded, failed, or `timeoutMs` passed (the release's design then). */
  ready(timeoutMs = 4000): Promise<void> {
    return Promise.race([load(), new Promise<void>((done) => setTimeout(done, timeoutMs))]);
  },
  get state(): DesignOverridesState {
    return state;
  },
  /** Replaces a piece's picture with an SVG or PNG file. */
  async replaceArt(slug: string, file: Blob): Promise<void> {
    await send("/design/art", "PUT", { slug, data: await dataUrl(file) });
  },
  /** The release's picture again (itself a change that can be undone). */
  restoreArt: (slug: string) => send("/design/art", "PUT", { slug, data: null }),
  undoArt: (slug: string) => send("/design/undo", "POST", { target: "art", key: slug }),
  /** Stores design `id`'s whole picture list. */
  saveLayout: (id: string, placements: readonly DesignPlacement[]) =>
    send("/design/layout", "PUT", { design: id, placements }),
  restoreLayout: (id: string) => send("/design/layout", "PUT", { design: id, placements: null }),
  undoLayout: (id: string) => send("/design/undo", "POST", { target: "layout", key: id }),
  /** Adds a piece named `name` with an SVG or PNG file as its picture. */
  async addPiece(name: string, file: Blob): Promise<void> {
    await send("/design/piece", "POST", { name, data: await dataUrl(file) });
  },
  /** Retires a piece: documents naming it draw nothing and are flagged; undo brings it back. */
  retirePiece: (slug: string) => send("/design/retire", "POST", { slug }),
  undoPiece: (slug: string) => send("/design/undo", "POST", { target: "piece", key: slug }),
  /** A view using the changes: while any is subscribed, the state is refreshed (hosted). */
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    startPolling();
    return () => {
      listeners.delete(fn);
      if (listeners.size === 0) stopPolling();
    };
  },
};

/** The changes, loading them on first use. */
export function useDesignOverrides(): DesignOverridesState {
  const current = useSyncExternalStore(
    designOverrides.subscribe,
    () => state,
    () => state,
  );
  if (!current.loaded && !loading) void load();
  return current;
}
