/**
 * DG-534: the whiteboard editor's words, in one place so tests and walks read the sentences the
 * screen shows (item "Exact wording"). Save words stay in `SAVE_LABELS`.
 */
import { isMacPlatform } from "../../shell/keymap";
import { CELL_FULL } from "../../spec/whiteboard-layout-edit.mjs";
import type { BoardMenuCommand } from "./editor-controller";
import { SHAPE_KINDS } from "./editor-tools";

export const EDITOR_LABELS = Object.freeze({
  snap: "Snap",
  properties: "Properties",
  editStroke: "Change line style",
  lineStyle: "Line style",
  lineStyles: { clean: "Clean", sketch: "Sketch" },
  pattern: "Pattern",
  patterns: { solid: "Solid", dashed: "Dashed", dotted: "Dotted" },
  followBoard: "Follow board",
  geometryFields: { x: "X", y: "Y", w: "Width", h: "Height" },
  geometryInvalid: "Enter a number.",
  geometryChanged: "Change geometry",
  tidy: "Tidy selection",
  tidyLayout: "Layout",
  tidyGap: "Gap",
  tidyLayouts: { row: "Row", column: "Column", grid: "Grid" },
  tidyCancel: "Cancel",
  tidyApply: "Apply",
  tidyDisabled: "Select two or more items to tidy.",
  connectDirection: (direction: string) => `Add connected item ${direction}`,
  selectionTools: "Selection tools",
  groupSelection: "Group",
  tidyChanged: "The board changed. Open Tidy selection again.",
  addConnected: "Add connected item",
  snappingOff: "Snapping off",
  guides: "Guides",
  guideAdded: "Add guide",
  guideRemoved: "Remove guide",
  guideRuler: (axis: "x" | "y") =>
    axis === "x" ? "Add vertical guide" : "Add horizontal guide",
  guideCoordinate: (axis: "x" | "y", at: number) =>
    `${axis.toUpperCase()} ${at}`,
  guideRemove: (coordinate: string) => `Remove guide at ${coordinate}`,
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
  /** DG-537: Atlas assets on the board. */
  placeAssets: (n: number) =>
    n === 1 ? "Add an Atlas asset" : `Add ${n} Atlas assets`,
  placeSelf: "A whiteboard cannot be placed on itself.",
  placeLimit: (have: number, limit: number) =>
    `A whiteboard holds at most ${limit} Atlas assets and this one has ${have}. Nothing was added.`,
  /** DG-536: text pasted on the board: the history's name, then the refusal. */
  pasteText: "Paste a text",
  /** DG-536: "Paste as stickies": the history's name, the bar's words and its two buttons. */
  pasteStickies: (n: number) =>
    n === 1 ? "Paste 1 sticky note" : `Paste ${n} sticky notes`,
  stickies: {
    bar: "Paste as stickies",
    count: (n: number) => (n === 1 ? "1 note" : `${n} notes`),
    cancel: "Cancel",
    place: "Place",
    /** For a screen reader, which does not see the pale notes. */
    news: (count: string) =>
      `${count} to place. Press Enter to place, Escape to cancel.`,
  },
  /** DG-536: the crop of an image: the menu's entry and the history's name, then the bar's words. */
  crop: {
    name: "Crop image",
    cancel: "Cancel",
    apply: "Apply",
    /** For a screen reader: the keys, which the bar does not show. */
    news: (mod: string) =>
      `Crop image. Arrow keys move the window, ${mod} and arrow keys size it. Press Enter to apply, Escape to cancel.`,
  },
  /** The menu's two ways to paste, and the dialog for a browser that keeps the clipboard shut. */
  paste: "Paste",
  pasteAsStickies: "Paste as stickies",
  pasteDialog: {
    title: "Paste here",
    note: (key: string, place: string) =>
      `Press ${key} or use your device's Paste action. Atlas will place the content ${place}.`,
    atMenu: "where you opened the menu",
    atPointer: "where your pointer was",
    inView: "in the middle of the view",
    field: "Paste text or an image here",
  },
  pasteEmpty: "There is nothing to paste here.",
  textPlaced: "Text placed",
  /** DG-542: copy and paste of board objects, on this board or another. */
  copy: "Copy",
  /** DG-542: the quick menu's export of the selection. */
  exportSelection: "Export…",
  copied: (n: number) => (n === 1 ? "1 object copied" : `${n} objects copied`),
  copyFailed: "The objects could not be put on the clipboard.",
  pasteObjects: "Paste objects",
  objectsPasted: (n: number) =>
    n === 1 ? "1 object pasted" : `${n} objects pasted`,
  clipNotice: {
    count: (n: number) =>
      n === 1 ? "1 item was not copied." : `${n} items were not copied.`,
    details: "Details",
    restricted: "A reference you cannot open",
    picture: "A picture that could not be copied",
    connector: "A connector to something outside the selection",
    close: "Close",
  },
  viewOnly: "You can only view this whiteboard.",
  viewMode: "Choose Edit to paste on this whiteboard.",
  imagesPlaced: (n: number) =>
    n === 1 ? "1 image placed" : `${n} images placed`,
  pasteTooLong:
    "The text was not added: a whiteboard holds at most 2 MB of text.",
  /** DG-536: image files on the board. The history's name, then the menu's entry. */
  addImage: "Add an image",
  image: "Image",
  imageFile: "From file…",
  imageLink: "From link…",
  linkDialog: {
    title: "Add image from link",
    note: "Atlas stores a copy of the image with this board.",
    field: "Image link",
    cancel: "Cancel",
    add: "Add",
    adding: "Adding…",
  },
  /** The same in a cell's plus menu, which has no "Image" submenu around it. */
  cellImage: "Image from file…",
  dropImage: "Drop to place the image here",
  imageUploading: "Adding the image",
  imageFailed: "This image was not added.",
  imagesLost: (n: number) =>
    n === 1 ? "This image was not added." : `${n} images were not added.`,
  imagesUnreadable:
    "No image was added, because this whiteboard's text cannot be read.",
  imageRetry: "Try again",
  imageRemove: "Remove",
  imagesWaiting: (n: number) =>
    n === 1 ? "Waiting to upload 1 image" : `Waiting to upload ${n} images`,
  imagesTooLarge:
    "This board's images are larger than 60 MB together. Remove an image or use a smaller one.",
  imagesTooMany: "A whiteboard can show at most 500 different images.",
  /** The tool row's button and the menu's entry. */
  addAsset: "Add Atlas asset",
  assetPicker: {
    title: "Add Atlas asset",
    description: "Choose what to place on the board.",
    search: "Search Atlas assets…",
    choose: "Place on board",
  },
  /** The selected story tile's button and the menu's entry; also the history name. */
  chooseScene: "Choose scene…",
  changeScene: "Choose a scene",
  useApproved: "Use approved version",
  useLatest: "Use latest version",
  scenePicker: {
    title: "Choose scene",
    description: "Show the whole story or one of its scenes on the board.",
    choose: "Choose",
  },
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
    layout: "Layout",
    pen: "Pen",
    eraser: "Eraser",
  } as const,
  /** DG-535: the ink bar, a selected stroke's controls and what Smart assist says. */
  ink: {
    bar: "Ink",
    brush: "Brush",
    brushes: {
      pen: "Fine pen",
      marker: "Marker",
      highlighter: "Highlighter",
    } as const,
    width: "Width",
    widthOf: (width: number) => `Width ${width}`,
    color: "Color",
    colors: {
      "ink-1": "Ink",
      "accent-1": "Accent 1",
      "accent-2": "Accent 2",
      positive: "Positive",
      negative: "Negative",
      caution: "Caution",
    } as const,
    assist: "Smart assist",
    assistNote: "Rest at the end of a stroke to turn it into a line or a shape",
    assistHighlighter: "Smart assist does not work with the highlighter",
    offer: {
      line: "Line preview · release to accept",
      shape: "Shape preview · release to accept",
    } as const,
    fitted: {
      line: "Your stroke is now a line",
      shape: "Your stroke is now a shape",
    } as const,
    keep: "Keep my stroke",
    noFit: "No line or shape fits this stroke.",
    full: "This stroke is at its maximum length.",
    tooMany: "This whiteboard has the maximum number of strokes.",
    /** History names. */
    draw: "Draw a stroke",
    convert: (n: number) =>
      n === 1 ? "Smart assist" : `Smart assist on ${n} strokes`,
    erase: (n: number) => (n === 1 ? "Erase a stroke" : `Erase ${n} strokes`),
    edit: "Change stroke",
  },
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
  /** DG-538: layouts and their cells. */
  layouts: {
    grid: "Grid",
    bento: "Bento grid",
    card: "Card",
    "card-grid": "Card grid",
  } as const,
  layoutMenu: "Choose a layout",
  layoutGap: "Gap",
  layoutRemove: "Remove layout",
  layoutRemoveAsk: "Remove layout and keep its content?",
  layoutRemoveNote:
    "Kept content stays where it is on the board. “Remove everything” also deletes what is in the cells.",
  layoutKeep: "Keep content",
  layoutRemoveAll: "Remove everything",
  layoutChange: "Change layout",
  trackResize: "Resize a track",
  trackSizes: (before: number, after: number) => `${before} · ${after}`,
  cellFull: CELL_FULL,
  cellFill: "Place in a cell",
  cellAdd: "Add to this cell",
  cellName: (at: number, of: number, full: boolean) =>
    `Cell ${at} of ${of}${full ? "" : ", empty"}`,
  /** The in-place text field's accessible name. */
  textField: "Text",
  /** DG-596: named values and calculations. */
  valueNamed: (name: string) => `Use as the value ${name}`,
  valueUnnamed: "Stop using as a value",
  calcChanged: "Change a calculation",
  useAsValue: "Use as a value",
  valueName: "Name",
  valueCardLabel: "Value",
  calculation: "Calculation",
  calcFormula: "Formula",
  calcResult: "Result",
  calcCancel: "Cancel",
  calcDone: "Done",
  valueNamePlaceholder: "Team A",
  valueNameTaken: "Another object already has this name.",
  /** History names of the menu's Lock and Unlock. */
  lock: (on: boolean, n: number) =>
    `${on ? "Lock" : "Unlock"} ${n === 1 ? "1 object" : `${n} objects`}`,
  /** The tool row's touch toggle: a finger's drag on empty canvas selects instead of panning. */
  touchMarquee: "Drag to select",
  /** D2c-2: the Outline panel's name, its bar toggle's name, and its close button. */
  outline: "Outline",
  closeOutline: "Close outline",
  panelTabs: "Outline and walkthrough",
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
const IMAGE_SUBMENU = { id: "board-image", label: EDITOR_LABELS.image };

export const BOARD_MENU: readonly {
  command: BoardMenuCommand;
  group: "edit" | "arrange" | "paste" | "insert" | "add" | "view";
  label: string;
  keys?: readonly string[];
  keymap?: string;
  /** The entry is drawn in this submenu, with the entries beside it that name the same one. */
  submenu?: { readonly id: string; readonly label: string };
}[] = [
  {
    command: "edit-text",
    group: "edit",
    label: "Edit text",
    keys: ["Enter"],
    keymap: "whiteboard-edit-text",
  },
  { command: "use-as-value", group: "edit", label: "Use as a value…" },
  {
    command: "open-asset",
    group: "edit",
    label: "Open asset",
    keys: ["Enter"],
    keymap: "whiteboard-edit-text",
  },
  {
    command: "choose-scene",
    group: "edit",
    label: EDITOR_LABELS.chooseScene,
  },
  { command: "use-approved", group: "edit", label: EDITOR_LABELS.useApproved },
  { command: "use-latest", group: "edit", label: EDITOR_LABELS.useLatest },
  { command: "crop", group: "edit", label: EDITOR_LABELS.crop.name },
  {
    command: "copy",
    group: "edit",
    label: EDITOR_LABELS.copy,
    keys: ["Mod", "C"],
    keymap: "whiteboard-copy",
  },
  { command: "export", group: "edit", label: EDITOR_LABELS.exportSelection },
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
  {
    command: "tidy",
    group: "arrange",
    label: EDITOR_LABELS.tidy,
    keys: ["Alt", "Shift", "T"],
    keymap: "whiteboard-tidy",
  },
  {
    command: "line-style",
    group: "arrange",
    label: `${EDITOR_LABELS.lineStyle}…`,
  },
  { command: "lock", group: "arrange", label: "Lock" },
  { command: "unlock", group: "arrange", label: "Unlock" },
  // DG-536: the quick menu. A paste and an insert go where the menu was opened.
  {
    command: "paste",
    group: "paste",
    label: EDITOR_LABELS.paste,
    keys: ["Mod", "V"],
    keymap: "whiteboard-paste",
  },
  {
    command: "paste-stickies",
    group: "paste",
    label: EDITOR_LABELS.pasteAsStickies,
    keys: ["Mod", "Shift", "V"],
    keymap: "whiteboard-paste-stickies",
  },
  {
    command: "add-sticky",
    group: "insert",
    label: EDITOR_LABELS.tools.sticky,
  },
  { command: "add-text", group: "insert", label: EDITOR_LABELS.tools.text },
  ...SHAPE_KINDS.map((kind) => ({
    command: `add-shape-${kind}` as const,
    group: "insert" as const,
    label: EDITOR_LABELS.shapes[kind],
    submenu: { id: "board-shape", label: EDITOR_LABELS.tools.shape },
  })),
  { command: "add-frame", group: "insert", label: EDITOR_LABELS.kinds.frame! },
  { command: "add-asset", group: "add", label: EDITOR_LABELS.addAsset },
  {
    command: "add-image",
    group: "add",
    label: EDITOR_LABELS.imageFile,
    submenu: IMAGE_SUBMENU,
  },
  {
    command: "add-image-link",
    group: "add",
    label: EDITOR_LABELS.imageLink,
    submenu: IMAGE_SUBMENU,
  },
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
