/**
 * DG-93 D2b1 — what the marketecture renderers read, the React Flow flags they rely on, their
 * accessible names and their paint. React-free.
 *
 * Every `mk/*` renderer draws from `data.geometry` (the `lane-grid` family's absolute drawing
 * coordinates, src/layout/families/lane-grid-model.ts): a renderer subtracts its own node origin
 * (`geometry.rect`, or `geometry.outer` for a tile) and never measures text itself, so the canvas,
 * the Node tests and the published viewer draw the same boxes.
 */
import type { CSSProperties } from "react";
import type { Edge, Node } from "../../compat/flow";
import type {
  LaneGridArrowRoute,
  LaneGridConnector,
  LaneGridRect,
  LaneGridRegionBox,
  LaneGridRegionType,
  LaneGridSheetFit,
  LaneGridTextBox,
  LaneGridTileBox,
  LaneGridTileSize,
} from "../../layout/families/lane-grid-model";
import type {
  MkArrowData,
  MkBadgeData,
  MkCaptionData,
  MkRegionData,
  MkTileData,
} from "../../spec/flow-spec/marketecture";
import type { ResolvedStyle, StyleProfile } from "../../style/types";
import { inThemeFamily } from "../../style/resolve-style";
import { DARK_CANVAS_ROLES } from "../../style/canvas-paint";

/** The sheet frame the *Slide* lens draws under the picture (not part of the authored scene). */
export const MK_SHEET_TYPE = "mk/sheet";
export const MK_SHEET_ID = "@marketecture-sheet";

export type MkRegionNode = Node<
  MkRegionData & {
    geometry: LaneGridRegionBox;
    /** The chevrons of a `connector: chevron` row, from `layoutLaneGridScene().connectors`. */
    connectors?: readonly LaneGridConnector[];
  },
  "mk/region"
>;
export type MkTileNode = Node<
  MkTileData & { geometry: LaneGridTileBox },
  "mk/tile"
>;
export type MkCaptionNode = Node<
  MkCaptionData & { geometry: LaneGridTextBox },
  "mk/caption"
>;
export type MkBadgeNode = Node<
  MkBadgeData & { geometry: LaneGridTextBox },
  "mk/badge"
>;
export type MkSheetNode = Node<{ sheet: LaneGridSheetFit }, "mk/sheet">;
export type MkArrowEdgeData = MkArrowData & { route?: LaneGridArrowRoute };
export type MkArrowEdge = Edge<MkArrowEdgeData, "mk/arrow">;

/**
 * DG-417: a tile that is an element of the picture, not a region's title cell (a title cell is
 * drawn as a tile but is its region's title, so it counts as no tile and keys as no tile).
 */
export const isMkElementTile = (node: Node): boolean =>
  node.type === "mk/tile" &&
  (node.data as MkTileData | undefined)?.laneGrid?.titleCell !== true;

/**
 * Stacking: the sheet under everything, then regions (React Flow lifts a child above its
 * parent, so nested regions and their tiles stack by depth), then arrows above every node
 * (an arrow only crosses gaps, never a tile, so it never hides one), under its own label pill
 * (the edge-label layer at 1000).
 */
export const MK_Z = { sheet: -1, region: 0, leaf: 0, arrow: 900 } as const;

/**
 * The per-type React Flow flags. A region and a tile leave `draggable` unset, so the canvas's own
 * `nodesDraggable` decides (false in view mode, presenting and the viewer, true when editing):
 * a drag there only ever reorders, `layout/use-marketecture-reorder.ts` snaps the node back and
 * writes an order, never a position (owner decision 2026-10-04). Setting `draggable: true`
 * here would override a read-only canvas. Root, captions, badges and the sheet are never
 * draggable. Regions and tiles are tab stops with a name; captions and
 * badges are read in place (their words are the DOM text) and are not tab stops; the root
 * stack and the sheet are invisible scaffolding and take no pointer events.
 */
export const MK_NODE_DEFAULTS = {
  root: {
    draggable: false,
    selectable: false,
    focusable: false,
    zIndex: MK_Z.region,
    style: { pointerEvents: "none" as const },
  },
  region: { zIndex: MK_Z.region },
  tile: { zIndex: MK_Z.leaf },
  text: {
    draggable: false,
    selectable: false,
    focusable: false,
    zIndex: MK_Z.leaf,
  },
  sheet: {
    draggable: false,
    selectable: false,
    focusable: false,
    deletable: false,
    zIndex: MK_Z.sheet,
    style: { pointerEvents: "none" as const },
  },
} as const;

export const MK_EDGE_DEFAULTS = {
  zIndex: MK_Z.arrow,
  focusable: true,
  deletable: false,
} as const;

/** Words for a region type, for its accessible name and the legend. */
export const REGION_TYPE_LABEL: Readonly<Record<LaneGridRegionType, string>> = {
  panel: "Panel",
  band: "Band",
  column: "Column",
  row: "Row",
  grid: "Grid",
  stack: "Stack",
  hub: "Hub",
};

export const TILE_SIZE_LABEL: Readonly<Record<LaneGridTileSize, string>> = {
  chip: "chip",
  tile: "tile",
  card: "card",
  bullet: "list item",
};

/** "Panel: Capabilities" — type first, so an untitled region still has a name. */
export function regionAriaLabel(
  data: Pick<MkRegionData["laneGrid"], "type" | "title" | "cellTitle">,
): string {
  const word = REGION_TYPE_LABEL[data.type];
  // DG-417: a title drawn as the region's first cell still names the region.
  const title = data.title || data.cellTitle;
  return title ? `${word}: ${title}` : word;
}

/** "Alerts, A message when a number moves., badges: new" — label, then caption and badges. */
export function tileAriaLabel(
  data: Pick<
    MkTileData["laneGrid"],
    "label" | "caption" | "badges" | "members"
  >,
): string {
  const parts = [data.label];
  if (data.caption) parts.push(data.caption);
  if (data.members?.length)
    parts.push(`includes ${data.members.map((m) => m.label).join(", ")}`);
  if (data.badges?.length) parts.push(`badges: ${data.badges.join(", ")}`);
  return parts.join(", ");
}

/** "Arrow from Foundation to Capabilities: powers". */
export function arrowAriaLabel(
  from: string,
  to: string,
  label: string | undefined,
): string {
  return `Arrow from ${from} to ${to}${label ? `: ${label}` : ""}`;
}

/** A rect relative to an origin (a renderer's own node box). */
export function local(
  rect: LaneGridRect,
  origin: { x: number; y: number },
): CSSProperties {
  return {
    left: rect.x - origin.x,
    top: rect.y - origin.y,
    width: rect.width,
    height: rect.height,
  };
}

// ── Paint ────────────────────────────────────────────────────────────────────────────

/**
 * A fixed resolved palette, or null for application light/dark tokens. The organization pack's
 * theme family (`dialect.themeFamily`) follows the application theme as well. Keep the
 * fixed-profile seam for explicit resolved profile consumers; a root theme of that family no
 * longer forces a fixed canvas.
 */
export function marketectureProfile(
  style: ResolvedStyle,
  theme?: string,
): StyleProfile | null {
  const asked = theme !== undefined && inThemeFamily(theme);
  return asked && !style.visual.ground.followTheme ? style.visual : null;
}

/** A theme's `diagram` role where it departs from the corporate theme, else today's token. */
const role = (name: string, token: string) =>
  `var(--atlas-delta-diagram-${name}, ${token})`;

/**
 * CSS custom properties every `mk/*` renderer paints with. Tokens by default (the theme's light
 * or dark); the profile's own colours when one is fixed. One set, so a renderer has one code
 * path: `bg-(--mk-tile)` and so on. DG-324: the roles a content theme may set read its departure
 * first (`src/themes/content-root.mjs`), which only a chosen theme's root carries, so the default
 * theme paints exactly these tokens. Flow lines and their labels take no role: thin and gray.
 */
export function marketecturePaint(
  profile: StyleProfile | null,
  canvas?: ResolvedStyle["canvas"],
): CSSProperties {
  if (canvas === "dark") return darkCanvasPaint();
  if (!profile)
    return {
      "--mk-region": role("zone", "var(--card)"),
      "--mk-region-muted":
        "light-dark(var(--surface-muted), color-mix(in oklab, var(--card) 85%, var(--foreground)))",
      "--mk-region-border":
        "color-mix(in oklab, var(--border) 80%, var(--foreground))",
      "--mk-region-title": role("typography", "var(--foreground)"),
      "--mk-region-accent": role("hero", "var(--primary)"),
      "--mk-tile": role(
        "other",
        "light-dark(var(--card), color-mix(in oklab, var(--card) 92%, var(--foreground)))",
      ),
      "--mk-tile-text": role("typography", "var(--card-foreground)"),
      "--mk-tile-muted": role("muted", "var(--muted-foreground)"),
      "--mk-tile-border": "var(--border)",
      "--mk-mark": "var(--foreground)",
      "--mk-mark-ground": "transparent",
      "--mk-badge": role("pill", "var(--secondary)"),
      "--mk-badge-text": role("pill-ink", "var(--secondary-foreground)"),
      "--mk-badge-border": "var(--border)",
      "--mk-caption": role("muted", "var(--muted-foreground)"),
      "--mk-chevron": "var(--muted-foreground)",
      "--mk-sheet": role("ground", "var(--background)"),
      "--mk-sheet-border": "var(--border)",
      "--mk-arrow": "var(--muted-foreground)",
      "--mk-label": "var(--background)",
    } as CSSProperties;
  const { roles, typography, pills, ground } = profile;
  return {
    "--mk-region": roles.zone.fill,
    "--mk-region-muted": `color-mix(in srgb, ${roles.zone.fill} 70%, ${ground.fill})`,
    "--mk-region-border": `color-mix(in srgb, ${typography.muted} 28%, transparent)`,
    "--mk-region-title": typography.text,
    "--mk-region-accent": roles.hero.fill,
    "--mk-tile": roles.other.fill,
    "--mk-tile-text": roles.other.text,
    "--mk-tile-muted": `color-mix(in srgb, ${roles.other.text} 78%, transparent)`,
    "--mk-tile-border": "transparent",
    "--mk-mark": roles.other.text,
    "--mk-mark-ground": "transparent",
    "--mk-badge": pills.fill,
    "--mk-badge-text": pills.text,
    "--mk-badge-border": "transparent",
    "--mk-caption": typography.muted,
    "--mk-chevron": roles.hero.fill,
    "--mk-sheet": ground.fill,
    "--mk-sheet-border": `color-mix(in srgb, ${typography.muted} 35%, transparent)`,
    "--mk-arrow": typography.muted,
    "--mk-label": ground.fill,
  } as CSSProperties;
}

/**
 * DG-416 (RS-36 A2): `style: { canvas: dark }`, with or without a profile. The sheet is the
 * ground; region frames fill with the zone and stroke with the muted line; titles, labels,
 * captions, arrows and chevrons are the typography; tiles keep a muted frame on a transparent
 * fill. Pills keep the pill roles.
 */
function darkCanvasPaint(): CSSProperties {
  const { ground, zone, line, ink } = DARK_CANVAS_ROLES;
  return {
    "--mk-region": zone,
    "--mk-region-muted": zone,
    "--mk-region-border": line,
    "--mk-region-title": ink,
    "--mk-region-accent": role("hero", "var(--primary)"),
    "--mk-tile": "transparent",
    "--mk-tile-text": ink,
    "--mk-tile-muted": ink,
    "--mk-tile-border": line,
    "--mk-mark": ink,
    "--mk-mark-ground": "transparent",
    "--mk-badge": "var(--atlas-brand-diagram-pill)",
    "--mk-badge-text": "var(--atlas-brand-diagram-pill-ink)",
    "--mk-badge-border": "transparent",
    "--mk-caption": ink,
    "--mk-chevron": ink,
    "--mk-sheet": ground,
    "--mk-sheet-border": line,
    "--mk-arrow": ink,
    "--mk-label": ground,
  } as CSSProperties;
}
