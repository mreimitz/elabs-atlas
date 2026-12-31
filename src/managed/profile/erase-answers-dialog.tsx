/**
 * DG-615: the confirmation before answers are erased for good, for a person's own answers and
 * for the administrator's action alike. It first asks the server for a dry run and shows what
 * would go (counts, never content), says what erasing cannot reach, and only then offers the
 * erase. A request erases a bounded number, so the erase repeats until none remain.
 */
import { useEffect, useState } from "react";
import { Dialog, Text, toast } from "@elabs-ai/components-ui";
import { DialogShell } from "../../shell/dialog-shell";
import { useCommandGuard } from "../admin/common";
import type { ErasureCounts } from "../answers-client";
import {
  ANSWERS_LABELS,
  answersErrorMessage,
  countLines,
  type EraseRun,
} from "./my-answers-model";

/** What the dialog says: the counts (or that they are being counted), then the warnings. */
export function ErasureSummary({
  counts,
  error,
  all = false,
}: {
  counts: ErasureCounts | null;
  error: string | null;
  /** Every answer of the person, not some picked ones. */
  all?: boolean;
}) {
  // An erase of all is offered also to someone who holds none.
  if (!error && counts?.answers === 0)
    return (
      <Text data-slot="erase-answers-nothing">
        {ANSWERS_LABELS.nothingToErase}
      </Text>
    );
  return (
    <div data-slot="erase-answers-summary" className="flex flex-col gap-3">
      {error ? (
        <Text role="alert" className="text-destructive">
          {error}
        </Text>
      ) : counts ? (
        <ul
          data-slot="erase-answers-counts"
          className="flex list-disc flex-col gap-0.5 ps-5 text-sm"
        >
          {countLines(counts).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ) : (
        <Text tone="muted">{ANSWERS_LABELS.counting}</Text>
      )}
      {all ? (
        <Text variant="meta" tone="muted">
          {ANSWERS_LABELS.includesDeleted}
        </Text>
      ) : null}
      <ul
        data-slot="erase-answers-warnings"
        className="flex flex-col gap-1 text-sm"
      >
        {ANSWERS_LABELS.warnings.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </div>
  );
}

export function EraseAnswersDialog({
  open,
  title,
  all = false,
  preview,
  run,
  onOpenChange,
  onDone,
}: {
  open: boolean;
  title: string;
  /** The erase takes every answer of the person. */
  all?: boolean;
  /** The dry run. */
  preview: () => Promise<ErasureCounts>;
  /** The erase, repeated until nothing remains. */
  run: () => Promise<EraseRun>;
  onOpenChange: (open: boolean) => void;
  /** Called after an erase that removed something (the list reloads). */
  onDone: (erased: number) => void;
}) {
  const guard = useCommandGuard();
  const [counts, setCounts] = useState<ErasureCounts | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let current = true;
    setCounts(null);
    setError(null);
    preview().then(
      (next) => {
        if (current) setCounts(next);
      },
      (caught: unknown) => {
        if (current) setError(answersErrorMessage(caught));
      },
    );
    return () => {
      current = false;
    };
    // The dry run is asked once per opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const confirm = async () => {
    guard.start();
    const result = await run();
    guard.finish();
    if (result.erased > 0) onDone(result.erased);
    if (result.error === null) {
      toast.success(ANSWERS_LABELS.erased(result.erased));
      onOpenChange(false);
      return;
    }
    const message = answersErrorMessage(result.error);
    if (result.erased > 0) {
      toast.error(ANSWERS_LABELS.partlyErased(result.erased), {
        description: message,
      });
      onOpenChange(false);
    } else if (guard.alive()) setError(message);
    else toast.error(message);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next || guard.mayClose()) onOpenChange(next);
      }}
    >
      <DialogShell
        data-slot="erase-answers-dialog"
        size="md"
        variant="destructive"
        title={title}
        description={ANSWERS_LABELS.dialogDescription}
        bodyClassName="flex flex-col gap-3"
        onEscapeKeyDown={(event) => {
          if (!guard.mayClose()) event.preventDefault();
        }}
        secondary={{ label: ANSWERS_LABELS.cancel, disabled: guard.pending }}
        primary={{
          label: guard.pending
            ? ANSWERS_LABELS.erasing
            : ANSWERS_LABELS.confirm,
          busy: guard.pending,
          disabled: counts === null || counts.answers === 0,
          onClick: () => void confirm(),
        }}
      >
        <ErasureSummary counts={counts} error={error} all={all} />
      </DialogShell>
    </Dialog>
  );
}
