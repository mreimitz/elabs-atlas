/**
 * The story chrome's keyboard (DG-289 scope 6, concept §4 "Asset interaction and focus"): who
 * owns focus when a key arrives, and the key names the control strip and `docs/keyboard.md`
 * ("Stories") show. The map from key to operation is the controller's (`STORY_KEYS`,
 * `operationForKey` in `../navigation.ts`); this module only decides the focus owner and adds the
 * browser rules a pure model cannot see (a focused button keeps Space and Enter, key repeat and
 * open menus are left alone).
 */
import {
  STORY_KEYS,
  operationForKey,
  type FocusOwner,
  type KeyOperation,
} from "../navigation";

/** How `docs/keyboard.md` writes each key (its "Stories" table uses these, in backticks). */
const KEY_NAMES: Readonly<Record<string, string>> = {
  ArrowRight: "→",
  ArrowLeft: "←",
  ArrowUp: "↑",
  ArrowDown: "↓",
  " ": "Space",
  Home: "Home",
  Escape: "Esc",
};

/** The documented name of a key: `→`, `Space`, `M`, `Esc`. */
export function keyName(key: string): string {
  return KEY_NAMES[key] ?? key.toUpperCase();
}

/** The documented key names of one operation, without duplicates (`m` and `M` are one `M`). */
export function keyNamesFor(op: KeyOperation): string[] {
  const names = STORY_KEYS.filter((row) => row.op === op).map((row) =>
    keyName(row.key),
  );
  if (op === "leave-frame" || op === "close-map") names.push(keyName("Escape"));
  return [...new Set(names)];
}

/** `aria-keyshortcuts` for an operation (the DOM key values, space as `Space`). */
export function ariaKeysFor(op: KeyOperation): string {
  const keys = STORY_KEYS.filter((row) => row.op === op).map((row) =>
    row.key === " "
      ? "Space"
      : row.key.length === 1
        ? row.key.toUpperCase()
        : row.key,
  );
  return [...new Set(keys)].join(" ");
}

export interface FocusContext {
  /** The map (DG-292) is open: `M` and `Esc` close it, other keys belong to it. */
  readonly mapOpen?: boolean;
  /**
   * The active scene keeps its keys while focus is inside it (`controlsFor(...).keysStayLocal`);
   * its container (`[data-story-stage]`) itself stays the story's.
   */
  readonly stageKeysLocal?: boolean;
}

const TEXT_INPUTS = new Set([
  "text",
  "search",
  "email",
  "url",
  "tel",
  "password",
  "number",
  "date",
  "time",
  "datetime-local",
  "month",
  "week",
]);

function isTextField(el: Element): boolean {
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement)
    return true;
  if (el instanceof HTMLInputElement) return TEXT_INPUTS.has(el.type);
  if (el instanceof HTMLElement && el.isContentEditable) return true;
  const role = el.getAttribute("role");
  return role === "textbox" || role === "combobox" || role === "searchbox";
}

/** Who owns the keyboard for an event target (the focused element). */
export function focusOwnerOf(
  target: Element | null,
  context: FocusContext = {},
): FocusOwner {
  if (context.mapOpen) return "map";
  if (!target) return "stage";
  if (isTextField(target)) return "text-field";
  // A focused frame: its own document gets the keys; the parent sees only what bubbles to it.
  if (target instanceof HTMLIFrameElement || target.closest("iframe"))
    return "frame";
  if (
    target instanceof HTMLMediaElement ||
    target.closest("video, audio, [data-story-media]")
  )
    return "media";
  // The stage's own container is the story's; a focused element inside a native scene is not.
  const stage = target.closest("[data-story-stage]");
  if (stage)
    return context.stageKeysLocal && stage !== target ? "canvas" : "stage";
  return "chrome";
}

/** Menus, listboxes and dialogs keep their arrows and letters (`docs/keyboard.md`). */
const OWN_KEYS =
  '[role="menu"], [role="menubar"], [role="listbox"], [role="dialog"], [role="tablist"], [role="radiogroup"], [role="slider"]';

/**
 * A focused resize edge (`role="separator"`, the presenter's two edges, DG-439) keeps the keys
 * that resize it, and Space and Enter, which would otherwise step the story from under the
 * presenter's hand. Its letters and a clicker's Page Down and Page Up still reach the story.
 */
const EDGE_KEYS = new Set([
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "Home",
  "End",
  " ",
  "Enter",
]);
const edgeKeepsKey = (target: Element | null, key: string) =>
  EDGE_KEYS.has(key) && target?.closest('[role="separator"]') != null;

export interface StoryKeyEvent {
  readonly key: string;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey?: boolean;
  readonly repeat?: boolean;
  readonly defaultPrevented?: boolean;
  readonly target: EventTarget | null;
}

/**
 * True when a key other than an arrow reaches the story where this event happened: no modifier,
 * no repeat, no other handler took it, and no menu, dialog, text field, frame, media or native
 * scene owns focus. Present's letters and clicker keys use it (DG-412: only the arrows pass a
 * native scene). With `diagram`, a focused native scene does not keep the key either: the
 * reader's `S`, `E` and `M` (owner ruling 2026-11-23).
 */
export function storyHasKeys(
  event: StoryKeyEvent,
  context: FocusContext = {},
  options: { readonly diagram?: boolean } = {},
): boolean {
  if (event.repeat || event.defaultPrevented) return false;
  if (event.altKey || event.ctrlKey || event.metaKey) return false;
  const target = event.target instanceof Element ? event.target : null;
  if (!context.mapOpen && target?.closest(OWN_KEYS)) return false;
  if (edgeKeepsKey(target, event.key)) return false;
  const owner = focusOwnerOf(target, context);
  return (
    owner === "chrome" ||
    owner === "stage" ||
    (options.diagram === true && owner === "canvas")
  );
}

/**
 * The story operation for a keydown, or null when the key is someone else's: a text field, a
 * frame, media, an open menu or dialog, a focused button's own Space or Enter, a repeated key,
 * or a key another handler already took. A native scene keeps every key but the four arrows,
 * which always move the story (DG-412).
 */
export function storyKeyOperation(
  event: StoryKeyEvent,
  context: FocusContext = {},
): KeyOperation | null {
  if (event.repeat || event.defaultPrevented) return null;
  const target = event.target instanceof Element ? event.target : null;
  if (!context.mapOpen && target?.closest(OWN_KEYS)) return null;
  if (edgeKeepsKey(target, event.key)) return null;
  const owner = focusOwnerOf(target, context);
  if (
    owner === "chrome" &&
    (event.key === " " || event.key === "Enter") &&
    target?.closest("button, a[href], [role='button']")
  )
    return null;
  return operationForKey(event, owner);
}
