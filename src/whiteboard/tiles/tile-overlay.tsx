/**
 * DG-537: the buttons of a board's tiles, HTML over the drawing (the drawing is one hidden SVG).
 * A child of the board's host, after its `<svg>`; the read view and the editor use the same one.
 *
 * - "Open asset" at the top right of the active tile (pointed at, selected or tapped), only where
 *   the source may be read. A restricted tile has no button at all.
 * - The mark "Approved version" at the top left of the active or selected tile that shows its
 *   approved content, in the same row; without room for both, the mark goes. A typed card draws its
 *   own (`board-tile.tsx`).
 * - "Try again" under the sentence of a failed tile, "Remove" under a missing one's (with `onRemove`, so for
 *   an author only); where the tile is too low for it on screen, at the top right: "Remove" as long
 *   as it covers no word there, and both while the tile is active.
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
import { Button, cn } from "@elabs-ai/components-ui";
import type { Rect } from "../../spec/whiteboard-source.mjs";
import { useFontsVersion } from "../board-text";
import type { ViewTransform } from "../view-transform";
import { focusBoardOf, keepFocusOnBoard } from "./board-focus";
import { SMALL_TILE_PX, watchCamera } from "./tile-camera";
import {
  BUTTON_ROOM,
  MESSAGE,
  messageLayouts,
  ROW_GAP as GAP,
  tileMessage,
  wordsClear,
  type TileMessage,
} from "./tile-message";
import {
  TILE_LABELS,
  tileApproved,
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
/** "Remove" with its gaps, on screen: between the icon and the tile's right edge. */
const REMOVE_WIDTH = 88;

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
  selected,
  onRemove,
  removable,
}: {
  readonly tiles: readonly TileSpot[];
  /** The tile pointed at, selected or tapped. */
  readonly active: string | null;
  /** Every tile selected, also together with others: each shows its mark. */
  readonly selected?: readonly string[];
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
        const marked =
          tileApproved(source) &&
          "body" in view &&
          view.body.kind !== "card" &&
          (id === active || Boolean(selected?.includes(id)));
        if (!opens && !fix && !marked) return null;
        return (
          <TileButtons
            key={id}
            id={id}
            box={box}
            name={tileName(view, source)}
            active={id === active}
            marked={marked}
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
  marked,
  onOpen,
  fix,
  message,
}: {
  id: string;
  box: Rect;
  name: string | null;
  active: boolean;
  marked: boolean;
  onOpen?: () => void;
  fix: { name: string; run: () => void } | null;
  message: TileMessage | null;
}) {
  const fonts = useFontsVersion();
  const root = useRef<HTMLDivElement | null>(null);
  const row = useRef<HTMLDivElement | null>(null);
  const mark = useRef<HTMLSpanElement | null>(null);
  const { x, y, w, h } = box;
  const opens = Boolean(onOpen);
  const removes = fix?.name === "remove";
  const layouts = message ? messageLayouts(w, h, message) : null;
  /** Read by the camera's callback, which is set anew only when one of `watched` changes. */
  const latest = useRef(layouts);
  latest.current = layouts;
  const watched = message ? `${message.text}\n${message.title}` : "";
  useLayoutEffect(() => {
    const element = root.current;
    const camera = element?.parentElement?.querySelector(
      '[data-slot="whiteboard-camera"]',
    );
    if (!element || !camera) return;
    // Measured once: no camera frame reads a size.
    const markWidth = mark.current?.offsetWidth ?? 0;
    const markHigh = mark.current?.offsetHeight ?? 0;
    const buttons = row.current?.offsetWidth ?? 0;
    const both = markWidth + (buttons ? buttons + GAP : 0) + 2 * GAP;
    return watchCamera(camera, {
      move(at: ViewTransform) {
        const layout = latest.current?.(at.k);
        // The button keeps under the tile's sentence at every zoom.
        const end = layout?.end ?? h;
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
        element.dataset.clear = String(
          removes &&
            layout !== undefined &&
            wordsClear(layout, at.k) &&
            ((w - MESSAGE.icon) / 2) * at.k >= REMOVE_WIDTH,
        );
        element.dataset.marked = String(
          w * at.k >= Math.max(both, SMALL_TILE_PX) &&
            h * at.k >= markHigh + 2 * GAP,
        );
      },
    });
  }, [x, y, w, h, watched, fonts, marked, opens, removes]);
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
      {marked ? (
        // Part of the group's name already.
        <span
          ref={mark}
          aria-hidden="true"
          data-slot="whiteboard-tile-approved"
          className="invisible absolute flex h-8 w-max items-center rounded-md bg-secondary px-2 text-xs font-medium text-secondary-foreground group-data-[marked=true]/tile:visible pointer-coarse:h-11"
          style={{ top: GAP, left: GAP }}
        >
          {TILE_LABELS.approved}
        </span>
      ) : null}
      <div
        ref={row}
        className="absolute flex w-max gap-1"
        style={{ top: GAP, right: GAP }}
      >
        {mend && active && !removes ? (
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
        // A missing tile has no other button, so "Remove" is one button in both places.
        <div
          className={cn(
            "absolute inset-x-2 top-(--tile-fix) hidden justify-center group-data-[room=true]/tile:flex",
            removes &&
              "group-data-[clear=true]/tile:flex group-data-[room=false]/tile:top-2 group-data-[room=false]/tile:justify-end",
            removes && active && "flex",
          )}
        >
          {mend}
        </div>
      ) : null}
    </div>
  );
}
