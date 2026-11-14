import { visualTextWidth } from "../layout/text-width";
import type { ArchNodeData, ArchNodeVariant } from "./arch-node-data";

/**
 * DG-236 — the deployment marks of an architecture node: artifact chips (name left, mono
 * version right) stacked 8 px apart inside the node, and an `xN` replica badge on the node's
 * top-right corner. React-free: the drawing (`service-node.tsx`), the layout size estimate
 * (`layout/node-size-estimate.ts`) and the geometry tests read the same numbers, so a node
 * grows to fit its chips in the browser, in the viewer and in the server layout alike.
 * Text widths come from `visualTextWidth`, the shared deterministic estimate.
 */

/** Chip height in px (the drawing's `h-6`). */
export const CHIP_HEIGHT = 24;
/** Gap between stacked chips, and between the node's text and the first chip (card look). */
export const CHIP_GAP = 8;
/** Horizontal padding inside a chip (`px-2`). */
export const CHIP_PAD_X = 8;
/** Space between a chip's name and its version (`gap-2`). */
export const CHIP_NAME_GAP = 8;
/** Replica badge height (`h-5`) and its horizontal padding (`px-1.5`). */
export const REPLICA_HEIGHT = 20;
export const REPLICA_PAD_X = 6;
/** The badge sits this far outside the node's corner (`-top-2 -end-2`). */
export const REPLICA_OVERHANG = 8;

/** Node width per look when it carries artifacts; the icon look widens from 128 to 192 px. */
export const DEPLOYED_WIDTH: Record<ArchNodeVariant, number> = {
  icon: 192,
  card: 240,
};
/** Node width per look without artifacts (`archNodeVariants`). */
export const BASE_WIDTH: Record<ArchNodeVariant, number> = {
  icon: 128,
  card: 240,
};
const PAD: Record<ArchNodeVariant, number> = { icon: 8, card: 12 };
/** The gap between text rows inside the node (`gap-1` icon, `gap-2` card). */
const ROW_GAP: Record<ArchNodeVariant, number> = { icon: 4, card: 8 };

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ChipFrame extends Rect {
  name: string;
  version: string;
  /** Pixels the name may use before it is cut with an ellipsis. */
  nameRoom: number;
}

export interface DeploymentFrame {
  width: number;
  height: number;
  /** The mark (icon tile, or the card's small mark) and the title block, for overlap checks. */
  mark: Rect;
  title: Rect;
  chips: ChipFrame[];
  /** Only when `replicas` is written; hangs off the top-right corner. */
  badge?: Rect;
}

export type DeploymentInput = Pick<
  ArchNodeData,
  "title" | "subtitle" | "badges" | "artifacts" | "replicas"
> & { audience?: string };

/** The replica badge's text: `x3`. */
export function replicaLabel(replicas: number): string {
  return `x${replicas}`;
}

export function hasArtifacts(data: Pick<ArchNodeData, "artifacts">): boolean {
  return (data.artifacts?.length ?? 0) > 0;
}

/** Width of the node: wider in the icon look once it carries artifacts. */
export function deployedNodeWidth(
  variant: ArchNodeVariant,
  data: Pick<ArchNodeData, "artifacts">,
): number {
  return hasArtifacts(data) ? DEPLOYED_WIDTH[variant] : BASE_WIDTH[variant];
}

/** Height of the chip stack alone: n chips, 8 px apart. 0 for none. */
export function chipStackHeight(count: number): number {
  return count > 0 ? count * CHIP_HEIGHT + (count - 1) * CHIP_GAP : 0;
}

/** Wrapped line count of `text` in `room` px by the shared width estimate (>= 1). */
function linesOf(text: string, room: number): number {
  return Math.max(1, Math.ceil(visualTextWidth(text) / Math.max(1, room)));
}

/**
 * Where everything of a node sits, in node-local px (origin at the node's top-left corner).
 * The text rows are an estimate of the drawing (icon look: tile, title, subtitle, badges;
 * card look: header, title, subtitle, badges); the chips follow the last row.
 */
export function deploymentFrame(
  variant: ArchNodeVariant,
  data: DeploymentInput,
): DeploymentFrame {
  const width = deployedNodeWidth(variant, data);
  const pad = PAD[variant];
  const gap = ROW_GAP[variant];
  const inner = width - 2 * pad;
  const hasBadges =
    (data.badges?.length ?? 0) > 0 || data.audience === "internal";
  let y = pad;
  let mark: Rect;
  let title: Rect;
  if (variant === "icon") {
    mark = { x: (width - 48) / 2, y, width: 48, height: 48 };
    y += 48 + gap;
    const lines = linesOf(data.title, inner);
    title = { x: pad, y, width: inner, height: 16 * lines };
    y += title.height;
    if (data.subtitle) {
      y += gap + 16 * linesOf(data.subtitle, inner);
    }
  } else {
    mark = { x: pad, y, width: 20, height: 20 };
    y += 20 + gap;
    title = { x: pad, y, width: inner, height: 24 };
    y += 24;
    if (data.subtitle) y += 20;
  }
  if (hasBadges) y += gap + 20;

  const artifacts = data.artifacts ?? [];
  const chips: ChipFrame[] = [];
  artifacts.forEach((artifact) => {
    y += CHIP_GAP; // the lead-in gap before the first chip, the stack gap between the rest
    const versionWidth = visualTextWidth(artifact.version);
    chips.push({
      x: pad,
      y,
      width: inner,
      height: CHIP_HEIGHT,
      name: artifact.name,
      version: artifact.version,
      nameRoom: Math.max(
        0,
        inner - 2 * CHIP_PAD_X - CHIP_NAME_GAP - versionWidth,
      ),
    });
    y += CHIP_HEIGHT;
  });
  const height = y + pad;

  const frame: DeploymentFrame = { width, height, mark, title, chips };
  if (data.replicas !== undefined) {
    const badgeWidth =
      visualTextWidth(replicaLabel(data.replicas)) + 2 * REPLICA_PAD_X;
    frame.badge = {
      x: width - badgeWidth + REPLICA_OVERHANG,
      y: -REPLICA_OVERHANG,
      width: badgeWidth,
      height: REPLICA_HEIGHT,
    };
  }
  return frame;
}

/** Whether two rectangles share area (touching edges do not count). */
export function rectsOverlap(a: Rect, b: Rect): boolean {
  return (
    a.x < b.x + b.width &&
    b.x < a.x + a.width &&
    a.y < b.y + b.height &&
    b.y < a.y + a.height
  );
}

/**
 * Extra node height the artifacts add on top of the estimate's base height, for the layout
 * size estimate: the stack plus the 8 px lead-in gap. 0 without artifacts.
 */
export function artifactsExtraHeight(count: number): number {
  return count > 0 ? chipStackHeight(count) + CHIP_GAP : 0;
}
