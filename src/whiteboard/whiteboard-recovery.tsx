/**
 * DG-541: offers the edits an earlier page of this person left unsaved on this board ("You have
 * unsaved changes from 14:32."). "Restore my changes" makes them the board's unsaved text, which
 * is then saved as any edit is; where the board has changed since, the ordinary conflict question
 * follows. "Compare" first shows them beside the board as it is saved now. Someone who may no
 * longer edit the board can only download or discard them.
 */
import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Download, TriangleAlert } from "lucide-react";
import {
  Button,
  ConfirmDialog,
  Dialog,
  StatePanel,
  Text,
} from "@elabs-ai/components-ui";
import { exportYaml } from "../io/files";
import {
  useManagedEditing,
  whiteboardRecovery,
} from "../managed/editing/use-managed-editing";
import { publicEditStore } from "../managed/public-edit";
import { DialogShell } from "../shell/dialog-shell";
import { modeActions } from "../shell/mode-store";
import { createStore } from "../state/create-store";
import { BOARD_COMPARE_LABELS } from "./compare/compare-labels";
import { RECOVERY_LABELS } from "./labels";
import type { RecoveryState } from "./pending-recovery";

const BoardCompare = lazy(() => import("./compare/board-compare"));

const NOTHING = createStore<RecoveryState>({ offer: null });

export function WhiteboardRecovery({
  documentId,
  title,
  headText,
  headId,
  canEdit,
  editing,
}: {
  documentId: string;
  title: string;
  /** The board's saved text and revision. */
  headText: string;
  headId: string;
  /** May this person still edit the board? */
  canEdit: boolean;
  /** The board's editor is open. */
  editing: boolean;
}) {
  const recovery = whiteboardRecovery();
  const store = recovery?.store ?? NOTHING;
  const found = useSyncExternalStore(store.subscribe, () => store.get().offer);
  const offer = found?.documentId === documentId ? found : null;
  const open = useManagedEditing((s) => s.documentId === documentId);
  /** "Restore my changes" was pressed: goes on once the editor is open. */
  const [restoring, setRestoring] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [comparing, setComparing] = useState(false);
  const asking = useSyncExternalStore(
    publicEditStore.subscribe,
    () => publicEditStore.get().asking === documentId,
  );
  const asked = useRef(false);

  useEffect(() => {
    void recovery?.look(documentId, headText);
  }, [recovery, documentId, headText]);

  useEffect(() => {
    // "Edit live in Public?" was answered with Cancel: the offer waits as before.
    if (asked.current && !asking && !editing) setRestoring(false);
    asked.current = asking;
  }, [asking, editing]);

  useEffect(() => {
    if (!restoring || !editing || !open || !recovery) return;
    setRestoring(false);
    void recovery.restore();
  }, [restoring, editing, open, recovery]);

  if (!recovery || !offer) return null;
  const moved = offer.conflict || offer.baseRevisionId !== headId;
  return (
    <div
      data-slot="whiteboard-recovery"
      data-moved={moved || undefined}
      className="mx-4 mt-2 flex flex-wrap items-center gap-3 rounded-md border border-warning bg-warning/10 px-3 py-2"
    >
      <TriangleAlert
        aria-hidden="true"
        className="size-4 shrink-0 text-warning-text"
      />
      <Text variant="body" role="status" className="min-w-0 flex-1">
        {RECOVERY_LABELS.offer(offer.changedAt)} {RECOVERY_LABELS.shown}
        {canEdit ? (
          moved ? (
            <> {RECOVERY_LABELS.moved}</>
          ) : null
        ) : (
          <> {RECOVERY_LABELS.noAccess}</>
        )}
      </Text>
      <div className="flex flex-wrap gap-2">
        {canEdit ? (
          <Button
            size="sm"
            disabled={restoring && !asking}
            onClick={() => {
              setRestoring(true);
              if (!editing) modeActions.setMode("edit");
            }}
          >
            {RECOVERY_LABELS.restore}
          </Button>
        ) : (
          <Button size="sm" onClick={() => exportYaml(offer.text, title)}>
            <Download aria-hidden="true" />
            {RECOVERY_LABELS.download}
          </Button>
        )}
        {canEdit ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => setComparing(true)}
          >
            {RECOVERY_LABELS.compare}
          </Button>
        ) : null}
        <Button
          size="sm"
          variant="ghost"
          className="text-destructive-text"
          onClick={() => setConfirming(true)}
        >
          {RECOVERY_LABELS.discard}
        </Button>
      </div>
      <Dialog open={comparing} onOpenChange={setComparing}>
        <DialogShell
          size="xl"
          variant="read-only"
          data-slot="whiteboard-recovery-compare"
          title={BOARD_COMPARE_LABELS.recoveryTitle}
        >
          <Suspense
            fallback={
              <StatePanel
                kind="loading"
                title={BOARD_COMPARE_LABELS.recoveryLoading}
              />
            }
          >
            <BoardCompare
              boardId={documentId}
              left={{
                text: headText,
                name: BOARD_COMPARE_LABELS.recoveryLeft,
              }}
              right={{
                text: offer.text,
                name: BOARD_COMPARE_LABELS.recoveryRight,
              }}
            />
          </Suspense>
        </DialogShell>
      </Dialog>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        tone="destructive"
        title={RECOVERY_LABELS.discardTitle}
        description={RECOVERY_LABELS.discardText}
        confirmLabel={RECOVERY_LABELS.discard}
        cancelLabel={RECOVERY_LABELS.keep}
        onConfirm={() => {
          setConfirming(false);
          void recovery.discard();
        }}
      />
    </div>
  );
}
