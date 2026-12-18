/**
 * DG-141 step 6: the paged layout of a document's print view, through Paged.js pinned to exactly
 * 0.4.3 (owner decision 1 of 2026-10-16). Paged.js is imported only here, by a dynamic
 * `import("pagedjs")`, so it is a chunk of its own that loads the first time a person exports a
 * PDF. Its `Previewer` lays out one given element; the polyfill that rewrites the whole page is
 * never used, and every stylesheet is handed over as text, so it fetches nothing and never
 * removes the app's own styles (`Previewer.removeStyles` runs only without stylesheets).
 *
 * The page frame (`print.css`, shared by every design, plus the design's running boxes and CSS:
 * `pageFrameCss`): the cover is the first page, without header, footer or number; every later
 * page has the design's running boxes (the plain design: the document title as the running
 * header and the number in the footer), counted from 1 on the page after the cover
 * (`pageLabel`), plus "Internal" for the two internal export styles (`footerMarkOf`). The numbers
 * are written per page while Paged.js lays it out (`afterPageLayout`, before it sizes the margin
 * boxes), and the contents entries are written from the laid-out pages with the same
 * `pageLabel`, so an entry's number is the number printed on the page its heading landed on.
 * DG-166: the same handler paints each page's full-bleed bands and artwork
 * (`designs/page-art.ts`).
 */
import { PLAIN_DESIGN } from "./designs/plain";
import { paintPageArt } from "./designs/page-art";
import type { DocumentDesign, RunningBox } from "./designs/types";
import frameCss from "./print.css?raw";
import { adaptiveNeedsSequence } from "../document-web/web-layout";

/** The shared frame every design builds on (`print.css`). */
export const BASE_FRAME_CSS: string = frameCss;

const RUNNING_CONTENT: Record<RunningBox["content"], string> = {
  title: "var(--atlas-print-title)",
  page: "var(--atlas-page-label)",
  mark: "var(--atlas-print-mark)",
  // Two no-break spaces either side of the bar: Paged.js keeps the gap.
  "title-page":
    'var(--atlas-print-title) "\\a0\\a0|\\a0\\a0" var(--atlas-page-label)',
};

/**
 * DG-166: the page-margin boxes of `running`, on every page but the first (the cover), which has
 * every one of them emptied.
 */
export function runningCss(
  running: readonly RunningBox[],
  hasCover = true,
): string {
  if (running.length === 0) return "";
  const boxes = running.map((entry) => {
    const lines = [
      `content: ${RUNNING_CONTENT[entry.content]};`,
      `font-size: ${entry.size ?? "8.5pt"};`,
      ...(entry.weight ? [`font-weight: ${entry.weight};`] : []),
      `color: ${entry.color ?? "var(--muted-foreground)"};`,
      ...(entry.rule
        ? [
            "border-top: 0.5pt solid var(--border);",
            "padding-top: 2.5mm;",
            "vertical-align: top;",
          ]
        : []),
    ];
    return `  @${entry.box} {\n${lines.map((line) => `    ${line}`).join("\n")}\n  }`;
  });
  const emptied = running.map(
    (entry) => `  @${entry.box} {\n    content: none;\n  }`,
  );
  return (
    `@page {\n${boxes.join("\n\n")}\n}\n` +
    (hasCover ? `\n@page :first {\n${emptied.join("\n\n")}\n}\n` : "")
  );
}

/**
 * `value` escaped for an attribute selector's quoted string (`CSS.escape` is not in every
 * DOM; a quoted value only needs its quote and backslash escaped).
 */
function cssEscape(value: string): string {
  return value.replace(/[\\"]/g, "\\$&").replace(/\n/g, "\\a ");
}

/** DG-166: the whole page frame of `design`: the shared frame, its running boxes and its CSS. */
export function pageFrameCss(design: DocumentDesign): string {
  const margin = {
    top: 20,
    right: 18,
    bottom: 20,
    left: 18,
    ...design.frame?.margin,
  };
  const geometry = design.frame?.margin
    ? `@page { margin: ${margin.top}mm ${margin.right}mm ${margin.bottom}mm ${margin.left}mm; }`
    : "";
  return [
    BASE_FRAME_CSS,
    geometry,
    runningCss(
      design.running,
      design.frame?.["running-start-page"] === 2 || design.cover !== false,
    ),
    design.css,
  ]
    .filter((part) => part.trim() !== "")
    .join("\n");
}

/** The custom properties `design`'s CSS reads (its palette), for the element the pages are in. */
export function designVariables(
  design: DocumentDesign,
): Record<string, string> {
  return { ...design.variables };
}

/** The plain design's page frame: DG-141's one layout. */
export const PAGE_FRAME_CSS: string = pageFrameCss(PLAIN_DESIGN);

export interface PageFrame {
  /** The running header: the document title. */
  title: string;
  /** Beside the page number: "Internal" for the internal styles, else null. */
  mark: string | null;
}

/** `value` as a CSS string token, safe inside a declaration (no way out of the string). */
export function cssString(value: string): string {
  let escaped = "";
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    if (character === "\\" || character === '"') escaped += `\\${character}`;
    else if (code < 0x20 || code === 0x7f || code === 0x2028 || code === 0x2029)
      escaped += `\\${code.toString(16)} `;
    else escaped += character;
  }
  return `"${escaped}"`;
}

/** The custom properties the page frame reads, for the element the pages are drawn in. */
export function pageFrameVariables(frame: PageFrame): Record<string, string> {
  return {
    "--atlas-print-title": cssString(frame.title),
    "--atlas-print-mark": cssString(frame.mark ?? ""),
  };
}

/** The number printed on laid-out page `pageNumber` (1-based): none on the cover, then 1, 2, … */
export function pageLabel(pageNumber: number, offset = 1): string {
  return Number.isInteger(pageNumber) && pageNumber > offset
    ? String(pageNumber - offset)
    : "";
}

/** The laid-out page number Paged.js gives a page element (`data-page-number`), or 0. */
function pageNumberOf(page: Element | null): number {
  const value = Number((page as HTMLElement | null)?.dataset?.pageNumber);
  return Number.isInteger(value) ? value : 0;
}

/**
 * DG-169: a footnote call prints the note's own number (`data-footnote-number`, the text's
 * numbering) rather than Paged.js's `footnote` counter, which starts over in every paragraph here
 * (the call sits in a split container, where the counter is out of scope). The print stylesheet
 * draws the attribute.
 */
export function numberFootnoteCalls(page: Element): void {
  for (const call of Array.from(
    page.querySelectorAll<HTMLElement>("[data-footnote-call]"),
  )) {
    const ref = call.getAttribute("data-ref");
    if (!ref || call.hasAttribute("data-footnote-number")) continue;
    const note = page.ownerDocument.querySelector<HTMLElement>(
      `[data-footnote-marker="${cssEscape(ref)}"], [data-slot="document-footnote"][data-ref="${cssEscape(ref)}"]`,
    );
    const number = note?.getAttribute("data-footnote-number");
    if (number) call.setAttribute("data-footnote-number", number);
  }
}

/**
 * DG-179: the block that opens a page (the first in the text, or the first after a page break,
 * with only artwork markers before it) is marked `data-atlas-page-start`, before Paged.js lays
 * the text out, so a stylesheet can start it at the content top (a heading or a band without its
 * usual gap above). Paged.js re-serialises the print stylesheet and drops any rule whose
 * selector uses a sibling combinator, so the mark stands in for `pagebreak + h3`. Included text
 * is walked as the host's own blocks, and a whole included document opens a page (DG-185).
 */
export function markPageStarts(content: ParentNode): void {
  const bodySelector = '[data-slot="document-print-body"]';
  const self = content as Partial<Element>;
  const body =
    typeof self.matches === "function" && self.matches(bodySelector)
      ? (content as Element)
      : content.querySelector(bodySelector);
  const prose =
    body?.querySelector('[data-slot="documentation-prose"]') ?? body;
  if (!prose) return;
  // "first": the text's first block (the cover already ends its page); "break": the block
  // after a page break directive, which starts the new page itself (`break-before: page`), so
  // a marker pushed onto a fresh page by a full one never leaves that page empty.
  let opening: "first" | "break" | null = "first";
  // Artwork markers between a page break and the block that opens the page are moved after
  // that block, so they land on its page rather than alone at the foot of the full page before.
  let pending: Element[] = [];
  const walk = (blocks: Element) => {
    for (const child of Array.from(blocks.children)) {
      const slot = child.getAttribute("data-slot");
      if (slot === "atlas-pagebreak") {
        opening = "break";
        pending = [];
        // The directive itself prints nothing; left in the flow it can land alone on a page.
        child.remove();
        continue;
      }
      if (slot === "atlas-decoration") {
        if (opening === "break") pending.push(child);
        continue;
      }
      // DG-185: an included text's blocks are the host's: its page breaks break pages, and an
      // include that starts a new page (a whole document unless its `newpage` says otherwise)
      // opens one on its first block, so Paged.js breaks between it and the host's block before.
      const included =
        slot === "document-include"
          ? child.querySelector(':scope > [data-slot="documentation-prose"]')
          : null;
      if (included) {
        if (child.hasAttribute("data-include-new-page") && !opening)
          opening = "break";
        walk(included);
        continue;
      }
      if (opening) child.setAttribute("data-atlas-page-start", opening);
      if (pending.length) {
        child.after(...pending);
        pending = [];
      }
      // A whole-page band ends its page: what follows opens the next one.
      opening =
        child.getAttribute("data-print-page") === "true" ? "break" : null;
    }
  };
  walk(prose);
}

/**
 * DG-179: a page whose footnote went to the next page keeps no room for it. Paged.js reserves
 * the note area's own margins (`--pagedjs-footnotes-height`) even when the note moved on, and
 * that sliver pushed the block holding the call into the page's hidden overflow (owner report
 * 2026-10-19: a callout vanished). Giving the room back brings the block into view.
 */
export function releaseEmptyFootnoteArea(page: Element): void {
  const area = page.querySelector<HTMLElement>(".pagedjs_area");
  if (!area) return;
  if (area.querySelector(".pagedjs_footnote_area [data-note]")) return;
  area.style.setProperty("--pagedjs-footnotes-height", "0px");
}

/**
 * DG-252: each adaptive gallery (`data-print-form="adaptive"`, a strip) is numbered
 * (`data-gallery-key`) before it is laid out, so a page can name the galleries it holds.
 */
export function keyAdaptiveGalleries(content: ParentNode): number {
  const galleries = Array.from(
    content.querySelectorAll<HTMLElement>(ADAPTIVE_GALLERY),
  );
  galleries.forEach((gallery, k) =>
    gallery.setAttribute(GALLERY_KEY, String(k)),
  );
  return galleries.length;
}

const ADAPTIVE_GALLERY = '[data-print-form="adaptive"]';
const GALLERY_KEY = "data-gallery-key";

/**
 * DG-252 (contract §7): the adaptive galleries on a laid-out page that print one figure per page:
 * a panel of theirs is taller than 55% of the page's content height (`adaptiveNeedsSequence`).
 * A gallery that runs over pages is measured on each of them.
 */
export function tallAdaptiveGalleries(page: Element): string[] {
  const area = page.querySelector<HTMLElement>(".pagedjs_area");
  const height = area?.getBoundingClientRect().height ?? 0;
  const out: string[] = [];
  for (const gallery of Array.from(
    page.querySelectorAll<HTMLElement>(ADAPTIVE_GALLERY),
  )) {
    const key = gallery.getAttribute(GALLERY_KEY);
    if (key === null) continue;
    const panels = Array.from(
      gallery.querySelectorAll<HTMLElement>('[data-slot="gallery-tile"]'),
    ).map((panel) => panel.getBoundingClientRect().height);
    if (adaptiveNeedsSequence(panels, height)) out.push(key);
  }
  return out;
}

/** A box a text node's line is drawn in (a `DOMRect`'s part this needs). */
export interface LineBox {
  left: number;
  top: number;
  width: number;
}

/** What `pageOverflow` measures: the browser's own layout by default (a test stands in for it). */
export interface OverflowProbe {
  /** The boxes `node`'s lines are drawn in. */
  lines(node: Text): readonly LineBox[];
  /** The offset of the first letter of `node` at or past `end` (left) or `vEnd` (top), if any. */
  textBreak(node: Text, end: number, vEnd: number): number | undefined;
  /** Whether `element` is kept whole on its page (`break-inside: avoid`). */
  keepsWhole(element: Element): boolean;
}

/** `layout`'s probe: the browser's line boxes and computed styles, and Paged.js's own break. */
function layoutProbe(layout: import("pagedjs").Layout): OverflowProbe {
  return {
    lines(node) {
      const range = node.ownerDocument.createRange();
      range.selectNode(node);
      return Array.from(range.getClientRects());
    },
    textBreak: (node, end, vEnd) => layout.textBreak(node, 0, end, 0, vEnd),
    keepsWhole: (element) =>
      getComputedStyle(element).getPropertyValue("break-inside") === "avoid",
  };
}

/** `NodeFilter.SHOW_TEXT`, without the global (a test's DOM has its own). */
const SHOW_TEXT = 4;
/** `Range.START_TO_START`. */
const START_TO_START = 0;

/**
 * DG-255: where the text that runs past a laid-out page starts, when Paged.js 0.4.3 found a later
 * place or none. Paged.js lays a page out in columns and looks for text in the next column, at
 * `bounds.right + gap`, but compares a line's exact left with that edge rounded to a whole pixel:
 * when the edge rounds up (A4 with 18mm sides: x.72) the lines in the next column count as on the
 * page, the page ends after the paragraph, and the lines past its foot were never printed (pilot
 * 2026-10-29: the Summary of a customer story lost its last sentence; every plain document lost
 * the tail of a paragraph that ran over a page). This looks for the first line at or past the
 * edge less one pixel, in text that may break (no `break-inside: avoid` around it), and returns
 * the overflow from there (Paged.js's own word break) to the end of the page; `found` (Paged.js's
 * overflow) is kept when it starts at or before that line, and so is "none" when no line is past.
 */
export function pageOverflow(
  found: Range | undefined,
  rendered: Element,
  bounds: { right: number; bottom: number },
  gap: number,
  probe: OverflowProbe,
): Range | undefined {
  const last = rendered.lastChild;
  if (!last) return undefined;
  const end = Math.floor(bounds.right + gap - 1);
  const vEnd = Math.floor(bounds.bottom);
  const keptWhole = (from: Element | null) => {
    for (let at = from; at && at !== rendered; at = at.parentElement)
      if (probe.keepsWhole(at)) return true;
    return false;
  };
  const document = rendered.ownerDocument;
  const walker = document.createTreeWalker(rendered, SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node as Text;
    if (!text.data.trim()) continue;
    // Paged.js's overflow starts at or before this text: nothing earlier is past the page.
    if (found && found.comparePoint(text, 0) >= 0) return undefined;
    if (keptWhole(text.parentElement)) continue;
    const past = probe
      .lines(text)
      .some(
        (line) =>
          line.width > 0 &&
          (Math.floor(line.left) >= end || Math.floor(line.top) >= vEnd),
      );
    if (!past) continue;
    const offset = probe.textBreak(text, end, vEnd);
    if (offset === undefined) continue;
    const overflow = document.createRange();
    if (offset > 0) overflow.setStart(text, offset);
    else overflow.setStartBefore(text);
    overflow.setEndAfter(last);
    if (found && found.compareBoundaryPoints(START_TO_START, overflow) <= 0)
      return undefined;
    return overflow;
  }
  return undefined;
}

interface LayoutRun {
  design: DocumentDesign;
  /** DG-252: the adaptive galleries found too tall so far; null when none is looked for. */
  tall: Set<string> | null;
}

/**
 * Each layout under way, by the element it lays its pages out in. Paged.js has one handler for
 * all of them, and layouts overlap: a Create preview (DG-580) starts while a Pages view, or a
 * preview that was left, is still being laid out.
 */
const layoutRuns = new WeakMap<Element, LayoutRun>();

function layoutRunOf(page: Element): LayoutRun | null {
  for (let at: Element | null = page; at; at = at.parentElement) {
    const run = layoutRuns.get(at);
    if (run) return run;
  }
  return null;
}

let labelsRegistered = false;

async function loadPaged() {
  const paged = await import("pagedjs");
  if (!labelsRegistered) {
    labelsRegistered = true;
    class PageLabels extends paged.Handler {
      beforeParsed(content: ParentNode) {
        try {
          markPageStarts(content);
        } catch {
          // The text is laid out without the marks.
        }
      }
      // DG-255: the lines past a page's foot that Paged.js missed start the next page.
      onOverflow(
        overflow: Range | undefined,
        rendered: Element,
        bounds: DOMRect,
        layout: import("pagedjs").Layout,
      ) {
        try {
          return pageOverflow(
            overflow,
            rendered,
            bounds,
            layout.gap,
            layoutProbe(layout),
          );
        } catch {
          // Paged.js's own overflow stands.
          return undefined;
        }
      }
      afterPageLayout(pageElement: HTMLElement) {
        const run = layoutRunOf(pageElement);
        const design = run?.design;
        pageElement.style.setProperty(
          "--atlas-page-label",
          cssString(
            pageLabel(
              pageNumberOf(pageElement),
              design?.frame?.["page-number-offset"] ??
                (design?.cover === false ? 0 : 1),
            ),
          ),
        );
        // DG-166: bands and artwork; a page that cannot be painted is still laid out.
        try {
          paintPageArt(
            pageElement,
            design?.placements,
            design?.artSources,
            design?.frame?.["closing-bottom"],
          );
        } catch {
          // The page keeps its content without its art.
        }
        numberFootnoteCalls(pageElement);
        releaseEmptyFootnoteArea(pageElement);
        // DG-252: an adaptive strip with a panel taller than 55% of the page prints one figure
        // per page; `layoutPages` lays the text out again with it in that form.
        if (run?.tall)
          for (const key of tallAdaptiveGalleries(pageElement))
            run.tall.add(key);
      }
    }
    paged.registerHandlers(PageLabels);
  }
  return paged;
}

export interface PagedLayout {
  /** The laid-out pages, in order (`.pagedjs_page`). */
  pages: HTMLElement[];
  /** Removes the styles Paged.js inserted into the document. */
  destroy(): void;
  /**
   * The styles Paged.js inserted into the document's head for this layout. They are global
   * (`@page` rules become `.pagedjs_page` rules), so a layout kept while another is shown turns
   * them off (`remembered-pages.ts`).
   */
  styles(): HTMLStyleElement[];
}

/**
 * Lays `content` (a detached copy of the print view) out into pages inside `target`, then writes
 * each contents entry's page number (an element `[data-print-page-of="<heading id>"]`). DG-166:
 * in `design`'s page frame (default plain); `target` carries `data-design` and the design's
 * palette, which travel with it when the paged view moves the pages.
 */
export async function layoutPages(
  content: Node,
  target: HTMLElement,
  frame: PageFrame,
  design: DocumentDesign = PLAIN_DESIGN,
  apart = false,
): Promise<PagedLayout> {
  const paged = await loadPaged();
  target.dataset.design = design.id;
  for (const [name, value] of Object.entries({
    ...pageFrameVariables(frame),
    ...designVariables(design),
  }))
    target.style.setProperty(name, value);
  // DG-549: a theme drawing the body through its own font marks the pages' host (src/index.css).
  if (design.variables["--atlas-typeface-body"])
    target.dataset.atlasTypeface = "";
  else delete target.dataset.atlasTypeface;
  // DG-252: an adaptive strip is laid out in its feature form first; when a page shows a panel
  // taller than 55% of the page, the text is laid out again from an untouched copy with that
  // gallery in the sequence form (one figure per page).
  const adaptive =
    typeof (content as Partial<ParentNode>).querySelectorAll === "function"
      ? keyAdaptiveGalleries(content as ParentNode)
      : 0;
  const copy = adaptive > 0 ? content.cloneNode(true) : null;
  const tall = adaptive > 0 ? new Set<string>() : null;
  const first = await previewOnce(
    paged,
    content,
    target,
    { design, tall },
    apart,
  );
  if (!copy || !tall || tall.size === 0) return first;
  first.destroy();
  for (const gallery of Array.from(
    (copy as ParentNode).querySelectorAll<HTMLElement>(ADAPTIVE_GALLERY),
  ))
    if (tall.has(gallery.getAttribute(GALLERY_KEY) ?? ""))
      gallery.setAttribute("data-print-form", "sequence");
  return previewOnce(paged, copy, target, { design, tall: null }, apart);
}

let apartRuns = 0;

/**
 * DG-580: this layout's rules reach `target` alone. Paged.js writes them for every page in the
 * document, so a preview being laid out would restyle an open Pages view for some frames.
 */
function keepStylesApart(
  polisher: import("pagedjs").Polisher,
  target: HTMLElement,
) {
  apartRuns += 1;
  const run = String(apartRuns);
  target.dataset.layoutApart = run;
  const scoped = (css: string) =>
    `@scope ([data-layout-apart="${run}"]) {\n${css.replaceAll(":root", ":scope")}\n}`;
  for (const style of polisher.inserted ?? [])
    style.textContent = scoped(style.textContent ?? "");
  const insert = polisher.insert.bind(polisher);
  polisher.insert = (css) => insert(scoped(css));
}

/** One Paged.js layout of `content` into `target`, then the contents entries' numbers. */
async function previewOnce(
  paged: Awaited<ReturnType<typeof loadPaged>>,
  content: Node,
  target: HTMLElement,
  run: LayoutRun,
  apart: boolean,
): Promise<PagedLayout> {
  const { design } = run;
  const previewer = new paged.Previewer();
  if (apart) keepStylesApart(previewer.polisher, target);
  // Each page watches its size (a ResizeObserver) until it is destroyed; the polisher's styles
  // live in the document's head. Either can fail on a half-made layout: the rest still goes.
  const destroy = () => {
    try {
      previewer.chunker.removePages();
    } catch {
      // The surface holding the pages is removed by the caller anyway.
    }
    try {
      previewer.polisher.destroy();
    } catch {
      // Nothing more to remove.
    }
  };
  try {
    layoutRuns.set(target, run);
    await previewer.preview(
      content,
      [{ [window.location.href]: pageFrameCss(design) }],
      target,
    );
  } catch (error) {
    destroy();
    throw error;
  } finally {
    layoutRuns.delete(target);
  }
  writeContentsNumbers(
    target,
    design.frame?.["page-number-offset"] ?? (design.cover === false ? 0 : 1),
  );
  const { polisher } = previewer;
  return {
    pages: Array.from(target.querySelectorAll<HTMLElement>(".pagedjs_page")),
    destroy,
    styles: () =>
      [polisher.styleEl, ...(polisher.inserted ?? [])].filter(
        (style): style is HTMLStyleElement => Boolean(style),
      ),
  };
}

/**
 * Writes every contents entry's number from the page its heading starts on (empty when lost). A
 * heading is found by its `data-print-heading` mark (`printHeadings`), the first in page order:
 * the layout copies an element's attributes onto every page it continues on.
 */
export function writeContentsNumbers(root: ParentNode, offset = 1): void {
  const startPage = new Map<string, Element | null>();
  for (const heading of Array.from(
    root.querySelectorAll<HTMLElement>("[data-print-heading]"),
  )) {
    const id = heading.dataset.printHeading ?? "";
    if (id && !startPage.has(id))
      startPage.set(id, heading.closest(".pagedjs_page"));
  }
  for (const slot of Array.from(
    root.querySelectorAll<HTMLElement>("[data-print-page-of]"),
  )) {
    const id = slot.dataset.printPageOf ?? "";
    slot.textContent = pageLabel(
      pageNumberOf(startPage.get(id) ?? null),
      offset,
    );
  }
}
