/**
 * DG-593: the rows of the table a chart reads, loaded in the browser. One loader for every place
 * that draws such a chart: it asks the rows route about one saved version, and resolves the chart
 * with the answer (`resolveChart`). A chart with its own rows is never asked about.
 *
 * - The answer of a saved version is about the table as it is NOW, also for an old one. A published
 *   version answers the rows fixed with it, but a deleted row leaves those too. So nothing here is
 *   kept: not in the part cache (`part-content.ts`), which treats a version as unchanging.
 * - The words for a table this person cannot read are the same whether it is closed, missing or in
 *   the Trash, and hold no name, count or reason. Nothing is written to the console.
 * - Every read is bounded (`withDeadline`), so it ends in words, never in a spinner that stays.
 * - No React: the whiteboard's tiles and the story's scene use it too (`chart-rows-view.tsx` is the
 *   React side).
 */
import {
  drawableChart,
  loadChartDefinition,
  readChart,
  type Chart,
  type ChartDiagnostic,
} from "../../spec/chart-source.mjs";
import {
  resolveChart,
  type ColumnGaps,
  type TableRowsAnswer,
} from "../../spec/chart-table-rows.mjs";
import { isAbort, isManagedApiError, type ManagedClient } from "../client";
import type { ChartRowsResponse } from "../guards";
import { managedClient } from "../store";
import {
  isLoaderTimeout,
  withDeadline,
  type LoaderClock,
} from "../timed-loader";

export const CHART_ROWS_LABELS = {
  loading: "Loading the rows of this chart.",
  published: "Published version",
  asOf: (when: string) => `Rows as of ${when}.`,
  unavailable: "The rows of this chart cannot be shown to you.",
  empty: "The table has no rows for this chart.",
  noneDrawn: "None of the table's rows can be placed in this chart.",
  leftOut: "Some rows or values are left out",
  alsoLeftOut: "Other values are left out too.",
  tooSlow: "The rows of this chart took too long to load.",
  failed: "The rows of this chart could not be loaded.",
  old: "These rows may be old: they could not be read again.",
  retry: "Try again",
  save: "Save to load the rows.",
} as const;

/** The client methods the loader reads with. */
export type ChartRowsClient = Pick<
  ManagedClient,
  "readChartRows" | "getPublicationSnapshot"
>;

/** One saved version of a chart: the publication's when it has one, else the revision's. */
export interface ChartVersion {
  readonly documentId: string;
  readonly revisionId?: string | null;
  readonly publicationId?: string | null;
}

export interface ChartRowsTarget extends ChartVersion {
  /** The stored text of that version. */
  readonly text: string;
  /** The rows that go out with this request, in place of the version's. */
  readonly proposalId?: string;
}

/** What the route says of rows fixed with a publication or a request; live rows carry none. */
export interface RowsFacts {
  /** The day the rows were taken. */
  readonly asOf?: string;
  /** Of a request: what of these rows is left empty, in sentences. */
  readonly notes?: readonly string[];
  /** Of a request: the table has rows newer than these. */
  readonly newerRows?: boolean;
  /** Of a request: why the approval would refuse the chart. */
  readonly cannotPublish?: readonly string[] | null;
}

interface ReadOptions {
  readonly signal?: AbortSignal;
  readonly clock?: LoaderClock;
  readonly timeoutMs?: number;
}

export interface ChartRowsOptions extends ReadOptions {
  readonly client?: ChartRowsClient;
}

export type ChartRowsProblem =
  /** Nothing is wrong, no row is left. */
  | "empty"
  /** Refused for what the cells hold now. */
  | "data"
  /** This person may not see a column the chart needs. */
  | "closed"
  /** The chart does not fit the table: its author has to change it. */
  | "chart"
  | "too-many"
  | "too-slow"
  | "failed";

interface Problem {
  readonly facts?: RowsFacts;
  readonly status: "problem";
  readonly problem: ChartRowsProblem;
  readonly message: string;
}

interface Drawn {
  readonly status: "chart";
  readonly chart: Chart;
  readonly warnings: readonly ChartDiagnostic[];
  readonly gaps: readonly ColumnGaps[];
  /** The columns left out whole: not among the gaps. */
  readonly omittedColumns: readonly string[];
  /** What the rows route answered; null for a chart with its own rows. */
  readonly answer: TableRowsAnswer | null;
  readonly facts?: RowsFacts;
}

export type ChartRowsResult =
  | Drawn
  | {
      readonly status: "published";
      readonly documentId: string;
      readonly publicationId: string;
    }
  | { readonly status: "unavailable"; readonly facts?: RowsFacts }
  | Problem;

/** What a place shows: `published` is followed, and named on the chart it stands for. */
export type ShownChart =
  | (Drawn & {
      readonly published: {
        readonly documentId: string;
        readonly publicationId: string;
      } | null;
    })
  | { readonly status: "unavailable" }
  | Problem;

/** Whether `text` is a chart that reads its rows from a table. */
export const readsTable = (text: string): boolean =>
  Boolean(loadChartDefinition(text).chart?.rowsFrom);

/** What of a chart's text decides which rows and cells the route answers. */
function rowsAsked(text: string): string | null {
  const chart = loadChartDefinition(text).chart;
  if (!chart?.rowsFrom) return null;
  return JSON.stringify([
    chart.rowsFrom,
    chart.data.columns.map(({ label: _label, ...column }) => column),
  ]);
}

/** Whether the rows loaded for `saved` are the ones `draft` reads (its table, view and columns). */
export function sameRows(saved: string, draft: string): boolean {
  const asked = rowsAsked(saved);
  return asked !== null && asked === rowsAsked(draft);
}

const counted = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

/** What the drawing leaves out or empty, in words: one sentence for rows, one for cells. */
export function gapWords(gaps: readonly ColumnGaps[]): string[] {
  const total = (cells: boolean) =>
    gaps
      .filter((gap) => (gap.reason === "not-usable") === cells)
      .reduce((sum, gap) => sum + gap.count, 0);
  const rows = total(false);
  const cells = total(true);
  return [
    rows
      ? `${counted(rows, "row of the table cannot be placed and is", "rows of the table cannot be placed and are")} not drawn.`
      : "",
    cells
      ? `${counted(cells, "cell holds", "cells hold")} something this chart cannot use.`
      : "",
  ].filter(Boolean);
}

const GAP_REASONS: Record<ColumnGaps["reason"], [string, string]> = {
  "not-usable": ["cell the chart cannot use", "cells the chart cannot use"],
  "no-date": ["row without a usable date", "rows without a usable date"],
  "no-name": ["row without a name", "rows without a name"],
  "name-twice": [
    "row whose name is used twice",
    "rows whose name is used twice",
  ],
  "no-parent": ["row whose parent is missing", "rows whose parent is missing"],
};

/** One short line per gap, naming the column of `chart` and the reason. */
export const gapLines = (gaps: readonly ColumnGaps[], chart: Chart): string[] =>
  gaps.map(({ column, reason, count }) => {
    const label = chart.data.columns.find((item) => item.key === column)?.label;
    return `${label || column}: ${counted(count, ...GAP_REASONS[reason])}.`;
  });

const problem = (kind: ChartRowsProblem, message: string): Problem => ({
  status: "problem",
  problem: kind,
  message,
});

const errorOf = (diagnostics: readonly ChartDiagnostic[]) =>
  diagnostics.find((item) => item.severity === "error")?.message;

/** The chart of `text` with the rows of `answer`: only a diagnostic of severity "error" stops it. */
export function chartWithRows(
  text: string,
  answer: TableRowsAnswer,
): Drawn | Problem {
  const { chart, diagnostics, gaps, omittedColumns, state } = resolveChart(
    text,
    answer,
  );
  if (state === "empty")
    return problem(
      "empty",
      gaps.length ? CHART_ROWS_LABELS.noneDrawn : CHART_ROWS_LABELS.empty,
    );
  if (!chart)
    return problem(
      state === "data" || state === "closed" ? state : "chart",
      errorOf(diagnostics) ?? CHART_ROWS_LABELS.failed,
    );
  return {
    status: "chart",
    chart: drawableChart(chart),
    warnings: diagnostics.filter((item) => item.severity !== "error"),
    gaps,
    omittedColumns,
    answer,
  };
}

/** `asOf` is on every answer about fixed rows and on no other. */
function factsOf({ asOf, notes, newerRows, cannotPublish }: RowsFacts) {
  return asOf === undefined
    ? {}
    : { facts: { asOf, notes, newerRows, cannotPublish } };
}

function failure(error: unknown): ChartRowsResult {
  if (isAbort(error)) throw error;
  if (isLoaderTimeout(error))
    return problem("too-slow", CHART_ROWS_LABELS.tooSlow);
  if (isManagedApiError(error)) {
    // Not found, forbidden or a view by a hidden column: one answer, with no reason.
    if (error.status === 403 || error.status === 404)
      return { status: "unavailable" };
    if (error.code === "too-large-to-draw")
      return problem(
        error.reason === "time" ? "too-slow" : "too-many",
        error.message,
      );
  }
  return problem("failed", CHART_ROWS_LABELS.failed);
}

/** The chart of `text` with what `read` answers; a text with its own rows is not read for. */
async function drawnFrom(
  text: string,
  read: (signal: AbortSignal) => Promise<ChartRowsResponse>,
  options: ReadOptions,
): Promise<ChartRowsResult> {
  if (!readsTable(text)) {
    const { chart, diagnostics } = readChart(text);
    return chart
      ? {
          status: "chart",
          chart,
          warnings: [],
          gaps: [],
          omittedColumns: [],
          answer: null,
        }
      : problem("chart", errorOf(diagnostics) ?? CHART_ROWS_LABELS.failed);
  }
  try {
    const response = await withDeadline(read, options);
    if (response.status === "published")
      return {
        status: "published",
        documentId: response.documentId,
        publicationId: response.publicationId,
      };
    if (response.status === "unavailable")
      return { status: "unavailable", ...factsOf(response) };
    const { status: _status, hiddenColumns, ...answer } = response;
    return {
      ...chartWithRows(text, { ...answer, hidden: hiddenColumns }),
      ...factsOf(response),
    };
  } catch (error) {
    return failure(error);
  }
}

/**
 * The rows of one saved version of a chart, and the chart drawn from them. A text with its own
 * rows is answered from itself, without a request. Rejects only when `signal` aborts.
 */
export function loadChartRows(
  target: ChartRowsTarget,
  { client = managedClient(), ...options }: ChartRowsOptions = {},
): Promise<ChartRowsResult> {
  const { documentId, revisionId, publicationId, proposalId, text } = target;
  return drawnFrom(
    text,
    (signal) =>
      client.readChartRows(
        documentId,
        proposalId
          ? { proposalId }
          : publicationId
            ? { publicationId }
            : { revisionId: revisionId as string },
        signal,
      ),
    options,
  );
}

/**
 * `loadChartRows` for the chart a request itself submits, asked by the request alone: a review
 * does not name the submitted document.
 */
export function loadSubmittedRows(
  { proposalId, text }: { readonly proposalId: string; readonly text: string },
  {
    client = managedClient(),
    ...options
  }: ReadOptions & {
    readonly client?: Pick<ManagedClient, "readProposalChartRows">;
  } = {},
): Promise<ChartRowsResult> {
  return drawnFrom(
    text,
    (signal) => client.readProposalChartRows(proposalId, signal),
    options,
  );
}

/**
 * `loadChartRows`, with the version in Public read and drawn when that is the answer. Where that
 * version reads a table, the rows published with it are read once, by that publication.
 */
export async function loadShownChart(
  target: ChartRowsTarget,
  options: ChartRowsOptions = {},
): Promise<ShownChart> {
  const result = await loadChartRows(target, options);
  if (result.status === "chart") return { ...result, published: null };
  if (result.status !== "published") return result;
  const { documentId, publicationId } = result;
  const { client = managedClient(), signal, clock, timeoutMs } = options;
  try {
    const { snapshot } = await withDeadline(
      (bounded) => client.getPublicationSnapshot(publicationId, bounded),
      { signal, clock, timeoutMs },
    );
    const text = snapshot.root.yaml;
    if (readsTable(text)) {
      const fixed = await loadChartRows(
        { documentId, publicationId, text },
        options,
      );
      if (fixed.status === "chart")
        return { ...fixed, published: { documentId, publicationId } };
      // One more read and no other: a second version in Public is not followed.
      return fixed.status === "published" ? { status: "unavailable" } : fixed;
    }
    const { chart } = readChart(text);
    return chart
      ? {
          status: "chart",
          chart,
          warnings: [],
          gaps: [],
          omittedColumns: [],
          answer: null,
          published: { documentId, publicationId },
        }
      : { status: "unavailable" };
  } catch (error) {
    const failed = failure(error);
    return failed.status === "unavailable" || failed.status === "problem"
      ? failed
      : { status: "unavailable" };
  }
}

/** The short line a small picture of the chart carries: which version, and that it is not whole. */
export function tileNote({
  published,
  gaps,
  omittedColumns,
}: {
  readonly published: object | null;
  readonly gaps: readonly ColumnGaps[];
  readonly omittedColumns: readonly string[];
}): string | null {
  const { published: version, leftOut } = CHART_ROWS_LABELS;
  if (!gaps.length && !omittedColumns.length) return published ? version : null;
  return published ? `${version}. ${leftOut}.` : leftOut;
}

/** The words of a result that draws no chart. */
export const chartRowsWords = (
  shown: Exclude<ShownChart, { status: "chart" }>,
): string =>
  shown.status === "unavailable"
    ? CHART_ROWS_LABELS.unavailable
    : shown.message;

/** Whether reading again may answer otherwise, so a button to do so helps. */
export const canRetry = (shown: ShownChart): boolean =>
  shown.status === "problem" &&
  (shown.problem === "failed" || shown.problem === "too-slow");

export interface HeldChart {
  readonly shown: ShownChart;
  /** The chart shown could not be read again: its rows may be old. */
  readonly old: boolean;
}

/**
 * What stands after a newer read: a chart stays when the read only failed; every answer about the
 * table or the rows replaces it.
 */
export function keepDrawn(
  before: HeldChart | null,
  next: ShownChart,
): HeldChart {
  return before?.shown.status === "chart" && canRetry(next)
    ? { shown: before.shown, old: true }
    : { shown: next, old: false };
}
