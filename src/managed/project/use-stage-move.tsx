/**
 * DG-261: one stage move for the board's drop, the phone's stage menu and the Project page's
 * stepper (RS-23 contract §7). `request` follows `decideStageDrop`: nothing for a card the person
 * may not move or its own stage, the archive reason dialog for Archived, else the move at once.
 * The write is `moveStage` (one 412 re-read and retry); a refusal shows as a toast, or in the
 * dialog when it came from there.
 */
import { useState, type ReactNode } from "react";
import { toast } from "@elabs-ai/components-ui";
import { managedErrorMessage } from "../client";
import type { ProjectStage } from "../guards";
import { managedClient } from "../store";
import { decideStageDrop, moveStage, stageInput } from "../stage-drop";
import { ArchiveReasonDialog } from "./archive-reason-dialog";
import type { ProjectCard, ProjectResolved } from "./project-guards";

export const STAGE_MOVE_LABELS = {
  failed: (name: string) => `Could not move ${name}`,
} as const;

/** What a move needs to know about the project. */
export type StageTarget = Pick<
  ProjectCard,
  "documentId" | "name" | "stage" | "etag" | "permissions"
>;

export function useStageMove<T extends StageTarget>(
  onMoved: (target: T, moved: ProjectResolved) => void,
): {
  request: (target: T, stage: ProjectStage) => void;
  /** The document id of the project being moved, else `null`. */
  busy: string | null;
  /** The archive reason dialog, to render once. */
  dialog: ReactNode;
} {
  const [archiving, setArchiving] = useState<T | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const commit = async (target: T, stage: ProjectStage, reason?: string) => {
    setBusy(target.documentId);
    try {
      const moved = await moveStage(
        managedClient(),
        target,
        stageInput(stage, reason),
      );
      onMoved(target, moved);
    } finally {
      setBusy(null);
    }
  };

  const request = (target: T, stage: ProjectStage) => {
    if (busy) return;
    const outcome = decideStageDrop(target, stage);
    if (outcome === "ignore") return;
    if (outcome === "reason") return setArchiving(target);
    commit(target, stage).then(
      () => undefined,
      (error: unknown) =>
        toast.error(STAGE_MOVE_LABELS.failed(target.name), {
          description: managedErrorMessage(error),
        }),
    );
  };

  const dialog = archiving ? (
    <ArchiveReasonDialog
      name={archiving.name}
      open
      onOpenChange={(open) => {
        if (!open) setArchiving(null);
      }}
      onSubmit={(reason) => commit(archiving, "archived", reason)}
    />
  ) : null;

  return { request, busy, dialog };
}
