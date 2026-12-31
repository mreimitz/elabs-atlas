/**
 * DG-615 milestone 4: the "Answers" section of one person's details in the Users panel. It
 * shows numbers only (how many form answers in how many tables) and lets the administrator
 * erase them all, after a dry run with counts. The administrator never sees a table title, id,
 * row or cell: the client keeps just these numbers (`AdminAnswersView`). While the server switch
 * is off the erase control is disabled with one line.
 */
import { useEffect, useState } from "react";
import { Button, Text } from "@elabs-ai/components-ui";
import {
  answersClient,
  type AdminAnswersView,
  type AnswersClient,
} from "../answers-client";
import { isAbort } from "../client";
import { EraseAnswersDialog } from "../profile/erase-answers-dialog";
import {
  ANSWERS_LABELS,
  answersErrorMessage,
  eraseState,
  eraseUntilDone,
} from "../profile/my-answers-model";

/** The section's drawing from the numbers (or the reason they are not shown). */
export function AnswersSummary({
  view,
  failure,
  paused,
  onErase,
}: {
  view: AdminAnswersView | null;
  failure: string | null;
  paused: boolean;
  onErase: () => void;
}) {
  const erase = eraseState(view?.erasure ?? null);
  return (
    <div
      data-slot="admin-answers"
      role="group"
      aria-label={ANSWERS_LABELS.adminTitle}
      className="flex flex-col gap-2"
    >
      <Text as="span" className="font-medium">
        {ANSWERS_LABELS.adminTitle}
      </Text>
      {failure ? (
        <Text variant="meta" tone="muted" role="alert">
          {failure}
        </Text>
      ) : view === null ? null : (
        <>
          <Text data-slot="admin-answers-count">
            {view.answers === 0
              ? ANSWERS_LABELS.adminNone
              : ANSWERS_LABELS.adminSummary(view.answers, view.tables)}
          </Text>
          <Text variant="meta" tone="muted">
            {ANSWERS_LABELS.includesDeleted}
          </Text>
          <Text variant="meta" tone="muted">
            {ANSWERS_LABELS.adminDescription}
          </Text>
          <span className="flex flex-col items-start gap-0.5">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              data-slot="admin-answers-erase"
              className="text-destructive"
              disabled={erase.disabled || paused || view.answers === 0}
              onClick={onErase}
            >
              {ANSWERS_LABELS.adminErase}
            </Button>
            {erase.line ? (
              <Text variant="meta" tone="muted" data-slot="admin-answers-off">
                {erase.line}
              </Text>
            ) : null}
          </span>
        </>
      )}
    </div>
  );
}

export function AdminAnswersSection({
  subjectId,
  name,
  paused,
  client = answersClient(),
}: {
  subjectId: string;
  name: string;
  paused: boolean;
  client?: AnswersClient;
}) {
  const [view, setView] = useState<AdminAnswersView | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const request = new AbortController();
    setView(null);
    setFailure(null);
    client.adminAnswers(subjectId, request.signal).then(
      (next) => {
        if (!request.signal.aborted) setView(next);
      },
      (error: unknown) => {
        if (request.signal.aborted || isAbort(error)) return;
        setFailure(answersErrorMessage(error));
      },
    );
    return () => request.abort();
  }, [client, subjectId, attempt]);

  return (
    <>
      <AnswersSummary
        view={view}
        failure={failure}
        paused={paused}
        onErase={() => setOpen(true)}
      />
      <EraseAnswersDialog
        open={open}
        title={ANSWERS_LABELS.adminDialogTitle(name)}
        all
        preview={() => client.previewAdminErase(subjectId)}
        run={() => eraseUntilDone(() => client.eraseAdmin(subjectId))}
        onOpenChange={setOpen}
        onDone={() => setAttempt((n) => n + 1)}
      />
    </>
  );
}
