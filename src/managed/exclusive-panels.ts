/**
 * DG-190: the Inspector and the Details panel are both docked on the right, so open together
 * they squeeze the canvas (and on a phone both cover the content). Whichever is opened last
 * closes the other:
 *
 * - Opening the Details panel (any menu, any tab) closes the Inspector.
 * - Opening the Inspector (its toggle, or Edit mode's switch) closes the Details panel for this
 *   page. That close does not hand focus back to the menu the panel came from: focus belongs to
 *   what the person just opened. Closing the Details panel by itself (Escape, Close) still
 *   returns focus to its menu, and closing the Inspector is unchanged.
 *
 * Pure wiring over the two stores, no React: `bindExclusivePanels` returns the unsubscribe.
 */
import { diagramStore, editActions } from "../state/diagram-store";
import { detailsPanelActions, detailsPanelStore } from "./details-store";

export function bindExclusivePanels(documentId: string): () => void {
  let inspectorWasOpen = diagramStore.get().inspectorOpen;
  let lastOpened = detailsPanelStore.get().opened;
  const unsubscribeInspector = diagramStore.subscribe(() => {
    const open = diagramStore.get().inspectorOpen;
    const rose = open && !inspectorWasOpen;
    inspectorWasOpen = open;
    if (rose) detailsPanelActions.closeFor(documentId);
  });
  const unsubscribeDetails = detailsPanelStore.subscribe(() => {
    const { opened, documentId: shown } = detailsPanelStore.get();
    const fresh = opened !== lastOpened;
    lastOpened = opened;
    if (fresh && shown === documentId) editActions.setInspectorOpen(false);
  });
  return () => {
    unsubscribeInspector();
    unsubscribeDetails();
  };
}
