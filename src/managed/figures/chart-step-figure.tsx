/**
 * DG-558: a saved chart drawn still and whole in a box of any size: a Story's chart scene at one
 * of its steps, the picture of that scene on a card, and the Story PDF's sheet with every step.
 *
 * The chart is the chart page's own drawing (`ChartSheet`), for paper: nothing animates and
 * nothing follows the pointer, as a scaled box would misplace what does. It is drawn in
 * the one of the chart page's three layouts that covers the most of the box and scaled to fit, so
 * its text grows with the stage and nothing is cut off. The step's title and narration stand under it and
 * scale with it; the place they take is that of the longest step, so the chart keeps its size
 * from step to step.
 *
 * Loaded only when a story shows a chart: callers import this file lazily.
 */
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { chartCardSheetModel } from "../../chart/chart-card-model.mjs";
import { ChartSheet, type SheetWidth } from "../../chart/chart-sheet";
import {
  chartSheetModel,
  SHEET_WIDTHS,
} from "../../chart/chart-sheet-model.mjs";
import { StepText } from "../../chart/chart-walkthrough";
import { cardPlaceholdersIn } from "../../spec/chart-card-schema.mjs";
import { placeholdersIn } from "../../spec/chart-schema.mjs";
import {
  isCardChart,
  loadChartDefinition,
  type Chart,
} from "../../spec/chart-source.mjs";
import type { ChartRowsTarget } from "../charts/chart-rows";
import { TableChart } from "../charts/chart-rows-view";
import { chartOf, preloadChart } from "./chart-figure-sheet";

export { unloadedNote } from "./chart-figure-sheet";

/** The chart in `text` with its drawing code loaded; null when the text holds no chart. */
export async function prepareChart(text: string): Promise<Chart | null> {
  const chart = chartOf(text);
  if (chart) await preloadChart(text);
  return chart;
}

/** What the chart says in words: its description for screen readers, else its headline. */
export function chartInWords(chart: Chart): string {
  const model = isCardChart(chart)
    ? chartCardSheetModel(chart)
    : chartSheetModel(chart);
  return model.description?.text || model.name;
}

/**
 * DG-593: what a chart that reads a table says before its rows are loaded (its steps, and its
 * description, headline or title, from the text alone); null for every other text.
 */
export function tableChartOutline(text: string): {
  readonly steps: readonly { readonly title?: string | null }[];
  readonly words: string | undefined;
} | null {
  const chart = loadChartDefinition(text).chart;
  if (!chart?.rowsFrom) return null;
  const placeholders = isCardChart(chart) ? cardPlaceholdersIn : placeholdersIn;
  return {
    steps: chart.steps,
    // A placeholder is filled from the rows, which are not there yet.
    words: [
      chart.text.description?.text,
      chart.text.headline?.text,
      chart.title,
    ].find((text) => text && !placeholders(text).length),
  };
}

/**
 * DG-593: `ChartStepFigure` for a chart that loads its rows first; `step` counts from 0, null
 * is the whole chart. `interactive` false leaves the button to read again out.
 */
export function TableChartStep({
  target,
  step,
  interactive,
  gapLine,
}: {
  readonly target: ChartRowsTarget;
  readonly step: number | null;
  readonly interactive?: boolean;
  readonly gapLine?: boolean;
}) {
  return (
    <TableChart
      target={target}
      interactive={interactive}
      gapLine={gapLine}
      className="size-full min-h-0"
    >
      {(chart) => (
        <div className="min-h-0 flex-1">
          <ChartStepFigure
            chart={chart}
            step={
              step !== null && chart.steps.length
                ? Math.min(step, chart.steps.length - 1)
                : null
            }
          />
        </div>
      )}
    </TableChart>
  );
}

/** The chart's layouts, the widest first. */
const LAYOUTS: readonly SheetWidth[] = ["full", "column", "phone"];

/**
 * The layout that covers the most of a box once it is scaled to fit it whole. `heights` are the
 * heights of `LAYOUTS` at their own widths.
 */
export function largestLayout(
  width: number,
  height: number,
  heights: readonly number[],
): SheetWidth {
  let best = LAYOUTS[0]!;
  let most = 0;
  for (const [index, layout] of LAYOUTS.entries()) {
    const wide = SHEET_WIDTHS[layout];
    const high = heights[index];
    if (!high) continue;
    const scale = Math.min(width / wide, height / high);
    const covered = wide * high * scale * scale;
    if (covered <= most) continue;
    best = layout;
    most = covered;
  }
  return best;
}

/**
 * Scales its children to fit its own box whole, in the layout that covers the most of it. Each
 * layout is drawn and measured once, before anything is painted; a box that changes its size
 * chooses again. A step never does, so the chart keeps its layout from step to step.
 *
 * The frame has `contain: size`. Without it Chromium's print layout breaks the sheet at the page's
 * end before it scales it: a sheet laid out higher than the page lost its lower half and the
 * step's text in the PDF.
 */
function FitWhole({
  children,
}: {
  children: (layout: SheetWidth) => ReactNode;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const [heights, setHeights] = useState<readonly number[]>([]);
  const [layout, setLayout] = useState<SheetWidth>(LAYOUTS[0]!);
  useLayoutEffect(() => {
    const outer = frame.current;
    const inner = sheet.current;
    if (!outer || !inner) return;
    const loading = () => inner.querySelector('[data-part$="-loading"]');
    const fit = () => {
      const width = outer.clientWidth;
      const height = outer.clientHeight;
      const natural = inner.offsetHeight;
      if (!width || !height || !natural || loading()) return;
      const measured =
        heights.length < LAYOUTS.length ? [...heights, natural] : heights;
      const next =
        LAYOUTS[measured.length] ?? largestLayout(width, height, measured);
      if (measured !== heights) setHeights(measured);
      if (next !== layout) setLayout(next);
      if (measured !== heights || next !== layout) return;
      const reading = SHEET_WIDTHS[layout];
      const scale = Math.min(width / reading, height / natural);
      const left = (width - reading * scale) / 2;
      const top = (height - natural * scale) / 2;
      inner.style.transform = `translate(${left}px, ${top}px) scale(${scale})`;
    };
    fit();
    // The drawing's code may still be on its way; what it draws can be as high as its stand-in.
    const drawn = loading() ? new MutationObserver(fit) : null;
    drawn?.observe(inner, { subtree: true, childList: true });
    const resized =
      typeof ResizeObserver === "function" ? new ResizeObserver(fit) : null;
    resized?.observe(outer);
    resized?.observe(inner);
    return () => {
      drawn?.disconnect();
      resized?.disconnect();
    };
  }, [heights, layout]);
  return (
    <div
      ref={frame}
      className="relative size-full min-h-0 overflow-hidden contain-size"
    >
      <div
        ref={sheet}
        className="absolute top-0 left-0 origin-top-left"
        style={{ width: SHEET_WIDTHS[layout] }}
      >
        {children(layout)}
      </div>
    </div>
  );
}

export interface ChartStepFigureProps {
  /** A chart as `prepareChart` returns it. */
  readonly chart: Chart;
  /** The step shown, counted from 0; null shows the whole chart without a step's text. */
  readonly step: number | null;
  /** The step's number before its title, where several steps stand side by side. */
  readonly numbered?: boolean;
}

export function ChartStepFigure({
  chart,
  step: index,
  numbered = false,
}: ChartStepFigureProps) {
  const step = index === null ? undefined : chart.steps[index];
  const told = step && chart.steps.some((item) => item.title || item.narration);
  return (
    <div
      data-part="chart-step-figure"
      data-chart-step={step?.id}
      className="size-full min-h-0"
    >
      <FitWhole>
        {(layout) => (
          <>
            <ChartSheet
              chart={chart}
              stepId={step?.id ?? null}
              width={layout}
              paper
            />
            {told ? (
              <div className="grid pt-4">
                {chart.steps.map((item) => (
                  <div
                    key={item.id}
                    aria-hidden="true"
                    className="invisible col-start-1 row-start-1 grid content-start gap-1 px-1"
                  >
                    <StepText step={item} />
                  </div>
                ))}
                <div
                  data-part="chart-step-text"
                  aria-live="polite"
                  aria-atomic="true"
                  className="col-start-1 row-start-1 flex gap-2 px-1"
                >
                  {numbered ? (
                    <span className="text-body font-semibold tabular-nums">
                      {(index ?? 0) + 1}
                    </span>
                  ) : null}
                  <div className="grid min-w-0 content-start gap-1">
                    <StepText step={step} />
                  </div>
                </div>
              </div>
            ) : null}
          </>
        )}
      </FitWhole>
    </div>
  );
}

/** The steps' part of a printed sheet is about twice as wide as high; a step is about square. */
const SHEET_RATIO = 2;
const STEP_RATIO = 1.1;

/** Columns of the sheet with every step: the grid that draws each step largest. */
export function stepColumns(steps: number): number {
  let best = 1;
  let widest = 0;
  for (let columns = 1; columns <= steps; columns++) {
    const rows = Math.ceil(steps / columns);
    const width = Math.min(SHEET_RATIO / columns, 1 / rows / STEP_RATIO);
    if (width <= widest) continue;
    best = columns;
    widest = width;
  }
  return best;
}

/** Every step of the chart side by side, for paper; a chart without steps is drawn once. */
export function ChartStepsSheet({ chart }: { readonly chart: Chart }) {
  if (chart.steps.length < 2)
    return (
      <ChartStepFigure chart={chart} step={chart.steps.length ? 0 : null} />
    );
  return (
    <ol
      data-part="chart-steps-sheet"
      className="m-0 grid size-full min-h-0 list-none gap-4 p-0"
      style={{
        gridTemplateColumns: `repeat(${stepColumns(chart.steps.length)}, minmax(0, 1fr))`,
        gridAutoRows: "minmax(0, 1fr)",
      }}
    >
      {chart.steps.map((step, index) => (
        <li key={step.id} className="min-h-0 min-w-0">
          <ChartStepFigure chart={chart} step={index} numbered />
        </li>
      ))}
    </ol>
  );
}
