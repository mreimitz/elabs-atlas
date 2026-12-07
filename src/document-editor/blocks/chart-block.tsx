/**
 * DG-176: the drawing of a chart block. The brand-ui drawing (`chart-spec-view.tsx`, loaded
 * lazily) for every type it draws; the DG-162 `ChartSvg` for `kpi`, which is a figure of
 * numbers rather than a chart, and while the library loads. The same component on every
 * surface; `interactive` adds the editor's selection (a click on a bar, slice or point).
 */
import { lazy, Suspense, useMemo } from "react";
import type {
  ChartDatapointClickHandler,
  ChartSelectionStatesResolver,
} from "@elabs-ai/components-charts";
import { useFigureDisplay } from "../../managed/figures/figure-display";
import type { ChartModel } from "./brand-blocks";
import { chartSpecOf, scaleSegmentsOf } from "./chart-head";
import { ChartSvg } from "./chart-svg";

/** The chart library's chunk, loaded once; a print surface waits for it (`track`). */
let chartSpecViewLoad: Promise<typeof import("./chart-spec-view")> | null =
  null;
const loadChartSpecView = () =>
  (chartSpecViewLoad ??= import("./chart-spec-view"));
const ChartSpecView = lazy(loadChartSpecView);

export interface ChartDrawingProps {
  model: ChartModel;
  /** The plot's height in pixels; unset: the chart's own `height`, else the library's. */
  plotHeight?: number;
  onDatapointClick?: ChartDatapointClickHandler;
  selectionStates?: ChartSelectionStatesResolver;
}

/** Whether the block draws through brand-ui (every type but `kpi`, with a readable spec). */
export function usesChartSpec(model: ChartModel): boolean {
  return model.type !== null && model.type !== "kpi" && model.problem === null;
}

export function ChartDrawing({
  model,
  plotHeight,
  onDatapointClick,
  selectionStates,
}: ChartDrawingProps) {
  const { paper, track } = useFigureDisplay();
  const spec = useMemo(
    () =>
      usesChartSpec(model)
        ? chartSpecOf({
            type: model.type,
            title: model.title,
            header: model.header,
            rows: model.rows,
            head: model.head,
          })
        : null,
    [model],
  );
  // A print surface lays out pages once every tracked read has settled: the library's chunk
  // is one of them, so no page is cloned while the fallback is still showing.
  if (spec && track) track(loadChartSpecView());
  if (!spec) return <ChartSvg model={model} />;
  const height = plotHeight ?? model.height;
  return (
    <div
      data-part="chart-drawing"
      data-decoration={model.head.patterns ? "10" : undefined}
      data-chart-hero={
        model.type === "bar" &&
        model.head.hero !== undefined &&
        model.header.length === 2
          ? ""
          : undefined
      }
      data-chart-hero-fade={
        model.type === "bar" &&
        model.head.hero !== undefined &&
        model.header.length > 2
          ? ""
          : undefined
      }
      className="w-full"
    >
      <Suspense
        fallback={
          spec.type === "area" && spec.stacked === "percent" ? (
            <div
              aria-hidden="true"
              style={height ? { height } : { aspectRatio: "2 / 1" }}
            />
          ) : (
            <ChartSvg model={model} />
          )
        }
      >
        <ChartSpecView
          spec={spec}
          head={model.head}
          chartTitle={model.title}
          plotHeight={height}
          onDatapointClick={onDatapointClick}
          selectionStates={selectionStates}
          heroCategory={model.head.hero}
          paper={paper}
          segments={
            model.type === "scale"
              ? scaleSegmentsOf(model.header, model.rows)
              : undefined
          }
        />
      </Suspense>
    </div>
  );
}
