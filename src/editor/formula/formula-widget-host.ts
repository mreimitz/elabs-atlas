/**
 * DG-596 M2b: Monaco's floating widgets (completion list, parameter help, hovers) live in one
 * element at the end of `<body>`. A card that moves with a CSS transform would otherwise draw
 * fixed widgets off screen, and the app's own classes (a bare `.main`, for example) would reach
 * the widgets' inner elements. The host carries Monaco's class so its styles apply, and none of
 * the app's.
 *
 * Until the elabs components offer this as a prop of `CodeEditor` (see the DG-596 hand-off), Atlas
 * passes the host as `overflowWidgetsDomNode` itself.
 */
export const WIDGET_HOST_ATTRIBUTE = "data-formula-widget-host";

/** Selectors of the widgets that, while visible, own the Escape key. */
export const OPEN_LIST_SELECTOR = [
  ".suggest-widget.visible",
  ".parameter-hints-widget.visible",
].join(", ");

export function getFormulaWidgetHost(doc: Document = document): HTMLElement {
  let host = doc.querySelector<HTMLElement>(`[${WIDGET_HOST_ATTRIBUTE}]`);
  if (!host) {
    host = doc.createElement("div");
    host.setAttribute(WIDGET_HOST_ATTRIBUTE, "");
    host.className = "monaco-editor";
    host.style.position = "absolute";
    host.style.top = "0";
    host.style.left = "0";
    host.style.width = "0";
    host.style.height = "0";
    host.style.overflow = "visible";
    // A modal card sets pointer-events: none on everything outside it; the widgets must stay usable.
    host.style.pointerEvents = "auto";
  }
  // Later portals (dialogs, popovers) append after it; keep it last so its widgets draw above them.
  if (host.parentElement !== doc.body || doc.body.lastElementChild !== host)
    doc.body.append(host);
  return host;
}

export const insideWidgetHost = (node: Node | null, doc: Document = document) =>
  !!node && !!doc.querySelector(`[${WIDGET_HOST_ATTRIBUTE}]`)?.contains(node);

/**
 * True when a click or focus outside a menu that holds a formula field must not close it: the
 * editor's own lists, which float in the widget host, and a list that is closing (the type menu
 * that chose "Formula" still takes the focus while it fades out).
 */
export const keepsFormulaMenuOpen = (
  node: Node | null,
  doc: Document = document,
): boolean => {
  if (!node) return false;
  if (insideWidgetHost(node, doc)) return true;
  const element = node.nodeType === 1 ? (node as Element) : node.parentElement;
  return !!element?.closest('[role="listbox"][data-state="closed"]');
};

/** True while a completion list or parameter help of a formula editor is showing. */
export const formulaListOpen = (doc: Document = document): boolean => {
  const host = doc.querySelector(`[${WIDGET_HOST_ATTRIBUTE}]`);
  return !!host?.querySelector(OPEN_LIST_SELECTOR);
};
