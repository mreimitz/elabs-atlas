/**
 * DG-543: the banner on both boards while a merge is pending (item.md, "Interaction
 * specification"). It says which way the content goes, opens the stage rows (View status) and,
 * for the person who started the merge, offers Resume and Stop merging. It is shown on a phone
 * too; only the menu entry is not.
 */
import { useEffect, useState } from "react";
import { Merge } from "lucide-react";
import { Button, ConfirmDialog, Text, toast } from "@elabs-ai/components-ui";
import { DIALOG_SHELL_LABELS } from "../../shell/dialog-shell";
import { isAbort, managedErrorMessage } from "../client";
import { managedClient } from "../store";
import type { WhiteboardMerge } from "./merge-guards";
import { MergeDialog, finishMerge } from "./merge-dialog";
import { MERGE_LABELS, bannerText } from "./merge-model";

export function WhiteboardMergeBanner({
  documentId,
  title,
  folderId,
}: {
  documentId: string;
  /** This board's title: the source's name in the done toast when it is the source. */
  title: string;
  folderId: string;
}) {
  const [merge, setMerge] = useState<WhiteboardMerge | null>(null);
  const [otherTitle, setOtherTitle] = useState<string | null>(null);
  const [viewing, setViewing] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setMerge(null);
    managedClient()
      .listWhiteboardMerges(documentId, controller.signal)
      .then(
        (items) => {
          if (!controller.signal.aborted) setMerge(items[0] ?? null);
        },
        // No banner when the list cannot be read: the board itself still works.
        () => undefined,
      );
    return () => controller.abort();
  }, [documentId]);

  const side = merge
    ? merge.sourceDocumentId === documentId
      ? "source"
      : "target"
    : null;
  const otherId = merge
    ? side === "source"
      ? merge.targetDocumentId
      : merge.sourceDocumentId
    : null;
  useEffect(() => {
    if (!otherId) return;
    const controller = new AbortController();
    setOtherTitle(null);
    managedClient()
      .getDocument(otherId, controller.signal)
      .then(
        ({ value }) => {
          if (!controller.signal.aborted) setOtherTitle(value.title);
        },
        (error: unknown) => {
          // The other board may be one this person cannot open: the banner names it generically.
          if (!isAbort(error)) setOtherTitle(null);
        },
      );
    return () => controller.abort();
  }, [otherId]);

  if (!merge || !side) return null;
  const source =
    side === "source"
      ? { id: documentId, title, folderId }
      : { id: merge.sourceDocumentId, title: otherTitle ?? "" };
  const changed = (next: WhiteboardMerge) => {
    setMerge(
      next.status === "running" || next.status === "waiting" ? next : null,
    );
  };

  const resume = () => {
    setBusy(true);
    managedClient()
      .resumeWhiteboardMerge(merge.id)
      .then(
        (next) => {
          setBusy(false);
          changed(next);
          if (next.status === "done") finishMerge(next, source);
          else setViewing(true);
        },
        (error: unknown) => {
          setBusy(false);
          toast.error(MERGE_LABELS.stepFailed, {
            description: managedErrorMessage(error),
          });
        },
      );
  };
  const stop = () => {
    setStopping(false);
    setBusy(true);
    managedClient()
      .abandonWhiteboardMerge(merge.id)
      .then(
        (next) => {
          setBusy(false);
          changed(next);
          toast.success(MERGE_LABELS.stopped);
        },
        (error: unknown) => {
          setBusy(false);
          toast.error(MERGE_LABELS.stopFailed, {
            description: managedErrorMessage(error),
          });
        },
      );
  };

  return (
    <div
      data-slot="whiteboard-merge-banner"
      data-side={side}
      data-status={merge.status}
      className="mx-4 mt-2 flex flex-wrap items-center gap-3 rounded-md border border-warning bg-warning/10 px-3 py-2"
    >
      <Merge aria-hidden="true" className="size-4 shrink-0 text-warning-text" />
      <Text variant="body" role="status" className="min-w-0 flex-1">
        {bannerText(side, otherTitle)}
      </Text>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" onClick={() => setViewing(true)}>
          {MERGE_LABELS.viewStatus}
        </Button>
        {merge.mine ? (
          <>
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              data-slot="whiteboard-merge-resume"
              onClick={resume}
            >
              {MERGE_LABELS.resume}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              data-slot="whiteboard-merge-stop"
              onClick={() => setStopping(true)}
            >
              {MERGE_LABELS.stopMerging}
            </Button>
          </>
        ) : null}
      </div>
      {viewing ? (
        <MergeDialog
          source={source}
          merge={merge}
          onClose={() => setViewing(false)}
          onMergeChange={changed}
        />
      ) : null}
      <ConfirmDialog
        open={stopping}
        onOpenChange={setStopping}
        tone="destructive"
        title={MERGE_LABELS.stopTitle}
        description={MERGE_LABELS.stopDescription}
        confirmLabel={MERGE_LABELS.stopConfirm}
        cancelLabel={DIALOG_SHELL_LABELS.cancel}
        onConfirm={stop}
      />
    </div>
  );
}
