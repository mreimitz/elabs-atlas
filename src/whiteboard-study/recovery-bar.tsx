/**
 * DG-532 study, S6: the bar that tells the person a save or an upload failed and offers the
 * recovery. One bar at a time, at the top of the canvas, announced as an alert; the accent button
 * is the likely next step and the other choice is a gray plate (`.claude/rules/ui-controls.md`).
 * Saved and saving are not shown here: that state belongs in the document bar, and the study
 * reports it only as `data-wb-save` on the canvas for its browser check.
 */
import { Button } from "@elabs-ai/components-ui";
import { Panel } from "../compat/flow";
import { RECOVERY_LABELS } from "./hosted-board";

export type RecoveryProblem =
  "failed" | "lost" | "stale" | "unchecked" | "upload";

export interface RecoveryBarProps {
  problem: RecoveryProblem;
  /** A recovery is running: both choices wait for it. */
  busy: boolean;
  onTryAgain: () => void;
  onKeepMine: () => void;
  onDiscardMine: () => void;
  onCancelUpload: () => void;
}

const MESSAGE: Record<RecoveryProblem, string> = {
  failed: RECOVERY_LABELS.failed,
  lost: RECOVERY_LABELS.lost,
  stale: RECOVERY_LABELS.stale,
  unchecked: RECOVERY_LABELS.unchecked,
  upload: RECOVERY_LABELS.uploadFailed,
};

export function RecoveryBar({
  problem,
  busy,
  onTryAgain,
  onKeepMine,
  onDiscardMine,
  onCancelUpload,
}: RecoveryBarProps) {
  return (
    <Panel position="top-center">
      <div
        role="alert"
        data-slot="whiteboard-recovery"
        data-problem={problem}
        className="flex max-w-[min(42rem,calc(100vw-2rem))] flex-wrap items-center gap-2 rounded-md bg-surface-elevated p-1.5 ps-3 shadow-ring-sm"
      >
        <span className="text-sm text-foreground">{MESSAGE[problem]}</span>
        {problem === "unchecked" ? (
          // Whether the person's last save landed is unknown: keeping could add it twice.
          <Button
            type="button"
            size="sm"
            disabled={busy}
            onClick={onDiscardMine}
          >
            {RECOVERY_LABELS.discardMine}
          </Button>
        ) : problem === "stale" ? (
          <>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={onDiscardMine}
            >
              {RECOVERY_LABELS.discardMine}
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={busy}
              onClick={onKeepMine}
            >
              {RECOVERY_LABELS.keepMine}
            </Button>
          </>
        ) : (
          <>
            {problem === "upload" ? (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={busy}
                onClick={onCancelUpload}
              >
                {RECOVERY_LABELS.cancelUpload}
              </Button>
            ) : null}
            <Button
              type="button"
              size="sm"
              disabled={busy}
              onClick={onTryAgain}
            >
              {RECOVERY_LABELS.tryAgain}
            </Button>
          </>
        )}
      </div>
    </Panel>
  );
}
