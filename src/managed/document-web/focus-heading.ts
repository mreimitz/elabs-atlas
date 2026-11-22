/**
 * DG-407: keyboard focus follows an in-page section link in the Web view. Every entry point (a
 * heading's section link, the outline rail and the Contents sheet, the masthead's first-change
 * link) moves focus to the target heading through this one helper, so the next Tab and a screen
 * reader continue from where the reader landed.
 *
 * The heading takes `tabindex="-1"` (focusable by script, not in the Tab order) and focus
 * without scrolling: the caller has already placed it (or the browser does, for a hash). The
 * browser's `:focus-visible` rule keeps the ring off for a pointer and on for the keyboard.
 */
export function focusHeading(element: HTMLElement | null): void {
  if (!element || element === document.activeElement) return;
  if (!element.hasAttribute("tabindex")) element.setAttribute("tabindex", "-1");
  element.focus({ preventScroll: true });
}

/** The heading a section link inside a Web block stands beside. */
export const headingOfBlock = (block: Element | null): HTMLElement | null =>
  block?.querySelector<HTMLElement>("h1, h2, h3, h4, h5, h6") ?? null;

/** Whether `element` is drawn in the Web presentation (Pages and the PDF keep their ways). */
export const inWebView = (element: Element | null): boolean =>
  element?.closest('[data-presentation="web"]') != null;

/**
 * A section address brings its heading to the top of the view; in the Web view focus follows
 * (the first-change link and any other address that names a section).
 */
export function revealSection(heading: HTMLElement): void {
  heading.scrollIntoView({ block: "start" });
  if (inWebView(heading)) focusHeading(heading);
}
