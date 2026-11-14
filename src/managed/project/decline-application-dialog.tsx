/**
 * DG-262: *Decline…* asks for an optional comment first (RS-23 contract §4; the applicant reads
 * it in their inbox, at most 1,000 characters). One small dialog for the project page's People
 * tab and the inbox; the decision itself runs in `onSubmit`, and a refusal stays in the dialog as
 * an alert. Modelled on the archive-reason dialog.
 */
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Dialog, Label, Textarea } from "@elabs-ai/components-ui";
import { DialogShell } from "../../shell/dialog-shell";
import { managedErrorMessage } from "../client";
import { APPLICATION_NOTE_MAX } from "./project-guards";

export const DECLINE_DIALOG_LABELS = {
  title: (who: string) => `Decline ${who}'s application?`,
  description:
    "They are told in their inbox, with your comment if you write one. They may apply again later.",
  comment: "Comment (optional)",
  submit: "Decline",
  working: "Declining…",
  cancel: "Cancel",
  tooLong: `Use at most ${APPLICATION_NOTE_MAX} characters.`,
} as const;

export function DeclineApplicationDialog({
  applicant,
  open,
  onOpenChange,
  onSubmit,
}: {
  /** The applicant's name, for the title. */
  applicant: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Resolve when declined; throw to keep the dialog open with the error shown. */
  onSubmit: (comment: string) => Promise<void>;
}) {
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  const ids = useId();
  useEffect(() => {
    if (open) {
      setComment("");
      setError(null);
      setPending(false);
      inFlight.current = false;
    }
  }, [open]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (pending || inFlight.current) return;
    if ([...comment.trim()].length > APPLICATION_NOTE_MAX)
      return setError(DECLINE_DIALOG_LABELS.tooLong);
    inFlight.current = true;
    setPending(true);
    setError(null);
    try {
      await onSubmit(comment.trim());
      onOpenChange(false);
    } catch (caught) {
      setError(managedErrorMessage(caught));
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogShell
        size="md"
        data-slot="decline-application-dialog"
        title={DECLINE_DIALOG_LABELS.title(applicant)}
        description={DECLINE_DIALOG_LABELS.description}
        onSubmit={(event) => void submit(event)}
        secondary={{ label: DECLINE_DIALOG_LABELS.cancel }}
        primary={{
          label: pending
            ? DECLINE_DIALOG_LABELS.working
            : DECLINE_DIALOG_LABELS.submit,
          busy: pending,
        }}
      >
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${ids}-comment`}>
            {DECLINE_DIALOG_LABELS.comment}
          </Label>
          <Textarea
            id={`${ids}-comment`}
            rows={3}
            value={comment}
            maxLength={APPLICATION_NOTE_MAX}
            aria-invalid={error !== null || undefined}
            aria-describedby={error ? `${ids}-error` : undefined}
            onChange={(event) => setComment(event.target.value)}
          />
          {error ? (
            <p
              id={`${ids}-error`}
              role="alert"
              className="text-meta text-destructive"
            >
              {error}
            </p>
          ) : null}
        </div>
      </DialogShell>
    </Dialog>
  );
}
