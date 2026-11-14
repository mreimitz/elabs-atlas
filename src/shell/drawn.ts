/**
 * Whether an element is drawn: one answer for every place that asks (the dialog shell's Tab stops,
 * DG-329 P40 the Properties body's edge). Browsers answer with `checkVisibility`; without it
 * (jsdom, Safari before 17.4) the computed styles answer: `visibility` (inherited) on the element,
 * `display` on it and every ancestor up to and including `within` (the document's root when not
 * given), and with `opacity`, a zero `opacity` on any of them.
 */
export function drawn(
  element: Element,
  { within, opacity = false }: { within?: Element; opacity?: boolean } = {},
): boolean {
  if (typeof element.checkVisibility === "function") {
    return element.checkVisibility({
      visibilityProperty: true,
      checkVisibilityCSS: true,
      opacityProperty: opacity,
    });
  }
  const view = element.ownerDocument.defaultView;
  if (!view) return true;
  const visibility = view.getComputedStyle(element).visibility;
  if (visibility === "hidden" || visibility === "collapse") return false;
  const stop = within?.parentElement ?? null;
  for (
    let node: Element | null = element;
    node && node !== stop;
    node = node.parentElement
  ) {
    const style = view.getComputedStyle(node);
    if (style.display === "none") return false;
    if (opacity && parseFloat(style.opacity) === 0) return false;
  }
  return true;
}
