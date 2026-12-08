/**
 * Whether an element is drawn: one answer for every place that asks (the dialog shell's Tab stops,
 * DG-329 P40 the Properties body's edge). Browsers answer with `checkVisibility`; without it
 * (jsdom, Safari before 17.4) the computed styles answer: `visibility` (inherited) on the element,
 * `display` on it and every ancestor up to and including `within` (the document's root when not
 * given), and with `opacity`, a zero `opacity` on any of them. Opacity is asked up to `within` and no
 * further in every browser: a window still fading in around a part leaves the part's own lines drawn.
 */
export function drawn(
  element: Element,
  { within, opacity = false }: { within?: Element; opacity?: boolean } = {},
): boolean {
  const view = element.ownerDocument.defaultView;
  const native = typeof element.checkVisibility === "function";
  if (native) {
    const shown = (opacityProperty: boolean) =>
      element.checkVisibility({
        visibilityProperty: true,
        checkVisibilityCSS: true,
        opacityProperty,
      });
    // `checkVisibility` asks every ancestor for its opacity. Only when that answers no, and nothing
    // else does, is it worth finding out where the zero is.
    if (shown(opacity)) return true;
    if (!opacity || !within || !shown(false)) return false;
  }
  if (!view) return true;
  if (!native) {
    const visibility = view.getComputedStyle(element).visibility;
    if (visibility === "hidden" || visibility === "collapse") return false;
  }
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
