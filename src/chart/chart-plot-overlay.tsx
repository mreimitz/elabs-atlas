/**
 * DG-556: editing on the chart. A layer of Atlas's own over a drawing of the chart library, which
 * reports neither the parts of a chart that were clicked nor a drag (the hand-off list is in the
 * item). Nothing here is drawn or listened to while the chart is only read.
 *
 * - The drawing reports where it put its values (`PlotReading`): the line form through a child of
 *   the library's chart (`PlotReportContext`), every other form through unseen annotations
 *   (`probeValues`, `readProbes`) and the plot's own rectangle.
 * - A click is read against that, not against the element under it: the library's axes and areas
 *   take no pointer. The order is: a handle of this layer, a series, a range, an axis.
 * - A drag writes values of the chart (`chart-plot-geometry.mjs`), followed on the window: a
 *   changed axis draws a new chart under the pointer.
 * - `chart-selection-anchor` is where the selected thing is, for the toolbar beside it
 *   (`chart-editor-toolbar.tsx`).
 *
 * It imports no chart library; `chart-sheet-plot.tsx` mounts it.
 */
import {
  createContext,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import type { ChartMark } from "../spec/chart-source.mjs";
import type { MarkPatch } from "./chart-edit.mjs";
import {
  axesOf,
  dataXAtPixel,
  dragPatch,
  markBox,
  markFieldsAt,
  notePlace,
  pixelOfValue,
  pixelOfX,
  rangeAt,
  rangeEdges,
  seriesAt,
  seriesEnd,
  standsUpright,
  type MarkPart,
  type PlotBox,
  type PlotGeometry,
  type PlotMark,
  type PlotPoint,
} from "./chart-plot-geometry.mjs";
import type { SheetPanel } from "./chart-sheet-model.mjs";
import {
  isSheetSelected,
  readValueSelection,
  SHEET_INK,
  valueSelectionId,
  type ChartSheetSelection,
} from "./chart-sheet-shared";

/** What the library named for a click: its series and its x value, each null when unknown. */
export interface PickedDatum {
  series: string | null;
  x: string | number | null;
}

/** Where the plot lies in the stage, in the stage's own pixels, and the values in it. */
export interface PlotReading {
  left: number;
  top: number;
  width: number;
  height: number;
  /** Null for a form whose values nothing on the chart needs. */
  geometry: PlotGeometry | null;
}

/** How the line form's drawing reports its plot; null while the chart is only read. */
export const PlotReportContext = createContext<
  ((plot: Element, geometry: PlotGeometry) => void) | null
>(null);

/** What the chart's editor takes from the chart; all absent while the chart is only read. */
export interface PlotEditing {
  selected?: ChartSheetSelection | null;
  onSelect?: (selection: ChartSheetSelection) => void;
  /** A part of a mark was dragged: the fields that changed, in values of the chart. */
  onMarkPatch?: (id: string, patch: MarkPatch) => void;
  /** The drag of a mark ended. */
  onMarkDragEnd?: (id: string) => void;
  /** A double click on the plot: a new mark of this kind, at the values under the pointer. */
  onAddMark?: (kind: ChartMark["kind"], fields: MarkPatch) => void;
  /** A double click on a mark. */
  onEditMark?: (id: string) => void;
}

/** How close to a line a click has to be, in pixels, and how wide a handle is. */
const REACH = 9;
const HANDLE = 14;
/** A press that moves less than this is a click. */
const STILL = 3;
/** Where Shift and an arrow key move a note's text, and how far, in pixels. */
const TEXT_KEYS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};
const TEXT_STEP = 8;

// ------------------------------------------------------------------ reading a library drawing

/** An annotation of the library's shape, without a label: it is placed, read and never seen. */
export interface ProbeAnnotation {
  kind: "line" | "range";
  x?: string | number;
  y?: string | number;
  x1?: string | number;
  x2?: string | number;
  y1?: string | number;
  y2?: string | number;
}

export interface ProbePlan {
  /** Put before the chart's own annotations, in this order. */
  annotations: ProbeAnnotation[];
  lying: boolean;
  type: PlotGeometry["type"];
  values: PlotGeometry["values"];
  /** The x values stand in bands (bars); each has a probe of its own. */
  banded: boolean;
  /** The two values probed on the value axis; null without such an axis. */
  ends: readonly [number, number] | null;
  scale: "linear" | "log" | "sqrt";
  series: readonly { key: string; values: readonly (number | null)[] }[];
}

/**
 * The probes of a drawing whose scales cannot be read: where two values of the value axis stand,
 * and the first and last x value, or every x value where they stand in bands (sorted bars stand
 * in no order this module could work out).
 */
export function planProbes({
  panel,
  type,
  values,
  written,
  lying,
  banded,
  valueAxis,
  stacked,
  scale,
  range,
}: {
  panel: SheetPanel;
  type: PlotGeometry["type"];
  values: PlotGeometry["values"];
  /** An x value as the drawing names it. */
  written: (x: string | number) => string | number;
  lying: boolean;
  banded: boolean;
  valueAxis: boolean;
  stacked: boolean;
  scale: ProbePlan["scale"];
  /** The ends of the value axis, where the values alone do not say them (DG-557). */
  range: readonly [number, number] | null;
}): ProbePlan {
  const series = panel.series.map((item) => ({
    key: item.key,
    values: panel.data.map((row) => {
      const value = row[item.dataKey];
      return typeof value === "number" && Number.isFinite(value) ? value : null;
    }),
  }));
  const all = series
    .flatMap((item) => item.values)
    .filter((value) => value !== null && (scale !== "log" || value > 0))
    .map(Number);
  let ends: ProbePlan["ends"] = null;
  if (range) ends = range;
  else if (valueAxis && all.length > 0) {
    const high = all.reduce((a, b) => Math.max(a, b));
    const low = all.reduce((a, b) => Math.min(a, b));
    // Bars and stacks stand on zero, which is always on their axis.
    const from = low === high || banded ? Math.min(0, low) : low;
    const to = from === high ? 0 : high;
    if (from !== to && (scale !== "log" || from > 0)) ends = [from, to];
  }
  const valueKey = lying ? "x" : "y";
  const along = lying ? "y" : "x";
  const last = values.at(-1);
  const xs = banded
    ? values
    : last === undefined
      ? []
      : [values[0] as string | number, last];
  return {
    annotations: [
      ...(ends ?? []).map((value): ProbeAnnotation => ({
        kind: "line",
        [valueKey]: value,
      })),
      ...xs.map((x): ProbeAnnotation =>
        banded
          ? {
              kind: "range",
              [`${along}1`]: written(x),
              [`${along}2`]: written(x),
            }
          : { kind: "line", [along]: written(x) },
      ),
    ],
    lying,
    type,
    values,
    banded,
    ends,
    scale,
    // Stacked, a series' line is not where its own values are.
    series: banded || stacked ? [] : series,
  };
}

const attribute = (element: Element | null | undefined, name: string) => {
  const text = element?.getAttribute(name);
  return text === null || text === undefined ? Number.NaN : Number(text);
};

/** The values' places off the probes the drawing made; null until it has drawn them. */
export function readProbes(
  root: ParentNode,
  plan: ProbePlan,
  width: number,
  height: number,
): PlotGeometry | null {
  const marks = plan.annotations.map((_annotation, index) => {
    const mark = root.querySelector<SVGElement>(
      `[data-annotation-index="${index}"]`,
    );
    if (mark) mark.style.visibility = "hidden";
    return mark;
  });
  const shape = (index: number, name: "line" | "rect") => {
    const mark = marks[index];
    return mark?.matches(name) ? mark : mark?.querySelector(name);
  };
  const across = plan.lying ? "x1" : "y1";
  const along = plan.lying ? "y" : "x";
  const size = plan.lying ? "height" : "width";
  const first = plan.ends ? 2 : 0;
  let value: PlotGeometry["value"] = null;
  if (plan.ends) {
    const low = attribute(shape(0, "line"), across);
    const high = attribute(shape(1, "line"), across);
    if (!Number.isFinite(low - high) || low === high) return null;
    value = {
      low: { value: plan.ends[0], px: low },
      high: { value: plan.ends[1], px: high },
      scale: plan.scale,
    };
  }
  let positions: number[];
  let band = 0;
  if (plan.banded) {
    positions = plan.values.map((_value, at) => {
      const rect = shape(first + at, "rect");
      const wide = attribute(rect, size);
      if (Number.isFinite(wide)) band = wide;
      return attribute(rect, along) + wide / 2;
    });
    if (!(band > 0)) return null;
  } else {
    const from = attribute(shape(first, "line"), `${along}1`);
    const to = attribute(shape(first + 1, "line"), `${along}1`);
    if (!Number.isFinite(to - from)) return null;
    const rank = (x: string | number, at: number) =>
      plan.type === "date"
        ? new Date(String(x)).getTime()
        : plan.type === "number"
          ? Number(x)
          : at;
    const ranks = plan.values.map(rank);
    const start = ranks[0] ?? 0;
    const span = (ranks.at(-1) ?? 0) - start;
    positions = ranks.map((item) =>
      span === 0 ? from : from + ((item - start) / span) * (to - from),
    );
  }
  const geometry: PlotGeometry = {
    width,
    height,
    lying: plan.lying,
    type: plan.type,
    values: plan.values,
    positions,
    band,
    value,
    series: [],
  };
  return {
    ...geometry,
    series: plan.series.map((item) => ({
      key: item.key,
      line: item.values.map((y, at) => {
        const px = y === null ? null : pixelOfValue(geometry, y);
        const x = positions[at];
        return px === null || x === undefined ? null : ([x, px] as const);
      }),
    })),
  };
}

/** The plot of a library drawing: the largest of its unseen rectangles, which take the pointer. */
function plotElement(root: ParentNode): Element | null {
  let best: { element: Element; area: number } | null = null;
  for (const element of root.querySelectorAll(
    'svg g[transform] > rect[fill="transparent"]',
  )) {
    const box = element.getBoundingClientRect();
    const area = box.width * box.height;
    if (area > 0 && (!best || area > best.area)) best = { element, area };
  }
  return best?.element ?? null;
}

// ------------------------------------------------------------------ the stage

export function PlotStage({
  panel,
  axes,
  kinds,
  lying,
  probes,
  barsFirst = false,
  ownLines = false,
  keyed,
  picked,
  selectsValues = false,
  onDragChange,
  children,
  selected,
  onSelect,
  onMarkPatch,
  onMarkDragEnd,
  onAddMark,
  onEditMark,
}: PlotEditing & {
  panel: SheetPanel;
  /** The axes a click can select. */
  axes: readonly ("value" | "category")[];
  /** The kinds of mark the form draws. */
  kinds: readonly ChartMark["kind"][];
  /** The category axis stands at the side, the value axis under the plot. */
  lying: boolean;
  /** Given, the drawing is read through these; else it reports through `PlotReportContext`. */
  probes?: ProbePlan | null;
  /** A datum the library names wins over a range around it: a bar is as large as it looks. */
  barsFirst?: boolean;
  /** The drawing has handles on its own reference lines. */
  ownLines?: boolean;
  /** Notes whose text is written under the chart (a phone). */
  keyed?: readonly string[];
  /** What the library named for the click that is now on its way up, then null again. */
  picked?: { current: PickedDatum | null };
  /** DG-563: a second click on a selected series selects the one value under the pointer. */
  selectsValues?: boolean;
  /** A mark's drag began or ended. */
  onDragChange?: (dragging: boolean) => void;
  children: ReactNode;
}) {
  const stage = useRef<HTMLDivElement | null>(null);
  const drawing = useRef<HTMLDivElement | null>(null);
  const [reading, setReading] = useState<PlotReading | null>(null);
  const [pressed, setPressed] = useState<{
    key: string;
    point: PlotPoint;
    at: number;
  } | null>(null);

  const report = useCallback((plot: Element, geometry: PlotGeometry | null) => {
    const element = stage.current;
    if (!element) return;
    const box = plot.getBoundingClientRect();
    const around = element.getBoundingClientRect();
    // A slide or a preview may draw the chart scaled.
    const scale =
      around.width > 0 && element.offsetWidth > 0
        ? element.offsetWidth / around.width
        : 1;
    const next: PlotReading = {
      left: (box.left - around.left) * scale,
      top: (box.top - around.top) * scale,
      width: box.width * scale,
      height: box.height * scale,
      geometry,
    };
    setReading((now) =>
      JSON.stringify(now) === JSON.stringify(next) ? now : next,
    );
  }, []);

  // A library drawing is read whenever it changed: it draws itself after it knows its width.
  const plan = useRef(probes);
  plan.current = probes;
  const isRead = probes !== undefined;
  const readDrawing = useCallback(() => {
    const root = drawing.current;
    // DG-563: a drawing with no plot of its own (a heat grid's cells) and nothing to probe is
    // read as a whole, so a click on it has a place and the selection's toolbar stands there.
    const plot = root && (plotElement(root) ?? (plan.current ? null : root));
    if (!root || !plot) return;
    const box = plot.getBoundingClientRect();
    const width = attribute(plot, "width");
    const height = attribute(plot, "height");
    report(
      plot,
      plan.current
        ? readProbes(
            root,
            plan.current,
            Number.isFinite(width) ? width : box.width,
            Number.isFinite(height) ? height : box.height,
          )
        : null,
    );
  }, [report]);
  useLayoutEffect(() => {
    if (isRead) readDrawing();
  });
  useEffect(() => {
    const root = drawing.current;
    if (!isRead || !root) return;
    const mutations = new MutationObserver(readDrawing);
    mutations.observe(root, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["x", "y", "x1", "y1", "width", "height", "transform"],
    });
    const sizes = new ResizeObserver(readDrawing);
    sizes.observe(root);
    return () => {
      mutations.disconnect();
      sizes.disconnect();
    };
  }, [isRead, readDrawing]);

  const geometry = reading?.geometry ?? null;
  const width = geometry?.width ?? reading?.width ?? 0;
  const height = geometry?.height ?? reading?.height ?? 0;

  /** A point of the screen in the plot's pixels; null before the plot is known. */
  const toPlot = (event: {
    clientX: number;
    clientY: number;
  }): PlotPoint | null => {
    const around = stage.current?.getBoundingClientRect();
    if (!around || !reading || !stage.current) return null;
    const scale =
      around.width > 0 && stage.current.offsetWidth > 0
        ? stage.current.offsetWidth / around.width
        : 1;
    const fit = reading.width > 0 ? width / reading.width : 1;
    return {
      x: ((event.clientX - around.left) * scale - reading.left) * fit,
      y: ((event.clientY - around.top) * scale - reading.top) * fit,
    };
  };

  // -------------------------------------------------------------- drags

  const latest = useRef({ onMarkPatch, onMarkDragEnd, onDragChange, toPlot });
  latest.current = { onMarkPatch, onMarkDragEnd, onDragChange, toPlot };
  const stopDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => stopDrag.current?.(), []);
  /** Pressing a handle selects its mark; moving on drags this part of it. */
  const press =
    (mark: PlotMark, part: MarkPart, handle: PlotPoint) =>
    (event: ReactPointerEvent) => {
      if (event.button !== 0 || !event.isPrimary) return;
      event.preventDefault();
      event.stopPropagation();
      if (!isSheetSelected(selected, "mark", mark.id))
        onSelect?.({ kind: "mark", id: mark.id });
      const start = toPlot(event);
      if (!start || !geometry || !onMarkPatch) return;
      stopDrag.current?.();
      const { pointerId, clientX, clientY } = event;
      const grab = { x: handle.x - start.x, y: handle.y - start.y };
      let moved = false;
      let last = "";
      const move = (next: PointerEvent) => {
        if (next.pointerId !== pointerId) return;
        if (
          !moved &&
          Math.hypot(next.clientX - clientX, next.clientY - clientY) < STILL
        )
          return;
        if (!moved) latest.current.onDragChange?.(true);
        moved = true;
        const point = latest.current.toPlot(next);
        // The plot the drag started on: the axis may follow the mark while it moves.
        const patch =
          point &&
          dragPatch(geometry, mark, part, {
            x: point.x + grab.x,
            y: point.y + grab.y,
          });
        const key = JSON.stringify(patch);
        if (!patch || key === last) return;
        last = key;
        latest.current.onMarkPatch?.(mark.id, patch);
      };
      const stop = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", end);
        window.removeEventListener("pointercancel", end);
        stopDrag.current = null;
        if (moved) latest.current.onDragChange?.(false);
      };
      const end = (next: PointerEvent) => {
        if (next.pointerId !== pointerId) return;
        stop();
        if (!moved) return;
        latest.current.onMarkDragEnd?.(mark.id);
        // The click that ends a drag selects nothing, wherever the pointer was let go.
        const swallow = (click: MouseEvent) => {
          click.stopPropagation();
          click.preventDefault();
        };
        window.addEventListener("click", swallow, { capture: true });
        setTimeout(
          () => window.removeEventListener("click", swallow, { capture: true }),
          0,
        );
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", end);
      window.addEventListener("pointercancel", end);
      stopDrag.current = stop;
    };

  // -------------------------------------------------------------- clicks

  const choose = (
    event: ReactMouseEvent,
    next: ChartSheetSelection,
    point: PlotPoint | null,
  ) => {
    event.stopPropagation();
    if (point)
      setPressed({
        key: `${next.kind}:${next.id ?? ""}:${width}`,
        point,
        at: Date.now(),
      });
    onSelect?.(next);
  };
  // The library's plot takes the focus and the arrow keys with a press on it, to walk its points.
  // After a press they belong to what is selected; Tab still reaches the points.
  const holdKeys = (event: ReactPointerEvent) => {
    if (onSelect && !inButton(event))
      stage.current?.focus({ preventScroll: true });
  };
  const inButton = (event: { target: EventTarget }) =>
    event.target instanceof Element && event.target.closest("button") !== null;
  const onClick = (event: ReactMouseEvent) => {
    const datum = picked?.current ?? null;
    const named =
      datum?.series ??
      (event.target instanceof Element
        ? seriesNamedBy(event.target, drawing.current, panel)
        : null);
    if (picked) picked.current = null;
    if (!onSelect) return;
    // DG-563: a series already selected, or one of its values: the click selects a value of it.
    const again = (key: string) =>
      selectsValues &&
      (selected?.kind === "series"
        ? selected.id === key
        : selected?.kind === "value" &&
          readValueSelection(selected.id)?.series === key);
    // One value of the data, as the data writes it: never a day or number between two of them,
    // which the editor would not keep selected.
    const xAt = (at: PlotPoint | null) =>
      datum?.x ??
      (geometry && at
        ? dataXAtPixel(geometry, axesOf(geometry, at).along)
        : null);
    const pickSeries = (key: string, at: PlotPoint | null) => {
      const x = again(key) ? xAt(at) : null;
      choose(
        event,
        x === null
          ? { kind: "series", id: key }
          : { kind: "value", id: valueSelectionId(key, x) },
        at,
      );
    };
    // A key on one of the library's data buttons: there is no pointer to read.
    if (event.detail === 0) {
      if (named) pickSeries(named, null);
      return;
    }
    const point = toPlot(event);
    if (inButton(event) && !named) return;
    // A legend entry is outside the plot: the toolbar stands at the series itself.
    if (
      named &&
      event.target instanceof Element &&
      event.target.closest('[data-slot="chart-legend"]')
    )
      return choose(event, { kind: "series", id: named }, null);
    if (!point) {
      if (named) pickSeries(named, null);
      return;
    }
    const series = (key: string) => pickSeries(key, point);
    if (barsFirst && named) return series(named);
    const inside =
      point.x >= 0 && point.x <= width && point.y >= 0 && point.y <= height;
    if (geometry) {
      const near = seriesAt(geometry, point, REACH);
      if (near) return series(near);
      // The names at the ends of the lines.
      if (point.x > width && point.y >= 0 && point.y <= height) {
        const ends = geometry.series
          .map((item) => ({
            key: item.key,
            end: seriesEnd(geometry, item.key),
          }))
          .filter((item) => item.end !== null)
          .sort(
            (a, b) =>
              Math.abs((a.end?.[1] ?? 0) - point.y) -
              Math.abs((b.end?.[1] ?? 0) - point.y),
          );
        const [end] = ends;
        if (end && Math.abs((end.end?.[1] ?? 0) - point.y) <= REACH * 1.5)
          return series(end.key);
      }
      const range = inside
        ? rangeAt(geometry, panel.marks.ranges, point)
        : null;
      if (range) return choose(event, { kind: "mark", id: range }, point);
    }
    if (named) return series(named);
    const side = lying ? "category" : "value";
    const under = lying ? "value" : "category";
    if (point.x < 0 && point.y >= -8 && point.y <= height + 8) {
      if (axes.includes(side)) choose(event, { kind: "axis", id: side }, point);
    } else if (point.y > height && point.x >= -8 && point.x <= width + 8) {
      if (axes.includes(under))
        choose(event, { kind: "axis", id: under }, point);
    }
  };
  const onDoubleClick = (event: ReactMouseEvent) => {
    // A mark with handles of its own in the drawing (the line form's reference line).
    const own =
      event.target instanceof Element
        ? event.target
            .closest('[data-part="chart-reference-line"]')
            ?.getAttribute("data-mark")
        : null;
    if (own && onEditMark) {
      event.stopPropagation();
      onEditMark(own);
      return;
    }
    if (!onAddMark || !geometry || inButton(event)) return;
    const point = toPlot(event);
    if (
      !point ||
      point.x < 0 ||
      point.x > width ||
      point.y < 0 ||
      point.y > height
    )
      return;
    const kind = (["note", "reference-line", "range"] as const).find((item) =>
      kinds.includes(item),
    );
    const fields = kind && markFieldsAt(geometry, kind, point);
    if (!kind || !fields) return;
    event.preventDefault();
    event.stopPropagation();
    onAddMark(kind, fields);
  };

  // -------------------------------------------------------------- the marks' places

  const notes = useMemo(
    () =>
      geometry
        ? panel.marks.notes.flatMap((note) => {
            const x = pixelOfX(geometry, note.x);
            const y = pixelOfValue(geometry, note.y);
            if (x === null || y === null) return [];
            const at = { x, y };
            return [
              {
                note,
                at,
                place: notePlace(
                  note.text,
                  at,
                  textMiddle(geometry, note.textAt),
                  geometry.width,
                  geometry.height,
                ),
              },
            ];
          })
        : [],
    [geometry, panel.marks.notes],
  );
  const isOn = (id: string) => isSheetSelected(selected, "mark", id);

  // Shift and an arrow key move the text of the selected note; where it stands by itself is known
  // only here. The editor's own keys (chart-editor.tsx) move what the note points at.
  const textKeys = useRef<(event: KeyboardEvent) => void>(() => undefined);
  textKeys.current = (event) => {
    const by = TEXT_KEYS[event.key];
    if (!by || !event.shiftKey || event.metaKey || event.ctrlKey) return;
    if (event.altKey || event.defaultPrevented || !geometry) return;
    const { target } = event;
    if (
      target !== document.body &&
      !(target instanceof Element && target.closest("[data-chart-stage]"))
    )
      return;
    if (
      target instanceof Element &&
      target.closest(
        'input, textarea, [contenteditable="true"], [role="slider"], [role="toolbar"]',
      )
    )
      return;
    const shown = notes.find((item) => isOn(item.note.id));
    if (!shown || !onMarkPatch || keyed?.includes(shown.note.id)) return;
    event.preventDefault();
    const { box } = shown.place;
    const patch = dragPatch(
      geometry,
      { kind: "note", id: shown.note.id },
      "text",
      {
        x: (box.left + box.right) / 2 + by[0] * TEXT_STEP,
        y: (box.top + box.bottom) / 2 + by[1] * TEXT_STEP,
      },
    );
    if (patch) onMarkPatch(shown.note.id, patch);
  };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => textKeys.current(event);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const anchor = ((): PlotBox | null => {
    if (!selected || !reading) return null;
    const dot = (x: number, y: number) => ({
      left: x,
      right: x,
      top: y,
      bottom: y,
    });
    const point =
      pressed?.key === `${selected.kind}:${selected.id ?? ""}:${width}`
        ? pressed.point
        : null;
    if (selected.kind === "mark") {
      const note = notes.find((item) => item.note.id === selected.id);
      if (note)
        return keyed?.includes(note.note.id)
          ? dot(note.at.x, note.at.y - 9)
          : note.place.box;
      const line = panel.marks.referenceLines.find(
        (item) => item.id === selected.id,
      );
      const range = panel.marks.ranges.find((item) => item.id === selected.id);
      if (!geometry) return null;
      // DG-563: a target is pointed at by its last tick.
      const target = panel.marks.targets.find(
        (item) => item.id === selected.id,
      );
      const tick = target?.points.at(-1);
      if (target)
        return tick
          ? markBox(geometry, {
              kind: "target",
              id: target.id,
              x: tick.x,
              value: tick.value,
              row: tick.row ?? -1,
            })
          : null;
      const box = line
        ? markBox(geometry, {
            kind: "reference-line",
            id: line.id,
            value: line.value,
          })
        : range
          ? markBox(geometry, { ...range, kind: "range" })
          : null;
      return box;
    }
    if (selected.kind === "series" || selected.kind === "value") {
      const key =
        selected.kind === "value"
          ? readValueSelection(selected.id)?.series
          : selected.id;
      const item = panel.series.find((one) => one.key === key);
      if (!item) return null;
      if (point) return dot(point.x, point.y - 4);
      const end = geometry && seriesEnd(geometry, item.key);
      return end ? dot(end[0], end[1] - 4) : dot(width / 2, 0);
    }
    if (selected.kind === "axis") {
      if (!axes.some((axis) => axis === selected.id)) return null;
      const atSide = (selected.id === "category") === lying;
      return atSide
        ? { left: -reading.left, right: 0, top: 0, bottom: height }
        : { left: 0, right: width, top: height, bottom: height + 24 };
    }
    return null;
  })();

  const sx = width > 0 && reading ? reading.width / width : 1;
  const sy = height > 0 && reading ? reading.height / height : 1;
  return (
    <div
      ref={stage}
      data-part="chart-plot-stage"
      tabIndex={-1}
      className="relative outline-none"
      onPointerUpCapture={holdKeys}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
    >
      <PlotReportContext.Provider value={isRead ? null : report}>
        <div ref={drawing}>{children}</div>
      </PlotReportContext.Provider>
      {reading && geometry ? (
        <svg
          data-part="chart-plot-handles"
          aria-hidden="true"
          className="pointer-events-none absolute overflow-visible"
          style={{
            left: reading.left,
            top: reading.top,
            width: reading.width,
            height: reading.height,
          }}
          viewBox={`0 0 ${width} ${height}`}
          preserveAspectRatio="none"
        >
          {ownLines
            ? null
            : panel.marks.referenceLines.map((line) => {
                const mark = {
                  kind: "reference-line",
                  id: line.id,
                  value: line.value,
                } as const;
                const box = markBox(geometry, mark);
                if (!box) return null;
                const ends = {
                  x1: box.left,
                  x2: box.right,
                  y1: box.top,
                  y2: box.bottom,
                };
                return (
                  <g key={line.id}>
                    {isOn(line.id) ? (
                      <line {...ends} stroke={SHEET_INK.mark} strokeWidth={2} />
                    ) : null}
                    <line
                      {...ends}
                      data-part="chart-handle"
                      data-mark={line.id}
                      data-handle="value"
                      className="pointer-events-auto touch-none"
                      style={{ cursor: lying ? "ew-resize" : "ns-resize" }}
                      stroke="transparent"
                      strokeWidth={HANDLE}
                      pointerEvents="stroke"
                      onPointerDown={press(mark, "value", {
                        x: box.left,
                        y: box.top,
                      })}
                      onClick={(event) => event.stopPropagation()}
                      onDoubleClick={(event) => {
                        event.stopPropagation();
                        onEditMark?.(line.id);
                      }}
                    />
                  </g>
                );
              })}
          {panel.marks.ranges.map((range) => {
            if (!isOn(range.id)) return null;
            const mark = { ...range, kind: "range" } as const;
            const box = markBox(geometry, mark);
            const edges = rangeEdges(geometry, range);
            if (!box || !edges) return null;
            const upright = standsUpright(geometry, range.axis);
            return (
              <g key={range.id}>
                <rect
                  x={box.left}
                  y={box.top}
                  width={box.right - box.left}
                  height={box.bottom - box.top}
                  fill="none"
                  stroke={SHEET_INK.mark}
                  strokeWidth={1.5}
                />
                {(["from", "to"] as const).map((part) => {
                  const at = edges[part];
                  const middle = upright
                    ? { x: at, y: height / 2 }
                    : { x: width / 2, y: at };
                  return (
                    <g key={part}>
                      <rect
                        x={upright ? at - HANDLE / 2 : 0}
                        y={upright ? 0 : at - HANDLE / 2}
                        width={upright ? HANDLE : width}
                        height={upright ? height : HANDLE}
                        data-part="chart-handle"
                        data-mark={range.id}
                        data-handle={part}
                        className="pointer-events-auto touch-none"
                        style={{ cursor: upright ? "ew-resize" : "ns-resize" }}
                        fill="transparent"
                        pointerEvents="all"
                        onPointerDown={press(
                          mark,
                          part,
                          upright ? { x: at, y: 0 } : { x: 0, y: at },
                        )}
                        onClick={(event) => event.stopPropagation()}
                      />
                      <Knob {...middle} />
                    </g>
                  );
                })}
              </g>
            );
          })}
          {/* DG-563: each tick of a target is dragged along the value axis: its row's cell. */}
          {panel.marks.targets.flatMap((target) =>
            target.computed
              ? []
              : target.points.flatMap((point) => {
                  if (point.row === null) return [];
                  const mark = {
                    kind: "target",
                    id: target.id,
                    x: point.x,
                    value: point.value,
                    row: point.row,
                  } as const;
                  const box = markBox(geometry, mark);
                  if (!box) return [];
                  return (
                    <rect
                      key={`${target.id}:${point.row}`}
                      x={box.left - (lying ? HANDLE / 2 : 0)}
                      y={box.top - (lying ? 0 : HANDLE / 2)}
                      width={box.right - box.left + (lying ? HANDLE : 0)}
                      height={box.bottom - box.top + (lying ? 0 : HANDLE)}
                      data-part="chart-handle"
                      data-mark={target.id}
                      data-handle="tick"
                      data-row={point.row}
                      className="pointer-events-auto touch-none"
                      style={{ cursor: lying ? "ew-resize" : "ns-resize" }}
                      fill="transparent"
                      pointerEvents="all"
                      onPointerDown={press(mark, "tick", {
                        x: lying ? box.left : (box.left + box.right) / 2,
                        y: lying ? (box.top + box.bottom) / 2 : box.top,
                      })}
                      onClick={(event) => event.stopPropagation()}
                      onDoubleClick={(event) => {
                        event.stopPropagation();
                        onEditMark?.(target.id);
                      }}
                    />
                  );
                }),
          )}
          {notes.map(({ note, at, place }) => {
            const mark = { kind: "note", id: note.id } as const;
            const { box } = place;
            return (
              <g key={note.id}>
                {keyed?.includes(note.id) ? null : (
                  <rect
                    x={box.left - 4}
                    y={box.top - 2}
                    width={box.right - box.left + 8}
                    height={box.bottom - box.top + 4}
                    rx={3}
                    data-part="chart-handle"
                    data-mark={note.id}
                    data-handle="text"
                    className="pointer-events-auto touch-none"
                    style={{ cursor: "move" }}
                    fill="transparent"
                    stroke={isOn(note.id) ? SHEET_INK.mark : "none"}
                    strokeWidth={1}
                    pointerEvents="all"
                    onPointerDown={press(mark, "text", {
                      x: (box.left + box.right) / 2,
                      y: (box.top + box.bottom) / 2,
                    })}
                    onClick={(event) => event.stopPropagation()}
                    onDoubleClick={(event) => {
                      event.stopPropagation();
                      onEditMark?.(note.id);
                    }}
                  />
                )}
                {isOn(note.id) && !keyed?.includes(note.id) ? (
                  <Knob {...at} />
                ) : null}
                <circle
                  cx={at.x}
                  cy={at.y}
                  r={10}
                  data-part="chart-handle"
                  data-mark={note.id}
                  data-handle="point"
                  className="pointer-events-auto touch-none"
                  style={{ cursor: "grab" }}
                  fill="transparent"
                  pointerEvents="all"
                  onPointerDown={press(mark, "point", at)}
                  onClick={(event) => event.stopPropagation()}
                  onDoubleClick={(event) => {
                    event.stopPropagation();
                    onEditMark?.(note.id);
                  }}
                />
              </g>
            );
          })}
        </svg>
      ) : null}
      {anchor && reading ? (
        <div
          data-part="chart-selection-anchor"
          data-pressed={pressed?.at ?? 0}
          aria-hidden="true"
          className="pointer-events-none absolute"
          style={{
            left: reading.left + anchor.left * sx,
            top: reading.top + anchor.top * sy,
            width: (anchor.right - anchor.left) * sx,
            height: (anchor.bottom - anchor.top) * sy,
          }}
        />
      ) : null}
    </div>
  );
}

/** The series an element of a library drawing is about: an entry of its legend, or a scatter point. */
function seriesNamedBy(
  target: Element,
  root: Element | null,
  panel: SheetPanel,
): string | null {
  const legend = target.closest('[data-slot="chart-legend"]');
  if (legend) {
    // The checkbox beside an entry hides a series from the reader; it selects nothing.
    if (target.closest('[data-slot="chart-legend-toggle"]')) return null;
    for (
      let element: Element | null = target;
      element && element !== legend;
      element = element.parentElement
    ) {
      const text = element.textContent?.trim();
      const named = panel.series.find((item) => item.name === text);
      if (named) return named.key;
    }
    return null;
  }
  const slot = '[data-slot="scatter-point"]';
  const point = target.closest(slot);
  if (!point || !root) return null;
  // The points of a series stand in one group, the groups in the order of the series.
  const groups = [
    ...new Set(
      [...root.querySelectorAll(slot)].map((item) => item.parentElement),
    ),
  ];
  return groups.length === panel.series.length
    ? (panel.series[groups.indexOf(point.parentElement)]?.key ?? null)
    : null;
}

/** The authored middle of a note's text, in pixels; null: the drawing finds a place. */
function textMiddle(
  geometry: PlotGeometry,
  textAt: { x: string | number; y: number } | undefined,
): PlotPoint | null {
  if (!textAt) return null;
  const x = pixelOfX(geometry, textAt.x);
  const y = pixelOfValue(geometry, textAt.y);
  return x === null || y === null ? null : { x, y };
}

/** What can be taken hold of on a selected mark. */
function Knob({ x, y }: PlotPoint) {
  return (
    <circle
      data-part="chart-knob"
      cx={x}
      cy={y}
      r={4.5}
      fill="var(--card, var(--background))"
      stroke={SHEET_INK.mark}
      strokeWidth={1.5}
    />
  );
}
