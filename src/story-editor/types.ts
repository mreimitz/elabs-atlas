/**
 * DG-225: the story editor's shared types, the seam the slide editor's parts build on.
 *
 * The Markdown source stays the one truth: every edit a part makes is a new whole source text
 * written through `SourceEdit` (the document's existing text store, so save, undo, the 409/412
 * conflict path and the source editor all see it). The slide the parts draw over is the shipped
 * renderer's, on `SlideStage` (`src/story-player/slide/slide-view.tsx`): `onCanvas` hands them
 * the canvas and its scale, `overlay` their layer, `options.annotate` the node marks they need.
 */
import type { TemplateManifest } from "../../server/managed/story-template.mjs";
import type { SlideRenderOptions } from "../story-player/slide/slide-view";

/**
 * Which panes the story editor shows: the Markdown source alone, source beside slides, or the
 * slides alone (the editor-mode store's `editor` | `split` | `result`, named for stories).
 */
/**
 * DG-293: "map" is the story studio, the result pane alone like "slides"; which of the two the
 * result layout shows is the story surface (`store.ts`).
 */
export type EditorView = "source" | "split" | "slides" | "map" | "page";

/** The tab of the story panel beside the slides. */
export type PanelTab = "slide" | "validation" | "notes";

/**
 * What on the slide a selection names. `embed` (D2): a slide embed (`::diagram`, `::story`,
 * `::image`, …) by its `data-id`, whose controls the bubble and the Slide tab show (P35).
 */
/** `block` (DG-365): a design primitive by its `p-` id (`data-id`), which Duplicate copies. */
export type SlideSelectionKind = "slot" | "box" | "region" | "embed" | "block";

/**
 * The selected thing on the slides. `slideId` is the slide's id in the source (`data-slide-id`
 * on the stage); `kind` null with a slide id means the slide itself is selected. `nodeId` is the
 * rendered node's `data-id` (a box id, a slot's node id) or, for a region, its name
 * (`data-region`); null when `kind` is null.
 */
export interface SlideSelection {
  slideId: string;
  kind: SlideSelectionKind | null;
  nodeId: string | null;
}

/** Sets or clears the selection. */
export type SetSlideSelection = (next: SlideSelection | null) => void;

/** The story editor's view state (D1's store owns it; the other parts read and set it). */
export interface StoryEditorState {
  view: EditorView;
  panelTab: PanelTab;
  /** The selected slide or element, or null when nothing is. */
  selection: SlideSelection | null;
  /**
   * The slot whose text is open for editing in place (its `nodeId`), at most one at a time;
   * null when no slot is being edited.
   */
  focusedSlot: string | null;
}

/**
 * Writes a whole new source text through the document's existing text store
 * (`markdownTextActions.setText` in the hosted editor). A part never keeps its own copy of the
 * source: it reads the current text from its props and writes the next one here.
 */
export type SourceEdit = (next: string) => void;

/** Why a fix action declined to change the source, in words a person reads. */
export interface FixRefusal {
  /** A short machine reason (the source-edit engine's refusal reasons, for example `unknown-slide`). */
  reason: string;
  message: string;
  /** The 1-based source line the refusal is about, when there is one. */
  line?: number;
}

/** A one-click repair a diagnostic offers. */
export interface EditorDiagnosticFix {
  /** The button's label, a verb phrase ("Move the orphaned box to the body"). */
  label: string;
  /** Applies the repair to the current source: the next text, or why it cannot. Pure. */
  apply(text: string): { text: string } | { refusal: FixRefusal };
}

/**
 * One problem the Validation tab lists, from the compiler (L-0xx) or the measured layout
 * (L-2xx), placed as precisely as its source allows.
 */
export interface EditorDiagnostic {
  /** The diagnostic code, for example `L-003`. */
  code: string;
  /** `info` is a note for the author, not a problem: it is listed but never counted. */
  severity: "error" | "warn" | "info";
  message: string;
  /** The slide it is on, when known. */
  slideId?: string;
  /** The 1-based source line, when known. */
  line?: number;
  /** The region name on that slide, when known. */
  region?: string;
  /** The rendered node's `data-id`, when known. */
  element?: string;
  /** The repair it offers, when there is one. */
  fix?: EditorDiagnosticFix;
  /** DG-610: a colour refused (L-103) on a slide of a story that says `brand: off`. */
  offBrand?: boolean;
}

/**
 * The renderer's per-node annotation hook as the stage passes it (`options.annotate`): extra
 * `data-*` attributes and classes on a rendered node.
 */
export type SlideAnnotate = NonNullable<SlideRenderOptions["annotate"]>;

/**
 * What every slide-editing part receives: the current source, the way to write it, the stage's
 * canvas and scale (from `SlideStage`'s `onCanvas`), and the selection.
 */
export interface SlideEditingProps {
  /** The current Markdown source of the story. */
  source: string;
  /** Writes the next source text (see `SourceEdit`). */
  onSourceEdit: SourceEdit;
  /**
   * The presented slide's canvas (`.sv-canvas`, inside the stage's shadow root, drawn at the
   * template's size), or null before the stage mounts and after it unmounts.
   */
  canvas: HTMLElement | null;
  /** Screen pixels per canvas pixel; a canvas point (x, y) is at (x × scale, y × scale). */
  scale: number;
  /** The id of the slide on the stage. */
  slideId: string;
  /** The template the slide is drawn with (canvas size, regions, fixed chrome). */
  manifest: TemplateManifest;
  selection: SlideSelection | null;
  onSelectionChange: SetSlideSelection;
  /** False for a reader: the part shows, never edits. */
  editable: boolean;
}
