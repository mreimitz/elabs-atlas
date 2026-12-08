/**
 * DG-556: the period bar under the chart in the editor. The track is all of the data along x, the
 * filled part what is shown. Each end is dragged to another x value, the filled part moves the
 * whole period, a press on the track brings the nearer end there. Every end is a slider for the
 * keyboard: the arrow keys move it one value, Home and End as far as it goes.
 *
 * It edits what is seen: the period of the step that is shown, or with no step the chart's window.
 * Values stand evenly along the track, in the order of the axis.
 */
import {
  useEffect,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { isCardChart } from "../spec/chart-card-source.mjs";
import { chartForm } from "../spec/chart-schema.mjs";
import type { Chart } from "../spec/chart-source.mjs";
import { stepShowsData, xWriting } from "../spec/chart-values.mjs";
import * as edits from "./chart-edit.mjs";
import { stepData, type ApplyEdit } from "./chart-editor-inspector";
import { formatSheetX } from "./chart-sheet-model.mjs";

/** Whether the chart has a period to set: an axis of dates or numbers, or a line over named steps. */
function periodValues(chart: Chart, stepId: string | null) {
  if (isCardChart(chart)) return null;
  // The chart's own window is read by its own form only; a step is read by every part.
  if (stepId === null && !stepShowsData(chart.form)) return null;
  const { x, type } = stepData(chart);
  const draws = chartForm(chart.form)?.draws;
  if (type === "text" && draws !== "line" && draws !== "area") return null;
  return type && x.length > 2 ? { x, type } : null;
}

export function ChartPeriodBar({
  chart,
  stepId,
  apply,
  seal,
}: {
  chart: Chart;
  stepId: string | null;
  apply: ApplyEdit;
  /** Ends the undo step that a drag is. */
  seal: () => void;
}) {
  const track = useRef<HTMLDivElement | null>(null);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);
  const values = periodValues(chart, stepId);
  if (!values) return null;
  const { x, type } = values;
  const last = x.length - 1;
  const { period } = edits.shownState(chart, stepId);
  const placeOf = (end: string | number | null | undefined, open: number) => {
    const at = end === null || end === undefined ? -1 : x.indexOf(end);
    return at < 0 ? open : at;
  };
  const ends = {
    from: placeOf(period?.from, 0),
    to: placeOf(period?.to, last),
  };
  const write = (at: number) => {
    const value = x[at];
    return value === undefined
      ? ""
      : formatSheetX(value, type, xWriting(chart));
  };
  const show = (next: { from: number; to: number }) => {
    const from = Math.max(0, Math.min(next.from, last));
    const to = Math.max(0, Math.min(next.to, last));
    // Two values at least: one is no period.
    if (from >= to) return;
    apply(
      (now) =>
        edits.showPeriod(now, stepId, {
          from: x[from] ?? null,
          to: x[to] ?? null,
        }),
      stepId ? `step.${stepId}.period` : "window",
    );
  };
  const moveEnd = (end: "from" | "to", at: number, from = ends) =>
    show(
      end === "from"
        ? { from: Math.min(at, from.to - 1), to: from.to }
        : { from: from.from, to: Math.max(at, from.from + 1) },
    );

  const press =
    (what: "from" | "to" | "both" | "track") => (event: ReactPointerEvent) => {
      const box = track.current?.getBoundingClientRect();
      if (event.button !== 0 || !event.isPrimary || !box?.width) return;
      event.preventDefault();
      event.stopPropagation();
      const { pointerId } = event;
      const start = ends;
      const placeAt = (clientX: number) =>
        ((clientX - box.left) / box.width) * last;
      const begun = placeAt(event.clientX);
      const taken =
        what === "track"
          ? Math.abs(begun - start.from) <= Math.abs(begun - start.to)
            ? "from"
            : "to"
          : what;
      let shown = "";
      const move = (clientX: number) => {
        const at = placeAt(clientX);
        if (taken === "both") {
          const by = Math.max(
            -start.from,
            Math.min(Math.round(at - begun), last - start.to),
          );
          if (shown === String(by)) return;
          shown = String(by);
          show({ from: start.from + by, to: start.to + by });
          return;
        }
        // A handle keeps its distance to the pointer; a press on the track goes to the pointer.
        const to = Math.round(
          what === "track" ? at : start[taken] + (at - begun),
        );
        if (shown === String(to)) return;
        shown = String(to);
        moveEnd(taken, to, start);
      };
      const onMove = (next: PointerEvent) => {
        if (next.pointerId === pointerId) move(next.clientX);
      };
      const onEnd = (next: PointerEvent) => {
        if (next.pointerId !== pointerId) return;
        stop.current?.();
        seal();
      };
      stop.current?.();
      stop.current = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onEnd);
        window.removeEventListener("pointercancel", onEnd);
        stop.current = null;
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onEnd);
      window.addEventListener("pointercancel", onEnd);
      if (taken !== "both")
        track.current
          ?.querySelector<HTMLElement>(`[data-period-end="${taken}"]`)
          ?.focus({ preventScroll: true });
      if (what === "track") move(event.clientX);
    };
  const onKey = (end: "from" | "to") => (event: ReactKeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const at = {
      ArrowLeft: ends[end] - 1,
      ArrowDown: ends[end] - 1,
      ArrowRight: ends[end] + 1,
      ArrowUp: ends[end] + 1,
      Home: 0,
      End: last,
    }[event.key];
    if (at === undefined) return;
    event.preventDefault();
    moveEnd(end, at);
  };
  const percent = (at: number) => `${(at / last) * 100}%`;
  const all = ends.from === 0 && ends.to === last;
  return (
    <div
      role="group"
      aria-label={stepId ? "Period of this step" : "Period shown"}
      data-part="chart-period-bar"
      data-all={all ? "" : undefined}
      className="flex items-center gap-4 text-xs text-muted-foreground"
    >
      <span data-period-text="from" className="shrink-0 tabular-nums">
        {write(ends.from)}
      </span>
      <div
        ref={track}
        data-period-track=""
        className="relative h-8 min-w-0 flex-1 cursor-pointer touch-none"
        onPointerDown={press("track")}
      >
        <div className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-foreground/15" />
        <div
          data-period-window=""
          className="absolute inset-y-0 cursor-grab touch-none"
          style={{
            left: percent(ends.from),
            width: percent(ends.to - ends.from),
          }}
          onPointerDown={press(all ? "track" : "both")}
        >
          <div className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-foreground/50" />
        </div>
        {(["from", "to"] as const).map((end) => (
          <div
            key={end}
            role="slider"
            tabIndex={0}
            aria-label={end === "from" ? "Start" : "End"}
            aria-valuemin={end === "from" ? 0 : ends.from + 1}
            aria-valuemax={end === "from" ? ends.to - 1 : last}
            aria-valuenow={ends[end]}
            aria-valuetext={write(ends[end])}
            data-period-end={end}
            className="absolute top-1/2 grid size-6 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize touch-none place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-ring"
            style={{ left: percent(ends[end]) }}
            onPointerDown={press(end)}
            onKeyDown={onKey(end)}
            onBlur={seal}
          >
            <span className="h-4 w-2 rounded-full bg-foreground" />
          </div>
        ))}
      </div>
      <span data-period-text="to" className="shrink-0 tabular-nums">
        {write(ends.to)}
      </span>
    </div>
  );
}
