/**
 * DG-341: a folder publication published in batches (owner decision 2026-11-10: "You click
 * Publish once. Atlas: batch 1 of 3 ... 2 of 3 ... done. If a batch fails, the finished
 * batches stay and 'Publish again' resumes from there"). One component for the Publish folder
 * dialog and a folder request's review page: `useFolderBatches` keeps calling
 * `continueFolderPublication` while the answer is `publishing`, and `FolderBatchProgress`
 * shows each state: running, paused (nobody drives it, e.g. the dialog was closed), failed
 * (a batch rolled back at a named document: Try again or Stop here), stopped, and done.
 *
 * Closing loses nothing: every batch is committed on the server, the loop only stops asking
 * for more after the call in flight. The server decides every call.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { CircleAlert, CircleCheck, CircleMinus } from "lucide-react";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Progress,
  Text,
} from "@elabs-ai/components-ui";
import {
  isManagedApiError,
  managedErrorMessage,
  explainedConflict,
} from "./client";
import {
  FOLDER_BATCH_LABELS as B,
  FolderBatchLoop,
  stopFolderBatches,
  folderBatchActions,
  folderBatchPercent,
  folderBatchState,
  type TaggedFolderPublication,
} from "./folder-publications";
import { CommentDecisionDialog } from "./reviews-view";
import { managedClient } from "./store";

export interface FolderBatches {
  /** The latest answer; null before one is known. */
  current: TaggedFolderPublication | null;
  /** A continue call is in flight. */
  running: boolean;
  /** Why the last call failed outright (not a batch failure, which `current` carries). */
  error: string | null;
  /** Continue (or Try again); a no-op while running or when nothing is publishing. */
  run: () => void;
  /** Takes a fresh answer (approve, create, a reload) and runs it when `run` is true. */
  adopt: (next: TaggedFolderPublication, run?: boolean) => void;
  /** Stops asking for more after the call in flight; resolves once it has answered. */
  pause: () => Promise<void>;
  /** The newest answer now, even between renders (a stop needs its ETag). */
  latest: () => TaggedFolderPublication | null;
  /** Reports the newest answer as finished (the last call approved while stopping). */
  finishNow: () => void;
}

/**
 * The batch loop of one folder publication (`FolderBatchLoop`). `onFinished` hears the answer
 * that ended a run (approved, stopped, or a failure); the caller shows its own success state
 * for `approved`. A run paused by `pause` does not report.
 */
export function useFolderBatches(
  onFinished?: (last: TaggedFolderPublication) => void,
): FolderBatches {
  const [current, setCurrent] = useState<TaggedFolderPublication | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const finished = useRef(onFinished);
  finished.current = onFinished;
  const [loop] = useState(
    () =>
      new FolderBatchLoop({
        step: (id) => managedClient().continueFolderPublication(id),
        change: setCurrent,
        running: setRunning,
        error: setError,
        finished: (last) => finished.current?.(last),
        describe: (caught) =>
          explainedConflict(caught) ?? managedErrorMessage(caught),
      }),
  );
  useEffect(() => {
    // Unmounted (the dialog closed): the call in flight completes on the server; no more.
    loop.mount();
    return () => loop.unmount();
  }, [loop]);

  const run = useCallback(() => loop.run(), [loop]);
  const adopt = useCallback(
    (next: TaggedFolderPublication, andRun = false) => loop.adopt(next, andRun),
    [loop],
  );
  const pause = useCallback(() => loop.pause(), [loop]);
  const read = useCallback(() => loop.latest, [loop]);
  const finishNow = useCallback(() => loop.finishNow(), [loop]);

  return {
    current,
    running,
    error,
    run,
    adopt,
    pause,
    latest: read,
    finishNow,
  };
}

/**
 * The progress of `batches.current`, with the actions this person may take: Continue
 * publishing or Try again (whoever manages where it goes), Stop here (the requester too).
 * Stop asks first and says that what is published stays.
 */
export function FolderBatchProgress({
  batches,
  subjectId,
  onStopped,
  onPublishRest,
  className,
}: {
  batches: FolderBatches;
  subjectId: string | null;
  /** After a stop is recorded. */
  onStopped?: (stopped: TaggedFolderPublication) => void;
  /** Stopped: start a new publication of what is still missing (the dialog only). */
  onPublishRest?: () => void;
  className?: string;
}) {
  const [confirming, setConfirming] = useState(false);
  const { current, running, error } = batches;
  if (!current) return null;
  const publication = current.value;
  const state = folderBatchState(publication, running);
  if (!state) return null;
  const { progress } = publication;
  const may = folderBatchActions(publication, subjectId);
  const percent = folderBatchPercent(progress);
  const line = state === "running" ? B.running(progress) : B.done(progress);
  const failure = state === "failed" ? progress.failure : null;

  return (
    <section
      data-slot="managed-folder-progress"
      data-state={state}
      data-publication={publication.id}
      aria-label={B.heading}
      className={className ?? "flex min-w-0 flex-col gap-3"}
    >
      {state === "done" ? (
        <p className="flex items-center gap-2 font-medium">
          <CircleCheck aria-hidden="true" className="size-4 text-success" />
          {B.doneTitle}
        </p>
      ) : state === "stopped" ? (
        <p className="flex items-center gap-2 font-medium">
          <CircleMinus
            aria-hidden="true"
            className="size-4 text-muted-foreground"
          />
          {B.stoppedTitle}
        </p>
      ) : state === "paused" ? (
        <p className="font-medium">{B.pausedTitle}</p>
      ) : null}
      <div className="flex flex-col gap-1.5">
        <p
          role="status"
          aria-live="polite"
          data-slot="managed-folder-progress-line"
          className="text-meta"
        >
          {line}
        </p>
        <Progress value={percent} aria-label={line} className="h-1.5" />
      </div>
      {state === "paused" ? (
        <Text variant="meta" tone="muted">
          {may.continue ? B.pausedDetail : B.requesterDetail}
        </Text>
      ) : state === "stopped" ? (
        <Text
          variant="meta"
          tone="muted"
          data-slot="managed-folder-progress-stopped"
        >
          {B.stoppedDetail(progress)}
        </Text>
      ) : null}
      {failure ? (
        <Alert
          variant="destructive"
          role="status"
          data-slot="managed-folder-progress-failure"
          data-failure={failure.code}
        >
          <CircleAlert aria-hidden="true" />
          <AlertTitle className="[overflow-wrap:anywhere]">
            {B.failureTitle(failure.title)}
          </AlertTitle>
          <AlertDescription className="text-foreground">
            <span className="block">{B.failure[failure.code]}</span>
            <span className="block text-meta text-muted-foreground">
              {B.failureFix(progress)}
            </span>
          </AlertDescription>
        </Alert>
      ) : null}
      {error ? (
        <p
          role="alert"
          data-slot="managed-folder-progress-error"
          className="text-meta text-destructive"
        >
          {error}
        </p>
      ) : null}
      {(state === "paused" || state === "failed") &&
      (may.continue || may.stop) ? (
        <div className="flex flex-wrap gap-2">
          {may.continue ? (
            <Button
              size="sm"
              data-slot="managed-folder-progress-continue"
              onClick={batches.run}
            >
              {state === "failed" || error ? B.tryAgain : B.continue}
            </Button>
          ) : null}
          {may.stop ? (
            <Button
              size="sm"
              variant="outline"
              data-slot="managed-folder-progress-stop"
              onClick={() => setConfirming(true)}
            >
              {B.stop}
            </Button>
          ) : null}
        </div>
      ) : state === "running" && may.stop ? (
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            data-slot="managed-folder-progress-stop"
            onClick={() => setConfirming(true)}
          >
            {B.stop}
          </Button>
        </div>
      ) : state === "stopped" && onPublishRest ? (
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            data-slot="managed-folder-progress-rest"
            onClick={onPublishRest}
          >
            {B.publishRest}
          </Button>
        </div>
      ) : null}
      <CommentDecisionDialog
        text={
          confirming
            ? {
                title: B.stopTitle,
                description: B.stopDescription,
                confirm: B.confirmStop,
              }
            : null
        }
        destructive
        note=""
        onOpenChange={(open) => {
          if (!open) setConfirming(false);
        }}
        onDone={() => setConfirming(false)}
        onStale={() => setConfirming(false)}
        run={async () => {
          // The call in flight moves the ETag on: wait for it, then stop with the newest one.
          const outcome = await stopFolderBatches(
            batches.pause,
            batches.latest,
            current,
            (id, etag) =>
              managedClient().decideFolderPublication(
                id,
                { decision: "stop" },
                etag,
              ),
          );
          if (outcome.kind === "approved") {
            // The last batch finished it first: nothing to stop, it is published.
            batches.finishNow();
            return true;
          }
          batches.adopt(outcome.value);
          onStopped?.(outcome.value);
          return true;
        }}
        refusal={(caught) => {
          const stale =
            isManagedApiError(caught) &&
            [
              "conflict",
              "precondition-failed",
              "precondition-required",
            ].includes(caught.code);
          return {
            stale,
            message:
              explainedConflict(caught) ??
              (stale ? B.changed : managedErrorMessage(caught)),
          };
        }}
      />
    </section>
  );
}
