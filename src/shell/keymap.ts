/**
 * DG-22 — the shell's keyboard map (plan §9.8, V7): one `keydown` listener on the window,
 * installed by the shell, plus the ⌘K palette's command registry. `docs/keyboard.md` and the
 * Settings modal lists `SHORTCUTS`; keep the three in step.
 *
 * Never inside a text field: an event whose target is in Monaco, an input, a textarea, a
 * select or anything contenteditable is left alone (⌘K included: Monaco uses it as a chord).
 * Single letters are also left alone inside a menu, listbox or dialog (Radix typeahead).
 *
 * Browser shortcuts: Chromium closes the browser tab on ⌘W / Ctrl+W and switches tabs on
 * ⌘⇧[ / ⌘⇧] before the page sees the key, and `preventDefault` cannot stop it. So each of the
 * three also has an Alt / ⌥ binding (⌥W, ⌥⇧[, ⌥⇧]) that the browser leaves to the page.
 */
import { storyStore } from "../story/story-store";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { createStore } from "../state/create-store";
import { diagramStore, editActions } from "../state/diagram-store";
import { navigate, parseRoute } from "../routes/use-hash";
import { diagramKind } from "../spec/dialect/types";
import { lensActions } from "./lens-store";
import { sequenceLensActions } from "./sequence-lens-store"; // DG-92 S4a2
import { marketectureLensActions } from "./marketecture-lens-store"; // DG-93 D2b1
import { erdDetailActions, shownErdDocument } from "./erd-detail-store"; // DG-95 E5
import {
  currentMode,
  modeActions,
  modeStore,
  routeTabPath,
} from "./mode-store";
import { searchActions } from "./search-store";
import { explorerActions, explorerStore } from "../explorer/explorer-store"; // DG-153
import { TEXT_ENTRY } from "../interaction/card-keys"; // DG-96 T4c: one text-entry rule
import {
  presentStory,
  storyPresentTarget,
} from "../interaction/presentation-mode";
import {
  escapeOverlayOpen,
  keyUsed,
  modalOverlayOpen,
  popTopLayer,
  trackOverlayInput,
} from "./layer-stack"; // DG-186

// ── The list (Settings, docs/keyboard.md) ─────────────────────────────────────────────

export interface Shortcut {
  id: string;
  /** Keys as shown, with `Mod` for ⌘ (macOS) / Ctrl (elsewhere). */
  keys: readonly string[];
  /** A second binding for the same action (the browser-safe one). */
  alt?: readonly string[];
  label: string;
}

export const SHORTCUTS: readonly Shortcut[] = [
  { id: "edit", keys: ["E"], label: "Edit / Done: slide the editor in or out" },
  { id: "present", keys: ["P"], label: "Present the diagram or story" },
  {
    id: "lens",
    keys: ["L"],
    label:
      "Switch between the technical and visual lens (Full and Compact on a sequence diagram)",
  },
  {
    id: "palette",
    keys: ["Mod", "K"],
    label:
      "Search Atlas: find diagrams, documents, stories and comments by title and content, jump back in, run an action",
  },
  {
    id: "close",
    keys: ["Mod", "W"],
    alt: ["Alt", "W"],
    label: "Close the current tab",
  },
  {
    id: "next",
    keys: ["Mod", "Shift", "]"],
    alt: ["Alt", "Shift", "]"],
    label: "Next tab",
  },
  {
    id: "previous",
    keys: ["Mod", "Shift", "["],
    alt: ["Alt", "Shift", "["],
    label: "Previous tab",
  },
  {
    id: "story",
    keys: ["←", "→"],
    label: "Previous / next story step (with a story bar)",
  },
  {
    id: "escape",
    keys: ["Esc"],
    label:
      "Back out one layer: close the open menu or dialog, then the inspector, then leave edit mode (asks first when a change could not be saved), then leave presenting",
  },
  { id: "sidebar", keys: ["Mod", "B"], label: "Show or hide the sidebar" },
  // DG-153: docs/keyboard.md lists the same.
  {
    id: "explorer",
    keys: ["Mod", "Shift", "E"],
    label: "Open or close the file explorer",
  },
  {
    id: "search",
    keys: ["/"],
    label: "Open Atlas search (in the file explorer: focus its search)",
  },
  {
    id: "reorder",
    keys: ["Alt", "←", "→"],
    label:
      "Move the focused sequence participant, or marketecture tile or region, one place (edit mode)",
  },
  {
    id: "reorder-weight",
    keys: ["Alt", "Shift", "←", "→"],
    label:
      "Shrink or grow the focused marketecture tile or region against its neighbour (edit mode, layout: manual)",
  },
  // DG-94 P4c: docs/keyboard.md lists the same two.
  {
    id: "process-nudge",
    keys: ["Alt", "←", "→"],
    label:
      "Slide the focused process step 16 px across its lane (edit mode; ↑ ↓ in a left-to-right process)",
  },
  {
    id: "process-drag-cancel",
    keys: ["Esc"],
    label: "While dragging a process step: put it back, nothing is written",
  },
  // DG-96 T4: docs/keyboard.md lists the same.
  {
    id: "tree-reorder",
    keys: ["Alt", "←", "→"],
    label:
      "Move the focused tree card one place among its siblings (edit mode; ↑ ↓ in a left-to-right tree, any arrow in a radial one)",
  },
  // DG-207: docs/keyboard.md lists the same two.
  {
    id: "comment-mode",
    keys: ["C"],
    label:
      "Comment mode on a hosted diagram: the next click, or Enter on a focused element, opens a comment there (Esc leaves it)",
  },
  {
    id: "comment-selection",
    keys: ["Shift", "C"],
    label: "Comment on the focused or selected element of a hosted diagram",
  },
  // DG-208 (owner decision 2026-10-27): bound by the document's editor and reading view
  // (`commentMarksPlugin`, `isCommentKey`), not by this listener; listed for the Settings modal.
  {
    id: "document-comment",
    keys: ["Mod", "Alt", "M"],
    label:
      "Comment on the selected text of a hosted document, in Edit and View mode",
  },
  { id: "undo", keys: ["Mod", "Z"], label: "Undo (edit mode)" },
  { id: "redo", keys: ["Mod", "Shift", "Z"], label: "Redo (edit mode)" },
  // DG-534: the whiteboard editor's keys, bound by its canvas (`editor-controller.ts`) while
  // the canvas has focus (`whiteboard-outline-add` by an entry of its Outline panel,
  // `whiteboard-outline.tsx`), not by this listener. docs/keyboard.md ("Whiteboard editor") lists
  // the same, and Settings shows them in its Whiteboard group
  // (`scripts/tests/whiteboard-keyboard-docs.test.mjs` keeps the three in step).
  {
    id: "whiteboard-select",
    keys: ["V"],
    label: "Whiteboard: the Select tool",
  },
  {
    id: "whiteboard-hand",
    keys: ["H"],
    label: "Whiteboard: the Hand tool, to pan",
  },
  {
    id: "whiteboard-sticky",
    keys: ["N"],
    label:
      "Whiteboard: the Sticky tool (a click places a note, a drag draws it)",
  },
  {
    id: "whiteboard-text",
    keys: ["T"],
    label: "Whiteboard: the Text tool",
  },
  {
    id: "whiteboard-shape",
    keys: ["R"],
    label: "Whiteboard: the Shape tool, with the shape picked last",
  },
  {
    id: "whiteboard-connector",
    keys: ["C"],
    label:
      "Whiteboard: the Connector tool (drawn from or to a shape, it binds to it)",
  },
  {
    id: "whiteboard-frame",
    keys: ["F"],
    label:
      "Whiteboard: the Frame tool (drawn around objects, it takes them in)",
  },
  {
    id: "whiteboard-layout",
    keys: ["G"],
    label: "Whiteboard: open the Layout menu (frame, grid, bento grid, cards)",
  },
  {
    id: "whiteboard-pen",
    keys: ["D"],
    label: "Whiteboard: the Pen tool (it stays on after a stroke)",
  },
  {
    id: "whiteboard-eraser",
    keys: ["X"],
    label: "Whiteboard: the Eraser tool (it takes whole strokes)",
  },
  {
    id: "whiteboard-brush",
    keys: ["Shift", "D"],
    label: "Whiteboard: with the Pen tool on, the next brush",
  },
  {
    id: "whiteboard-ink-width",
    keys: ["1", "2", "3", "4"],
    label: "Whiteboard: with the Pen tool on, a width of 1, 3, 6 or 12",
  },
  {
    id: "whiteboard-pan",
    keys: ["Space"],
    label: "Whiteboard: hold for the Hand while another tool is on",
  },
  {
    id: "whiteboard-place",
    keys: ["Enter"],
    label:
      "Whiteboard: with a creation tool on, place its object (a frame around the selection, a connector between the two selected objects)",
  },
  {
    id: "whiteboard-edit-text",
    keys: ["Enter"],
    alt: ["F2"],
    label:
      "Whiteboard: with the Select tool, type the selected object's text, open the selected Atlas asset or go into the selected layout (a double-click does too)",
  },
  {
    id: "whiteboard-cell",
    keys: ["←", "→", "↑", "↓"],
    label: "Whiteboard: with a cell of a layout selected, go to the next cell",
  },
  {
    id: "whiteboard-move",
    keys: ["←", "→", "↑", "↓"],
    label: "Whiteboard: move the selection 8 units (with Shift, 1)",
  },
  {
    id: "whiteboard-resize",
    keys: ["Mod", "←", "→", "↑", "↓"],
    label:
      "Whiteboard: resize the selection from its bottom-right corner by 8 units (with Shift, 1)",
  },
  {
    id: "whiteboard-snap-bypass",
    keys: ["Alt"],
    label:
      "Whiteboard: hold to turn off snapping during a move, resize or drawing drag",
  },
  {
    id: "whiteboard-connected-item",
    keys: ["Alt", "Shift", "←", "→", "↑", "↓"],
    label: "Whiteboard: add a connected shape in the arrow's direction",
  },
  {
    id: "whiteboard-tidy",
    keys: ["Alt", "Shift", "T"],
    label: "Whiteboard: open the Tidy selection preview",
  },
  {
    id: "whiteboard-select-all",
    keys: ["Mod", "A"],
    label: "Whiteboard: select everything that is not locked",
  },
  {
    id: "whiteboard-step",
    keys: ["Tab"],
    alt: ["Shift", "Tab"],
    label: "Whiteboard: select the next or the previous object",
  },
  {
    id: "whiteboard-outline-add",
    keys: ["Shift", "Enter"],
    label:
      "Whiteboard: on an Outline entry, add the object to the selection or take it out (Shift+click does too)",
  },
  {
    id: "whiteboard-escape",
    keys: ["Esc"],
    label:
      "Whiteboard: cancel a drag, then go back to the Select tool, then clear the selection",
  },
  {
    id: "whiteboard-duplicate",
    keys: ["Mod", "D"],
    label: "Whiteboard: duplicate the selection, 16 units to the side",
  },
  // The browser's own copy, heard as an event; nothing binds the key.
  {
    id: "whiteboard-copy",
    keys: ["Mod", "C"],
    label: "Whiteboard: copy the selection, to paste on this board or another",
  },
  // The browser's own paste, heard as an event; nothing binds the key.
  {
    id: "whiteboard-paste",
    keys: ["Mod", "V"],
    label:
      "Whiteboard: place an image or text from the clipboard at the pointer, else in the middle",
  },
  {
    id: "whiteboard-paste-stickies",
    keys: ["Mod", "Shift", "V"],
    label:
      "Whiteboard: preview the clipboard's text as sticky notes (Enter places them, Esc cancels)",
  },
  {
    id: "whiteboard-delete",
    keys: ["Delete"],
    alt: ["Backspace"],
    label: "Whiteboard: delete the selection",
  },
  {
    id: "whiteboard-group",
    keys: ["Mod", "G"],
    label: "Whiteboard: group the selection",
  },
  {
    id: "whiteboard-ungroup",
    keys: ["Mod", "Shift", "G"],
    label: "Whiteboard: ungroup the selected groups",
  },
  {
    id: "whiteboard-forward",
    keys: ["]"],
    label: "Whiteboard: bring the selection forward",
  },
  {
    id: "whiteboard-backward",
    keys: ["["],
    label: "Whiteboard: send the selection backward",
  },
  {
    id: "whiteboard-front",
    keys: ["Mod", "]"],
    label: "Whiteboard: bring the selection to the front",
  },
  {
    id: "whiteboard-back",
    keys: ["Mod", "["],
    label: "Whiteboard: send the selection to the back",
  },
  {
    id: "whiteboard-fit",
    keys: ["Mod", "0"],
    label: "Whiteboard: zoom to fit the board",
  },
  {
    id: "whiteboard-actual",
    keys: ["Mod", "1"],
    label: "Whiteboard: zoom to 100 %",
  },
  {
    id: "whiteboard-zoom-in",
    keys: ["Mod", "+"],
    label: "Whiteboard: zoom in",
  },
  {
    id: "whiteboard-zoom-out",
    keys: ["Mod", "-"],
    label: "Whiteboard: zoom out",
  },
  {
    id: "whiteboard-menu",
    keys: ["Shift", "F10"],
    alt: ["Menu"],
    label: "Whiteboard: open the menu of the selection, else of the board",
  },
];

/**
 * Whether this is an Apple platform (Mod is Command, Control+click is the context click). Read
 * when called, so a test can stand in a platform; the one check the shell and the whiteboard
 * editor share (DG-534).
 */
export function isMacPlatform(): boolean {
  return (
    typeof navigator !== "undefined" &&
    /Mac|iPhone|iPad/.test(navigator.platform || "")
  );
}

const IS_MAC = isMacPlatform();

const KEY_GLYPH: Record<string, string> = IS_MAC
  ? { Mod: "⌘", Alt: "⌥", Shift: "⇧" }
  : { Mod: "Ctrl", Alt: "Alt", Shift: "Shift" };

/** A binding's keys for display on this platform (`["Mod","K"]` → `["⌘","K"]`). */
export function displayKeys(keys: readonly string[]): string[] {
  return keys.map((key) => KEY_GLYPH[key] ?? key);
}

/** A binding as one string for running text: `⌘K` on macOS, `Ctrl+K` elsewhere. */
export function shortcutText(keys: readonly string[]): string {
  return displayKeys(keys).join(IS_MAC ? "" : "+");
}

// ── Story keys (DG-31 mounts the story bar) ────────────────────────────────────────────

export interface StoryKeys {
  previous: () => void;
  next: () => void;
}

let storyKeys: StoryKeys | null = null;

/** ←/→ step the story while the component calling this is mounted (the story bar). */
export function useStoryKeys(keys: StoryKeys): void {
  useEffect(() => {
    storyKeys = keys;
    return () => {
      if (storyKeys === keys) storyKeys = null;
    };
  }, [keys]);
}

// ── Comment keys (DG-207: a hosted diagram's comments host installs them) ──────────────

export interface CommentKeys {
  /** C: enter or leave comment mode. */
  toggleMode: () => void;
  /** Shift+C: comment on the element the key was pressed on, else the selected one. */
  commentOn: (target: Element | null) => void;
}

let commentKeys: CommentKeys | null = null;

/** C and Shift+C reach `keys` while the component calling this is mounted (DG-218: `null`,
 * presentation mode, takes neither). */
export function useCommentKeys(keys: CommentKeys | null): void {
  useEffect(() => {
    if (keys === null) return;
    commentKeys = keys;
    return () => {
      if (commentKeys === keys) commentKeys = null;
    };
  }, [keys]);
}

// ── The edit key (DG-327: a design draft on a phone offers no Edit) ───────────────────

let editKeyOff = 0;

/**
 * While `off` is true for the component calling this, E toggles no mode: the bar shows no Edit
 * there (a design draft on a phone, whose editors draw no control), so its key does nothing too.
 */
export function useEditKeyOff(off: boolean): void {
  useEffect(() => {
    if (!off) return;
    editKeyOff += 1;
    return () => {
      editKeyOff -= 1;
    };
  }, [off]);
}

/**
 * DG-192: open the ⌘K palette, with `query` already typed (the sidebar's search field hands over
 * what was typed there). The palette is the workspace search everywhere outside the explorer.
 */
export function openPalette(query = ""): void {
  searchActions.setPaletteQuery(query);
  modeActions.setPaletteOpen(true);
}

// ── The listener ──────────────────────────────────────────────────────────────────────

const OVERLAY =
  "[role=dialog], [role=alertdialog], [role=menu], [role=listbox]";
/**
 * A Markdown document's editing surfaces, and the whiteboard editor (its canvas and Outline):
 * Escape there is the editor's, never "Done". On a board Escape puts down the tool, the gesture
 * and the selection; one press too many would end editing, and later than the keys after it.
 */
const DOCUMENT_EDITOR =
  '[data-slot="markdown-document-workspace"][data-mode="edit"], [data-slot="whiteboard-editor-pane"]';
/** The sidebar's own mobile sheet (`data-mobile="true"`, `packages/ui` `Sidebar`) — "/" reaches
 * the search box from inside it exactly as it does from the desktop's persistent sidebar; every
 * OTHER `role=dialog` (rename, trash-confirm, the palette) still blocks it. */
const MOBILE_SIDEBAR_SHEET = '[data-mobile="true"]';
/** Arrow keys already mean something here (moving nodes, roving focus, sliders). */
const ARROW_OWNERS =
  ".react-flow, [role=tablist], [role=radiogroup], [role=toolbar], [role=slider], [role=menu]";

function closestOf(target: EventTarget | null, selector: string): boolean {
  return target instanceof Element && target.closest(selector) !== null;
}

/** DG-153: the explorer is a dialog too, but the shell's shortcuts reach into it as they did. */
const EXPLORER_DIALOG = '[data-slot="explorer"]';

/** Inside a dialog or menu other than the explorer itself. */
function inOverlay(target: EventTarget | null): boolean {
  const overlay = target instanceof Element ? target.closest(OVERLAY) : null;
  return overlay !== null && !overlay.matches(EXPLORER_DIALOG);
}

/** The shell's `keydown`. Exported for the browser check; `useShellKeymap` installs it. */
export function onShellKeyDown(event: KeyboardEvent): void {
  if (keyUsed(event) || event.isComposing || event.repeat) return;
  if (closestOf(event.target, TEXT_ENTRY)) return;
  const mod = event.metaKey || event.ctrlKey;
  const route = parseRoute(window.location.hash);
  let doc = route.kind === "doc" && !route.present ? route : null;

  if (mod && !event.altKey && !event.shiftKey && event.code === "KeyK") {
    event.preventDefault();
    modeActions.setPaletteOpen(!modeStore.get().paletteOpen);
    return;
  }
  // ⌘W (where the browser lets it through) or ⌥W.
  if (event.code === "KeyW" && !event.shiftKey && mod !== event.altKey) {
    const path = routeTabPath(route);
    if (path === null || (route.kind === "doc" && route.present)) return;
    event.preventDefault();
    // DG-536: not under an open dialog, as for the tab keys below: one question at a time.
    if (modalOverlayOpen(undefined, EXPLORER_DIALOG)) return;
    modeActions.requestClose(path);
    return;
  }
  // ⌘⇧] / ⌘⇧[ (where the browser lets them through) or ⌥⇧] / ⌥⇧[.
  if (
    event.shiftKey &&
    mod !== event.altKey &&
    (event.code === "BracketRight" || event.code === "BracketLeft")
  ) {
    // DG-186: not under an open dialog or menu (the explorer aside): a question such as
    // "Leave edit mode?" stays with the document it was asked about.
    if (modalOverlayOpen(undefined, EXPLORER_DIALOG)) return;
    event.preventDefault();
    modeActions.cycleTab(event.code === "BracketRight" ? 1 : -1);
    return;
  }
  // DG-153: ⌘⇧E / Ctrl+Shift+E opens or closes the explorer; never from inside a dialog or menu.
  if (mod && event.shiftKey && !event.altKey && event.code === "KeyE") {
    if (inOverlay(event.target)) return;
    // Presenting and the canvas-only preview are outside the shell: no explorer to show.
    if (route.kind === "doc" && (route.present || route.canvasOnly)) return;
    event.preventDefault();
    explorerActions.toggle();
    return;
  }
  if (mod || event.altKey) return;
  // Tab navigation remains available, but document commands must target visible content: the
  // explorer covers the document, so Escape, E, L and P leave it alone while it is open.
  if (
    (doc?.path != null && doc.path !== diagramStore.get().path) ||
    doc?.into?.length ||
    explorerStore.get().open
  )
    doc = null;

  if (event.key === "Escape") {
    // DG-186: Escape closes the topmost layer only. An open dialog, menu, popover or list is
    // above everything here and closes itself, wherever focus is; then any registered layer.
    // The title's trail card closes on the same key and lets it through (owner, 2026-10-25).
    if (escapeOverlayOpen() || popTopLayer(event)) return;
    if (!doc) return;
    // Owner report 2026-10-19: Escape pressed over a document's visual editor, its block forms
    // or a menu closes those; it does not end the editing session (Done does).
    if (closestOf(event.target, DOCUMENT_EDITOR) || inOverlay(event.target))
      return;
    if (diagramStore.get().inspectorOpen) {
      event.preventDefault();
      editActions.setInspectorOpen(false);
    } else if (currentMode() === "edit") {
      event.preventDefault();
      // DG-186: a change that could not be saved asks "Keep editing / Leave" first.
      void modeActions.escapeEditing();
    }
    // Presenting: DG-18's `PresentationView` owns Esc (the shell is not mounted there).
    return;
  }
  if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
    if (!doc || !storyKeys || closestOf(event.target, ARROW_OWNERS)) return;
    event.preventDefault();
    if (event.key === "ArrowLeft") storyKeys.previous();
    else storyKeys.next();
    return;
  }
  // Checked ahead of the `shiftKey` guard below: `event.key` is already layout-resolved, so
  // this is the one binding that must fire on a layout where "/" needs Shift (German, Swiss,
  // Nordic: Shift+7) — the letter shortcuts below stay Shift-free. No `doc` requirement: the
  // search box lives in the rail, shown on every route.
  if (event.key === "/") {
    if (
      inOverlay(event.target) &&
      !closestOf(event.target, MOBILE_SIDEBAR_SHEET)
    )
      return;
    event.preventDefault();
    // DG-192: the palette is the workspace search; the explorer keeps its own search field.
    if (explorerStore.get().open) searchActions.requestFocus();
    else openPalette();
    return;
  }
  // DG-207: C and Shift+C, while a hosted diagram's comments host is mounted.
  if (
    event.key.toLowerCase() === "c" &&
    doc &&
    commentKeys &&
    !inOverlay(event.target)
  ) {
    event.preventDefault();
    if (event.shiftKey)
      commentKeys.commentOn(
        event.target instanceof Element ? event.target : null,
      );
    else commentKeys.toggleMode();
    return;
  }
  if (event.shiftKey || inOverlay(event.target)) return;
  const key = event.key.toLowerCase();
  if (key === "e" && doc) {
    if (editKeyOff > 0) return;
    event.preventDefault();
    modeActions.toggleMode();
  } else if (key === "l" && doc) {
    event.preventDefault();
    // DG-92 S4a2: a sequence diagram toggles Full and Compact, never architecture's lens.
    // DG-93 D2b1: a marketecture toggles Slide and Canvas.
    // DG-95 E5: a drawn ERD cycles All columns, Keys and Names.
    const kind = diagramKind(diagramStore.get().compiled.ast);
    const erd = kind === "erd" ? shownErdDocument() : null;
    if (kind === "sequence") {
      if (storyStore.get().index === null) sequenceLensActions.toggle();
    } else if (kind === "marketecture") marketectureLensActions.toggle();
    else if (erd) erdDetailActions.cycle(erd.key, erd.authored);
    else lensActions.toggle();
  } else if (key === "p" && doc && storyPresentTarget() !== null) {
    // Owner 2026-11-12: a story's page presents the story (its own presenter), as its button does.
    event.preventDefault();
    presentStory(storyPresentTarget()!);
  } else if (
    key === "p" &&
    doc &&
    (diagramStore.get().drawn.graph?.nodes.length ?? 0) > 0
  ) {
    // n9: matches the top bar's Present button (interaction-controls.tsx `useAvailable`) —
    // an empty document has a `graph` with no nodes, so the shortcut must refuse it too.
    event.preventDefault();
    navigate({ ...doc, present: true });
  }
}

/** Install the listener; the shell mounts it once. */
export function useShellKeymap(): void {
  useEffect(() => {
    window.addEventListener("keydown", onShellKeyDown);
    const untrack = trackOverlayInput(window); // DG-186: no menu fade after a key
    return () => {
      window.removeEventListener("keydown", onShellKeyDown);
      untrack();
    };
  }, []);
}

// ── ⌘K palette registry (DG-29 fills it) ─────────────────────────────────────────────

export interface PaletteCommand {
  /** Unique within its source. */
  id: string;
  /** The palette group heading ("Insert", "Actions", …). */
  group: string;
  label: string;
  /** Extra words the filter matches. */
  keywords?: readonly string[];
  /** A shortcut shown beside it, in `Shortcut.keys` form. */
  shortcut?: readonly string[];
  run: () => void;
}

const paletteRegistry = createStore<{
  sources: Record<string, readonly PaletteCommand[]>;
}>({
  sources: {},
});

/** Add a source's commands; returns the removal. A second call with the same source replaces. */
export function registerPaletteCommands(
  source: string,
  commands: readonly PaletteCommand[],
): () => void {
  paletteRegistry.set((s) => ({
    sources: { ...s.sources, [source]: commands },
  }));
  return () => {
    if (paletteRegistry.get().sources[source] !== commands) return;
    const { [source]: _removed, ...rest } = paletteRegistry.get().sources;
    paletteRegistry.set({ sources: rest });
  };
}

/** Register `commands` while the calling component is mounted (memoise the array). */
export function usePaletteCommands(
  source: string,
  commands: readonly PaletteCommand[],
): void {
  useEffect(
    () => registerPaletteCommands(source, commands),
    [source, commands],
  );
}

/** Every registered command, in registration order (the palette reads it). */
export function useRegisteredCommands(): readonly PaletteCommand[] {
  const sources = useSyncExternalStore(
    paletteRegistry.subscribe,
    () => paletteRegistry.get().sources,
  );
  return useMemo(() => Object.values(sources).flat(), [sources]);
}
