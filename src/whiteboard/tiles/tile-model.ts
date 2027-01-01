/**
 * DG-537: what a board's tile shows, as plain data. A tile is a placement (a live or approved
 * asset, or one scene of a story) or a picture the board owns. The loader (`tile-loader.ts`) makes
 * a `TileView` per tile; `board-tile.tsx` draws it.
 *
 * Nothing about a source is known before the source's own read was answered: a view without a
 * `title` and a `kind` draws neither, and a `restricted` or `missing` view cannot hold them.
 */
import type { DocumentKind } from "../../managed/guards";
import type { CardPreview } from "../../story-studio/card-preview";

/** Where a tile's content comes from, as the board's source names it (plain JSON). */
export type TileSource =
  | {
      readonly type: "placement";
      readonly asset: string;
      /** A story's scene key, or null for the whole asset. */
      readonly part: string | null;
      readonly resolution: "live" | "approved";
    }
  | { readonly type: "image"; readonly media: string };

/** A picture held by the loader: an object URL and its own size (0 when it names none). */
export interface TilePicture {
  readonly url: string;
  readonly width: number;
  readonly height: number;
}

export type TileBody =
  /** No preview: the kind's icon, the name and the kind. */
  | { readonly kind: "card" }
  | { readonly kind: "picture"; readonly picture: TilePicture }
  /** A document's first lines. `picture`: null while its first picture is not there (a grey
   *  block keeps its place); absent when the document shows none. */
  | {
      readonly kind: "excerpt";
      readonly text: string;
      /** The lines of `text` that are headings, by number. */
      readonly headings?: readonly number[];
      readonly picture?: TilePicture | null;
    }
  /** A story's scene from its own text, shown until its picture comes, or instead of it. */
  | {
      readonly kind: "scene";
      readonly title: string;
      readonly preview: CardPreview;
    };

interface Named {
  /** Null until the source's own read was answered, and for a picture the board owns. */
  readonly kind: DocumentKind | null;
  readonly title: string | null;
  /** The scene's own title, for a placed scene. */
  readonly scene: string | null;
}

export type TileView =
  | ({ readonly status: "loading" } & Named)
  | ({
      readonly status: "partial" | "ready";
      readonly body: TileBody;
      /** DG-593: a line shown on the content. */
      readonly note?: string;
    } & Named)
  | ({ readonly status: "error" } & Named)
  | { readonly status: "restricted" }
  | { readonly status: "missing" };

/** Shapes of one step differ by three percent: two tiles that look alike share one drawing. */
const SHAPE_STEP = Math.log(1.03);
/** A chart is drawn at most four times as wide as high, or as high as wide. */
const SHAPE_MOST = Math.floor(Math.log(4) / SHAPE_STEP);

/** The shape of a tile of `w` by `h`, which its preview fills, as a whole number. */
export function tileShape(w: number, h: number): number {
  const step = Math.round(
    Math.log(Math.max(1, w) / Math.max(1, h)) / SHAPE_STEP,
  );
  return Math.min(SHAPE_MOST, Math.max(-SHAPE_MOST, step));
}

/** The width of a shape for one unit of its height. */
export const shapeAspect = (shape: number) => Math.exp(shape * SHAPE_STEP);

/**
 * The narrowest width, from `least` up, at which something `heightAt(width)` high is no higher
 * than `aspect` allows: there it fills the width of its place and is cut off nowhere.
 */
export function fitWidth(
  heightAt: (width: number) => number,
  aspect: number,
  least: number,
): number {
  const needs = (width: number) => Math.ceil(heightAt(width) * aspect);
  let high = needs(least);
  if (high <= least) return least;
  let low = least;
  while (high - low > 2) {
    const middle = Math.round((low + high) / 2);
    if (needs(middle) <= middle) high = middle;
    else low = middle;
  }
  return high;
}

export const TILE_LABELS = Object.freeze({
  open: "Open asset",
  approved: "Approved version",
  restricted: "You do not have access to this item.",
  missing: "This item is no longer available.",
  failed: "This preview could not be loaded.",
  retry: "Try again",
  remove: "Remove",
});

/** The tile's name once its source may be read: its title, with the scene's for a placed scene. */
export function tileTitle(view: TileView): string | null {
  if (view.status === "restricted" || view.status === "missing") return null;
  if (!view.title) return null;
  return view.scene && view.scene !== view.title
    ? `${view.title} · ${view.scene}`
    : view.title;
}

/** Whether a tile is placed in its approved version. */
export const tileApproved = (source: TileSource) =>
  source.type === "placement" && source.resolution === "approved";

/** The tile's accessible name, with the approved mark; null while nothing about it is known. */
export function tileName(view: TileView, source?: TileSource): string | null {
  if (view.status === "restricted") return TILE_LABELS.restricted;
  if (view.status === "missing") return TILE_LABELS.missing;
  const title = tileTitle(view);
  return title && source && tileApproved(source)
    ? `${title} · ${TILE_LABELS.approved}`
    : title;
}

/** Whether "Open asset" belongs to the tile: its source was read and answered. */
export function tileOpens(source: TileSource, view: TileView): boolean {
  return (
    source.type === "placement" &&
    view.status !== "restricted" &&
    view.status !== "missing" &&
    view.kind !== null
  );
}

/** One key per distinct thing a tile shows: equal sources share one view. */
export function tileKey(source: TileSource): string {
  return source.type === "image"
    ? `image ${source.media}`
    : `${source.resolution} ${source.asset} ${source.part ?? ""}`;
}
