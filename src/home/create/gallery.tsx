/**
 * DG-580: the Create window's middle column: one search over all types, and the tiles. The tiles
 * are one radio group with one tab stop, also across a chart's questions; the arrows move and
 * choose. A chart form that answers two questions stands in both places: both show the ring, and
 * the place the person chose it in is the checked radio.
 */
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type Ref,
} from "react";
import { Search } from "lucide-react";
import { cn } from "@elabs-ai/components-ui";
import type { Tile, TileGroup } from "./gallery-model";
import { isComposingKey } from "./keys";
import { CREATE_LABELS } from "./labels";
import { TileDrawing } from "./tile-drawings";
import { arrowStep } from "./type-list";

/** Below this many tiles a type shows them larger, two a row. */
const FEW = 4;

/** One tile where it stands: the same choice can stand in two groups. */
interface Place {
  at: string;
  group: string;
  row: number;
  column: number;
  tile: Tile;
}

/** A group's tiles a row: two where its tiles are drawn wide; null on the phone's one row. */
const rowOf = (group: TileGroup, perRow: 2 | 3 | null): 2 | 3 | null =>
  perRow !== null && group.wide ? 2 : perRow;

function placesOf(groups: readonly TileGroup[], perRow: 2 | 3 | null): Place[] {
  let row = -1;
  return groups.flatMap((group) =>
    group.tiles.map((tile, i) => {
      const column = i % (rowOf(group, perRow) ?? Infinity);
      if (column === 0) row += 1;
      return {
        at: `${group.id}/${tile.key}`,
        group: group.id,
        row,
        column,
        tile,
      };
    }),
  );
}

/** Where an arrow key leads from `from`: sideways in reading order, up and down by rows. */
function arrowTarget(
  key: string,
  from: Place,
  places: readonly Place[],
  oneRow: boolean,
): Place | null {
  const step = arrowStep(key);
  if (step === null) return null;
  if (oneRow || key === "ArrowLeft" || key === "ArrowRight")
    return places[
      (places.indexOf(from) + step + places.length) % places.length
    ]!;
  const row = places.filter((place) => place.row === from.row + step);
  return row[Math.min(from.column, row.length - 1)] ?? from;
}

export function Gallery({
  groups,
  query,
  onQuery,
  chosenKey,
  onChoose,
  onDone,
  tilesPerRow,
  searchRef,
  locked = false,
}: {
  groups: TileGroup[];
  query: string;
  onQuery: (query: string) => void;
  chosenKey: string;
  onChoose: (tile: Tile) => void;
  /** The choice stands: Enter in search moves on to the name. */
  onDone: () => void;
  /** null: one row that scrolls sideways (the phone). */
  tilesPerRow: 2 | 3 | null;
  searchRef: Ref<HTMLInputElement>;
  /** Something is being created: nothing can be chosen. */
  locked?: boolean;
}) {
  const id = useId();
  const searching = query.trim() !== "";
  const count = groups.reduce((sum, group) => sum + group.tiles.length, 0);
  const perRow =
    tilesPerRow !== null && !searching && count < FEW ? 2 : tilesPerRow;
  const places = useMemo(() => placesOf(groups, perRow), [groups, perRow]);

  // The place last chosen, and the place the focus is in (a refused tile is never chosen).
  const [chosenAt, setChosenAt] = useState<string | null>(null);
  const [focusAt, setFocusAt] = useState<string | null>(null);
  const standing = places.filter((place) => place.tile.key === chosenKey);
  const checked =
    standing.find((place) => place.at === chosenAt) ?? standing[0] ?? null;
  const tabStop =
    places.find((place) => place.at === focusAt) ?? checked ?? places[0];

  const nodes = useRef(new Map<string, HTMLButtonElement>());
  const choose = (place: Place) => {
    if (locked) return;
    if (!place.tile.refusal) setChosenAt(place.at);
    onChoose(place.tile);
  };

  const move = (event: KeyboardEvent) => {
    if (locked || event.altKey || event.ctrlKey || event.metaKey) return;
    const from = places.find(
      (place) => nodes.current.get(place.at) === event.target,
    );
    const to = from && arrowTarget(event.key, from, places, perRow === null);
    if (!to) return;
    event.preventDefault();
    if (to === from) return;
    nodes.current.get(to.at)?.focus();
    choose(to);
  };

  // A new set of tiles starts at its beginning, or where the choice stands.
  const scroller = useRef<HTMLDivElement>(null);
  const shown = `${groups[0]?.tiles[0]?.type ?? ""}/${query.trim()}`;
  const checkedAt = useRef(checked?.at);
  useEffect(() => {
    checkedAt.current = checked?.at;
  });
  useLayoutEffect(() => {
    scroller.current?.scrollTo?.({ top: 0, left: 0 });
    if (searching || !checkedAt.current) return;
    nodes.current
      .get(checkedAt.current)
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    // Only a new set of tiles moves the scroll, never a choice in it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown]);
  // DG-587: a start the window opened with may only be among the tiles once they are read.
  const found = checked !== undefined;
  useLayoutEffect(() => {
    if (!found || !checkedAt.current) return;
    nodes.current
      .get(checkedAt.current)
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [found]);

  // Escape clears the search before it closes the window. The dialog listens on the document in
  // the capture phase, so this stands one step before it.
  const field = useRef<HTMLInputElement | null>(null);
  const clear = useRef(() => {});
  useEffect(() => {
    clear.current = () => onQuery("");
  });
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || isComposingKey(event)) return;
      if (event.target !== field.current || !field.current?.value) return;
      event.preventDefault();
      event.stopPropagation();
      clear.current();
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () =>
      window.removeEventListener("keydown", onKey, { capture: true });
  }, []);

  const onSearchKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter" || isComposingKey(event.nativeEvent)) return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    if (locked) return;
    if (searching) {
      const first = places[0];
      if (!first) return;
      choose(first);
      // Why it cannot be chosen is said; the person stays to pick another.
      if (first.tile.refusal) return;
    }
    onDone();
  };

  return (
    <>
      <label className="flex h-11 shrink-0 items-center gap-2.5 border-y border-border px-4 focus-within:shadow-[inset_0_-2px_0_var(--ring),inset_0_-3px_0_var(--ring-contour)] min-[861px]:h-14 min-[861px]:border-t-0 min-[861px]:px-5">
        <Search
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground"
        />
        <input
          ref={(node) => {
            field.current = node;
            if (typeof searchRef === "function") searchRef(node);
            else if (searchRef) searchRef.current = node;
          }}
          type="search"
          aria-label={CREATE_LABELS.search}
          placeholder={CREATE_LABELS.search}
          autoComplete="off"
          enterKeyHint="next"
          readOnly={locked}
          value={query}
          onChange={(event) => onQuery(event.currentTarget.value)}
          onKeyDown={onSearchKey}
          className="h-full min-w-0 flex-1 bg-transparent text-base text-foreground outline-none placeholder:text-muted-foreground min-[861px]:text-sm"
        />
      </label>
      <div
        ref={scroller}
        data-slot="create-gallery"
        data-per-row={perRow ?? "all"}
        role="radiogroup"
        aria-label={CREATE_LABELS.gallery}
        aria-disabled={locked || undefined}
        onKeyDown={move}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget))
            setFocusAt(null);
        }}
        className={
          perRow === null
            ? "flex shrink-0 gap-5 overflow-x-auto overscroll-x-contain px-4 pb-3"
            : "min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-6"
        }
      >
        {groups.map((group) => {
          const headingId = `${id}-${group.id}`;
          return (
            <div
              key={group.id}
              data-group={group.id}
              className={perRow === null ? "shrink-0" : undefined}
            >
              {group.label ? (
                <h3
                  id={headingId}
                  className={
                    perRow === null
                      ? "pt-2.5 pb-1.5 text-xs font-semibold"
                      : "sticky top-0 z-10 bg-card pt-4 pb-2.5 text-sm font-semibold"
                  }
                >
                  {group.label}
                </h3>
              ) : null}
              <div
                className={cn(
                  perRow === null ? "flex gap-2.5" : "grid gap-x-3 gap-y-4",
                  rowOf(group, perRow) === 2 && "grid-cols-2",
                  rowOf(group, perRow) === 3 && "grid-cols-3",
                  !group.label && (perRow === null ? "pt-3" : "pt-5"),
                )}
              >
                {places
                  .filter((place) => place.group === group.id)
                  .map((place) => (
                    <TileButton
                      key={place.at}
                      tile={place.tile}
                      chosen={place.tile.key === chosenKey}
                      checked={place === checked}
                      tabStop={place === tabStop}
                      compact={perRow === null}
                      describedBy={group.label ? headingId : undefined}
                      onChoose={() => choose(place)}
                      onFocus={() => setFocusAt(place.at)}
                      nodeRef={(node) => {
                        if (node) nodes.current.set(place.at, node);
                        else nodes.current.delete(place.at);
                      }}
                    />
                  ))}
              </div>
            </div>
          );
        })}
        {searching && places.length === 0 ? (
          <p className="py-6 text-sm text-muted-foreground">
            {CREATE_LABELS.noMatch(query.trim())}
          </p>
        ) : null}
      </div>
    </>
  );
}

function TileButton({
  tile,
  chosen,
  checked,
  tabStop,
  compact,
  describedBy,
  onChoose,
  onFocus,
  nodeRef,
}: {
  tile: Tile;
  chosen: boolean;
  checked: boolean;
  tabStop: boolean;
  compact: boolean;
  describedBy: string | undefined;
  onChoose: () => void;
  onFocus: () => void;
  nodeRef: (node: HTMLButtonElement | null) => void;
}) {
  const refused = tile.refusal !== null;
  return (
    <button
      ref={nodeRef}
      type="button"
      role="radio"
      aria-checked={checked}
      aria-disabled={refused || undefined}
      aria-describedby={describedBy}
      tabIndex={tabStop ? 0 : -1}
      data-tile={tile.key}
      data-chosen={chosen || undefined}
      onClick={onChoose}
      onFocus={onFocus}
      className={cn(
        "group flex min-w-0 flex-col text-start text-foreground outline-none",
        compact && "w-28 shrink-0",
        refused ? "cursor-default" : "cursor-pointer",
      )}
    >
      <span
        className={cn(
          "block aspect-3/2 w-full rounded-md p-2 transition-colors duration-fast ease-standard group-focus-visible:focus-ring-static group-focus-visible:ring-offset-2 group-focus-visible:ring-offset-card motion-reduce:transition-none",
          chosen
            ? "bg-card shadow-[inset_0_0_0_2px_var(--foreground)]"
            : "bg-muted",
          !chosen && !refused && "group-hover:bg-secondary",
        )}
      >
        <TileDrawing
          tile={tile}
          className={cn("size-full", refused && "opacity-40")}
        />
      </span>
      <span
        className={cn(
          "w-full wrap-break-word",
          compact ? "mt-1 text-xs" : "mt-2 text-sm leading-5",
          chosen ? "font-semibold" : "font-medium",
          refused && "text-muted-foreground",
        )}
      >
        {tile.label}
      </span>
      {tile.line && (!compact || refused) ? (
        <span className="w-full text-xs leading-4 text-muted-foreground">
          {tile.line}
        </span>
      ) : null}
    </button>
  );
}
