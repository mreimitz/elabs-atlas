/**
 * DG-136 step 6b: which groups of controls the document bar offers for the open document's
 * asset kind. A Markdown document (kind `doc`) is not a diagram: it has no lens, direction,
 * node style, zones, layout, Present, diagram Undo/Redo (its editor keeps its own), Problems
 * badge or diagram export; nor has an Image asset, (DG-260) a Project page or (DG-256) a
 * Product file. DG-225: a story keeps the bar's other groups but not the diagram Undo/Redo: its
 * undo is the source editor's. A story draws no diagram canvas either (owner 2026-11-12): no lens,
 * detail level, View options, layout or line animation, and its Present opens the story's own
 * presenter. Every other
 * kind, and a page whose kind is not known yet, keeps the bar it always had. Pure and React free, so the choice is tested without a browser.
 */
import type { DocumentKind } from "../managed/guards";

export interface BarControls {
  /** Lens switch, direction, node style, zones, layout, inspector, Present, Problems. */
  readonly diagram: boolean;
  /** The bar's diagram Export menu and the File menu's "Export YAML" (the diagram's text). */
  readonly export: boolean;
  /** The bar's own Undo and Redo (the diagram store's history). */
  readonly history: boolean;
  /**
   * The drawing's own view controls: lens, detail level, View options, layout, tree shape and
   * line animation. Off on a story (owner 2026-11-12): none of them changes a slide.
   */
  readonly canvasView: boolean;
  /**
   * Edit's Source and Inspector toggles beside the canvas. Off on a story (owner 2026-11-19,
   * "none of those buttons make any sense"): its Source is a view of the story view switch and
   * it has no inspector.
   */
  readonly sidePanels: boolean;
}

const DIAGRAM: BarControls = Object.freeze({
  diagram: true,
  export: true,
  history: true,
  canvasView: true,
  sidePanels: true,
});
const DOCUMENT: BarControls = Object.freeze({
  diagram: false,
  export: false,
  history: false,
  canvasView: false,
  sidePanels: false,
});

const STORY: BarControls = Object.freeze({
  diagram: true,
  export: true,
  history: false,
  canvasView: false,
  sidePanels: false,
});

/**
 * DG-327: `designDraft` is a theme or story design draft's page, which draws the Design area's
 * editor (`profile/design-draft-place.ts`): a page like a project's, with no diagram control and
 * no diagram Undo/Redo (the page's undo is its source editor's).
 */
export function barControls(
  kind: DocumentKind | null | undefined,
  designDraft = false,
): BarControls {
  if (designDraft) return DOCUMENT;
  if (kind === "story") return STORY;
  // DG-533: a whiteboard draws its own board: no diagram control applies to it.
  return kind === "doc" ||
    kind === "image" ||
    kind === "project" ||
    kind === "product" ||
    kind === "whiteboard" ||
    // DG-554: nor to a chart, which draws its own sheet.
    kind === "chart" ||
    // DG-585: nor to a table, whose page puts its views and tools in the bar itself.
    kind === "table" ||
    // DG-587: nor to a workbook, whose page is the map of its tables.
    kind === "workbook" ||
    // DG-547: nor to a theme package, which lists its designs.
    kind === "design-package"
    ? DOCUMENT
    : DIAGRAM;
}

/**
 * DG-141 step 7: whether the bar's Export menu offers the document's own exports ("PDF" and
 * "Markdown (zip)", `DOCUMENT_EXPORT_ITEMS`) instead of the diagram's: a hosted Markdown
 * document. The caller adds the hosted condition (a managed path).
 */
export function documentExports(
  kind: DocumentKind | null | undefined,
): boolean {
  return kind === "doc";
}

/**
 * DG-218, DG-272: whether the bar draws the Comments toggle (and the compact bar's menu its
 * item) for a document that is no diagram: an Image asset, a Markdown document and (DG-541) a
 * whiteboard, whose read view has no other way to open its comment list after a reload.
 */
export function barComments(kind: DocumentKind | null | undefined): boolean {
  return kind === "image" || kind === "doc" || kind === "whiteboard";
}
