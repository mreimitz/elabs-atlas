/**
 * DG-215 — the selected review in the Reviews modal: the centre column (the proposal as a release
 * entry — title, status, destination, author and when, the note, what was decided, the summary
 * tiles, the audience line — and its documents as expandable rows whose body is the comparison)
 * and the right column (the threads on the proposal and the Decision block).
 *
 * A proposal's row compares the base publication's revision with the submitted one through the
 * History comparison (DG-214) when the target document holds both. When it cannot (a draft
 * submitted from another copy, a new document, an image, a refused read), the row shows the
 * review page's own body: the server's comparison of the frozen snapshots and the submitted and
 * published versions. A folder publication's rows open each document's exact snapshot.
 */
import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import { ChevronRight } from "lucide-react";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  StatePanel,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Text,
  cn,
  toast,
} from "@elabs-ai/components-ui";
import { PersonButton } from "../managed/person-card";
import {
  MEMBER_WORDS,
  memberVersions,
  packageLabel,
} from "../design/design-model";
import { stepForKey } from "../history/compare/compare-model";
import {
  COMPARE_BODY_LABELS,
  CompareReviewBody,
  useCompareReview,
} from "../history/compare/compare-review-body";
import { swapPair, type ComparePair } from "../history/compare/compare-link";
import {
  isAbort,
  isManagedApiError,
  managedErrorMessage,
} from "../managed/client";
import { FolderPublicationStatusBadge } from "../managed/folder-publication-rows";
import {
  FolderBatchProgress,
  useFolderBatches,
} from "../managed/folder-publish-progress";
import {
  FOLDER_REVIEW_LABELS,
  FOLDER_BATCH_LABELS,
  folderSubmittedText,
  type FolderPublication,
  type FolderPublicationItemSnapshot,
} from "../managed/folder-publications";
import {
  DOCUMENT_KINDS,
  type AssetViews,
  type DocumentKind,
  type PackageProposalMember,
  type ProposalMerge,
  type Publication,
  type Review,
} from "../managed/guards";
import {
  NO_SHOWN_CHARTS,
  shownAfter,
  type ChartsReport,
  type ShownCharts,
} from "../managed/approval-charts";
import {
  useProposalChartSource,
  type ApprovalChartSource,
} from "../managed/approval-charts-view";
import { ReconcileProposalButton } from "../managed/proposal-reconcile";
import { CombineProposalButton } from "../managed/whiteboard-combine/combine-dialog";
import { COMBINE_LABELS } from "../managed/whiteboard-combine/combine-labels";
import { UnfinishedSubmitWarning } from "../managed/proposals";
import { RevisionBody } from "../managed/revision-body";
import {
  REVIEW_LABELS,
  ReviewBody,
  StatusBadge,
  destinationText,
} from "../managed/reviews-view";
import { formatWhen } from "../managed/session";
import { managedClient, managedNavActions } from "../managed/store";
import { loaderErrorMessage, withDeadline } from "../managed/timed-loader";
import { KeepSideBySideContext } from "../managed/yaml-diff";
import { toHash } from "../routes/use-hash";
import { FolderDecisionBlock, ProposalDecisionBlock } from "./decision-block";
import {
  DESIGN_IMPACT_LABELS,
  DESIGN_PROPOSAL_KINDS,
  designApprovalGate,
  followerRoute,
  impactProgress,
} from "./design-impact-model";
import { DesignImpactSkeleton } from "./design-impact-skeleton";
import { DesignPublishedNotice } from "./design-published-notice";
import { ReviewTiles } from "./review-tiles";
import { useDesignImpact } from "./use-design-impact";
import { useDesignPreview } from "./use-design-preview";
import { ProposalThreads, type ThreadAnchorOption } from "./proposal-threads";
import { RedrawnText } from "./redrawn-text";
import { useProposalMerge, type MergeRead } from "./use-proposal-merge";
import {
  REDRAW_LABELS,
  REVIEWS_MODAL_LABELS,
  audienceText,
  diffLineCounts,
  lineCountText,
  proposalItemTag,
} from "./reviews-model";
import {
  OVER_THE_DIALOG,
  reviewsActions,
  type ReviewSelection,
} from "./reviews-store";

const DesignImpactReport = lazy(() => import("./design-impact-report"));
const DesignPreviewTab = lazy(() => import("./design-preview"));

/** The kinds whose threads anchor to an element (the server's element anchors). */
const ELEMENT_KINDS: readonly DocumentKind[] = [
  "diagram",
  "component",
  "catalog-entry",
];
/** The kinds the History comparison draws (an image's picture is not a diagram). */
const COMPARED_KINDS: readonly DocumentKind[] = [
  "diagram",
  "component",
  "catalog-entry",
  "doc",
];

type Loaded<T> =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | ({ kind: "ready"; etag: string; attempt: number } & T);

/** Read `load` once per `key` and `attempt`. */
function useTagged<T>(
  key: string,
  attempt: number,
  load: (signal: AbortSignal) => Promise<{ value: T; etag: string }>,
): Loaded<{ value: T }> {
  const [state, setState] = useState<Loaded<{ value: T }>>({
    kind: "loading",
  });
  useEffect(() => {
    const controller = new AbortController();
    setState({ kind: "loading" });
    load(controller.signal).then(
      ({ value, etag }) => {
        if (!controller.signal.aborted)
          setState({ kind: "ready", value, etag, attempt });
      },
      (error: unknown) => {
        if (controller.signal.aborted || isAbort(error)) return;
        setState({ kind: "error", message: loaderErrorMessage(error) });
      },
    );
    return () => controller.abort();
    // `load` is a fresh closure over `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt]);
  return state;
}

/** How much of the published notice has to show for its first line to be read. */
const NOTICE_FIRST_LINE = 40;

/** Room above the notice for its focus ring, which the pane would otherwise cut. */
const LANDING_RING_ROOM = 4;

/**
 * A decision answers at the top of the entry, in the status and the published notice, while the
 * reader pressed its button at the end. On a short screen the entry's reload leaves the loading
 * panel taller than the pane, and when the entry returns the browser holds the pane on the decision
 * column, at the end. So back to the top of whichever pane scrolls here (the entry's from 900 px,
 * the modal's body below that); and when even that leaves the notice under the fold, to the notice.
 *
 * The reload also removed what had focus, so it falls to the modal. It lands on the notice if there
 * is one and on the entry's heading if not, unless the person has already moved on during a slow
 * reload: then it stays with them.
 */
function landOnDecision(head: HTMLElement) {
  let pane = head.parentElement;
  while (pane && !/auto|scroll/.test(getComputedStyle(pane).overflowY))
    pane = pane.parentElement;
  const notice = head.querySelector<HTMLElement>(
    '[data-slot="design-impact-published"]',
  );
  if (pane) {
    pane.scrollTo({ top: 0 });
    if (notice) {
      const room = pane.getBoundingClientRect();
      const top = notice.getBoundingClientRect().top;
      if (top + NOTICE_FIRST_LINE > room.bottom)
        pane.scrollTo({ top: top - room.top - LANDING_RING_ROOM });
    }
  }
  const active = document.activeElement;
  // A column itself holds the focus after "Try again": the person has not moved on.
  const focusWasLost =
    !active ||
    active === document.body ||
    active.matches(
      '[role="dialog"], [data-slot="reviews-entry"], [data-slot="reviews-side"]',
    );
  if (focusWasLost)
    (notice ?? head.querySelector<HTMLElement>("h2"))?.focus({
      preventScroll: true,
    });
}

/**
 * Land once on the first read that follows a decision. A read is named by its attempt, because the
 * commit that asks for it still holds the last one as ready; and a later reload, a Retry among them,
 * has no decision to land on. A decided read that failed lands on the Retry that brings it back.
 */
function useDecisionLanding(state: Loaded<unknown>, attempt: number) {
  const entryHead = useRef<HTMLElement>(null);
  const decidedRead = useRef<number | null>(null);
  const loaded = state.kind === "ready" ? state.attempt : null;
  useLayoutEffect(() => {
    if (decidedRead.current === null || loaded === null) return;
    decidedRead.current = null;
    if (entryHead.current) landOnDecision(entryHead.current);
  }, [loaded]);
  return {
    entryHead,
    awaitDecidedRead: () => {
      decidedRead.current = attempt + 1;
    },
  };
}

/** The two columns of a review: the entry and the threads with the decision. */
function EntryColumns({
  entry,
  side,
  label,
  entryRef,
  sideRef,
}: {
  entry: ReactNode;
  side: ReactNode;
  label: string;
  /** A column that takes the focus when a "Try again" in it leaves with its panel. */
  entryRef?: Ref<HTMLDivElement>;
  sideRef?: Ref<HTMLElement>;
}) {
  return (
    <>
      <div
        data-slot="reviews-entry"
        ref={entryRef}
        tabIndex={entryRef ? -1 : undefined}
        aria-label={label}
        role="region"
        // A step into the gap at the start, given back as padding: room for a focus ring there.
        className="focus-ring-inset flex min-h-0 min-w-0 shrink-0 flex-col gap-4 @min-[50rem]/reviews:-ms-1 @min-[50rem]/reviews:overflow-y-auto @min-[50rem]/reviews:px-1"
      >
        {entry}
      </div>
      <aside
        data-slot="reviews-side"
        ref={sideRef}
        tabIndex={sideRef ? -1 : undefined}
        aria-label={REVIEWS_MODAL_LABELS.decision}
        className="focus-ring-inset flex min-h-0 min-w-0 shrink-0 flex-col gap-4 border-border @max-[50rem]/reviews:border-t @max-[50rem]/reviews:pt-3 @min-[50rem]/reviews:overflow-y-auto @min-[50rem]/reviews:border-s @min-[50rem]/reviews:ps-4"
      >
        {side}
      </aside>
    </>
  );
}

function Problem({
  title,
  message,
  retry,
  titleAs = "h2",
}: {
  titleAs?: "h2" | "h3" | "h4";
  title: string;
  message: string;
  /** Left out where a second try would be refused just the same. */
  retry?: () => void;
}) {
  return (
    <StatePanel
      kind="error"
      titleAs={titleAs}
      title={title}
      description={message}
      actions={
        retry ? (
          <Button onClick={retry}>{REVIEW_LABELS.retry}</Button>
        ) : undefined
      }
    />
  );
}

const answeredWith = (cause: unknown, ...statuses: number[]) =>
  isManagedApiError(cause) && statuses.includes(cause.status);
/**
 * There is no History comparison here: the target document does not hold both versions (a draft
 * submitted from another copy), or this person may not read them. The review's own comparison is
 * then the one there is, and nothing has failed.
 */
const comparisonAbsent = (cause: unknown) => answeredWith(cause, 403, 404);
/** It has failed, and the same request would fail again. */
const comparisonUnfit = (cause: unknown) => answeredWith(cause, 400, 422);

/** One document of a review: a chevron, its title, a tag, Open, and a body while expanded. */
function DocumentRow({
  title,
  tag,
  openHref,
  openLabel,
  expanded,
  onToggle,
  dataItem,
  dataAction,
  children,
  onKeyDown,
}: {
  title: ReactNode;
  tag: ReactNode;
  openHref: string | null;
  openLabel: string;
  expanded: boolean;
  onToggle: () => void;
  dataItem?: string;
  dataAction?: string;
  children: ReactNode;
  onKeyDown?: (event: React.KeyboardEvent<HTMLDivElement>) => void;
}) {
  const id = useId();
  return (
    <li
      data-folder-item={dataItem}
      data-action={dataAction}
      data-expanded={expanded ? "true" : "false"}
      className="flex min-w-0 flex-col rounded-md border border-border"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2 px-2 py-1.5">
        <Button
          size="icon"
          variant="ghost"
          aria-expanded={expanded}
          aria-controls={`${id}-body`}
          aria-label={openLabel}
          onClick={onToggle}
        >
          <ChevronRight
            aria-hidden="true"
            className={cn(
              "transition-transform motion-reduce:transition-none",
              expanded && "rotate-90",
            )}
          />
        </Button>
        <span className="min-w-0 flex-1 truncate font-medium">{title}</span>
        {tag}
        {openHref ? (
          <Button asChild size="sm" variant="ghost">
            <a href={openHref}>{REVIEWS_MODAL_LABELS.open}</a>
          </Button>
        ) : null}
      </div>
      {expanded ? (
        <div
          id={`${id}-body`}
          className="flex min-w-0 flex-col border-t border-border p-3"
          onKeyDown={onKeyDown}
        >
          {children}
        </div>
      ) : null}
    </li>
  );
}

/**
 * DG-547: the designs a theme package proposal changes, one row each. A design that was never
 * published (DG-548) is still its author's private draft, so only its author may open it.
 * DG-326: a row names its design by its document's title, as the Design area does; a changed
 * design's versions already say it changed, so only an added or removed one carries a badge.
 */
export function PackageMembers({
  members,
  isAuthor,
}: {
  members: readonly PackageProposalMember[];
  /** Whether the person looking is the proposal's author. */
  isAuthor: boolean;
}) {
  if (!members.length) return null;
  return (
    <section
      className="flex min-w-0 flex-col gap-2"
      data-slot="reviews-package-members"
    >
      <h3 className="text-meta font-medium">
        {REVIEWS_MODAL_LABELS.designsInPackage(members.length)}
      </h3>
      <ul className="flex flex-col divide-y divide-border">
        {members.map((member) => {
          const title = packageLabel({
            name: member.name,
            label: member.title,
          });
          const versions = memberVersions(
            member.currentVersion,
            member.proposedVersion,
          );
          return (
            <li
              key={`${member.kind}:${member.name}`}
              data-package-member={`${member.kind}:${member.name}`}
              data-package-change={member.change}
              className="flex min-w-0 items-center gap-2 py-1.5"
            >
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="min-w-0 break-words font-medium">{title}</span>
                <Text as="span" variant="meta" tone="muted">
                  {[
                    MEMBER_WORDS.kind[member.kind],
                    ...(versions ? [versions] : []),
                  ].join(" · ")}
                </Text>
              </span>
              {member.change === "changed" ? null : (
                <Badge variant="secondary" className="shrink-0">
                  {MEMBER_WORDS.change[member.change]}
                </Badge>
              )}
              {isAuthor || member.expectedPublicationId !== null ? (
                <Button asChild size="sm" variant="ghost" className="shrink-0">
                  <a
                    href={toHash(followerRoute(member.kind, member.documentId))}
                    aria-label={REVIEWS_MODAL_LABELS.openDocument(title)}
                  >
                    {REVIEWS_MODAL_LABELS.open}
                  </a>
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// ── Proposal ───────────────────────────────────────────────────────────────────────────

/** The base publication and the target document's views, for the row's pair and the audience. */
function useAudience(review: Review | null) {
  const publicationId = review?.proposal.expectedPublicationId ?? null;
  const documentId = review?.proposal.targetDocumentId ?? null;
  const [publication, setPublication] = useState<Publication | null>(null);
  const [views, setViews] = useState<AssetViews | null>(null);
  // Of which publication the read has ended: another proposal's counts as not yet read.
  const [settledFor, setSettledFor] = useState<string | null>(null);
  const [failure, setFailure] = useState<{
    message: string;
    cause: unknown;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    setPublication(null);
    setSettledFor(null);
    setFailure(null);
    if (!publicationId) return;
    const controller = new AbortController();
    const client = managedClient();
    // The row waits for this one: without an answer in time it has failed.
    withDeadline((signal) => client.getPublication(publicationId, signal), {
      signal: controller.signal,
    }).then(
      (value) => {
        if (controller.signal.aborted) return;
        setPublication(value);
        setSettledFor(publicationId);
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setFailure({ message: loaderErrorMessage(error), cause: error });
        setSettledFor(publicationId);
      },
    );
    return () => controller.abort();
  }, [publicationId, attempt]);
  useEffect(() => {
    setViews(null);
    if (!publicationId) return;
    const controller = new AbortController();
    const client = managedClient();
    // The audience line hides when the views cannot be read.
    if (documentId)
      client.getDocumentViews(documentId, { signal: controller.signal }).then(
        (value) => {
          if (!controller.signal.aborted) setViews(value);
        },
        () => undefined,
      );
    return () => controller.abort();
  }, [publicationId, documentId]);
  return {
    publication,
    views,
    settled: settledFor === publicationId,
    failure,
    retry: () => setAttempt((n) => n + 1),
  };
}

function ProposalEntry({
  id,
  subjectId,
}: {
  id: string;
  subjectId: string | null;
}) {
  const [attempt, setAttempt] = useState(0);
  // DG-610: without an answer in time it has failed, with "Try again".
  const loaded = useTagged(id, attempt, (signal) =>
    withDeadline((request) => managedClient().getReview(id, request), {
      signal,
    }),
  );
  // DG-610: the same review read again without leaving the page, so a typed note stays.
  const [fresh, setFresh] = useState<{
    of: object;
    value: Review;
    etag: string;
  } | null>(null);
  const state = useMemo(
    () =>
      loaded.kind === "ready" && fresh?.of === loaded
        ? { ...loaded, value: fresh.value, etag: fresh.etag }
        : loaded,
    [loaded, fresh],
  );
  // What a late answer is checked against.
  const onScreen = useRef<object | null>(loaded);
  useLayoutEffect(() => {
    onScreen.current = loaded;
  }, [loaded]);
  const refusedHere = useRef<string | null>(null);
  // Only the newest of these reads counts, and none once the person has left the proposal.
  const rereading = useRef<AbortController | null>(null);
  useEffect(() => () => rereading.current?.abort(), [id]);
  // Of which load that read has no answer: still waiting (`null`), or why it failed. A later
  // load of the review answers for it.
  const [unread, setUnread] = useState<{
    of: object;
    message: string | null;
  } | null>(null);
  const notReread = unread?.of === loaded ? unread : null;
  const review = state.kind === "ready" ? state.value : null;
  const {
    publication,
    views,
    settled,
    failure: unreadBase,
    retry: rereadBase,
  } = useAudience(review);
  const [openThreads, setOpenThreads] = useState<number | null>(null);
  const [expanded, setExpanded] = useState(true);
  const [swapped, setSwapped] = useState(false);
  const [tab, setTab] = useState("changes");
  const [reportOpened, setReportOpened] = useState(false);
  const [previewOpened, setPreviewOpened] = useState(false);
  const [published, setPublished] = useState<Publication | null>(null);
  const impactTab = useRef<HTMLButtonElement>(null);
  const [note, setNote] = useState("");
  // DG-557: what was last shown of the submitted text's charts, and of which proposal. It outlives
  // tabs, Swap, Reload and a new state of the review (`shownAfter`).
  const [shownCharts, setShownCharts] = useState<{
    proposalId: string;
    shown: ShownCharts;
  } | null>(null);
  // Refused because something changed since they looked: the reload opens where they looked.
  const [lookAgain, setLookAgain] = useState(false);
  // DG-610: the charts can change without a new state of the review; each look reads them anew.
  const [look, setLook] = useState(0);
  const reviewEtag = state.kind === "ready" ? state.etag : null;
  const shownProposalId = review?.proposal.id ?? null;
  const onShownCharts = useCallback(
    (report: ChartsReport) => {
      if (shownProposalId === null) return;
      setShownCharts((held) => ({
        proposalId: shownProposalId,
        shown: shownAfter(
          held?.proposalId === shownProposalId ? held.shown : NO_SHOWN_CHARTS,
          report,
        ),
      }));
    },
    [shownProposalId],
  );
  const { entryHead, awaitDecidedRead } = useDecisionLanding(state, attempt);
  useEffect(() => {
    setExpanded(true);
    setSwapped(false);
    setOpenThreads(null);
    setTab("changes");
    setReportOpened(false);
    setPreviewOpened(false);
    setPublished(null);
    setNote("");
    setShownCharts(null);
    setLookAgain(false);
    setRetried(false);
    setClashedDigest(null);
    setComparingAgain(false);
  }, [id]);

  const proposal = review?.proposal ?? null;
  const targetId = proposal?.targetDocumentId ?? null;
  // DG-610: only a waiting proposal with a redraw publishes another text than its own.
  const [mergeAttempt, setMergeAttempt] = useState(0);
  const merge = useProposalMerge(
    proposal?.status === "submitted" && proposal.redrawDesign ? id : null,
    mergeAttempt,
  );
  const mergedStale =
    merge?.status === "ready" &&
    merge.merge.status === "merged" &&
    merge.merge.publishedTextDigest !== null;
  // The merged text an approval was refused for because it cannot be merged. The merge read is
  // advisory and may go on calling it merged.
  const [clashedDigest, setClashedDigest] = useState<string | null>(null);
  const mergedClashes =
    mergedStale && clashedDigest === merge.merge.publishedTextDigest;
  const rereadMerge = () => setMergeAttempt((n) => n + 1);
  // "Try again" on the comparison: the review's own one stays while it is read.
  const [comparingAgain, setComparingAgain] = useState(false);
  // What would publish is read anew with the review, never shown from before the reload.
  const reload = () => {
    setAttempt((n) => n + 1);
    setClashedDigest(null);
    setComparingAgain(false);
    rereadMerge();
  };
  // "Try again" leaves with its panel: the section it stood in takes the focus.
  const [retried, setRetried] = useState(false);
  const retryMerge = () => {
    setRetried(true);
    rereadMerge();
  };
  // A decision changes this entry and the row beside it: both are read again.
  const decided = () => {
    awaitDecidedRead();
    reload();
    reviewsActions.refresh();
  };
  const rereadReview = async () => {
    rereading.current?.abort();
    const controller = new AbortController();
    rereading.current = controller;
    const of = onScreen.current;
    if (of) setUnread({ of, message: null });
    let read: { value: Review; etag: string };
    try {
      // In time as well: an orphaned merge holds Approve until this has settled.
      read = await withDeadline(
        (signal) => managedClient().getReview(id, signal),
        { signal: controller.signal },
      );
    } catch (error) {
      if (!controller.signal.aborted && of)
        setUnread({ of, message: loaderErrorMessage(error) });
      return;
    }
    if (controller.signal.aborted) return;
    if (of === null || onScreen.current !== of) return;
    setUnread(null);
    const { status } = read.value.proposal;
    if (status === "submitted") {
      setFresh({ of, value: read.value, etag: read.etag });
      return;
    }
    onScreen.current = null;
    if (refusedHere.current === id)
      toast.info(
        status === "withdrawn"
          ? REDRAW_LABELS.withdrawn
          : status === "changes-requested"
            ? REDRAW_LABELS.changesRequested
            : REDRAW_LABELS.alreadyDecided,
        OVER_THE_DIALOG,
      );
    setShownCharts(null);
    setLookAgain(false);
    decided();
  };
  // "Try again" leaves with its panel: the column it stood in takes the focus.
  const entryColumn = useRef<HTMLDivElement>(null);
  const sideColumn = useRef<HTMLElement>(null);
  const retryRead = () => {
    entryColumn.current?.focus({ preventScroll: true });
    setAttempt((n) => n + 1);
  };
  const retryReread = () => {
    sideColumn.current?.focus({ preventScroll: true });
    void rereadReview();
  };
  // A merge without a redraw says the proposal no longer waits: the review tells what happened.
  const orphan =
    merge?.status === "ready" && !merge.merge.redraw ? merge.merge : null;
  const [checked, setChecked] = useState<ProposalMerge | null>(null);
  useEffect(() => {
    if (orphan) void rereadReview().then(() => setChecked(orphan));
    // Once per such answer; `rereadReview` is a fresh closure over `id`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orphan]);
  const read: MergeRead | null = !orphan
    ? merge
    : checked === orphan
      ? { status: "failed", message: "" }
      : { status: "loading" };
  const kind = proposal?.kind ?? "diagram";
  // A design proposal that waits carries the impact report (DG-326). A decided one has none: the
  // report is worked out against what is live now, not what was live when it was decided.
  const previewable =
    proposal !== null &&
    proposal.status === "submitted" &&
    DESIGN_PROPOSAL_KINDS.includes(kind);
  // A new design changes nothing that exists: it has a preview (DG-552) and no impact report.
  const waitingDesign = previewable && targetId !== null;
  const impact = useDesignImpact(waitingDesign ? id : null);
  const preview = useDesignPreview(previewable && previewOpened ? id : null);
  // Approve waits until the report has loaded and been opened, not merely until it was fetched.
  useEffect(() => {
    if (tab === "impact" && impact.load.status === "ready")
      setReportOpened(true);
  }, [tab, impact.load.status]);
  const basePair = useMemo<ComparePair | null>(
    () =>
      publication && proposal
        ? { from: publication.revisionId, to: proposal.submittedRevisionId }
        : null,
    [publication, proposal],
  );
  const pair = basePair && swapped ? swapPair(basePair) : basePair;
  // Until the base is read, neither comparison is shown: the other would only flash.
  const comparable = targetId !== null && COMPARED_KINDS.includes(kind);
  // Nothing is missing for a kind the History comparison does not draw.
  const baseFailure = comparable ? unreadBase : null;
  const baseWaits = comparable && !settled && !comparingAgain;
  const compared = comparable && basePair !== null;
  const compare = useCompareReview({
    documentId: targetId ?? "",
    kind,
    pair,
    active: compared && expanded,
    opensOn: lookAgain ? "visual" : undefined,
  });
  const approvalCharts = useProposalChartSource(
    proposal,
    reviewEtag,
    onShownCharts,
  );
  // The History comparison could not be read here: show the review's own comparison.
  const comparedKind = compare.result.kind;
  useEffect(() => {
    if (comparedKind !== "loading") setComparingAgain(false);
  }, [comparedKind]);
  const fallback =
    !compared ||
    comparedKind === "error" ||
    (comparingAgain && comparedKind === "loading");
  const uncompared =
    baseFailure ?? (compare.result.kind === "error" ? compare.result : null);
  const comparisonRow = useRef<HTMLDivElement>(null);
  // The two comparisons change places: a focus inside the one that leaves goes to their row.
  const focusInRow =
    comparisonRow.current?.contains(document.activeElement) ?? false;
  useLayoutEffect(() => {
    const row = comparisonRow.current;
    if (focusInRow && row && !row.contains(document.activeElement))
      row.focus({ preventScroll: true });
    // Only for the change of places, with the focus as it was just before it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fallback]);
  const compareAgain = () => {
    setComparingAgain(true);
    // The button leaves with its panel; the row stays whatever the answer is.
    comparisonRow.current?.focus({ preventScroll: true });
    if (baseFailure) rereadBase();
    else compare.retry();
  };
  const anchors = useMemo<ThreadAnchorOption[] | null>(() => {
    if (!targetId || !ELEMENT_KINDS.includes(kind)) return null;
    if (compare.result.kind !== "ready" || fallback) return null;
    const seen = new Set<string>();
    const options: ThreadAnchorOption[] = [];
    for (const entry of compare.result.compare.structured) {
      if (!entry.id || entry.change === "removed" || seen.has(entry.id))
        continue;
      seen.add(entry.id);
      options.push({
        elementId: entry.id,
        label: entry.label || entry.name || entry.id,
      });
    }
    return options;
  }, [compare.result, fallback, kind, targetId]);

  if (state.kind === "loading")
    return (
      <EntryColumns
        entryRef={entryColumn}
        sideRef={sideColumn}
        label={REVIEW_LABELS.reviewLoading}
        entry={
          <StatePanel kind="loading" title={REVIEW_LABELS.reviewLoading} />
        }
        side={null}
      />
    );
  if (state.kind === "error" || !review || !proposal)
    return (
      <EntryColumns
        entryRef={entryColumn}
        sideRef={sideColumn}
        label={REVIEW_LABELS.reviewFailed}
        entry={
          <Problem
            title={REVIEW_LABELS.reviewFailed}
            message={state.kind === "error" ? state.message : ""}
            retry={retryRead}
          />
        }
        side={null}
      />
    );

  const { etag } = state;
  const charts =
    shownCharts?.proposalId === proposal.id ? shownCharts.shown : null;
  const open = proposal.status === "submitted";
  const stale = proposal.baseStatus === "stale";
  const isAuthor = proposal.author.id === subjectId;
  // A proposal into a Public folder (DG-128) publishes a new document: nothing to bring up to date.
  const toFolder = proposal.targetFolderId !== null;
  const destination = destinationText(proposal);
  // Changes requested stays open for its author, who may still bring it up to date.
  // A theme package never merges: a stale one needs a new package draft (DG-547).
  const isPackage = kind === "design-package";
  const members = proposal.packageMembers ?? [];
  const reconcilable =
    !toFolder &&
    !isPackage &&
    stale &&
    isAuthor &&
    (proposal.status === "submitted" ||
      proposal.status === "changes-requested");
  const lines = diffLineCounts(review.comparison.exactYamlDiff);
  const changed = lines.added + lines.removed > 0 ? 1 : 0;
  const counted = members.length
    ? {
        value: members.length,
        label: REVIEWS_MODAL_LABELS.designsChanged(members.length),
      }
    : { value: changed, label: REVIEWS_MODAL_LABELS.documentsChanged(changed) };
  const viewed =
    publication && views
      ? views.byPublication.find(
          (entry) => entry.publicationId === publication.id,
        )
      : undefined;
  const openHref = proposal.createdDocumentId
    ? toHash({
        kind: "managed",
        view: "document",
        id: proposal.createdDocumentId,
      })
    : targetId
      ? toHash(followerRoute(kind, targetId))
      : null;

  const ownComparison = (
    <div className="flex h-[36rem] min-h-0 min-w-0 flex-col">
      <KeepSideBySideContext.Provider value={true}>
        <ReviewBody
          review={review}
          etag={etag}
          onShownCharts={onShownCharts}
          initialTab={lookAgain ? "submitted" : "changes"}
        />
      </KeepSideBySideContext.Provider>
    </div>
  );
  const documents = (
    <section className="flex min-w-0 flex-col gap-2">
      <h3 className="text-meta font-medium">
        {isPackage
          ? REVIEWS_MODAL_LABELS.packageFile
          : REVIEWS_MODAL_LABELS.documentsInProposal(1)}
      </h3>
      <ul className="flex flex-col gap-2">
        <DocumentRow
          key={look}
          title={proposal.submittedTitle}
          tag={
            <Badge variant="secondary" data-slot="proposal-item-tag">
              {proposalItemTag(proposal, changed > 0)}
            </Badge>
          }
          openHref={openHref}
          openLabel={REVIEWS_MODAL_LABELS.toggleDocument(
            proposal.submittedTitle,
          )}
          expanded={expanded}
          onToggle={() => setExpanded((value) => !value)}
          onKeyDown={(event) => {
            if (fallback) return;
            const delta = stepForKey(event);
            if (delta === null || event.defaultPrevented) return;
            event.preventDefault();
            compare.step(delta);
          }}
        >
          {baseWaits ? (
            <StatePanel
              kind="loading"
              titleAs="h3"
              title={COMPARE_BODY_LABELS.loading}
            />
          ) : !targetId ||
            !comparable ||
            !(compared || baseFailure || comparingAgain) ? (
            ownComparison
          ) : (
            <div
              ref={comparisonRow}
              role="group"
              aria-label={REVIEWS_MODAL_LABELS.comparison}
              tabIndex={-1}
              className="focus-ring-inset flex min-w-0 flex-col gap-3 rounded-sm"
            >
              {fallback ? (
                <>
                  {!uncompared ? (
                    <StatePanel
                      kind="loading"
                      titleAs="h4"
                      title={COMPARE_BODY_LABELS.loading}
                    />
                  ) : !comparisonAbsent(uncompared.cause) ? (
                    <Problem
                      titleAs="h4"
                      title={REVIEWS_MODAL_LABELS.comparisonFailed}
                      message={uncompared.message}
                      retry={
                        comparisonUnfit(uncompared.cause)
                          ? undefined
                          : compareAgain
                      }
                    />
                  ) : null}
                  {ownComparison}
                </>
              ) : (
                <CompareReviewBody
                  state={compare}
                  document={{ id: targetId, kind, headRevisionId: "" }}
                  pair={pair}
                  canRestore={false}
                  busy={false}
                  onSwap={() => setSwapped((value) => !value)}
                  onRestore={() => undefined}
                  approvalCharts={approvalCharts}
                />
              )}
            </div>
          )}
        </DocumentRow>
      </ul>
    </section>
  );

  const tiles = (
    <ReviewTiles
      label={REVIEWS_MODAL_LABELS.tiles}
      tiles={[
        {
          slot: "reviews-tile-changed",
          value: String(counted.value),
          label: counted.label,
        },
        // A package proposal names only the designs it changes.
        ...(isPackage
          ? []
          : [
              {
                slot: "reviews-tile-unchanged",
                value: String(1 - changed),
                label: REVIEWS_MODAL_LABELS.unchanged,
              },
            ]),
        {
          slot: "reviews-tile-threads",
          value: openThreads === null ? "…" : String(openThreads),
          label: REVIEWS_MODAL_LABELS.openThreads(openThreads ?? 0),
        },
        {
          slot: "reviews-tile-lines",
          value: lineCountText(lines),
          label: REVIEWS_MODAL_LABELS.lines,
        },
      ]}
    />
  );
  const entry = (
    <div
      data-slot="managed-review"
      data-proposal={proposal.id}
      data-status={proposal.status}
      className="flex min-w-0 flex-col gap-4"
    >
      <header ref={entryHead} className="flex flex-col gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2
            tabIndex={-1}
            className="focus-ring-inset -mx-1 min-w-0 truncate rounded-sm px-1 text-title"
            title={proposal.submittedTitle}
          >
            {proposal.submittedTitle}
          </h2>
          <StatusBadge status={proposal.status} />
          {open && stale ? (
            <Badge variant="warning">{REVIEW_LABELS.stale}</Badge>
          ) : null}
        </div>
        {open && review.unfinished?.length ? (
          // Before any click, the reviewer sees what an approval would refuse (N8).
          <UnfinishedSubmitWarning
            sentences={review.unfinished}
            slot="reviews-unfinished"
          />
        ) : null}
        {destination ? (
          <Text
            variant="meta"
            data-slot="managed-review-destination"
            className="break-words"
          >
            {proposal.createdDocumentId ? (
              <a
                href={toHash({
                  kind: "managed",
                  view: "document",
                  id: proposal.createdDocumentId,
                })}
                title={REVIEW_LABELS.openCreated}
                className="rounded-sm underline underline-offset-2 focus-ring"
              >
                {destination}
              </a>
            ) : (
              destination
            )}
          </Text>
        ) : null}
        <div className="flex min-w-0 items-center gap-2">
          <PersonButton
            person={{
              subjectId: proposal.author.id,
              name: proposal.author.displayName,
            }}
            size="md"
            place="other"
            line={REVIEW_LABELS.submittedCard(formatWhen(proposal.createdAt))}
          />
          <Text variant="meta" tone="muted">
            {REVIEW_LABELS.submittedBy(
              proposal.author.displayName,
              formatWhen(proposal.createdAt),
            )}
          </Text>
        </div>
        <Text className="break-words">
          {proposal.summary || REVIEW_LABELS.noSummary}
        </Text>
        {proposal.earlierProposalIds?.length ? (
          <Text
            variant="meta"
            tone="muted"
            data-slot="reviews-earlier-proposals"
          >
            {COMBINE_LABELS.earlier(proposal.earlierProposalIds.length)}:{" "}
            {proposal.earlierProposalIds.map((earlierId, index) => (
              <span key={earlierId}>
                {index > 0 ? ", " : null}
                <a
                  href={toHash({
                    kind: "managed",
                    view: "review",
                    id: earlierId,
                  })}
                  className="rounded-sm underline underline-offset-2 focus-ring"
                >
                  {COMBINE_LABELS.earlierLink(index + 1)}
                </a>
              </span>
            ))}
          </Text>
        ) : null}
        {proposal.decisionActor && proposal.decisionAt ? (
          <div className="flex min-w-0 items-center gap-2">
            <PersonButton
              person={{
                subjectId: proposal.decisionActor.id,
                name: proposal.decisionActor.displayName,
              }}
              size="md"
              place="other"
              line={REVIEW_LABELS.decidedCard(
                REVIEW_LABELS.status[proposal.status],
                formatWhen(proposal.decisionAt),
              )}
            />
            <Text
              variant="meta"
              tone="muted"
              className="min-w-0 break-words"
              data-slot="reviews-decided"
            >
              {REVIEW_LABELS.decidedBy(
                REVIEW_LABELS.status[proposal.status],
                proposal.decisionActor.displayName,
                formatWhen(proposal.decisionAt),
              )}
              {proposal.decisionComment
                ? `: “${proposal.decisionComment}”`
                : ""}
            </Text>
          </div>
        ) : null}
        {(open && stale) || reconcilable ? (
          <Alert variant="warning">
            <AlertTitle>
              {toFolder
                ? REVIEW_LABELS.folderStaleTitle
                : REVIEW_LABELS.staleTitle}
            </AlertTitle>
            <AlertDescription>
              {toFolder
                ? REVIEW_LABELS.folderStaleBody
                : // A refused merge promises nothing; why stands once, beside Approve.
                  mergedStale && !mergedClashes
                  ? REDRAW_LABELS.mergedStaleBody
                  : isPackage
                    ? REVIEW_LABELS.packageStaleBody
                    : REVIEW_LABELS.staleBody}
            </AlertDescription>
            {reconcilable ? (
              <div className="mt-2">
                {kind === "whiteboard" ? (
                  <CombineProposalButton
                    proposal={proposal}
                    etag={etag}
                    onCombined={() => {
                      reload();
                      reviewsActions.refresh();
                    }}
                  />
                ) : (
                  <ReconcileProposalButton proposal={proposal} etag={etag} />
                )}
              </div>
            ) : null}
          </Alert>
        ) : null}
        {published?.designMigrationReport ? (
          <DesignPublishedNotice report={published.designMigrationReport} />
        ) : null}
      </header>
      {previewable ? null : tiles}
      {/* An orphaned merge whose review could not be read again: one "Try again", the review's. */}
      {read && !(orphan && checked === orphan && notReread) ? (
        <RedrawnText
          read={read}
          retried={retried}
          problem={
            read.status === "failed" ? (
              <Problem
                titleAs="h4"
                title={REDRAW_LABELS.failed}
                message={read.message}
                retry={retryMerge}
              />
            ) : null
          }
        />
      ) : null}
      {DESIGN_PROPOSAL_KINDS.includes(kind) ? null : publication &&
        viewed !== undefined &&
        views ? (
        <Text variant="meta" tone="muted" data-slot="reviews-audience">
          {audienceText(publication.number, viewed.count, views.uniqueViewers)}
        </Text>
      ) : publication && views ? (
        <Text variant="meta" tone="muted" data-slot="reviews-audience">
          {audienceText(publication.number, 0, views.uniqueViewers)}
        </Text>
      ) : null}
      {previewable ? (
        <Tabs
          value={tab}
          onValueChange={(next) => {
            setTab(next);
            if (next === "preview") setPreviewOpened(true);
          }}
          className="min-w-0"
        >
          <TabsList aria-label={DESIGN_IMPACT_LABELS.tabs}>
            <TabsTrigger value="changes">
              {DESIGN_IMPACT_LABELS.changesTab}
            </TabsTrigger>
            <TabsTrigger value="preview" data-slot="design-preview-tab">
              {DESIGN_IMPACT_LABELS.previewTab}
            </TabsTrigger>
            {waitingDesign ? (
              <TabsTrigger
                ref={impactTab}
                value="impact"
                data-slot="design-impact-tab"
              >
                {DESIGN_IMPACT_LABELS.tab}
              </TabsTrigger>
            ) : null}
          </TabsList>
          <TabsContent value="changes" className="flex min-w-0 flex-col gap-4">
            {tiles}
            <PackageMembers members={members} isAuthor={isAuthor} />
            {documents}
          </TabsContent>
          <TabsContent value="preview" className="min-w-0">
            <Suspense fallback={<DesignImpactSkeleton />}>
              <DesignPreviewTab load={preview.load} onRetry={preview.retry} />
            </Suspense>
          </TabsContent>
          {waitingDesign ? (
            <TabsContent value="impact" className="min-w-0">
              <Suspense fallback={<DesignImpactSkeleton />}>
                <DesignImpactReport
                  load={impact.load}
                  onRetry={impact.retry}
                  author={isAuthor}
                />
              </Suspense>
            </TabsContent>
          ) : null}
        </Tabs>
      ) : (
        <>
          <PackageMembers members={members} isAuthor={isAuthor} />
          {documents}
        </>
      )}
    </div>
  );

  return (
    <EntryColumns
      entryRef={entryColumn}
      sideRef={sideColumn}
      label={proposal.submittedTitle}
      entry={entry}
      side={
        <>
          <ProposalThreads
            proposalId={proposal.id}
            documentId={targetId}
            viewerId={subjectId}
            anchors={anchors}
            onOpenCount={setOpenThreads}
          />
          {notReread?.message ? (
            <Problem
              titleAs="h3"
              title={REDRAW_LABELS.rereadFailed}
              message={notReread.message}
              retry={retryReread}
            />
          ) : null}
          <ProposalDecisionBlock
            review={review}
            etag={etag}
            subjectId={subjectId}
            openThreads={openThreads}
            onDone={() => {
              setShownCharts(null);
              setLookAgain(false);
              decided();
            }}
            onStale={() => {
              setLookAgain(charts?.digest != null);
              if (charts?.digest) setExpanded(true);
              decided();
            }}
            onStopped={() =>
              setShownCharts(
                (held) =>
                  held && { ...held, shown: { ...held.shown, stopped: true } },
              )
            }
            charts={charts}
            draft={{ note, setNote }}
            approval={
              waitingDesign
                ? designApprovalGate(
                    // Open now counts for what the aside says when the report did not load; only
                    // a loaded report that was opened lifts the wait on Approve (the effect above).
                    impactProgress(
                      impact.load,
                      reportOpened || tab === "impact",
                    ),
                    { stale, author: isAuthor },
                  )
                : null
            }
            onOpenReport={
              tab === "impact"
                ? null
                : () => {
                    setTab("impact");
                    // The tab sits above the fold of a scrolled pane: bring the top of the entry back.
                    impactTab.current?.focus({ preventScroll: true });
                    impactTab.current
                      ?.closest('[data-slot="reviews-entry"]')
                      ?.scrollTo({ top: 0 });
                  }
            }
            onApproved={setPublished}
            merge={read}
            unread={
              !notReread
                ? null
                : notReread.message === null
                  ? REDRAW_LABELS.rereading
                  : REDRAW_LABELS.waitsUnread
            }
            onTextRefused={({ digest, clashed, lookAgain }) => {
              refusedHere.current = id;
              setClashedDigest(clashed ? digest : null);
              if (lookAgain) {
                // Opened where they looked, without leaving the page: the focus stays with the
                // decision block, which says what happened.
                setLookAgain(true);
                setExpanded(true);
                compare.setTab("visual");
                setLook((n) => n + 1);
              }
              rereadMerge();
              void rereadReview();
            }}
          />
        </>
      }
    />
  );
}

// ── Folder publication ─────────────────────────────────────────────────────────────────

type ItemState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; snapshot: FolderPublicationItemSnapshot };

/** The kind `RevisionBody` draws a snapshot as: a known document kind, else a diagram. */
function bodyKind(kind: string): DocumentKind | undefined {
  return (DOCUMENT_KINDS as readonly string[]).includes(kind)
    ? (kind as DocumentKind)
    : undefined;
}

/** One folder publication document's exact snapshot. */
function FolderItemBody({
  publicationId,
  documentId,
  waits,
}: {
  publicationId: string;
  documentId: string;
  /** DG-557: still submitted, so its placed charts are read as an approval would show them. */
  waits: boolean;
}) {
  const approvalCharts = useMemo<ApprovalChartSource | undefined>(
    () => (waits ? { kind: "folder", publicationId, documentId } : undefined),
    [waits, publicationId, documentId],
  );
  const [state, setState] = useState<ItemState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setState({ kind: "loading" });
    managedClient()
      .getFolderPublicationItem(publicationId, documentId, controller.signal)
      .then(
        (snapshot) => {
          if (!controller.signal.aborted) setState({ kind: "ready", snapshot });
        },
        (error: unknown) => {
          if (controller.signal.aborted || isAbort(error)) return;
          setState({ kind: "error", message: managedErrorMessage(error) });
        },
      );
    return () => controller.abort();
  }, [publicationId, documentId, attempt]);
  return (
    <section
      data-slot="managed-folder-review-item"
      className="flex h-[30rem] min-h-0 min-w-0 flex-col"
    >
      {state.kind === "loading" ? (
        <StatePanel kind="loading" title={FOLDER_REVIEW_LABELS.itemLoading} />
      ) : state.kind === "error" ? (
        <StatePanel
          kind="error"
          title={FOLDER_REVIEW_LABELS.itemFailed}
          description={state.message}
          actions={
            <Button onClick={() => setAttempt((n) => n + 1)}>
              {FOLDER_REVIEW_LABELS.retry}
            </Button>
          }
        />
      ) : (
        <RevisionBody
          title={state.snapshot.title}
          revision={{ yaml: state.snapshot.text, diagnostics: [] }}
          kind={bodyKind(state.snapshot.kind)}
          approvalCharts={approvalCharts}
        />
      )}
    </section>
  );
}

function FolderEntry({
  id,
  subjectId,
}: {
  id: string;
  subjectId: string | null;
}) {
  const [attempt, setAttempt] = useState(0);
  const state = useTagged(id, attempt, (signal) =>
    managedClient().getFolderPublication(id, signal),
  );
  const { entryHead, awaitDecidedRead } = useDecisionLanding(state, attempt);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => setExpanded(new Set()), [id]);
  // DG-341: an approved request that still publishes keeps its batches going from here.
  const [ranHere, setRanHere] = useState(false);
  const batches = useFolderBatches((last) => {
    if (last.value.status === "approved") {
      toast.success(FOLDER_REVIEW_LABELS.published);
      void managedNavActions.refreshAll();
      setAttempt((n) => n + 1);
    }
  });
  const { adopt } = batches;
  // Only a request that is publishing or stopped has batches to follow: a submitted one keeps
  // reloading through its loading state, so a decision's confirmation closes onto the reload and
  // its focus lands on the result (useDecisionLanding).
  useEffect(() => {
    if (
      state.kind === "ready" &&
      (state.value.status === "publishing" || state.value.status === "stopped")
    )
      adopt({ value: state.value, etag: state.etag });
  }, [state, adopt]);
  // The batches' own answers are newer than a reload that is still on its way.
  const live = batches.current?.value.id === id ? batches.current : null;

  if (!live && state.kind === "loading")
    return (
      <EntryColumns
        label={FOLDER_REVIEW_LABELS.loading}
        entry={
          <StatePanel kind="loading" title={FOLDER_REVIEW_LABELS.loading} />
        }
        side={null}
      />
    );
  if (!live && state.kind === "error")
    return (
      <EntryColumns
        label={FOLDER_REVIEW_LABELS.openFailed}
        entry={
          <Problem
            title={FOLDER_REVIEW_LABELS.openFailed}
            message={state.message}
            retry={() => setAttempt((n) => n + 1)}
          />
        }
        side={null}
      />
    );

  const shown = live ?? (state.kind === "ready" ? state : null);
  if (!shown) return null;
  const publication: FolderPublication = shown.value;
  const { etag } = shown;
  const showBatches =
    ranHere ||
    publication.status === "publishing" ||
    publication.status === "stopped";
  const name =
    publication.folders.find((folder) => folder.depth === 0)?.name ??
    publication.folders[0]?.name ??
    "";
  const approved = publication.status === "approved";
  const decidedByYou =
    subjectId !== null && publication.decisionActorId === subjectId;
  const unchanged = publication.items.filter(
    (item) => item.action === "unchanged",
  ).length;
  const changed = publication.items.length - unchanged;
  const toggle = (documentId: string) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(documentId)) next.delete(documentId);
      else next.add(documentId);
      return next;
    });
  const reload = () => setAttempt((n) => n + 1);
  // A decision changes this entry and the row beside it: both are read again.
  const decided = () => {
    awaitDecidedRead();
    reload();
    reviewsActions.refresh();
  };

  const entry = (
    <div
      data-slot="managed-folder-review"
      data-status={publication.status}
      data-publication={publication.id}
      className="flex min-w-0 flex-col gap-4"
    >
      <header ref={entryHead} className="flex flex-col gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2
            tabIndex={-1}
            className="focus-ring-inset -mx-1 min-w-0 truncate rounded-sm px-1 text-title"
            title={name}
          >
            {name}
          </h2>
          <FolderPublicationStatusBadge status={publication.status} />
        </div>
        <Text variant="meta" tone="muted">
          {folderSubmittedText(
            publication,
            subjectId,
            formatWhen(publication.createdAt),
          )}
        </Text>
        <Text variant="meta">
          {FOLDER_REVIEW_LABELS.documents(publication.items.length)}
        </Text>
        <Text className="break-words">
          {publication.summary || FOLDER_REVIEW_LABELS.noSummary}
        </Text>
        {publication.decisionAt && publication.mode === "request" ? (
          <Text variant="meta" tone="muted" data-slot="reviews-decided">
            {FOLDER_REVIEW_LABELS.decided(
              // DG-341: the decision of one still publishing, or stopped later, was approval.
              publication.status === "publishing" ||
                publication.status === "stopped"
                ? FOLDER_REVIEW_LABELS.approvedDecision
                : FOLDER_REVIEW_LABELS.status[publication.status],
              decidedByYou,
              formatWhen(publication.decisionAt),
            )}
            {publication.decisionComment
              ? `: “${publication.decisionComment}”`
              : ""}
          </Text>
        ) : null}
      </header>
      <ReviewTiles
        label={REVIEWS_MODAL_LABELS.tiles}
        tiles={[
          {
            slot: "reviews-tile-changed",
            value: String(changed),
            label: REVIEWS_MODAL_LABELS.documentsChanged(changed),
          },
          {
            slot: "reviews-tile-unchanged",
            value: String(unchanged),
            label: REVIEWS_MODAL_LABELS.unchanged,
          },
        ]}
      />
      <section
        aria-label={FOLDER_REVIEW_LABELS.contents}
        className="flex min-w-0 flex-col gap-2"
      >
        <h3 className="text-meta font-medium">
          {REVIEWS_MODAL_LABELS.documentsInProposal(publication.items.length)}
        </h3>
        <ul className="flex flex-col gap-2">
          {publication.items.map((item) => (
            <DocumentRow
              key={item.sourceDocumentId}
              dataItem={item.sourceDocumentId}
              dataAction={item.action}
              title={
                approved ? (
                  <a
                    href={toHash({
                      kind: "managed",
                      view: "document",
                      id: item.publicDocumentId,
                    })}
                    title={FOLDER_REVIEW_LABELS.openPublic(item.title)}
                    className="rounded-sm underline underline-offset-2 focus-ring"
                  >
                    {item.title}
                  </a>
                ) : (
                  item.title
                )
              }
              tag={
                <Badge variant="secondary">
                  {FOLDER_REVIEW_LABELS.action[item.action]}
                </Badge>
              }
              openHref={null}
              openLabel={`${FOLDER_REVIEW_LABELS.open} ${item.title}`}
              expanded={expanded.has(item.sourceDocumentId)}
              onToggle={() => toggle(item.sourceDocumentId)}
            >
              <FolderItemBody
                publicationId={publication.id}
                documentId={item.sourceDocumentId}
                waits={publication.status === "submitted"}
              />
            </DocumentRow>
          ))}
        </ul>
      </section>
    </div>
  );

  return (
    <EntryColumns
      label={name}
      entry={entry}
      side={
        <>
          {showBatches ? (
            <FolderBatchProgress
              batches={batches}
              subjectId={subjectId}
              onStopped={() => toast.success(FOLDER_BATCH_LABELS.stopped)}
            />
          ) : null}
          <FolderDecisionBlock
            publication={publication}
            etag={etag}
            subjectId={subjectId}
            onDone={decided}
            onStale={decided}
            onPublishing={(next) => {
              setRanHere(true);
              adopt(next, true);
            }}
          />
        </>
      }
    />
  );
}

/** The selected review's columns. */
export function ReviewEntry({
  selection,
  subjectId,
}: {
  selection: ReviewSelection;
  subjectId: string | null;
}) {
  return selection.kind === "proposal" ? (
    <ProposalEntry key={selection.id} id={selection.id} subjectId={subjectId} />
  ) : (
    <FolderEntry key={selection.id} id={selection.id} subjectId={subjectId} />
  );
}
