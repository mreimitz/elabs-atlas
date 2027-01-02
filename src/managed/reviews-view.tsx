/**
 * DG-76 review words and parts, shared by the Reviews modal (DG-215, `src/reviews/`), which
 * replaced the `#m/reviews` and `#m/review/<id>` pages: the labels, a proposal's status badge
 * and destination, the body that shows a review's comparison and its submitted and published
 * versions (`ReviewBody`), and the confirmation of a decision with its comment
 * (`CommentDecisionDialog`, also a folder publication's). Approve sends a fresh
 * `Idempotency-Key` per click and `If-Match` from the review; a stale proposal cannot be
 * approved, and its author brings it up to date (`proposal-reconcile.tsx`).
 */
import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Label,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Text,
  Textarea,
} from "@elabs-ai/components-ui";
import { TriangleAlert } from "lucide-react";
import {
  PLAIN_TEXT,
  type DocumentKind,
  type ProposalStatus,
  type Review,
  type ReviewProposal,
  type StalePin,
} from "./guards";
import { refusalDetail } from "./client";
import { pinTime, STALE_PINS_LABELS } from "./stale-pins";
import { ReviewTableRows } from "./tables/review-table";
import { ConvertedSourceNote } from "./converted-charts";
import { CompareResult } from "./history-panel";
import { snapshotCatalog, snapshotComponentFiles } from "./component-files";
import type { AssetSource } from "./document-assets";
import type { PictureSource } from "./image-asset-page";
import { ImageReviewSnapshot } from "./image-asset-preview";
import type { ChartsReport } from "./approval-charts";
import { useProposalChartSource } from "./approval-charts-view";
import { RevisionBody } from "./revision-body";
import { useNestedDialogEscape } from "../shell/layer-stack";
import { folderTrail } from "../reviews/reviews-model";

/** DG-228 D4: a brand template proposal's stories under both versions, drawn on demand. */
const TemplateProposalReview = lazy(() =>
  import("./template-proposal-review").then((module) => ({
    default: module.TemplateProposalReview,
  })),
);

export const REVIEW_LABELS = {
  title: "Reviews",
  description:
    "Drafts submitted for publication. The owner or a folder owner approves them; a section's design owners approve its designs.",
  mine: "My proposals",
  toReview: "To review",
  stories: "Stories",
  loading: "Loading…",
  failed: "Proposals could not be loaded",
  retry: "Try again",
  more: "Load more",
  emptyMine: "You have not submitted anything for approval yet.",
  emptyToReview: "Nothing is waiting for your review.",
  status: {
    submitted: "Waiting for approval",
    "changes-requested": "Changes requested",
    rejected: "Rejected",
    withdrawn: "Withdrawn",
    approved: "Approved",
  } satisfies Record<ProposalStatus, string>,
  stale: "Out of date",
  groupCount: (n: number, folder: boolean) =>
    folder
      ? `${n} ${n === 1 ? "publication" : "publications"}`
      : `${n} ${n === 1 ? "proposal" : "proposals"}`,
  submittedBy: (name: string, when: string) => `Submitted by ${name}, ${when}`,
  /** The cards' lines (`submittedCard`, `decidedCard`): each is titled with the name. */
  submittedCard: (when: string) => `Submitted, ${when}`,
  noSummary: "No description",
  reviewLoading: "Opening the review…",
  reviewFailed: "This review could not be opened",
  back: "All reviews",
  changes: "Changes",
  submitted: "Submitted draft",
  published: "Published now",
  notPublished:
    "Nothing is published yet: this would be the first publication.",
  staleTitle: "The published version changed",
  staleBody:
    "Someone published another version after this was submitted. It cannot be approved as is; the author needs to update the draft and submit again.",
  /** DG-547: a theme package is never merged. */
  packageStaleBody:
    "A design in this package, or the package itself, was published again after this was submitted. It cannot be approved; the author needs to open a new package draft and make the change there.",
  destination: (path: string) => `New document in ${path}`,
  destinationGone: "New document in a Public folder that no longer exists",
  folderStaleTitle: "This can no longer be published there",
  folderStaleBody:
    "The Public folder was removed or moved, or this document was published to Public in the meantime. It cannot be approved; the author can withdraw it and publish again.",
  approveNewDescription: (path: string) =>
    `Readers will see the submitted draft as a new document in ${path}.`,
  publishedNew: "Published to Public",
  decidedBy: (status: string, name: string, when: string) =>
    `${status} by ${name}, ${when}`,
  decidedCard: (status: string, when: string) => `${status}, ${when}`,
  approve: "Approve and publish…",
  requestChanges: "Request changes…",
  blockedTitle: "This cannot be published yet",
  blockedDescription: "Nothing was published. Readers keep what they see now.",
  reject: "Reject…",
  withdraw: "Withdraw…",
  approveTitle: "Approve and publish?",
  approveDescription:
    "Readers will see the submitted draft as the new published version.",
  requestChangesTitle: "Request changes?",
  requestChangesDescription:
    "Nothing is published. The author sees your comment and can update the draft.",
  rejectTitle: "Reject this proposal?",
  rejectDescription:
    "The draft stays as it is; nothing is published. The author sees your comment.",
  withdrawTitle: "Withdraw this proposal?",
  withdrawDescription: "Nothing is published. You can submit again later.",
  comment: "Comment",
  commentHint: "Optional.",
  confirmApprove: "Approve and publish",
  confirmRequestChanges: "Request changes",
  confirmReject: "Reject",
  confirmWithdraw: "Withdraw",
  cancel: "Cancel",
  working: "Working…",
  approved: (n: number) => `Published as version ${n}`,
  openCreated: "Open the published document",
  decided: "Decision recorded",
  staleApproval:
    "The published version changed after this was submitted, so it cannot be approved as is. The author needs to bring the draft up to date and submit it again.",
  /** DG-547: a design proposed alone before its theme package existed. */
  packageMemberApproval:
    "This design is now approved together with its theme package, so it cannot be approved alone. Its author needs to make the change in the theme package and propose that.",
  changed:
    "This proposal changed since you opened it. Reload the review and decide again.",
  reload: "Reload",
  invalidText: "Remove unsupported characters or shorten the comment.",
} as const;

export const PROPOSAL_PAGE_LIMIT = 20;

const STATUS_VARIANT: Record<
  ProposalStatus,
  "info" | "success" | "warning" | "destructive" | "secondary"
> = {
  submitted: "info",
  "changes-requested": "warning",
  rejected: "destructive",
  withdrawn: "secondary",
  approved: "success",
};

/** "Public › Diagrams": a folder proposal's destination as its names from the area root. */
export function destinationText(
  proposal: Pick<ReviewProposal, "targetFolderId" | "targetFolderPath">,
): string | null {
  if (proposal.targetFolderId === null) return null;
  return proposal.targetFolderPath
    ? REVIEW_LABELS.destination(folderTrail(proposal.targetFolderPath))
    : REVIEW_LABELS.destinationGone;
}

export function StatusBadge({ status }: { status: ProposalStatus }) {
  return (
    <Badge variant={STATUS_VARIANT[status]}>
      {REVIEW_LABELS.status[status]}
    </Badge>
  );
}

/** What one tab of a review draws for the proposal's frozen kind (DG-145). */
export type ReviewSnapshotView =
  /** An Image asset: its picture, from the snapshot the review holds, and its descriptor. */
  | { kind: "image"; text: string; picture: PictureSource }
  /** Every other kind, through `RevisionBody` (a document as Markdown, the rest as diagrams). */
  | { kind: "revision"; documentKind: DocumentKind }
  /** The published tab of a proposal with no publication yet. */
  | { kind: "unpublished" };

/**
 * The submitted or published tab of a review. The kind is the proposal's own (`kind`, frozen at
 * submission), so a proposal into a Public folder, which has no target document, is drawn as
 * what it is. An image's picture is read from the review's snapshots at their own routes: the
 * proposal route for the submitted one, the base publication's for the published one.
 */
export function reviewSnapshotView(
  review: Review,
  side: "submitted" | "base",
): ReviewSnapshotView {
  const kind = review.proposal.kind;
  if (side === "submitted")
    return kind === "image"
      ? {
          kind: "image",
          text: review.submitted.root.yaml,
          picture: {
            kind: "proposal",
            proposalId: review.proposal.id,
            assets: review.submitted.assets,
          },
        }
      : { kind: "revision", documentKind: kind };
  const publicationId = review.proposal.expectedPublicationId;
  if (review.base === null || publicationId === null)
    return { kind: "unpublished" };
  return kind === "image"
    ? {
        kind: "image",
        text: review.base.root.yaml,
        picture: {
          kind: "publication",
          publicationId,
          assets: review.base.assets,
        },
      }
    : { kind: "revision", documentKind: kind };
}

/** DG-469: the submitted revision's embeds older than their head, so the approver knows. */
export function ReviewStalePins({
  pins,
}: {
  pins: readonly StalePin[] | undefined;
}) {
  if (!pins || pins.length === 0) return null;
  return (
    <section data-slot="review-stale-pins" className="mb-3 text-sm">
      <p className="font-medium">
        {STALE_PINS_LABELS.reviewTitle(pins.length)}
      </p>
      <p className="text-muted-foreground">{STALE_PINS_LABELS.reviewHint}</p>
      <ul className="mt-1 list-disc pl-5">
        {pins.map((pin) => (
          <li key={pin.reference}>
            <code>{pin.reference}</code>:{" "}
            {STALE_PINS_LABELS.reviewRow(
              pinTime(pin.pinned.createdAt),
              pinTime(pin.head.createdAt),
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ReviewBody({
  review,
  etag,
  onShownCharts,
  initialTab = "changes",
}: {
  review: Review;
  /** DG-557: with `onShownCharts`, the submitted text's charts as the approval would show them. */
  etag?: string;
  /** Told what the reader is shown of them; a stable function. */
  onShownCharts?: (report: ChartsReport) => void;
  initialTab?: "changes" | "submitted";
}) {
  const submittedFiles = useMemo(
    () => snapshotComponentFiles(review.submitted),
    [review.submitted],
  );
  const baseFiles = useMemo(
    () => snapshotComponentFiles(review.base),
    [review.base],
  );
  // Attached images of a document: the proposal's route, and the published base's.
  const proposalId = review.proposal.id;
  const basePublicationId = review.proposal.expectedPublicationId;
  const submittedImages = useMemo<AssetSource>(
    () => ({ kind: "proposal", proposalId }),
    [proposalId],
  );
  const baseImages = useMemo<AssetSource | null>(
    () =>
      basePublicationId
        ? { kind: "publication", publicationId: basePublicationId }
        : null,
    [basePublicationId],
  );
  // DG-557: the published tab's placed charts, as that publication sealed them.
  const basePlacedFrom = useMemo(
    () =>
      review.base && basePublicationId
        ? { publicationId: basePublicationId }
        : undefined,
    [review.base, basePublicationId],
  );
  // The submitted tab's: read while it waits for a decision, and only when that tab opens.
  const approvalCharts = useProposalChartSource(
    review.proposal,
    etag,
    onShownCharts,
  );
  const [tab, setTab] = useState<string>(initialTab);
  const kind = review.proposal.kind;
  const submittedView = useMemo(
    () => reviewSnapshotView(review, "submitted"),
    [review],
  );
  const baseView = useMemo(() => reviewSnapshotView(review, "base"), [review]);
  return (
    <Tabs
      value={tab}
      onValueChange={setTab}
      className="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <div className="flex items-center gap-2 px-4 pt-2">
        <TabsList aria-label={REVIEW_LABELS.changes}>
          <TabsTrigger value="changes">{REVIEW_LABELS.changes}</TabsTrigger>
          <TabsTrigger value="submitted">{REVIEW_LABELS.submitted}</TabsTrigger>
          <TabsTrigger value="base">{REVIEW_LABELS.published}</TabsTrigger>
          {kind === "story-template" ? (
            <TabsTrigger value="stories">{REVIEW_LABELS.stories}</TabsTrigger>
          ) : null}
        </TabsList>
      </div>
      <TabsContent
        value="changes"
        className="mt-2 min-h-0 flex-1 overflow-y-auto px-4 pb-4"
      >
        <ReviewStalePins pins={review.stalePins} />
        {kind === "table" || kind === "workbook" ? (
          <ReviewTableRows proposalId={proposalId} />
        ) : null}
        {review.submitted.root.convertedCharts ||
        review.base?.root.convertedCharts ? (
          <ConvertedSourceNote className="mb-3" />
        ) : null}
        <CompareResult compare={review.comparison} />
      </TabsContent>
      <TabsContent
        value="submitted"
        className="mt-0 flex min-h-0 flex-1 flex-col data-[state=inactive]:hidden"
      >
        {submittedView.kind === "image" ? (
          <ImageReviewSnapshot
            title={review.proposal.submittedTitle}
            text={submittedView.text}
            source={submittedView.picture}
          />
        ) : (
          <RevisionBody
            title={review.proposal.submittedTitle}
            revision={review.submitted.root}
            kind={kind}
            images={submittedImages}
            approvalCharts={approvalCharts}
            components={submittedFiles}
            catalog={snapshotCatalog(review.submitted)}
          />
        )}
      </TabsContent>
      <TabsContent
        value="base"
        className="mt-0 flex min-h-0 flex-1 flex-col data-[state=inactive]:hidden"
      >
        {baseView.kind === "image" ? (
          <ImageReviewSnapshot
            title={review.proposal.submittedTitle}
            text={baseView.text}
            source={baseView.picture}
          />
        ) : review.base && baseView.kind === "revision" ? (
          <RevisionBody
            title={review.proposal.submittedTitle}
            revision={review.base.root}
            kind={kind}
            images={baseImages}
            placedFrom={basePlacedFrom}
            chartVersion={
              basePublicationId && review.proposal.targetDocumentId
                ? {
                    documentId: review.proposal.targetDocumentId,
                    publicationId: basePublicationId,
                  }
                : undefined
            }
            components={baseFiles}
            catalog={snapshotCatalog(review.base)}
          />
        ) : (
          <Text tone="muted" className="p-4">
            {REVIEW_LABELS.notPublished}
          </Text>
        )}
      </TabsContent>
      {kind === "story-template" ? (
        <TabsContent
          value="stories"
          className="mt-2 min-h-0 flex-1 overflow-y-auto px-4 pb-4"
        >
          <Suspense
            fallback={
              <Text tone="muted" role="status">
                {REVIEW_LABELS.loading}
              </Text>
            }
          >
            <TemplateProposalReview
              proposalId={proposalId}
              currentPublicationId={basePublicationId}
              submittedYaml={review.submitted.root.yaml}
            />
          </Suspense>
        </TabsContent>
      ) : null}
    </Tabs>
  );
}

/** The words of one decision's confirmation. */
export interface DecisionText {
  title: string;
  description: string;
  confirm: string;
}

/**
 * The confirmation of a review decision with an optional comment: a proposal's (above) and a
 * folder publication's (DG-181) use the same dialog. `text: null` is closed. `run` records the
 * decision with the trimmed comment and answers whether the page should reload (`onDone`);
 * `refusal` turns a failure into its sentence, and `stale` offers Reload. DG-215: with `note`,
 * the comment was written beside the choice (the Reviews modal's Decision block), so the
 * dialog only confirms and shows no field of its own, unless `onNote` is given: then the note
 * stands in it as an editable field, so what is sent is what the dialog shows (the way on from a
 * refused approval, N7). Opened over the Reviews modal, it owns the Escape pressed inside it
 * (`useNestedDialogEscape`).
 */
export function CommentDecisionDialog({
  text,
  destructive,
  note,
  onNote,
  onOpenChange,
  run,
  refusal,
  wayOn,
  onDone,
  onStale,
  keepFocus,
}: {
  /** DG-610: set before closing when the caller places focus itself, once. */
  keepFocus?: RefObject<boolean>;
  text: DecisionText | null;
  destructive: boolean;
  note?: string;
  /** With `note`: the note is shown in the dialog as an editable field, and edits go here. */
  onNote?: (note: string) => void;
  onOpenChange: (open: boolean) => void;
  run: (comment: string) => Promise<boolean>;
  refusal: (caught: unknown) => {
    message: string;
    stale: boolean;
    /** Doing it again cannot help: the content itself is refused (`validation-failed`). */
    blocked?: boolean;
  };
  /** The way on from a `blocked` refusal, when this decision has one (Request changes). */
  wayOn?: { label: string; run: () => void } | undefined;
  onDone: () => void;
  onStale: () => void;
}) {
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [pending, setPending] = useState(false);
  const open = text !== null;
  const content = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  useNestedDialogEscape(open, content, () => {
    if (!pending) onOpenChange(false);
  });
  useEffect(() => {
    if (open) {
      setComment("");
      setError(null);
      setStale(false);
      setBlocked(false);
      setPending(false);
    }
  }, [open, text?.title]);

  const confirm = async () => {
    if (!open || pending) return;
    const value = (note ?? comment).trim();
    if (!PLAIN_TEXT.test(value) || [...value].length > 4000)
      return setError(REVIEW_LABELS.invalidText);
    setPending(true);
    setError(null);
    try {
      if (await run(value)) onDone();
    } catch (caught) {
      const refused = refusal(caught);
      setStale(refused.stale);
      setBlocked(refused.blocked === true);
      setError(refused.message);
    } finally {
      setPending(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!pending) onOpenChange(next);
      }}
    >
      <DialogContent
        // It has no trigger for Radix to go back to, so a keyboard user would land on the body.
        onOpenAutoFocus={() => {
          opener.current = document.activeElement as HTMLElement | null;
        }}
        onCloseAutoFocus={(event) => {
          if (keepFocus?.current) {
            keepFocus.current = false;
            event.preventDefault();
          } else if (opener.current?.isConnected) {
            event.preventDefault();
            opener.current.focus();
          }
          opener.current = null;
        }}
        ref={content}
        data-slot="managed-decision"
        className="sm:max-w-md"
      >
        <DialogHeader>
          <DialogTitle>
            {blocked ? REVIEW_LABELS.blockedTitle : text?.title}
          </DialogTitle>
          <DialogDescription>
            {blocked ? REVIEW_LABELS.blockedDescription : text?.description}
          </DialogDescription>
        </DialogHeader>
        {note === undefined || onNote || error ? (
          <div className="flex flex-col gap-2">
            {note !== undefined && onNote ? (
              <>
                <Label htmlFor="managed-decision-note">
                  {REVIEW_LABELS.comment}
                </Label>
                <Textarea
                  id="managed-decision-note"
                  data-slot="managed-decision-note"
                  rows={3}
                  value={note}
                  aria-describedby="managed-decision-hint"
                  onChange={(event) => onNote(event.target.value)}
                />
                <Text variant="meta" tone="muted" id="managed-decision-hint">
                  {REVIEW_LABELS.commentHint}
                </Text>
              </>
            ) : note === undefined ? (
              <>
                <Label htmlFor="managed-decision-comment">
                  {REVIEW_LABELS.comment}
                </Label>
                <Textarea
                  id="managed-decision-comment"
                  rows={3}
                  value={comment}
                  aria-describedby="managed-decision-hint"
                  onChange={(event) => setComment(event.target.value)}
                />
                <Text variant="meta" tone="muted" id="managed-decision-hint">
                  {REVIEW_LABELS.commentHint}
                </Text>
              </>
            ) : null}
            {error && blocked ? (
              <Alert variant="destructive" data-slot="managed-decision-blocked">
                <TriangleAlert aria-hidden="true" />
                <AlertDescription>{refusalDetail(error)}</AlertDescription>
              </Alert>
            ) : error ? (
              <div role="alert" className="flex flex-col items-start gap-2">
                <p className="text-meta text-destructive-text">{error}</p>
                {stale ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      onOpenChange(false);
                      onStale();
                    }}
                  >
                    {REVIEW_LABELS.reload}
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
        <DialogFooter>
          <Button
            variant="outline"
            disabled={pending}
            onClick={() => onOpenChange(false)}
          >
            {REVIEW_LABELS.cancel}
          </Button>
          {blocked && wayOn ? (
            // Refused for its content: the way on is what can be done, so it carries the colour
            // and the refused confirm steps back to an outline (critic round 3, POLISH 1).
            <Button
              variant="default"
              data-slot="managed-decision-way-on"
              onClick={wayOn.run}
            >
              {wayOn.label}
            </Button>
          ) : null}
          <Button
            variant={
              blocked ? "outline" : destructive ? "destructive" : "default"
            }
            aria-busy={pending || undefined}
            disabled={blocked}
            data-slot="managed-decision-confirm"
            onClick={() => void confirm()}
          >
            {pending ? REVIEW_LABELS.working : text?.confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
