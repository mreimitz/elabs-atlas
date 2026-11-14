/**
 * DG-286 — which parts of a read-only live picture draw (`LiveCanvas`'s and
 * `VisualLiveCanvas`'s `show`), for the element edit modal's preview:
 *
 * - `"all"`: the whole picture (the default);
 * - `"elements"`: the elements alone, without the dot ground, stages band, title block and
 *   legend (an element's preview);
 * - `"chrome"`: the title block and legend alone (the diagram's own preview). The elements stay
 *   laid out and mounted, because the legend reads its rows off them, but are not seen.
 */
export type CanvasShow = "all" | "elements" | "chrome";

/**
 * The class that hides everything inside React Flow's viewport (the elements) and keeps the
 * panels above it. Important, because React Flow sets an inline `visibility: visible` on every
 * measured node, which an inherited `hidden` would not beat. Visibility, not `display: none`:
 * the elements are still measured, so the picture still reports itself ready.
 *
 * With nothing drawn between them, the title block (top left) and the legend (bottom left)
 * would sit apart across an empty sheet, so the panels stack in one column instead (owner,
 * 2026-11-01): the legend right under the title block, 8px apart (`gap-2`, the title block's
 * own gap to what sits under its card), 15px in from the edges as React Flow's panel margin
 * keeps them on the canvas. `relative`, not `static`, so the panels still paint above the
 * (invisible) renderer. The picture grows to the column's height, so a frame that keeps its own
 * size can scroll it when the two are taller than the frame (a phone; owner, 2026-11-01). The
 * frame scrolls, not the picture: the picture is `inert`, so it never receives the wheel or touch.
 */
export const CHROME_ONLY = [
  "h-auto! min-h-full",
  String.raw`[&_.react-flow\_\_viewport_*]:invisible!`,
  String.raw`[&_.react-flow]:flex! [&_.react-flow]:flex-col [&_.react-flow]:items-start [&_.react-flow]:gap-2 [&_.react-flow]:p-[15px] [&_.react-flow]:h-auto!`,
  String.raw`[&_.react-flow\_\_panel]:relative! [&_.react-flow\_\_panel]:m-0!`,
].join(" ");
