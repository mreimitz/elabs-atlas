/**
 * DG-225 D1: the story editor's view state (`StoryEditorState`), shared by the slides pane, the
 * story panel and the source editor.
 *
 * - The view is not stored here: it is the document editor-mode store's layout
 *   (`editor-mode-store.ts`: `editor` | `split` | `result` read as Source | Split | Slides), so a
 *   story and a document keep one remembered choice and one toggle pattern.
 * - Everything else is kept per story (its page path), in memory: the presented slide, the
 *   selection on it, the focused slot, the panel's tab and whether the panel is open. A view
 *   switch unmounts and mounts panes; none of this is theirs, so the slide and the selection
 *   survive every switch.
 * - The presented slide is the selection's slide. Clearing the selection (`select(path, null)`)
 *   clears the element only: the slide stays presented, selected as a whole.
 * - The source cursor and the selection follow each other (`bindSourceCursor`): a cursor the
 *   author moves selects the slide (and box) it is in (`locateOffset`); a selection made on the
 *   slides puts the cursor on its source span (`locate`). A move the editor makes itself (an
 *   edit written through the text store, a reveal) is not the author's and selects nothing.
 */
import { useSyncExternalStore } from "react";
import type { MonacoCodeEditor } from "@elabs-ai/components-editor";
import {
  parsePresentation,
  walkSlide,
} from "../../server/managed/story-source.mjs";
import {
  editorModeActions,
  phoneLayout,
  useEditorPreferences,
  type DocumentLayout,
} from "../document-editor/editor-mode-store";
import { createStore } from "../state/create-store";
import { studioActions } from "../story-studio/studio-store";
import { locate, locateOffset } from "../story/slide-source-edit";
import type {
  EditorView,
  PanelTab,
  SlideSelection,
  StoryEditorState,
} from "./types";

/** The view a layout of the editor-mode store is, for a story. */
export const VIEW_OF_LAYOUT: Record<
  DocumentLayout,
  Exclude<EditorView, "map" | "page">
> = {
  editor: "source",
  split: "split",
  result: "slides",
};

/** The editor-mode store's layout of a story view. */
export const LAYOUT_OF_VIEW: Record<EditorView, DocumentLayout> = {
  source: "editor",
  split: "split",
  slides: "result",
  map: "result",
  page: "result",
};

/**
 * DG-293: what the result layout shows alone: the slides (the DG-225 editor) or the story
 * studio's map (DG-360: or the editable story page, where Edit lands). Kept for the session, like the slide on the stage; Slides until Map is chosen,
 * so a remembered Slides view opens as it always did.
 */
export type StorySurface = "slides" | "map" | "page";

/** The slide on the stage: its id (null before the save-time id pass gives it one) and place. */
export interface PresentedSlide {
  slideId: string | null;
  /** Its position in the editor's deck, for a slide without an id or one whose id went away. */
  index: number;
}

/** What the store keeps for one story. */
export interface StoryState {
  presented: PresentedSlide;
  selection: SlideSelection | null;
  focusedSlot: string | null;
  panelTab: PanelTab;
  /**
   * The story panel beside the slides is open (Escape closes it, the slides' toggle opens it);
   * null until the author chooses: open beside the slides, closed over them on a phone.
   */
  panelOpen: boolean | null;
}

/** Where a selection came from: the source cursor moves only for one made elsewhere. */
export type SelectionOrigin = "source" | "slides";

interface StoreState {
  stories: Record<string, StoryState>;
  /**
   * The last selection made away from the source (`origin` "slides"), for the source editor
   * to put its cursor on; `request` grows with each.
   */
  reveal: { path: string; request: number };
  /** The presented slide's canvas and its scale (`SlideStage`'s `onCanvas`). */
  stage: { canvas: HTMLElement | null; scale: number };
  /** What the result layout shows: one global choice for every story, not kept per story. */
  surface: StorySurface;
}

const INITIAL: StoryState = {
  presented: { slideId: null, index: 0 },
  selection: null,
  focusedSlot: null,
  panelTab: "slide",
  panelOpen: null,
};

export const storyEditorStore = createStore<StoreState>({
  stories: {},
  reveal: { path: "", request: 0 },
  stage: { canvas: null, scale: 1 },
  surface: "slides",
});

function storyOf(path: string): StoryState {
  return storyEditorStore.get().stories[path] ?? INITIAL;
}

function update(path: string, patch: Partial<StoryState>): void {
  storyEditorStore.set((state) => ({
    stories: { ...state.stories, [path]: { ...storyOf(path), ...patch } },
  }));
}

export function sameSelection(
  a: SlideSelection | null,
  b: SlideSelection | null,
): boolean {
  if (a === null || b === null) return a === b;
  return a.slideId === b.slideId && a.kind === b.kind && a.nodeId === b.nodeId;
}

/** The whole slide `slideId`, selected. */
export function slideSelection(slideId: string): SlideSelection {
  return { slideId, kind: null, nodeId: null };
}

export const storyEditorActions = {
  /** Shows a story view (writes the editor-mode store's layout). */
  setView(view: EditorView): void {
    editorModeActions.setLayout(LAYOUT_OF_VIEW[view]);
    if (view === "map" || view === "slides" || view === "page")
      storyEditorStore.set({ surface: view });
    studioActions.clearReturns();
  },
  /**
   * DG-293: shows the slides or the map in the result layout without changing the layout. The
   * surface is one choice for the whole editor, not per story: every open story shows the same
   * surface. Choosing the map drops any pending return from the slide editor.
   */
  setSurface(surface: StorySurface): void {
    if (storyEditorStore.get().surface !== surface)
      storyEditorStore.set({ surface });
    if (surface === "map") studioActions.clearReturns();
  },
  setPanelTab(path: string, panelTab: PanelTab): void {
    update(path, { panelTab, panelOpen: true });
  },
  setPanelOpen(path: string, panelOpen: boolean): void {
    if (storyOf(path).panelOpen !== panelOpen) update(path, { panelOpen });
  },
  /**
   * Presents a slide (the navigation, or the pane settling on the deck): the slide becomes the
   * selection, nothing on it is selected or focused.
   */
  present(
    path: string,
    slide: PresentedSlide,
    origin: SelectionOrigin = "slides",
  ): void {
    const current = storyOf(path);
    const selection = slide.slideId ? slideSelection(slide.slideId) : null;
    if (
      current.presented.slideId === slide.slideId &&
      current.presented.index === slide.index &&
      sameSelection(current.selection, selection)
    )
      return;
    update(path, { presented: slide, selection, focusedSlot: null });
    if (origin === "slides" && selection) requestReveal(path);
  },
  /**
   * Selects an element or a slide; null clears the element and keeps the slide presented. A
   * selection on another slide presents that slide.
   */
  select(
    path: string,
    next: SlideSelection | null,
    origin: SelectionOrigin = "slides",
  ): void {
    const current = storyOf(path);
    const selection =
      next ??
      (current.presented.slideId
        ? slideSelection(current.presented.slideId)
        : null);
    if (sameSelection(current.selection, selection)) return;
    const presented =
      selection && selection.slideId !== current.presented.slideId
        ? { slideId: selection.slideId, index: current.presented.index }
        : current.presented;
    update(path, {
      selection,
      presented,
      focusedSlot:
        selection?.slideId === current.selection?.slideId
          ? current.focusedSlot
          : null,
    });
    if (origin === "slides" && selection) requestReveal(path);
  },
  setFocusedSlot(path: string, focusedSlot: string | null): void {
    if (storyOf(path).focusedSlot !== focusedSlot)
      update(path, { focusedSlot });
  },
  /** The stage's canvas and scale (`SlideStage`'s `onCanvas`). */
  setStage(canvas: HTMLElement | null, scale: number): void {
    const { stage } = storyEditorStore.get();
    if (stage.canvas === canvas && stage.scale === scale) return;
    storyEditorStore.set({ stage: { canvas, scale } });
  },
  /** Forgets every story's state (tests). */
  reset(): void {
    storyEditorStore.set({
      stories: {},
      reveal: { path: "", request: 0 },
      stage: { canvas: null, scale: 1 },
      surface: "slides",
    });
  },
};

function requestReveal(path: string): void {
  storyEditorStore.set((state) => ({
    reveal: { path, request: state.reveal.request + 1 },
  }));
}

/** The story's state, without the view (`useStoryEditor` adds it). */
export function useStoryState(path: string): StoryState {
  const read = () => storyOf(path);
  return useSyncExternalStore(storyEditorStore.subscribe, read, read);
}

/** The presented slide's canvas and scale. */
export function useStoryStage(): StoreState["stage"] {
  const read = () => storyEditorStore.get().stage;
  return useSyncExternalStore(storyEditorStore.subscribe, read, read);
}

/**
 * The story view shown: the stored layout as a story view; one pane (`onePane`: a phone, a row
 * too narrow for two) shows Source instead of Split, as a document's layout does (`phoneLayout`).
 */
export function useStoryView(onePane: boolean): EditorView {
  const { layout } = useEditorPreferences();
  const surface = useStorySurface();
  const view = VIEW_OF_LAYOUT[phoneLayout(layout, onePane)];
  return view === "slides" ? surface : view;
}

/** DG-293: what the result layout shows alone (`StorySurface`). */
export function useStorySurface(): StorySurface {
  const read = () => storyEditorStore.get().surface;
  return useSyncExternalStore(storyEditorStore.subscribe, read, read);
}

/** `StoryEditorState` of the story at `path`, with the view shown. */
export function useStoryEditor(
  path: string,
  onePane: boolean,
): StoryEditorState & StoryState {
  const view = useStoryView(onePane);
  return { ...useStoryState(path), view };
}

// --- The source cursor ---

/** What the selection needs of a source editor. */
export interface SourceCursor {
  /** The text the editor holds (its own line endings). */
  text(): string;
  /** The cursor's string offset in `text()`. */
  offset(): number;
  /** Calls `listener` when the author moves the cursor (typing, clicking, arrow keys); returns the unsubscribe. */
  onAuthorMove(listener: () => void): () => void;
  /** Puts the cursor at string offset `offset` of `text()` and scrolls it into view. */
  reveal(offset: number): void;
}

/** A Monaco editor as a `SourceCursor`. Only keyboard and pointer moves are the author's. */
export function monacoSourceCursor(editor: MonacoCodeEditor): SourceCursor {
  return {
    text: () => editor.getModel()?.getValue() ?? "",
    offset: () => {
      const model = editor.getModel();
      const position = editor.getPosition();
      return model && position ? model.getOffsetAt(position) : 0;
    },
    onAuthorMove: (listener) => {
      const subscription = editor.onDidChangeCursorPosition((event) => {
        if (event.source === "keyboard" || event.source === "mouse") listener();
      });
      return () => subscription.dispose();
    },
    reveal: (offset) => {
      const model = editor.getModel();
      if (!model) return;
      const position = model.getPositionAt(offset);
      editor.setPosition(position);
      editor.revealLineInCenterIfOutsideViewport(position.lineNumber);
    },
  };
}

/**
 * The selection at a source offset: the slide it is in, and the `:::box` when it is in one.
 * Anything else on the slide (a heading, a card, an embed) selects the slide. Null before the
 * first slide (the front matter) or in a slide without an id.
 */
export function selectionAtOffset(
  text: string,
  offset: number,
): SlideSelection | null {
  const position = locateOffset(text, offset);
  if (!position?.slideId) return null;
  if (position.nodeId) {
    const slide = parsePresentation(text).slides[position.slideIndex];
    if (slide)
      for (const node of walkSlide(slide))
        if (
          node.type === "directive" &&
          node.id === position.nodeId &&
          node.name === "box"
        )
          return { slideId: position.slideId, kind: "box", nodeId: node.id };
  }
  return slideSelection(position.slideId);
}

/**
 * Where the source cursor goes for a selection: the start of the selected element's span, or
 * of the slide's (an element the source cannot place, a region or a slot, selects its slide's
 * span). Null when the slide is not in the text.
 */
export function offsetOfSelection(
  text: string,
  selection: SlideSelection,
): number | null {
  if (selection.nodeId && selection.kind === "box") {
    const node = locate(text, selection.slideId, selection.nodeId);
    if (node.ok) return node.location.from;
  }
  const slide = locate(text, selection.slideId);
  return slide.ok ? slide.location.from : null;
}

/**
 * Ties a source editor's cursor to the selection of the story at `path` while it is mounted: on
 * binding, the cursor goes to the current selection (a view switch back to the source shows it
 * where the slides left it); then each move of the author's selects, and each selection made on
 * the slides moves the cursor. Returns the unbind.
 */
export function bindSourceCursor(
  path: string,
  cursor: SourceCursor,
): () => void {
  const reveal = () => {
    const { selection } = storyOf(path);
    if (!selection) return;
    const offset = offsetOfSelection(cursor.text(), selection);
    if (offset === null) return;
    // Already inside the selected element: the author's cursor stays where it is.
    if (
      sameSelection(
        selectionAtOffset(cursor.text(), cursor.offset()),
        selection,
      )
    )
      return;
    cursor.reveal(offset);
  };
  reveal();
  let seen = storyEditorStore.get().reveal.request;
  const unsubscribe = storyEditorStore.subscribe(() => {
    const { reveal: wanted } = storyEditorStore.get();
    if (wanted.request === seen) return;
    seen = wanted.request;
    if (wanted.path === path) reveal();
  });
  const unlisten = cursor.onAuthorMove(() => {
    const selection = selectionAtOffset(cursor.text(), cursor.offset());
    if (selection) storyEditorActions.select(path, selection, "source");
  });
  return () => {
    unsubscribe();
    unlisten();
  };
}
