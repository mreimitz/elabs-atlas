/**
 * DG-593: a chart that reads a table, in a React place. It loads the rows when it is shown and
 * again when the page is looked at again, and says in words what stands in the chart's way
 * (`chart-rows.ts` is the loader). The caller draws the chart.
 */
import { Button, cn } from "@elabs-ai/components-ui";
import { createContext, useEffect, useState, type ReactNode } from "react";
import type { Chart } from "../../spec/chart-source.mjs";
import {
  canRetry,
  CHART_ROWS_LABELS,
  chartRowsWords,
  chartWithRows,
  gapLines,
  gapWords,
  keepDrawn,
  loadShownChart,
  sameRows,
  type ChartRowsTarget,
  type HeldChart,
  type ShownChart,
} from "./chart-rows";
import { onReturn } from "../on-return";
import { formatWhen } from "../session";

/**
 * Set by a place that has read the rows itself (the review of a request): the chart's sheet
 * inside it draws what this gives, and asks nothing.
 */
export const ResolvedChartContext = createContext<
  ((draw: (chart: Chart) => ReactNode) => ReactNode) | null
>(null);

export function useChartRows(target: ChartRowsTarget) {
  const { documentId, revisionId, publicationId, text } = target;
  const key = `${documentId} ${revisionId ?? ""} ${publicationId ?? ""}\n${text}`;
  const [held, setHeld] = useState<(HeldChart & { key: string }) | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    let asked = 0;
    let told = 0;
    const read = () => {
      const turn = ++asked;
      void loadShownChart(
        { documentId, revisionId, publicationId, text },
        { signal: abort.signal },
      ).then(
        (next) => {
          // An older answer never replaces a newer one.
          if (abort.signal.aborted || turn < told) return;
          told = turn;
          setHeld((before) => ({
            key,
            ...keepDrawn(before?.key === key ? before : null, next),
          }));
        },
        () => {},
      );
    };
    read();
    const leave = onReturn(read);
    return () => {
      abort.abort();
      leave();
    };
  }, [documentId, revisionId, publicationId, text, key, attempt]);
  const current = held?.key === key ? held : null;
  return {
    shown: current?.shown ?? null,
    old: current?.old ?? false,
    retry: () => {
      setHeld(null);
      setAttempt((n) => n + 1);
    },
  };
}

export interface TableChartProps {
  /** The saved version and its stored text. */
  readonly target: ChartRowsTarget;
  /** The text being written over it, not yet saved. */
  readonly draft?: string;
  readonly children: (
    chart: Chart,
    shown: Extract<ShownChart, { status: "chart" }>,
  ) => ReactNode;
  /** Draws a sentence in the caller's own way, in place of the plain one. */
  readonly words?: (message: string) => ReactNode;
  /** False on paper and in thumbnails: no button. */
  readonly interactive?: boolean;
  /** False in thumbnails: nothing says what the drawing leaves out. */
  readonly gapLine?: boolean;
  /** True where `ChartRowsNotes` stands under the chart and names each column left out. */
  readonly warned?: boolean;
  readonly className?: string;
}

export function TableChart({
  target,
  draft,
  children,
  words,
  interactive = true,
  gapLine = true,
  warned = false,
  className,
}: TableChartProps) {
  const { shown: saved, old, retry } = useChartRows(target);
  let shown = saved;
  // Typed but not saved: the loaded rows serve while the table, view and columns are the same.
  if (
    draft !== undefined &&
    draft !== target.text &&
    saved?.status !== "unavailable"
  ) {
    if (!sameRows(target.text, draft))
      shown = {
        status: "problem",
        problem: "chart",
        message: CHART_ROWS_LABELS.save,
      };
    else if (saved?.status === "chart" && saved.answer) {
      const again = chartWithRows(draft, saved.answer);
      shown = again.status === "chart" ? { ...again, published: null } : again;
    }
  }
  if (!shown)
    return (
      <p
        data-part="chart-rows-loading"
        role="status"
        className="m-0 p-4 text-sm text-muted-foreground"
      >
        {CHART_ROWS_LABELS.loading}
      </p>
    );
  if (shown.status !== "chart") {
    const message = chartRowsWords(shown);
    const again =
      interactive && canRetry(shown) ? (
        <Button
          variant="secondary"
          size="sm"
          className="self-center"
          onClick={retry}
        >
          {CHART_ROWS_LABELS.retry}
        </Button>
      ) : null;
    if (words)
      return (
        <>
          {words(message)}
          {again}
        </>
      );
    return (
      <div
        data-slot="chart-rows-state"
        data-state={
          shown.status === "unavailable" ? "unavailable" : shown.problem
        }
        role="status"
        className="m-auto flex max-w-prose flex-col items-center gap-3 p-4 text-center text-sm text-muted-foreground"
      >
        <p className="m-0">{message}</p>
        {again}
      </div>
    );
  }
  const lines = gapLine ? gapWords(shown.gaps) : [];
  // A column left out whole is no gap: without a warning its empty cells would read as no values.
  if (gapLine && !warned && shown.omittedColumns.length)
    lines.push(
      lines.length
        ? CHART_ROWS_LABELS.alsoLeftOut
        : `${CHART_ROWS_LABELS.leftOut}.`,
    );
  return (
    <div
      data-slot="chart-rows"
      data-state={old ? "old" : "ready"}
      className={cn("flex min-w-0 flex-col gap-2", className)}
    >
      {shown.published ? (
        <p
          data-slot="chart-rows-published"
          className="m-0 text-sm text-muted-foreground"
        >
          {CHART_ROWS_LABELS.published}
        </p>
      ) : null}
      {old ? (
        <p role="status" className="m-0 text-sm text-muted-foreground">
          {CHART_ROWS_LABELS.old}
        </p>
      ) : null}
      {lines.map((line) => (
        <p
          key={line}
          data-slot="chart-rows-gaps"
          className="m-0 text-sm text-muted-foreground"
        >
          {line}
        </p>
      ))}
      {children(shown.chart, shown)}
      {gapLine && shown.facts?.asOf ? (
        <p
          data-slot="chart-rows-as-of"
          className="m-0 text-sm text-muted-foreground"
        >
          {CHART_ROWS_LABELS.asOf(formatWhen(shown.facts.asOf))}
        </p>
      ) : null}
    </div>
  );
}

/** Under a drawn chart, for its author: the warnings, and each gap by column and reason. */
export function ChartRowsNotes({
  chart,
  shown,
}: {
  readonly chart: Chart;
  readonly shown: Extract<ShownChart, { status: "chart" }>;
}) {
  return (
    <>
      {shown.warnings.map((warning) => (
        <p
          key={`${warning.code} ${warning.message}`}
          data-slot="chart-rows-warning"
          className="m-0 text-sm text-muted-foreground"
        >
          {warning.message}
        </p>
      ))}
      {gapLines(shown.gaps, chart).map((line) => (
        <p
          key={line}
          data-slot="chart-rows-gap"
          className="m-0 text-sm text-muted-foreground"
        >
          {line}
        </p>
      ))}
    </>
  );
}
