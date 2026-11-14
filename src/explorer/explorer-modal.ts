/**
 * DG-153 — the explorer as a modal (owner correction 2026-10-17 night: the design system's
 * `Dialog`, as every other modal): which Escape closes it, pure so it is testable without a DOM.
 * The Dialog keeps focus inside, closes on a click outside and hands focus back itself.
 *
 * Escape closes the explorer unless something inside it uses the key first: a text field (a
 * rename, the search), a menu or dialog opened from it (those are layers of their own), or the
 * browser while it has a selection (the first Escape clears that, the next closes). The Details
 * panel open beside a selected item is the topmost layer: the first Escape closes it alone (DG-190).
 */
export interface EscapeKey {
  key: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  defaultPrevented: boolean;
}

export interface EscapeWhere {
  /** The key's target is inside the explorer's own markup (not a portalled menu or dialog). */
  inside: boolean;
  /** The target is a text field: an input, a text area, a select or editable text. */
  textField: boolean;
  /** The target is in the browser and an item is selected: the browser clears it first. */
  browserSelection: boolean;
  /** The Details panel is open beside an item (DG-190): it is the topmost layer, so it goes first. */
  panelOpen?: boolean;
}

/** What one plain Escape does, topmost layer first: panel, then selection, then the explorer. */
export type EscapeLayer = "panel" | "keep" | "close";

export function explorerEscapeLayer(
  event: EscapeKey,
  where: EscapeWhere,
): EscapeLayer {
  if (event.key !== "Escape" || event.defaultPrevented) return "keep";
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
    return "keep";
  if (!where.inside || where.textField) return "keep";
  if (where.panelOpen) return "panel";
  return where.browserSelection ? "keep" : "close";
}

// The Escape that closed the panel: the browser's own Escape (clear the selection) skips it.
const panelEscapes = new WeakSet<object>();
export const markPanelEscape = (event: object) => void panelEscapes.add(event);
export const isPanelEscape = (event: object) => panelEscapes.has(event);

/** Whether this key closes the explorer. */
export function explorerEscapeCloses(
  event: EscapeKey,
  where: EscapeWhere,
): boolean {
  return explorerEscapeLayer(event, where) === "close";
}

const TEXT_FIELD =
  'input, textarea, select, [contenteditable=""], [contenteditable="true"]';

export function isTextField(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(TEXT_FIELD) !== null;
}
