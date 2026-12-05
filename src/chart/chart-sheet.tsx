/**
 * DG-555: the chart sheet, the drawing of a chart of the chart format, version 1
 * (docs/chart-format.md): its headline, subheader and source with the placeholders filled, its
 * parts on a grid of twelve columns, and the chart with its panels, marks and emphasis, at one
 * step of the walkthrough and one width.
 *
 * Thin by design: `chart-sheet-model.mjs` works out everything that is drawn, and this file
 * lays it out. The chart itself (`chart-sheet-plot.tsx`) holds the chart library and is loaded
 * lazily, so the library stays out of the main bundle.
 *
 * Accessibility: the sheet is a `figure` named by its filled headline; each panel is named by
 * its title and carries a text alternative; a selectable thing is a button; the emphasised
 * panel and figure are never told by colour alone.
 */
import {
  lazy,
  Suspense,
  useMemo,
  type CSSProperties,
  type ReactNode,
} from "react";
import { prefersReducedMotion } from "../motion";
import type { Chart } from "../spec/chart-source.mjs";
import {
  chartSheetModel,
  type SheetPart,
  type SheetWidth,
} from "./chart-sheet-model.mjs";
import {
  isSheetSelected,
  SHEET_INK,
  SHEET_SELECTED_RING,
  type ChartSheetSelection,
  type ChartSheetThing,
} from "./chart-sheet-shared";

export type { ChartSheetSelection, ChartSheetThing, SheetWidth };

/** The chart library's chunk, loaded once; a caller may start the load early. */
let plotLoad: Promise<typeof import("./chart-sheet-plot")> | null = null;
export const loadChartSheetPlot = () =>
  (plotLoad ??= import("./chart-sheet-plot"));
const ChartSheetPlot = lazy(loadChartSheetPlot);

export interface ChartSheetProps {
  /** A valid chart, as `loadChart` returns it. */
  chart: Chart;
  /** The step of the walkthrough to draw; the chart as authored when absent. */
  stepId?: string | null;
  /**
   * The preview width: the sheet is laid out for it and is no wider. Absent: the full layout,
   * as wide as its container.
   */
  width?: SheetWidth;
  /** The selected thing, drawn with a ring. */
  selected?: ChartSheetSelection | null;
  /** Given, every selectable thing is a button that reports itself here. */
  onSelect?: (selection: ChartSheetSelection) => void;
  /** Drawn for paper (print, PDF): nothing animates. */
  paper?: boolean;
  className?: string;
}

const FOCUS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/** A thing of the sheet: a button when the sheet is selectable, plain content otherwise. */
function Thing({
  kind,
  id,
  selected,
  onSelect,
  block = false,
  children,
}: {
  kind: ChartSheetThing;
  id?: string;
  selected?: ChartSheetSelection | null;
  onSelect?: (selection: ChartSheetSelection) => void;
  /** Fills its row (a part); otherwise as wide as its text. */
  block?: boolean;
  children: ReactNode;
}) {
  if (!onSelect) return <>{children}</>;
  const on = isSheetSelected(selected, kind, id);
  return (
    <button
      type="button"
      data-thing={kind}
      data-selected={on ? "" : undefined}
      aria-pressed={on}
      className={`rounded-sm text-left font-[inherit] text-inherit ${block ? "block w-full" : ""} ${FOCUS}`}
      style={{ boxShadow: on ? SHEET_SELECTED_RING : undefined }}
      onClick={() => onSelect(id === undefined ? { kind } : { kind, id })}
    >
      {children}
    </button>
  );
}

const spanOf = (part: SheetPart): CSSProperties => ({
  gridColumn: `span ${part.span} / span ${part.span}`,
});

export function ChartSheet({
  chart,
  stepId = null,
  width,
  selected,
  onSelect,
  paper = false,
  className,
}: ChartSheetProps) {
  const model = useMemo(
    () => chartSheetModel(chart, { step: stepId, width }),
    [chart, stepId, width],
  );
  const phone = model.width === "phone";
  const still = paper || prefersReducedMotion();
  const select = { selected, onSelect };
  const chartOn = (id: string) => isSheetSelected(selected, "part", id);
  return (
    <figure
      data-part="chart-sheet"
      data-width={model.width}
      data-step={model.step ?? undefined}
      data-form={model.form.id}
      aria-label={model.name}
      className={`m-0 rounded-sm border bg-card text-card-foreground ${className ?? ""}`}
      style={{
        boxSizing: "border-box",
        width: "100%",
        maxWidth: width ? model.pixelWidth : undefined,
        padding: phone ? "20px 16px 14px" : "32px 36px 20px",
      }}
    >
      {model.headline ? (
        <h2
          data-part="chart-headline"
          className={`m-0 font-semibold text-balance ${phone ? "text-[19px] leading-6" : "text-2xl leading-[30px]"}`}
        >
          <Thing kind="headline" {...select}>
            {model.headline.text}
          </Thing>
        </h2>
      ) : null}
      {model.subheader ? (
        <p
          data-part="chart-subheader"
          className="m-0 mt-1.5 text-[15px] leading-[22px]"
          style={{ color: SHEET_INK.muted }}
        >
          <Thing kind="subheader" {...select}>
            {model.subheader.text}
          </Thing>
        </p>
      ) : null}
      <div
        data-part="chart-parts"
        className="grid grid-cols-12"
        style={{ gap: "22px 24px", marginTop: 22 }}
      >
        {model.parts.map((part) =>
          part.kind === "figure" ? (
            <div
              key={part.id}
              data-part="chart-figure"
              data-part-id={part.id}
              data-emphasised={part.emphasised ? "" : undefined}
              className="min-w-0"
              style={spanOf(part)}
            >
              <Thing kind="part" id={part.id} block {...select}>
                <span
                  className="block text-[28px] leading-8 font-semibold tabular-nums"
                  style={{
                    color: part.emphasised ? SHEET_INK.emphasis : undefined,
                  }}
                >
                  {part.value ?? (
                    <span aria-label="No value in this state">–</span>
                  )}
                </span>
                <span
                  className="block text-[13px] leading-[18px]"
                  style={{ color: SHEET_INK.muted }}
                >
                  {part.label}
                </span>
              </Thing>
            </div>
          ) : part.kind === "text" ? (
            <div
              key={part.id}
              data-part="chart-text"
              data-part-id={part.id}
              className="min-w-0 text-sm leading-[21px]"
              style={spanOf(part)}
            >
              <Thing kind="part" id={part.id} block {...select}>
                {part.text}
              </Thing>
            </div>
          ) : (
            <div
              key={part.id}
              data-part="chart-plot"
              data-part-id={part.id}
              data-selected={chartOn(part.id) ? "" : undefined}
              className="min-w-0 rounded-sm"
              style={{
                ...spanOf(part),
                boxShadow: chartOn(part.id) ? SHEET_SELECTED_RING : undefined,
              }}
            >
              {onSelect ? (
                <button
                  type="button"
                  data-thing="part"
                  aria-pressed={chartOn(part.id)}
                  className={`sr-only rounded-sm text-xs underline focus-visible:not-sr-only ${FOCUS}`}
                  onClick={() => onSelect({ kind: "part", id: part.id })}
                >
                  Select the chart
                </button>
              ) : null}
              <Suspense
                fallback={
                  <div
                    data-part="chart-plot-loading"
                    aria-hidden="true"
                    style={{ minHeight: 160 }}
                  />
                }
              >
                <ChartSheetPlot
                  model={model}
                  still={still}
                  selected={selected}
                  onSelect={onSelect}
                />
              </Suspense>
            </div>
          ),
        )}
      </div>
      {model.source ? (
        <figcaption
          data-part="chart-source"
          className="border-t text-xs leading-4"
          style={{ marginTop: 16, paddingTop: 10, color: SHEET_INK.muted }}
        >
          <Thing kind="source" {...select}>
            {model.source.text}
          </Thing>
        </figcaption>
      ) : null}
    </figure>
  );
}
