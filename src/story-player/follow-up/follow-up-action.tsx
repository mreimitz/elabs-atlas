/**
 * DG-296: "Review follow-up", on the Present ending (beside End story, which stays during and
 * after the session) and on the Explore route ending. It composes the draft from the session's
 * coverage list (`coverage.ts`, in memory only), checks it with the document parser, creates one
 * document in the person's Personal root and opens it for editing.
 *
 * States: no scene covered (disabled, "No scenes covered yet" beside it); creating (busy); a
 * refused creation or a draft the parser refused (a dialog keeps the draft with Copy and Retry,
 * the ending stays; a refused directive is reduced to its deep link before Retry saves). A
 * refusal Retry cannot change (no permission to create the document) offers no Retry: Copy is
 * the primary action, under "Couldn't save the follow-up". Nothing is written anywhere until the
 * person chooses the action.
 */
import { useId, useRef, useState } from "react";
import { Button, Dialog, Textarea } from "@elabs-ai/components-ui";
import { FileCheck2 } from "lucide-react";
import { WithTooltip } from "../../shell/with-tooltip";
import { cn } from "@elabs-ai/components-ui/lib/cn";
import { DIALOG_SHELL_LABELS, DialogShell } from "../../shell/dialog-shell";
import {
  composeFollowUp,
  coveredFrom,
  EMPTY_FOLLOW_UP_MESSAGE,
} from "../../managed/story-follow-up";
import {
  checkFollowUp,
  followUpSavable,
  FollowUpLinksRequired,
  linkOnlyFollowUp,
  saveFailure,
} from "../../managed/story-follow-up-save";
import { describeCovered, routeOf, type CoverageEntry } from "../coverage";
import type { StoryManifest } from "../manifest";
import { ManagedApiError } from "../../managed/client";

export const FOLLOW_UP_LABELS = {
  action: "Create follow-up draft",
  copy: "Copy",
  copied: "Copied",
  retry: "Retry",
  links: "Create draft with links",
  draft: "Follow-up draft",
  saveFailed: "Couldn't save the follow-up",
} as const;

export interface FollowUpDraftValue {
  readonly title: string;
  readonly markdown: string;
  /** Used only for an authorized private-story preflight; never persisted as document metadata. */
  readonly sourceStoryId?: string;
}

/** Saves the draft and returns how to open the new document (the hosted save by default). */
export type SaveFollowUp = (
  draft: FollowUpDraftValue,
) => Promise<{ open(): void }>;

const hostedSave: SaveFollowUp = async (draft) =>
  (await import("../../managed/story-follow-up-hosted")).saveHostedFollowUp(
    draft,
  );

export interface FollowUpActionProps {
  readonly manifest: StoryManifest;
  /** The session's coverage list (read when the action is chosen). */
  coverage(): readonly CoverageEntry[];
  /** Tests and harnesses replace the hosted save. */
  readonly save?: SaveFollowUp;
  /** Today's date as `YYYY-MM-DD` (local time by default). */
  today?(): string;
  readonly className?: string;
  /** Compact presenter toolbar; ordinary endings keep their text action. */
  readonly iconOnly?: boolean;
  /**
   * DG-412: the reader offers the action as a line of the document bar's More menu, so this
   * draws no button of its own and only keeps the failure dialog; `control` runs it.
   */
  readonly hideTrigger?: boolean;
  readonly control?: { current: { review(): void } | null };
}

const localDay = () => {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

type Failure = {
  readonly draft: FollowUpDraftValue;
  readonly message: string;
  /**
   * False when Retry cannot help: the parser still refuses the draft, or the save was refused
   * for want of permission. Then there is no Retry and Copy keeps the text.
   */
  readonly savable: boolean;
  /** `save`: the save was tried and refused; `check`: the parser refused before any save. */
  readonly stage: "save" | "check";
  readonly links?: FollowUpDraftValue;
  readonly retryDraft?: FollowUpDraftValue;
};

export function FollowUpAction({
  manifest,
  coverage,
  save = hostedSave,
  today = localDay,
  className,
  iconOnly = false,
  hideTrigger = false,
  control,
}: FollowUpActionProps) {
  const hintId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [copied, setCopied] = useState(false);
  const empty = coverage().length === 0;

  const attempt = async (
    draft: FollowUpDraftValue,
    original: FollowUpDraftValue = draft,
  ) => {
    setBusy(true);
    try {
      const saved = await save(draft);
      setFailure(null);
      saved.open();
    } catch (error) {
      setCopied(false);
      const privateStory = error instanceof FollowUpLinksRequired;
      const validation =
        error instanceof ManagedApiError && error.status === 422;
      const reduced =
        privateStory || validation
          ? linkOnlyFollowUp(original.markdown, draft.markdown)
          : null;
      setFailure({
        draft: original,
        retryDraft: draft,
        ...saveFailure(error),
        ...(reduced
          ? {
              links: { ...original, markdown: reduced },
              message: privateStory
                ? error.message
                : "The follow-up's references could not be saved. You can create a draft with the covered-scene links, or copy the original draft to correct it.",
              savable: false,
            }
          : {}),
        stage: privateStory ? "check" : "save",
      });
    } finally {
      setBusy(false);
    }
  };

  const review = () => {
    const composed = composeFollowUp({
      storyId: manifest.story,
      storyTitle: manifest.title,
      date: today(),
      covered: coveredFrom(
        coverage(),
        describeCovered(manifest),
        routeOf(manifest),
      ),
    });
    if (composed.kind === "empty") return;
    const checked = checkFollowUp(composed.markdown);
    const draft = {
      title: composed.title,
      markdown: checked.markdown,
      sourceStoryId: manifest.story,
    };
    if (checked.diagnostics.length) {
      // Shown before anything is saved; Retry saves the reduced text.
      setCopied(false);
      setFailure({
        draft,
        message: checked.diagnostics.join(" "),
        savable: followUpSavable(checked.markdown),
        stage: "check",
      });
      return;
    }
    void attempt(draft);
  };
  if (control) control.current = { review: () => !busy && review() };

  const copy = async () => {
    if (!failure) return;
    try {
      await navigator.clipboard.writeText(failure.draft.markdown);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  const copyAction = {
    label: copied ? FOLLOW_UP_LABELS.copied : FOLLOW_UP_LABELS.copy,
    slot: "story-follow-up-copy",
    onClick: () => void copy(),
  };

  const action = (
    <Button
      ref={trigger}
      type="button"
      variant="outline"
      size={iconOnly ? "icon" : "default"}
      aria-label={FOLLOW_UP_LABELS.action}
      data-story-follow-up="review"
      disabled={empty || busy}
      aria-busy={busy || undefined}
      aria-describedby={empty ? hintId : undefined}
      onClick={review}
    >
      {iconOnly ? (
        <>
          <FileCheck2 aria-hidden="true" />
          <span className="sr-only">{FOLLOW_UP_LABELS.action}</span>
        </>
      ) : (
        FOLLOW_UP_LABELS.action
      )}
    </Button>
  );

  return (
    <div
      data-slot="story-follow-up"
      className={cn(
        "flex min-w-0 flex-wrap items-center gap-2",
        hideTrigger && "contents",
        className,
      )}
    >
      {hideTrigger ? null : iconOnly ? (
        <WithTooltip
          label={empty ? EMPTY_FOLLOW_UP_MESSAGE : FOLLOW_UP_LABELS.action}
        >
          {action}
        </WithTooltip>
      ) : (
        action
      )}
      {empty && !hideTrigger ? (
        <span
          id={hintId}
          data-story-follow-up="empty"
          className={cn(
            "text-caption text-muted-foreground",
            iconOnly && "sr-only",
          )}
        >
          {EMPTY_FOLLOW_UP_MESSAGE}
        </span>
      ) : null}
      <Dialog
        open={failure !== null}
        onOpenChange={(open) => {
          if (!open) setFailure(null);
        }}
      >
        {failure ? (
          <DialogShell
            size="lg"
            data-slot="story-follow-up-failed"
            data-savable={failure.savable ? "" : undefined}
            title={
              failure.stage === "save"
                ? FOLLOW_UP_LABELS.saveFailed
                : FOLLOW_UP_LABELS.action
            }
            description={failure.message}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              trigger.current?.focus();
            }}
            // Retry only where it can help; otherwise Copy is what is left to do.
            actions={failure.savable || failure.links ? [copyAction] : []}
            primary={
              failure.savable
                ? {
                    label: FOLLOW_UP_LABELS.retry,
                    slot: "story-follow-up-retry",
                    busy,
                    disabled: busy,
                    onClick: () =>
                      void attempt(
                        failure.retryDraft ?? failure.draft,
                        failure.draft,
                      ),
                  }
                : failure.links
                  ? {
                      label: FOLLOW_UP_LABELS.links,
                      slot: "story-follow-up-links",
                      busy,
                      disabled: busy,
                      onClick: () =>
                        void attempt(failure.links!, failure.draft),
                    }
                  : copyAction
            }
            secondary={{ label: DIALOG_SHELL_LABELS.close }}
          >
            <Textarea
              readOnly
              aria-label={FOLLOW_UP_LABELS.draft}
              data-story-follow-up="draft"
              value={failure.draft.markdown}
              rows={12}
              className="font-mono text-caption"
            />
          </DialogShell>
        ) : null}
      </Dialog>
    </div>
  );
}
