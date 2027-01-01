/**
 * DG-557: the placed charts of a text that waits for approval, drawn as the approval would
 * publish or show them (`approval-charts.ts`): the one read per opening, what stands in each
 * chart's place, and the line above the text with what is missing. Mount the hook under
 * `approvalChartsKey(source)`: another proposal, revision or state of it starts anew, so a late
 * answer has nothing left to land on.
 */
import {
  createContext,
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
} from "./approval-charts";
import { isManagedApiError } from "./client";
import { ConvertedChartsProvider } from "./converted-charts";
import type { EmbedEntry, EmbedRequest } from "./document-embeds";
import { InternalEmbed } from "./figures/internal-mark";
import type { ReviewProposal } from "./guards";
import { managedClient } from "./store";
import { withDeadline } from "./timed-loader";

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

export interface ApprovalChartsView {
  state: State;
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

  // What the approval may send back (`shownAfter` decides). An answer is shown once the drawn
  // text was on screen with it, and stays shown when the reader turns to the source.
  const answer = state.status === "ready" ? state.answer : null;
  const digest = answer?.publishedChartsDigest ?? null;
  const notShown = answer ? notLoaded(answer) : 0;
  const { status } = state;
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

  const sameText = source?.kind !== "proposal" || source.sameText;
  const places = useMemo(
    () => (answer ? chartPlaces(ids, answer, sameText) : null),
    [ids, answer, sameText],
  );
  return useMemo(
    () =>
      wanted
        ? {
            state,
            places,
            loadMore: () => {
              if (state.status === "ready" && state.more !== "loading")
                actions.more(state.answer);
            },
            retry: () => {
              if (state.status === "failed") actions.start("retry");
            },
          }
        : undefined,
    [wanted, state, places, actions],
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
  const yaml = place && "yaml" in place ? place.yaml : null;
  const chart = useMemo(
    () => (yaml === null ? null : new Map([[request.ref, yaml]])),
    [request.ref, yaml],
  );
  if (!place) return children;
  // Drawn from the answer's text alone, like a converted chart: nothing is asked for it.
  if (chart)
    return (
      <ConvertedChartsProvider charts={chart}>
        {children}
      </ConvertedChartsProvider>
    );
  const sentence = (
    <Text
      tone="muted"
      data-slot="approval-chart-place"
      className="rounded-md border border-border bg-muted px-3 py-2"
    >
      {"sentence" in place ? place.sentence : null}
    </Text>
  );
  return entry.internal ? <InternalEmbed>{sentence}</InternalEmbed> : sentence;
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
