/**
 * DG-94 P4c — the one polite live region that says where a dragged or nudged process step went
 * ("Discovery call moved: 40 px from the left of the Sales lane."), or why it did not move.
 * Mounted with every process canvas, before anything is announced, so the first move is read;
 * every announcement replaces its text node, so a repeated message is read again.
 */
import { useProcessDragStatus } from "./use-process-drag";

export function ProcessDragStatus() {
  const { text, key } = useProcessDragStatus();
  // A new node per announcement (`key`): the same words twice in a row are announced twice.
  return (
    <div
      data-slot="process-drag-status"
      role="status"
      aria-live="polite"
      className="sr-only"
    >
      <span key={key}>{text}</span>
    </div>
  );
}
