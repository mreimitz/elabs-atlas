/**
 * DG-215 — Reviews as one large modal, opened like the Explorer over the page on screen (the
 * review link, an old `#m/reviews`, `#m/review/<id>` or
 * `#m/folder-review/<id>` address). Three columns at desktop width: the list with its filters,
 * the selected review as a release entry with its documents, and the threads with the Decision
 * block. On a phone one column: the list, or the entry with Back to list.
 *
 * Escape closes the topmost layer only: an open confirmation or menu first, then this modal.
 * A route change (a document opened from a thread or a row) closes it.
 */
import { useEffect, type MouseEventHandler, type Ref } from "react";
import { ArrowLeft } from "lucide-react";
import { Button, Dialog, Text, cn } from "@elabs-ai/components-ui";
import { useManagedSession } from "../managed/session";
import { navigate, parseRoute } from "../routes/use-hash";
import { DialogShell } from "../shell/dialog-shell";
import { TWO_PANE_HEIGHT_CLASS } from "../shell/dialog-sizes";
import { ReviewEntry } from "./proposal-entry";
import { ReviewsList } from "./proposal-list";
import { interceptReviewLinks } from "./reviews-link";
import { REVIEWS_MODAL_LABELS } from "./reviews-model";
import {
  reviewsActions,
  reviewsReturnPage,
  useReviews,
  type ReviewSelection,
} from "./reviews-store";

/**
 * Plain clicks on review links open the modal in place (the address stays on the page under
 * it); modified clicks and new tabs follow the link, whose route opens the modal on load.
 */
export function useReviewLinks(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    return interceptReviewLinks(document, (selection) =>
      reviewsActions.open(selection ? { selection } : {}),
    );
  }, [enabled]);
}

/**
 * An old review address (`#m/reviews`, `#m/review/<id>`, `#m/folder-review/<id>`: a bookmark, a
 * link opened in a tab of its own, Back): the address gives way to the page shown before it
 * (Home on a fresh load) and the modal opens over it on that entry.
 */
export function ReviewsRouteRedirect({
  selection,
}: {
  selection: ReviewSelection | null;
}) {
  const kind = selection?.kind;
  const id = selection?.id;
  useEffect(() => {
    const back = reviewsReturnPage();
    navigate(back ? parseRoute(back) : { kind: "home" }, { replace: true });
    reviewsActions.open(kind && id ? { selection: { kind, id } } : {});
  }, [kind, id]);
  return null;
}

export function ReviewsBody({
  selection,
  onBack,
  onClick,
  backRef,
}: {
  selection: ReviewSelection | null;
  onBack: () => void;
  onClick?: MouseEventHandler<HTMLDivElement>;
  backRef?: Ref<HTMLButtonElement>;
}) {
  const session = useManagedSession();
  const subjectId = session?.subject.id ?? null;
  const filter = useReviews((state) => state.filter);
  const search = useReviews((state) => state.search);
  const generation = useReviews((state) => state.generation);
  return (
    <div className="@container/reviews flex min-h-0 min-w-0 flex-1 flex-col">
      {/* Narrow: the scrolling column bleeds 4 px each side, so the rings and the headings'
          own -mx-1 stay inside it (wide: each column does the same, `proposal-entry.tsx`). */}
      <div
        className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-y-auto @max-[50rem]/reviews:-mx-1 @max-[50rem]/reviews:px-1 @min-[50rem]/reviews:grid @min-[50rem]/reviews:grid-cols-[16rem_minmax(0,1fr)_minmax(13rem,25%)] @min-[50rem]/reviews:grid-rows-[minmax(0,1fr)] @min-[50rem]/reviews:gap-4 @min-[50rem]/reviews:overflow-hidden"
        onClick={onClick}
      >
        <ReviewsList
          key={generation}
          filter={filter}
          search={search}
          selection={selection}
          subjectId={subjectId}
          hidden={selection !== null}
        />
        {selection ? (
          <>
            <Button
              ref={backRef}
              variant="ghost"
              size="sm"
              className="self-start @min-[50rem]/reviews:hidden"
              onClick={onBack}
            >
              <ArrowLeft aria-hidden="true" />
              {REVIEWS_MODAL_LABELS.back}
            </Button>
            <ReviewEntry
              key={`${selection.kind}:${selection.id}`}
              selection={selection}
              subjectId={subjectId}
            />
          </>
        ) : (
          <div
            data-slot="reviews-pick"
            className="hidden items-center justify-center p-6 @min-[50rem]/reviews:col-span-2 @min-[50rem]/reviews:flex"
          >
            <Text tone="muted">{REVIEWS_MODAL_LABELS.pick}</Text>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * A toast over this modal opens at the top of a phone, up to 90 px deep with its second line. On a
 * short phone the modal would rise under it, its title and X covered for four seconds, so at phone
 * width it starts 80 px down and takes that room from its height, ending 16 px above the screen's
 * edge as it does at the sides. Wider screens stay as `TWO_PANE_HEIGHT_CLASS` draws them, and that
 * shared size stays as it is for the other dialogs.
 */
const CLEAR_OF_A_PHONE_TOAST =
  "max-[639px]:h-[min(44rem,calc(100dvh-6rem))] max-[639px]:top-[max(50%,calc(5rem+min(22rem,calc(50dvh-3rem))))]";

/** The Reviews modal, mounted with the hosted shell; `open` shows it. */
export function ReviewsModal({ open }: { open: boolean }) {
  const selection = useReviews((state) => state.selection);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reviewsActions.close();
      }}
    >
      <DialogShell
        variant="read-only"
        size="xl"
        data-slot="managed-reviews"
        title={REVIEWS_MODAL_LABELS.title}
        description={REVIEWS_MODAL_LABELS.description}
        className={cn(TWO_PANE_HEIGHT_CLASS, CLEAR_OF_A_PHONE_TOAST)}
        bodyClassName="flex min-h-0 flex-1 flex-col overflow-hidden"
      >
        <ReviewsBody
          selection={selection}
          onBack={() => reviewsActions.select(null)}
        />
      </DialogShell>
    </Dialog>
  );
}
