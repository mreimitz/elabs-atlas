---
type: "Roadmap Item"
title: "Export: PNG, SVG, vector clipboard — slide-ready framing with legend and title"
description: "Export: PNG, SVG, vector clipboard — slide-ready framing with legend and title"
tags: ["roadmap","DG-17","P0"]
timestamp: "2026-10-03T00:00:00Z"
status: "done"
priority: "P0"
effort: "M (2 days)"
depends_on: ["DG-13","DG-14"]
source: "apps/diagram/planning/Roadmap/plans/2026-09-26-plan-v1.md §2 D9, §10; docs/review/2026-09-26-research.md §3 (export recipe)"
---


# DG-17 Export

Read `docs/verified-apis.md` → **Wave 3 (DG-14 … DG-18)**, **flow**, **ui** and **Browser checks**, then DG-14's item (Design "Wave-3 seams") and DG-08's findings (the title and legend panels). DG-14 must be merged first: this item fills DG-14's Export slots in `top-bar.tsx` and toasts through DG-14's `<Toaster />`. It runs in parallel with DG-15, DG-16 and DG-18 (the report's parallel-safety plan); `top-bar.tsx` is its only shared file, and it replaces only its own slot lines. **`depends_on` gains DG-14** (the original listed DG-13 only).

Every code block below is copied from branch `diagram/harden3-w3-dg17` (commit 34b07fd6: DG-14's code de5a482d plus this item). `git diff de5a482d diagram/harden3-w3-dg17 -- apps/diagram` is exactly steps 1–3 and step 5. It typechecked, linted, passed Prettier and the audit on its own; step 4's checks were driven on the merged DG-14…18 tree. **Type the files in exactly as given** (or cherry-pick the branch's commits after `de5a482d` onto `diagram/integrate` once DG-14 is merged, then run every Check). Do not redesign. **Do not add `html-to-image`** (Design).

## Finding

- **The research recipe is too slow here.** `html-to-image@1.11.11` (`toSvg`/`toPng` on `.react-flow`) copies every computed property of every element; Chromium lists 2,463 per element, 1,991 of them the token layer's custom properties. One export of the lakehouse canvas took 4,568 ms and made an 80,425,410-character SVG data URL (findings §1). It was tried in the scratch tree and not added.
- **Bounds.** flow does not re-export `getNodesBounds`/`getViewportForBounds`, and they are not needed: the menu sits outside `ReactFlowProvider`, and node bounds miss edge labels. The drawn elements' rectangles, converted with the viewport's transform, give the box (findings §6).
- **Panels.** The title block (`[data-slot="diagram-title"]`) and legend (`[data-slot="diagram-legend"]`) are React Flow `Panel`s outside `.react-flow__viewport` (DG-08); the minimap, zoom controls and DG-12's status line are panels too and are not picture (wave-1 carry-forward).
- **No export API in flow** (findings §2): `CanvasShell` (`packages/flow/src/canvas-shell/canvas-shell.tsx:25`) is found by `[data-slot="canvas-shell"] .react-flow`, and React Flow's class names say what to leave out.
- **Selection is painted from React props** (findings §3): flow `FlowNodeCard`'s `ring-2 ring-ring`, flow `FlowEdgePath`'s inline selected stroke from `FLOW_EDGE_DEFAULTS` (`packages/flow/src/flow-edge-path/flow-edge-defaults.ts:31`: `strokeWidth` 1.5, `selectedStroke` `var(--ring)`, `selectedWidthIncrease` 1.5), and the app's `KIND_STROKE` (`edges/edge-style.ts:65`). A DOM clone carries them.
- **Charts' exporter** (RM-042, `packages/charts/src/chart-frame/`) resolves tokens by drawing the live SVG; its font embedder (`export-fonts.ts:182`) and XML sanitiser (`export-layer.tsx:343`) are internal, and the app does not depend on charts (findings §4).
- **SVG as HTML.** A canvas of HTML nodes becomes an SVG only through `<foreignObject>`. Browsers draw it; Figma, PowerPoint, Keynote and Illustrator do not (their documented limits, findings §5). A vector clipboard (`ClipboardItem` `image/svg+xml`) would paste that same blank picture.
- **ui.** `DropdownMenuSub` (`dropdown-menu.tsx:10`), `DropdownMenuSubTrigger` (L13; it does not size an icon, findings §9), `DropdownMenuSubContent` (L34), `DropdownMenuCheckboxItem` (L81); `toast` (`sonner.tsx:103`, `toast.loading` / `success` / `error` with an `id`).

## Design (binding)

- **No new dependency.** `io/export.ts` stages a clone of the live canvas next to it for one task and writes each element's computed style inline **only where it differs from the browser default for that tag** (read once per tag in an empty sandbox frame; inherited properties compared with the parent). Images and the web fonts the picture uses become `data:` URLs; the result is wrapped in an SVG `<foreignObject>`; PNG draws that SVG on a canvas. — 65–94 ms and a 323,505-character SVG on the lakehouse (step 4), against 4.6 s and 80 MB; brief rule 3 allows `html-to-image` but it fails the bar.
- **The picture** is the whole diagram at zoom 1 (not the canvas's view), with the title block above and the legend below, `PADDING = 32` CSS px round it and between the parts. — Carry-forward: bounds include the title and legend, exclude the minimap and controls.
- **Left out** (`LEFT_OUT`): selection boxes, node toolbars, resize and connection handles, the wide edge hit areas, the status line under the title (findings §10), and anything marked `data-diagram-export="exclude"`. **View state is reset**: the selection ring and selected-edge stroke (`unselect`), and `data-dimmed` (`VIEW_STATE_ATTRIBUTES`). — DG-18 marks its overlays `exclude` and dims with `data-dimmed`: this attribute contract is how the two items stay independent.
- **Export during a walk-through exports the resting picture** (no dimming, no lit flow). — Open question 8 in the hardening report (recommendation: a slide wants the whole diagram).
- **Formats.** PNG 1×, 2× or 3× (the pixel ratio is lowered when a side would pass `MAX_CANVAS_SIDE = 16_384`); SVG; Copy as PNG at 2×. "Transparent background" is a checkbox item that keeps the menu open and applies to all three. — Plan §10; a 16:9 slide at 1920 wide is covered by 2×.
- **SVG is `foreignObject` only**, with the toast detail "Opens in any browser; slide tools draw it blank, so use PNG for slides." — Open question 1 (recommendation: ship it; a true vector SVG needs the flow export API of findings §2 and §5).
- **No Copy as SVG.** — Open question 2 (recommendation: drop plan §10's vector clipboard for now; it would paste the same blank picture into slide tools).
- **No theme option**: the picture uses the current theme; switch themes to export another. — Rendering another theme needs a second live canvas; the theme switch is one click.
- **Feedback.** One toast per export: "Exporting…" (`toast.loading`), then "Saved <file>" with "W × H px", "Picture copied", or "Could not export the diagram" with the reason. Copy as PNG builds its `ClipboardItem` inside the click with a promise for the blob (Safari's gesture rule) and is disabled where `ClipboardItem` is missing. — Item change 2.
- **File names** from the title slug (`lakehouse-on-aws-with-databricks-and-snowflake.png`), `diagram.png` without a title.
- **Top bar (DG-14 slots).** The wide bar shows an "Export" menu button (disabled while nothing is drawn); the compact bar has an "Export" submenu in "Diagram options" (text only: the sub-trigger does not size an icon, findings §9). `TOP_BAR_LABELS.export` goes.
- **DG-12's rules.** No node writer, no fit (the picture is measured, the canvas never moves); `deleteKeyCode` untouched.

## Steps

### 1. `src/io/export.ts` (new)

```ts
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
 * How: a clone of the canvas is laid out for a moment next to the live one, at the
 * picture's size. Each element's computed style is written inline, but only where it
 * differs from the browser default; the ~2,000 token custom properties never are. Images
 * and the web fonts the picture uses become `data:` URLs, and the result is wrapped in an
 * SVG `<foreignObject>`. PNG draws that SVG onto a canvas.
 *
 * Not `html-to-image` (the recipe in the research): it copies every computed property,
 * custom properties included, onto every element. On the lakehouse example that took
 * 4.6 s and made an 80 MB SVG. docs/findings/DG-17-export.md.
 */
import { FLOW_EDGE_DEFAULTS } from "@elabs-ai/components-flow";
import { KIND_STROKE } from "../edges/edge-style";

/** PNG pixels per CSS pixel. */
export type PictureScale = 1 | 2 | 3;

export interface PictureOptions {
  /** Leave the canvas colour out: only the diagram and its panels are painted. */
  transparent?: boolean;
}

/** A standalone SVG document and its size in CSS pixels. */
export interface Picture {
  svg: string;
  width: number;
  height: number;
}

const SVG_NS = "http://www.w3.org/2000/svg";
const XHTML_NS = "http://www.w3.org/1999/xhtml";

/** Room around the diagram, and between the diagram and a panel (CSS px at zoom 1). */
const PADDING = 32;

/** The largest canvas side every engine draws (html-to-image uses the same limit). */
const MAX_CANVAS_SIDE = 16_384;

/** What the diagram's box is measured from: nodes, edge lines and edge labels. */
const DRAWN = ".react-flow__node, .react-flow__edge-path, .react-flow__edgelabel-renderer > *";

/** The two panels that are part of the picture (DG-08). */
const PICTURE_PANELS = '[data-slot="diagram-title"], [data-slot="diagram-legend"]';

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

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The canvas the app shows (not a gallery's).
 * P4: library gap — CanvasShell has no export API, so the exporter finds the canvas and its
 * parts by class name (docs/findings/DG-17-export.md §2).
 */
function liveCanvas(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-slot="canvas-shell"] .react-flow');
}

/** The drawn diagram's box in flow units (zoom 1), read from the live canvas. */
function drawnBox(flow: HTMLElement): Box | null {
  const viewport = flow.querySelector<HTMLElement>(".react-flow__viewport");
  if (!viewport) return null;
  const { a: zoom, e: panX, f: panY } = new DOMMatrixReadOnly(getComputedStyle(viewport).transform);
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
 * A picture panel on the live canvas: its width with both margins, and how far it reaches
 * in from its edge of the canvas (its margin there plus its height). With `part`, only that
 * child counts: the title panel also holds the status line, which is not picture.
 */
function panelExtent(
  flow: HTMLElement,
  selector: string,
  part?: string,
): { width: number; reach: number } {
  const panel = flow.querySelector<HTMLElement>(selector);
  const box = part ? panel?.querySelector<HTMLElement>(part) : panel;
  if (!panel || !box) return { width: 0, reach: 0 };
  const style = getComputedStyle(panel);
  const px = (value: string) => Number.parseFloat(value) || 0;
  const edge = panel.classList.contains("top") ? style.marginTop : style.marginBottom;
  return {
    width: box.offsetWidth + px(style.marginLeft) + px(style.marginRight),
    reach: box.offsetHeight + px(edge),
  };
}

/**
 * Selection is painted from React props (flow `FlowNodeCard`'s ring classes,
 * `FlowEdgePath`'s inline stroke, the label cluster's border), so the clone carries it.
 * Put the resting look back. Every flow gets its resting width: a selected flow and the
 * current step of DG-18's walk-through are drawn wider.
 * P4: library gap — docs/findings/DG-17-export.md.
 */
function unselect(stage: HTMLElement) {
  for (const card of stage.querySelectorAll(".react-flow__node.selected > *")) {
    card.classList.remove("ring-2", "ring-ring");
  }
  for (const path of stage.querySelectorAll<SVGPathElement>('[data-slot="data-flow-edge"]')) {
    path.style.strokeWidth = String(FLOW_EDGE_DEFAULTS.strokeWidth);
  }
  for (const path of stage.querySelectorAll<SVGPathElement>(
    '.react-flow__edge.selected [data-slot="data-flow-edge"]',
  )) {
    const kind = path.dataset.kind as keyof typeof KIND_STROKE | undefined;
    path.style.stroke = KIND_STROKE[kind ?? "data"] ?? KIND_STROKE.data;
  }
  for (const badge of stage.querySelectorAll('[data-slot="edge-label-cluster"] .border-ring')) {
    badge.classList.replace("border-ring", "border-flow-group-border");
  }
  for (const element of stage.querySelectorAll(".selected")) element.classList.remove("selected");
}

/** A clone of the canvas, sized to the picture, with only the picture left in it. */
function stageOf(flow: HTMLElement, box: Box, options: PictureOptions) {
  const stage = flow.cloneNode(true) as HTMLElement;
  for (const child of [...stage.children]) {
    if (!child.matches(`.react-flow__renderer, ${PICTURE_PANELS}`)) child.remove();
  }
  for (const element of stage.querySelectorAll(LEFT_OUT)) element.remove();
  for (const name of VIEW_STATE_ATTRIBUTES) {
    for (const element of stage.querySelectorAll(`[${name}]`)) element.removeAttribute(name);
  }
  unselect(stage);

  // The title block sits above the diagram, the legend below it: neither covers a node.
  const title = panelExtent(
    flow,
    '[data-slot="diagram-title"]',
    '[data-slot="diagram-title-card"]',
  );
  const legend = panelExtent(flow, '[data-slot="diagram-legend"]');
  const above = title.reach + PADDING;
  const below = legend.reach + PADDING;
  const width = Math.ceil(Math.max(box.width + 2 * PADDING, title.width, legend.width));
  const height = Math.ceil(above + box.height + below);

  const viewport = stage.querySelector<HTMLElement>(".react-flow__viewport");
  if (viewport) {
    const x = (width - box.width) / 2 - box.x;
    viewport.style.transform = `translate(${x}px, ${above - box.y}px) scale(1)`;
  }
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
      options.transparent || !canvas ? "transparent" : getComputedStyle(canvas).backgroundColor,
  });
  return { stage, width, height };
}

// ── Inline styles ────────────────────────────────────────────────────────────

/**
 * Longhands the picture never needs: behaviour (cursor, transitions…), `d` (the path's own
 * attribute), and the logical twins of physical properties (Chrome lists both).
 */
const SKIPPED = new Set([
  "d",
  "cursor",
  "pointer-events",
  "user-select",
  "touch-action",
  "caret-color",
  "-webkit-locale",
  "-webkit-tap-highlight-color",
  "text-size-adjust",
]);
const SKIPPED_PATTERN =
  /^(--|transition|animation|will-change|-webkit-user|scroll-|overscroll)|(^|-)(block|inline)(-|$)|^border-(start|end)-(start|end)-radius$/;

/** Colours whose initial value is `currentcolor`: written only where they differ from `color`. */
const CURRENT_COLOR = new Set([
  "outline-color",
  "column-rule-color",
  "text-decoration-color",
  "text-emphasis-color",
  "-webkit-text-fill-color",
  "-webkit-text-stroke-color",
  "row-rule-color",
]);

/**
 * Each line (border side, outline, column rule): its width, its style, then its other parts.
 * A line with no width or no style paints nothing, so none of its parts is written;
 * otherwise its width and style always are: a style written without its width would read
 * as `medium`.
 */
const LINES = [
  ["border-top-width", "border-top-style", "border-top-color"],
  ["border-right-width", "border-right-style", "border-right-color"],
  ["border-bottom-width", "border-bottom-style", "border-bottom-color"],
  ["border-left-width", "border-left-style", "border-left-color"],
  ["outline-width", "outline-style", "outline-color", "outline-offset"],
  ["column-rule-width", "column-rule-style", "column-rule-color"],
] as const;
type Line = readonly [width: string, style: string];
const LINE_OF = new Map<string, Line>(
  LINES.flatMap(([width, style, ...parts]) =>
    [width, style, ...parts].map((part): [string, Line] => [part, [width, style]]),
  ),
);
const paints = (computed: Styles, [width, style]: Line) =>
  computed.get(width) !== "0px" && !["none", "hidden"].includes(computed.get(style) ?? "none");

/** Inherited properties: written only where they differ from the parent's value. */
const INHERITED = new Set([
  "color",
  "direction",
  "fill",
  "fill-opacity",
  "fill-rule",
  "font-family",
  "font-feature-settings",
  "font-kerning",
  "font-optical-sizing",
  "font-size",
  "font-stretch",
  "font-style",
  "font-variant",
  "font-variation-settings",
  "font-weight",
  "letter-spacing",
  "line-height",
  "stroke",
  "stroke-dasharray",
  "stroke-dashoffset",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-miterlimit",
  "stroke-opacity",
  "stroke-width",
  "text-align",
  "text-anchor",
  "text-indent",
  "text-rendering",
  "text-shadow",
  "text-transform",
  "visibility",
  "white-space",
  "white-space-collapse",
  "word-break",
  "word-spacing",
  "overflow-wrap",
  "-webkit-font-smoothing",
  "color-scheme",
  "tab-size",
]);

/** Elements the browser gives their own font and colour instead of the parent's. */
const FORM_CONTROLS = new Set(["button", "input", "select", "textarea"]);

type Styles = Map<string, string>;

const transformed = (computed: Styles) =>
  ["transform", "rotate", "scale", "translate"].some((name) => computed.get(name) !== "none");

/** An empty document the browser's default styles are read in. */
async function openSandbox(): Promise<HTMLIFrameElement> {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  Object.assign(frame.style, { position: "fixed", width: "0", height: "0", border: "0" });
  frame.srcdoc = "<!DOCTYPE html><html><head></head><body></body></html>";
  const loaded = new Promise((resolve) => frame.addEventListener("load", resolve, { once: true }));
  document.body.append(frame);
  await loaded;
  return frame;
}

/** Reads computed styles against the browser defaults. */
function styleReader(sandbox: HTMLIFrameElement) {
  const win = sandbox.contentWindow!;
  const doc = sandbox.contentDocument!;
  const defaults = new Map<string, Styles>();
  const read = (style: CSSStyleDeclaration, names: readonly string[]): Styles =>
    new Map(names.map((name) => [name, style.getPropertyValue(name)]));
  const probeStyle = win.getComputedStyle(doc.body);
  const names = [...probeStyle].filter((name) => !SKIPPED.has(name) && !SKIPPED_PATTERN.test(name));

  function defaultsOf(namespace: string | null, tag: string): Styles {
    const key = `${namespace}|${tag}`;
    let styles = defaults.get(key);
    if (!styles) {
      const probe = doc.createElementNS(namespace, tag);
      const host =
        namespace === SVG_NS && tag !== "svg" ? doc.createElementNS(SVG_NS, "svg") : null;
      if (host) host.append(probe);
      doc.body.append(host ?? probe);
      styles = read(win.getComputedStyle(probe), names);
      (host ?? probe).remove();
      defaults.set(key, styles);
    }
    return styles;
  }

  /** The declarations `element` (or its pseudo-element) needs, as CSS text. */
  function declarations(
    computed: Styles,
    base: Styles,
    parent: Styles | undefined,
  ): string | undefined {
    const out: string[] = [];
    const color = computed.get("color");
    for (const [name, value] of computed) {
      const line = LINE_OF.get(name);
      if (line) {
        if (!paints(computed, line)) {
          // A `<button>` draws a border by default: say it has none.
          if (name === line[1] && paints(base, line)) out.push(`${name}:none`);
          continue;
        }
        if (line.includes(name)) {
          out.push(`${name}:${value}`);
          continue;
        }
      }
      if (name.endsWith("-color") && value === color && (line || CURRENT_COLOR.has(name))) continue;
      if (name === "transform-origin" && !transformed(computed)) continue;
      if (name === "perspective-origin" && computed.get("perspective") === "none") continue;
      if (value === base.get(name)) continue;
      if (parent && INHERITED.has(name) && parent.get(name) === value) continue;
      out.push(`${name}:${value}`);
    }
    return out.length ? out.join(";") : undefined;
  }

  return { names, defaultsOf, declarations, read };
}

interface Inlined {
  element: Element;
  style?: string;
  pseudo?: string;
}

/**
 * The picture draws text a hair wider or narrower than the page does, while every width in
 * it is fixed at its live value. A title sized to fit its text exactly would then wrap and
 * lose its second line, or end in "…" (seen with Source Sans 3 in org-light). So text that
 * sits on one line on the page stays on one line, and text the page shows whole may spill
 * a pixel past its box rather than be cut.
 */
function keepOneLine(element: Element, computed: Styles): string | undefined {
  if (element.namespaceURI !== XHTML_NS || element.childElementCount > 0) return undefined;
  if (!element.textContent?.trim()) return undefined;
  const range = document.createRange();
  range.selectNodeContents(element);
  const lines = new Set([...range.getClientRects()].map((rect) => Math.round(rect.top)));
  if (lines.size !== 1) return undefined;
  const out: string[] = [];
  if (computed.get("text-wrap-mode") === "wrap") out.push("text-wrap-mode:nowrap");
  if (computed.get("overflow-x") !== "visible" && element.scrollWidth <= element.clientWidth) {
    // `hidden` also let a flex item shrink below its text; keep that, or the item would
    // push its siblings (a zone header's owner badge) onto a clipped second row.
    out.push("overflow:visible;min-width:0;min-height:0");
  }
  return out.length ? out.join(";") : undefined;
}

/**
 * Every element's style as inline declarations, read while `stage` is laid out. Elements
 * that are not displayed are dropped. Pseudo-elements become rules in `pseudoCss`.
 */
function inlineStyles(stage: HTMLElement, reader: ReturnType<typeof styleReader>) {
  const inlined: Inlined[] = [];
  const hidden: Element[] = [];
  const pseudoRules: string[] = [];
  const span = reader.defaultsOf(XHTML_NS, "span");

  const walk = (element: Element, parent: Styles | undefined) => {
    const live = getComputedStyle(element);
    if (live.display === "none") {
      hidden.push(element);
      return;
    }
    const computed = reader.read(live, reader.names);
    const entry: Inlined = {
      element,
      style: reader.declarations(
        computed,
        reader.defaultsOf(element.namespaceURI, element.localName),
        // A form control does not inherit its text style, so it writes all of it.
        FORM_CONTROLS.has(element.localName) ? undefined : parent,
      ),
    };
    const oneLine = keepOneLine(element, computed);
    if (oneLine) entry.style = entry.style ? `${entry.style};${oneLine}` : oneLine;
    for (const which of ["::before", "::after"] as const) {
      const pseudo = getComputedStyle(element, which);
      if (pseudo.content === "none" || pseudo.content === "normal") continue;
      const body = reader.declarations(reader.read(pseudo, reader.names), span, computed);
      const id = `p${pseudoRules.length}`;
      entry.pseudo = entry.pseudo ? `${entry.pseudo} ${id}` : id;
      pseudoRules.push(`[data-picture~="${id}"]${which}{content:${pseudo.content};${body ?? ""}}`);
    }
    inlined.push(entry);
    for (const child of element.children) walk(child, computed);
  };
  walk(stage, undefined);

  // Write only after every read: a write would make the next read lay the page out again.
  for (const element of hidden) element.remove();
  for (const { element, style, pseudo } of inlined) {
    element.removeAttribute("class");
    if (style) element.setAttribute("style", style);
    else element.removeAttribute("style");
    if (pseudo) element.setAttribute("data-picture", pseudo);
  }
  return pseudoRules.join("\n");
}

// ── Images and fonts ─────────────────────────────────────────────────────────

/** One fetch per URL per page. */
const dataUrls = new Map<string, Promise<string | undefined>>();

function dataUrlOf(url: string): Promise<string | undefined> {
  let pending = dataUrls.get(url);
  if (!pending) {
    pending = fetch(url)
      .then((response) => (response.ok ? response.blob() : undefined))
      .then(
        (blob) =>
          blob &&
          new Promise<string | undefined>((resolve) => {
            const reader = new FileReader();
            reader.onload = () =>
              resolve(typeof reader.result === "string" ? reader.result : undefined);
            reader.onerror = () => resolve(undefined);
            reader.readAsDataURL(blob);
          }),
      )
      .catch(() => undefined);
    dataUrls.set(url, pending);
    // A failed fetch may work next time (a dev server restarting).
    void pending.then((value) => {
      if (value === undefined) dataUrls.delete(url);
    });
  }
  return pending;
}

/** Every `<img>` carries its picture: an SVG image cannot load anything itself. */
async function embedImages(stage: HTMLElement) {
  await Promise.all(
    [...stage.querySelectorAll("img")].map(async (image) => {
      image.removeAttribute("srcset");
      image.removeAttribute("loading");
      const src = image.getAttribute("src");
      if (!src || src.startsWith("data:")) return;
      const data = await dataUrlOf(new URL(src, document.baseURI).href);
      if (data) image.setAttribute("src", data);
    }),
  );
}

const unquote = (family: string) =>
  family
    .trim()
    .replace(/^(["'])(.*)\1$/, "$2")
    .toLowerCase();

/** Every `@font-face` rule the page can read, with the URL its `url()`s resolve against. */
function* fontFaceRules(): Generator<{ rule: CSSFontFaceRule; base: string }> {
  function* visit(
    rules: CSSRuleList,
    base: string,
  ): Generator<{ rule: CSSFontFaceRule; base: string }> {
    for (const rule of rules) {
      if (rule instanceof CSSFontFaceRule) yield { rule, base };
      else if (rule instanceof CSSImportRule && rule.styleSheet) {
        yield* visit(rule.styleSheet.cssRules, rule.styleSheet.href ?? base);
      } else if (rule instanceof CSSGroupingRule) yield* visit(rule.cssRules, base);
    }
  }
  for (const sheet of document.styleSheets) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue; // a cross-origin sheet hides its rules
    }
    yield* visit(rules, sheet.href ?? document.baseURI);
  }
}

/** True when a `unicode-range` covers any of `codePoints` (no descriptor covers all). */
function covers(unicodeRange: string, codePoints: ReadonlySet<number>): boolean {
  if (!unicodeRange.trim()) return true;
  const ranges = unicodeRange.split(",").flatMap((part) => {
    const m = /^\s*u\+([0-9a-f?]{1,6})(?:-([0-9a-f]{1,6}))?\s*$/i.exec(part);
    if (!m) return [];
    const first = m[1]!;
    const from = Number.parseInt(first.replaceAll("?", "0"), 16);
    const to = m[2] ? Number.parseInt(m[2], 16) : Number.parseInt(first.replaceAll("?", "f"), 16);
    return [[from, to] as const];
  });
  for (const cp of codePoints) if (ranges.some(([from, to]) => cp >= from && cp <= to)) return true;
  return false;
}

/**
 * `@font-face` rules, with `data:` sources, for the web fonts the picture draws with: an SVG
 * drawn as an image cannot reach the page's fonts, and a fallback face lays every label
 * out at another width. P4: library gap — charts has the same helper
 * (`chart-frame/export-fonts.ts`) but does not export it. docs/findings/DG-17-export.md.
 */
async function fontCss(stage: HTMLElement): Promise<string> {
  const families = new Set<string>();
  for (const element of [stage, ...stage.querySelectorAll<HTMLElement>("*")]) {
    const family = element.style?.getPropertyValue("font-family");
    if (family) for (const name of family.split(",")) families.add(unquote(name));
  }
  const codePoints = new Set<number>();
  for (const char of stage.textContent ?? "") codePoints.add(char.codePointAt(0)!);
  const seen = new Set<string>();
  const faces: Promise<string | undefined>[] = [];
  for (const { rule, base } of fontFaceRules()) {
    const style = rule.style;
    if (!families.has(unquote(style.getPropertyValue("font-family")))) continue;
    if (/^(italic|oblique)/.test(style.getPropertyValue("font-style").trim())) continue;
    if (!covers(style.getPropertyValue("unicode-range"), codePoints)) continue;
    const m = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)/.exec(style.getPropertyValue("src"));
    const raw = m ? (m[1] ?? m[2] ?? m[3] ?? "").trim() : "";
    if (!raw) continue;
    const url = new URL(raw, base).href;
    if (seen.has(url)) continue;
    seen.add(url);
    const descriptors = [...style]
      .filter((name) => name !== "src")
      .map((name) => `${name}:${style.getPropertyValue(name)}`);
    faces.push(
      dataUrlOf(url).then((data) =>
        data ? `@font-face{${descriptors.join(";")};src:url("${data}")}` : undefined,
      ),
    );
  }
  return (await Promise.all(faces)).filter(Boolean).join("\n");
}

// ── The picture ──────────────────────────────────────────────────────────────

/** Characters XML 1.0 forbids become U+FFFD, so the file always parses (charts does the same). */
const XML_ILLEGAL =
  // eslint-disable-next-line no-control-regex -- matching control characters is the point.
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]|\uD800-\uDBFF (local, uncommitted evidence: `../?![\uDC00-\uDFFF]`)|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/**
 * The live canvas as a standalone SVG. Throws when there is nothing drawn.
 * `title`: the picture's accessible name (the diagram's `title:`).
 */
export async function pictureOfCanvas(
  title: string | undefined,
  options: PictureOptions = {},
): Promise<Picture> {
  const flow = liveCanvas();
  const box = flow ? drawnBox(flow) : null;
  if (!flow || !box) throw new Error("There is no diagram on the canvas to export.");
  const sandbox = await openSandbox();
  let stage: HTMLElement;
  let size: { width: number; height: number };
  let pseudoCss: string;
  try {
    const staged = stageOf(flow, box, options);
    stage = staged.stage;
    size = staged;
    // Laid out next to the live canvas (same ancestors, same tokens) and gone again within
    // this task: it is never painted.
    flow.after(stage);
    try {
      pseudoCss = inlineStyles(stage, styleReader(sandbox));
    } finally {
      stage.remove();
    }
  } finally {
    sandbox.remove();
  }
  // In the picture the stage is the whole page: no offset, no stacking.
  Object.assign(stage.style, { position: "relative", inset: "", zIndex: "" });
  await embedImages(stage);
  const css = [await fontCss(stage), pseudoCss].filter(Boolean).join("\n");

  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("width", String(size.width));
  svg.setAttribute("height", String(size.height));
  svg.setAttribute("viewBox", `0 0 ${size.width} ${size.height}`);
  if (title) {
    svg.setAttribute("role", "img");
    const name = document.createElementNS(SVG_NS, "title");
    name.textContent = title;
    svg.append(name);
  }
  const object = document.createElementNS(SVG_NS, "foreignObject");
  object.setAttribute("width", "100%");
  object.setAttribute("height", "100%");
  const body = document.createElementNS(XHTML_NS, "div");
  if (css) {
    const style = document.createElementNS(XHTML_NS, "style");
    style.textContent = css;
    body.append(style);
  }
  body.append(stage);
  object.append(body);
  svg.append(object);
  return {
    svg: new XMLSerializer().serializeToString(svg).replace(XML_ILLEGAL, "�"),
    width: size.width,
    height: size.height,
  };
}

/** The picture as an SVG file. */
export function svgBlob(picture: Picture): Blob {
  return new Blob([picture.svg], { type: "image/svg+xml" });
}

/**
 * The picture as a PNG at `scale` pixels per CSS pixel, lowered when a side would pass
 * `MAX_CANVAS_SIDE`. Returns the pixel size it drew.
 */
export async function pngBlob(
  picture: Picture,
  scale: PictureScale,
): Promise<{ blob: Blob; width: number; height: number }> {
  const ratio = Math.min(scale, MAX_CANVAS_SIDE / Math.max(picture.width, picture.height));
  const image = new Image();
  await new Promise((resolve, reject) => {
    image.onload = resolve;
    image.onerror = () => reject(new Error("The browser could not draw the picture."));
    // A data URL, not a blob URL: a `<foreignObject>` image from a data URL leaves the
    // canvas readable in Chromium.
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(picture.svg)}`;
  });
  // `load` can come before the embedded fonts are decoded; draw once they are.
  await image.decode().catch(() => undefined);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(picture.width * ratio);
  canvas.height = Math.round(picture.height * ratio);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("The browser could not draw the picture.");
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("The browser could not encode the PNG.");
  return { blob, width: canvas.width, height: canvas.height };
}

/** `Lakehouse on AWS` → `lakehouse-on-aws.png`; no title → `diagram.png`. */
export function pictureFileName(title: string | undefined, extension: "png" | "svg"): string {
  const slug = (title ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");
  return `${slug || "diagram"}.${extension}`;
}

/** Download `blob` as `name`. */
export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  // Revoked on the next task: the download has started from the click.
  setTimeout(() => URL.revokeObjectURL(url));
}
```

**Check:** `pnpm --filter @elabs-ai/diagram typecheck:local 2>&1 | grep -c "error TS"` → `0`; `grep -c "html-to-image" apps/diagram/package.json` → `0`; `grep -c "from \"react\"" apps/diagram/src/io/export.ts` → `0`.

### 2. `src/io/export-menu.tsx` (new)

```tsx
/**
 * DG-17 — the top bar's Export menu: PNG at 1×, 2× or 3×, SVG, and Copy as PNG, with an
 * option to leave the canvas colour out. One toast follows each export from "Exporting…"
 * to its result. The compact top bar shows the same items as a submenu of its options
 * menu (`ExportMenuItems`).
 */
import { useSyncExternalStore } from "react";
import { ChevronDown, Copy, FileCode, ImageDown } from "lucide-react";
import {
  Button,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  toast,
} from "@elabs-ai/components-ui";
import { createStore } from "../state/create-store";
import { diagramStore, useDiagram } from "../state/diagram-store";
import {
  pictureFileName,
  pictureOfCanvas,
  pngBlob,
  saveBlob,
  svgBlob,
  type PictureScale,
} from "./export";

/** The menu's strings, in one place (`conventions/i18n-strings`). */
const EXPORT_LABELS = {
  export: "Export",
  png: (scale: PictureScale) => `PNG ${scale}×`,
  svg: "SVG",
  copyPng: "Copy as PNG",
  transparent: "Transparent background",
  exporting: "Exporting…",
  saved: (name: string) => `Saved ${name}`,
  copied: "Picture copied",
  pixels: (width: number, height: number) => `${width} × ${height} px`,
  svgDetail: "Opens in any browser; slide tools draw it blank, so use PNG for slides.",
  failed: "Could not export the diagram",
} as const;

const SCALES: readonly PictureScale[] = [1, 2, 3];

/** Copy as PNG draws at this scale: sharp on a slide, small enough to paste anywhere. */
const COPY_SCALE: PictureScale = 2;

/** One toast per export: "Exporting…" until `work` settles, then its result. */
async function reported<T>(
  work: Promise<T>,
  success: (result: T) => { message: string; description?: string },
) {
  const id = toast.loading(EXPORT_LABELS.exporting);
  try {
    const { message, description } = success(await work);
    toast.success(message, { id, description });
  } catch (error) {
    toast.error(EXPORT_LABELS.failed, {
      id,
      description: error instanceof Error ? error.message : undefined,
    });
  }
}

/** "Transparent background": one choice for both bars, kept until the page reloads. */
const exportOptions = createStore({ transparent: false });

function useTransparent(): boolean {
  return useSyncExternalStore(exportOptions.subscribe, () => exportOptions.get().transparent);
}

function title() {
  return diagramStore.get().compiled.ast?.title;
}

function picture() {
  return pictureOfCanvas(title(), { transparent: exportOptions.get().transparent });
}

function savePng(scale: PictureScale) {
  const name = pictureFileName(title(), "png");
  const png = picture().then((p) => pngBlob(p, scale));
  void reported(
    png.then((r) => {
      saveBlob(r.blob, name);
      return r;
    }),
    (r) => ({
      message: EXPORT_LABELS.saved(name),
      description: EXPORT_LABELS.pixels(r.width, r.height),
    }),
  );
}

function saveSvg() {
  const name = pictureFileName(title(), "svg");
  void reported(
    picture().then((p) => saveBlob(svgBlob(p), name)),
    () => ({ message: EXPORT_LABELS.saved(name), description: EXPORT_LABELS.svgDetail }),
  );
}

function copyPng() {
  const png = picture().then((p) => pngBlob(p, COPY_SCALE));
  // The item is built now, inside the click, with a promise for its data: Safari
  // accepts a clipboard write only while the gesture is still running.
  const item = new ClipboardItem({ "image/png": png.then((r) => r.blob) });
  void reported(
    navigator.clipboard.write([item]).then(() => png),
    (r) => ({
      message: EXPORT_LABELS.copied,
      description: EXPORT_LABELS.pixels(r.width, r.height),
    }),
  );
}

/** The export items, in the wide bar's menu or the compact bar's submenu. */
function ExportItems() {
  const transparent = useTransparent();
  const canCopy = typeof ClipboardItem !== "undefined" && Boolean(navigator.clipboard?.write);
  return (
    <>
      {SCALES.map((scale) => (
        <DropdownMenuItem key={scale} onSelect={() => savePng(scale)}>
          <ImageDown aria-hidden="true" />
          {EXPORT_LABELS.png(scale)}
        </DropdownMenuItem>
      ))}
      <DropdownMenuItem onSelect={saveSvg}>
        <FileCode aria-hidden="true" />
        {EXPORT_LABELS.svg}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem disabled={!canCopy} onSelect={copyPng}>
        <Copy aria-hidden="true" />
        {EXPORT_LABELS.copyPng}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuCheckboxItem
        checked={transparent}
        onCheckedChange={(checked) => exportOptions.set({ transparent: checked === true })}
        // An option, not an action: the menu stays open.
        onSelect={(event) => event.preventDefault()}
      >
        {EXPORT_LABELS.transparent}
      </DropdownMenuCheckboxItem>
    </>
  );
}

export interface ExportMenuProps {
  /** The compact top bar: nothing here; the items are in its options menu. */
  compact: boolean;
}

export function ExportMenu({ compact }: ExportMenuProps) {
  const drawn = useDiagram((s) => Boolean(s.drawn.graph));
  if (compact) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" disabled={!drawn}>
          {EXPORT_LABELS.export}
          <ChevronDown aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <ExportItems />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The compact top bar's Export submenu, inside its options menu (top-bar.tsx). */
export function ExportMenuItems() {
  const drawn = useDiagram((s) => Boolean(s.drawn.graph));
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuSub>
        {/* P4: library gap — no icon: ui's sub-trigger does not size one
            (docs/findings/DG-17-export.md §9). */}
        <DropdownMenuSubTrigger disabled={!drawn}>{EXPORT_LABELS.export}</DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          <ExportItems />
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    </>
  );
}
```

**Check:** typecheck → `0`.

### 3. `src/shell/top-bar.tsx` (DG-14's slots)

```diff
diff --git a/apps/diagram/src/shell/top-bar.tsx b/apps/diagram/src/shell/top-bar.tsx
--- a/apps/diagram/src/shell/top-bar.tsx
+++ b/apps/diagram/src/shell/top-bar.tsx
@@ -30,7 +30,7 @@ import { useEditorVisibility, type EditorVisibility } from "./editor-visibility"
 
 // DG-16 import slot
 
-// DG-17 import slot
+import { ExportMenu, ExportMenuItems } from "../io/export-menu"; // DG-17
 
 // DG-18 import slot
 
@@ -47,7 +47,6 @@ const TOP_BAR_LABELS = {
   cards: "Cards",
   autoLayout: "Auto layout",
   inspector: "Inspector",
-  export: "Export",
   canvasOnly: "Canvas only",
   options: "Diagram options",
   chars: (count: number) => `${count} chars`,
@@ -182,12 +181,7 @@ export function TopBar() {
         </Button>
       )}
 
-      {/* DG-17 replaces the disabled Export button below with its export menu. */}
-      {compact ? null : (
-        <Button variant="outline" size="sm" disabled>
-          {TOP_BAR_LABELS.export}
-        </Button>
-      )}
+      <ExportMenu compact={compact} />
 
       {/* DG-18 slot: collapse all, expand all, present */}
 
@@ -320,8 +314,7 @@ function DiagramOptionsMenu({
           {TOP_BAR_LABELS.autoLayout}
         </DropdownMenuItem>
 
-        {/* DG-17 replaces the disabled Export item below with its export submenu. */}
-        <DropdownMenuItem disabled>{TOP_BAR_LABELS.export}</DropdownMenuItem>
+        <ExportMenuItems />
 
         {/* DG-18 menu slot: collapse all, expand all, present */}
 
```

**Check:** typecheck → `0` (with DG-15 already merged, also remove the then-unused `DropdownMenuItem,` import: TS6133 at 8:3 — see Notes); `grep -c "TOP_BAR_LABELS.export" apps/diagram/src/shell/top-bar.tsx` → `0`. At 1440×900 an enabled "Export" menu button; its menu lists PNG 1×, PNG 2×, PNG 3×, SVG, Copy as PNG and the "Transparent background" checkbox item. At 1280×720 "Diagram options" has an "Export" submenu with the same items.

### 4. Browser checks — the recorded session

Dev server **restarted after the last file change** (DG-14 step 8); agent-browser at 1440×900; a fresh `open` before each check.

- **17a — the seed's picture** (run during hardening):

  ```js
  (async () => {
    const { pictureOfCanvas, pngBlob } = await import("/src/io/export.ts");
    const title = document.querySelector("h1").textContent;
    let t = performance.now();
    const picture = await pictureOfCanvas(title);
    const svgMs = Math.round(performance.now() - t);
    t = performance.now();
    const png = await pngBlob(picture, 2);
    const pngMs = Math.round(performance.now() - t);
    const doc = new DOMParser().parseFromString(picture.svg, "image/svg+xml");
    const has = (selector) => doc.querySelector(selector) !== null;
    return {
      size: [picture.width, picture.height],
      svgChars: picture.svg.length,
      svgMs,
      png: [png.width, png.height],
      pngMs,
      title: has('[data-slot="diagram-title-card"]'),
      legend: has('[data-slot="diagram-legend"]'),
      nodes: doc.querySelectorAll("[data-id]").length,
      leftOut: ["minimap", "controls"].filter((k) =>
        picture.svg.includes(`react-flow__${k}`),
      ),
      parses: !doc.querySelector("parsererror"),
    };
  })();
  ```

  Expected: `size: [2548, 1148]`, `svgChars: 323505`, `png: [5096, 2296]`, `title: true`, `legend: true`, `nodes: 33` (19 nodes and zones plus 14 edges), `leftOut: []`, `parses: true`; `svgMs` 65–94 and `pngMs` 75–86 over two runs.

- **17b — every example, light and dark** (run during hardening, merged tree): each of the four D13 examples loaded with `diagramActions.loadText`, then `pictureOfCanvas` and `pngBlob(…, 2)` → lakehouse 2548×1148 (PNG 5096×2296), ClickHouse 999×1583 (1998×3166), Analytics Cloud gateway 729×1890 (1458×3780), Analytics Server on-prem 1926×2167 (3852×4334), the same in both themes; each has the title card and the legend, parses, contains no minimap or controls, and took 142–379 ms for SVG plus PNG.
- **17c — the menu and its toasts** (run during hardening, merged tree; the download caught by the anchor-click stub of DG-16 16e): focus "Export", Enter → the menu lists "PNG 1×", "PNG 2×", "PNG 3×", "SVG", "Copy as PNG" and "Transparent background" (`menuitemcheckbox`, unchecked), focus on "PNG 1×". Enter on "PNG 2×" → a toast "Saved lakehouse-on-aws-with-databricks-and-snowflake.png" / "5096 × 2296 px", that file name downloaded, focus back on "Export". The saved PNG matched the canvas by eye (icons, hatches, edge markers, legend, title) in light, dark and org-light on the pre-62aa5f55 scratch tree (screenshots; no pixel diff).
- **17d — faithfulness** (run during hardening on the scratch tree): a selected node and a selected edge export exactly like their unselected neighbours; "Transparent background" leaves only nodes, zones, edges and the two panels; a zone collapsed on the canvas exports collapsed; the org-light title (Source Sans 3) keeps its line breaks (findings §8). With DG-18 merged, an export during a walk-through has no dimming (open question 8).
- **17e — Copy as PNG** (run during hardening with `navigator.clipboard.write` stubbed to record its item): the item holds one `image/png` blob of the 2× size and the toast reads "Picture copied". A real paste into another program was not done.
- **17f — themes, greyscale, keyboard**: on the merged tree the arrow keys reach "Transparent background", Space checks it (`aria-checked="true"`) and the menu stays open (run during hardening). The menu in light and greyscale and the toast in light were captured on the scratch tree (screenshots); no console errors.
- **Not run:** Safari and Firefox (findings §7: Safari may taint the canvas, which would make PNG and Copy as PNG fail with the error toast while SVG still works); PowerPoint, Keynote, Figma, Illustrator.

**Check:** each expected value above; the exported PNG 2× and SVG of the seed and one screenshot of 17c's toast in the PR.

### 5. `docs/findings/DG-17-export.md` (new)

```markdown
# DG-17 — export: library gaps and measurements

Measured while hardening DG-17 (2026-09-26) against `diagram/integrate` at `de58eeb6`, in the
app's dev server (Chromium through `agent-browser`, 1280 × 577 viewport) on the lakehouse
example (19 nodes and zones, 14 edges, 594 elements in the canvas).

## 1. `html-to-image` is too slow and too large for this canvas

- **What was tried:** `html-to-image@1.11.11` (`toSvg` / `toPng` on the `.react-flow`
  element, with a `filter` for the minimap and controls).
- **Evidence:** it copies every computed property of every element, and Chromium lists 2463
  of them, 1991 of which are custom properties (the token layer). One export of the
  lakehouse canvas took 4568 ms and produced an SVG data URL of 80,425,410 characters.
- **What the app does instead:** `io/export.ts` writes only the properties that differ from
  the browser's defaults for that tag (read once per tag in an empty sandbox frame) and,
  for inherited properties, from the parent. The same export takes about 100 ms for the
  picture and 60 ms for a 2× PNG; the SVG is about 340 KB with the Inter face embedded.
  The dependency was not added.

## 2. `CanvasShell` has no export API

- **Where:** `packages/flow/src/canvas-shell/canvas-shell.tsx` (the `bg-canvas` wrapper at
  `:148`, `Background` at `:158`); `canvas-shell/index.ts:1` exports only `CanvasShell` and
  its props.
- **Evidence:** the app has to find the canvas by `[data-slot="canvas-shell"] .react-flow`,
  clone it, and know React Flow's class names for what to leave out (`__minimap`,
  `__controls`, `__handle`, `__selection`, `__edge-interaction`).
- **App workaround:** `io/export.ts` (`liveCanvas`, `LEFT_OUT`).
- **Proposed API:** `useCanvasExport()` from flow, returning `toSvg(options)` and
  `toPng(options)` that draw the flow graph as real SVG (edges are already SVG; nodes as
  `foreignObject` or a node-level `renderForExport`), with `include` / `exclude` selectors
  for panels. A true vector SVG (section 5) belongs there.

## 3. Selection is painted from React props, so a DOM clone carries it

- **Where:** flow `FlowNodeCard` (`packages/flow/src/flow-node-card/flow-node-card.tsx:51`,
  `selected && "ring-2 ring-ring"`); flow `FlowEdgePath`
  (`packages/flow/src/flow-edge-path/flow-edge-path.tsx:128-131`, an inline `stroke` of
  `FLOW_EDGE_DEFAULTS.selectedStroke` and a wider `strokeWidth`); the app's own edge label
  cluster (`apps/diagram/src/edges/edge-label-cluster.tsx:67`, `border-ring`).
- **Evidence:** with S3 — curated selected, the clone's card had
  `oklch(0.875 0.148 116.5) 0px 0px 0px 2px` in its `box-shadow`; with an edge selected, its
  path had `stroke: var(--ring); stroke-width: 3`.
- **App workaround:** `io/export.ts` `unselect()` removes the ring classes and puts the
  edge's resting stroke back (`KIND_STROKE[kind]`, `FLOW_EDGE_DEFAULTS.strokeWidth`). It has
  to know each component's selected look. Checked: a selected node and a selected edge both
  export exactly like their unselected neighbours.
- **Proposed fix:** paint selection from a `[data-selected]` / `.selected` selector in CSS
  (as React Flow's own class is), so an exporter can strip one attribute; or the export API
  of section 2 renders with `selected: false`.

## 4. The charts exporter's font and XML helpers are internal

- **Where:** `packages/charts/src/chart-frame/export-fonts.ts:182` (`embedExportFonts`) and
  `export-layer.tsx:343` (`sanitizeXml`). Neither is exported from `chart-frame/index.ts`
  (`:6-17` export only `buildExportSvg`, `composeSvg`, `findChartSvg`, `serializeSvg` and
  types), and the diagram app does not depend on charts.
- **App workaround:** `io/export.ts` has its own `fontCss()` (the `@font-face` rules for the
  families and code points the picture uses, as data URLs) and `XML_ILLEGAL`.
- **Proposed fix:** move both into ui (or a small shared export module) so charts, flow and
  the app share one font embedder.

## 5. The SVG is a picture of HTML, which only browsers draw

- **Evidence:** the SVG wraps the canvas in `<foreignObject>`. Chromium draws it (checked:
  the saved `.svg` decodes as an image at 2034 × 957). Figma, PowerPoint, Keynote and
  Illustrator do not render `foreignObject` HTML; they show it blank or drop it. This is
  from their documented limits, not tried here.
- **App handling:** the SVG's toast says so ("Opens in any browser; slide tools draw it
  blank, so use PNG for slides."). Copy as SVG is not offered.
- **Proposed fix:** the flow export API of section 2.

## 6. `getNodesBounds` / `getViewportForBounds` are not needed

- flow does not re-export React Flow's `getNodesBounds` or `getViewportForBounds`, and it
  does not need to for this: the Export menu sits in the top bar, outside
  `ReactFlowProvider`, and the bounds must include edge labels, which node bounds miss.
  `io/export.ts` `drawnBox()` measures the drawn elements' rectangles and converts them to
  flow units with the viewport's transform.

## 7. Browsers not checked

- **Safari:** WebKit has tainted a canvas after drawing an SVG image that contains
  `foreignObject`, which makes `toBlob` throw. If it still does, PNG and Copy as PNG fail
  there with the "Could not export the diagram" toast; SVG still works. Not verified.
- **Firefox:** not run.

## 8. Picture faithfulness rules found on the way

Each of these showed up as a visible defect in a Chromium PNG and is handled in
`io/export.ts` (`styleReader().declarations`, `keepOneLine`, `inlineStyles`):

- A border, outline or column rule written without its width reads as `medium` (3 px); a
  line is written whole (width and style) or not at all, and not at all when its style is
  `none`.
- A `<button>` has a UA border; a button with none gets `border-*-style: none`.
- A form control does not inherit its colour and font; it writes all of them.
- The stage's own `right` / `bottom` offsets must be cleared, or the picture shifts.
- Every width is fixed at its live value, and the picture draws text a hair wider than the
  page. Text on one line on the page is kept on one line, and text the page shows whole
  may overflow its box by a pixel rather than wrap or end in "…" (the title in org-light,
  set in Source Sans 3, lost its second line before this).

## 9. `DropdownMenuSubTrigger` does not size an icon

- **Where:** `packages/ui/src/components/dropdown-menu/dropdown-menu.tsx:13-32`. The
  sub-trigger has no `[&_svg]:size-4` and no gap, unlike `DropdownMenuItem` (`:142`).
- **Evidence:** the compact top bar's "Export" submenu (re-checked at `90aaa41f`) with an
  `ImageDown` icon drew it at lucide's default 24 px, touching the label.
- **App choice:** the sub-trigger carries text only (`io/export-menu.tsx`,
  `ExportMenuItems`).
- **Proposed API:** the sub-trigger sizes its icons and spaces them like `DropdownMenuItem`.

## 10. The status line under the title is left out

- **Where:** `io/export.ts` `LEFT_OUT`.
- **Evidence:** the stale-render status line (`[data-slot="diagram-title"] > [role="status"]`,
  moved under the title card by wave-2 review m4) describes the editor, not the diagram; it
  appeared in the picture during a broken edit.
- **App choice:** it is left out like the minimap and controls, and the title's extent is
  measured on `[data-slot="diagram-title-card"]` only.
```

The header's `de58eeb6` is where the gaps were first measured; §1's timings are from that run, and 17a re-measured the picture on the 62aa5f55 tree.

**Check:** `git diff de5a482d -- apps/diagram/src | grep -c '^+.*P4: library gap'` → `4` (`export.ts`: §2 at `liveCanvas`, §3 at `unselect`, §4 at `fontCss`; `export-menu.tsx`: §9 at the sub-trigger).

### 6. Gates

```sh
pnpm --filter @elabs-ai/diagram typecheck:local      # exit 0, no "error TS"
pnpm --filter @elabs-ai/diagram lint:local           # "✖ 12 problems (0 errors, 12 warnings)", all conventions/i18n-strings
pnpm brand-ui audit --strict apps/diagram/src        # "--strict: exiting 0 (0 blocking style + 0 content-slop)."
pnpm exec prettier --check apps/diagram              # "All matched files use Prettier code style!"
```

Measured on `diagram/harden3-w3-dg17` alone and on the merged tree. Then step 4.

## Acceptance

- PNG 2× of each D13 example contains the whole diagram, the title block and the legend, and no minimap or controls, in light and dark (17a, 17b); it matches the screen by eye (17c).
- SVG opens in a browser with embedded fonts and icons; its toast says slide tools draw it blank (open question 1).
- Copy as PNG puts a 2× PNG on the clipboard in Chromium (17e).
- "Transparent background" leaves only the diagram and its panels; selection and walk-through dimming never reach the picture (17d).
- `apps/diagram/package.json` is unchanged.

## Test / gate

Step 6's four commands and step 4's recorded session.

## Stop conditions

- A step's Check fails, or the diff touches a path not in `touches` (including `package.json`): stop and report.
- An export of the seed takes more than 1 s or the SVG passes 1 MB: the inline-style filter is not working; stop.
- The picture crops the title or legend, or contains the minimap or controls: stop (carry-forward).
- A true vector SVG or Copy as SVG seems required: stop; it is open questions 1 and 2.

## Notes for later items

- **DG-18:** overlays that must not be in a picture carry `data-diagram-export="exclude"`; dimming is `data-dimmed`; the lit flow's width is reset by `unselect`. No other coupling.
- **Merge rule:** whichever of DG-15 and DG-17 merges second removes the then-unused `DropdownMenuItem,` import from `top-bar.tsx` (TS6133 at 8:3), as merge-test commit ab38d3fb did.
- **DG-19** harvests findings §1–§10; the flow export API (§2, §5) is the P4 candidate the original item named.

## Orchestrator notes and carry-forward (folded in)

- Opus. `getNodesBounds`/`getViewportForBounds` are not re-exported by flow and are not needed (findings §6); nothing is imported from `@xyflow/react` for this item.
- Charts' token approach (RM-042) was read; the picture inlines computed values against the browser defaults instead, and charts' font helper is recorded as a gap (findings §4).
- **Wave-1 carry-forward (binding):** the bounds include the legend and title-block panels; the minimap and zoom controls are left out (Design; 17a, 17b).
- **Plan §10 "vector clipboard"** is dropped for now (open question 2); PNG and SVG files stay.

## Maintainer rulings (2026-09-27)

- Open question 1: SVG export stays `foreignObject`-only and ships with the toast that says to use PNG for slides. **Accepted as written.** A true vector SVG is P4 (flow export API).
- Open question 2: plan §10's vector clipboard ("Copy as SVG") is **dropped**. The maintainer's words: "not copy but download would be good as a file" — the vector picture is offered as a downloaded `.svg` file (the SVG item), never through the clipboard. "Copy as PNG" stays.

## Original roadmap metadata

Preserved verbatim from `roadmap/to_delete/DG-17-export.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-17
title: "Export: PNG, SVG, vector clipboard — slide-ready framing with legend and title"
status: done
priority: P0
effort: M (2 days)
wave: 3
depends_on: [DG-13, DG-14]
blocks: [DG-19]
agent: brand-ui-component-builder
model: opus
touches:
  - apps/diagram/src/io/export.ts (new — the picture: staging, inline styles, fonts, SVG and PNG)
  - apps/diagram/src/io/export-menu.tsx (new — the Export menu and the compact submenu)
  - apps/diagram/src/shell/top-bar.tsx (existing, DG-14 slots — replaces the disabled Export button and menu item)
  - apps/diagram/docs/findings/DG-17-export.md (new)
source: apps/diagram/docs/2026-09-26-plan.md §2 D9, §10; docs/review/2026-09-26-research.md §3 (export recipe)
hardened: 2026-09-26 against diagram/integrate 62aa5f55 plus DG-14 (de5a482d); the code below is branch diagram/harden3-w3-dg17 (34b07fd6) — typechecked, linted with 12 warnings (all conventions/i18n-strings, the baseline), audited, Prettier-clean on that branch alone; driven in Chromium at 1440×900 on the merged DG-14…18 tree (diagram/harden3-w3-merge); no dependency added; library lines read at 62aa5f55
```
