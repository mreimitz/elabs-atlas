/**
 * DG-193: the block handle's Edit for a block whose editor is its own node view's (a chart's
 * modal): an event sent to the block's element, which the view listens for. The surface keeps
 * no knowledge of each view's editor.
 */
import type { EditorView } from "@milkdown/kit/prose/view";

export const BLOCK_EDIT_EVENT = "atlas-block-edit";

/** Where the block's editor opens: DG-194's Caption on asks for the caption field. */
export type BlockEditStart = "caption";
export interface BlockEditDetail {
  start?: BlockEditStart;
}

/** Asks the block at `pos` to open its own editor; false when nothing is there to ask. */
export function requestBlockEdit(
  view: EditorView,
  pos: number,
  start?: BlockEditStart,
): boolean {
  const element = view.nodeDOM(pos);
  if (!(element instanceof HTMLElement)) return false;
  const target =
    element.querySelector<HTMLElement>('[data-slot="atlas-brand-block"]') ??
    element;
  target.dispatchEvent(
    new CustomEvent<BlockEditDetail>(BLOCK_EDIT_EVENT, {
      detail: start ? { start } : {},
    }),
  );
  return true;
}
