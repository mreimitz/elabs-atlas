/**
 * DG-76 step 5 in the browser: the author of a stale proposal brings their private draft up
 * to date with what was published since. A clean merge makes a new private revision (the
 * author then submits it again); an overlap lists the paths and writes nothing.
 */
import { useEffect, useState } from "react";
import { Button, Dialog } from "@elabs-ai/components-ui";
import { DialogShell } from "../shell/dialog-shell";
import { toHash } from "../routes/use-hash";
import { managedErrorMessage, type ProposalReconciliation } from "./client";
import type { ReviewProposal } from "./guards";
import {
  RECONCILE_LABELS,
  conflictPath,
  conflictSide,
  findProposalCopy,
} from "./proposal-reconcile-model";
import { managedClient } from "./store";

export function ReconcileProposalButton({
  proposal,
  etag,
}: {
  proposal: ReviewProposal;
  etag: string;
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ProposalReconciliation | null>(null);
  useEffect(() => {
    if (open) {
      setError(null);
      setResult(null);
      setPending(false);
    }
  }, [open]);

  const confirm = async () => {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      const copy = await findProposalCopy(managedClient(), proposal);
      if (!copy) return setError(RECONCILE_LABELS.noCopy);
      setResult(
        await managedClient().reconcileProposal(
          proposal.id,
          { expectedRevisionId: copy.headRevisionId },
          etag,
        ),
      );
    } catch (caught) {
      setError(managedErrorMessage(caught));
    } finally {
      setPending(false);
    }
  };

  const merged = result !== null && result.outcome !== "conflicts";
  const common = {
    "data-slot": "managed-reconcile",
    title: RECONCILE_LABELS.title,
    description: RECONCILE_LABELS.description,
  } as const;
  const content = (
    <>
      {error ? (
        <p role="alert" className="text-meta text-destructive">
          {error}
        </p>
      ) : null}
      {merged ? (
        <p role="status" className="text-meta">
          {RECONCILE_LABELS.done}{" "}
          <a
            href={toHash({
              kind: "managed",
              view: "document",
              id: result.documentId,
            })}
            className="underline underline-offset-2 focus-ring"
          >
            {RECONCILE_LABELS.openDraft}
          </a>
        </p>
      ) : null}
      {result?.outcome === "conflicts" ? (
        <div
          role="alert"
          data-slot="managed-reconcile-conflicts"
          className="flex flex-col gap-2"
        >
          <p className="text-meta text-destructive">
            {RECONCILE_LABELS.conflictsTitle}
          </p>
          <ul className="flex max-h-64 flex-col gap-2 overflow-y-auto">
            {result.conflicts.map((conflict, index) => (
              <li
                key={index}
                className="rounded-md border border-border p-2 text-meta"
              >
                <div className="font-medium">{conflictPath(conflict.path)}</div>
                <div className="break-words">
                  {RECONCILE_LABELS.base}: {conflictSide(conflict.base)}
                </div>
                <div className="break-words">
                  {RECONCILE_LABELS.ours}: {conflictSide(conflict.ours)}
                </div>
                <div className="break-words">
                  {RECONCILE_LABELS.theirs}: {conflictSide(conflict.theirs)}
                </div>
              </li>
            ))}
          </ul>
          {result.conflictsTruncated ? (
            <p className="text-meta text-muted-foreground">
              {RECONCILE_LABELS.conflictsMore}
            </p>
          ) : null}
        </div>
      ) : null}
    </>
  );
  return (
    <>
      <Button
        variant="outline"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        {RECONCILE_LABELS.action}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!pending) setOpen(next);
        }}
      >
        {result ? (
          <DialogShell
            size="md"
            {...common}
            variant="read-only"
            closeLabel={RECONCILE_LABELS.close}
          >
            {content}
          </DialogShell>
        ) : (
          <DialogShell
            size="md"
            {...common}
            secondary={{ label: RECONCILE_LABELS.cancel, disabled: pending }}
            primary={{
              label: pending
                ? RECONCILE_LABELS.working
                : RECONCILE_LABELS.confirm,
              busy: pending,
              onClick: () => void confirm(),
            }}
          >
            {content}
          </DialogShell>
        )}
      </Dialog>
    </>
  );
}
