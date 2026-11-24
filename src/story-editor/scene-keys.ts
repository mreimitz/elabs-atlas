/**
 * DG-381: the keys that change scene in Edit, Slides, divided as slide editors divide them
 * (RS-34 section 3.7). Page Down and Page Up change scene always, also while a box is selected;
 * Home and End go to the first and the last slide; the arrows change scene only while nothing on
 * the slide is selected (with a box selected they nudge it, `rect-layer.tsx`, which keeps them
 * while the box has focus). A key typed into a field of its own (a slot being edited, a text
 * field, the source editor) never changes scene, and a control with its own arrows (a tab strip,
 * a menu, a list, a slider, a resize edge) keeps them. Page Down and Page Up still reach the
 * pane from such a control unless the control uses them itself (the tabs and the slider do, and
 * mark the key handled).
 *
 * Pure apart from reading the event's target, so the division is testable without the pane.
 */

/** Where the keys may come from: the slides and the story panel beside them. */
export const SCENE_KEY_SCOPE =
  '[data-slot="story-slides"], [data-slot="story-panel"]';

/** Fields with keys of their own: nothing typed there changes scene. */
export const OWN_TEXT =
  "input, textarea, select, [contenteditable], .monaco-editor";

/** Controls with arrows (and Home and End) of their own. */
const OWN_ARROWS =
  '[role="separator"], [role="tablist"], [role="tab"], [role="menu"], [role="menuitem"], [role="listbox"], [role="option"], [role="slider"], [role="radiogroup"], [role="radio"], [role="toolbar"], [role="grid"], [role="tree"], [role="combobox"], [role="spinbutton"]';

const NEXT = new Set(["PageDown", "ArrowRight", "ArrowDown"]);
const PREVIOUS = new Set(["PageUp", "ArrowLeft", "ArrowUp"]);
const ARROWS = new Set(["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"]);
const SCENE_KEYS = new Set([...NEXT, ...PREVIOUS, "Home", "End"]);

export interface SceneKeyEvent {
  key: string;
  target: EventTarget | null;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  defaultPrevented: boolean;
  /** Held down: the key moves one scene, not one per repeat (`docs/keyboard.md`). */
  repeat?: boolean;
}

export interface SceneKeyState {
  /** The presented slide's place in the deck. */
  position: number;
  /** The deck's length. */
  count: number;
  /** Something on the slide (a box, a slot) is selected: the arrows are its. */
  selected: boolean;
}

/** The element a key event comes from, when it is one. */
function elementOf(target: EventTarget | null): Element | null {
  if (!target || typeof Element === "undefined") return null;
  return target instanceof Element ? target : null;
}

/**
 * The deck position `event` moves to, or null when it is not a scene key here: a modifier is
 * held, something already handled it, it comes from outside the slides and their panel (the page
 * itself counts as inside: a click on the stage leaves the focus there), from a field of its own,
 * or an arrow from a control with arrows of its own or while something is selected. A key at the
 * deck's end (Page Down on the last slide) is still the pane's: it moves nowhere, and the page
 * does not scroll. A key held down stays the pane's and moves nowhere after its first press.
 */
export function sceneKeyTarget(
  event: SceneKeyEvent,
  state: SceneKeyState,
): number | null {
  const { key } = event;
  if (!SCENE_KEYS.has(key)) return null;
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
    return null;
  if (event.defaultPrevented || state.count < 1) return null;
  const element = elementOf(event.target);
  const page =
    !element ||
    element === element.ownerDocument?.body ||
    element === element.ownerDocument?.documentElement;
  if (!page) {
    if (!element.closest(SCENE_KEY_SCOPE)) return null;
    if ((element as HTMLElement).isContentEditable || element.closest(OWN_TEXT))
      return null;
    if (key !== "PageDown" && key !== "PageUp" && element.closest(OWN_ARROWS))
      return null;
  }
  if (ARROWS.has(key) && state.selected) return null;
  if (event.repeat) return state.position;
  const last = state.count - 1;
  if (key === "Home") return 0;
  if (key === "End") return last;
  const step = NEXT.has(key) ? 1 : -1;
  return Math.min(Math.max(state.position + step, 0), last);
}
