/**
 * DG-215: the compare review's body, split from its dialog (DG-214) so the Reviews modal shows
 * the same comparison inside a proposal's document row. `useCompareReview` loads the two versions
 * and keeps the open tab, the tile filter and the change J and K stepped to; `CompareReviewBody`
 * draws the header, the summary tiles, the three tabs and the stepping status. The host owns the
 * keys: the History dialog listens on its whole dialog, the Reviews modal on the expanded row.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Button,
  StatePanel,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@elabs-ai/components-ui";
import { prefersReducedMotion } from "../../motion";
import type { ProposalChartSource } from "../../managed/approval-charts-view";
import { isAbort } from "../../managed/client";
import { ConvertedSourceNote } from "../../managed/converted-charts";
import type { ManagedDocument, ManagedRevision } from "../../managed/guards";
import { managedClient } from "../../managed/store";
import { loaderErrorMessage, withDeadline } from "../../managed/timed-loader";
import type { ComparePair } from "./compare-link";
import type { ChangeKind, HistoryCompare } from "./compare-data";
import { opensOnText, stepChange, tileCounts } from "./compare-model";
import { CompareHeader } from "./compare-header";
import { StructuredTab } from "./structured-tab";
import { SummaryTiles } from "./summary-tiles";
import { TextTab } from "./text-tab";
import { VisualTab, type ObjectRestore } from "./visual-tab";

export const COMPARE_BODY_LABELS = {
  loading: "Comparing the two versions…",
  failed: "The versions could not be compared",
  retry: "Try again",
  tabs: "Views of the comparison",
  visual: "Visual",
  structured: "Structured",
  text: "Text",
  position: (index: number, total: number) => `Change ${index + 1} of ${total}`,
} as const;

export type CompareTabId = "visual" | "structured" | "text";

export type CompareLoaded = {
  compare: HistoryCompare;
  before: ManagedRevision;
  after: ManagedRevision;
};
export type CompareResultState =
  | { kind: "loading" }
  | { kind: "error"; message: string; cause: unknown }
  | ({ kind: "ready" } & CompareLoaded);

export interface CompareReviewState {
  result: CompareResultState;
  retry: () => void;
  tab: CompareTabId;
  setTab: (tab: CompareTabId) => void;
  filter: ChangeKind | null;
  setFilter: (filter: ChangeKind | null) => void;
  current: number;
  /** Step to the next (1) or previous (-1) change of the open tab. */
  step: (delta: 1 | -1) => void;
  /** Pick a change of the open tab by its index, without moving focus (DG-387). */
  select: (index: number) => void;
  /** The changes of the open tab, in reading order. */
  items: () => HTMLElement[];
  body: React.RefObject<HTMLDivElement | null>;
}

/**
 * Load `pair` of `documentId` while `active`, and keep the comparison's view state. A comparison
 * opens on its kind's first tab, or on `opensOn`, with no change picked.
 */
export function useCompareReview({
  documentId,
  kind,
  pair,
  active,
  opensOn,
}: {
  documentId: string;
  kind: string;
  pair: ComparePair | null;
  active: boolean;
  /** DG-557: another tab to open on than the kind's first. */
  opensOn?: CompareTabId;
}): CompareReviewState {
  const [result, setResult] = useState<CompareResultState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [tab, setTab] = useState<CompareTabId>(
    opensOn ?? (opensOnText(kind) ? "text" : "visual"),
  );
  const [filter, setFilter] = useState<ChangeKind | null>(null);
  const [current, setCurrent] = useState(-1);
  const body = useRef<HTMLDivElement>(null);
  const from = pair?.from;
  const to = pair?.to;

  // Opened again: the last opening's comparison is not drawn for a moment before it is read anew.
  const [wasActive, setWasActive] = useState(active);
  if (wasActive !== active) {
    setWasActive(active);
    if (active) setResult({ kind: "loading" });
  }

  useEffect(() => {
    if (!active || !from || !to) return;
    const controller = new AbortController();
    setResult({ kind: "loading" });
    const client = managedClient();
    // The three reads share one deadline: a comparison that is never answered fails in time.
    void withDeadline(
      (signal) =>
        Promise.all([
          client.historyCompare(documentId, from, to, signal),
          client.getRevision(documentId, from, signal),
          client.getRevision(documentId, to, signal),
        ]),
      { signal: controller.signal },
    ).then(
      ([compare, before, after]) => {
        if (!controller.signal.aborted)
          setResult({ kind: "ready", compare, before, after });
      },
      (error: unknown) => {
        if (controller.signal.aborted || isAbort(error)) return;
        setResult({
          kind: "error",
          message: loaderErrorMessage(error),
          cause: error,
        });
      },
    );
    return () => controller.abort();
  }, [active, documentId, from, to, attempt]);

  // A comparison opens on its first tab, with no change picked.
  useEffect(() => {
    if (!active) return;
    setTab(opensOn ?? (opensOnText(kind) ? "text" : "visual"));
    setFilter(null);
  }, [active, kind, opensOn]);
  // No change is picked on open, on a tab change or when the pair changes.
  useEffect(() => setCurrent(-1), [active, tab, from, to]);

  const items = useCallback(
    () =>
      Array.from(
        body.current?.querySelectorAll<HTMLElement>("[data-change-item]") ?? [],
      ),
    [],
  );
  const step = (delta: 1 | -1) => {
    const all = items();
    const next = stepChange(current, delta, all.length);
    if (next < 0) return;
    setCurrent(next);
    const target = all[next];
    target?.scrollIntoView({
      block: "center",
      inline: "nearest",
      behavior: prefersReducedMotion() ? "auto" : "smooth",
    });
    target?.focus({ preventScroll: true });
  };

  return {
    result,
    retry: () => setAttempt((n) => n + 1),
    tab,
    setTab,
    filter,
    setFilter,
    current,
    step,
    select: setCurrent,
    items,
    body,
  };
}

export function CompareReviewBody({
  state,
  document,
  pair,
  canRestore,
  busy,
  onSwap,
  onRestore,
  restoreObjects,
  approvalCharts,
}: {
  state: CompareReviewState;
  document: Pick<ManagedDocument, "id" | "kind" | "headRevisionId">;
  pair: ComparePair | null;
  canRestore: boolean;
  busy: boolean;
  onSwap: () => void;
  onRestore: (side: "left" | "right") => void;
  /** DG-541: a whiteboard's removed objects can be brought back one by one. */
  restoreObjects?: ObjectRestore;
  /** DG-557: a proposal under review; History's comparison has none. */
  approvalCharts?: ProposalChartSource;
}) {
  const { result, tab, setTab, filter, setFilter, current, items, body } =
    state;
  const ready = result.kind === "ready" ? result : null;
  const counts = ready ? tileCounts(ready.compare) : null;
  const markdown = document.kind === "doc";
  return (
    <div ref={body} className="flex min-w-0 flex-col gap-4">
      {result.kind === "loading" ? (
        <StatePanel
          kind="loading"
          titleAs="h3"
          title={COMPARE_BODY_LABELS.loading}
        />
      ) : result.kind === "error" ? (
        <StatePanel
          kind="error"
          titleAs="h3"
          title={COMPARE_BODY_LABELS.failed}
          description={result.message}
          actions={
            <Button onClick={state.retry}>{COMPARE_BODY_LABELS.retry}</Button>
          }
        />
      ) : ready && counts && pair ? (
        <>
          <CompareHeader
            before={ready.before}
            after={ready.after}
            headRevisionId={document.headRevisionId}
            canRestore={canRestore}
            busy={busy}
            onSwap={onSwap}
            onRestore={onRestore}
          />
          {ready.before.convertedCharts || ready.after.convertedCharts ? (
            <ConvertedSourceNote />
          ) : null}
          <SummaryTiles
            counts={counts}
            filter={filter}
            onFilter={(next) => {
              setFilter(next);
              if (next) setTab("structured");
            }}
          />
          <Tabs
            value={tab}
            onValueChange={(next) => setTab(next as CompareTabId)}
            className="flex min-w-0 flex-col gap-3"
          >
            <TabsList aria-label={COMPARE_BODY_LABELS.tabs}>
              <TabsTrigger value="visual">
                {COMPARE_BODY_LABELS.visual}
              </TabsTrigger>
              <TabsTrigger value="structured">
                {COMPARE_BODY_LABELS.structured}
              </TabsTrigger>
              <TabsTrigger value="text">{COMPARE_BODY_LABELS.text}</TabsTrigger>
            </TabsList>
            <TabsContent value="visual">
              <VisualTab
                documentId={document.id}
                kind={document.kind}
                before={ready.before}
                after={ready.after}
                marks={ready.compare.visual.marks}
                current={current}
                onCurrent={state.select}
                restoreObjects={restoreObjects}
                approvalCharts={approvalCharts}
              />
            </TabsContent>
            <TabsContent value="structured">
              <StructuredTab
                structured={ready.compare.structured}
                filter={filter}
                onFilter={setFilter}
                available={ready.compare.semanticStatus === "available"}
                truncated={ready.compare.structuredTruncated}
                current={current}
              />
            </TabsContent>
            <TabsContent value="text">
              <TextTab
                hunks={ready.compare.hunks}
                after={ready.after.yaml}
                truncated={ready.compare.hunksTruncated}
                markdown={markdown}
                current={current}
              />
            </TabsContent>
          </Tabs>
          <p role="status" className="sr-only">
            {current >= 0
              ? COMPARE_BODY_LABELS.position(current, items().length)
              : ""}
          </p>
        </>
      ) : null}
    </div>
  );
}
