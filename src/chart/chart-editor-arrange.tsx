/**
 * DG-562: arranging the parts of a chart on the chart itself. The chart editor gives these
 * controls to the sheet (`ChartSheet`'s `arrange`), which puts them on the grid of the parts:
 * absolute children of that grid, each placed by the row and columns of its part, so nothing is
 * measured to draw them and the chart is laid out exactly as without them.
 *
 * - A plus where a part can be added: in the left margin above, between and below the rows, and
 *   in the right margin at the end of a row. Its menu lists only the parts that fit there.
 * - A handle above each part. Dragged, a line shows where the part will land and dropping moves
 *   it; pressed and released, it selects the part. Keyboard: an arrow key (or Enter) takes the
 *   part and steps the line over the places it can go to, Enter drops it, Escape leaves it;
 *   Delete removes the part.
 * - A divider between two parts of a row, and the lower edge of a row with a chart. Both are
 *   separators: dragged, they snap; arrow keys, Home and End step them.
 *
 * What a gesture does is worked out in `chart-arrange.mjs`. A drag of a divider or an edge draws
 * a draft (`onDraft`) and makes one edit on release, so it is one undo step; Escape, a lost
 * pointer and a cancelled one make none. The controls show while the pointer or the focus is in
 * the chart, and always on a touch screen.
 */
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { GripHorizontal, Plus } from "lucide-react";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@elabs-ai/components-ui";
import { useLayer } from "../shell/layer-stack";
import { WithTooltip } from "../shell/with-tooltip";
import {
  PART_COLUMNS,
  PART_HEIGHTS,
  type PartHeight,
} from "../spec/chart-schema.mjs";
import type { Chart, ChartPart } from "../spec/chart-source.mjs";
import {
  addPlaces,
  addedParts,
  heightParts,
  landPart,
  movePlaces,
  partRows,
  placeAt,
  rowHeight,
  snapHeight,
  snapSplit,
  splitParts,
  splits,
  stepPlace,
  type PartPlace,
  type PartSplit,
  type RowBox,
} from "./chart-arrange.mjs";
import * as edits from "./chart-edit.mjs";
import type { NewPartKind } from "./chart-edit.mjs";
import {
  ADD_PARTS,
  figureDetail,
  partSeriesName,
  HEIGHT_LABELS,
  PART_LABELS,
  WIDTH_LABELS,
} from "./chart-editor-inspector";
import type { ApplyEdit } from "./chart-editor-fields";
import { heightScale } from "./chart-sheet-model.mjs";
import type { ChartSheetSelection } from "./chart-sheet-shared";

/** How far the pointer goes, in pixels, before a press on a handle is a drag. */
const DRAG_START = 4;
const ROW_GAP = 22;
const COLUMN_GAP = 24;

const SHOWN =
  "opacity-0 group-hover/arrange:opacity-100 group-focus-within/arrange:opacity-100 pointer-coarse:opacity-100 motion-safe:transition-opacity";
const SEPARATOR = `group/edge absolute z-10 touch-none select-none rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring ${SHOWN}`;
/** A separator at rest is a short grip; under the pointer, focused or dragged, its whole line. */
const GRIP =
  "pointer-events-none absolute rounded-full bg-border-strong group-hover/edge:bg-primary group-focus-visible/edge:bg-primary group-data-[dragging=true]/edge:bg-primary";

type Gesture =
  | { kind: "move"; id: string; x: number; y: number; moved: boolean }
  | { kind: "split"; id: string; x: number; px: number; offered: PartSplit[] }
  | { kind: "height"; id: string; y: number; from: PartHeight; step: number };
type Step =
  { kind: "split"; split: PartSplit } | { kind: "height"; height: PartHeight };

/** What a part is called in the names of its controls. */
const partName = (chart: Chart, part: ChartPart) =>
  part.kind === "figure"
    ? `${PART_LABELS.figure}: ${figureDetail(chart, part)}`
    : part.kind === "chart" && part.series
      ? `${PART_LABELS.chart}: ${partSeriesName(chart, part.series)}`
      : PART_LABELS[part.kind];

const placeKey = (place: PartPlace) =>
  place.kind === "row" ? `row-${place.row}` : `beside-${place.row}-${place.at}`;

/** Where a place is, in words. */
function placeName(
  chart: Chart,
  place: PartPlace,
  rows: readonly (readonly ChartPart[])[],
) {
  if (place.kind === "row")
    return place.row < rows.length
      ? `above row ${place.row + 1}`
      : "below the last row";
  const before = rows[place.row]?.[place.at];
  return before
    ? `in row ${place.row + 1}, before ${partName(chart, before)}`
    : `at the end of row ${place.row + 1}`;
}

/** The rows as drawn, for the pointer. */
function rowBoxes(grid: Element, rows: readonly (readonly ChartPart[])[]) {
  const boxes: RowBox[] = [];
  for (const row of rows) {
    const parts = row.map((part) => {
      const node = grid.querySelector(
        `:scope > [data-part-id="${CSS.escape(part.id)}"]`,
      );
      return { id: part.id, box: node?.getBoundingClientRect() };
    });
    const drawn = parts.flatMap(({ id, box }) => (box ? [{ id, box }] : []));
    if (drawn.length !== row.length) return [];
    boxes.push({
      left: Math.min(...drawn.map(({ box }) => box.left)),
      right: Math.max(...drawn.map(({ box }) => box.right)),
      top: Math.min(...drawn.map(({ box }) => box.top)),
      bottom: Math.max(...drawn.map(({ box }) => box.bottom)),
      parts: drawn.map(({ id, box }) => ({
        id,
        left: box.left,
        right: box.right,
      })),
    });
  }
  return boxes;
}

export interface ChartArrangeProps {
  chart: Chart;
  /** The chart drawn while a divider or an edge is dragged; null outside a drag. */
  draft: Chart | null;
  onDraft: (chart: Chart | null) => void;
  apply: ApplyEdit;
  /** The next edit starts a new undo step. */
  seal: () => void;
  onSelect: (selection: ChartSheetSelection | null) => void;
}

export function ChartArrange({
  chart,
  draft,
  onDraft,
  apply,
  seal,
  onSelect,
}: ChartArrangeProps) {
  const root = useRef<HTMLDivElement | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const step = useRef<Step | null>(null);
  /** The separator or handle the pointer drags. */
  const [dragging, setDragging] = useState<string | null>(null);
  /** The part on its way, by pointer or keyboard, and the place its line shows. */
  const [lifted, setLiftedState] = useState<{
    id: string;
    place: PartPlace | null;
  } | null>(null);
  const liftedRef = useRef(lifted);
  const setLifted = (next: typeof lifted) => {
    liftedRef.current = next;
    setLiftedState(next);
  };
  const [said, setSaid] = useState("");
  /** The part whose handle takes the focus once it is drawn. */
  const focusNext = useRef<string | null>(null);

  const rows = partRows((draft ?? chart).parts);
  const focusHandle = (id: string) => {
    const handle = root.current?.querySelector<HTMLElement>(
      `[data-arrange-move="${CSS.escape(id)}"]`,
    );
    handle?.focus();
    return Boolean(handle);
  };
  useEffect(() => {
    if (focusNext.current && focusHandle(focusNext.current))
      focusNext.current = null;
  });

  const stop = () => {
    gesture.current = null;
    step.current = null;
    setDragging(null);
    setLifted(null);
    onDraft(null);
  };
  const cancel = () => {
    if (!gesture.current && !liftedRef.current) return;
    stop();
    setSaid("Nothing changed.");
  };
  // Another chart (undo, a newer text) ends what was running, and so does leaving.
  const latestStop = useRef(stop);
  latestStop.current = stop;
  useEffect(() => () => latestStop.current(), [chart]);
  // The shell hears Escape first: a running drag is the layer above the selection.
  useLayer(dragging !== null || lifted !== null, "chart-arrange", cancel);

  const drop = (id: string, place: PartPlace) => {
    const parts = chart.parts;
    const refused = apply((now) => {
      const part = now.parts.find((item) => item.id === id);
      const next =
        part && !("measure" in part) ? landPart(now.parts, place, part) : null;
      return next ? edits.setParts(now, next) : { chart: now, diagnostics: [] };
    });
    setSaid(
      refused
        ? (refused[0]?.message ?? "The part cannot go there.")
        : `Moved ${placeName(chart, place, partRows(parts))}.`,
    );
    focusNext.current = id;
  };
  const setSplit = (id: string, split: PartSplit, key?: string) =>
    apply((now) => edits.setParts(now, splitParts(now.parts, id, split)), key);
  const setHeight = (id: string, height: PartHeight, key?: string) =>
    apply(
      (now) => edits.setParts(now, heightParts(now.parts, id, height)),
      key,
    );

  // ---------------------------------------------------------------- pointer

  const press = (
    event: ReactPointerEvent<HTMLElement>,
    next: Gesture,
    name: string,
  ) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.focus({ preventScroll: true });
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // A synthetic pointer (a test) has no capture; the moves still reach the control.
    }
    setLifted(null);
    gesture.current = next;
    step.current = null;
    setDragging(name);
  };
  const move = (event: ReactPointerEvent<HTMLElement>) => {
    const now = gesture.current;
    const grid = root.current?.parentElement;
    if (!now || !grid) return;
    if (now.kind === "move") {
      const { clientX: x, clientY: y } = event;
      if (!now.moved && Math.hypot(x - now.x, y - now.y) < DRAG_START) return;
      now.moved = true;
      const place = placeAt(
        movePlaces(chart.parts, now.id),
        rowBoxes(grid, partRows(chart.parts)),
        { x, y },
        now.id,
        { row: ROW_GAP, column: COLUMN_GAP },
      );
      setLifted({ id: now.id, place });
      return;
    }
    let parts: ChartPart[];
    if (now.kind === "split") {
      const track =
        (grid.getBoundingClientRect().width + COLUMN_GAP) / 12 || Infinity;
      const split = snapSplit(
        now.offered,
        (now.px + event.clientX - now.x + COLUMN_GAP) / track,
      );
      step.current = { kind: "split", split };
      parts = splitParts(chart.parts, now.id, split);
    } else {
      const height = snapHeight(now.from, (event.clientY - now.y) / now.step);
      step.current = { kind: "height", height };
      parts = heightParts(chart.parts, now.id, height);
    }
    onDraft(
      JSON.stringify(parts) === JSON.stringify(chart.parts)
        ? null
        : edits.setParts(chart, parts).chart,
    );
  };
  const release = () => {
    const now = gesture.current;
    if (!now) return;
    const last = step.current;
    const changed = draft !== null;
    const place = liftedRef.current?.place;
    stop();
    if (now.kind === "move") {
      if (!now.moved) onSelect({ kind: "part", id: now.id });
      else if (place) drop(now.id, place);
    } else if (changed && last?.kind === "split") setSplit(now.id, last.split);
    else if (changed && last?.kind === "height") setHeight(now.id, last.height);
  };
  const drag = {
    onPointerMove: move,
    onPointerUp: release,
    onPointerCancel: cancel,
    onLostPointerCapture: () => {
      if (gesture.current) cancel();
    },
  };

  // ---------------------------------------------------------------- keyboard

  const used = (event: ReactKeyboardEvent) => {
    event.preventDefault();
    event.stopPropagation();
  };
  /** Escape ends what runs; with nothing running it goes on to the layer below. */
  const escape = (event: ReactKeyboardEvent) => {
    if (event.key !== "Escape" || (!gesture.current && !liftedRef.current))
      return false;
    used(event);
    cancel();
    return true;
  };
  const modified = (event: ReactKeyboardEvent) =>
    event.metaKey || event.ctrlKey || event.altKey;

  const onHandleKey = (event: ReactKeyboardEvent, part: ChartPart) => {
    if (escape(event) || modified(event)) return;
    const now = liftedRef.current;
    const by =
      event.key === "ArrowLeft" || event.key === "ArrowUp"
        ? -1
        : event.key === "ArrowRight" || event.key === "ArrowDown"
          ? 1
          : 0;
    if (by !== 0) {
      used(event);
      if (gesture.current) return;
      const place = stepPlace(chart.parts, part.id, now?.place ?? null, by);
      if (place) {
        setLifted({ id: part.id, place });
        setSaid(
          `${placeName(chart, place, partRows(chart.parts))}. Enter moves it there, Escape leaves it.`,
        );
      } else setSaid("There is no other place that way.");
    } else if (event.key === "Enter" || event.key === " ") {
      used(event);
      if (gesture.current) return;
      if (now?.place) {
        const place = now.place;
        stop();
        drop(part.id, place);
      } else if (movePlaces(chart.parts, part.id).length > 0) {
        setLifted({ id: part.id, place: null });
        setSaid(
          `${partName(chart, part)} taken. The arrow keys choose a place, Escape leaves it.`,
        );
      } else setSaid("This part has no other place to go to.");
    } else if (event.key === "Delete" || event.key === "Backspace") {
      used(event);
      if (gesture.current || now) return;
      const at = chart.parts.findIndex((item) => item.id === part.id);
      const next = chart.parts[at + 1] ?? chart.parts[at - 1];
      const refused = apply((from) => edits.removePart(from, part.id));
      setSaid(
        refused
          ? (refused[0]?.message ?? "This part cannot be removed.")
          : `${partName(chart, part)} removed.`,
      );
      if (!refused && next) focusNext.current = next.id;
    }
  };

  /** The place in a list of `count` steps a key goes to from `at`; null for any other key. */
  const keyStep = (
    event: ReactKeyboardEvent,
    keys: readonly [string, string],
    at: number,
    count: number,
  ) => {
    if (escape(event) || modified(event)) return null;
    const wanted =
      event.key === keys[0]
        ? at - 1
        : event.key === keys[1]
          ? at + 1
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? count - 1
              : null;
    if (wanted === null) return null;
    used(event);
    if (gesture.current) return null;
    const next = Math.max(0, Math.min(count - 1, wanted));
    return next === at ? null : next;
  };

  // ---------------------------------------------------------------- drawing

  const at = (row: number, from = 0, span = 12): CSSProperties => ({
    gridRow: `${row + 1} / span 1`,
    gridColumn: `${from + 1} / span ${span}`,
  });

  const plus = (place: PartPlace, kinds: readonly NewPartKind[]) => {
    const last = place.row === rows.length;
    const position =
      place.kind === "beside"
        ? "top-1/2 -right-[30px] -translate-y-1/2"
        : last
          ? "-bottom-[23px] -left-[30px]"
          : "-top-[23px] -left-[30px]";
    return (
      <AddPart
        key={placeKey(place)}
        name={`Add a part ${placeName(chart, place, rows)}`}
        place={placeKey(place)}
        kinds={kinds}
        className={`absolute z-20 size-6 text-muted-foreground ${position} ${SHOWN}`}
        style={at(last ? place.row - 1 : place.row)}
        onAdd={(kind) => {
          let added: string | null = null;
          const refused = apply((now) => {
            const next = addedParts(now, place, kind);
            if (!next) return { chart: now, diagnostics: [] };
            added = next.id;
            return edits.setParts(now, next.parts);
          });
          if (refused)
            setSaid(refused[0]?.message ?? "This part cannot be added.");
          if (refused || added === null) return null;
          onSelect({ kind: "part", id: added });
          return added;
        }}
        onFocus={focusHandle}
      />
    );
  };

  const line = (place: PartPlace) => {
    const style = "pointer-events-none absolute z-20 rounded-full bg-primary";
    if (place.kind === "row") {
      const last = place.row === rows.length;
      return (
        <span
          aria-hidden="true"
          data-arrange-line={placeKey(place)}
          className={`${style} inset-x-0 h-0.5 ${last ? "-bottom-[12px]" : "-top-[12px]"}`}
          style={at(last ? place.row - 1 : place.row)}
        />
      );
    }
    const row = rows[place.row] ?? [];
    const end = place.at >= row.length;
    const before = row
      .slice(0, end ? row.length - 1 : place.at)
      .reduce((total, part) => total + PART_COLUMNS[part.width], 0);
    const beside = row[end ? row.length - 1 : place.at];
    return (
      <span
        aria-hidden="true"
        data-arrange-line={placeKey(place)}
        className={`${style} inset-y-0 w-0.5 ${end ? "-right-[13px]" : "-left-[13px]"}`}
        style={at(place.row, before, beside ? PART_COLUMNS[beside.width] : 12)}
      />
    );
  };

  const added = addPlaces(chart);
  const pluses = (kind: PartPlace["kind"], row: number) =>
    added
      .filter(({ place }) => place.kind === kind && place.row === row)
      .map(({ place, kinds }) => plus(place, kinds));

  const controls = (row: readonly ChartPart[], index: number) => {
    const out: ReactNode[] = [...pluses("row", index)];
    let from = 0;
    row.forEach((part, place) => {
      const span = PART_COLUMNS[part.width];
      const area = at(index, from, span);
      from += span;
      if (lifted?.id === part.id)
        out.push(
          <span
            key={`lifted-${part.id}`}
            aria-hidden="true"
            data-arrange-lifted=""
            className="pointer-events-none absolute -inset-1 z-10 rounded-sm bg-primary/10"
            style={area}
          />,
        );
      // A part alone in the chart has no other place to go to.
      if (chart.parts.length > 1)
        out.push(
          <WithTooltip
            key={`move-${part.id}`}
            label={`Move ${partName(chart, part)}`}
            side="top"
          >
            <Button
              variant="ghost"
              size="icon-sm"
              data-arrange-move={part.id}
              aria-describedby="chart-arrange-keys"
              className={`absolute -top-[22px] left-0 z-20 h-5 w-6 touch-none text-muted-foreground ${lifted?.id === part.id ? "cursor-grabbing bg-accent" : "cursor-grab"} ${SHOWN}`}
              style={area}
              onPointerDown={(event) =>
                press(
                  event,
                  {
                    kind: "move",
                    id: part.id,
                    x: event.clientX,
                    y: event.clientY,
                    moved: false,
                  },
                  `move-${part.id}`,
                )
              }
              {...drag}
              onKeyDown={(event) => onHandleKey(event, part)}
              onBlur={() => {
                if (!gesture.current && liftedRef.current?.id === part.id)
                  cancel();
              }}
            >
              <GripHorizontal aria-hidden="true" />
            </Button>
          </WithTooltip>,
        );
      const next = row[place + 1];
      const offered = next ? splits((draft ?? chart).parts, part.id) : [];
      if (!next || offered.length < 2) return;
      const now = offered.findIndex((split) => split.left === part.width);
      const share = (split: PartSplit) =>
        Math.round(
          (100 * PART_COLUMNS[split.left]) /
            (PART_COLUMNS[split.left] + PART_COLUMNS[split.right]),
        );
      out.push(
        <div
          key={`split-${part.id}`}
          role="separator"
          tabIndex={0}
          aria-orientation="vertical"
          aria-label={`Widths of ${partName(chart, part)} and ${partName(chart, next)}`}
          aria-valuemin={share(offered[0]!)}
          aria-valuemax={share(offered.at(-1)!)}
          aria-valuenow={share({ left: part.width, right: next.width })}
          aria-valuetext={`${WIDTH_LABELS[part.width]} and ${WIDTH_LABELS[next.width].toLowerCase()}`}
          data-arrange-split={part.id}
          data-dragging={dragging === `split-${part.id}` || undefined}
          className={`${SEPARATOR} inset-y-0 -right-[18px] w-3 cursor-col-resize`}
          style={area}
          onPointerDown={(event) => {
            const grid = root.current?.parentElement;
            const drawn = grid?.querySelector(
              `:scope > [data-part-id="${CSS.escape(part.id)}"]`,
            );
            press(
              event,
              {
                kind: "split",
                id: part.id,
                x: event.clientX,
                px: drawn?.getBoundingClientRect().width ?? 0,
                offered,
              },
              `split-${part.id}`,
            );
          }}
          {...drag}
          onKeyDown={(event) => {
            const to = keyStep(
              event,
              ["ArrowLeft", "ArrowRight"],
              now,
              offered.length,
            );
            if (to !== null)
              setSplit(part.id, offered[to]!, `arrange.split.${part.id}`);
          }}
          onBlur={seal}
        >
          <span
            aria-hidden="true"
            className={`${GRIP} top-1/2 left-1/2 h-8 w-0.5 -translate-1/2 group-hover/edge:h-full group-focus-visible/edge:h-full group-data-[dragging=true]/edge:h-full`}
          />
        </div>,
      );
    });
    out.push(...pluses("beside", index));
    const height = rowHeight(row);
    const first = row[0];
    if (height && first) {
      const now = PART_HEIGHTS.indexOf(height);
      out.push(
        <div
          key={`height-${first.id}`}
          role="separator"
          tabIndex={0}
          aria-orientation="horizontal"
          aria-label={`Height of row ${index + 1}`}
          aria-valuemin={0}
          aria-valuemax={PART_HEIGHTS.length - 1}
          aria-valuenow={now}
          aria-valuetext={HEIGHT_LABELS[height]}
          data-arrange-height={index + 1}
          data-dragging={dragging === `height-${first.id}` || undefined}
          className={`${SEPARATOR} inset-x-0 -bottom-[12px] h-3 cursor-row-resize`}
          style={at(index)}
          onPointerDown={(event) => {
            const grid = root.current?.parentElement;
            const box = grid
              ? rowBoxes(grid, partRows(chart.parts))[index]
              : undefined;
            // One step is a third of the row at medium height.
            const step = box
              ? (box.bottom - box.top) / heightScale(height) / 3
              : 0;
            press(
              event,
              {
                kind: "height",
                id: first.id,
                y: event.clientY,
                from: height,
                step: Math.max(40, step),
              },
              `height-${first.id}`,
            );
          }}
          {...drag}
          onKeyDown={(event) => {
            const to = keyStep(
              event,
              ["ArrowUp", "ArrowDown"],
              now,
              PART_HEIGHTS.length,
            );
            if (to !== null)
              setHeight(
                first.id,
                PART_HEIGHTS[to]!,
                `arrange.height.${first.id}`,
              );
          }}
          onBlur={seal}
        >
          <span
            aria-hidden="true"
            className={`${GRIP} top-1/2 left-1/2 h-0.5 w-8 -translate-1/2 group-hover/edge:w-full group-focus-visible/edge:w-full group-data-[dragging=true]/edge:w-full`}
          />
        </div>,
      );
    }
    return out;
  };

  return (
    <div
      ref={root}
      role="group"
      aria-label="Arrange the parts"
      data-part="chart-arrange"
      className="contents print:hidden"
    >
      {rows.map(controls)}
      {pluses("row", rows.length)}
      {lifted?.place ? line(lifted.place) : null}
      <span id="chart-arrange-keys" className="sr-only">
        The arrow keys choose a place, Enter moves the part there, Delete
        removes it.
      </span>
      <span role="status" data-arrange-said="" className="sr-only">
        {said}
      </span>
    </div>
  );
}

/** One plus and the parts it can add at its place. */
function AddPart({
  name,
  place,
  kinds,
  className,
  style,
  onAdd,
  onFocus,
}: {
  name: string;
  place: string;
  kinds: readonly NewPartKind[];
  className: string;
  style: CSSProperties;
  /** Adds the part; gives its ID, or null when it was refused. */
  onAdd: (kind: NewPartKind) => string | null;
  onFocus: (id: string) => boolean;
}) {
  const added = useRef<string | null>(null);
  return (
    <DropdownMenu>
      <WithTooltip label={name} side="top">
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            data-arrange-add={place}
            className={`${className} data-[state=open]:opacity-100`}
            style={style}
          >
            <Plus aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
      </WithTooltip>
      <DropdownMenuContent
        align="start"
        onCloseAutoFocus={(event) => {
          // The new part's handle takes the focus; the plus may be gone.
          if (added.current && onFocus(added.current)) event.preventDefault();
          added.current = null;
        }}
      >
        {ADD_PARTS.filter(([kind]) => kinds.includes(kind)).map(
          ([kind, label, detail]) => (
            <DropdownMenuItem
              key={kind}
              data-arrange-kind={kind}
              className="flex-col items-start gap-0.5"
              onSelect={() => {
                added.current = onAdd(kind);
              }}
            >
              <span>{label}</span>
              <span className="text-xs text-muted-foreground">{detail}</span>
            </DropdownMenuItem>
          ),
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
