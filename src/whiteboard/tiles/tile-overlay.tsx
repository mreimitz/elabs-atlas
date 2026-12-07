/**
 * DG-537: the buttons of a board's tiles, HTML over the drawing (the drawing is one hidden SVG).
 * A child of the board's host, after its `<svg>`; the read view and the editor use the same one.
 *
 * - "Open asset" at the top right of the active tile (pointed at, selected or tapped), only where
 *   the source may be read. A restricted tile has no button at all.
 * - "Try again" under the sentence of a failed tile, "Remove" under a missing one's (with `onRemove`, so for
 *   an author only); where the tile is too small for it on screen, beside "Open asset" while active.
 *
 * The buttons follow the camera on their own elements: the overlay renders when a tile's state or
 * the active tile changes, never because the camera moved. What happens on a button stays there:
 * the board below neither pans, selects nor loses the tile pointed at.
 */
import {
  memo,
  useContext,
  useLayoutEffect,
  useRef,
  type KeyboardEvent,
  type SyntheticEvent,
} from "react";
import { Button } from "@elabs-ai/components-ui";
import type { Rect } from "../../spec/whiteboard-source.mjs";
import { useFontsVersion } from "../board-text";
import type { ViewTransform } from "../view-transform";
import { focusBoardOf, keepFocusOnBoard } from "./board-focus";
import { watchCamera } from "./tile-camera";
import {
  BUTTON_ROOM,
  messageLayout,
  tileMessage,
  type TileMessage,
} from "./tile-message";
import {
  TILE_LABELS,
  tileName,
  tileOpens,
  tileShape,
  type TileSource,
} from "./tile-model";
import { BoardTilesContext, useTilesVersion } from "./tiles-context";

/** One tile on the board; a scene's `placeholder` item is one. */
export interface TileSpot {
  readonly id: string;
  readonly box: Rect;
  readonly source: TileSource;
}

/** The narrowest tile on screen with a button under its sentence. */
const ROOM_WIDTH = 160;
const GAP = 8;

const stay = (event: SyntheticEvent) => event.stopPropagation();
/** Escape goes back to the board and changes nothing there; every other key is the button's. */
const keys = (event: KeyboardEvent) => {
  event.stopPropagation();
  if (event.key !== "Escape") return;
  event.preventDefault();
  focusBoardOf(event.currentTarget);
};

const BUTTON =
  "pointer-events-auto shadow-sm focus-visible:ring-(--wb-selection) pointer-coarse:h-11";

export const TileOverlay = memo(function TileOverlay({
  tiles,
  active,
  onRemove,
  removable,
}: {
  readonly tiles: readonly TileSpot[];
  /** The tile pointed at, selected or tapped. */
  readonly active: string | null;
  /** Deletes the placement from the board; given to an author only. */
  readonly onRemove?: (id: string) => void;
  /** Whether the board lets this tile go (a locked one stays); without it, every tile. */
  readonly removable?: (id: string) => boolean;
}) {
  const board = useContext(BoardTilesContext);
  useTilesVersion();
  if (!board) return null;
  const { loader, open } = board;
  return (
    <>
      {tiles.map(({ id, box, source }) => {
        const shape = tileShape(box.w, box.h);
        const view = loader.view(source, shape);
        const opens = id === active && tileOpens(source, view);
        const fix =
          view.status === "error"
            ? { name: "retry", run: () => loader.retry(source, shape) }
            : view.status === "missing" &&
                onRemove &&
                (!removable || removable(id))
              ? { name: "remove", run: () => onRemove(id) }
              : null;
        if (!opens && !fix) return null;
        return (
          <TileButtons
            key={id}
            id={id}
            box={box}
            name={tileName(view)}
            active={id === active}
            onOpen={
              opens ? () => open(source, loader.kindOf(source)) : undefined
            }
            fix={fix}
            message={
              view.status === "error" || view.status === "missing"
                ? tileMessage(view, source.type === "image")
                : null
            }
          />
        );
      })}
    </>
  );
});

function TileButtons({
  id,
  box,
  name,
  active,
  onOpen,
  fix,
  message,
}: {
  id: string;
  box: Rect;
  name: string | null;
  active: boolean;
  onOpen?: () => void;
  fix: { name: string; run: () => void } | null;
  message: TileMessage | null;
}) {
  useFontsVersion();
  const root = useRef<HTMLDivElement | null>(null);
  const { x, y, w, h } = box;
  /** Where the tile's sentence ends, in board units: the button keeps under it at every zoom. */
  const end = message ? messageLayout(w, h, message).end : h;
  useLayoutEffect(() => {
    const element = root.current;
    const camera = element?.parentElement?.querySelector(
      '[data-slot="whiteboard-camera"]',
    );
    if (!element || !camera) return;
    return watchCamera(camera, {
      move(at: ViewTransform) {
        Object.assign(element.style, {
          transform: `translate(${at.x + x * at.k}px, ${at.y + y * at.k}px)`,
          width: `${w * at.k}px`,
          height: `${h * at.k}px`,
        });
        element.style.setProperty("--tile-fix", `${end * at.k + GAP}px`);
        element.dataset.room =
          w * at.k >= ROOM_WIDTH && (h - end) * at.k >= BUTTON_ROOM
            ? "true"
            : "false";
      },
    });
  }, [x, y, w, h, end]);
  const mend = fix ? (
    <Button
      type="button"
      size="sm"
      variant="secondary"
      ref={keepFocusOnBoard}
      data-slot={`whiteboard-tile-${fix.name}`}
      className={BUTTON}
      onClick={() => {
        // The button goes away with what it mends: the keyboard stays on the board.
        if (root.current) focusBoardOf(root.current);
        fix.run();
      }}
    >
      {fix.name === "retry" ? TILE_LABELS.retry : TILE_LABELS.remove}
    </Button>
  ) : null;
  return (
    <div
      ref={root}
      role="group"
      aria-label={name ?? undefined}
      data-slot="whiteboard-tile-actions"
      data-tile-id={id}
      className="group/tile pointer-events-none absolute top-0 left-0 z-[1]"
      onPointerDown={stay}
      onPointerMove={stay}
      onPointerUp={stay}
      onPointerOver={stay}
      onClick={stay}
      onDoubleClick={stay}
      onKeyDown={keys}
    >
      <div
        className="absolute flex w-max gap-1"
        style={{ top: GAP, right: GAP }}
      >
        {mend && active ? (
          <span className="contents group-data-[room=true]/tile:hidden">
            {mend}
          </span>
        ) : null}
        {onOpen ? (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            ref={keepFocusOnBoard}
            data-slot="whiteboard-tile-open"
            className={BUTTON}
            onClick={onOpen}
          >
            {TILE_LABELS.open}
          </Button>
        ) : null}
      </div>
      {mend ? (
        <div className="absolute inset-x-0 top-(--tile-fix) hidden justify-center group-data-[room=true]/tile:flex">
          {mend}
        </div>
      ) : null}
    </div>
  );
}
