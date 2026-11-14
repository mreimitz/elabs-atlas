/**
 * The drawn sizes of a picture, figure or chart in the editor, read from the page: the width of
 * the text it stands in (the settings window's "% | px" switch converts at it) and, GitHub #20,
 * the picture's own drawn width. The settings window and the node toolbar ask both whether left,
 * centre and right can show (`alignmentShows`), so they turn them off for the same picture.
 * Each returns null when the page cannot tell (no layout, nothing drawn yet).
 */
import type { AtlasEditorHandle } from "./engine/create-editor";

function nodeElement(handle: AtlasEditorHandle, pos: number): Element | null {
  const node = handle.view().nodeDOM(pos);
  return node instanceof Element ? node : null;
}

/** The pixel width of the text column the node at `pos` stands in; null when it cannot be read. */
export function textWidthAt(
  handle: AtlasEditorHandle,
  pos: number,
): number | null {
  try {
    const view = handle.view();
    const node = view.nodeDOM(pos);
    const column =
      (node instanceof HTMLElement ? node.parentElement : null) ?? view.dom;
    const style = getComputedStyle(column);
    const width =
      column.clientWidth -
      (parseFloat(style.paddingLeft) || 0) -
      (parseFloat(style.paddingRight) || 0);
    return width > 0 ? Math.round(width) : null;
  } catch {
    return null;
  }
}

/**
 * The own drawn width of the picture or figure at `pos`, in CSS pixels: the drawn picture's
 * width attribute (a figure's) or its loaded width, narrowed by a height cap (`height`);
 * null when nothing is drawn yet.
 */
export function ownWidthAt(
  handle: AtlasEditorHandle,
  pos: number,
): number | null {
  try {
    const img = nodeElement(handle, pos)?.querySelector("img");
    if (!img) return null;
    const width = Number(img.getAttribute("width")) || img.naturalWidth;
    const height = Number(img.getAttribute("height")) || img.naturalHeight;
    if (!width) return null;
    const cap = parseFloat(img.style.maxHeight);
    return cap > 0 && height > cap ? (width * cap) / height : width;
  } catch {
    return null;
  }
}
