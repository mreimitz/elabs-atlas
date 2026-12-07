import { useCallback, useEffect, useRef, useState } from "react";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@elabs-ai/components-ui";
import { opensReviewsInPlace } from "../reviews/reviews-link";
import { ReviewsBody } from "../reviews/reviews-modal";
import type { ReviewSelection } from "../reviews/reviews-store";
import { navigate } from "../routes/use-hash";
import { NAV_LABELS } from "./nav-labels";
import { PageEmptyState, PageGrid } from "./page-grid";
import { offered, useManagedSession } from "./session";
import { TrashContents } from "./trash-view";

type Tab = "reviews" | "trash";

export function ManagedReviewsAndTrashPage({ tab }: { tab: Tab }) {
  const session = useManagedSession();
  const hasReviews = offered(session, "proposal.read");
  const hasTrash = offered(session, "document.deleted.read");
  const activeTab =
    tab === "trash" && hasTrash ? "trash" : hasReviews ? "reviews" : "trash";
  const [selection, setSelection] = useState<ReviewSelection | null>(null);
  const lastReviewLink = useRef<HTMLAnchorElement | null>(null);
  const reviewsTab = useRef<HTMLButtonElement | null>(null);
  const focusSelectedReview = useRef(false);
  const focusBack = useCallback((button: HTMLButtonElement | null) => {
    if (!button || !focusSelectedReview.current) return;
    focusSelectedReview.current = false;
    if (button.getClientRects().length) button.focus();
  }, []);

  // Keep a visited Trash panel mounted so its filters and in-flight restores survive tab changes.
  const [visitedTrash, setVisitedTrash] = useState(activeTab === "trash");
  useEffect(() => {
    if (activeTab === "trash") setVisitedTrash(true);
  }, [activeTab]);

  useEffect(() => {
    if (selection === null) {
      const link = lastReviewLink.current;
      if (link) (link.isConnected ? link : reviewsTab.current)?.focus();
      lastReviewLink.current = null;
    }
  }, [selection]);

  return (
    <PageGrid data-slot="reviews-and-trash" columnClassName="h-full gap-3">
      <h1 className="text-title">{NAV_LABELS.reviewsAndTrash}</h1>
      {hasReviews || hasTrash ? (
        <Tabs
          value={activeTab}
          activationMode="manual"
          onValueChange={(next) =>
            navigate({
              kind: "managed",
              view: next === "trash" ? "trash" : "reviews-and-trash",
            })
          }
          className="flex min-h-0 min-w-0 flex-1 flex-col gap-4"
        >
          <TabsList
            aria-label={NAV_LABELS.reviewsAndTrash}
            className="self-start"
          >
            {hasReviews ? (
              <TabsTrigger ref={reviewsTab} value="reviews">
                {NAV_LABELS.reviews}
              </TabsTrigger>
            ) : null}
            {hasTrash ? (
              <TabsTrigger value="trash">{NAV_LABELS.trash}</TabsTrigger>
            ) : null}
          </TabsList>
          {hasReviews ? (
            <TabsContent
              value="reviews"
              className="mt-0 flex min-h-0 flex-1 flex-col"
            >
              {activeTab === "reviews" ? (
                <ReviewsBody
                  selection={selection}
                  onBack={() => setSelection(null)}
                  backRef={focusBack}
                  onClick={(event) => {
                    const link =
                      event.target instanceof Element
                        ? event.target.closest<HTMLAnchorElement>("a[href]")
                        : null;
                    if (!link) return;
                    const entry = opensReviewsInPlace(
                      event,
                      link.getAttribute("href"),
                      link.target,
                    );
                    if (!entry) return;
                    event.preventDefault();
                    lastReviewLink.current = link;
                    focusSelectedReview.current = selection === null;
                    setSelection(entry);
                  }}
                />
              ) : null}
            </TabsContent>
          ) : null}
          {hasTrash ? (
            <TabsContent
              value="trash"
              forceMount
              className="mt-0 min-h-0 flex-1 overflow-y-auto data-[state=inactive]:hidden"
            >
              {activeTab === "trash" || visitedTrash ? <TrashContents /> : null}
            </TabsContent>
          ) : null}
        </Tabs>
      ) : (
        <PageEmptyState title="Reviews and Trash are unavailable" />
      )}
    </PageGrid>
  );
}
