/**
 * DG-176: a modal dialog's screen-reader markers are not edits. A Radix dialog calls
 * `hideOthers` from the `aria-hidden` package, which sets `data-aria-hidden` and then
 * `aria-hidden` on every element outside the dialog, and removes them in the reverse order on
 * close. It keeps every `[aria-live]` region visible, so when the document holds one (a chart's
 * navigator status) the walk descends into the editor and marks the blocks around that chart.
 * ProseMirror reads each attribute change on a block as an outside edit; it joins the changed
 * blocks into one range and redraws all of it, chart blocks in between included, so a chart
 * lost its open dialog (Edit chart opened nothing in a document with a second chart).
 *
 * The fix sits in front of the whole view, not in the chart's node view: the chart's own view
 * already ignores changes inside itself (it has no editable content), and the redraw comes from
 * the markers on the paragraphs, headings and columns beside it.
 *
 * ProseMirror skips `contenteditable` changes the same way; it has no option for other
 * attributes, so this plugin filters them in front of the view's mutation reader
 * (`domObserver.registerMutation`, prosemirror-view 1.x). Only the markers are skipped: every
 * `data-aria-hidden` change, and an `aria-hidden` change on an element that carries the marker
 * or got it in the same run. Any other `aria-hidden` change is read as before.
 */
import { Plugin, PluginKey } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { $prose } from "@milkdown/kit/utils";

/** The marker `hideOthers` writes by default (Radix passes no other). */
export const MODAL_MARKER = "data-aria-hidden";
/** The attribute `hideOthers` controls alongside its marker. */
export const MODAL_CONTROL = "aria-hidden";

type ReadMutation = (mutation: MutationRecord, added: Node[]) => unknown;

interface MutationReader {
  registerMutation: ReadMutation;
  [INSTALLED]?: true;
}

const INSTALLED = Symbol.for("atlas.modal-markers");
const KEY = new PluginKey("atlas-modal-markers");
let warned = false;

/**
 * A filter for one view's mutations. `marked` holds the elements the marker was set on and not
 * yet removed from: on close `hideOthers` removes `aria-hidden` before the marker, so the
 * element's own attributes no longer show it when ProseMirror reads the batch.
 */
export function modalMarkerFilter(): (mutation: MutationRecord) => boolean {
  const marked = new WeakSet<Node>();
  return (mutation) => {
    if (mutation.type !== "attributes") return false;
    const { target, attributeName } = mutation;
    if (attributeName === MODAL_MARKER) {
      // `hideOthers` sets the marker once ("true") and removes it once.
      if (mutation.oldValue === null) marked.add(target);
      else marked.delete(target);
      return true;
    }
    if (attributeName !== MODAL_CONTROL) return false;
    return (
      marked.has(target) ||
      (target instanceof Element && target.hasAttribute(MODAL_MARKER))
    );
  };
}

/**
 * Puts the filter in front of the view's mutation reader; returns the undo, or null when it is
 * already installed on this reader or the reader is not there.
 */
export function ignoreModalMarkers(view: EditorView): (() => void) | null {
  const reader = (view as unknown as { domObserver?: MutationReader })
    .domObserver;
  if (!reader || typeof reader.registerMutation !== "function") {
    if (!warned) {
      warned = true;
      console.warn(
        "Atlas editor: prosemirror-view has no domObserver.registerMutation; opening a dialog may redraw the document (DG-176).",
      );
    }
    return null;
  }
  if (reader[INSTALLED]) return null;
  const read = reader.registerMutation;
  const skip = modalMarkerFilter();
  const filtered: ReadMutation = function (this: unknown, mutation, added) {
    if (skip(mutation)) return null;
    return read.call(this, mutation, added);
  };
  reader.registerMutation = filtered;
  reader[INSTALLED] = true;
  return () => {
    if (reader.registerMutation === filtered) reader.registerMutation = read;
    delete reader[INSTALLED];
  };
}

export const modalMarkers = $prose(
  () =>
    new Plugin({
      key: KEY,
      view: (view) => {
        const undo = ignoreModalMarkers(view);
        return { destroy: () => undo?.() };
      },
    }),
);
