/**
 * DG-537: the board's tiles as the view, the editor and the outline reach them. Without a provider
 * (`tile-provider.tsx`; a board drawn outside the hosted page) the context is null and a placement
 * keeps its neutral placeholder.
 */
import {
  createContext,
  useContext,
  useMemo,
  useSyncExternalStore,
} from "react";
import type { DocumentKind } from "../../managed/guards";
import type { WhiteboardObject } from "../../spec/whiteboard-source.mjs";
import type { TileLoader } from "./tile-loader";
import {
  tileName,
  tileOpens,
  tileShape,
  type TilePicture,
  type TileSource,
} from "./tile-model";

export interface BoardTilesValue {
  readonly loader: TileLoader;
  /** Opens a placement's source, of the kind it was read as, on its own page. */
  readonly open: (source: TileSource, kind: DocumentKind | null) => void;
}

export const BoardTilesContext = createContext<BoardTilesValue | null>(null);

/** What a tile's object shows, or null for an object that is no tile. */
export function tileSourceOf(object: WhiteboardObject): TileSource | null {
  if (object.type === "image") return { type: "image", media: object.media };
  if (object.type !== "placement") return null;
  return {
    type: "placement",
    asset: object.asset,
    part: object.part,
    resolution: object.resolution,
  };
}

/** The tiles' actions for the view and the editor. */
export interface BoardTiles {
  /** Whether "Open asset" is offered: a placement whose source this person may read. */
  canOpen(object: WhiteboardObject): boolean;
  /** The kind of a placement's source while this person may read it; null before it is read. */
  kindOf(object: WhiteboardObject): DocumentKind | null;
  /** Whether a placement's source is known to have an approved version. */
  hasApproved(object: WhiteboardObject): boolean;
  /** Opens the source's page (a placed scene: its story at that scene); false when it may not. */
  openAsset(object: WhiteboardObject): boolean;
  /**
   * The tile's accessible name: the source's title, or the sentence of a restricted or missing
   * one. Null while it is not known, and for an object that is no tile.
   */
  nameOf(object: WhiteboardObject): string | null;
  /** The loaded picture of an image the board owns; null before that, or when it names no size. */
  pictureOf(object: WhiteboardObject): TilePicture | null;
  /** Loads a failed preview again. */
  retry(object: WhiteboardObject): void;
  /** Asks the sources again: the ones named, else every one held. */
  refresh(assets?: readonly string[]): void;
}

/** The board's tiles, or null where nothing loads them. The value keeps its identity. */
export function useBoardTiles(): BoardTiles | null {
  const tiles = useContext(BoardTilesContext);
  return useMemo(() => {
    if (!tiles) return null;
    const { loader, open } = tiles;
    const canOpen = (object: WhiteboardObject) => {
      const source = tileSourceOf(object);
      return source !== null && tileOpens(source, loader.view(source));
    };
    return {
      canOpen,
      kindOf(object) {
        const source = tileSourceOf(object);
        return source && loader.kindOf(source);
      },
      hasApproved(object) {
        const source = tileSourceOf(object);
        return source !== null && loader.hasApproved(source);
      },
      openAsset(object) {
        const source = tileSourceOf(object);
        if (!source || !canOpen(object)) return false;
        open(source, loader.kindOf(source));
        return true;
      },
      nameOf(object) {
        const source = tileSourceOf(object);
        if (!source) return null;
        if (object.type === "image") return object.alt || null;
        return tileName(loader.view(source), source);
      },
      pictureOf(object) {
        if (object.type !== "image") return null;
        const view = loader.view(
          { type: "image", media: object.media },
          tileShape(object.box.w, object.box.h),
        );
        if (!("body" in view) || view.body.kind !== "picture") return null;
        const { picture } = view.body;
        return picture.width > 0 && picture.height > 0 ? picture : null;
      },
      retry(object) {
        const source = tileSourceOf(object);
        if (source && (object.type === "placement" || object.type === "image"))
          loader.retry(source, tileShape(object.box.w, object.box.h));
      },
      refresh: (assets) => loader.refresh(assets ? { assets } : {}),
    };
  }, [tiles]);
}

const nothing = () => () => undefined;
const zero = () => 0;

/** Renders the caller with every change of any tile; counts the changes. */
export function useTilesVersion(active = true): number {
  const loader = useContext(BoardTilesContext)?.loader;
  return useSyncExternalStore(
    active && loader ? loader.subscribeAll : nothing,
    active && loader ? loader.version : zero,
    zero,
  );
}
