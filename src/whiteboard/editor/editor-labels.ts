/**
 * DG-534: the whiteboard editor's words, in one place so tests and walks read the sentences the
 * screen shows (item "Exact wording"). Save words stay in `SAVE_LABELS`.
 */
import { isMacPlatform } from "../../shell/keymap";
import type { BoardMenuCommand } from "./editor-controller";

export const EDITOR_LABELS = Object.freeze({
  /** The canvas's accessible role description. */
  roleDescription: "whiteboard editor",
  nothingToUndo: "Nothing to undo.",
  nothingToRedo: "Nothing to redo.",
  /** The count chip of a multi-selection and of a marquee in progress. */
  selected: (n: number) => `${n} selected`,
  /** The status line after a move left locked items where they were. */
  lockedNotMoved: (n: number) =>
    n === 1
      ? "1 locked item was not moved."
      : `${n} locked items were not moved.`,
  /** History entry names (menus and announcements). */
  move: (n: number) => (n === 1 ? "Move 1 object" : `Move ${n} objects`),
  resize: (n: number) => (n === 1 ? "Resize 1 object" : `Resize ${n} objects`),
  remove: (n: number) => (n === 1 ? "Delete 1 object" : `Delete ${n} objects`),
  duplicate: (n: number) =>
    n === 1 ? "Duplicate 1 object" : `Duplicate ${n} objects`,
  /** History names of the tools' commands (DG-534 tools deliverable). */
  create: (tool: string) =>
    `Add ${tool === "connector" ? "a connector" : tool === "text" ? "a text" : `a ${tool}`}`,
  editText: "Edit text",
  group: (n: number) => `Group ${n} objects`,
  ungroup: (n: number) => (n === 1 ? "Ungroup" : `Ungroup ${n} groups`),
  arrange: (to: string) =>
    ({
      front: "Bring to front",
      back: "Send to back",
      forward: "Bring forward",
      backward: "Send backward",
    })[to] ?? "Arrange",
  undone: (label: string) => `Undid: ${label}`,
  redone: (label: string) => `Redid: ${label}`,
  /** The tool row's history buttons. */
  undo: "Undo",
  redo: "Redo",
  /** A handle's accessible name. */
  handle: "Resize",
  /** The tool row's accessible name and each tool's name (tooltips show the letter beside it). */
  toolbar: "Whiteboard tools",
  tools: {
    select: "Select",
    hand: "Hand",
    sticky: "Sticky note",
    text: "Text",
    shape: "Shape",
    connector: "Connector",
    frame: "Frame",
  } as const,
  shapes: {
    rect: "Rectangle",
    rounded: "Rounded rectangle",
    ellipse: "Ellipse",
    diamond: "Diamond",
    triangle: "Triangle",
    cylinder: "Cylinder",
  } as const,
  /** The Shape tool's menu of shapes. */
  shapeMenu: "Choose a shape",
  /** The in-place text field's accessible name. */
  textField: "Text",
  /** History names of the menu's Lock and Unlock. */
  lock: (on: boolean, n: number) =>
    `${on ? "Lock" : "Unlock"} ${n === 1 ? "1 object" : `${n} objects`}`,
  /** The tool row's touch toggle: a finger's drag on empty canvas selects instead of panning. */
  touchMarquee: "Drag to select",
  /** D2c-2: the Outline panel's name, its bar toggle's name, and its close button. */
  outline: "Outline",
  closeOutline: "Close outline",
  /** The context menu's header on empty canvas, and an object's header when it has no words. */
  menuCanvas: "Whiteboard",
  kinds: {
    sticky: "Sticky note",
    text: "Text",
    shape: "Shape",
    connector: "Connector",
    ink: "Drawing",
    image: "Image",
    placement: "Placement",
    frame: "Frame",
    group: "Group",
    layout: "Layout",
  } as Readonly<Record<string, string>>,
});

/**
 * DG-534: the board's context menu, in its drawn order and groups. `keys` is the entry's binding as
 * `SHORTCUTS` (`src/shell/keymap.ts`, the `keymap` id) writes it, so the menu shows the keymap's
 * own key (`scripts/tests/whiteboard-context-menu.test.mjs` keeps the two in step); an entry
 * without `keys` has no key.
 */
export const BOARD_MENU: readonly {
  command: BoardMenuCommand;
  group: "edit" | "arrange" | "view";
  label: string;
  keys?: readonly string[];
  keymap?: string;
}[] = [
  {
    command: "edit-text",
    group: "edit",
    label: "Edit text",
    keys: ["Enter"],
    keymap: "whiteboard-edit-text",
  },
  {
    command: "duplicate",
    group: "edit",
    label: "Duplicate",
    keys: ["Mod", "D"],
    keymap: "whiteboard-duplicate",
  },
  {
    command: "delete",
    group: "edit",
    label: "Delete",
    keys: ["Delete"],
    keymap: "whiteboard-delete",
  },
  {
    command: "group",
    group: "edit",
    label: "Group",
    keys: ["Mod", "G"],
    keymap: "whiteboard-group",
  },
  {
    command: "ungroup",
    group: "edit",
    label: "Ungroup",
    keys: ["Mod", "Shift", "G"],
    keymap: "whiteboard-ungroup",
  },
  { command: "add-sticky", group: "edit", label: "Add sticky here" },
  { command: "add-text", group: "edit", label: "Add text here" },
  {
    command: "forward",
    group: "arrange",
    label: "Bring forward",
    keys: ["]"],
    keymap: "whiteboard-forward",
  },
  {
    command: "backward",
    group: "arrange",
    label: "Send backward",
    keys: ["["],
    keymap: "whiteboard-backward",
  },
  {
    command: "front",
    group: "arrange",
    label: "Bring to front",
    keys: ["Mod", "]"],
    keymap: "whiteboard-front",
  },
  {
    command: "back",
    group: "arrange",
    label: "Send to back",
    keys: ["Mod", "["],
    keymap: "whiteboard-back",
  },
  { command: "lock", group: "arrange", label: "Lock" },
  { command: "unlock", group: "arrange", label: "Unlock" },
  {
    command: "select-all",
    group: "view",
    label: "Select all",
    keys: ["Mod", "A"],
    keymap: "whiteboard-select-all",
  },
  {
    command: "fit",
    group: "view",
    label: "Fit board",
    keys: ["Mod", "0"],
    keymap: "whiteboard-fit",
  },
];

/** A binding as a menu shows it: `⌘D` on macOS, `Ctrl+D` elsewhere (as `shortcutText` writes). */
export function menuShortcut(
  keys: readonly string[],
  mac: boolean = isMacPlatform(),
): string {
  const glyph: Record<string, string> = mac
    ? { Mod: "⌘", Alt: "⌥", Shift: "⇧" }
    : { Mod: "Ctrl", Alt: "Alt", Shift: "Shift" };
  return keys.map((key) => glyph[key] ?? key).join(mac ? "" : "+");
}
