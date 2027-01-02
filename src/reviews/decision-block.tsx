/**
 * DG-215 — the Decision block under a review's threads: the choices the server offers this
 * person (Approve and publish, Request changes, Reject, or the author's Withdraw), a note to
 * the author, and one button named by the choice. The button opens the confirmation the review
 * pages had (`CommentDecisionDialog`), which records it: a proposal's approval publishes
 * (`If-Match` from the review, a fresh `Idempotency-Key` per click), the other choices record
 * a decision; a folder publication's approval publishes its first batch, and (DG-341) the
 * review page keeps the rest going (`onPublishing`).
 *
 * Approving with open threads is allowed (supervisor 2026-10-27): the confirmation says how many
 * stay open on the published document.
 */
import { whiteboardReusedIdRefusal } from "../whiteboard/approval-refusal";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type RefObject,
} from "react";
import {
  Label,
  RadioGroup,
  RadioGroupItem,
  Text,
  Textarea,
  Button,
  toast,
} from "@elabs-ai/components-ui";
import { navigate } from "../routes/use-hash";
import {
  explainedConflict,
  isManagedApiError,
  managedErrorMessage,
} from "../managed/client";
import {
  FOLDER_REVIEW_LABELS,
  folderReviewActions,
  type FolderPublication,
} from "../managed/folder-publications";
import {
  APPROVAL_CHART_LABELS,
  type ShownCharts,
} from "../managed/approval-charts";
import type { Publication, Review, ReviewProposal } from "../managed/guards";
import {
  CommentDecisionDialog,
  REVIEW_LABELS,
  type DecisionText,
} from "../managed/reviews-view";
import { managedClient, managedNavActions } from "../managed/store";
import { withNamesWritten } from "../managed/tables/labels";
import { newUuid } from "../managed/uuid";
import { DESIGN_IMPACT_LABELS, type ApprovalGate } from "./design-impact-model";
import {
  folderTrail,
  REDRAW_LABELS,
  REVIEWS_MODAL_LABELS,
} from "./reviews-model";
import { OVER_THE_DIALOG, timeToRead } from "./reviews-store";
import { publishedText, type MergeRead } from "./use-proposal-merge";

export type ProposalDecision =
  "approve" | "request-changes" | "reject" | "withdraw";
export type FolderDecision = "approve" | "reject" | "withdraw";

export interface DecisionChoice<D extends string> {
  value: D;
  /** The radio's words. */
  label: string;
  /** The button's words ("Approve and publish…"). */
  action: string;
  /** Offered but not possible now (an out-of-date proposal's approval). */
  disabled?: boolean;
  /**
   * DG-326: chosen as usual, but its button waits, and says why (a design's approval until its
   * impact report is read).
   */
  waiting?: string | null;
  /** DG-557: waits too, for what the page already announces as loading: its why is not announced. */
  held?: string | null;
}

/**
 * The choices on a proposal, in the order the review page offered them: only while it waits,
 * Approve unless the server refuses it, Request changes and Reject unless decide is refused,
 * Withdraw for its author. An approver of an out-of-date proposal is refused as `stale-base`, and
 * only an approver is: with a redraw Approve stays for them, and follows the read of what it would
 * publish (`applyRedrawGate`). A new document in a folder has nothing to merge with.
 */
export function proposalChoices(
  review: Pick<Review, "proposal" | "access">,
  subjectId: string | null,
  openThreads: number | null,
): DecisionChoice<ProposalDecision>[] {
  const { proposal, access } = review;
  if (proposal.status !== "submitted") return [];
  // Offered unless the server's resource access explicitly refuses it; the server decides.
  const allowed = (name: "publication.approve" | "proposal.decide") =>
    access.capabilities[name]?.allowed !== false;
  const choices: DecisionChoice<ProposalDecision>[] = [];
  const merges =
    access.capabilities["publication.approve"]?.reason === "stale-base" &&
    Boolean(proposal.redrawDesign) &&
    proposal.targetFolderId === null;
  if (allowed("publication.approve") || merges)
    choices.push({
      value: "approve",
      label: REVIEW_LABELS.confirmApprove,
      action: REVIEW_LABELS.approve,
      disabled: proposal.baseStatus === "stale",
    });
  if (allowed("proposal.decide")) {
    choices.push({
      value: "request-changes",
      label:
        openThreads && openThreads > 0
          ? `${REVIEW_LABELS.confirmRequestChanges} (${REVIEWS_MODAL_LABELS.sendsBack(openThreads)})`
          : REVIEW_LABELS.confirmRequestChanges,
      action: REVIEW_LABELS.requestChanges,
    });
    choices.push({
      value: "reject",
      label: REVIEW_LABELS.confirmReject,
      action: REVIEW_LABELS.reject,
    });
  }
  if (subjectId !== null && proposal.author.id === subjectId)
    choices.push({
      value: "withdraw",
      label: REVIEW_LABELS.confirmWithdraw,
      action: REVIEW_LABELS.withdraw,
    });
  return choices;
}

/**
 * DG-326: what the impact report's gate does to a design proposal's choices: Approve is gone for
 * someone the server's hint refuses, and otherwise waits as long as the gate says, under the
 * words that name what it publishes. The server decides again whatever this shows.
 */
export function applyApprovalGate(
  choices: readonly DecisionChoice<ProposalDecision>[],
  gate: ApprovalGate | null | undefined,
): DecisionChoice<ProposalDecision>[] {
  if (!gate) return [...choices];
  if (gate.hidden) return choices.filter((c) => c.value !== "approve");
  return choices.map((choice) =>
    choice.value === "approve"
      ? {
          ...choice,
          action: gate.action ?? choice.action,
          waiting: gate.reason,
        }
      : choice,
  );
}

/** Why Approve waits for the redrawn text, or null once the approver can read what publishes. */
export function redrawWaiting(read: MergeRead): string | null {
  if (read.status === "loading") return REDRAW_LABELS.loading;
  if (read.status === "failed") return REDRAW_LABELS.waitsFailed;
  const { redraw, publishedTextDigest } = read.merge;
  if (redraw?.status === "unavailable") return REDRAW_LABELS.outdated;
  if (!redraw || publishedTextDigest === null) return REDRAW_LABELS.blocked;
  return null;
}

/**
 * DG-610: Approve on a proposal with a redraw follows the read of the text it would publish, not
 * the base status: a stale one the server can merge is approvable. A folder proposal has nothing
 * to merge with, so there the base status still decides.
 */
export function applyRedrawGate(
  choices: readonly DecisionChoice<ProposalDecision>[],
  read: MergeRead | null,
  proposal: Pick<ReviewProposal, "targetFolderId" | "baseStatus">,
): DecisionChoice<ProposalDecision>[] {
  if (!read) return [...choices];
  const folderStale =
    proposal.targetFolderId !== null && proposal.baseStatus === "stale";
  return choices.map((choice) =>
    choice.value === "approve"
      ? {
          ...choice,
          disabled: folderStale,
          // The server checks the text first, so its reason comes first; the report's stays.
          waiting: redrawWaiting(read) ?? choice.waiting ?? null,
        }
      : choice,
  );
}

/**
 * DG-557: Approve waits while the charts it would name are loading, so that what is sent is what
 * was seen. Only loading holds it: a failed read or leaving the text lets go of it. An Approve
 * that waits for another reason keeps that one: one reason is shown at a time.
 */
export function holdForCharts(
  choices: readonly DecisionChoice<ProposalDecision>[],
  charts: ShownCharts | null,
): DecisionChoice<ProposalDecision>[] {
  return choices.map((choice) =>
    choice.value === "approve" &&
    !choice.waiting &&
    charts?.status === "loading"
      ? { ...choice, held: APPROVAL_CHART_LABELS.waiting }
      : choice,
  );
}

/** DG-557: beside an Approve that is free: what of the charts this person has not seen. */
function chartsHint(charts: ShownCharts | null): string | null {
  if (!charts) return null;
  // With a fingerprint they have seen them: the approval names what they saw.
  if (charts.status === "failed" && charts.digest === null)
    return APPROVAL_CHART_LABELS.approveWithout;
  return charts.notShown > 0
    ? APPROVAL_CHART_LABELS.notShown(charts.notShown)
    : null;
}

/** The choices on a folder publication (`folderReviewActions`). */
export function folderChoices(
  publication: Pick<FolderPublication, "status" | "requesterId">,
  subjectId: string | null,
): DecisionChoice<FolderDecision>[] {
  const may = folderReviewActions(publication, subjectId);
  const choices: DecisionChoice<FolderDecision>[] = [];
  if (may.approve)
    choices.push({
      value: "approve",
      label: FOLDER_REVIEW_LABELS.confirmApprove,
      action: FOLDER_REVIEW_LABELS.approve,
    });
  if (may.reject)
    choices.push({
      value: "reject",
      label: FOLDER_REVIEW_LABELS.confirmReject,
      action: FOLDER_REVIEW_LABELS.reject,
    });
  if (may.withdraw)
    choices.push({
      value: "withdraw",
      label: FOLDER_REVIEW_LABELS.confirmWithdraw,
      action: FOLDER_REVIEW_LABELS.withdraw,
    });
  return choices;
}

// Built on first use, not at load: the review labels' module sits on an import cycle with the
// shell that mounts this modal, so its exports are not yet initialised while this one loads.
const proposalText = (): Record<ProposalDecision, DecisionText> => ({
  approve: {
    title: REVIEW_LABELS.approveTitle,
    description: REVIEW_LABELS.approveDescription,
    confirm: REVIEW_LABELS.confirmApprove,
  },
  "request-changes": {
    title: REVIEW_LABELS.requestChangesTitle,
    description: REVIEW_LABELS.requestChangesDescription,
    confirm: REVIEW_LABELS.confirmRequestChanges,
  },
  reject: {
    title: REVIEW_LABELS.rejectTitle,
    description: REVIEW_LABELS.rejectDescription,
    confirm: REVIEW_LABELS.confirmReject,
  },
  withdraw: {
    title: REVIEW_LABELS.withdrawTitle,
    description: REVIEW_LABELS.withdrawDescription,
    confirm: REVIEW_LABELS.confirmWithdraw,
  },
});

const folderText = (): Record<FolderDecision, DecisionText> => ({
  approve: {
    title: FOLDER_REVIEW_LABELS.approveTitle,
    description: FOLDER_REVIEW_LABELS.approveDescription,
    confirm: FOLDER_REVIEW_LABELS.confirmApprove,
  },
  reject: {
    title: FOLDER_REVIEW_LABELS.rejectTitle,
    description: FOLDER_REVIEW_LABELS.rejectDescription,
    confirm: FOLDER_REVIEW_LABELS.confirmReject,
  },
  withdraw: {
    title: FOLDER_REVIEW_LABELS.withdrawTitle,
    description: FOLDER_REVIEW_LABELS.withdrawDescription,
    confirm: FOLDER_REVIEW_LABELS.confirmWithdraw,
  },
});

/** The content itself is refused (an unfinished slide, an empty section input): trying again cannot help. */
const isBlockedContent = (caught: unknown) =>
  isManagedApiError(caught) && caught.code === "validation-failed";

/**
 * A chart this would show cannot be published (`owned-charts.mjs`), by its sentence: the answer
 * carries no rule. The same approval is refused again, so neither Reload nor a second try helps.
 * `reviewer-approval-charts.test.mjs` holds these beginnings against the server's sentences.
 */
const OWNED_CHART_REFUSAL =
  /^(?:This board shows|This already holds|A chart in this version was changed,) /;
const ownedChartRefusal = (caught: unknown): string | null => {
  const sentence = explainedConflict(caught);
  return sentence && OWNED_CHART_REFUSAL.test(sentence) ? sentence : null;
};

/** The confirmation's words for a proposal decision; an approval names its open threads. */
export function proposalDecisionText(
  decision: ProposalDecision,
  proposal: Pick<ReviewProposal, "targetFolderPath" | "redrawDesign">,
  openThreads: number | null,
  approval?: ApprovalGate | null,
): DecisionText {
  const text = proposalText()[decision];
  if (decision !== "approve") return text;
  const { targetFolderPath: path, redrawDesign: redrawn } = proposal;
  const base =
    approval?.outcome ??
    (path
      ? (redrawn
          ? REDRAW_LABELS.approveNewDescription
          : REVIEW_LABELS.approveNewDescription)(folderTrail(path))
      : redrawn
        ? REDRAW_LABELS.approveDescription
        : text.description);
  return {
    ...text,
    confirm: approval?.confirm ?? text.confirm,
    description:
      openThreads && openThreads > 0
        ? `${base} ${REVIEWS_MODAL_LABELS.threadsStayOpen(openThreads)}`
        : base,
  };
}

/**
 * The picked choice: `preferred` when it is offered and open (Request changes on an unfinished
 * story, N8), else the first open one. A reload keeps the pick while it is still offered; another
 * item (`item`) starts from the default again.
 */
function useDecisionPick<D extends string>(
  choices: DecisionChoice<D>[],
  item: string,
  preferred?: D,
) {
  const open = choices.filter((choice) => !choice.disabled);
  const first =
    (preferred && open.find((choice) => choice.value === preferred)) ||
    open[0] ||
    choices[0];
  const [picked, setPicked] = useState<{ item: string; value: D | undefined }>({
    item,
    value: first?.value,
  });
  const value = picked.item === item ? picked.value : first?.value;
  useEffect(() => {
    if (picked.item !== item || !choices.some((c) => c.value === value))
      // Unchanged keeps the same state: no choice at all would otherwise set it on every run.
      setPicked((prev) =>
        prev.item === item && prev.value === first?.value
          ? prev
          : { item, value: first?.value },
      );
  }, [choices, value, first?.value, item, picked.item]);
  const pick = useCallback(
    (next: D) => setPicked({ item, value: next }),
    [item],
  );
  return [value, pick] as const;
}

/** The radios, the note and the button; `onDecide` opens the confirmation. */
function DecisionForm<D extends string>({
  choices,
  value,
  onValue,
  note,
  onNote,
  onDecide,
  hint,
  onOpenReport,
  landing,
  redraw = null,
  notice = null,
  openThreads = null,
}: {
  choices: DecisionChoice<D>[];
  value: D | undefined;
  onValue: (value: D) => void;
  note: string;
  onNote: (note: string) => void;
  onDecide: (decision: D) => void;
  /** DG-326: a sentence about who may approve; shown under the block. */
  hint?: string | null;
  /** DG-326: opens the report a waiting choice is waiting for; null when nothing can cure it. */
  onOpenReport?: (() => void) | null;
  /** DG-610: where focus goes once a refused approval has been read again. */
  landing?: RefObject<HTMLParagraphElement | null>;
  /** DG-610: says that the published text differs from the submitted one. */
  redraw?: string | null;
  /** DG-610: why the last approval was not recorded. */
  notice?: string | null;
  /** How many threads are open on what is being decided, when it has threads. */
  openThreads?: number | null;
}) {
  const setValue = onValue;
  const id = useId();
  const chosen = choices.find((choice) => choice.value === value);
  const waiting = chosen?.waiting ?? null;
  const held = chosen?.held ?? null;
  const shownHint = held ?? hint;
  const describedBy =
    [waiting ? `${id}-waiting` : "", shownHint ? `${id}-hint` : ""]
      .filter(Boolean)
      .join(" ") || undefined;
  // A choice that can wait has a place for why, present before the reason so it is announced.
  const gated = choices.some((choice) => "waiting" in choice);
  return (
    <section
      data-slot="reviews-decision"
      aria-labelledby={`${id}-title`}
      className="flex flex-col gap-2 border-t border-border pt-3"
    >
      <h3
        id={`${id}-title`}
        className="text-meta font-medium uppercase tracking-wide text-muted-foreground"
      >
        {REVIEWS_MODAL_LABELS.decision}
      </h3>
      <RadioGroup
        value={value}
        onValueChange={(next) => setValue(next as D)}
        aria-labelledby={`${id}-title`}
        className="flex flex-col gap-2"
      >
        {choices.map((choice) => (
          <div key={choice.value} className="flex items-center gap-2">
            <RadioGroupItem
              id={`${id}-${choice.value}`}
              value={choice.value}
              disabled={choice.disabled}
            />
            <Label
              htmlFor={`${id}-${choice.value}`}
              className={
                choice.disabled
                  ? "font-normal text-muted-foreground"
                  : "font-normal"
              }
            >
              {choice.label}
            </Label>
          </div>
        ))}
      </RadioGroup>
      <Label htmlFor="managed-decision-comment" className="sr-only">
        {REVIEWS_MODAL_LABELS.note}
      </Label>
      <Textarea
        id="managed-decision-comment"
        rows={3}
        value={note}
        placeholder={REVIEWS_MODAL_LABELS.notePlaceholder}
        onChange={(event) => onNote(event.target.value)}
      />
      {redraw ? (
        <Text variant="meta" data-slot="reviews-redraw-notice">
          {redraw}
        </Text>
      ) : null}
      {notice ? (
        <Text
          ref={landing}
          tabIndex={-1}
          variant="meta"
          role="alert"
          data-slot="reviews-redraw-changed"
        >
          {notice}
        </Text>
      ) : null}
      {gated ? (
        <Text
          id={`${id}-waiting`}
          variant="meta"
          tone="muted"
          aria-live="polite"
          data-slot="reviews-approve-waiting"
          className={waiting ? undefined : "sr-only"}
        >
          {waiting ??
            (value === "approve" && held === null
              ? DESIGN_IMPACT_LABELS.nowAvailable
              : "")}
        </Text>
      ) : null}
      {waiting && onOpenReport ? (
        <Button
          className="self-start"
          variant="outline"
          size="sm"
          data-slot="reviews-open-report"
          onClick={onOpenReport}
        >
          {DESIGN_IMPACT_LABELS.openReport}
        </Button>
      ) : null}
      {/* "Approve and publish version 1.1.0…" is wider than the column at 1280 px: it wraps. */}
      <Button
        className="h-auto min-h-9 max-w-full self-start whitespace-normal py-1.5 text-left"
        variant={value === "approve" ? "default" : "outline"}
        disabled={
          !chosen || chosen.disabled || waiting !== null || held !== null
        }
        aria-describedby={describedBy}
        onClick={() => chosen && onDecide(chosen.value)}
      >
        {chosen?.action ?? REVIEW_LABELS.approve}
      </Button>
      {chosen?.value === "approve" &&
      !chosen.disabled &&
      (openThreads ?? 0) > 0 ? (
        <Text variant="meta" tone="muted" data-slot="reviews-threads-allowed">
          {REVIEWS_MODAL_LABELS.openThreadsAllowed}
        </Text>
      ) : null}
      {shownHint ? (
        <Text
          id={`${id}-hint`}
          variant="meta"
          tone="muted"
          data-slot="reviews-approve-hint"
        >
          {shownHint}
        </Text>
      ) : null}
    </section>
  );
}

/**
 * What the confirmation says when the server refuses a decision on a proposal. `stale` offers
 * Reload, so only for a refusal a fresh read can cure.
 */
export function proposalRefusal(
  caught: unknown,
  {
    deciding,
    gated,
    isPackage,
    chartsSent = false,
  }: {
    deciding: ProposalDecision | null;
    /** The proposal carries an impact report (DG-326). */
    gated: boolean;
    isPackage: boolean;
    /** DG-557: the approval named the charts the reviewer saw. */
    chartsSent?: boolean;
  },
): { stale: boolean; blocked?: boolean; message: string } {
  // The report's hint can be out of date; the server decides, and says only no.
  if (
    gated &&
    deciding === "approve" &&
    isManagedApiError(caught) &&
    (caught.status === 403 || caught.status === 404)
  )
    return {
      stale: false,
      message: isPackage
        ? DESIGN_IMPACT_LABELS.packageApproveRefused
        : DESIGN_IMPACT_LABELS.approveRefused,
    };
  // DG-547: proposed alone before its package existed. Reading it again changes nothing.
  if (isManagedApiError(caught) && caught.rule === "design-package-member")
    return { stale: false, message: REVIEW_LABELS.packageMemberApproval };
  const owned = ownedChartRefusal(caught);
  if (owned) return { stale: false, blocked: true, message: owned };
  const conflict = isManagedApiError(caught) && caught.code === "conflict";
  const changed =
    isManagedApiError(caught) &&
    ["precondition-failed", "precondition-required"].includes(caught.code);
  // Approving after another publication landed is a 409: say so in plain words, unless
  // the server says why it refused (DG-129: another entry provides that catalog file).
  return {
    stale: changed || conflict,
    blocked: isBlockedContent(caught),
    message:
      // DG-533: a whiteboard change that brings back a deleted ID says how to recover.
      whiteboardReusedIdRefusal(caught) ??
      explainedConflict(caught) ??
      (conflict && deciding === "approve"
        ? isPackage
          ? REVIEW_LABELS.packageStaleBody
          : chartsSent
            ? // The charts or the published version: the server does not say which.
              APPROVAL_CHART_LABELS.changedSince
            : REVIEW_LABELS.staleApproval
        : changed || conflict
          ? REVIEW_LABELS.changed
          : managedErrorMessage(caught)),
  };
}

/** The server's 409 for texts that clash, or merge into content that is not valid. */
const textClashed = (caught: unknown) =>
  isManagedApiError(caught) && caught.code === "merge-conflict";

/**
 * The 409s that say the text shown does not publish: the clash, and the bare one, which also
 * answers a digest that is not of the text the approval would publish.
 */
const textRefused = (caught: unknown) =>
  textClashed(caught) ||
  (isManagedApiError(caught) &&
    caught.code === "conflict" &&
    !caught.rule &&
    !whiteboardReusedIdRefusal(caught) &&
    !explainedConflict(caught));

/** DG-610: an approval that was refused over the text it named. */
export interface TextRefusal {
  /** The digest the approval named. */
  digest: string;
  /** The server cannot merge that text, or what it merges into is not valid. */
  clashed: boolean;
  /** The approval named charts as well, and the refusal may be about them. */
  lookAgain: boolean;
}

/** A proposal's Decision block. Renders nothing when the person has nothing to decide. */
export function ProposalDecisionBlock({
  review,
  etag,
  subjectId,
  openThreads,
  onDone,
  onStale,
  onStopped,
  approval = null,
  onOpenReport = null,
  onApproved,
  charts = null,
  draft,
  merge = null,
  onTextRefused,
  unread = null,
}: {
  review: Review;
  etag: string;
  subjectId: string | null;
  /** The open threads on this proposal, once read. */
  openThreads: number | null;
  onDone: () => void;
  onStale: () => void;
  /** DG-557: the server stopped an approval because something changed. */
  onStopped?: () => void;
  /** DG-326: the impact report's gate on a design proposal's Approve. */
  approval?: ApprovalGate | null;
  onOpenReport?: (() => void) | null;
  /** DG-326: what the approval answered, for a design's published notice. */
  onApproved?: (publication: Publication) => void;
  /** DG-557: what this person was last shown of this proposal's charts. */
  charts?: ShownCharts | null;
  /** The note, where it outlives this block: a reload after a refusal keeps it. */
  draft?: { note: string; setNote: (note: string) => void };
  /** DG-610: the read of what would publish; null for a proposal without a redraw. */
  merge?: MergeRead | null;
  /** DG-610: the approved text was refused: what would publish has to be read again. */
  onTextRefused?: (refusal: TextRefusal) => void;
  /** DG-610: why Approve waits for the review to be read again; no other reason is said then. */
  unread?: string | null;
}) {
  const { proposal } = review;
  const isPackage = proposal.kind === "design-package";
  // The digest of the text on screen, and of no other: never fetched at the click.
  const digest =
    merge?.status === "ready" ? merge.merge.publishedTextDigest : null;
  // The digest the server refused, until the next read is approved or the proposal changes.
  const [refused, setRefused] = useState<{
    proposalId: string;
    digest: string;
    clashed: boolean;
    /** The charts the refused approval named; the answer does not say what had changed. */
    charts: string | null;
    /** How often this same approval, of this text and these charts, was refused in a row. */
    times: number;
  } | null>(null);
  // A text the server could not merge stays unapprovable, whatever the merge read says of it.
  const clashed = refused?.proposalId === proposal.id && refused.clashed;
  const gatedChoices = applyRedrawGate(
    applyApprovalGate(
      proposalChoices(review, subjectId, openThreads),
      approval,
    ),
    merge,
    proposal,
  ).map((choice) => {
    if (choice.value !== "approve") return choice;
    if (unread) return { ...choice, waiting: unread };
    return clashed && digest === refused.digest
      ? { ...choice, waiting: REDRAW_LABELS.blocked }
      : choice;
  });
  const choices = holdForCharts(gatedChoices, charts);
  const waiting =
    choices.find((choice) => choice.value === "approve")?.waiting ?? null;
  // An unfinished story cannot be approved: Request changes is the likely decision (N8).
  const [value, setValue] = useDecisionPick(
    choices,
    proposal.id,
    review.unfinished?.length ? "request-changes" : undefined,
  );
  const [ownNote, setOwnNote] = useState("");
  const note = draft?.note ?? ownNote;
  const setNote = draft?.setNote ?? setOwnNote;
  const [deciding, setDeciding] = useState<ProposalDecision | null>(null);
  // Taken when the confirmation opens: what the reviewer had seen when they chose to approve.
  const [seenCharts, setSeenCharts] = useState<string | null>(null);
  // Taken the way on from a refused approval: the note is shown and editable in the dialog, so
  // nothing hidden is sent with the change request (N7).
  const [wayOnTaken, setWayOnTaken] = useState(false);
  useEffect(() => setOwnNote(""), [proposal.id]);
  // Said once the new read is there. Only a new text is offered to be read.
  const refusedRead =
    refused?.proposalId === proposal.id && merge && merge.status !== "loading"
      ? merge
      : null;
  const shown =
    refusedRead?.status === "ready" ? publishedText(refusedRead.merge) : null;
  // Charts that cannot be read now cannot be looked at again.
  const chartsAgain = refused?.charts != null && charts?.status !== "failed";
  // The same approval again only while it would name the charts that were refused, and those were
  // looked at once more: after a stop the last fingerprint is kept until the new answer is shown.
  const sameAgain =
    refused !== null &&
    refused.times > 1 &&
    (charts?.digest ?? null) === refused.charts &&
    (refused.charts === null || !charts?.stopped);
  const orDecideOtherwise = (said: string) =>
    choices.some((choice) => choice.value === "request-changes")
      ? `${said} ${REDRAW_LABELS.otherDecisions}`
      : said;
  const notice = !refusedRead
    ? null
    : shown && digest !== refused?.digest
      ? chartsAgain
        ? REDRAW_LABELS.changedWithCharts
        : REDRAW_LABELS.changed
      : shown && refused && !clashed
        ? refused.times > 1 && charts?.status === "loading"
          ? REDRAW_LABELS.notRecorded
          : sameAgain
            ? orDecideOtherwise(REDRAW_LABELS.refusedAgain)
            : chartsAgain
              ? REDRAW_LABELS.checkChartsAgain
              : REDRAW_LABELS.checkAgain
        : orDecideOtherwise(REDRAW_LABELS.notRecorded);
  // The dialog gives focus back to Approve, which waits while the text is read again.
  const keepFocus = useRef(false);
  const landing = useRef<HTMLParagraphElement>(null);
  const landed = useRef<object | null>(null);
  const landingDue = notice !== null && landed.current !== refused;
  useEffect(() => {
    if (!landingDue) return;
    const timer = setTimeout(() => {
      landed.current = refused;
      // Not taken from someone who has moved on to another control.
      const active = document.activeElement;
      if (
        !active?.closest('[data-slot="managed-decision"]') &&
        active?.matches("input, textarea, a[href], button:not(:disabled)")
      )
        return;
      landing.current?.focus();
    });
    return () => clearTimeout(timer);
  }, [landingDue, refused]);
  if (choices.length === 0)
    return approval?.note ? (
      <Text variant="meta" tone="muted" data-slot="reviews-approve-hint">
        {approval.note}
      </Text>
    ) : null;
  return (
    <>
      <DecisionForm
        choices={choices}
        value={value}
        onValue={setValue}
        note={note}
        onNote={setNote}
        onDecide={(decision) => {
          setSeenCharts(charts?.digest ?? null);
          setDeciding(decision);
        }}
        openThreads={openThreads}
        hint={
          approval?.note ??
          (value === "approve" && !waiting ? chartsHint(charts) : null)
        }
        onOpenReport={
          approval?.needsOpening && waiting === approval.reason
            ? onOpenReport
            : null
        }
        landing={landing}
        redraw={
          merge && proposal.redrawDesign
            ? REDRAW_LABELS.notice(proposal.redrawDesign)
            : null
        }
        notice={notice}
      />
      <CommentDecisionDialog
        text={
          deciding
            ? proposalDecisionText(deciding, proposal, openThreads, approval)
            : null
        }
        destructive={deciding !== "approve"}
        note={note}
        {...(wayOnTaken ? { onNote: setNote } : {})}
        onOpenChange={(next) => {
          if (!next) {
            setDeciding(null);
            setWayOnTaken(false);
          }
        }}
        onDone={() => {
          setDeciding(null);
          setWayOnTaken(false);
          setNote("");
          onDone();
        }}
        onStale={onStale}
        keepFocus={keepFocus}
        wayOn={
          choices.some((choice) => choice.value === "request-changes")
            ? {
                label: REVIEW_LABELS.requestChanges,
                run: () => {
                  setValue("request-changes");
                  setWayOnTaken(true);
                  setDeciding("request-changes");
                },
              }
            : undefined
        }
        run={async (comment) => {
          if (deciding === "approve") {
            // A fresh key for every click: the server replays only an exact retry of one attempt.
            let value: Publication;
            try {
              ({ value } = await managedClient().approveProposal(
                proposal.id,
                {
                  expectedPublicationId: proposal.expectedPublicationId,
                  submittedRevisionId: proposal.submittedRevisionId,
                  comment,
                  ...(digest === null ? {} : { publishedTextDigest: digest }),
                  ...(seenCharts ? { publishedChartsDigest: seenCharts } : {}),
                },
                etag,
                newUuid(),
              ));
            } catch (caught) {
              if (digest === null || !textRefused(caught)) throw caught;
              const clashed = textClashed(caught);
              // One bare 409 answers a changed text, changed charts and both: all is read again.
              const lookAgain = seenCharts !== null && !clashed;
              // The note stays; the person reads the new text and approves it themselves.
              const named = clashed ? null : seenCharts;
              setRefused((last) => ({
                proposalId: proposal.id,
                digest,
                clashed,
                charts: named,
                times:
                  last?.proposalId === proposal.id &&
                  last.digest === digest &&
                  last.charts === named
                    ? last.times + 1
                    : 1,
              }));
              setDeciding(null);
              setWayOnTaken(false);
              keepFocus.current = true;
              if (lookAgain) onStopped?.();
              onTextRefused?.({ digest, clashed, lookAgain });
              return false;
            }
            if (proposal.targetFolderId !== null) {
              // Approval created a new Public document (DG-128): open it (the modal closes).
              const said = withNamesWritten(
                REVIEW_LABELS.publishedNew,
                value.namesWritten,
              );
              toast.success(said, { duration: timeToRead(said) });
              navigate({
                kind: "managed",
                view: "document",
                id: value.documentId,
              });
              return false;
            }
            const said = withNamesWritten(
              approval?.published ?? REVIEW_LABELS.approved(value.number),
              value.namesWritten,
            );
            toast.success(said, {
              ...OVER_THE_DIALOG,
              duration: timeToRead(said),
            });
            onApproved?.(value);
          } else if (deciding) {
            await managedClient().decideProposal(
              proposal.id,
              { decision: deciding, comment },
              etag,
            );
            toast.success(REVIEW_LABELS.decided, OVER_THE_DIALOG);
          }
          return true;
        }}
        refusal={(caught) => {
          const refused = proposalRefusal(caught, {
            deciding,
            gated: approval !== null,
            isPackage,
            chartsSent: seenCharts !== null,
          });
          if (deciding === "approve" && refused.stale) onStopped?.();
          return refused;
        }}
      />
    </>
  );
}

/** A folder publication's Decision block. */
export function FolderDecisionBlock({
  publication,
  etag,
  subjectId,
  onDone,
  onStale,
  onPublishing,
}: {
  publication: FolderPublication;
  etag: string;
  subjectId: string | null;
  onDone: () => void;
  onStale: () => void;
  /** DG-341: the approval answered `publishing`; the caller runs the remaining batches. */
  onPublishing?: (next: { value: FolderPublication; etag: string }) => void;
}) {
  const choices = folderChoices(publication, subjectId);
  const [value, setValue] = useDecisionPick(choices, publication.id);
  const [note, setNote] = useState("");
  const [deciding, setDeciding] = useState<FolderDecision | null>(null);
  useEffect(() => setNote(""), [publication.id]);
  if (choices.length === 0) return null;
  return (
    <>
      <DecisionForm
        choices={choices}
        value={value}
        onValue={setValue}
        note={note}
        onNote={setNote}
        onDecide={setDeciding}
      />
      <CommentDecisionDialog
        text={deciding ? folderText()[deciding] : null}
        destructive={deciding !== "approve"}
        note={note}
        onOpenChange={(next) => {
          if (!next) setDeciding(null);
        }}
        onDone={() => {
          setDeciding(null);
          setNote("");
          onDone();
        }}
        onStale={onStale}
        run={async (comment) => {
          if (deciding === "approve") {
            // A fresh key for every click: the server replays only an exact retry of one attempt.
            const approved = await managedClient().approveFolderPublication(
              publication.id,
              { comment },
              etag,
              newUuid(),
            );
            if (approved.value.status === "publishing")
              onPublishing?.(approved);
            else {
              toast.success(FOLDER_REVIEW_LABELS.published, OVER_THE_DIALOG);
              void managedNavActions.refreshAll();
            }
          } else if (deciding) {
            await managedClient().decideFolderPublication(
              publication.id,
              { decision: deciding, ...(comment ? { comment } : {}) },
              etag,
            );
            toast.success(FOLDER_REVIEW_LABELS.recorded, OVER_THE_DIALOG);
          }
          return true;
        }}
        refusal={(caught) => {
          const owned = ownedChartRefusal(caught);
          if (owned) return { stale: false, blocked: true, message: owned };
          const stale =
            isManagedApiError(caught) &&
            [
              "conflict",
              "precondition-failed",
              "precondition-required",
            ].includes(caught.code);
          return {
            stale,
            blocked: isBlockedContent(caught),
            message:
              explainedConflict(caught) ??
              (stale
                ? FOLDER_REVIEW_LABELS.changed
                : managedErrorMessage(caught)),
          };
        }}
      />
    </>
  );
}
