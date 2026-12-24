/**
 * DG-178 — the tenant's changes to the design pieces and page designs, read only. Since DG-323
 * the server refuses every write to them (409 `design-moved`, "Design changes now go through
 * Design"): artwork changes in a theme draft and a page design's pictures in a document design
 * draft (DG-328), so this module only reads the state the server answers from (frozen layouts and
 * the default theme's published artwork) through `GET /api/catalog/design`. Without a session
 * (DG-113: it could not be loaded) the state is never read and stays not loaded.
 *
 * One instance for the app. The paged view and the PDF wait for it (`designOverrides.ready`)
 * before laying out, read a design's layout from it (`designPlacementsOf`; DG-328: the published
 * document design's zones come first) and draw each
 * `design/<slug>` from the URL it names (registered with the page art as the art resolver).
 *
 * The tenant's current pieces, the added ones included, are installed as the catalog's piece
 * list (`setDesignPieces`), and a retired piece draws nothing anywhere (its URL is null).
 */
import { useMemo, useSyncExternalStore } from "react";
import { designSrc } from "../../server/managed/design-files.mjs";
import {
  designLayoutProblem,
  type StoredPlacement,
} from "../../server/managed/design-layouts.mjs";
import { sharedPollCadence, type PollWake } from "../state/poll-cadence";
import { setDesignArtResolver } from "../managed/document-export/designs/page-art";
import type { DesignPlacement } from "../managed/document-export/designs/types";
import { catalogSession } from "./catalog-source";
import {
  DESIGN_PIECES,
  designPieces,
  setDesignPieces,
  type DesignPiece,
} from "./design-catalog";
import {
  DESIGN_ANCHORS,
  DESIGN_FAMILIES,
  DESIGN_TONES,
} from "../../server/managed/design-catalog.mjs";
import {
  THEME_ARTWORK_FORMATS,
  THEME_ARTWORK_MEDIA_TYPES,
  themeArtworkExtension,
  themeArtworkFormat,
  type ThemeArtworkFormat,
  type ThemeArtworkMediaType,
} from "../spec/theme-artwork-rules.mjs";
import { ADDED_ARTWORK_DEFAULTS } from "../spec/artwork-splice.mjs";

export interface DesignPieceChange {
  slug: string;
  /** The stored picture's SHA-256; null when the piece shows the release's picture again. */
  revision: string | null;
  mediaType: ThemeArtworkMediaType | null;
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
  mediaType: ThemeArtworkMediaType;
  changedAt: string;
  canUndo: boolean;
}

/** A retired piece; `label` and `revision` are an added piece's (null for a release piece). */
export interface DesignRetiredPiece {
  slug: string;
  label: string | null;
  revision: string | null;
  mediaType: ThemeArtworkMediaType | null;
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
  /** The server's `editable`: false for everyone since DG-323 (who changes a design is Design's). */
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

const storedUrl = (slug: string, revision: string, mediaType: ThemeArtworkMediaType) =>
  `${URL_BASE}/design-art/${slug}/${revision}.${themeArtworkExtension(mediaType)}`;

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
        format: themeArtworkFormat(piece.mediaType) ?? "svg",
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
 * DG-569: the artwork the theme chain of the design a piece of content draws with sets, by slug
 * (an effective theme's `artwork`: a piece, or null for a retired one). Null or absent: the
 * content has none of its own, and the design state (the tenant default theme) answers.
 */
export type ContentArtwork = Readonly<Record<string, unknown>> | null | undefined;

/** The format a theme's piece names; a piece without a known one is drawn as an SVG. */
const formatOf = (record: Record<string, unknown>): ThemeArtworkFormat =>
  THEME_ARTWORK_FORMATS.find((format) => format === record.format) ?? "svg";

const ARTWORK_IMAGE = /^sha256:([a-f0-9]{64})$/;

/**
 * What `own` says of `slug`: "retired" (it sets null), the picture it names (a stored theme
 * picture by hash), "release" (it sets the piece but names no picture: the release's file), or
 * undefined when it does not set the slug (the default theme then answers, then the release).
 */
function ownPiece(
  slug: string,
  own: ContentArtwork,
): "retired" | "release" | string | undefined {
  if (!own || !Object.hasOwn(own, slug)) return undefined;
  const piece = own[slug];
  if (piece === null) return "retired";
  const record = typeof piece === "object" ? (piece as Record<string, unknown>) : {};
  const hash = ARTWORK_IMAGE.exec(typeof record.image === "string" ? record.image : "");
  if (!hash) return "release";
  return storedUrl(slug, hash[1]!, THEME_ARTWORK_MEDIA_TYPES[formatOf(record)]);
}

/**
 * The picture a piece shows now, retired or not (the shelf's card): the tenant's stored
 * replacement, else the picture an added piece was added with, else the release's file.
 *
 * DG-569: `own`, the artwork of the content's own design (its theme chain), comes first: the
 * picture it names, or the release's file for a piece it sets without one. A slug it does not
 * set resolves as before, through the design state (the tenant default theme), then the release.
 */
export function designPictureUrl(slug: string, own?: ContentArtwork): string {
  const mine = ownPiece(slug, own);
  if (mine === "release") return designSrc(slug);
  if (mine !== undefined && mine !== "retired") return mine;
  const piece = state.pieces.get(slug);
  if (piece?.revision && piece.mediaType)
    return storedUrl(slug, piece.revision, piece.mediaType);
  const stored = state.added.get(slug) ?? state.retired.get(slug);
  if (stored?.revision && stored.mediaType)
    return storedUrl(slug, stored.revision, stored.mediaType);
  return designSrc(slug);
}

/**
 * The URL a `design/<slug>` is drawn from (the art resolver): its current picture, or null when
 * the piece is retired, so nothing is drawn. DG-569: with `own` (the content's own design
 * artwork), a piece it retires draws nothing and a piece it sets draws its picture even when the
 * tenant default theme retired that slug; a slug it does not set follows the design state.
 */
export function designArtUrl(slug: string, own?: ContentArtwork): string | null {
  const mine = ownPiece(slug, own);
  if (mine === "retired") return null;
  if (mine !== undefined) return designPictureUrl(slug, own);
  return state.retired.has(slug) ? null : designPictureUrl(slug);
}

/**
 * DG-569: whether `slug` is retired for content drawing with `own`: its own design's theme sets
 * it null, or it does not set it and the design state (the tenant default theme) retires it.
 */
export function designPieceRetired(slug: string, own?: ContentArtwork): boolean {
  const mine = ownPiece(slug, own);
  return mine === undefined ? state.retired.has(slug) : mine === "retired";
}
setDesignArtResolver(designArtUrl);

/** An added piece of `own` as a catalog entry (the DG-178 add defaults where it sets none). */
function ownAddedPiece(slug: string, piece: unknown, src: string): DesignPiece {
  const record = piece && typeof piece === "object" ? (piece as Record<string, unknown>) : {};
  const d = ADDED_ARTWORK_DEFAULTS;
  const size = Number(record.size);
  const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
    allowed.includes(value as T) ? (value as T) : fallback;
  return {
    name: `design/${slug}`,
    slug,
    label: typeof record.label === "string" && record.label ? record.label : slug,
    description: typeof record.description === "string" ? record.description : "",
    family: pick(record.family, DESIGN_FAMILIES, d.family as DesignPiece["family"]),
    anchor: pick(record.anchor, DESIGN_ANCHORS, d.anchor as DesignPiece["anchor"]),
    bleed: typeof record.bleed === "boolean" ? record.bleed : d.bleed,
    size: Number.isFinite(size) && size >= 0.05 && size <= 1 ? size : d.size,
    tone: pick(record.tone, DESIGN_TONES, d.tone as DesignPiece["tone"]),
    format: formatOf(record),
    source: "Added in the theme",
    curated: false,
    tags: [],
    aliases: [],
    src,
  };
}

/**
 * DG-569: the pieces content drawing with `own` (its design's theme chain artwork) can name: the
 * tenant's current pieces (`designPieces()`, the default theme's) without the ones `own` retires,
 * with a release piece `own` sets again, and with the pieces `own` adds. Without `own`, the
 * tenant's current pieces.
 */
export function contentDesignPieces(own: ContentArtwork): readonly DesignPiece[] {
  const base = designPieces();
  if (!own) return base;
  const out = new Map(base.map((piece) => [piece.slug, piece]));
  for (const [slug, piece] of Object.entries(own)) {
    const mine = ownPiece(slug, own);
    if (mine === "retired") {
      out.delete(slug);
      continue;
    }
    if (out.has(slug)) continue;
    const release = DESIGN_PIECES.find((entry) => entry.slug === slug);
    if (release) out.set(slug, release);
    else if (mine !== undefined && mine !== "release")
      out.set(slug, ownAddedPiece(slug, piece, mine));
  }
  return [...out.values()];
}

/** DG-569: the piece `ref` names for content drawing with `own`, or undefined (none, or retired). */
export function contentDesignPiece(
  ref: string | undefined,
  own: ContentArtwork,
): DesignPiece | undefined {
  return contentDesignPieces(own).find((piece) => piece.name === ref);
}

/**
 * DG-569: the slugs retired for content drawing with `own`: the design state's (the default
 * theme's) that `own` does not set again, and the ones `own` retires.
 */
export function contentRetiredSlugs(own: ContentArtwork): ReadonlySet<string> {
  const out = new Set(state.retired.keys());
  if (own)
    for (const slug of Object.keys(own)) {
      if (ownPiece(slug, own) === "retired") out.add(slug);
      else out.delete(slug);
    }
  return out;
}

/**
 * The placements design `id` uses, first match:
 *
 * 1. Its frozen DG-178 layout, when the design state lists a valid one (a stored layout may name
 *    a retired piece, which draws nothing, or an added one). Since DG-328 E1 the retired slugs
 *    include added pieces an approved theme version retired, so an unfolded frozen layout placing
 *    one is still used and draws nothing there, as before E1 when the server listed that piece
 *    among the added ones. DG-328 F (owner decision
 *    2026-11-19): the server lists it only until the starter run has folded it into the stored
 *    document design (`server/managed/design-fold.mjs`, `foldDesignLayouts`, its
 *    `design_layout_folds` row), so a document keeps the look its administrator gave it while
 *    the fold waits, whatever the published design holds (an empty zone list too). The frozen
 *    tables refuse every write since DG-323 (migration 082), so nothing lists a new one.
 * 2. DG-328 D1: `published`, the art zones of the published document design the document
 *    resolves to (`designs/zones.ts`, `zonePlacements`), so only an approved, published version
 *    reaches a document. An empty list is an answer: that design places no art.
 * 3. `fallback` (the code family's placements), when there is neither (null `published`: a
 *    tenant whose Design area holds no document design of that name, or the read failed).
 */
export function designPlacementsOf(
  id: string,
  fallback: readonly DesignPlacement[],
  published: readonly DesignPlacement[] | null = null,
): readonly DesignPlacement[] {
  const stored = state.layouts[id]?.placements;
  const known = [
    ...DESIGN_PIECES.map((piece) => piece.slug),
    ...state.added.keys(),
    ...state.retired.keys(),
  ];
  if (stored && designLayoutProblem(stored, known) === null)
    return stored as DesignPlacement[];
  return published ?? fallback;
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

/**
 * The answer's `ETag` in the strong form the server compares in `If-None-Match`: a CDN that
 * compresses the answer rewrites `"x"` to `W/"x"` (same rule as `parseResponseEtag` in
 * `src/managed/guards.ts`, which core code may not import). Anything else: no tag.
 */
function strongTag(value: string | null): string | null {
  const tag = value?.startsWith("W/") ? value.slice(2) : value;
  return tag && /^"[A-Za-z0-9_-]{1,254}"$/.test(tag) ? tag : null;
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
  installText(await res.text(), strongTag(res.headers.get("ETag")));
}

let loading: Promise<void> | null = null;
/**
 * Loads the changes once. Without a session it reads nothing and leaves the state not loaded
 * (DG-113): settling it as "no changes" would draw the pages without the tenant's design.
 */
function load(): Promise<void> {
  if (!catalogSession()) return Promise.resolve();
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
 * Reads the state again (after the first load) and installs it when it changed. A failed
 * refresh keeps what is on screen; the next one tries again. Never after a 401.
 */
function refresh(): Promise<void> {
  if (!catalogSession() || refreshStopped) return Promise.resolve();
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
  if (stopCadence !== null || typeof document === "undefined" || !catalogSession()) return;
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

export const designOverrides = {
  load,
  /** Reads the state again and installs it when it changed (the poll's step). */
  refresh,
  /**
   * Settles once the changes loaded, failed, or `timeoutMs` passed (the release's design then).
   * Without a session only the timeout settles it, as for a server that does not answer.
   */
  ready(timeoutMs = 4000): Promise<void> {
    const timeout = new Promise<void>((done) => setTimeout(done, timeoutMs));
    return catalogSession() ? Promise.race([load(), timeout]) : timeout;
  },
  get state(): DesignOverridesState {
    return state;
  },
  /** A view using the changes: while any is subscribed, the state is refreshed (with a session). */
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    startPolling();
    return () => {
      listeners.delete(fn);
      if (listeners.size === 0) stopPolling();
    };
  },
};

/**
 * DG-569: the part of `own` (a content's design artwork) that changes a picture: its slugs whose
 * picture is not the one the design state gives anyway, sorted, or null when there is none. A
 * figure kept in memory is keyed by it, so documents on the default theme share their figures,
 * before and after their design is read.
 */
export function departingArtwork(own: ContentArtwork): ContentArtwork {
  if (!own) return null;
  const slugs = Object.keys(own)
    .filter((slug) => designArtUrl(slug, own) !== designArtUrl(slug))
    .sort();
  return slugs.length
    ? Object.fromEntries(slugs.map((slug) => [slug, own[slug]]))
    : null;
}

const noSubscription = () => () => undefined;

/**
 * `departingArtwork` of `own`, following the design state. Content without artwork of its own
 * subscribes to nothing, so showing it reads and polls nothing new.
 */
export function useDepartingArtwork(own: ContentArtwork): ContentArtwork {
  const version = () => (own ? state.version : 0);
  const current = useSyncExternalStore(
    own ? designOverrides.subscribe : noSubscription,
    version,
    version,
  );
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `current` stands for the design state
  return useMemo(() => departingArtwork(own), [own, current]);
}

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
