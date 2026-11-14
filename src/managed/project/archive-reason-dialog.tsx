/**
 * DG-261: Archive asks for an optional reason first (RS-23 contract §7; stored as the file's
 * `archivedReason`, at most 500 characters). One small dialog for the board's drop, the phone's
 * stage menu and the Project page's stepper; the move itself runs in `onSubmit`, and a refusal
 * stays in the dialog as an alert.
 */
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Dialog, Label, Textarea } from "@elabs-ai/components-ui";
import { DialogShell } from "../../shell/dialog-shell";
import { managedErrorMessage } from "../client";
import { ARCHIVE_REASON_MAX } from "../stage-drop";

export const ARCHIVE_DIALOG_LABELS = {
  title: (name: string) => `Archive ${name}?`,
  description:
    "The project leaves the board unless Show archived is on. Owners can move it back later.",
  reason: "Reason (optional)",
  submit: "Archive",
  working: "Archiving…",
  cancel: "Cancel",
  tooLong: `Use at most ${ARCHIVE_REASON_MAX} characters.`,
} as const;

export function ArchiveReasonDialog({
  name,
  open,
  onOpenChange,
  onSubmit,
}: {
  /** The project's name, for the title. */
  name: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Resolve when archived; throw to keep the dialog open with the error shown. */
  onSubmit: (reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  useEffect(() => {
    if (open) {
      setReason("");
      setError(null);
      setPending(false);
      inFlight.current = false;
    }
  }, [open]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (pending || inFlight.current) return;
    if ([...reason.trim()].length > ARCHIVE_REASON_MAX)
      return setError(ARCHIVE_DIALOG_LABELS.tooLong);
    inFlight.current = true;
    setPending(true);
    setError(null);
    try {
      await onSubmit(reason.trim());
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
        data-slot="archive-reason-dialog"
        title={ARCHIVE_DIALOG_LABELS.title(name)}
        description={ARCHIVE_DIALOG_LABELS.description}
        onSubmit={(event) => void submit(event)}
        secondary={{ label: ARCHIVE_DIALOG_LABELS.cancel }}
        primary={{
          label: pending
            ? ARCHIVE_DIALOG_LABELS.working
            : ARCHIVE_DIALOG_LABELS.submit,
          busy: pending,
        }}
      >
        <div className="flex flex-col gap-2">
          <Label htmlFor="archive-reason">{ARCHIVE_DIALOG_LABELS.reason}</Label>
          <Textarea
            id="archive-reason"
            rows={3}
            value={reason}
            maxLength={ARCHIVE_REASON_MAX}
            aria-invalid={error !== null || undefined}
            aria-describedby={error ? "archive-reason-error" : undefined}
            onChange={(event) => setReason(event.target.value)}
          />
          {error ? (
            <p
              id="archive-reason-error"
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
