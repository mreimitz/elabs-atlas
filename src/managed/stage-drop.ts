/**
 * DG-261: a Projects board card dropped on a stage column (RS-23 contract §7, reuse spike 2).
 * A board drop is not a move (the folder stays) but a stage write, so the card reuses the
 * Explorer's drag encoding (`MANAGED_DRAG_TYPE`, `encodeDrag`) and these React-free rules decide
 * what a drop does; the page's stage stepper goes through the same `moveStage`.
 *
 * A card lifts only when `ProjectCard.permissions.setStage` is true, so a non-member's drag never
 * starts and shows nothing. A drop on the card's own column does nothing; a drop on Archived asks
 * for the optional reason first; any other drop writes the stage with the card's ETag, and a
 * stale ETag (412) re-reads the project and retries once.
 *
 * The board keeps its own lifted card instead of `setDragging`: the sidebar's and Explorer's
 * folder targets accept only that in-page drag, so a card dragged over a folder is never taken
 * for a move.
 */
import {
  isManagedApiError,
  type ManagedClient,
  type ProjectStageInput,
} from "./client";
import { decodeDrag, encodeDrag, type DragItem } from "./drop-move";
import type { ProjectStage } from "./guards";
import type { ProjectCard, ProjectResolved } from "./project/project-guards";

export { MANAGED_DRAG_TYPE } from "./drop-move";

/** The longest archive reason the server takes (contract §1 `archivedReason`). */
export const ARCHIVE_REASON_MAX = 500;

type Liftable = Pick<ProjectCard, "permissions">;

/** Whether this person may pick the card up (owner, co-owners and administrators). */
export function canLift(card: Liftable | null | undefined): boolean {
  return card?.permissions.setStage === true;
}

/** The drag payload of a card: the project file, in the Explorer's encoding. */
export function projectDragItem(
  card: Pick<ProjectCard, "documentId" | "folderId" | "name">,
): DragItem {
  return {
    kind: "document",
    id: card.documentId,
    name: card.name,
    currentFolderId: card.folderId,
  };
}

export function encodeProjectDrag(
  card: Pick<ProjectCard, "documentId" | "folderId" | "name">,
): string {
  return encodeDrag(projectDragItem(card));
}

/**
 * The card a drop acts on: the board's own lifted card, and only when the payload the browser
 * hands over names the same project file. Another window can set our drag type with any id, so
 * a payload alone is never trusted (as `droppedItem` in `folder-drop.ts`).
 */
export function droppedCard<T extends Pick<ProjectCard, "documentId">>(
  lifted: T | null,
  raw: string,
): T | null {
  const payload = decodeDrag(raw);
  return lifted &&
    payload?.kind === "document" &&
    payload.id === lifted.documentId
    ? lifted
    : null;
}

/** `ignore`: nothing happens; `reason`: ask for the archive reason, then commit; `commit`. */
export type StageDropOutcome = "ignore" | "reason" | "commit";

/** What dropping `card` on the `target` column does. */
export function decideStageDrop(
  card: (Liftable & Pick<ProjectCard, "stage">) | null | undefined,
  target: ProjectStage,
): StageDropOutcome {
  if (!card || !canLift(card)) return "ignore";
  if (card.stage === target) return "ignore";
  return target === "archived" ? "reason" : "commit";
}

/** Whether the column shows itself as a drop target for the lifted card. */
export function columnAccepts(
  card: (Liftable & Pick<ProjectCard, "stage">) | null | undefined,
  target: ProjectStage,
): boolean {
  return decideStageDrop(card, target) !== "ignore";
}

/** The request body for a move: a reason only with Archived, trimmed and bounded. */
export function stageInput(
  stage: ProjectStage,
  reason?: string | null,
): ProjectStageInput {
  const text = reason?.trim() ?? "";
  return stage === "archived" && text
    ? { stage, reason: text.slice(0, ARCHIVE_REASON_MAX) }
    : { stage };
}

export type StageWriter = Pick<ManagedClient, "setProjectStage" | "getProject">;

function stale(error: unknown): boolean {
  return isManagedApiError(error) && error.status === 412;
}

/**
 * Writes the stage under `etag`; a stale ETag re-reads the project and retries exactly once
 * (a second 412 is the caller's to show). No ETag (a card the server sent without one) reads
 * first.
 */
export async function moveStage(
  client: StageWriter,
  project: { documentId: string; etag: string | null },
  input: ProjectStageInput,
): Promise<ProjectResolved> {
  const reread = async () => {
    const fresh = await client.getProject(project.documentId);
    if (!fresh.etag) throw new Error("The project has no version to move.");
    return fresh.etag;
  };
  const first = project.etag ?? (await reread());
  try {
    return await client.setProjectStage(project.documentId, first, input);
  } catch (error) {
    if (!stale(error)) throw error;
    return client.setProjectStage(project.documentId, await reread(), input);
  }
}

/**
 * The card being dragged on the board. Browsers hide `dataTransfer` data until the drop, so
 * columns decide whether to highlight from this; the drop itself checks the payload.
 */
let lifted: ProjectCard | null = null;

export function setLiftedCard(card: ProjectCard | null): void {
  lifted = card;
}

export function liftedCard(): ProjectCard | null {
  return lifted;
}
