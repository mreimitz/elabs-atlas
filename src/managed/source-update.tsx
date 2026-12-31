/**
 * The "original was updated" notice on a private copy (DG-75 step 4). It never blocks and
 * never changes the copy by itself. Compare shows the original's earlier publication (the
 * one this copy is based on) against its newest, with the same comparison view as History.
 * Reconcile adds a new private version, either the copy's own text re-based on the new
 * publication or the new publication's text; earlier versions stay in History.
 */
import { useEffect, useState } from "react";
import { Info } from "lucide-react";
import {
  Button,
  Dialog,
  StatePanel,
  Text,
  toast,
} from "@elabs-ai/components-ui";
import { DialogShell } from "../shell/dialog-shell";
import { isAbort, managedErrorMessage } from "./client";
import type {
  ManagedCompare,
  ManagedDocument,
  ManagedRevision,
} from "./guards";
import { CompareResult } from "./history-panel";
import { formatWhen } from "./session";
import { managedClient } from "./store";
import {
  isCompareDenied,
  latestPublicationYaml,
  ConvertedSourceError,
  readPublications,
  SOURCE_LABELS,
  sourceUpdateFor,
  sourceUpdateInputs,
  type SourceUpdate,
} from "./source-update-model";

type Result =
  | { kind: "loading" }
  | { kind: "unavailable"; reason: "base" | "author" }
  | { kind: "error"; message: string }
  | { kind: "ready"; compare: ManagedCompare };

/**
 * The update this copy's original has; `null` when current. It is read again only when the
 * original or the review base changes, never for a new head revision: the previous result
 * stays on screen until a newer one arrives.
 */
export function useSourceUpdate(
  document: Pick<ManagedDocument, "lineage">,
  head: Pick<ManagedRevision, "reviewBasePublicationId">,
): SourceUpdate | null {
  const [update, setUpdate] = useState<SourceUpdate | null>(null);
  const inputs = sourceUpdateInputs(document.lineage, head);
  const sourceDocumentId = inputs?.sourceDocumentId ?? null;
  const sourcePublicationId = inputs?.sourcePublicationId ?? null;
  const sourceRevisionId = inputs?.sourceRevisionId ?? null;
  const basePublicationId = inputs?.basePublicationId ?? null;
  useEffect(() => {
    if (!sourceDocumentId || !sourcePublicationId || !sourceRevisionId) {
      setUpdate(null);
      return;
    }
    const controller = new AbortController();
    const effectInputs = {
      sourceDocumentId,
      sourcePublicationId,
      sourceRevisionId,
      basePublicationId,
    };
    readPublications(managedClient(), sourceDocumentId, controller.signal).then(
      (publications) => {
        if (controller.signal.aborted) return;
        setUpdate(sourceUpdateFor(effectInputs, publications));
      },
      // The original is no longer readable or the read failed: keep what is shown, claim nothing new.
      () => undefined,
    );
    return () => controller.abort();
  }, [
    sourceDocumentId,
    sourcePublicationId,
    sourceRevisionId,
    basePublicationId,
  ]);
  return update;
}

export function SourceUpdateNotice({
  document,
  head,
  etag,
  canReconcile,
  onReconciled,
}: {
  document: ManagedDocument;
  head: ManagedRevision;
  etag: string;
  /** The person may save to this copy and nothing is waiting to be saved. */
  canReconcile: boolean;
  onReconciled: () => void;
}) {
  const update = useSourceUpdate(document, head);
  const [dialog, setDialog] = useState<"compare" | "reconcile" | null>(null);
  if (!update || !document.lineage) return null;
  const when = formatWhen(update.latest.createdAt);
  return (
    <div
      role="status"
      data-slot="managed-source-update"
      className="mx-4 mt-2 flex flex-wrap items-center gap-3 rounded-md border border-border bg-muted px-3 py-2"
    >
      <Info aria-hidden="true" className="size-4 shrink-0" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <Text className="font-medium">{SOURCE_LABELS.title}</Text>
        <Text variant="meta" tone="muted">
          {SOURCE_LABELS.body(when, update.latest.author.displayName)}
        </Text>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          aria-haspopup="dialog"
          onClick={() => setDialog("compare")}
        >
          {SOURCE_LABELS.compare}
        </Button>
        <Button
          size="sm"
          aria-haspopup="dialog"
          disabled={!canReconcile}
          title={canReconcile ? undefined : SOURCE_LABELS.reconcileBusy}
          onClick={() => setDialog("reconcile")}
        >
          {SOURCE_LABELS.reconcile}
        </Button>
      </div>
      <ReconcileDialog
        mode={dialog}
        onClose={() => setDialog(null)}
        update={update}
        document={document}
        head={head}
        etag={etag}
        onReconciled={() => {
          setDialog(null);
          onReconciled();
        }}
      />
    </div>
  );
}

function ReconcileDialog({
  mode,
  onClose,
  update,
  document,
  head,
  etag,
  onReconciled,
}: {
  mode: "compare" | "reconcile" | null;
  onClose: () => void;
  update: SourceUpdate;
  document: ManagedDocument;
  head: ManagedRevision;
  etag: string;
  onReconciled: () => void;
}) {
  const [result, setResult] = useState<Result>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const sourceId = update.latest.documentId;
  const baseRevisionId = update.baseRevisionId;
  const latestRevisionId = update.latest.revisionId;
  const open = mode !== null;
  useEffect(() => {
    if (!open) return;
    if (!baseRevisionId) {
      setResult({ kind: "unavailable", reason: "base" });
      return;
    }
    const controller = new AbortController();
    setResult({ kind: "loading" });
    managedClient()
      .compare(sourceId, baseRevisionId, latestRevisionId, controller.signal)
      .then(
        (compare) => {
          if (!controller.signal.aborted) setResult({ kind: "ready", compare });
        },
        (error: unknown) => {
          if (controller.signal.aborted || isAbort(error)) return;
          if (isCompareDenied(error)) {
            setResult({ kind: "unavailable", reason: "author" });
            return;
          }
          setResult({ kind: "error", message: managedErrorMessage(error) });
        },
      );
    return () => controller.abort();
  }, [open, sourceId, baseRevisionId, latestRevisionId, attempt]);

  const when = formatWhen(update.latest.createdAt);
  const reconcile = async (choice: "keep" | "start") => {
    setBusy(true);
    try {
      const yaml =
        choice === "keep"
          ? head.yaml
          : await latestPublicationYaml(managedClient(), update.latest.id);
      await managedClient().saveRevision(
        document.id,
        {
          expectedRevisionId: head.id,
          yaml,
          schemaVersion: head.schemaVersion,
          summary:
            choice === "keep"
              ? SOURCE_LABELS.keepSummary(when)
              : SOURCE_LABELS.startSummary(when),
          reviewBasePublicationId: update.latest.id,
        },
        etag,
      );
      toast.success(SOURCE_LABELS.done, {
        description: SOURCE_LABELS.doneDetail,
      });
      onReconciled();
    } catch (error) {
      toast.error(SOURCE_LABELS.failed, {
        description:
          error instanceof ConvertedSourceError
            ? error.message
            : managedErrorMessage(error),
      });
    } finally {
      setBusy(false);
    }
  };

  const body =
    result.kind === "loading" ? (
      <StatePanel kind="loading" title={SOURCE_LABELS.compareLoading} />
    ) : result.kind === "unavailable" ? (
      <Text tone="muted">
        {result.reason === "author"
          ? SOURCE_LABELS.compareNotAuthor
          : SOURCE_LABELS.compareUnavailable}
      </Text>
    ) : result.kind === "error" ? (
      <StatePanel
        kind="error"
        title={SOURCE_LABELS.compareFailed}
        description={result.message}
        actions={
          <Button onClick={() => setAttempt((n) => n + 1)}>
            {SOURCE_LABELS.retry}
          </Button>
        }
      />
    ) : (
      <CompareResult compare={result.compare} />
    );
  // DG-188: the shell's `xl` (the wide class it had, 1,024 px). Compare only shows: one Close.
  // Reconcile: Cancel, Keep my version, then Start from the updated original, with what each
  // choice does at the start of the footer row (above the buttons on a phone).
  const common = {
    "data-slot": "managed-source-compare",
    bodyClassName: "flex-1",
  } as const;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => (next || busy ? null : onClose())}
    >
      {mode === "reconcile" ? (
        <DialogShell
          size="xl"
          {...common}
          title={SOURCE_LABELS.reconcileTitle}
          description={SOURCE_LABELS.reconcileDescription}
          secondary={{
            label: SOURCE_LABELS.cancel,
            disabled: busy,
            closes: false,
            onClick: onClose,
          }}
          actions={[
            {
              label: (
                <span title={SOURCE_LABELS.keepDetail}>
                  {SOURCE_LABELS.keep}
                </span>
              ),
              disabled: busy,
              slot: "managed-source-keep",
              onClick: () => void reconcile("keep"),
            },
          ]}
          primary={{
            label: (
              <span title={SOURCE_LABELS.startDetail}>
                {SOURCE_LABELS.start}
              </span>
            ),
            disabled: busy,
            onClick: () => void reconcile("start"),
          }}
          footerStart={
            <Text variant="meta" tone="muted">
              {SOURCE_LABELS.keepDetail} {SOURCE_LABELS.startDetail}
            </Text>
          }
        >
          {body}
        </DialogShell>
      ) : (
        <DialogShell
          size="xl"
          {...common}
          variant="read-only"
          title={SOURCE_LABELS.compareTitle}
          description={
            update.base
              ? SOURCE_LABELS.compareDescription(
                  formatWhen(update.base.createdAt),
                  when,
                )
              : SOURCE_LABELS.compareTitle
          }
        >
          {body}
        </DialogShell>
      )}
    </Dialog>
  );
}
