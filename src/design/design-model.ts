/**
 * DG-322: the Design area's model, React free, so the prototype's screens and later items share
 * it (concept RS-27 §3). Later items replace the fixture source (`design-fixtures.ts`), not this
 * model nor the screens.
 *
 * - **Themes** resolve in layers (§3.1): a role's value for a scheme is the nearest layer that
 *   writes it (the theme, its parent, then the shipped base); a role nobody writes takes its
 *   default, which names another role ("derived from the application theme", H9).
 * - **Contrast** (§5.1): every ink role carries the surface it is read on and the threshold that
 *   applies (4.5 for text, 3 for large text and graphics); the label is words plus a ratio, never
 *   colour alone (N11).
 * - **Story designs** (§5.1): master zones and layout regions on the 1920 × 1080 canvas, a
 *   "Duplicate layout" naming rule, and a YAML source the editor writes and reads back.
 */
import type { StoryTypeLook } from "../../server/managed/story-look.mjs";
import { shortVersion } from "./short-version.mjs";
import { storyStage, type StoryStage } from "../spec/story-stage.mjs";
import {
  CONTRAST_THRESHOLD as SHARED_THRESHOLD,
  measureContrast,
  type UnmeasuredReason,
} from "../spec/colour-contrast.mjs";

export type Scheme = "light" | "dark";
export const SCHEMES: readonly Scheme[] = ["light", "dark"];

export type RoleGroupId =
  "brand" | "slide" | "document" | "diagram" | "illustration";

export type ContrastKind = "text" | "large" | "graphic";

export interface RoleDefinition {
  /** `<group>.<key>`, unique. */
  id: string;
  group: RoleGroupId;
  key: string;
  label: string;
  hint: string;
  /** The role this one follows when no layer writes it; absent for brand roles (the base writes them). */
  follows?: string;
  /** The surface role this ink is read on, and which threshold applies. */
  readOn?: { role: string; kind: ContrastKind };
}

export interface RoleValue {
  light?: string;
  dark?: string;
}

export interface ThemeLayer {
  /** The name content refers to (`theme:`); never a company name in code. */
  name: string;
  label: string;
  version: string;
  /** `null` only for the shipped base. */
  extends: string | null;
  /** Overrides only: every key not written here follows the parent. */
  values: Readonly<Record<string, RoleValue>>;
  /** DG-327: the display and body families this layer writes, when it writes any. */
  fonts?: Readonly<{ display?: string; body?: string }>;
  /** DG-327: the primary and inverse logo (artwork names) this layer writes. */
  logos?: Readonly<{ primary?: string; inverse?: string }>;
  /** Stored artwork, including retirements; resolved within this theme's own chain. */
  artwork?: Readonly<Record<string, Record<string, unknown> | null>>;
}

export interface ResolvedRole {
  value: string;
  /** The layer that wrote the value, or `null` when it came from the role it follows. */
  writtenBy: string | null;
  /** The theme being resolved wrote it itself. */
  overridden: boolean;
  /** When followed: the role it was derived from. */
  via?: string;
}

/** A theme draft's edits: a value per scheme, or `null` to remove the theme's own override. */
export type ThemeDraft = Record<
  string,
  { light?: string | null; dark?: string | null }
>;

/** The CSS custom property a role is emitted as on a content root (§3.2). */
export function roleVariable(role: Pick<RoleDefinition, "group" | "key">) {
  return role.group === "brand"
    ? `--atlas-brand-${role.key}`
    : `--atlas-brand-${role.group}-${role.key}`;
}

export function themeChain(
  themes: readonly ThemeLayer[],
  name: string,
): ThemeLayer[] {
  const chain: ThemeLayer[] = [];
  const seen = new Set<string>();
  let current = themes.find((theme) => theme.name === name);
  while (current && !seen.has(current.name)) {
    chain.push(current);
    seen.add(current.name);
    const parent: string | null = current.extends;
    current = parent
      ? themes.find((theme) => theme.name === parent)
      : undefined;
  }
  return chain;
}

/** Artwork follows the nearest-theme precedence, including explicit retirements. */
export function themeArtworkOf(themes: readonly ThemeLayer[], name: string) {
  return Object.assign(
    {},
    ...themeChain(themes, name)
      .reverse()
      .map((layer) => layer.artwork ?? {}),
  ) as Record<string, Record<string, unknown> | null>;
}

/**
 * A role's value for one scheme: the nearest layer writing it, else the role it follows, resolved
 * in the same theme (so overriding the brand accent reaches every slide role that follows it).
 */
export function resolveRole(
  roles: readonly RoleDefinition[],
  themes: readonly ThemeLayer[],
  themeName: string,
  roleId: string,
  scheme: Scheme,
  depth = 0,
): ResolvedRole {
  const chain = themeChain(themes, themeName);
  for (const layer of chain) {
    const written = layer.values[roleId]?.[scheme];
    if (written)
      return {
        value: written,
        writtenBy: layer.name,
        overridden: layer.name === themeName,
      };
  }
  const role = roles.find((candidate) => candidate.id === roleId);
  if (role?.follows && depth < 8) {
    const followed = resolveRole(
      roles,
      themes,
      themeName,
      role.follows,
      scheme,
      depth + 1,
    );
    return {
      value: followed.value,
      writtenBy: null,
      overridden: false,
      via: role.follows,
    };
  }
  return { value: "#000000", writtenBy: null, overridden: false };
}

/** Every role's value for one scheme, as the CSS custom properties a content root carries. */
export function themeVariables(
  roles: readonly RoleDefinition[],
  themes: readonly ThemeLayer[],
  themeName: string,
  scheme: Scheme,
): Record<string, string> {
  const variables: Record<string, string> = {};
  for (const role of roles)
    variables[roleVariable(role)] = resolveRole(
      roles,
      themes,
      themeName,
      role.id,
      scheme,
    ).value;
  return variables;
}

// DG-327: every colour form a theme stores (hex in 3/4/6/8 digits, oklch and friends, `var()`),
// written in one canonical form. Plain JavaScript so Node's test runner loads it directly.
export { isColour, normalizeColour } from "./theme-colour.mjs";

/**
 * `#rgb` or `#rrggbb`, case-insensitive: a story design's colour token, which its schema keeps
 * to six hex digits (`normalizeHex` widens `#rgb`). Themes take every form (`isColour`).
 */
export function isHex(value: string): boolean {
  return /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value.trim());
}

export function normalizeHex(value: string): string {
  const hex = value.trim().toUpperCase();
  return hex.length === 4
    ? `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}`
    : hex;
}

export {
  contrastRatio,
  luminance,
  parseColour,
} from "../spec/colour-contrast.mjs";
export type { SrgbColour, UnmeasuredReason } from "../spec/colour-contrast.mjs";

export const CONTRAST_THRESHOLD: Record<ContrastKind, number> = {
  ...SHARED_THRESHOLD,
};

/** `passes` is false when not measured, so nothing can count an unmeasured colour as passed. */
export type ContrastVerdict = { threshold: number } & (
  | {
      measurable: true;
      ratio: number;
      /** Shown to one decimal, rounded down so "4.5" never hides 4.47. */
      ratioText: string;
      passes: boolean;
    }
  | {
      measurable: false;
      reason: UnmeasuredReason;
      ratio: null;
      ratioText: null;
      passes: false;
    }
);

export function contrastVerdict(
  ink: string,
  surface: string,
  kind: ContrastKind,
): ContrastVerdict {
  const threshold = CONTRAST_THRESHOLD[kind];
  const measured = measureContrast(ink, surface);
  if (typeof measured !== "number")
    return {
      threshold,
      measurable: false,
      reason: measured,
      ratio: null,
      ratioText: null,
      passes: false,
    };
  return {
    threshold,
    measurable: true,
    ratio: measured,
    ratioText: `${(Math.floor(measured * 10) / 10).toFixed(1)}:1`,
    passes: measured >= threshold,
  };
}

/**
 * WCAG 2.2 1.4.6: large text reaches AAA at 4.5:1, where other text needs 7:1. 1.4.11 gives
 * graphics one level only, so they have no AAA.
 */
const AAA_LARGE = 4.5;

/**
 * A verdict's chip text: one level and the colour's own ratio ("AAA 7.3:1", "AAA large 10.4:1",
 * "AA graphics 6.7:1", "Below AA graphics 2.1:1"), or "Not measured". The threshold is not
 * repeated; the chip's title carries it.
 */
export function contrastLabel(verdict: ContrastVerdict, kind: ContrastKind) {
  if (!verdict.measurable) return "Not measured";
  const suffix = kind === "graphic" ? " graphics" : "";
  const level = !verdict.passes
    ? `Below AA${suffix}`
    : kind === "text"
      ? verdict.ratio >= 7
        ? "AAA"
        : "AA"
      : kind === "large"
        ? verdict.ratio >= AAA_LARGE
          ? "AAA large"
          : "AA large"
        : `AA${suffix}`;
  return `${level} ${verdict.ratioText}`;
}

/**
 * The one scheme a folded role row speaks for. A failure in either scheme comes first; then a
 * scheme that was not measured, because the other scheme's pass would read as a pass for both;
 * only when both are measured and pass, the weaker of them.
 */
export function foldedContrast<T extends { ink: string; surface: string }>(
  entries: readonly [T, ...T[]],
  kind: ContrastKind,
): T {
  const read = entries.map((entry) => ({
    entry,
    verdict: contrastVerdict(entry.ink, entry.surface, kind),
  }));
  let weakest: { entry: T; ratio: number } | null = null;
  for (const { entry, verdict } of read)
    if (verdict.measurable && (!weakest || verdict.ratio < weakest.ratio))
      weakest = { entry, ratio: verdict.ratio };
  if (weakest && weakest.ratio < CONTRAST_THRESHOLD[kind]) return weakest.entry;
  const unmeasured = read.find(({ verdict }) => !verdict.measurable);
  return unmeasured?.entry ?? weakest?.entry ?? entries[0];
}

/** "Duplicate layout" adds `<name>-copy`, then `-copy-2`, … after the original (§5.1). */
export function copyName(existing: readonly string[], name: string): string {
  const taken = new Set(existing);
  const base = `${name}-copy`;
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

/** The title shown for a copied layout. */
export function copyTitle(title: string): string {
  return `${title} (copy)`;
}

// ---------------------------------------------------------------------------------------------
// Story designs: zones on the canvas.

export const CANVAS = { width: 1920, height: 1080 } as const;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type ZoneKind =
  | "logo"
  | "footer"
  | "page-number"
  | "confidentiality"
  | "art"
  | "title"
  | "subtitle"
  | "body"
  | "media"
  /** One short line of text: a stored `inline` or `lines` region (presenter, date). */
  | "text";

export interface Zone {
  id: string;
  kind: ZoneKind;
  label: string;
  rect: Rect;
  /** DG-325: the artwork piece an `art` zone draws (its catalog slug, `slide-contrail-top`). */
  artwork?: string;
  /** DG-325: how a stored piece sits in the zone (`art`, `logo`), as the slide engine places it. */
  anchor?: ArtworkAnchor;
  flip?: boolean;
  /** DG-325: the stored type of a text zone; absent for a design that stores none (fixtures). */
  look?: StoryTypeLook;
}

/** Where a stored artwork piece sits (story-template.v1 `artwork.<id>.anchor`). */
export type ArtworkAnchor = "left" | "right" | "full";

/** A stored artwork piece as a slide draws it: its catalog slug, anchor and flip. */
export interface PlacedArtwork {
  slug: string;
  anchor?: ArtworkAnchor;
  flip: boolean;
  /** DG-340: what the piece's own entry adds to its place (`artworkShape`), as CSS declarations. */
  shape?: string;
  /** DG-340: the fade that keeps it clear of the footers (`footerCover`), as CSS declarations. */
  cover?: string;
}

/** DG-340: what a layout changes of a master zone on this layout (`layouts.<id>.fixed`, surface). */
export interface ZoneChange {
  rect?: Rect;
  look?: StoryTypeLook;
  /** The layout leaves this zone out (`layouts.<id>.fixed.<zone>: false`). */
  hidden?: boolean;
}

export interface StoryLayout {
  name: string;
  title: string;
  /** Uses the dark surface. */
  dark?: boolean;
  regions: Zone[];
  /** DG-325: the stored surface's background role; absent for a design that stores none. */
  background?: string;
  /** DG-325: the layout's first artwork variant, drawn beneath its regions. */
  artwork?: PlacedArtwork;
  /** DG-325: the logo piece this layout's surface takes. */
  logo?: PlacedArtwork;
  /** DG-340: master zones this layout draws differently, by zone id. */
  fixed?: Record<string, ZoneChange>;
}

export interface StoryDesignModel {
  master: Zone[];
  layouts: StoryLayout[];
  /** The surround and default transition used when presenting slides. */
  stage?: StoryStage;
  /** Existing design artwork available as a presentation background. */
  artwork?: Record<string, { ref: string }>;
  /** DG-325: the stored font family (`fonts.family`). */
  fontFamily?: string;
  /**
   * DG-327: the design's own colour tokens (`tokens.<role>`), drawn over its theme's roles of
   * the same name.
   */
  tokens?: Record<string, string>;
}

/** Keeps a rectangle on the canvas and at least 24 px in each direction. */
export function clampRect(rect: Rect, canvas = CANVAS): Rect {
  const w = Math.round(Math.min(Math.max(rect.w, 24), canvas.width));
  const h = Math.round(Math.min(Math.max(rect.h, 24), canvas.height));
  const x = Math.round(Math.min(Math.max(rect.x, 0), canvas.width - w));
  const y = Math.round(Math.min(Math.max(rect.y, 0), canvas.height - h));
  return { x, y, w, h };
}

/** The keyboard's nudge (§6): arrows move 1 px, Shift 10; Alt with arrows resizes. */
export function nudgeRect(
  rect: Rect,
  key: string,
  { shift, alt }: { shift: boolean; alt: boolean },
): Rect | null {
  const step = shift ? 10 : 1;
  const delta: Record<string, [number, number]> = {
    ArrowLeft: [-step, 0],
    ArrowRight: [step, 0],
    ArrowUp: [0, -step],
    ArrowDown: [0, step],
  };
  const d = delta[key];
  if (!d) return null;
  return clampRect(
    alt
      ? { ...rect, w: rect.w + d[0], h: rect.h + d[1] }
      : { ...rect, x: rect.x + d[0], y: rect.y + d[1] },
  );
}

/** Inserts a copy of a layout right after it, named by `copyName`. */
export function duplicateLayout(
  model: StoryDesignModel,
  name: string,
): { model: StoryDesignModel; name: string } | null {
  const index = model.layouts.findIndex((layout) => layout.name === name);
  const original = model.layouts[index];
  if (index < 0 || !original) return null;
  const next = copyName(
    model.layouts.map((layout) => layout.name),
    name,
  );
  const copy: StoryLayout = {
    ...original,
    name: next,
    title: copyTitle(original.title),
    regions: original.regions.map((region) => ({
      ...region,
      rect: { ...region.rect },
    })),
  };
  const layouts = [...model.layouts];
  layouts.splice(index + 1, 0, copy);
  return { model: { ...model, layouts }, name: next };
}

export function moveZone(
  model: StoryDesignModel,
  scope: "master" | string,
  id: string,
  rect: Rect,
): StoryDesignModel {
  const place = (zones: Zone[]) =>
    zones.map((zone) =>
      zone.id === id ? { ...zone, rect: clampRect(rect) } : zone,
    );
  if (scope === "master") return { ...model, master: place(model.master) };
  return {
    ...model,
    layouts: model.layouts.map((layout) =>
      layout.name === scope
        ? { ...layout, regions: place(layout.regions) }
        : layout,
    ),
  };
}

// ---------------------------------------------------------------------------------------------
// Versions and governance.

export type VersionStatus = "published" | "draft" | "proposed";

/** The version a draft proposes: a colour change is a minor (§3.5). */
export function nextMinor(version: string): string {
  const [major, minor] = version.split(".").map(Number);
  return `${major}.${(minor ?? 0) + 1}.0`;
}

/**
 * The versions a draft names. Normally it proposes the next minor of the version it started
 * from. Once someone else has published that number while the draft was open, the draft moves
 * on: it proposes the number after theirs, so the badge, the button and the dialog never repeat
 * a number that is already taken.
 */
export function draftVersions(
  base: string,
  publishedMeanwhile: boolean,
): { theirs: string | null; proposed: string } {
  const theirs = publishedMeanwhile ? nextMinor(base) : null;
  return { theirs, proposed: nextMinor(theirs ?? base) };
}

/**
 * A version as cards, badges and buttons show it (copy: "Publish version 1.2"): "1.2.0" reads
 * "1.2". Only a patch of 0 is dropped: "1.1.1", "1.1.2" and "1.2.0-rc.1" stay in full, so two
 * versions never read the same.
 */
export { shortVersion };

const DAY_MONTH = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
});
const DAY_MONTH_YEAR = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
});
const localDay = (date: Date) =>
  `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;

/**
 * When a version was published, as the prototype words it: "Just now", "5 min ago", "2 h ago"
 * (the same day), "Yesterday", "12 Oct" (this year), "12 Oct 2025". A value that is no time is
 * returned as it is.
 */
export function versionWhen(value: string, now: Date = new Date()): string {
  const at = new Date(value);
  if (!/^\d{4}-\d{2}-\d{2}/.test(value) || Number.isNaN(at.getTime()))
    return value;
  const minutes = Math.floor((now.getTime() - at.getTime()) / 60_000);
  if (minutes >= 0 && minutes < 1) return "Just now";
  if (minutes >= 1 && minutes < 60) return `${minutes} min ago`;
  if (minutes >= 0 && localDay(at) === localDay(now))
    return `${Math.floor(minutes / 60)} h ago`;
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (localDay(at) === localDay(yesterday)) return "Yesterday";
  return at.getFullYear() === now.getFullYear()
    ? DAY_MONTH.format(at)
    : DAY_MONTH_YEAR.format(at);
}

/** The slide's scale in a pane: the whole 1920 × 1080 canvas fits, width and height (§6). */
export function fitScale(
  size: { width: number; height: number },
  byWidthOnly: boolean,
): number {
  if (size.width <= 0) return 0.4;
  const byWidth = size.width / CANVAS.width;
  if (byWidthOnly || size.height <= 0) return byWidth;
  return Math.min(byWidth, size.height / CANVAS.height);
}

// Copy.

/** "1 story", "6 stories": every count in the Design area goes through here (§6 copy). */
export function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** The draft badge's tail: "no changes" or "3 changed" (one wording for every editor). */
export function changeSummary(count: number): string {
  return count ? `${count} changed` : "no changes";
}

/** Parts a story design draft changed: moved or resized zones, plus added or removed layouts. */
export function storyChangeCount(
  before: StoryDesignModel,
  after: StoryDesignModel,
): number {
  const same = (a: Rect, b: Rect) =>
    a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
  const zoneChanges = (was: readonly Zone[], now: readonly Zone[]) =>
    now.filter((zone) => {
      const old = was.find((entry) => entry.id === zone.id);
      return !old || !same(old.rect, zone.rect);
    }).length;
  let count = zoneChanges(before.master, after.master);
  const beforeStage = storyStage(before);
  const afterStage = storyStage(after);
  if (
    JSON.stringify(beforeStage.background) !==
    JSON.stringify(afterStage.background)
  )
    count++;
  if (beforeStage.transition !== afterStage.transition) count++;
  const names = new Set(before.layouts.map((layout) => layout.name));
  for (const layout of after.layouts) {
    const old = before.layouts.find((entry) => entry.name === layout.name);
    if (!old) count += 1;
    else count += zoneChanges(old.regions, layout.regions);
    names.delete(layout.name);
  }
  return count + names.size;
}

// ---------------------------------------------------------------------------------------------
// Undo (concept §6: "every action is one undo step").

/**
 * One editor's undo history: snapshots of what the editor looked like before each step (the
 * draft and what was selected), newest last. A step with a `group` merges into the step before
 * it when that step has the same group and is younger than the pause, so a run of arrow nudges
 * on one part, or the keystrokes of one hex field, is one step; `sealHistory` ends the run
 * (focus leaves the part or the field).
 */
export interface UndoHistory<T> {
  past: readonly T[];
  future: readonly T[];
  /** The group of the newest step while it may still grow, else `null`. */
  open: string | null;
  /** When the newest step last grew (ms, the caller's clock). */
  at: number;
}

export function emptyHistory<T>(): UndoHistory<T> {
  return { past: [], future: [], open: null, at: 0 };
}

/** Records a step taken from `before`; a new step always clears what Redo could bring back. */
export function recordStep<T>(
  history: UndoHistory<T>,
  before: T,
  {
    group = null,
    now = 0,
    pause = 0,
  }: { group?: string | null; now?: number; pause?: number } = {},
): UndoHistory<T> {
  const merges =
    group !== null &&
    history.open === group &&
    history.past.length > 0 &&
    now - history.at <= pause;
  return {
    past: merges ? history.past : [...history.past, before],
    future: [],
    open: group,
    at: now,
  };
}

/** Closes the newest step so the next one stands alone. */
export function sealHistory<T>(history: UndoHistory<T>): UndoHistory<T> {
  return history.open === null ? history : { ...history, open: null };
}

/**
 * Keeps the content of `current` but takes the view (selection, open group) of `target`. The
 * state an undo pushes onto the redo stack then shows the part that step changed, so Redo
 * reveals its change just as Undo does, rather than whatever happened to be open at undo time.
 */
export type Reveal<T> = (current: T, target: T) => T;

/** Steps back: the snapshot to restore, and `current` kept for Redo. `null` when nothing is left. */
export function undoStep<T>(
  history: UndoHistory<T>,
  current: T,
  reveal?: Reveal<T>,
): { history: UndoHistory<T>; state: T } | null {
  const state = history.past[history.past.length - 1];
  if (state === undefined) return null;
  return {
    history: {
      past: history.past.slice(0, -1),
      future: [reveal ? reveal(current, state) : current, ...history.future],
      open: null,
      at: 0,
    },
    state,
  };
}

/** Steps forward again after an undo. `null` when nothing was undone. */
export function redoStep<T>(
  history: UndoHistory<T>,
  current: T,
  reveal?: Reveal<T>,
): { history: UndoHistory<T>; state: T } | null {
  const state = history.future[0];
  if (state === undefined) return null;
  return {
    history: {
      past: [...history.past, reveal ? reveal(current, state) : current],
      future: history.future.slice(1),
      open: null,
      at: 0,
    },
    state,
  };
}

/** Which history command a key press asks for: Mod+Z undoes, Mod+Shift+Z and Ctrl+Y redo. */
export function undoKey(event: {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}): "undo" | "redo" | null {
  if (event.altKey || !(event.metaKey || event.ctrlKey)) return null;
  const key = event.key.toLowerCase();
  if (key === "z") return event.shiftKey ? "redo" : "undo";
  if (key === "y" && event.ctrlKey && !event.metaKey && !event.shiftKey)
    return "redo";
  return null;
}

/** Keeps a typed geometry value on the canvas: the value used and the range, when clamped. */
export function clampGeometry(
  rect: Rect,
  key: keyof Rect,
  value: number,
  canvas = CANVAS,
): { rect: Rect; clamped: { min: number; max: number } | null } {
  const next = clampRect({ ...rect, [key]: value }, canvas);
  const extent = key === "x" || key === "w" ? canvas.width : canvas.height;
  const range =
    key === "x"
      ? { min: 0, max: canvas.width - next.w }
      : key === "y"
        ? { min: 0, max: canvas.height - next.h }
        : { min: 24, max: extent };
  return {
    rect: next,
    clamped: next[key] === Math.round(value) ? null : range,
  };
}

/** The three Design sections a theme package's members come from, by document kind. */
export const MEMBER_SECTION = {
  theme: "themes",
  "story-template": "stories",
  "document-design": "documents",
} as const;
export type MemberKind = keyof typeof MEMBER_SECTION;

/** A packaged design's kind and what a package draft does to it, as a person reads them. */
export const MEMBER_WORDS = {
  kind: {
    theme: "Theme",
    "story-template": "Story design",
    "document-design": "Document design",
  },
  change: { changed: "Changed", added: "Added", removed: "Removed" },
} as const;

/** A packaged design's versions: "1.0 to 1.1", or the one it has. */
export function memberVersions(
  current: string | null,
  next: string | null,
): string | null {
  if (current && next && current !== next)
    return `${shortVersion(current)} to ${shortVersion(next)}`;
  const version = next ?? current;
  return version ? shortVersion(version) : null;
}

/** DG-547: a published theme package and the designs its version holds. */
export interface DesignPackage {
  documentId: string;
  name: string;
  /** The package's own `label:`, null when it has none. */
  label: string | null;
  version: string;
  publicationId: string;
  members: readonly {
    documentId: string;
    kind: MemberKind;
    name: string;
    version: string;
    publicationId: string;
  }[];
}

/** A package's name on screen: its label, else its name as words. */
export function packageLabel(pack: {
  name: string;
  label: string | null;
}): string {
  const label = pack.label?.trim();
  if (label) return label;
  const words = pack.name.replace(/[-_]+/g, " ").trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : pack.name;
}

/** The package that holds a design, found by kind and name; undefined for a design in none. */
export function packageHolding<P extends DesignPackage>(
  packages: readonly P[] | undefined,
  kind: MemberKind,
  name: string,
): P | undefined {
  return packages?.find((pack) =>
    pack.members.some((member) => member.kind === kind && member.name === name),
  );
}

const MEMBER_ORDER: readonly MemberKind[] = [
  "theme",
  "story-template",
  "document-design",
];

/**
 * DG-547: the Themes page's groups: each package with the designs of it the page can draw, its
 * theme first, then its story designs and document designs; then the themes in no package. A
 * member the reader's lists do not hold draws no card, and a package left with none no group.
 */
export function packageGroups<P extends DesignPackage>(
  packages: readonly P[] | undefined,
  shown: Readonly<Record<MemberKind, readonly string[]>>,
): {
  groups: { pack: P; members: { kind: MemberKind; name: string }[] }[];
  loose: string[];
} {
  const groups = (packages ?? [])
    .map((pack) => ({
      pack,
      members: MEMBER_ORDER.flatMap((kind) =>
        shown[kind]
          .filter((name) =>
            pack.members.some((m) => m.kind === kind && m.name === name),
          )
          .map((name) => ({ kind, name })),
      ),
    }))
    .filter((group) => group.members.length > 0);
  return {
    groups,
    loose: shown.theme.filter(
      (name) => !packageHolding(packages, "theme", name),
    ),
  };
}

/**
 * The overview's Artwork picture: the first cover, then the logo drawn for a dark ground and the
 * one for a light ground, chosen by kind and ground (never by ID) so stored artwork draws as the
 * fixtures do.
 */
export function artworkMosaic<
  T extends { id: string; kind: string; ground?: "light" | "dark" },
>(artwork: readonly T[]): { lead: T | undefined; side: T[] } {
  const logos = artwork.filter((piece) => piece.kind === "Logo");
  return {
    // The lowest id, not the list's first: the list sorts by label, and a rename must not change
    // the overview's picture.
    lead: artwork
      .filter((piece) => piece.kind === "Cover")
      .sort((a, b) => a.id.localeCompare(b.id))[0],
    side: [
      logos.find((piece) => piece.ground === "dark"),
      logos.find((piece) => piece.ground !== "dark"),
    ].filter((piece): piece is T => piece !== undefined),
  };
}
