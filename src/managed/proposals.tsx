/**
 * DG-76 on the document page: submit the current draft for approval, and the document's
 * publication history.
 *
 * A proposal goes to the diagram owner or a folder owner, who approves it on its review page.
 * DG-197: the step names the draft it proposes and its reviewers; someone who may approve their
 * own change is told so, and Publish now proposes and approves at once (`approveOwnChange`).
 * Restoring an old version only makes a new draft; publishing that draft goes through this same
 * proposal.
 */
import { whiteboardReusedIdRefusal } from "../whiteboard/approval-refusal";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Dialog,
  Label,
  StatePanel,
  Text,
  Textarea,
  toast,
} from "@elabs-ai/components-ui";
import { TriangleAlert } from "lucide-react";
import { managedPath } from "../state/managed-path";
import { toHash } from "../routes/use-hash";
import { ProposalComparePreview } from "./proposal-compare-preview";
import { folderPath } from "./folder-path";
import { DialogShell } from "../shell/dialog-shell";
import { TWO_PANE_HEIGHT_CLASS } from "../shell/dialog-sizes";
import {
  explainedConflict,
  isManagedApiError,
  managedErrorMessage,
  type CreateProposalInput,
} from "./client";
import { AREA_LABELS } from "./areas";
import {
  PLAIN_TEXT,
  type ManagedDocument,
  type ManagedRevision,
  type Publication,
} from "./guards";
import { formatWhen, useManagedSession } from "./session";
import {
  managedClient,
  managedNavActions,
  managedNavStore,
  useKnownFolders,
  useManagedNav,
} from "./store";
import { createPager, usePager } from "./pager";
import { LOADER_TIMEOUT_MS } from "./timed-loader";
import { LoadFailure, LoadFailureLine } from "./load-failure";
import {
  PUBLICATION_LINK_LABELS,
  publicationLinkUrl,
} from "./publication-link";
import {
  NEW_DESIGN_WORDS,
  PUBLISH_LABELS,
  publicDestinations,
} from "./publish-to-public";
import { PersonButton } from "./person-card";
import {
  FactCard,
  KindIcon,
  PublicFolderChooser,
  PublishItems,
  PublishSide,
  PublishStepper,
  PUBLISH_STEPS_LABELS as S,
  StepHeading,
  STEPS_FULL_BODY,
  STEPS_MAIN_PANE,
  STEPS_SPLIT_BODY,
  type CoOwner,
  type PublishItem,
  type PublishStepId,
} from "./publish-steps";
import { unfinishedSlides } from "../../server/managed/story-save-problems.mjs";
import { PUBLISH_COPY, proposeCopy } from "../shell/copy";
import { approvesOwnProposal } from "./self-approval";
import { requestDocumentRefresh } from "./document-refresh";
import {
  PublishTableSection,
  usePublishTable,
  type PublishTable,
} from "./tables/publish-table";
import { viewSaveMessage } from "./tables/table-view-save";
import { withNamesWritten } from "./tables/labels";
import {
  PUBLISH_STEP_LABELS,
  approveOwnChange,
  folderChain,
  folderReviewers,
  mirrorFolderId,
  proposeStep,
  reviewerText,
} from "./publish-step";
import {
  OVER_THE_DIALOG,
  reviewsActions,
  timeToRead,
} from "../reviews/reviews-store";

/** A story with an empty required area may be reviewed; it cannot be approved until filled. */
export const UNFINISHED_SUBMIT_LABELS = {
  title: (count: number) =>
    count === 1
      ? "One stop is not filled yet"
      : `${count} stops are not filled yet`,
  why: "It can be reviewed, but not approved until filled.",
  more: (count: number) => `And ${count} more.`,
  action: "Submit anyway",
} as const;

const SHOWN_UNFINISHED = 5;

/** The sentences of a story's unfinished slides, as its save stored them. */
export function unfinishedOfHead(
  document: Pick<ManagedDocument, "kind">,
  head: Pick<ManagedRevision, "diagnostics">,
): string[] {
  return document.kind === "story" ? unfinishedSlides(head) : [];
}

export function UnfinishedSubmitWarning({
  sentences = [],
  stories,
  slot = "managed-submit-unfinished",
  stops = stories
    ? stories.reduce((sum, story) => sum + story.sentences.length, 0)
    : sentences.length,
}: {
  /** One row each: a stop's sentence (one story's submit, a reviewer's entry). */
  sentences?: readonly string[];
  /**
   * A folder's check (N9): one row per story, its title on a line of its own and its stops'
   * sentences under it, as the held direct publication shows them (critic round 3, POLISH 4).
   */
  stories?: readonly { title: string; sentences: readonly string[] }[];
  /** Where it stands: the submit dialogs, a reviewer's proposal entry (N8), a folder's check. */
  slot?: string;
  /** How many stops the rows name, for the title; one per sentence unless said. */
  stops?: number;
}) {
  const rows = stories ?? sentences;
  if (!rows.length) return null;
  const more = rows.length - SHOWN_UNFINISHED;
  return (
    <Alert
      variant="warning"
      data-slot={slot}
      // brand-ui's Alert inks its icon with the text; the triangle keeps its amber (N6).
      className="shrink-0 [&>svg]:text-warning-text"
    >
      <TriangleAlert aria-hidden="true" className="text-warning-text" />
      <AlertTitle>{UNFINISHED_SUBMIT_LABELS.title(stops)}</AlertTitle>
      {/* A folder's rows take the held alert's ink and spacing: the story's name anchors its
          row, its stops stay quiet under it, the why line stands apart (critic round 4). */}
      <AlertDescription className={stories ? "text-foreground" : undefined}>
        <ul
          className={
            stories
              ? "m-0 flex list-none flex-col gap-2 p-0"
              : "flex flex-col gap-0.5"
          }
        >
          {stories
            ? stories.slice(0, SHOWN_UNFINISHED).map((story, index) => (
                <li key={`${index}-${story.title}`} className="min-w-0">
                  <span className="block font-medium [overflow-wrap:anywhere]">
                    {story.title}
                  </span>
                  {story.sentences.map((sentence) => (
                    <span
                      key={sentence}
                      className="block text-meta text-muted-foreground"
                    >
                      {sentence}
                    </span>
                  ))}
                </li>
              ))
            : sentences
                .slice(0, SHOWN_UNFINISHED)
                .map((sentence) => <li key={sentence}>{sentence}</li>)}
          {more > 0 ? <li>{UNFINISHED_SUBMIT_LABELS.more(more)}</li> : null}
        </ul>
        <p className={stories ? "mt-2" : undefined}>
          {UNFINISHED_SUBMIT_LABELS.why}
        </p>
      </AlertDescription>
    </Alert>
  );
}

export const PROPOSAL_LABELS = {
  /** Someone who cannot approve their own change; `proposeCopy` gives an approver's words. */
  submit: PUBLISH_COPY.propose,
  submitTitle: PUBLISH_COPY.proposeTitle,
  submitDescription:
    "The diagram owner or a folder owner reviews this draft. Readers see it only after it is approved.",
  summary: "What changed",
  summaryHint: "A short note for the reviewer (optional).",
  tooLong: "Use at most 4,000 characters.",
  invalidText: "Remove unsupported characters.",
  send: "Submit",
  sending: "Submitting…",
  cancel: "Cancel",
  submitted: PUBLISH_COPY.proposed,
  notPublishedDetail: "It is waiting in Reviews.",
  invalidDraft: "Fix the problems in this draft before submitting it.",
  publications: PUBLISH_COPY.versions,
  publicationsDescription:
    "Every approved publication of this diagram, newest first.",
  notPublished: "This diagram has not been published yet.",
  loading: "Loading publications…",
  failed: "Publications could not be loaded",
  retry: "Try again",
  more: "Load older publications",
  number: (n: number) => `Version ${n}`,
  current: "Current",
  authoredBy: (name: string) => `Proposed by ${name}`,
  approvedBy: (name: string) => `approved by ${name}`,
  /** The two cards' lines; each card is titled with the person's name. */
  authoredCard: "Proposed this",
  approvedCard: "Approved this",
} as const;

/** DG-136: the strings that name a Markdown document (kind `doc`) where they differ. */
export const DOCUMENT_PROPOSAL_LABELS = {
  ...PROPOSAL_LABELS,
  submitDescription:
    "The document owner or a folder owner reviews this draft. Readers see it only after it is approved.",
  publicationsDescription:
    "Every approved publication of this document, newest first.",
  notPublished: "This document has not been published yet.",
} as const;

/** DG-145: the strings that name an Image asset where they differ. */
export const IMAGE_PROPOSAL_LABELS = {
  ...PROPOSAL_LABELS,
  submitDescription:
    "The image owner or a folder owner reviews this draft. Readers see it only after it is approved.",
  publicationsDescription:
    "Every approved publication of this image, newest first.",
  notPublished: "This image has not been published yet.",
} as const;

/** DG-260: the strings that name a Project where they differ. */
export const PROJECT_PROPOSAL_LABELS = {
  ...PROPOSAL_LABELS,
  submitDescription:
    "The project owner or a folder owner reviews this draft. Readers see it only after it is approved.",
  publicationsDescription:
    "Every approved publication of this project, newest first.",
  notPublished: "This project has not been published yet.",
} as const;

/** DG-256: the same strings for a Product's file. */
export const PRODUCT_PROPOSAL_LABELS = {
  ...PROPOSAL_LABELS,
  submitDescription:
    "An administrator or a folder owner reviews this draft. Readers see it only after it is approved.",
  publicationsDescription:
    "Every approved publication of this product, newest first.",
  notPublished: "This product has not been published yet.",
} as const;

/** DG-326: the same strings for a design's file (a theme, a story design, a document design). */
export const DESIGN_PROPOSAL_LABELS = {
  ...PROPOSAL_LABELS,
  submitDescription:
    "A design owner of this section reviews this draft. Readers see it only after it is approved.",
  publicationsDescription:
    "Every approved version of this design, newest first.",
  notPublished: "This design has no approved version yet.",
} as const;

/** DG-547: the same strings for a theme package, approved by the owners of what it changes. */
export const PACKAGE_PROPOSAL_LABELS = {
  ...DESIGN_PROPOSAL_LABELS,
  submitDescription:
    "The design owners of every design it changes review the package as one. Readers see it only after it is approved.",
  publicationsDescription:
    "Every approved version of this theme package, newest first.",
  notPublished: "This theme package has no approved version yet.",
} as const;

/** DG-588: the same strings for a table and a workbook. */
export const TABLE_PROPOSAL_LABELS = {
  ...PROPOSAL_LABELS,
  submitDescription:
    "The table owner or a folder owner reviews this change. Readers see it only after it is approved.",
  publicationsDescription:
    "Every approved publication of this table, newest first.",
  notPublished: "This table has not been published yet.",
} as const;
export const WORKBOOK_PROPOSAL_LABELS = {
  ...PROPOSAL_LABELS,
  submitDescription:
    "The workbook owner or a folder owner reviews this change. Readers see it only after it is approved.",
  publicationsDescription:
    "Every approved publication of this workbook, newest first.",
  notPublished: "This workbook has not been published yet.",
} as const;

/** The proposal and publication strings for a document of `kind`. */
export function proposalLabels(
  kind: ManagedDocument["kind"],
):
  | typeof PROPOSAL_LABELS
  | typeof DOCUMENT_PROPOSAL_LABELS
  | typeof IMAGE_PROPOSAL_LABELS
  | typeof PROJECT_PROPOSAL_LABELS
  | typeof PRODUCT_PROPOSAL_LABELS
  | typeof DESIGN_PROPOSAL_LABELS
  | typeof PACKAGE_PROPOSAL_LABELS
  | typeof TABLE_PROPOSAL_LABELS
  | typeof WORKBOOK_PROPOSAL_LABELS {
  if (kind === "image") return IMAGE_PROPOSAL_LABELS;
  if (kind === "project") return PROJECT_PROPOSAL_LABELS;
  if (kind === "product") return PRODUCT_PROPOSAL_LABELS;
  if (kind === "table") return TABLE_PROPOSAL_LABELS;
  if (kind === "workbook") return WORKBOOK_PROPOSAL_LABELS;
  if (
    kind === "theme" ||
    kind === "story-template" ||
    kind === "document-design"
  )
    return DESIGN_PROPOSAL_LABELS;
  if (kind === "design-package") return PACKAGE_PROPOSAL_LABELS;
  return kind === "doc" ? DOCUMENT_PROPOSAL_LABELS : PROPOSAL_LABELS;
}

export const PUBLICATION_PAGE_LIMIT = 20;

/**
 * The `CreateProposal` body for a document's head revision. A private copy proposes to its
 * source document (immutable lineage); a Personal document published into Public proposes to
 * that Public document (DG-128); any other shared document proposes to itself. The review base
 * is the one the revision carries, which the server checks against the current publication.
 * With `targetFolderId` it proposes a new document into that Public folder instead (Publish
 * to Public…), which has no base.
 */
export function proposalInput(
  document: Pick<ManagedDocument, "id" | "lineage" | "publishedAs">,
  head: Pick<ManagedRevision, "id" | "reviewBasePublicationId">,
  summary: string,
  targetFolderId?: string,
): CreateProposalInput {
  const common = {
    submittedDocumentId: document.id,
    submittedRevisionId: head.id,
    summary,
  };
  return targetFolderId !== undefined
    ? { ...common, targetFolderId, expectedPublicationId: null }
    : {
        ...common,
        targetDocumentId:
          document.lineage?.sourceDocumentId ??
          document.publishedAs ??
          document.id,
        expectedPublicationId: head.reviewBasePublicationId,
      };
}

/**
 * Suggest changes… (Publish… for someone who may approve their own change) and, with
 * `toPublic`, Publish to Public…, which goes in steps (owner request 2026-11-06): Where in
 * Public, then Review and send. A product or a project has one section to go to, so it has the
 * Review step alone.
 */
export function SubmitProposalDialog(props: SubmitProposalProps) {
  return props.toPublic ? (
    <PublishDocumentDialog {...props} />
  ) : (
    <SuggestChangesDialog {...props} />
  );
}

interface SubmitProposalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  document: ManagedDocument;
  head: ManagedRevision;
  toPublic?: boolean;
  /** Where focus goes on close; the dialog is opened from a menu item, which is gone by then. */
  onCloseAutoFocus?: (event: Event) => void;
}

/**
 * The note, the error and one submit of a proposal for `head`, into `targetFolderId` when it
 * is given. Someone who may approve their own change publishes at once (`selfApproval`).
 */
function useProposalSubmit({
  open,
  onOpenChange,
  document,
  head,
  selfApproval,
  table = null,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  document: ManagedDocument;
  head: ManagedRevision;
  selfApproval: boolean;
  /** DG-588: a table's rows and the answers about the tables it shows. */
  table?: PublishTable | null;
}) {
  const [summary, setSummary] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  useEffect(() => {
    if (open) {
      setSummary("");
      setError(null);
      inFlight.current = false;
      setPending(false);
    }
  }, [open]);

  const send = async (targetFolderId?: string) => {
    // One request per submit, even if the form is submitted twice in one tick.
    if (pending || inFlight.current) return;
    const text = summary.trim();
    if (!PLAIN_TEXT.test(text)) return setError(PROPOSAL_LABELS.invalidText);
    if ([...text].length > 4000) return setError(PROPOSAL_LABELS.tooLong);
    inFlight.current = true;
    setPending(true);
    setError(null);
    try {
      const client = managedClient();
      const ready = await table?.prepare();
      const proposal = await client.submitProposal({
        ...proposalInput(document, ready?.head ?? head, text, targetFolderId),
        ...ready?.said,
      });
      // DG-547: submitting a theme package saved its designs' new versions into the drafts.
      if (document.kind === "design-package") requestDocumentRefresh();
      const outcome = selfApproval
        ? await approveOwnChange(client, proposal)
        : null;
      if (outcome?.kind === "published") {
        const said = withNamesWritten(
          PUBLISH_STEP_LABELS.published(outcome.number),
          outcome.namesWritten,
        );
        toast.success(said, {
          ...OVER_THE_DIALOG,
          duration: timeToRead(said),
        });
      } else if (outcome) {
        const why = outcome.error
          ? (whiteboardReusedIdRefusal(outcome.error) ??
            explainedConflict(outcome.error) ??
            managedErrorMessage(outcome.error))
          : PROPOSAL_LABELS.notPublishedDetail;
        toast.error(PUBLISH_STEP_LABELS.notPublished, {
          ...OVER_THE_DIALOG,
          description: why,
          duration: timeToRead(`${PUBLISH_STEP_LABELS.notPublished} ${why}`),
        });
      } else toast.success(PROPOSAL_LABELS.submitted, OVER_THE_DIALOG);
      onOpenChange(false);
      // DG-215: the review opens in the Reviews modal, over the page.
      reviewsActions.open({ selection: { kind: "proposal", id: proposal.id } });
    } catch (caught) {
      setError(explainedConflict(caught) ?? refusedTable(caught));
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  };
  return { summary, setSummary, error, setError, pending, send };
}

/** Each sentence the server answers about a table's rows and sources, else the plain message. */
const refusedTable = (caught: unknown): string =>
  isManagedApiError(caught) && caught.problems.length > 0
    ? caught.problems.map(({ message }) => message).join(" ")
    : viewSaveMessage(caught);

/** "Draft saved … by …", as History names the head revision. */
function revisionText(head: ManagedRevision, me: string | null) {
  return head.createdAt
    ? PUBLISH_STEP_LABELS.revision(
        formatWhen(head.createdAt),
        // As History names it (`revisionAuthor`): the server sends no author name yet.
        head.actorId === me ? "you" : (head.author?.displayName ?? null),
      )
    : null;
}

function SuggestChangesDialog({
  open,
  onOpenChange,
  document,
  head,
  onCloseAutoFocus,
}: SubmitProposalProps) {
  const session = useManagedSession();
  const folders = useKnownFolders();
  const unfinished = unfinishedOfHead(document, head);
  // An approval would be refused: an unfinished story goes to a review even for someone who
  // could approve their own change, which they do once it is filled.
  const approve =
    unfinished.length === 0 && approvesOwnProposal(session, document, folders);
  const proposeTitle = proposeCopy(approve).title;
  const step = proposeStep(approve);
  const me = session?.subject.id ?? null;
  // Named only where the proposal goes to this document itself (`proposalInput`): a private
  // copy's source and a Public copy are not loaded here, so those say who reviews in general.
  const reviewers = step.selfApproval
    ? null
    : document.lineage?.sourceDocumentId
      ? PUBLISH_STEP_LABELS.reviewersOfOriginal
      : document.publishedAs
        ? PUBLISH_STEP_LABELS.reviewersOfPublic
        : reviewerText(
            folderReviewers(me, folders, document.folderId, {
              id: document.ownerId,
              display: document.owner ?? null,
            }),
          );
  const table = usePublishTable({ open, document, head, me });
  const { summary, setSummary, error, pending, send } = useProposalSubmit({
    table,
    open,
    onOpenChange,
    document,
    head,
    selfApproval: Boolean(step.selfApproval),
  });
  const revision = revisionText(head, me);
  const targetId =
    document.lineage?.sourceDocumentId ?? document.publishedAs ?? document.id;
  const [original, setOriginal] = useState<ManagedDocument | null>(null);
  const [targetFailure, setTargetFailure] = useState<{
    message: string;
    retry: boolean;
  } | null>(null);
  const [targetAttempt, setTargetAttempt] = useState(0);
  const [compareOpen, setCompareOpen] = useState(false);
  useEffect(() => {
    if (!open) setCompareOpen(false);
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setOriginal(targetId === document.id ? document : null);
    setTargetFailure(null);
    if (targetId !== document.id) {
      void managedClient()
        .getDocument(targetId, controller.signal)
        .then(
          ({ value }) => {
            if (!controller.signal.aborted) setOriginal(value);
          },
          (caught) => {
            if (!controller.signal.aborted)
              setTargetFailure({
                message: managedErrorMessage(caught),
                retry:
                  !isManagedApiError(caught) ||
                  ![401, 403, 404].includes(caught.status),
              });
          },
        );
    }
    return () => controller.abort();
  }, [open, targetId, document, targetAttempt]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogShell
        data-slot="managed-submit"
        size="md"
        onCloseAutoFocus={onCloseAutoFocus}
        title={proposeTitle}
        description={
          step.selfApproval ?? proposalLabels(document.kind).submitDescription
        }
        bodyClassName="flex flex-col gap-4"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          void send();
        }}
        secondary={{ label: PROPOSAL_LABELS.cancel }}
        primary={{
          label: pending
            ? step.busy
            : unfinished.length
              ? UNFINISHED_SUBMIT_LABELS.action
              : step.primary,
          busy: pending,
          disabled: table !== null && !table.ready,
        }}
      >
        <UnfinishedSubmitWarning sentences={unfinished} />
        <div
          className="flex flex-col gap-1 rounded-md border border-border p-3"
          data-slot="proposal-target"
        >
          <Text variant="meta" tone="muted">
            Changes proposed to
          </Text>
          {original ? (
            <>
              <a
                className="font-medium underline underline-offset-4 focus-ring"
                href={toHash({
                  kind: "managed",
                  view: "document",
                  id: original.id,
                })}
              >
                {original.title}
              </a>
              <Text variant="meta" tone="muted">
                {folderPath(original.folderId, folders) ??
                  "Folder location unavailable"}
              </Text>
              {document.lineage?.sourceRevisionId ? (
                <a
                  className="text-meta underline underline-offset-4 focus-ring"
                  href={toHash({
                    kind: "doc",
                    path: managedPath(original.id),
                    history: document.lineage.sourceRevisionId,
                  })}
                >
                  Open the original version this copy started from
                </a>
              ) : null}
            </>
          ) : (
            <div className="flex flex-col gap-2">
              <Text tone="muted">
                {targetFailure ? targetFailure.message : "Loading original…"}
              </Text>
              {targetFailure?.retry ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setTargetAttempt((value) => value + 1)}
                >
                  Retry original
                </Button>
              ) : null}
            </div>
          )}
        </div>
        {table ? <PublishTableSection {...table.section} /> : null}
        {revision ? (
          <Text variant="meta" data-slot="managed-proposal-revision">
            {revision}
          </Text>
        ) : null}
        {reviewers ? (
          <Text variant="meta" data-slot="managed-proposal-reviewers">
            {reviewers}
          </Text>
        ) : null}
        {head.reviewBasePublicationId ? (
          <>
            <Button
              type="button"
              variant="outline"
              className="self-start"
              onClick={() => setCompareOpen(true)}
            >
              Compare proposed changes
            </Button>
            <ProposalComparePreview
              open={open && compareOpen}
              onOpenChange={setCompareOpen}
              publicationId={head.reviewBasePublicationId}
              head={head}
              markdown={document.kind === "doc"}
              location={
                original ? folderPath(original.folderId, folders) : null
              }
            />
          </>
        ) : (
          <Text variant="meta" tone="muted">
            This proposal has no earlier published version to compare.
          </Text>
        )}
        <div className="flex flex-col gap-2">
          <Label htmlFor="managed-proposal-summary">
            {PROPOSAL_LABELS.summary}
          </Label>
          <Textarea
            id="managed-proposal-summary"
            rows={4}
            value={summary}
            aria-describedby={
              error
                ? "managed-proposal-hint managed-proposal-error"
                : "managed-proposal-hint"
            }
            aria-invalid={error !== null || undefined}
            onChange={(event) => setSummary(event.target.value)}
          />
          <Text variant="meta" tone="muted" id="managed-proposal-hint">
            {table?.missing ?? PROPOSAL_LABELS.summaryHint}
          </Text>
          {error ? (
            <p
              id="managed-proposal-error"
              role="alert"
              className="text-meta text-destructive-text"
            >
              {error}
            </p>
          ) : null}
        </div>
      </DialogShell>
    </Dialog>
  );
}

/**
 * Publish to Public… for one document: Where (the Public folders its kind may go into, as a
 * searchable tree; the Catalog area's for a catalog entry) and Review and send. It always asks
 * a reviewer of the Public folder; it never publishes at once.
 */
function PublishDocumentDialog({
  open,
  onOpenChange,
  document,
  head,
  onCloseAutoFocus,
}: SubmitProposalProps) {
  const session = useManagedSession();
  const folders = useKnownFolders();
  const me = session?.subject.id ?? null;
  const kind = document.kind;
  const unfinished = unfinishedOfHead(document, head);
  // DG-299: a catalog entry is proposed into the Catalog area, everything else into Public.
  const catalog = kind === "catalog-entry";
  const area = useManagedNav((s) => (catalog ? s.catalog.area : s.public.area));
  const status = useManagedNav((s) =>
    catalog ? s.catalog.status : s.public.status,
  );
  // A product, a project or a new design (DG-327, DG-548: its Design section) has one section;
  // what it is decides where it goes.
  const design = NEW_DESIGN_WORDS[kind];
  const only = kind === "product" || kind === "project" || design !== undefined;
  const steps: PublishStepId[] = only ? ["review"] : ["where", "review"];
  const [step, setStep] = useState(0);
  const [folderId, setFolderId] = useState("");
  const table = usePublishTable({ open, document, head, me });
  const { summary, setSummary, error, setError, pending, send } =
    useProposalSubmit({
      table,
      open,
      onOpenChange,
      document,
      head,
      selfApproval: false,
    });
  useEffect(() => {
    if (!open) return;
    setStep(0);
    setFolderId("");
    // As in Move to…: the area may never have loaded (a direct link, a phone's closed
    // navigation), and subfolders deeper than the area list come from the folder index.
    const state = managedNavStore.get();
    if (catalog) {
      if (state.catalog.status === "idle") void managedNavActions.loadCatalog();
    } else if (state.public.status === "idle")
      void managedNavActions.loadPublic();
    void managedNavActions.loadIndex();
  }, [open, catalog]);

  const options = useMemo(
    () => publicDestinations(kind, area, folders),
    [kind, area, folders],
  );
  // While nothing is chosen, the mirror of the document's folder is (a product or a project:
  // its one section); a choice is never replaced.
  useEffect(() => {
    if (!open || folderId || options.length === 0) return;
    const first = only
      ? (options.find((option) => option.depth === 0)?.folder.id ?? "")
      : mirrorFolderId(document.folderId, folders, options, kind);
    if (first) setFolderId(first);
  }, [open, options, folders, folderId, document.folderId, kind, only]);

  const offered = useMemo(
    () => new Set(options.map((option) => option.folder.id)),
    [options],
  );
  const destination = folderId
    ? (folders.find((folder) => folder.id === folderId) ?? null)
    : null;
  /** The names from the area down to the chosen folder, as the Review step and side show them. */
  const path = useMemo(() => {
    if (!folderId) return [];
    return [
      catalog
        ? AREA_LABELS.catalog
        : design
          ? PUBLISH_LABELS.designArea
          : AREA_LABELS.public,
      // DG-299: the Catalog root is itself offered; the area's name already says it.
      ...folderChain(folders, folderId)
        .filter((f) => offered.has(f.id) && f.slot !== "catalog-root")
        .reverse()
        .map((f) => f.name),
    ];
  }, [folders, folderId, offered, catalog, design]);
  /** The owner of the Public folder it goes into becomes a co-owner (a section has none). */
  const coOwner: CoOwner | null =
    destination &&
    !destination.slot &&
    destination.owner &&
    destination.owner.id !== me
      ? {
          subjectId: destination.owner.id,
          name: destination.owner.displayName,
          folder: destination.name,
        }
      : null;
  const reviewers = folderId
    ? (reviewerText(folderReviewers(me, folders, folderId)) ??
      PUBLISH_LABELS.reviewers)
    : null;

  const current = steps[Math.min(step, steps.length - 1)]!;
  const last = step >= steps.length - 1;
  const title =
    kind === "product"
      ? PUBLISH_LABELS.titleProduct
      : kind === "project"
        ? PUBLISH_LABELS.titleProject
        : kind === "table"
          ? PUBLISH_LABELS.titleTable
          : kind === "workbook"
            ? PUBLISH_LABELS.titleWorkbook
            : (design?.title ?? PUBLISH_LABELS.titleDocument);
  const revision = revisionText(head, me);
  const hint =
    current === "where"
      ? destination
        ? S.footerGoesTo(destination.name)
        : S.footerChoose
      : (table?.missing ?? design?.reviewFooter ?? S.reviewFooter);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!last) {
      // Enter in the search, or Next: on to the next step once a folder is chosen.
      if (current === "where" && !folderId)
        return setError(PUBLISH_LABELS.choose);
      setStep((at) => Math.min(steps.length - 1, at + 1));
      setError(null);
      return;
    }
    if (!folderId) return setError(PUBLISH_LABELS.choose);
    if (table && !table.ready) return;
    void send(folderId);
  };

  const item: PublishItem = {
    key: document.id,
    name: document.title,
    icon: <KindIcon kind={kind} />,
    tag: "new",
    group: "create",
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!pending) onOpenChange(next);
      }}
    >
      <DialogShell
        data-slot="managed-publish-public"
        data-step={current}
        size="xl"
        className={TWO_PANE_HEIGHT_CLASS}
        onCloseAutoFocus={onCloseAutoFocus}
        title={title}
        description={
          design?.description ??
          (table ? PUBLISH_LABELS.descriptionTable : PUBLISH_LABELS.description)
        }
        headerContent={
          <PublishStepper
            steps={steps}
            step={step}
            onStep={(index) => {
              setStep(index);
              setError(null);
            }}
          />
        }
        bodyClassName={
          current === "review" ? STEPS_FULL_BODY : STEPS_SPLIT_BODY
        }
        footerStart={
          error ? (
            <p
              id="managed-proposal-error"
              role="alert"
              className="text-meta text-destructive-text"
            >
              {error}
            </p>
          ) : (
            <Text variant="meta" tone="muted">
              {hint}
            </Text>
          )
        }
        onSubmit={submit}
        secondary={
          step === 0
            ? { label: PROPOSAL_LABELS.cancel, disabled: pending }
            : {
                label: S.back,
                closes: false,
                disabled: pending,
                onClick: () => {
                  setStep((at) => Math.max(0, at - 1));
                  setError(null);
                },
              }
        }
        primary={
          last
            ? {
                label: pending
                  ? PUBLISH_LABELS.sending
                  : unfinished.length
                    ? UNFINISHED_SUBMIT_LABELS.action
                    : PUBLISH_LABELS.send,
                busy: pending,
                disabled: !folderId || (table !== null && !table.ready),
              }
            : { label: S.next, disabled: !folderId }
        }
      >
        {current === "where" ? (
          <>
            <PublishSide
              icon={<KindIcon kind={kind} className="size-4" />}
              name={document.title}
              meta={revision}
              path={path.length > 0 ? path : null}
              coOwner={coOwner}
            />
            <section key="where" className={STEPS_MAIN_PANE}>
              <StepHeading
                title={S.whereTitle}
                hint={S.whereHint(PUBLISH_LABELS.noun[kind])}
              />
              <PublicFolderChooser
                options={options}
                value={folderId}
                onChange={(next) => {
                  if (!offered.has(next)) return;
                  setFolderId(next);
                  setError(null);
                }}
                disabled={pending}
                catalog={catalog}
                status={
                  status === "error"
                    ? "failed"
                    : status === "idle" || status === "loading"
                      ? "loading"
                      : "ready"
                }
              />
            </section>
          </>
        ) : (
          <>
            <UnfinishedSubmitWarning sentences={unfinished} />
            <div className="grid shrink-0 gap-3 md:grid-cols-3">
              <FactCard
                label={S.goesTo}
                slot="managed-publish-public-path"
                onChange={
                  steps.includes("where")
                    ? () => {
                        setStep(steps.indexOf("where"));
                        setError(null);
                      }
                    : undefined
                }
              >
                {path.length > 1 ? (
                  <span className="text-muted-foreground">
                    {path.slice(0, -1).join(" › ")} ›{" "}
                  </span>
                ) : null}
                <b className="font-semibold">
                  {path[path.length - 1] ??
                    (status === "error"
                      ? S.failed
                      : options.length === 0 && status === "ready"
                        ? S.none
                        : S.loading)}
                </b>
              </FactCard>
              <FactCard label={S.steps.who}>
                {design?.who ?? PUBLISH_LABELS.whoText}
              </FactCard>
              <FactCard label={S.owners}>
                <span className="flex min-w-0 flex-col gap-1.5">
                  <span className="flex min-w-0 items-center gap-2">
                    {session ? (
                      <PersonButton
                        person={{
                          subjectId: session.subject.id,
                          name: session.subject.displayName,
                        }}
                        place="other"
                        line={design?.youOwn ?? S.youOwn}
                      />
                    ) : null}
                    <span className="min-w-0">
                      {design?.youOwn ?? S.youOwn}
                    </span>
                  </span>
                  {coOwner ? (
                    <span className="flex min-w-0 items-center gap-2">
                      <PersonButton
                        person={{
                          subjectId: coOwner.subjectId,
                          name: coOwner.name,
                        }}
                        place="other"
                        line={S.coOwnerFactCard(`“${coOwner.folder}”`, false)}
                      />
                      <span className="min-w-0">
                        {S.coOwnerFact(
                          coOwner.name,
                          `“${coOwner.folder}”`,
                          false,
                        )}
                      </span>
                    </span>
                  ) : null}
                </span>
              </FactCard>
            </div>
            <section className="flex shrink-0 flex-col gap-2">
              <h3 className="font-semibold">{S.whatGetsPublished}</h3>
              {table ? (
                <PublishTableSection {...table.section} />
              ) : (
                <PublishItems items={[item]} label={S.whatGetsPublished} />
              )}
              {revision ? (
                <Text variant="meta" data-slot="managed-proposal-revision">
                  {revision}
                </Text>
              ) : null}
              {reviewers ? (
                <Text
                  variant="meta"
                  tone="muted"
                  data-slot="managed-publish-reviewers"
                >
                  {reviewers}
                </Text>
              ) : null}
            </section>
            <section className="flex shrink-0 flex-col gap-1.5">
              <Label htmlFor="managed-proposal-summary">{S.note}</Label>
              <Textarea
                id="managed-proposal-summary"
                rows={3}
                value={summary}
                placeholder={S.notePlaceholder}
                disabled={pending}
                aria-describedby={
                  error
                    ? "managed-proposal-hint managed-proposal-error"
                    : "managed-proposal-hint"
                }
                aria-invalid={error !== null || undefined}
                onChange={(event) => setSummary(event.target.value)}
              />
              <Text variant="meta" tone="muted" id="managed-proposal-hint">
                {design?.noteHint ?? S.noteHint}
              </Text>
            </section>
          </>
        )}
      </DialogShell>
    </Dialog>
  );
}

/**
 * The document's approved publications, newest first, page by page: the Details panel's
 * Published tab (DG-190; it was the Published versions sheet). It loads while `open`; a page
 * that has not answered after 8 seconds shows "Could not load" with Retry.
 */
export function PublicationsList({
  open,
  document,
}: {
  /** The tab is shown: (re)load from the first page. */
  open: boolean;
  document: ManagedDocument;
}) {
  const published = document.publicationId !== null;
  const pager = useMemo(
    () =>
      createPager<Publication>(
        (cursor, signal) =>
          managedClient().listPublications(document.id, {
            cursor,
            limit: PUBLICATION_PAGE_LIMIT,
            signal,
          }),
        { timeoutMs: LOADER_TIMEOUT_MS },
      ),
    [document.id],
  );
  const { items, cursor, status, error } = usePager<Publication>(pager);
  useEffect(() => {
    if (!open || !published) return;
    void pager.load();
    return () => pager.abort();
  }, [open, published, pager, document.publicationId]);

  return (
    <div data-slot="managed-publications" className="flex flex-col gap-3">
      <Text variant="meta" tone="muted">
        {proposalLabels(document.kind).publicationsDescription}
      </Text>
      <div>
        {!published ? (
          <Text tone="muted">{proposalLabels(document.kind).notPublished}</Text>
        ) : status === "error" && items.length === 0 ? (
          <LoadFailure message={error} onRetry={() => void pager.retry()} />
        ) : items.length === 0 && status !== "ready" ? (
          <StatePanel kind="loading" title={PROPOSAL_LABELS.loading} />
        ) : items.length === 0 ? (
          <Text tone="muted">{proposalLabels(document.kind).notPublished}</Text>
        ) : (
          <ol
            aria-label={PROPOSAL_LABELS.publications}
            className="flex flex-col gap-2"
          >
            {items.map((publication) => (
              <li
                key={publication.id}
                data-slot="managed-publication"
                className="flex flex-col gap-1 rounded-md border border-border p-3"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">
                    {PROPOSAL_LABELS.number(publication.number)}
                  </span>
                  {publication.id === document.publicationId ? (
                    <Badge variant="info">{PROPOSAL_LABELS.current}</Badge>
                  ) : null}
                  <a
                    className="ml-auto text-meta underline underline-offset-4 focus-ring"
                    href={toHash({
                      kind: "managed",
                      view: "publication",
                      id: publication.id,
                    })}
                  >
                    Open published version
                  </a>
                  <Button
                    variant="outline"
                    size="sm"
                    aria-label={`${PUBLICATION_LINK_LABELS.copyLink}: ${PROPOSAL_LABELS.number(publication.number)}`}
                    onClick={() => {
                      void navigator.clipboard
                        .writeText(
                          publicationLinkUrl(publication.id, window.location),
                        )
                        .then(
                          () => toast.success(PUBLICATION_LINK_LABELS.copied),
                          () => toast.error(PUBLICATION_LINK_LABELS.copyFailed),
                        );
                    }}
                  >
                    {PUBLICATION_LINK_LABELS.copyLink}
                  </Button>
                </div>
                <time
                  dateTime={publication.createdAt}
                  className="text-meta text-muted-foreground"
                >
                  {formatWhen(publication.createdAt)}
                </time>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-meta">
                  <span className="inline-flex items-center gap-1">
                    <span className="-m-1 inline-flex shrink-0">
                      <PersonButton
                        person={{
                          subjectId: publication.author.id,
                          name: publication.author.displayName,
                        }}
                        size="2xs"
                        place="other"
                        line={PROPOSAL_LABELS.authoredCard}
                      />
                    </span>
                    {PROPOSAL_LABELS.authoredBy(publication.author.displayName)}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="-m-1 inline-flex shrink-0">
                      <PersonButton
                        person={{
                          subjectId: publication.approver.id,
                          name: publication.approver.displayName,
                        }}
                        size="2xs"
                        place="other"
                        line={PROPOSAL_LABELS.approvedCard}
                      />
                    </span>
                    {PROPOSAL_LABELS.approvedBy(
                      publication.approver.displayName,
                    )}
                  </span>
                </div>
              </li>
            ))}
          </ol>
        )}
        {published && items.length > 0 && status === "error" ? (
          <LoadFailureLine message={error} onRetry={() => void pager.retry()} />
        ) : null}
        {published && cursor && status !== "error" ? (
          <Button
            variant="outline"
            className="mt-3 w-full"
            disabled={status === "loading"}
            onClick={() => void pager.load(true)}
          >
            {status === "loading"
              ? PROPOSAL_LABELS.loading
              : PROPOSAL_LABELS.more}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
