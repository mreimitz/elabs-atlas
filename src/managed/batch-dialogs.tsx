/**
 * DG-154 — the dialogs of a multi-selection's batch actions (rules: `batch-actions.ts`).
 *
 * - `BatchMoveDialog` is the Move dialog for several items: the same destination list and the
 *   same warnings, one "Check move" that previews every item, one Move that commits them.
 * - `BatchTrashDialog` asks once, listing the items, then moves each to Trash.
 *
 * Both run through the one action host (`action-host.tsx`), as the single dialogs do.
 */
import { useEffect, useId, useMemo, useState } from "react";
import { ShieldAlert } from "lucide-react";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Checkbox,
  Dialog,
  Label,
  Text,
  toast,
} from "@elabs-ai/components-ui";
import { DIALOG_SHELL_LABELS, DialogShell } from "../shell/dialog-shell";
import { navigate } from "../routes/use-hash";
import { managedErrorMessage } from "./client";
import { LockoutWarning } from "./lockout-warning";
import {
  BATCH_LABELS,
  batchDestinationGroups,
  commitBatchMove,
  nameList,
  previewBatchMove,
  sharedCurrentFolder,
  summarizeBatchPreview,
  trashBatch,
  type BatchPreviewSummary,
  type BatchResult,
  type BatchTrashTarget,
} from "./batch-actions";
import type { MoveTarget } from "./move-destinations";
import { DestinationList, MOVE_LABELS, moveErrorMessage } from "./move-dialog";
import { forgetRecent } from "./recent-store";
import { formatWhen, managesFolder, useManagedSession } from "./session";
import {
  managedClient,
  managedNavActions,
  managedNavStore,
  useKnownFolders,
  useManagedNav,
} from "./store";

/** The toast after a batch: all done, or how many and which were left. */
function reportBatch(
  result: BatchResult,
  total: number,
  words: {
    all: (count: number) => string;
    part: (done: number, total: number) => string;
    left: (names: string) => string;
  },
  action?: { label: string; onClick: () => void },
): void {
  if (result.failed.length === 0) {
    toast.success(words.all(result.done.length), action ? { action } : {});
    return;
  }
  const first = result.failed[0]!;
  toast.error(words.part(result.done.length, total), {
    description: `${words.left(nameList(result.failed.map((f) => f.name)))} ${first.message}`,
  });
}

type Step =
  | { kind: "choose" }
  | { kind: "checking" }
  | { kind: "previewed"; summary: BatchPreviewSummary }
  | { kind: "moving"; summary: BatchPreviewSummary };

/** The items that stay because their check was refused, each with the server's reason. */
export function RefusedItems({
  refused,
}: {
  refused: BatchPreviewSummary["refused"];
}) {
  return refused.map(({ names, reason }) => (
    <Text key={reason} className="[overflow-wrap:anywhere]">
      {BATCH_LABELS.refused(nameList(names), reason)}
    </Text>
  ));
}

export function BatchMoveDialog({
  targets,
  destination: initialDestination,
  onOpenChange,
  onMoved,
}: {
  targets: readonly MoveTarget[] | null;
  /** A drop of the selection onto a folder: that folder, chosen already. */
  destination?: string;
  onOpenChange: (open: boolean) => void;
  onMoved?: () => void;
}) {
  const id = useId();
  const folders = useKnownFolders();
  const session = useManagedSession();
  const personal = useManagedNav((s) =>
    s.personal.area?.status === "ready" ? s.personal.area : null,
  );
  const sharedList = useManagedNav((s) => s.shared.folders);
  const [destination, setDestination] = useState("");
  const [step, setStep] = useState<Step>({ kind: "choose" });
  const [acknowledged, setAcknowledged] = useState(false);
  const [lockoutAcknowledged, setLockoutAcknowledged] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!targets) return;
    setDestination(initialDestination ?? "");
    setStep({ kind: "choose" });
    setAcknowledged(false);
    setLockoutAcknowledged(false);
    setError(null);
    const { personal, shared } = managedNavStore.get();
    if (personal.status === "idle") void managedNavActions.loadPersonal();
    if (shared.status === "idle") void managedNavActions.loadShared();
    void managedNavActions.loadIndex();
  }, [targets, initialDestination]);

  const groups = useMemo(
    () =>
      batchDestinationGroups({
        targets: targets ?? [],
        folders,
        manages: (folder) => managesFolder(session, folder, folders),
        personalRoot: personal?.root ?? null,
        sharedList,
      }),
    [folders, personal, session, sharedList, targets],
  );

  const summary =
    step.kind === "previewed" || step.kind === "moving" ? step.summary : null;
  const needsAck = summary?.broadens === true;
  const locksOut = summary?.locksOut === true;
  const unacknowledged =
    (needsAck && !acknowledged) || (locksOut && !lockoutAcknowledged);
  const nothing = summary !== null && summary.ready.length === 0;
  const busy = step.kind === "checking" || step.kind === "moving";

  const choose = (value: string) => {
    setDestination(value);
    setStep({ kind: "choose" });
    setAcknowledged(false);
    setLockoutAcknowledged(false);
    setError(null);
  };

  const check = async () => {
    if (!targets || !destination) return;
    setStep({ kind: "checking" });
    setError(null);
    const entries = await previewBatchMove(
      managedClient(),
      targets,
      destination,
      moveErrorMessage,
    );
    setStep({ kind: "previewed", summary: summarizeBatchPreview(entries) });
  };

  const commit = async () => {
    if (!targets || !summary || nothing || unacknowledged) return;
    if (summary.expiresAt && Date.parse(summary.expiresAt) <= Date.now()) {
      setStep({ kind: "choose" });
      return setError(MOVE_LABELS.expired);
    }
    setStep({ kind: "moving", summary });
    const result = await commitBatchMove(
      managedClient(),
      summary.ready,
      { exposure: acknowledged, lockout: lockoutAcknowledged },
      moveErrorMessage,
    );
    reportBatch(result, targets.length, {
      all: BATCH_LABELS.moved,
      part: BATCH_LABELS.partlyMoved,
      left: BATCH_LABELS.notMoved,
    });
    if (result.done.length > 0) onMoved?.();
    onOpenChange(false);
  };

  const empty = groups.every((group) => group.options.length === 0);
  return (
    <Dialog
      open={targets !== null}
      onOpenChange={(open) => {
        if (!busy) onOpenChange(open);
      }}
    >
      <DialogShell
        size="md"
        data-slot="managed-move"
        data-batch=""
        className="flex max-h-[90dvh] flex-col"
        title={targets ? BATCH_LABELS.moveTitle(targets.length) : ""}
        description={BATCH_LABELS.moveDescription}
        bodyClassName="flex min-h-0 flex-1 flex-col gap-4"
        secondary={{ label: MOVE_LABELS.cancel, disabled: busy }}
        primary={
          summary
            ? {
                label:
                  step.kind === "moving"
                    ? MOVE_LABELS.moving
                    : MOVE_LABELS.move,
                disabled: busy || nothing || unacknowledged,
                busy: step.kind === "moving",
                onClick: () => void commit(),
              }
            : {
                label:
                  step.kind === "checking"
                    ? MOVE_LABELS.checking
                    : MOVE_LABELS.check,
                disabled: !destination || busy,
                busy: step.kind === "checking",
                onClick: () => void check(),
              }
        }
      >
        {empty ? (
          <Text tone="muted">{MOVE_LABELS.none}</Text>
        ) : (
          <DestinationList
            groups={groups}
            value={destination}
            onValueChange={choose}
            label={MOVE_LABELS.destinations}
            disabled={busy}
            currentFolderId={sharedCurrentFolder(targets ?? [])}
          />
        )}
        {summary ? (
          <section
            aria-live="polite"
            data-slot="managed-move-preview"
            className="flex flex-col gap-3"
          >
            {summary.blocked.length > 0 || nothing ? (
              <Alert variant="destructive">
                <ShieldAlert aria-hidden="true" />
                <AlertTitle>{BATCH_LABELS.blockedTitle}</AlertTitle>
                <AlertDescription className="flex flex-col gap-1">
                  {nothing ? <span>{BATCH_LABELS.nothingToMove}</span> : null}
                  {summary.blocked.length > 0 ? (
                    <span>
                      {BATCH_LABELS.blocked(nameList(summary.blocked))}
                    </span>
                  ) : null}
                  <RefusedItems refused={summary.refused} />
                </AlertDescription>
              </Alert>
            ) : (
              <RefusedItems refused={summary.refused} />
            )}
            {nothing ? null : needsAck ? (
              <Alert variant="warning">
                <ShieldAlert aria-hidden="true" />
                <AlertTitle>{MOVE_LABELS.broadensTitle}</AlertTitle>
                <AlertDescription className="flex flex-col gap-3">
                  <span>{MOVE_LABELS.broadens}</span>
                  <span className="flex items-start gap-2">
                    <Checkbox
                      id={`${id}-ack`}
                      checked={acknowledged}
                      disabled={busy}
                      onCheckedChange={(value) =>
                        setAcknowledged(value === true)
                      }
                    />
                    <Label htmlFor={`${id}-ack`} className="font-normal">
                      {MOVE_LABELS.confirm}
                    </Label>
                  </span>
                </AlertDescription>
              </Alert>
            ) : locksOut ? null : (
              <Text>{MOVE_LABELS.stays}</Text>
            )}
            {locksOut && !nothing ? (
              <LockoutWarning
                acknowledged={lockoutAcknowledged}
                onAcknowledgedChange={setLockoutAcknowledged}
                disabled={busy}
              />
            ) : null}
            {summary.expiresAt ? (
              <Text variant="meta" tone="muted">
                {MOVE_LABELS.expires(formatWhen(summary.expiresAt))}
              </Text>
            ) : null}
          </section>
        ) : null}
        {error ? (
          <p role="alert" className="text-meta text-destructive">
            {error}
          </p>
        ) : null}
      </DialogShell>
    </Dialog>
  );
}

export function BatchTrashDialog({
  targets,
  onOpenChange,
  onTrashed,
}: {
  targets: readonly BatchTrashTarget[] | null;
  onOpenChange: (open: boolean) => void;
  onTrashed?: (ids: readonly string[]) => void;
}) {
  const [pending, setPending] = useState(false);
  const confirm = async () => {
    if (!targets) return;
    setPending(true);
    const result = await trashBatch(
      managedClient(),
      targets,
      managedErrorMessage,
    );
    for (const documentId of result.trashedIds) {
      managedNavActions.forgetDocument(documentId);
    }
    forgetRecent(...result.trashedIds);
    for (const folderId of new Set(targets.map((target) => target.folderId)))
      managedNavActions.refreshFolder(folderId);
    reportBatch(
      result,
      targets.length,
      {
        all: BATCH_LABELS.trashed,
        part: BATCH_LABELS.partlyTrashed,
        left: BATCH_LABELS.notTrashed,
      },
      {
        label: BATCH_LABELS.openTrash,
        onClick: () => navigate({ kind: "managed", view: "trash" }),
      },
    );
    setPending(false);
    if (result.trashedIds.length > 0) onTrashed?.(result.trashedIds);
    onOpenChange(false);
  };
  return (
    <Dialog
      open={targets !== null}
      onOpenChange={(open) => {
        if (!pending) onOpenChange(open);
      }}
    >
      <DialogShell
        size="sm"
        variant="destructive"
        data-slot="managed-batch-trash"
        title={targets ? BATCH_LABELS.trashTitle(targets.length) : ""}
        description={BATCH_LABELS.trashDescription}
        secondary={{ label: DIALOG_SHELL_LABELS.cancel }}
        primary={{
          label: BATCH_LABELS.trashConfirm,
          busy: pending,
          onClick: () => void confirm(),
        }}
      >
        <ul
          data-slot="managed-batch-trash-items"
          className="flex max-h-48 flex-col gap-1 overflow-y-auto text-body"
        >
          {(targets ?? []).map((target) => (
            <li key={target.id} className="truncate">
              {target.title}
            </li>
          ))}
        </ul>
      </DialogShell>
    </Dialog>
  );
}
