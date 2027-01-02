/**
 * DG-557: the placed charts of a text that waits for approval, drawn as the approval would
 * publish or show them (`approval-charts.ts`): the one read per opening, what stands in each
 * chart's place, and the line above the text with what is missing. Mount the hook under
 * `approvalChartsKey(source)`: another proposal, revision or state of it starts anew, so a late
 * answer has nothing left to land on.
 *
 * DG-593: a chart published with a request that reads a table has its rows read here too, as many
 * at once as the page's cards. Until all have answered the charts are still loading for the
 * approval, and a chart that is not drawn, or that the approval would refuse, is not shown.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Button, Text, cn } from "@elabs-ai/components-ui";
import type { MarkdownExtension } from "../documentation/documentation-markdown";
import { readChart } from "../spec/chart-source.mjs";
import {
  APPROVAL_CHART_LABELS as L,
  chartIdOf,
  chartPlaces,
  notLoaded,
  placedChartIds,
  withPart,
  type ApprovalCharts,
  type ChartPlace,
  type ChartsReport,
  type RowsPlace,
} from "./approval-charts";
import { rowsLines, rowsReadFailed, rowsShown } from "./approval-chart-rows";
import {
  CHART_ROWS_LABELS,
  gapWords,
  loadChartRows,
  loadSubmittedRows,
  readsTable,
  type ChartRowsResult,
} from "./charts/chart-rows";
import { ResolvedChartContext } from "./charts/chart-rows-view";
import { isManagedApiError } from "./client";
import { ConvertedChartsProvider } from "./converted-charts";
import type { EmbedEntry, EmbedRequest } from "./document-embeds";
import { InternalEmbed } from "./figures/internal-mark";
import type { ReviewProposal } from "./guards";
import { managedClient } from "./store";
import { withDeadline } from "./timed-loader";
import { CARD_CONCURRENCY, createLimiter } from "./use-managed-compiled";

export interface ProposalChartSource {
  kind: "proposal";
  proposalId: string;
  submittedRevisionId: string;
  /** The review as it is now; an answer belongs to no other state of it. */
  etag: string;
  /** False: out of date, so the answer is of a merged text and its order is not this one's. */
  sameText: boolean;
  onShown: (report: ChartsReport) => void;
}

export type ApprovalChartSource =
  | ProposalChartSource
  | { kind: "folder"; publicationId: string; documentId: string };

/** The source of a proposal's submitted text, while it waits for a decision. */
export function useProposalChartSource(
  proposal:
    | Pick<
        ReviewProposal,
        "id" | "status" | "baseStatus" | "submittedRevisionId"
      >
    | null
    | undefined,
  etag: string | null | undefined,
  /** Told what the reader is shown; a stable function. */
  onShown: ((report: ChartsReport) => void) | undefined,
): ProposalChartSource | undefined {
  const waits = proposal?.status === "submitted";
  const proposalId = proposal?.id;
  const submittedRevisionId = proposal?.submittedRevisionId;
  const sameText = proposal?.baseStatus !== "stale";
  return useMemo(
    () =>
      waits && proposalId && submittedRevisionId && etag && onShown
        ? {
            kind: "proposal",
            proposalId,
            submittedRevisionId,
            etag,
            sameText,
            onShown,
          }
        : undefined,
    [waits, proposalId, submittedRevisionId, etag, sameText, onShown],
  );
}

export const approvalChartsKey = (
  source: ApprovalChartSource | undefined,
): string =>
  !source
    ? ""
    : source.kind === "proposal"
      ? `${source.proposalId}:${source.submittedRevisionId}:${source.etag}`
      : `${source.publicationId}:${source.documentId}`;

type State =
  /** `again`: what the reader pressed to get here; its button stays, busy. */
  | { status: "loading"; again: "retry" | "restart" | null }
  | { status: "failed" }
  /** 404: decided meanwhile, or not theirs to see. The review's own reload says what happened. */
  | { status: "refused" }
  | {
      status: "ready";
      answer: ApprovalCharts;
      more: "idle" | "loading" | "failed";
      restarted: boolean;
    };

/** The rows of one chart: `again` while the reader's retry is on its way. */
export interface HeldRows {
  result: ChartRowsResult | null;
  again: boolean;
}

export interface ApprovalChartsView {
  state: State;
  /** The rows of each place that shows them, by chart ID; absent while first loading. */
  rows: ReadonlyMap<string, HeldRows>;
  retryRows: (id: string) => void;
  /** What each placed chart shows, by chart ID. */
  places: ReadonlyMap<string, ChartPlace> | null;
  loadMore: () => void;
  retry: () => void;
}

const isGone = (error: unknown) =>
  isManagedApiError(error) && error.status === 404;

/** One part. Without an answer in time it has failed, so that no read holds Approve for good. */
function readCharts(
  source: ApprovalChartSource,
  from: number | undefined,
  signal: AbortSignal,
): Promise<ApprovalCharts> {
  return withDeadline(
    (request) =>
      source.kind === "proposal"
        ? managedClient().getProposalCharts(source.proposalId, from, request)
        : managedClient().getFolderPublicationItemCharts(
            source.publicationId,
            source.documentId,
            from,
            request,
          ),
    { signal },
  );
}

/** The row reads of all places: its own queue, so nothing without a deadline stands before it. */
const rowReads = createLimiter(CARD_CONCURRENCY);

/** `documentId` null: the chart the request itself submits, asked by the request alone. */
type RowsTarget = Pick<RowsPlace, "yaml"> & { documentId: string | null };

/** The rows of `targets` (a key and what to read), each read once and again only when asked. */
function useRequestRows(
  proposalId: string | null,
  targets: readonly (readonly [string, RowsTarget])[],
) {
  const [held, setHeld] = useState<ReadonlyMap<string, HeldRows>>(new Map());
  const reads = useRef(new Map<string, AbortController>());
  const wanted = useRef(targets);
  wanted.current = targets;
  const read = useMemo(
    () => (id: string, place: RowsTarget, asked: string) => {
      const abort = new AbortController();
      reads.current.set(id, abort);
      const { documentId, yaml: text } = place;
      const { signal } = abort;
      const settle = (result: ChartRowsResult) => {
        if (!signal.aborted)
          setHeld((before) =>
            new Map(before).set(id, { result, again: false }),
          );
      };
      rowReads
        .run(
          () =>
            documentId === null
              ? loadSubmittedRows({ proposalId: asked, text }, { signal })
              : loadChartRows(
                  { documentId, proposalId: asked, text },
                  { signal },
                ),
          signal,
        )
        // Whatever went wrong, the place offers to read again; only leaving ends a read silently.
        .then(settle, () =>
          settle({
            status: "problem",
            problem: "failed",
            message: CHART_ROWS_LABELS.failed,
          }),
        );
    },
    [],
  );
  const ids = targets.map(([id]) => id).join(" ");
  useEffect(() => {
    if (!proposalId) return;
    const here = new Set(ids.split(" "));
    // Gone from the answer (it is read again from the start): so are its rows.
    for (const [id, abort] of reads.current)
      if (!here.has(id)) {
        abort.abort();
        reads.current.delete(id);
        setHeld((before) => {
          const next = new Map(before);
          next.delete(id);
          return next;
        });
      }
    for (const [id, place] of wanted.current)
      if (!reads.current.has(id)) read(id, place, proposalId);
  }, [proposalId, ids, read]);
  useEffect(() => {
    const own = reads.current;
    return () => {
      for (const abort of own.values()) abort.abort();
      own.clear();
    };
  }, []);
  const retry = useCallback(
    (id: string) => {
      const place = wanted.current.find(([other]) => other === id)?.[1];
      if (!place || !proposalId) return;
      setHeld((before) =>
        new Map(before).set(id, {
          result: before.get(id)?.result ?? null,
          again: true,
        }),
      );
      read(id, place, proposalId);
    },
    [proposalId, read],
  );
  return { rows: held, retry };
}

/**
 * Tells the approval what of the charts it has been shown, once `wanted`. Shown once the drawn
 * text was on screen with everything read, and then stays shown; taken back on leaving while it
 * still loads.
 */
function useShownReport(
  wanted: boolean,
  source: ApprovalChartSource | undefined,
  status: State["status"],
  reading: boolean,
  digest: string | null,
  notShown: number,
) {
  const latest = useRef(source);
  latest.current = source;
  const seen = useRef(false);
  useEffect(() => {
    const told = latest.current;
    if (!wanted || told?.kind !== "proposal") return;
    seen.current = status === "ready" && (reading || seen.current);
    if (status === "ready") {
      told.onShown(
        seen.current
          ? { status: "shown", digest, notShown }
          : { status: "unseen", digest: null, notShown: 0 },
      );
      return;
    }
    told.onShown({ status, digest: null, notShown: 0 });
    if (status !== "loading") return;
    return () => told.onShown({ status: "left", digest: null, notShown: 0 });
  }, [wanted, status, reading, digest, notShown]);
}

/**
 * The charts `stored` places outside `converted`, from `source`. Undefined without a source and
 * when the text places none: then nothing is asked. `reading`: the drawn text is on screen, not
 * its source; only then has the reader been shown the charts.
 */
export function useApprovalCharts(
  source: ApprovalChartSource | undefined,
  stored: string,
  converted: ReadonlyMap<string, string>,
  reading: boolean,
): ApprovalChartsView | undefined {
  const asks = source !== undefined;
  const ids = useMemo(
    () => (asks ? placedChartIds(stored, converted) : []),
    [asks, stored, converted],
  );
  const wanted = ids.length > 0;
  const [state, setState] = useState<State>({ status: "loading", again: null });
  const latest = useRef(source);
  latest.current = source;
  const controller = useRef<AbortController | null>(null);
  const actions = useMemo(() => {
    const start = (again: "retry" | "restart" | null) => {
      const reads = controller.current;
      const asked = latest.current;
      if (!reads || !asked) return;
      const { signal } = reads;
      setState({ status: "loading", again });
      readCharts(asked, undefined, signal).then(
        (answer) => {
          if (!signal.aborted)
            setState({
              status: "ready",
              answer,
              more: "idle",
              restarted: again === "restart",
            });
        },
        (error: unknown) => {
          if (!signal.aborted)
            setState({ status: isGone(error) ? "refused" : "failed" });
        },
      );
    };
    const more = (shown: ApprovalCharts) => {
      const reads = controller.current;
      const asked = latest.current;
      if (!reads || !asked || shown.next === null) return;
      const { signal } = reads;
      const ready = { status: "ready", restarted: false } as const;
      setState({ ...ready, answer: shown, more: "loading" });
      readCharts(asked, shown.next, signal).then(
        (part) => {
          if (signal.aborted) return;
          const answer = withPart(shown, part);
          // Another state of the charts: what was shown goes, and all is read from the start.
          if (!answer) start("restart");
          else setState({ ...ready, answer, more: "idle" });
        },
        (error: unknown) => {
          if (signal.aborted) return;
          setState(
            isGone(error)
              ? // What is shown stays; there is no more to ask for.
                { ...ready, answer: { ...shown, next: null }, more: "idle" }
              : { ...ready, answer: shown, more: "failed" },
          );
        },
      );
    };
    return { start, more };
  }, []);

  useEffect(() => {
    if (!wanted) return;
    const reads = new AbortController();
    controller.current = reads;
    actions.start(null);
    return () => {
      reads.abort();
      controller.current = null;
    };
  }, [wanted, actions]);

  const answer = state.status === "ready" ? state.answer : null;
  const sameText = source?.kind !== "proposal" || source.sameText;
  const proposalId = source?.kind === "proposal" ? source.proposalId : null;
  const places = useMemo(
    () =>
      answer ? chartPlaces(ids, answer, sameText, proposalId !== null) : null,
    [ids, answer, sameText, proposalId],
  );
  const targets = useMemo(
    () =>
      [...(places ?? [])].flatMap(([id, place]) =>
        "rows" in place ? [[id, place.rows] as const] : [],
      ),
    [places],
  );
  const { rows, retry: retryRows } = useRequestRows(proposalId, targets);

  // What the approval may send back (`shownAfter` decides). An answer is shown once the drawn
  // text was on screen with it, and stays shown when the reader turns to the source. DG-593: it
  // is the answer with the rows of its charts.
  const pending = targets.some(([id]) => {
    const held = rows.get(id);
    return !held?.result || held.again;
  });
  const digest = answer?.publishedChartsDigest ?? null;
  const notShown = answer
    ? notLoaded(answer) +
      targets.filter(([id]) => {
        const result = rows.get(id)?.result;
        return result && !rowsShown(result);
      }).length
    : 0;
  const status = state.status === "ready" && pending ? "loading" : state.status;
  useShownReport(wanted, latest.current, status, reading, digest, notShown);

  return useMemo(
    () =>
      wanted
        ? {
            state,
            places,
            rows,
            retryRows,
            loadMore: () => {
              if (state.status === "ready" && state.more !== "loading")
                actions.more(state.answer);
            },
            retry: () => {
              if (state.status === "failed") actions.start("retry");
            },
          }
        : undefined,
    [wanted, state, places, rows, retryRows, actions],
  );
}

const PlacesContext = createContext<ApprovalChartsView | undefined>(undefined);

/** Wraps the drawing of the text whose `structureExtension` went through `withApprovalCharts`. */
export const ApprovalChartsProvider = PlacesContext.Provider;

function placeOf(view: ApprovalChartsView, ref: string): ChartPlace {
  if (view.state.status === "loading") return { sentence: L.placeLoading };
  if (view.state.status === "failed") return { sentence: L.placeFailed };
  const id = chartIdOf(ref);
  return (id && view.places?.get(id)) || { sentence: L.noChart };
}

function ApprovalChartPlace({
  entry,
  request,
  children,
}: {
  entry: EmbedEntry;
  request: EmbedRequest;
  /** The embed as `structureExtension` draws it. */
  children: ReactNode;
}) {
  const view = useContext(PlacesContext);
  const place = view ? placeOf(view, request.ref) : null;
  const id = chartIdOf(request.ref);
  const rows = place && "rows" in place ? place.rows : null;
  const held = rows && id ? view?.rows.get(id) : undefined;
  const result = held?.result ?? null;
  const yaml =
    place && "yaml" in place
      ? place.yaml
      : rows && result?.status === "chart"
        ? rows.yaml
        : null;
  const chart = useMemo(
    () => (yaml === null ? null : new Map([[request.ref, yaml]])),
    [request.ref, yaml],
  );
  if (!place) return children;
  const framed = (shown: ReactNode) =>
    rows ? <RowsFrame>{shown}</RowsFrame> : shown;
  // Drawn from the answer's text alone, like a converted chart: nothing is asked for it.
  if (chart) {
    const drawn = (
      <ConvertedChartsProvider charts={chart}>
        {children}
      </ConvertedChartsProvider>
    );
    return framed(
      result?.status === "chart" ? (
        <DrawnRows result={result}>{drawn}</DrawnRows>
      ) : (
        drawn
      ),
    );
  }
  const sentence =
    "sentence" in place ? (
      <ChartSentence lines={[place.sentence]} />
    ) : (
      <RowsSentence
        held={held}
        onRetry={() => {
          if (id) view?.retryRows(id);
        }}
      />
    );
  return framed(
    entry.internal ? <InternalEmbed>{sentence}</InternalEmbed> : sentence,
  );
}

/**
 * Around one chart's rows, from loading to drawn. When "Try again" goes with the focus on it, the
 * focus stays here, not at the top of the page.
 */
function RowsFrame({ children }: { children: ReactNode }) {
  const group = useRef<HTMLDivElement>(null);
  const held = useRef(false);
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (held.current && (!active || active === document.body))
      group.current?.focus({ preventScroll: true });
    held.current = group.current?.querySelector("button") === active;
  });
  return (
    <div
      ref={group}
      role="group"
      aria-label={L.place}
      tabIndex={-1}
      data-slot="approval-chart-rows"
      className="focus-ring-inset min-w-0 rounded-sm"
    >
      {children}
    </div>
  );
}

/** A chart drawn from the rows that go out, with what they leave out and what readers will see. */
function DrawnRows({
  result,
  children,
}: {
  result: Extract<ChartRowsResult, { status: "chart" }>;
  children: ReactNode;
}) {
  const lines = [...gapLinesOf(result), ...rowsLines(result)];
  return (
    <ResolvedChartContext.Provider
      value={(draw) => (
        <div data-slot="chart-rows" className="flex min-w-0 flex-col gap-2">
          {draw(result.chart)}
          {lines.map((line, index) => (
            <p
              key={index}
              data-slot="approval-chart-rows-line"
              className="m-0 text-sm text-muted-foreground"
            >
              {line}
            </p>
          ))}
        </div>
      )}
    >
      {children}
    </ResolvedChartContext.Provider>
  );
}

/** In a chart's place: why none stands there, and the button to ask again. */
function ChartSentence({
  lines,
  busy,
  onRetry,
}: {
  lines: readonly string[];
  busy?: boolean;
  onRetry?: () => void;
}) {
  return (
    <div
      data-slot="approval-chart-place"
      className="flex flex-col items-start gap-1 rounded-md border border-border bg-muted px-3 py-2"
    >
      <div role="status" className="flex flex-col gap-1">
        {lines.map((line, index) => (
          <Text key={index} tone="muted">
            {line}
          </Text>
        ))}
      </div>
      {onRetry ? (
        <Button
          type="button"
          size="sm"
          variant="secondary"
          aria-busy={busy || undefined}
          onClick={() => {
            if (!busy) onRetry();
          }}
        >
          {L.retry}
        </Button>
      ) : null}
    </div>
  );
}

/** The sentence for rows that are on their way, did not come, or draw no chart. */
function RowsSentence({
  held,
  onRetry,
}: {
  held: HeldRows | undefined;
  onRetry: () => void;
}) {
  const result = held?.result ?? null;
  const failed = result !== null && rowsReadFailed(result);
  return (
    <ChartSentence
      lines={
        held?.again || !result
          ? [L.placeLoading]
          : failed
            ? [L.placeFailed]
            : rowsLines(result)
      }
      busy={held?.again}
      onRetry={failed ? onRetry : undefined}
    />
  );
}

/** The one chart of a chart's own request, among the rows read. */
const OWN = "submitted";

/**
 * DG-593: a chart's own request, which waits for approval. The returned function puts what the
 * reader is shown where `drawn`, the drawing of `text`, would stand; null outside such a request.
 * A chart that reads a table has the rows of this request read; `drawn` is never given a chart
 * without them.
 */
export function useOwnChartReview(
  source: ApprovalChartSource | undefined,
  text: string,
  reading: boolean,
  /** The drawing is on screen, its code loaded. */
  onScreen: boolean,
): ((drawn: ReactNode) => ReactNode) | null {
  const asked = source?.kind === "proposal" ? source : undefined;
  const table = useMemo(() => readsTable(text), [text]);
  const unreadable = useMemo(
    () => !table && !readChart(text).chart,
    [table, text],
  );
  const reads = table && asked !== undefined;
  const targets = useMemo(
    () =>
      reads
        ? [[OWN, { documentId: null, yaml: text }] as const]
        : ([] as const),
    [reads, text],
  );
  const { rows, retry } = useRequestRows(asked?.proposalId ?? null, targets);
  const held = rows.get(OWN);
  const result = held?.result ?? null;
  const pending = reads && (!result || Boolean(held?.again));
  const shown = table ? result !== null && rowsShown(result) : !unreadable;
  // A sentence in the chart's place needs none of the drawing's code.
  const draws = !table || result?.status === "chart";
  useShownReport(
    asked !== undefined,
    asked,
    pending ? "loading" : "ready",
    reading && (onScreen || !draws),
    null,
    shown ? 0 : 1,
  );
  if (!asked) return null;
  // An unreadable text is the drawing's own sentence and the text.
  return (drawn) => {
    if (!table) return drawn;
    return (
      <RowsFrame>
        {result?.status === "chart" ? (
          <DrawnRows result={result}>{drawn}</DrawnRows>
        ) : (
          <RowsSentence held={held} onRetry={() => retry(OWN)} />
        )}
      </RowsFrame>
    );
  };
}

/** What the drawing leaves out or empty, as readers are told under the published chart. */
function gapLinesOf(result: Extract<ChartRowsResult, { status: "chart" }>) {
  const lines = gapWords(result.gaps);
  if (result.omittedColumns.length)
    lines.push(
      lines.length
        ? CHART_ROWS_LABELS.alsoLeftOut
        : `${CHART_ROWS_LABELS.leftOut}.`,
    );
  return lines;
}

/** `extension` with each saved chart's place drawn from the approval's answer. */
export function withApprovalCharts(
  extension: MarkdownExtension,
  converted: ReadonlyMap<string, string>,
): MarkdownExtension {
  const draw = extension.nodes?.atlasEmbed;
  if (!draw) return extension;
  return {
    ...extension,
    nodes: {
      ...extension.nodes,
      atlasEmbed: (node, children, key) => {
        const { entry, request } = node as {
          entry?: EmbedEntry;
          request?: EmbedRequest;
        };
        const drawn = draw(node, children, key);
        return entry?.directive === "chart-asset" &&
          request &&
          !converted.has(request.ref) ? (
          <ApprovalChartPlace key={key} entry={entry} request={request}>
            {drawn}
          </ApprovalChartPlace>
        ) : (
          drawn
        );
      },
    },
  };
}

function statusText(state: State): string {
  switch (state.status) {
    case "loading":
      return state.again === "restart" ? L.restarting : L.loading;
    case "failed":
      return L.failed;
    case "refused":
      return "";
    case "ready": {
      if (state.more === "loading") return L.loading;
      const left = notLoaded(state.answer);
      return [
        state.more === "failed" ? L.moreFailed : "",
        state.restarted ? L.restarted : "",
        left > 0 ? L.remaining(left) : "",
      ]
        .filter(Boolean)
        .join(" ");
    }
  }
}

/** Above the text: what loads or is missing (announced once), and how to get it. */
export function ApprovalChartsStatus({
  view,
  className,
}: {
  view: ApprovalChartsView;
  /** Its margins, while there is something to see. */
  className?: string;
}) {
  const { state } = view;
  const group = useRef<HTMLDivElement>(null);
  const pressed = useRef(false);
  const text = statusText(state);
  const along = state.status === "ready" ? state.answer.alongCharts : 0;
  const busy =
    state.status === "loading" ||
    (state.status === "ready" && state.more === "loading");
  // The pressed button stays, busy, until its answer is there.
  const action =
    state.status === "failed" ||
    (state.status === "loading" && state.again === "retry")
      ? { label: L.retry, run: view.retry }
      : (state.status === "ready" && state.answer.next !== null) ||
          (state.status === "loading" && state.again === "restart")
        ? { label: L.more, run: view.loadMore }
        : null;
  const offered = action !== null;
  // Gone with the focus on it: the focus stays here, not at the top of the page.
  useLayoutEffect(() => {
    if (offered || !pressed.current) return;
    pressed.current = false;
    const active = document.activeElement;
    if (!active || active === document.body)
      group.current?.focus({ preventScroll: true });
  }, [offered]);
  return (
    <div
      ref={group}
      role="group"
      aria-label={L.region}
      tabIndex={-1}
      data-slot="approval-charts-status"
      className={
        text || along || offered
          ? cn(
              "focus-ring-inset flex flex-wrap items-center gap-x-3 gap-y-1 rounded-sm",
              className,
            )
          : "sr-only"
      }
    >
      <Text variant="meta" tone="muted" role="status">
        {text}
      </Text>
      {action ? (
        <Button
          type="button"
          size="sm"
          variant="secondary"
          aria-busy={busy || undefined}
          onClick={() => {
            pressed.current = true;
            action.run();
          }}
        >
          {action.label}
        </Button>
      ) : null}
      {along > 0 ? (
        <Text variant="meta" tone="muted" className="basis-full">
          {L.along(along)}
        </Text>
      ) : null}
    </div>
  );
}
