/**
 * DG-665: on a phone the Details and the Comments panel cover the whole page, the block and the
 * story panel in it included. A page's own panel that has just been opened there closes them, so
 * the person sees what they asked for. Focus is not handed back to where either came from: it
 * belongs to the new panel. Side by side, on a wider screen, nothing needs to close.
 */
import {
  detailsPanelActions,
  detailsPanelStore,
} from "../managed/details-store";
import { comments } from "./store";

export function closeCoveringPanels(): void {
  const details = detailsPanelStore.get().documentId;
  if (details !== null) detailsPanelActions.closeFor(details);
  if (comments.store.get().panelOpen) comments.closePanel();
}
