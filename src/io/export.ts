/**
 * DG-17 — the diagram as a picture for slides and documents (plan D9, §10): PNG at 1×, 2×
 * or 3×, or SVG, saved as a file or copied. React-free.
 *
 * The picture is the whole diagram at zoom 1, not the part the canvas shows, with the
 * title block above it and the legend below (DG-08). Both are React Flow `Panel`s outside
 * `.react-flow__viewport`, so the diagram's own bounds would crop them (wave-1
 * carry-forward). The minimap, the zoom controls, the status badge and every other panel
 * are controls, not picture, and stay out. So do the selection, the resize handles and
 * any other view state.
 *
 * How: a clone of the canvas is laid out for a moment next to the live one, at the picture's
 * size, and `element-picture.ts` makes the picture of it.
 */
import { FLOW_EDGE_DEFAULTS } from "../compat/flow";
import { KIND_STROKE } from "../edges/edge-style";
import { canvasChrome } from "../chrome/canvas-chrome";
import { lensStore } from "../shell/lens-store";
import { storyStore } from "../story/story-store";
import { KIND_SHEETS, fitToSheet } from "../chrome/kind-chrome"; // DG-91 D3
import type { DiagramKind } from "../spec/dialect/types";
import type { SequenceLayout } from "../spec/flow-spec/sequence"; // DG-92 S4a2
import type { HaloRect } from "../ground/dot-halo";
import { stillIllustrations } from "../illustration/runtime/motion"; // DG-183
import { stillFlows } from "../particles/profiles"; // DG-243
import {
  ORGANIC_FADE_END,
  organicMaskUrl,
  organicPlan,
} from "../ground/organic-halo";
import { pictureOfStage, type Picture } from "./element-picture"; // DG-560

export {
  pictureFileName,
  pngBlob,
  saveBlob,
  svgBlob,
  type Picture,
  type PictureScale,
} from "./element-picture";

export interface PictureOptions {
  /** Leave the canvas colour out: only the diagram and its panels are painted. */
  transparent?: boolean;
  /** DG-91 D3: the diagram's kind; its sheet ratio shapes the picture. Default `architecture`. */
  kind?: DiagramKind;
  /**
   * DG-92 S4a2: draw one sheet of a long sequence instead of the whole drawing. The picture is
   * that sheet's slice at zoom 1 (text keeps its canvas size), with the title block above it
   * (its SHEET cell reads `n / N`), the legend below it and, on a continuation sheet, the
   * participant headers repeated in the band the layout reserves (`headerHeight`).
   */
  sheet?: { index: number; layout: SequenceLayout };
  /**
   * DG-138: the canvas to read instead of the page's live one: a `.react-flow` element, or an
   * element holding one (a document figure's off-screen `LiveCanvas`). The caller has waited
   * for its layout; neither the lens store nor `canvasDrawn` is consulted. Absent: the live
   * canvas, exactly as before.
   */
  canvas?: HTMLElement;
  /**
   * DG-138: draw only this region of the drawing (flow units, zoom 1), with the export's own
   * room (`PADDING`) around it and no title block, legend or sheet ratio: a document's story
   * step figure is cropped to the step's frame. Absent: the whole drawing, exactly as before.
   */
  crop?: Box;
  /**
   * DG-138: keep the canvas's view state (the walk-through's dimming, and the wider stroke of
   * the step's lit flows) instead of drawing the resting look: a story step figure shows the
   * step as the page's story mode does. Selection is still put back to rest. Default `false`.
   */
  keepViewState?: boolean;
  /** DG-177: draw the title block above the diagram. Default `true`. */
  titleBlock?: boolean;
  /** DG-177: draw the legend below the diagram. Default `true`. */
  legend?: boolean;
  /**
   * DG-177: paint the canvas's dot grid behind the picture (the `DotGround` look: a dot every
   * 16 px in `--dot-ground-ink`). Default `false`: an exported picture has no dots.
   */
  dots?: boolean;
  /**
   * DG-464: grow the picture to its kind's sheet ratio (`KIND_SHEETS`). Default `true`; `false`
   * keeps the drawing's own shape, for a figure fitted to a slide region.
   */
  sheetRatio?: boolean;
}

/** Room around the diagram, and between the diagram and a panel (CSS px at zoom 1). */
const PADDING = 32;

/**
 * What the diagram's box is measured from: nodes, edge lines and edge labels, and the root
 * stages band (DG-233).
 */
export const DRAWN =
  '.react-flow__node, .react-flow__edge-path, .react-flow__edgelabel-renderer > *, [data-slot="proc-step-label"], [data-slot="stage-band"]';

/** The two panels that are part of the picture (DG-08). */
const TITLE_PANEL = '[data-slot="diagram-title"]';
const LEGEND_PANEL = '[data-slot="diagram-legend"]';

/**
 * Never in the picture: selection boxes, node toolbars, resize handles, connection handles,
 * the wide invisible edge hit areas, the canvas's status line under the title card ("Showing
 * the last valid diagram", wave-2 review m4), and anything a later item marks
 * `data-diagram-export="exclude"`.
 */
const LEFT_OUT =
  '.react-flow__selection, .react-flow__nodesselection, .react-flow__node-toolbar, .react-flow__resize-control, .react-flow__handle, .react-flow__edge-interaction, [data-slot="diagram-title"] > [role="status"], [data-diagram-export="exclude"]';

/** View state carried as attributes (DG-18's walk-through dims what is outside the step). */
const VIEW_STATE_ATTRIBUTES = ["data-dimmed"];

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The canvas the app shows (not a gallery's) — the ACTIVE lens's canvas: technical and
 * visual panes both mount at once during a lens cross-fade (`canvas-pane.tsx`,
 * `data-lens-pane="technical"|"visual"`), so a plain `.react-flow` query always picked the
 * technical one, first in the DOM. `lensStore` is read directly, not via `useLens`, because
 * this module is React-free by design (this file's own header note).
 * P4: library gap — CanvasShell has no export API, so the exporter finds the canvas and its
 * parts by class name (docs/findings/DG-17-export.md §2).
 */
function liveCanvas(): HTMLElement | null {
  const lens = lensStore.get().lens;
  return document.querySelector<HTMLElement>(
    `[data-lens-pane="${lens}"] .react-flow`,
  );
}

/** How long an export waits for a canvas that is still mounting or laying out. */
const CANVAS_WAIT_MS = 10_000;

/**
 * Resolves once the live canvas is mounted and its first layout has landed (until then the
 * pane is `inert`, `panes/canvas-pane.tsx`), or after `CANVAS_WAIT_MS`; `pictureOfCanvas`
 * then reports a canvas that never came. A frame still at its placeholder size (DG-116) holds
 * the picture until its diagram is laid out, within the same bound. At once when the canvas is already drawn. A phone's
 * Editor tab does not mount the canvas (app.tsx `PhoneWorkspace`): an export from there opens
 * the Canvas tab and waits here.
 */
export function canvasDrawn(): Promise<void> {
  const ready = () => {
    const lens = lensStore.get();
    if (
      lens.animating ||
      lens.target !== lens.lens ||
      lens.position !== (lens.target === "visual" ? 1 : 0)
    )
      return false;
    const flow = liveCanvas();
    // DG-86: a picture mid-entry would be captured with half-faded nodes.
    return (
      flow !== null &&
      flow.closest("[inert]") === null &&
      flow.closest('[data-entering="true"]') === null &&
      // DG-116: a frame drawing another kind's diagram has reported its laid-out size.
      flow.querySelector("[data-frame-pending]") === null
    );
  };
  if (ready()) return Promise.resolve();
  const started = Date.now();
  return new Promise((resolve) => {
    const poll = window.setInterval(() => {
      if (!ready() && Date.now() - started < CANVAS_WAIT_MS) return;
      window.clearInterval(poll);
      resolve();
    }, 50);
  });
}

/** The drawn diagram's box in flow units (zoom 1), read from the live canvas. */
function drawnBox(flow: HTMLElement): Box | null {
  const viewport = flow.querySelector<HTMLElement>(".react-flow__viewport");
  if (!viewport) return null;
  const {
    a: zoom,
    e: panX,
    f: panY,
  } = new DOMMatrixReadOnly(getComputedStyle(viewport).transform);
  const origin = flow.getBoundingClientRect();
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const element of viewport.querySelectorAll(DRAWN)) {
    const r = element.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) continue;
    left = Math.min(left, r.left);
    top = Math.min(top, r.top);
    right = Math.max(right, r.right);
    bottom = Math.max(bottom, r.bottom);
  }
  if (left === Infinity) return null;
  return {
    x: (left - origin.left - panX) / zoom,
    y: (top - origin.top - panY) / zoom,
    width: (right - left) / zoom,
    height: (bottom - top) / zoom,
  };
}

/**
 * The widest the title card may be in the picture (CSS px at zoom 1). On the canvas the card
 * is capped by the pane, so a long title wraps there; the picture has no pane, so the title
 * stays on one line up to this width and wraps only past it (wave-3 review F9).
 */
const TITLE_MAX_WIDTH = 1200;

/**
 * Room added to text measured on the page: the picture draws text a hair wider (see
 * `keepOneLine`), and a wrapped title must not lose a word to a third line.
 */
const TEXT_SLACK = 4;

/** The right edge of the widest line of text in `box`, from its left border edge. */
function textRight(box: HTMLElement): number {
  const left = box.getBoundingClientRect().left;
  const range = document.createRange();
  const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  let right = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    range.selectNodeContents(node);
    for (const rect of range.getClientRects())
      right = Math.max(right, rect.right - left);
  }
  return right;
}

interface PanelExtent {
  /** The panel's width with both margins. */
  width: number;
  /** How far it reaches in from its edge of the canvas: its margin there plus its height. */
  reach: number;
  /** The measured box's own width. */
  boxWidth: number;
}

/**
 * A picture panel on the live canvas. With `part`, only that child counts: the title panel
 * also holds the status line, which is not picture. With `maxWidth`, it is measured as the
 * picture lays it out, on a hidden copy beside it that is gone again within this task: as
 * wide as its content up to `maxWidth`, and, where its text wraps, no wider than its
 * longest line (a balanced title would otherwise leave half the card empty).
 */
function panelExtent(
  flow: HTMLElement,
  selector: string,
  part?: string,
  maxWidth?: number,
): PanelExtent {
  const none = { width: 0, reach: 0, boxWidth: 0 };
  const live =
    flow.querySelector<HTMLElement>(selector) ??
    canvasChrome(flow)?.querySelector<HTMLElement>(selector);
  if (!live) return none;
  const panel = maxWidth ? (live.cloneNode(true) as HTMLElement) : live;
  if (maxWidth) {
    Object.assign(panel.style, {
      maxWidth: `${maxWidth}px`,
      width: "max-content",
      visibility: "hidden",
    });
    live.after(panel);
  }
  try {
    const box = part ? panel.querySelector<HTMLElement>(part) : panel;
    if (!box) return none;
    const style = getComputedStyle(panel);
    const px = (value: string) => Number.parseFloat(value) || 0;
    const edge = panel.classList.contains("top")
      ? style.marginTop
      : style.marginBottom;
    // Not `offsetWidth`: it rounds, and a title 0.3 px wider than its box wraps.
    let boxWidth = Math.ceil(box.getBoundingClientRect().width);
    if (maxWidth) {
      const inner = getComputedStyle(box);
      const end = px(inner.paddingRight) + px(inner.borderRightWidth);
      boxWidth = Math.min(
        boxWidth,
        Math.ceil(textRight(box) + end + TEXT_SLACK),
      );
    }
    return {
      width: boxWidth + px(style.marginLeft) + px(style.marginRight),
      reach: box.offsetHeight + px(edge),
      boxWidth,
    };
  } finally {
    if (panel !== live) panel.remove();
  }
}

/**
 * Selection is painted from React props (flow `FlowNodeCard`'s ring classes,
 * `FlowEdgePath`'s inline stroke, the label cluster's border), so the clone carries it.
 * Put the resting look back. Every flow gets its resting width: a selected flow and the
 * current step of DG-18's walk-through are drawn wider.
 * P4: library gap — docs/findings/DG-17-export.md.
 */
function unselect(stage: HTMLElement, keepLit = false) {
  for (const card of stage.querySelectorAll(".react-flow__node.selected > *")) {
    card.classList.remove("ring-2", "ring-ring");
  }
  // DG-138: a story step figure keeps the lit flows' step width (`keepViewState`).
  for (const path of stage.querySelectorAll<SVGPathElement>(
    keepLit
      ? '[data-slot="data-flow-edge"]:not([data-lit])'
      : '[data-slot="data-flow-edge"]',
  )) {
    path.style.strokeWidth = String(FLOW_EDGE_DEFAULTS.strokeWidth);
  }
  for (const path of stage.querySelectorAll<SVGPathElement>(
    '.react-flow__edge.selected [data-slot="data-flow-edge"]',
  )) {
    const kind = path.dataset.kind as keyof typeof KIND_STROKE | undefined;
    path.style.stroke = KIND_STROKE[kind ?? "data"] ?? KIND_STROKE.data;
  }
  for (const badge of stage.querySelectorAll(
    '[data-slot="edge-label-cluster"] .border-ring',
  )) {
    badge.classList.replace("border-ring", "border-flow-group-border");
  }
  for (const element of stage.querySelectorAll(".selected"))
    element.classList.remove("selected");
}

/**
 * `whole` itself, or for a sheet export its slice: the drawn top on sheet 0 and the drawn bottom
 * on the last sheet, the layout's own break lines between (flow units equal layout units).
 */
function sheetBox(whole: Box, options: PictureOptions): Box {
  const sheet = options.sheet;
  const geometry = sheet?.layout.sheets[sheet.index];
  if (!sheet || !geometry) return whole;
  const top = sheet.index === 0 ? whole.y : geometry.top;
  const bottom =
    sheet.index === sheet.layout.sheets.length - 1
      ? whole.y + whole.height
      : geometry.bottom;
  return { x: whole.x, width: whole.width, y: top, height: bottom - top };
}

/**
 * The headers of the participants alive at the top of continuation sheet `index`, repeated in its
 * header band. A header is cloned from the participant's own node (same card, same look) and
 * placed at the layout's header box; one created later or already destroyed is not repeated.
 */
function repeatHeaders(
  stage: HTMLElement,
  layout: SequenceLayout,
  index: number,
) {
  const sheet = layout.sheets[index];
  const viewport = stage.querySelector<HTMLElement>(".react-flow__viewport");
  if (!sheet || !viewport || sheet.headerHeight <= 0) return;
  const band = document.createElement("div");
  band.setAttribute("data-slot", "seq-repeated-headers");
  Object.assign(band.style, {
    position: "absolute",
    left: "0",
    top: "0",
    zIndex: "6",
  });
  for (const p of layout.participants) {
    const alive =
      p.lifelineTop <= sheet.top + 1 &&
      (p.destroyY === undefined || p.destroyY > sheet.top);
    if (!alive) continue;
    const card = stage.querySelector<HTMLElement>(
      `.react-flow__node[data-id="${CSS.escape(p.id)}"] [data-slot="seq-participant-header"]`,
    );
    if (!card) continue;
    const copy = card.cloneNode(true) as HTMLElement;
    copy.setAttribute("data-repeated-header", p.id);
    Object.assign(copy.style, {
      position: "absolute",
      left: `${p.header.x}px`,
      top: `${sheet.top + Math.round((sheet.headerHeight - p.header.height) / 2)}px`,
      width: `${p.header.width}px`,
      height: `${p.header.height}px`,
    });
    band.append(copy);
  }
  viewport.append(band);
}

/** A clone of the canvas, sized to the picture, with only the picture left in it. */
function stageOf(flow: HTMLElement, whole: Box, options: PictureOptions) {
  const crop = options.crop;
  // Owner report 2026-10-19: the dots fade out around the drawing as on the canvas, so a whole
  // picture with dots keeps room around it for the fade to end.
  const fade =
    options.dots && !crop && !options.sheet
      ? Math.max(0, Math.ceil(ORGANIC_FADE_END) - PADDING)
      : 0;
  const box = grown(crop ?? sheetBox(whole, options), fade);
  const stage = flow.cloneNode(true) as HTMLElement;
  // DG-138: a cropped picture is a region of the drawing, without the panels. DG-177: a
  // document reference may leave either panel out.
  const panels = crop
    ? []
    : [
        ...(options.titleBlock === false ? [] : [TITLE_PANEL]),
        ...(options.legend === false ? [] : [LEGEND_PANEL]),
      ];
  const shown = panels.join(", ");
  for (const panel of shown
    ? (canvasChrome(flow)?.querySelectorAll(shown) ?? [])
    : [])
    stage.append(panel.cloneNode(true));
  const kept = shown
    ? `.react-flow__renderer, ${shown}`
    : ".react-flow__renderer";
  for (const child of [...stage.children]) {
    if (!child.matches(kept)) child.remove();
  }
  for (const element of stage.querySelectorAll(LEFT_OUT)) element.remove();
  for (const name of options.keepViewState ? [] : VIEW_STATE_ATTRIBUTES) {
    for (const element of stage.querySelectorAll(`[${name}]`))
      element.removeAttribute(name);
  }
  unselect(stage, options.keepViewState);
  // DG-183: a drawing's motion restarts in the copy; the picture shows its rest state, as print.
  stillIllustrations(stage);
  // DG-243: a picture has no beam; after the resting look, a flow that moves draws in the accent.
  stillFlows(stage);

  // The title block sits above the diagram, the legend below it: neither covers a node.
  const none: PanelExtent = { width: 0, reach: 0, boxWidth: 0 };
  const title = panels.includes(TITLE_PANEL)
    ? panelExtent(
        flow,
        TITLE_PANEL,
        '[data-slot="diagram-title-header"]',
        TITLE_MAX_WIDTH,
      )
    : none;
  // Laid out at the width measured for it, not the pane's cap (`max-w-[calc(100%-…)]`).
  const titlePanel = stage.querySelector<HTMLElement>(
    '[data-slot="diagram-title"]',
  );
  if (titlePanel) {
    Object.assign(titlePanel.style, {
      maxWidth: `${title.boxWidth}px`,
      width: "max-content",
      height: "auto",
    });
    titlePanel.removeAttribute("data-expanded");
    const card = titlePanel.querySelector<HTMLElement>(
      '[data-slot="diagram-title-card"]',
    );
    if (card)
      Object.assign(card.style, {
        flex: "none",
        height: "auto",
        backgroundColor: "transparent",
        boxShadow: "none",
        borderRadius: "0",
      });
  }
  const legend = panels.includes(LEGEND_PANEL)
    ? panelExtent(flow, LEGEND_PANEL)
    : none;
  const above = (crop ? 0 : title.reach) + PADDING;
  const below = (crop ? 0 : legend.reach) + PADDING;
  const fitted = Math.ceil(
    crop
      ? box.width + 2 * PADDING
      : Math.max(box.width + 2 * PADDING, title.width, legend.width),
  );
  const fittedHeight = Math.ceil(above + box.height + below);
  // DG-91 D3: a kind with a sheet ratio grows the picture to it; architecture has none, so
  // `width`, `height` and both offsets are exactly what they were. A crop keeps its own shape,
  // and so does a picture fitted to a slide region (DG-464, `sheetRatio: false`).
  const { width, height, dy } =
    crop || options.sheetRatio === false
      ? { width: fitted, height: fittedHeight, dy: 0 }
      : fitToSheet(
          fitted,
          fittedHeight,
          KIND_SHEETS[options.kind ?? "architecture"].aspect,
        );

  const viewport = stage.querySelector<HTMLElement>(".react-flow__viewport");
  if (options.sheet) {
    const { index, layout } = options.sheet;
    // The slice above and below the sheet is cut off, so it never shows under the title block
    // or the legend.
    const renderer = stage.querySelector<HTMLElement>(".react-flow__renderer");
    if (renderer) renderer.style.clipPath = `inset(${above}px 0 ${below}px 0)`;
    repeatHeaders(stage, layout, index);
    // The SHEET cell of the title block: the `dd` after the `dt` that reads "Sheet" (no marker
    // attribute, so an architecture picture stays byte-identical).
    const cell = [
      ...stage.querySelectorAll('[data-slot="diagram-title-cells"] dt'),
    ].find((dt) => dt.textContent?.trim() === "Sheet")?.nextElementSibling;
    // In a story the cell already reads the step (`at / of`); a sheet number would lie.
    if (cell && storyStore.get().index === null)
      cell.textContent = `${index + 1} / ${layout.sheets.length}`;
  }
  // Review-wave3 (player): whole pixels. `drawnBox` reads the box at the live zoom, so it
  // carries a sub-pixel error that changes with the zoom; unrounded, the picture shifted by a
  // fraction of a pixel and re-antialiased (30 pixels differed after a walk-through re-fit,
  // 701 after one "Zoom in"). Rounded, the same diagram gives the same picture at any zoom.
  const origin = {
    x: Math.round((width - box.width) / 2 - box.x),
    y: Math.round(above - box.y) + dy,
  };
  if (viewport)
    viewport.style.transform = `translate(${origin.x}px, ${origin.y}px) scale(1)`;
  const canvas = flow.closest('[data-slot="canvas-shell"]');
  Object.assign(stage.style, {
    position: "fixed",
    left: "0",
    top: "0",
    width: `${width}px`,
    height: `${height}px`,
    zIndex: "-1",
    pointerEvents: "none",
    backgroundColor:
      options.transparent || !canvas
        ? "transparent"
        : getComputedStyle(canvas).backgroundColor,
  });
  if (options.dots) stage.prepend(dotLayer(flow, origin));
  return { stage, width, height };
}

/** `box` with `by` more on every side. */
function grown(box: Box, by: number): Box {
  if (!by) return box;
  return {
    x: box.x - by,
    y: box.y - by,
    width: box.width + 2 * by,
    height: box.height + 2 * by,
  };
}

/** The drawn boxes, in flow units, read from the live canvas (a node's own translate). */
function drawnRects(flow: HTMLElement): HaloRect[] {
  const rects: HaloRect[] = [];
  for (const node of flow.querySelectorAll<HTMLElement>(".react-flow__node")) {
    const { offsetWidth: width, offsetHeight: height } = node;
    if (!width || !height) continue;
    const at = new DOMMatrixReadOnly(getComputedStyle(node).transform);
    rects.push({ x: at.m41, y: at.m42, width, height });
  }
  return rects;
}

/**
 * DG-177: the `DotGround` grid (gap 16, dot size 1.6) in its ink, the text colour at 40%
 * (`.dot-ground` in index.css), so it reads on either ground. Owner report 2026-10-19: like the
 * canvas's paper it fades out around the boxes, the fade wandering (`organic-halo.ts`, the same
 * mask in flow units); it filled the whole picture before. `origin` is where the flow's 0,0
 * lands in the picture. The layer is the stage's first child, under the drawing.
 */
function dotLayer(flow: HTMLElement, origin: { x: number; y: number }) {
  const ink = `color-mix(in oklab, ${getComputedStyle(flow).color} 40%, transparent)`;
  const layer = document.createElement("div");
  layer.dataset.slot = "picture-dots";
  Object.assign(layer.style, {
    position: "absolute",
    inset: "0",
    backgroundImage: `radial-gradient(circle, ${ink} 0.8px, transparent 0.8px)`,
    backgroundSize: "16px 16px",
    backgroundPosition: `${origin.x - 8}px ${origin.y - 8}px`,
  });
  const rects = drawnRects(flow);
  const plan = organicPlan(rects);
  const mask = plan ? organicMaskUrl(rects, plan) : null;
  if (plan && mask)
    Object.assign(layer.style, {
      maskImage: `url(${mask})`,
      maskRepeat: "no-repeat",
      maskPosition: `${origin.x + plan.x}px ${origin.y + plan.y}px`,
      maskSize: `${plan.width * plan.unit}px ${plan.height * plan.unit}px`,
    });
  return layer;
}

// ── The picture ──────────────────────────────────────────────────────────────

/**
 * The live canvas (or `options.canvas`) as a standalone SVG. Throws when there is nothing drawn.
 * `title`: the picture's accessible name (the diagram's `title:`).
 */
export function pictureOfCanvas(
  title: string | undefined,
  options: PictureOptions = {},
): Promise<Picture> {
  return pictureOfStage(title, async () => {
    const given = options.canvas;
    if (!given) await canvasDrawn();
    const flow = given
      ? given.matches(".react-flow")
        ? given
        : given.querySelector<HTMLElement>(".react-flow")
      : liveCanvas();
    const box = flow ? drawnBox(flow) : null;
    if ((!given && lensStore.get().animating) || !flow || !box)
      throw new Error("There is no settled diagram on the canvas to export.");
    return { ...stageOf(flow, box, options), beside: flow };
  });
}
