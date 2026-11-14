/**
 * DG-96 T4c — which Alt + arrow on the canvas belongs to the canvas, and which to the browser.
 *
 * Alt + arrow is a reorder key on four kinds' canvases in edit mode (`ALT_ARROW_REORDER_KINDS`):
 * a tree card among its siblings (`use-tree-reorder.ts`), a marketecture tile or region in its
 * region (`use-marketecture-reorder.ts`), a sequence participant (`use-sequence-reorder.ts`) and a
 * process step across its lane (`use-process-drag.ts`). There, every Alt + arrow on a focused card
 * is claimed (`preventDefault`, nothing else), whatever the kind's own handler then does with it:
 * off its axis, already first or last, a held key's repeat. An edit-mode reorder attempt can never
 * read as the browser's History Back or Forward and take the page away.
 *
 * Everywhere else the key is the browser's: view mode, presenting, a locked lens, the visual lens,
 * the live view, a drill-down, the published viewer, and every kind without keyboard reorder
 * (architecture, ERD). Nothing here runs there, so Alt + ← and Alt + → still go Back and Forward.
 *
 * A key typed into a field or a widget inside a card stays that field's: the shell keymap's
 * text-entry rule (`TEXT_ENTRY`, which `src/shell/keymap.ts` reads from here) and the ARIA widgets
 * that answer to Alt + ↑ / ↓ themselves (`ALT_ARROW_WIDGETS`: a combobox, a listbox, a slider, a
 * menu and a menu button).
 *
 * DG-96 T4e — a held key. Two more places claim Alt + arrow: a fresh Alt + ← or → inside the
 * layout prompt ("Switch to manual layout?" / "Switch to auto layout?", marked
 * `LAYOUT_PROMPT_CLASS`, whatever the kind; Alt + ↑ / ↓ there stay the browser's and scroll the
 * dialog), and the repeats of a key the canvas claimed (`claimHeldAltArrow`): the claimed key's
 * `code` is held, and every repeat of it with Alt (no Ctrl or Cmd) is claimed wherever it lands
 * (the prompt as it closes, `<body>`, the workspace). Any fresh keydown, its key-up or the window
 * losing focus lets it go, so a key-up the platform swallows (a key released while Cmd is down on
 * a Mac) can never claim a later press. A key the canvas never claimed is never claimed: a single
 * press, or a held key that began elsewhere (Option + ↑ / ↓ scrolling on a Mac), stays the
 * browser's in every mode, and so does Alt + arrow in every other dialog.
 */
import type { DiagramKind } from "../spec/dialect/types";

/** Where a key is typed text: the shell keymap leaves it alone, and so does a card. */
export const TEXT_ENTRY =
  "input, textarea, select, [contenteditable]:not([contenteditable='false']), .monaco-editor";

/** ARIA widgets that open, step or move with Alt + ↑ / ↓ (or an arrow) themselves. */
export const ALT_ARROW_WIDGETS =
  "[role=combobox], [role=listbox], [role=slider], [role=menu], [role=menuitem], [aria-haspopup]:not([aria-haspopup='false'])";

/** Inside a card, these keep their own keys. */
const OWN_KEYS = `${TEXT_ENTRY}, ${ALT_ARROW_WIDGETS}`;

/** The kinds whose edit-mode canvas moves a focused card with Alt + arrow. */
export const ALT_ARROW_REORDER_KINDS: ReadonlySet<DiagramKind> =
  new Set<DiagramKind>(["tree", "marketecture", "sequence", "process"]);

/**
 * Whether Alt + arrow is a reorder key on this canvas: the kind it is drawn as (`drawnKind`) has
 * keyboard reorder and the canvas may be edited (not view mode, presenting or a locked lens).
 */
export const altArrowReorders = (
  kind: DiagramKind,
  editable: boolean,
): boolean => editable && ALT_ARROW_REORDER_KINDS.has(kind);

/** The key event's target, as far as `cardOf` reads it (an `Element`). */
interface CardKeyTarget {
  classList: { contains: (name: string) => boolean };
  closest: (selector: string) => unknown;
}

/** A card element, as far as `cardOf` reads it. */
interface CardElement {
  dataset?: { id?: string };
  contains?: (other: unknown) => boolean;
}

/**
 * The id of the canvas node (of any kind) a key event is on: the node itself, or anything in it
 * but a text field or a widget with its own Alt + arrow keys. Null otherwise.
 */
export function cardOf(target: unknown): string | null {
  if (target === null || typeof target !== "object") return null;
  const t = target as CardKeyTarget;
  if (
    typeof t.closest !== "function" ||
    typeof t.classList?.contains !== "function"
  )
    return null;
  const card = t.closest(".react-flow__node") as CardElement | null;
  const id = card?.dataset?.id;
  if (!card || id === undefined) return null;
  if (t.classList.contains("react-flow__node")) return id;
  // A field or widget inside the card keeps its keys (one outside it is not the card's concern).
  const owner = t.closest(OWN_KEYS);
  if (
    owner &&
    owner !== card &&
    (typeof card.contains !== "function" || card.contains(owner))
  )
    return null;
  return id;
}

/** An Alt + arrow, as a reorder reads it (no Ctrl or Cmd; Shift may be held). */
export const isAltArrow = (event: {
  key: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
}): boolean =>
  event.altKey &&
  !event.ctrlKey &&
  !event.metaKey &&
  (event.key === "ArrowUp" ||
    event.key === "ArrowDown" ||
    event.key === "ArrowLeft" ||
    event.key === "ArrowRight");

/**
 * Claim an Alt + arrow on a focused card (`preventDefault` only; the kind's own handler still sees
 * the key and decides what moves). Call it only where `altArrowReorders` holds: the canvas pane's
 * key handler does. True when claimed.
 */
export function claimCardAltArrow(event: AltArrowEvent): boolean {
  if (!isAltArrow(event) || cardOf(event.target) === null) return false;
  event.preventDefault();
  hold(event);
  return true;
}

/** A keydown as the card keys read it. */
interface AltArrowEvent {
  key: string;
  /** The physical key (`KeyboardEvent.code`); `key` stands in where a platform sends none. */
  code?: string;
  /** A held key's auto-repeat (`KeyboardEvent.repeat`); absent reads as a fresh press. */
  repeat?: boolean;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  target: unknown;
  preventDefault: () => void;
}

/** The physical key a keydown or key-up is for. */
const physicalKey = (event: { key: string; code?: string }): string =>
  event.code || event.key;

/**
 * The physical key of the Alt + arrow the canvas last claimed, while it is still down: until its
 * key-up or the window losing focus. Null when nothing is held. One slot for the page: a held key
 * is one key, whichever canvas claimed it.
 */
let heldKey: string | null = null;

/** Remember a claimed Alt + arrow: its repeats are claimed too, wherever they land. */
function hold(event: AltArrowEvent): void {
  heldKey = physicalKey(event);
}

/** The key the canvas holds (`null`: none). For tests and the canvas pane's own reading. */
export const heldAltArrow = (): string | null => heldKey;

/**
 * A repeat of the held key with Alt still down (and no Ctrl or Cmd: Cmd + Option + arrow, Ctrl +
 * Alt + arrow and AltGr + arrow are never claimed) is claimed (`preventDefault` only), whatever it
 * lands on: a held key's repeats move focus with the page (the prompt as it opens and closes, then
 * `<body>` or the workspace until focus is put back), and none of them may read as History Back.
 * A fresh press is never claimed here. Nothing is claimed unless the canvas claimed the key first.
 * True when claimed.
 */
export function claimHeldAltArrow(event: AltArrowEvent): boolean {
  if (
    heldKey === null ||
    event.repeat !== true ||
    !event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    physicalKey(event) !== heldKey
  )
    return false;
  event.preventDefault();
  return true;
}

/** A key-up of the held key lets it go: the next press of it is the browser's again. */
export function releaseHeldAltArrow(event: {
  key: string;
  code?: string;
}): void {
  if (heldKey !== null && physicalKey(event) === heldKey) heldKey = null;
}

/** The window lost focus (its key-up may never reach the page): nothing is held. */
export function dropHeldAltArrow(): void {
  heldKey = null;
}

/** What the canvas pane knows when a key comes in. */
export interface CanvasKeyState {
  /** The kind the canvas is drawn as (`drawnKind`). */
  kind: DiagramKind;
  /** Not view mode, presenting or a locked lens. */
  editable: boolean;
  /** A layout prompt ("Switch to manual layout?") is waiting for its answer. */
  prompt: boolean;
}

/**
 * The canvas pane's Alt + arrow rule for a keydown on the canvas. Where Alt + arrow reorders
 * (`altArrowReorders`), one on a focused card is claimed (`"claimed"`). A held key's repeat while
 * a layout prompt is waiting is claimed and stopped there too (`"held"`: no kind's handler sees
 * it, so the first press asks once and nothing else moves until the prompt is answered).
 * Anywhere else, null: the key is the browser's.
 */
export function canvasAltArrow(
  event: AltArrowEvent & { repeat: boolean; stopPropagation: () => void },
  state: CanvasKeyState,
): "claimed" | "held" | null {
  if (!altArrowReorders(state.kind, state.editable)) return null;
  if (!claimCardAltArrow(event)) return null;
  if (!state.prompt || !event.repeat) return "claimed";
  event.stopPropagation();
  return "held";
}

/**
 * The layout prompts' marker: the class `LayoutControls` (`src/layout/layout-controls.tsx`) gives
 * the "Switch to manual layout?" (first drag) and "Switch to auto layout?" dialogs. The published
 * `ConfirmDialog` passes a class name to its dialog and no data attribute, so a class it is. Every
 * other confirm dialog (move to trash, unsaved close, restore a version, …) is left alone.
 */
export const LAYOUT_PROMPT_CLASS = "atlas-layout-prompt";

/** The layout prompts, as a selector. */
export const LAYOUT_PROMPT = `.${LAYOUT_PROMPT_CLASS}`;

/**
 * A fresh Alt + ← or → (History Back and Forward) inside a layout prompt is claimed
 * (`preventDefault` only) and held (`claimHeldAltArrow`), for every kind: on architecture React
 * Flow's own Alt + arrow nudge opens the prompt on key-up, with Alt still down. Alt + ↑ / ↓ stay
 * the browser's (Option + ↑ / ↓ page-scrolls the dialog's body), and so does a repeat: a held key
 * the canvas claimed is claimed through `claimHeldAltArrow`, one it never claimed is not. True
 * when claimed.
 */
export function claimPromptAltArrow(event: AltArrowEvent): boolean {
  if (
    !isAltArrow(event) ||
    event.repeat === true ||
    (event.key !== "ArrowLeft" && event.key !== "ArrowRight")
  )
    return false;
  const target = event.target as { closest?: (selector: string) => unknown };
  if (typeof target?.closest !== "function" || !target.closest(LAYOUT_PROMPT))
    return false;
  event.preventDefault();
  hold(event);
  return true;
}

/**
 * The canvas pane's window keydown listener (capture, so it sees the key before any dialog or
 * page handler, and before the canvas's own claim): any fresh keydown lets a held key go first
 * (its key-up may have been swallowed), and the canvas's claim of that press, if it is one, holds
 * it again; then a held key's repeat (`claimHeldAltArrow`) or a fresh Alt + ← / → inside a layout
 * prompt (`claimPromptAltArrow`). Everything else passes untouched. True when claimed.
 */
export function claimWindowAltArrow(event: AltArrowEvent): boolean {
  // A modifier pressed or re-pressed while the arrow is held (Shift tapped, Alt lifted and
  // pressed again) lets nothing go: the arrow keeps repeating on these platforms. Any other
  // fresh key does — including a fresh press of the held arrow after a key-up macOS swallowed.
  if (event.repeat !== true && !MODIFIER_KEYS.has(event.key))
    dropHeldAltArrow();
  return claimHeldAltArrow(event) || claimPromptAltArrow(event);
}

/** `KeyboardEvent.key` of the modifier keys, whose own keydown never ends a held arrow. */
const MODIFIER_KEYS = new Set([
  "Shift",
  "Alt",
  "AltGraph",
  "Control",
  "Meta",
  "OS",
]);

/** A window, as far as `listenForAltArrows` reads it. */
type KeyWindow = Pick<EventTarget, "addEventListener" | "removeEventListener">;

/** The window listened on, and how many mounted panes share its listeners. */
let listening: KeyWindow | null = null;
let listeners = 0;
const onKeyDown = (event: Event) =>
  void claimWindowAltArrow(event as KeyboardEvent);
const onKeyUp = (event: Event) => releaseHeldAltArrow(event as KeyboardEvent);
const onBlur = (event: Event) => {
  // Only the window's own blur: an element's blur reaches a window listener only in capture.
  if (event.target === listening) dropHeldAltArrow();
};

/**
 * Listen on the window for as long as a canvas pane is mounted: one capture keydown listener
 * (`claimWindowAltArrow`), one capture key-up listener (`releaseHeldAltArrow`) and the window's
 * blur (`dropHeldAltArrow`), shared by every mounted pane. The returned stop removes them with
 * the last pane and lets go of a held key.
 */
export function listenForAltArrows(target: KeyWindow): () => void {
  if (listeners === 0) {
    listening = target;
    target.addEventListener("keydown", onKeyDown, true);
    target.addEventListener("keyup", onKeyUp, true);
    target.addEventListener("blur", onBlur);
  }
  listeners += 1;
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    listeners -= 1;
    if (listeners > 0 || !listening) return;
    listening.removeEventListener("keydown", onKeyDown, true);
    listening.removeEventListener("keyup", onKeyUp, true);
    listening.removeEventListener("blur", onBlur);
    listening = null;
    dropHeldAltArrow();
  };
}
