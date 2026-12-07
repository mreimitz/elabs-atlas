/**
 * DG-215 — the Reviews modal's left column: the filters (To review · Mine · Done), the search
 * and the rows, grouped by the folder or document they publish to (DG-200), folder
 * publications first (DG-181). A row is a link to its review's address (`reviewHref`), so it
 * can be copied or opened in a tab of its own; a plain click selects it in place.
 *
 * - To review: the proposals the caller may decide (`view=reviewable`, waiting by default)
 *   and the folder publications waiting for them (`role=reviewer`).
 * - Mine: the caller's own proposals (`view=mine`, any status) and folder publications
 *   (`role=requester`).
 * - Done: the reviewable proposals that were approved, sent back or rejected (three lists,
 *   newest first). The server lists only waiting folder publications to a reviewer, so Done
 *   holds proposals only (logged as a gap in DG-215).
 *
 * A search reads every remaining page of the filter's lists first, then filters them, so it
 * covers every review the person could scroll to. Folder publications keep their one list of
 * at most 50 (the server pages them no further).
 */
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Badge,
  Button,
  Input,
  StatePanel,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Text,
  cn,
} from "@elabs-ai/components-ui";
import { AuthorAvatar } from "../comments/thread-card";
import { FOLDER_REVIEW_LABELS } from "../managed/folder-publications";
import {
  FolderPublicationRow,
  useFolderPublications,
  type FolderPublicationList,
} from "../managed/folder-publication-rows";
import type { ReviewProposal } from "../managed/guards";
import { createPager, type Pager, type PagerState } from "../managed/pager";
import {
  groupFolderPublications,
  groupProposals,
  type ReviewGroup,
} from "../managed/review-groups";
import {
  PROPOSAL_PAGE_LIMIT,
  REVIEW_LABELS,
  StatusBadge,
  destinationText,
} from "../managed/reviews-view";
import { formatWhen } from "../managed/session";
import { managedClient } from "../managed/store";
import { reviewHref } from "./reviews-link";
import {
  DONE_STATUSES,
  REVIEWS_MODAL_LABELS,
  filterCountLabel,
  folderMatches,
  loadEveryPage,
  newestFirst,
  proposalMatches,
  searchTerms,
  uniqueById,
} from "./reviews-model";
import {
  REVIEWS_FILTERS,
  reviewsActions,
  sameSelection,
  type ReviewSelection,
  type ReviewsFilter,
} from "./reviews-store";

/** The lists behind one filter: its proposal pagers and its folder publications. */
interface FilterSource {
  pagers: Pager<ReviewProposal>[];
  folders: FolderPublicationList | null;
}

function proposalPager(
  view: "mine" | "reviewable",
  status?: (typeof DONE_STATUSES)[number],
): Pager<ReviewProposal> {
  return createPager<ReviewProposal>((cursor, signal) =>
    managedClient().listProposals({
      view,
      ...(status ? { status } : {}),
      cursor,
      limit: PROPOSAL_PAGE_LIMIT,
      signal,
    }),
  );
}

/** Subscribe to several pagers at once. */
function usePagers<T>(pagers: Pager<T & { id: string }>[]): PagerState<T>[] {
  const [, setTick] = useState(0);
  useEffect(() => {
    const off = pagers.map((pager) =>
      pager.store.subscribe(() => setTick((n) => n + 1)),
    );
    return () => off.forEach((unsubscribe) => unsubscribe());
  }, [pagers]);
  return pagers.map((pager) => pager.store.get());
}

export function ReviewsList({
  filter,
  search,
  selection,
  subjectId,
  hidden,
}: {
  filter: ReviewsFilter;
  search: string;
  selection: ReviewSelection | null;
  subjectId: string | null;
  /** On a phone with an entry open, the list steps aside (it stays mounted). */
  hidden: boolean;
}) {
  // One set of lists per opening (the modal remounts this on `generation`).
  const toReview = useMemo(() => [proposalPager("reviewable")], []);
  const mine = useMemo(() => [proposalPager("mine")], []);
  const done = useMemo(
    () => DONE_STATUSES.map((status) => proposalPager("reviewable", status)),
    [],
  );
  const [doneWanted, setDoneWanted] = useState(filter === "done");
  useEffect(() => {
    if (filter === "done") setDoneWanted(true);
  }, [filter]);
  const reviewerFolders = useFolderPublications("reviewer", true);
  const requesterFolders = useFolderPublications("requester", true);
  const sources: Record<ReviewsFilter, FilterSource> = {
    "to-review": { pagers: toReview, folders: reviewerFolders },
    mine: { pagers: mine, folders: requesterFolders },
    done: { pagers: done, folders: null },
  };

  useEffect(() => {
    for (const pager of [...toReview, ...mine]) void pager.load();
    return () => [...toReview, ...mine].forEach((pager) => pager.abort());
  }, [toReview, mine]);
  useEffect(() => {
    if (!doneWanted) return;
    for (const pager of done)
      if (pager.store.get().status === "idle") void pager.load();
  }, [doneWanted, done]);
  useEffect(() => () => done.forEach((pager) => pager.abort()), [done]);

  const terms = useMemo(() => searchTerms(search), [search]);
  const searching = terms.length > 0;
  const source = sources[filter];
  // A search covers the whole list: read the filter's remaining pages first.
  const [reads, setReads] = useState(0);
  const readingAll = reads > 0;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const readEveryPage = useCallback((pagers: Pager<ReviewProposal>[]) => {
    setReads((n) => n + 1);
    void Promise.all(pagers.map((pager) => loadEveryPage(pager))).finally(
      () => {
        if (mounted.current) setReads((n) => n - 1);
      },
    );
  }, []);
  useEffect(() => {
    if (searching) readEveryPage(source.pagers);
    // The pagers of a filter are fixed for the opening.
  }, [searching, source.pagers, readEveryPage]);

  const toReviewState = usePagers(toReview);
  const mineState = usePagers(mine);
  const doneState = usePagers(done);
  const states: Record<ReviewsFilter, PagerState<ReviewProposal>[]> = {
    "to-review": toReviewState,
    mine: mineState,
    done: doneState,
  };
  const count = (key: ReviewsFilter): string | null => {
    const lists = states[key];
    const folders = sources[key].folders;
    if (
      lists.some(
        (state) => state.status === "idle" || state.cursor === undefined,
      )
    )
      return null;
    if (folders && folders.status !== "ready") return null;
    const loaded =
      lists.reduce((sum, state) => sum + state.items.length, 0) +
      (folders?.items.length ?? 0);
    return filterCountLabel(
      loaded,
      lists.some((state) => Boolean(state.cursor)),
    );
  };

  const shown = states[filter];
  const proposals = uniqueById(
    newestFirst(shown.flatMap((state) => state.items)),
  ).filter((proposal) => proposalMatches(proposal, terms));
  const folders = (source.folders?.items ?? []).filter((entry) =>
    folderMatches(entry, terms),
  );
  const pending =
    shown.some(
      (state) => state.status === "idle" || state.status === "loading",
    ) ||
    source.folders?.status === "idle" ||
    source.folders?.status === "loading";
  const failed = shown.find((state) => state.status === "error");
  // Retry after a failed page; while searching it reads on to the last page again.
  const retryFailed = () =>
    shown.forEach((state, index) => {
      const pager = source.pagers[index];
      if (state.status !== "error" || !pager) return;
      if (!searching) {
        void pager.retry();
        return;
      }
      setReads((n) => n + 1);
      void pager
        .retry()
        .then(() => loadEveryPage(pager))
        .finally(() => {
          if (mounted.current) setReads((n) => n - 1);
        });
    });
  const more = shown.some((state) => Boolean(state.cursor));
  const empty =
    filter === "to-review"
      ? REVIEW_LABELS.emptyToReview
      : filter === "mine"
        ? REVIEW_LABELS.emptyMine
        : REVIEWS_MODAL_LABELS.emptyDone;

  const searchId = useId();
  return (
    <div
      data-slot="reviews-list"
      className={cn(
        "flex min-h-0 min-w-0 flex-col gap-3 border-border @min-[50rem]/reviews:border-e @min-[50rem]/reviews:pe-3",
        hidden && "@max-[50rem]/reviews:hidden",
      )}
    >
      <Tabs
        value={filter}
        onValueChange={(next) =>
          reviewsActions.setFilter(next as ReviewsFilter)
        }
        className="flex min-h-0 flex-1 flex-col gap-3"
      >
        <TabsList aria-label={REVIEWS_MODAL_LABELS.filters} className="w-full">
          {REVIEWS_FILTERS.map((key) => {
            const n = key === "done" && !doneWanted ? null : count(key);
            return (
              <TabsTrigger key={key} value={key} className="flex-1">
                {REVIEWS_MODAL_LABELS.filter[key]}
                {n !== null ? (
                  <span
                    data-slot="reviews-filter-count"
                    className="ms-1 text-meta tabular-nums text-muted-foreground"
                  >
                    {n}
                  </span>
                ) : null}
              </TabsTrigger>
            );
          })}
        </TabsList>
        <TabsContent
          value={filter}
          className="mt-0 flex min-h-0 flex-1 flex-col gap-3"
        >
          <label htmlFor={searchId} className="sr-only">
            {REVIEWS_MODAL_LABELS.search}
          </label>
          <Input
            id={searchId}
            type="search"
            value={search}
            placeholder={REVIEWS_MODAL_LABELS.searchPlaceholder}
            onChange={(event) => reviewsActions.setSearch(event.target.value)}
          />
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
            {searching && readingAll ? (
              <Text variant="meta" tone="muted" role="status">
                {REVIEWS_MODAL_LABELS.searching}
              </Text>
            ) : null}
            {proposals.length === 0 && folders.length === 0 ? (
              failed ? (
                <StatePanel
                  kind="error"
                  titleAs="h3"
                  title={REVIEW_LABELS.failed}
                  description={failed.error}
                  actions={
                    <Button onClick={retryFailed}>{REVIEW_LABELS.retry}</Button>
                  }
                />
              ) : pending || readingAll ? (
                <StatePanel
                  kind="loading"
                  titleAs="h3"
                  title={REVIEW_LABELS.loading}
                />
              ) : (
                <Text tone="muted" className="p-2">
                  {searching ? REVIEWS_MODAL_LABELS.noMatch : empty}
                </Text>
              )
            ) : (
              <>
                {groupFolderPublications(folders).map((group) => (
                  <GroupSection key={group.key} group={group} folder>
                    {group.items.map((entry) => (
                      <li key={entry.id}>
                        <FolderPublicationRow
                          entry={entry}
                          subjectId={subjectId}
                          current={sameSelection(selection, {
                            kind: "folder",
                            id: entry.id,
                          })}
                        />
                      </li>
                    ))}
                  </GroupSection>
                ))}
                {groupProposals(proposals).map((group) => (
                  <GroupSection key={group.key} group={group} folder={false}>
                    {group.items.map((proposal) => (
                      <li key={proposal.id}>
                        <ProposalRow
                          proposal={proposal}
                          current={sameSelection(selection, {
                            kind: "proposal",
                            id: proposal.id,
                          })}
                        />
                      </li>
                    ))}
                  </GroupSection>
                ))}
              </>
            )}
            {source.folders?.status === "error" ? (
              <div role="alert" className="flex flex-col items-start gap-2">
                <Text tone="muted">
                  {FOLDER_REVIEW_LABELS.failed}: {source.folders.error}
                </Text>
                <Button variant="outline" onClick={source.folders.retry}>
                  {REVIEW_LABELS.retry}
                </Button>
              </div>
            ) : null}
            {failed && (proposals.length > 0 || folders.length > 0) ? (
              <div role="alert" className="flex flex-col items-start gap-2">
                <Text tone="muted">{failed.error}</Text>
                <Button variant="outline" onClick={retryFailed}>
                  {REVIEW_LABELS.retry}
                </Button>
              </div>
            ) : more && !searching ? (
              <Button
                variant="outline"
                disabled={pending}
                onClick={() =>
                  source.pagers.forEach((pager) => void pager.load(true))
                }
              >
                {pending ? REVIEW_LABELS.loading : REVIEW_LABELS.more}
              </Button>
            ) : null}
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}

/** One proposal in the list: the address of its review, selected in place on a plain click. */
export function ProposalRow({
  proposal,
  current,
}: {
  proposal: ReviewProposal;
  current: boolean;
}) {
  return (
    <a
      href={reviewHref({ kind: "proposal", id: proposal.id })}
      data-managed-proposal={proposal.id}
      aria-current={current ? "true" : undefined}
      className={cn(
        "flex flex-col gap-1 rounded-md border border-border p-3 hover:bg-accent focus-ring",
        current && "border-primary bg-accent",
      )}
    >
      <span className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 truncate font-medium">
          {proposal.submittedTitle}
        </span>
        <StatusBadge status={proposal.status} />
        {proposal.baseStatus === "stale" && proposal.status === "submitted" ? (
          <Badge variant="warning">{REVIEW_LABELS.stale}</Badge>
        ) : null}
      </span>
      <span className="flex min-w-0 items-center gap-2 text-meta text-muted-foreground">
        <AuthorAvatar
          subjectId={proposal.author.id}
          name={proposal.author.displayName}
          resolved={false}
          small
        />
        <span className="min-w-0 break-words">
          {REVIEW_LABELS.submittedBy(
            proposal.author.displayName,
            formatWhen(proposal.createdAt),
          )}
        </span>
      </span>
      {proposal.targetFolderId !== null ? (
        <span
          data-slot="managed-proposal-destination"
          className="text-meta break-words"
        >
          {destinationText(proposal)}
        </span>
      ) : null}
      {proposal.summary ? (
        <span className="text-meta break-words">{proposal.summary}</span>
      ) : null}
    </a>
  );
}

/** One group of the list: its name, how many rows it holds, then the rows. */
function GroupSection<T>({
  group,
  folder,
  children,
}: {
  group: ReviewGroup<T>;
  folder: boolean;
  children: ReactNode;
}) {
  const headingId = useId();
  return (
    <section
      data-slot="managed-review-group"
      data-group-key={group.key}
      aria-labelledby={headingId}
      className="flex flex-col gap-2"
    >
      <h3 id={headingId} className="flex items-baseline gap-2 text-heading">
        <span className="min-w-0 truncate" title={group.title}>
          {group.title}
        </span>
        <span
          data-slot="managed-review-group-count"
          className="shrink-0 whitespace-nowrap text-meta font-normal text-muted-foreground"
        >
          {REVIEW_LABELS.groupCount(group.items.length, folder)}
        </span>
      </h3>
      <ul className="flex flex-col gap-2">{children}</ul>
    </section>
  );
}
