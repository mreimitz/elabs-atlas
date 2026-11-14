/**
 * DG-260: the organizer, a profile Form's ordered list (a project's gallery, products, related):
 * drag an entry by its handle to move it, or focus the handle and press Alt with an arrow key;
 * remove it; swap it for another through `pick` (the reference picker the page supplies, so this
 * component never opens one itself). The ordering rules are `organizer-order.ts`; this draws
 * them. Every change is reported as the whole new list; the page writes it into the file.
 *
 * Reduced motion: nothing animates; a drag shows only a drop line.
 */
import { useId, useRef, useState, type DragEvent, type ReactNode } from "react";
import { Button, cn } from "@elabs-ai/components-ui";
import { GripVertical, Replace, X } from "lucide-react";
import { WithTooltip } from "../../shell/with-tooltip";
import {
  dropTarget,
  moveBy,
  moveItem,
  removeAt,
  replaceAt,
} from "./organizer-order";

export const ORGANIZER_LABELS = {
  move: (name: string) => `Move ${name}`,
  moveHint: "Drag, or press Alt with an arrow key, to change the order.",
  remove: (name: string) => `Remove ${name}`,
  swap: (name: string) => `Replace ${name}`,
  moved: (name: string, position: number, count: number) =>
    `${name} moved to position ${position} of ${count}.`,
  removed: (name: string) => `${name} removed.`,
  duplicate: "That one is already in the list.",
} as const;

export interface OrganizerProps {
  /** The entries' document ids, in order. */
  ids: readonly string[];
  /** The list's accessible name ("Gallery"). */
  label: string;
  /** An entry's name for its controls and announcements. */
  nameOf: (id: string) => string;
  /** An entry's body (a tile, a row). */
  render: (id: string) => ReactNode;
  /** The new order after a move, remove or swap. */
  onChange: (ids: string[]) => void;
  /** Choose another document for an entry; `null` when the person cancels. */
  pick?: (id: string, index: number) => Promise<string | null>;
  /** Tiles in a grid (a gallery) or rows (products, related). */
  layout?: "grid" | "rows";
  /**
   * DG-311: `row` draws an entry with no card around it: a quiet list row for a list that reads
   * like the page's own rows (a product's sub-products), or in a grid the tile as it is with its
   * controls under it (a product's pictures); `card` the framed entry of a Form.
   */
  variant?: "card" | "row";
  disabled?: boolean;
  /**
   * DG-257: `false` for a list the page orders but does not shorten (a product's sub-products:
   * one leaves only by moving its folder), so its entries offer no Remove.
   */
  removable?: boolean;
}

export function Organizer({
  ids,
  label,
  nameOf,
  render,
  onChange,
  pick,
  layout = "rows",
  variant = "card",
  disabled = false,
  removable = true,
}: OrganizerProps) {
  const hintId = useId();
  // DG-311: a quiet row carries its grip at its start, as the page's rows read (mark, name,
  // then the row's own action); a card keeps every control at its end.
  const gripFirst = variant === "row" && layout !== "grid";
  const [dragging, setDragging] = useState<number | null>(null);
  const [over, setOver] = useState<{
    index: number;
    position: "before" | "after";
  } | null>(null);
  const [said, setSaid] = useState("");
  const handles = useRef(new Map<string, HTMLButtonElement>());
  const grid = layout === "grid";

  const focusHandle = (id: string) =>
    requestAnimationFrame(() => handles.current.get(id)?.focus());

  const positionOf = (event: DragEvent<HTMLElement>): "before" | "after" => {
    const box = event.currentTarget.getBoundingClientRect();
    return grid
      ? event.clientX < box.left + box.width / 2
        ? "before"
        : "after"
      : event.clientY < box.top + box.height / 2
        ? "before"
        : "after";
  };

  const drop = () => {
    if (dragging !== null && over !== null) {
      const to = dropTarget(dragging, over.index, over.position);
      if (to !== dragging) {
        const id = ids[dragging];
        onChange(moveItem(ids, dragging, to));
        if (id) setSaid(ORGANIZER_LABELS.moved(nameOf(id), to + 1, ids.length));
      }
    }
    setDragging(null);
    setOver(null);
  };

  return (
    <div data-slot="profile-organizer" className="flex min-w-0 flex-col gap-2">
      <p id={hintId} className="sr-only">
        {ORGANIZER_LABELS.moveHint}
      </p>
      <ul
        aria-label={label}
        className={cn(
          "m-0 min-w-0 list-none p-0",
          grid
            ? "grid grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] gap-3"
            : variant === "row"
              ? "flex flex-col"
              : "flex flex-col gap-2",
        )}
      >
        {ids.map((id, index) => {
          const name = nameOf(id);
          const marker =
            over?.index === index && dragging !== null && dragging !== index
              ? over.position
              : null;
          const grip = (
            <WithTooltip label={ORGANIZER_LABELS.move(name)}>
              <Button
                ref={(element) => {
                  if (element) handles.current.set(id, element);
                  else handles.current.delete(id);
                }}
                type="button"
                variant="ghost"
                size="icon-sm"
                disabled={disabled}
                draggable={!disabled}
                aria-describedby={hintId}
                data-organizer-handle
                className="cursor-grab"
                onDragStart={(event) => {
                  event.dataTransfer.effectAllowed = "move";
                  event.dataTransfer.setData("text/plain", id);
                  setDragging(index);
                }}
                onDragEnd={() => {
                  setDragging(null);
                  setOver(null);
                }}
                onKeyDown={(event) => {
                  if (!event.altKey) return;
                  const back =
                    event.key === "ArrowUp" || event.key === "ArrowLeft";
                  const forth =
                    event.key === "ArrowDown" || event.key === "ArrowRight";
                  if (!back && !forth) return;
                  event.preventDefault();
                  const next = moveBy(ids, index, back ? -1 : 1);
                  if (next.index === index) return;
                  onChange(next.list);
                  setSaid(
                    ORGANIZER_LABELS.moved(name, next.index + 1, ids.length),
                  );
                  focusHandle(id);
                }}
              >
                <GripVertical aria-hidden="true" />
              </Button>
            </WithTooltip>
          );
          return (
            <li
              key={id}
              data-organizer-item={id}
              onDragOver={(event) => {
                if (dragging === null) return;
                event.preventDefault();
                setOver({ index, position: positionOf(event) });
              }}
              onDrop={(event) => {
                event.preventDefault();
                drop();
              }}
              className={cn(
                "relative flex min-w-0 gap-2",
                variant === "row"
                  ? grid
                    ? "gap-1"
                    : "min-h-8 py-1"
                  : "rounded-md border border-border bg-card p-2",
                grid ? "flex-col" : "items-center",
                dragging === index && "opacity-60",
                // The drop line, on the side the entry lands.
                marker !== null &&
                  "before:pointer-events-none before:absolute before:rounded-full before:bg-primary",
                marker !== null &&
                  (grid
                    ? "before:inset-y-0 before:w-0.5"
                    : "before:inset-x-0 before:h-0.5"),
                marker === "before" &&
                  (grid ? "before:-left-2" : "before:-top-1.5"),
                marker === "after" &&
                  (grid ? "before:-right-2" : "before:-bottom-1.5"),
              )}
            >
              {gripFirst ? (
                <div className="flex shrink-0 items-center">{grip}</div>
              ) : null}
              <div className="min-w-0 flex-1">{render(id)}</div>
              {!gripFirst || pick || removable ? (
                <div
                  className={cn(
                    "flex shrink-0 items-center gap-1",
                    grid && variant === "row" && "-ms-1.5",
                  )}
                >
                  {gripFirst ? null : grip}
                  {pick ? (
                    <WithTooltip label={ORGANIZER_LABELS.swap(name)}>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        disabled={disabled}
                        data-organizer-swap
                        onClick={() => {
                          void pick(id, index).then((chosen) => {
                            if (chosen === null) return;
                            const next = replaceAt(ids, index, chosen);
                            if (next === null) {
                              setSaid(ORGANIZER_LABELS.duplicate);
                              return;
                            }
                            onChange(next);
                          });
                        }}
                      >
                        <Replace aria-hidden="true" />
                      </Button>
                    </WithTooltip>
                  ) : null}
                  {removable ? (
                    <WithTooltip label={ORGANIZER_LABELS.remove(name)}>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        disabled={disabled}
                        data-organizer-remove
                        onClick={() => {
                          const next = removeAt(ids, index);
                          onChange(next);
                          setSaid(ORGANIZER_LABELS.removed(name));
                          const neighbour =
                            next[Math.min(index, next.length - 1)];
                          if (neighbour) focusHandle(neighbour);
                        }}
                      >
                        <X aria-hidden="true" />
                      </Button>
                    </WithTooltip>
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      <div role="status" aria-live="polite" className="sr-only">
        {said}
      </div>
    </div>
  );
}
