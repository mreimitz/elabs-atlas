/**
 * DG-166: full-bleed bands and page artwork in the paged layout, by the option the full-bleed
 * spike chose (`docs/findings/2026-10-18-full-bleed-spike/`).
 *
 * Bands. An element marked `data-print-bleed="band"` is a band: the shared frame (`../print.css`)
 * paints it in `--atlas-band-fill` and widens the paint over both side margins with a sideways
 * box-shadow. When a band starts at the top of a page's content area, the page's top margin boxes
 * are filled in the band's colour; when it ends at the bottom, the bottom ones, and the footer
 * text takes the band's text colour. A band also marked `data-print-page="true"` is a whole page:
 * it starts and ends a page, fills the content area and every margin box is filled. This holds in
 * every design.
 *
 * Decorations. `<span data-slot="atlas-decoration" data-src data-at data-size data-bleed
 * aria-hidden="true">` marks artwork for the page the marker lands on. The marker draws nothing;
 * the page handler paints the art as an image over the whole page box, behind the content
 * (`paintPageArt`). Positions are shares of the page box, so the paged view's zoom keeps them.
 * `data-at` is an anchor (`DECORATION_ANCHORS`); `data-size` the art's width as a share of the
 * page width (0.05 to 1, default 0.5); `data-bleed="true"` runs it off the page edge, anything
 * else keeps it inside the margins. Bottom anchors always stay above the footer. A design's
 * placement rules emit the same markers. Art named `design/<slug>` is drawn from
 * `/icons/design/<slug>.<svg|png|jpg>` (`designSrc`), or from the tenant's own picture of that piece once the hosted
 * design changes registered their resolver (DG-178, `setDesignArtResolver`); any other source
 * but an image under `/icons/` is not drawn, and an image that fails to load is removed, so a
 * missing file never breaks the layout.
 *
 * DG-178: a placement moved by hand carries `x` and `y` (`data-x`, `data-y`), the art's centre as
 * shares of the page box, and sits there instead of at its anchor. DG-328: a document design zone
 * with `flip` (`zones.ts`) mirrors its picture (`data-flip="true"`, `scaleX(-1)`). A design rule's marker also
 * carries `data-rule` (its index in the design's list) and `data-mirrored` (an alternate turn), so
 * the paged view's edit layer knows which rule a painted picture came from; a document's own
 * decoration carries `data-offset` (its directive's start in the text) for the same reason.
 *
 * A marker inside a band (DG-178) is that band's artwork: the art is drawn inside the band, under
 * its text and over its colour (`bandArtStyle`), so a streak can run across a dark opener as it
 * does in the sample whitepaper. Its anchors are the band's corners and edges; `bleed` runs it over the
 * band's side bleed; `behind-next` is the band's middle. DG-581: a design's `closing` rules put
 * such markers at the end of the document's closing band, the body's last band when nothing
 * printed follows it (`insertClosingArt`).
 *
 * DG-598: a closing zone moved by hand is placed by its share of the closing band, not of the
 * page. Its stored centre stays a share of the page the editor draws it on, the sample closing
 * page (`document-look.tsx`), whose band has a fixed box (`CLOSING_SAMPLE_BAND_MM`); the marker
 * says it is closing art (`data-closing`), and the page handler maps that centre from the sample
 * band onto the real band (`closingBandShare`), wherever the band lands and however tall it is.
 * The closing band (`data-atlas-closing`) clips its art to itself, its side bleed kept
 * (`../print.css`), so a picture never draws over the text above or below the band.
 */
import { designSrc } from "../../../../server/managed/design-files.mjs";
import type { DecorationAnchor, DesignPlacement } from "./types";

/** The page box in millimetres: A4 with the shared frame's margins (`../print.css`). */
export const PAGE_MM = { width: 210, height: 297 } as const;
export const MARGIN_MM = { top: 20, side: 18, bottom: 20 } as const;
/** How near a page edge, in CSS pixels, a band's edge counts as on it. */
export const EDGE_TOLERANCE_PX = 2;

/** DG-581: the top of the editor's sample closing band, as a share of the page height. */
export const CLOSING_SAMPLE_TOP = 0.6;
/**
 * DG-598: the box of the editor's sample closing band in millimetres (`document-look.tsx`):
 * inside the side margins, from `CLOSING_SAMPLE_TOP` down to the content's foot. A hand-placed
 * closing zone is stored as a centre on that sample page; this box is its frame.
 */
export const CLOSING_SAMPLE_BAND_MM = Object.freeze({
  left: MARGIN_MM.side,
  top: CLOSING_SAMPLE_TOP * PAGE_MM.height,
  width: PAGE_MM.width - 2 * MARGIN_MM.side,
  height:
    PAGE_MM.height - MARGIN_MM.bottom - CLOSING_SAMPLE_TOP * PAGE_MM.height,
});

/**
 * DG-598: a hand-placed closing zone's centre, stored as shares of the sample closing page, as
 * shares of the closing band's box (0 to 1 inside it): the sample band mapped onto the real one.
 */
export function closingBandShare(
  x: number,
  y: number,
): { x: number; y: number } {
  const band = CLOSING_SAMPLE_BAND_MM;
  return {
    x: (x * PAGE_MM.width - band.left) / band.width,
    y: (y * PAGE_MM.height - band.top) / band.height,
  };
}

export const DECORATION_ANCHORS: readonly DecorationAnchor[] = Object.freeze([
  "top-left",
  "top-right",
  "bottom-left",
  "bottom-right",
  "left-middle",
  "right-middle",
  "top",
  "bottom",
  "behind-next",
]);

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ICON_PATH =
  /^\/icons\/(?:[a-z0-9][a-z0-9_-]*\/)*[a-z0-9][a-z0-9_.-]*\.(?:svg|png|jpe?g|webp)$/i;

/**
 * DG-569: the artwork the content's own design sets by slug (its theme chain's effective
 * `artwork`), handed to the registered resolver, which tries it before the tenant default.
 */
export type OwnArtwork = Readonly<Record<string, unknown>> | null | undefined;
type ArtResolver = (slug: string, own?: OwnArtwork) => string | null;

const releaseArt: ArtResolver = (slug, own) =>
  own && Object.hasOwn(own, slug) && own[slug] === null
    ? null
    : designSrc(slug);
let designArt: ArtResolver = releaseArt;

/**
 * DG-178: where `design/<slug>` is drawn from (the hosted design changes register theirs; it
 * must answer a same-origin path, or null for a retired piece, which draws nothing). Null
 * restores the release's file (`designSrc`).
 */
export function setDesignArtResolver(resolve: ArtResolver | null): void {
  designArt = resolve ?? releaseArt;
}

/**
 * The URL a decoration's art is drawn from: `design/<slug>` is the piece's picture (the
 * registered resolver's, else the release's file, `designSrc`); an image path under `/icons/` stays
 * as it is; anything else (another origin, a script, a path out of `/icons/`) is null and
 * nothing is drawn. DG-569: `own`, the content's own design artwork, goes first (the order is
 * the resolver's: own theme chain, then the tenant default theme, then the release).
 */
export function resolveArtSource(
  src: string | null | undefined,
  own?: OwnArtwork,
): string | null {
  const value = (src ?? "").trim();
  if (value.startsWith("design/")) {
    const slug = value.slice("design/".length);
    return SLUG.test(slug) ? designArt(slug, own) : null;
  }
  if (ICON_PATH.test(value) && !value.includes("..")) return value;
  return null;
}

export interface Decoration {
  /** The URL the art is drawn from (`resolveArtSource`). */
  src: string;
  at: DecorationAnchor;
  /** The art's width as a share of the page width, 0.05 to 1. */
  size: number;
  bleed: boolean;
  /** DG-178: the art's centre as shares of the page box, when it was moved by hand. */
  x?: number;
  y?: number;
  /** DG-328: the picture is mirrored (a zone's `flip`). */
  flip?: boolean;
}

/**
 * DG-328: a placement converted from a document design zone (`zones.ts`) may also mirror its
 * picture; the frozen DG-178 layouts never do.
 */
export type ZonePlacement = DesignPlacement & { flip?: boolean };

/** `style` with its picture mirrored when `flip` (after any translate it already has). */
function flipped(
  style: Record<string, string>,
  flip: boolean | undefined,
): Record<string, string> {
  if (!flip) return style;
  return {
    ...style,
    transform: style.transform ? `${style.transform} scaleX(-1)` : "scaleX(-1)",
  };
}

/** A position share of -0.5 to 1.5, or undefined. */
function position(
  value: string | number | null | undefined,
): number | undefined {
  const number =
    typeof value === "number" ? value : Number.parseFloat(value ?? "");
  return Number.isFinite(number) && number >= -0.5 && number <= 1.5
    ? number
    : undefined;
}

/** A decoration's size: a number of 0.05 to 1 (clamped); anything else is 0.5. */
export function decorationSize(
  value: string | number | null | undefined,
): number {
  const number =
    typeof value === "number" ? value : Number.parseFloat(value ?? "");
  if (!Number.isFinite(number)) return 0.5;
  return Math.min(1, Math.max(0.05, number));
}

/** A marker's attributes as a decoration; null when its anchor or source is not one. */
export function readDecoration(
  attributes: {
    src?: string | null;
    at?: string | null;
    size?: string | null;
    bleed?: string | null;
    x?: string | null;
    y?: string | null;
    flip?: string | null;
  },
  source: typeof resolveArtSource = resolveArtSource,
): Decoration | null {
  const at = (attributes.at ?? "").trim() as DecorationAnchor;
  if (!DECORATION_ANCHORS.includes(at)) return null;
  const src = source(attributes.src);
  if (!src) return null;
  const x = position(attributes.x),
    y = position(attributes.y);
  return {
    src,
    at,
    size: decorationSize(attributes.size),
    bleed: (attributes.bleed ?? "").trim() === "true",
    ...(x !== undefined && y !== undefined ? { x, y } : {}),
    ...((attributes.flip ?? "").trim() === "true" ? { flip: true } : {}),
  };
}

const percent = (share: number) => `${Number((share * 100).toFixed(3))}%`;
const mm = (length: number) => `${Number(length.toFixed(3))}mm`;

/**
 * Where the art of `decoration` sits inside its band, as inline CSS of an absolutely placed image
 * inside the band element (the band is the containing block; the art's width is the same share
 * of the page width as on a page, in millimetres, so a band and a page draw a piece alike).
 */
export function bandArtStyle(
  decoration: Pick<Decoration, "at" | "size" | "bleed" | "flip">,
): Record<string, string> {
  return flipped(bandArtPlace(decoration), decoration.flip);
}

function bandArtPlace(
  decoration: Pick<Decoration, "at" | "size" | "bleed">,
): Record<string, string> {
  const side = decoration.bleed ? mm(-MARGIN_MM.side) : "0";
  const width = mm(decoration.size * PAGE_MM.width);
  const middle = { top: "50%", transform: "translateY(-50%)" };
  const centre = { left: "50%", transform: "translateX(-50%)" };
  switch (decoration.at) {
    case "top-left":
      return { top: "0", left: side, width };
    case "top-right":
      return { top: "0", right: side, width };
    case "bottom-left":
      return { bottom: "0", left: side, width };
    case "bottom-right":
      return { bottom: "0", right: side, width };
    case "left-middle":
      return { ...middle, left: side, width };
    case "right-middle":
      return { ...middle, right: side, width };
    case "top":
      return { ...centre, top: "0", width };
    case "bottom":
      return { ...centre, bottom: "0", width };
    case "behind-next":
      return {
        top: "50%",
        left: side,
        right: side,
        width: "auto",
        transform: "translateY(-50%)",
      };
  }
}

/**
 * Where the art of `decoration` sits on its page, as inline CSS of an absolutely placed image
 * inside the page box (every length a share of the page box). `nextCenter` is the vertical centre
 * of the next figure or card on the page, a share of the page height (`behind-next`; absent:
 * the middle of the page).
 */
export function decorationStyle(
  decoration: Pick<Decoration, "at" | "size" | "bleed" | "x" | "y" | "flip">,
  nextCenter?: number | null,
): Record<string, string> {
  return flipped(decorationPlace(decoration, nextCenter), decoration.flip);
}

function decorationPlace(
  decoration: Pick<Decoration, "at" | "size" | "bleed" | "x" | "y">,
  nextCenter?: number | null,
): Record<string, string> {
  if (decoration.x !== undefined && decoration.y !== undefined)
    return {
      left: percent(decoration.x),
      top: percent(decoration.y),
      width: percent(decoration.size),
      transform: "translate(-50%, -50%)",
    };
  const side = decoration.bleed
    ? "0%"
    : percent(MARGIN_MM.side / PAGE_MM.width);
  const top = decoration.bleed ? "0%" : percent(MARGIN_MM.top / PAGE_MM.height);
  // The footer zone: bottom anchors stay above it, bleed or not.
  const bottom = percent(MARGIN_MM.bottom / PAGE_MM.height);
  const width = percent(decoration.size);
  switch (decoration.at) {
    case "top-left":
      return { top, left: side, width };
    case "top-right":
      return { top, right: side, width };
    case "bottom-left":
      return { bottom, left: side, width };
    case "bottom-right":
      return { bottom, right: side, width };
    case "left-middle":
      return { top: "50%", left: side, width, transform: "translateY(-50%)" };
    case "right-middle":
      return { top: "50%", right: side, width, transform: "translateY(-50%)" };
    case "top":
      return { top, left: "50%", width, transform: "translateX(-50%)" };
    case "bottom":
      return { bottom, left: "50%", width, transform: "translateX(-50%)" };
    case "behind-next": {
      const centre =
        typeof nextCenter === "number" && Number.isFinite(nextCenter)
          ? Math.min(1, Math.max(0, nextCenter))
          : 0.5;
      return {
        top: percent(centre),
        left: "0%",
        width: "100%",
        transform: "translateY(-50%)",
      };
    }
  }
}

/**
 * Which of a page's margin boxes a band fills: the top ones when it starts at the content top,
 * the bottom ones when it ends at the content bottom, all of them for a whole-page band. The
 * edges are page coordinates in CSS pixels (`EDGE_TOLERANCE_PX` of slack).
 */
export function bandEdges(band: {
  bandTop: number;
  bandBottom: number;
  areaTop: number;
  areaBottom: number;
  whole: boolean;
}): { top: boolean; bottom: boolean; all: boolean } {
  if (band.whole) return { top: true, bottom: true, all: true };
  return {
    top: band.bandTop - band.areaTop < EDGE_TOLERANCE_PX,
    bottom: band.areaBottom - band.bandBottom < EDGE_TOLERANCE_PX,
    all: false,
  };
}

const MIRROR: Partial<Record<DecorationAnchor, DecorationAnchor>> = {
  "top-left": "top-right",
  "top-right": "top-left",
  "bottom-left": "bottom-right",
  "bottom-right": "bottom-left",
  "left-middle": "right-middle",
  "right-middle": "left-middle",
};

export interface PlacedArt {
  art: string;
  at: DecorationAnchor;
  size: number;
  bleed: boolean;
  x?: number;
  y?: number;
  /** DG-178: the rule's index in the design's placement list. */
  rule?: number;
  /** DG-178: placed on an alternate turn (left and right swapped). */
  mirrored?: boolean;
  /** DG-328: the picture is mirrored (a zone's `flip`). */
  flip?: boolean;
  /** DG-598: a `closing` rule's art (a hand-placed centre is a place in the closing band). */
  closing?: boolean;
}

/** A rule's art, mirrored (left and right swapped) on an alternate turn. */
function placed(
  rule: DesignPlacement,
  index: number,
  mirrored: boolean,
): PlacedArt {
  const at = mirrored ? (MIRROR[rule.at] ?? rule.at) : rule.at;
  return {
    art: rule.art,
    at,
    size: decorationSize(rule.size),
    bleed: rule.bleed,
    ...(rule.x !== undefined && rule.y !== undefined
      ? { x: mirrored ? 1 - rule.x : rule.x, y: rule.y }
      : {}),
    ...((rule as ZonePlacement).flip === true ? { flip: true } : {}),
    rule: index,
    mirrored,
  };
}

/**
 * The art each of `count` chapter openers gets from the design's `chapter` rules, in order (an
 * empty list for an opener none places art on).
 */
export function chapterPlacements(
  count: number,
  placements: readonly DesignPlacement[],
): PlacedArt[][] {
  const rules = placements
    .map((rule, index) => ({ rule, index }))
    .filter(({ rule }) => rule.on === "chapter");
  return Array.from({ length: Math.max(0, Math.floor(count)) }, (_, opener) =>
    rules.flatMap(({ rule, index }) => {
      const every = Math.max(1, Math.floor(rule.every ?? 1));
      if (opener % every !== 0) return [];
      const turn = opener / every;
      return [placed(rule, index, rule.alternate === true && turn % 2 === 1)];
    }),
  );
}

/** The cover's art from the design's `cover` rules. */
export function coverPlacements(
  placements: readonly DesignPlacement[],
): PlacedArt[] {
  return placements.flatMap((rule, index) =>
    rule.on === "cover" ? [placed(rule, index, false)] : [],
  );
}

/** DG-581: the closing band's art from the design's `closing` rules. */
export function closingPlacements(
  placements: readonly DesignPlacement[],
): PlacedArt[] {
  return placements.flatMap((rule, index) =>
    rule.on === "closing"
      ? [{ ...placed(rule, index, false), closing: true }]
      : [],
  );
}

/** A decoration marker's attributes for `art` (the contract in the module comment). */
export function decorationMarker(art: PlacedArt): Record<string, string> {
  return {
    "data-slot": "atlas-decoration",
    "data-src": art.art,
    "data-at": art.at,
    "data-size": String(art.size),
    "data-bleed": art.bleed ? "true" : "false",
    ...(art.x !== undefined && art.y !== undefined
      ? { "data-x": String(art.x), "data-y": String(art.y) }
      : {}),
    ...(art.rule !== undefined ? { "data-rule": String(art.rule) } : {}),
    ...(art.mirrored ? { "data-mirrored": "true" } : {}),
    ...(art.flip ? { "data-flip": "true" } : {}),
    ...(art.closing ? { "data-closing": "true" } : {}),
    "aria-hidden": "true",
  };
}

// ── In the browser: the page handler's work ─────────────────────────────────

/**
 * Puts the design's chapter art into the chapter openers under `root` (the copy of the print view
 * that is laid out): a marker inside each top-level heading of the body that a rule places art
 * on. The headings are the ones the contents list (`data-print-heading`).
 */
export function insertChapterArt(
  root: ParentNode,
  placements: readonly DesignPlacement[],
): void {
  if (!placements.some((rule) => rule.on === "chapter")) return;
  const headings = Array.from(
    root.querySelectorAll<HTMLElement>(
      '[data-slot="document-print-body"] [data-print-heading]',
    ),
  );
  const level = (heading: HTMLElement) => Number(heading.tagName.slice(1)) || 7;
  const top = Math.min(...headings.map(level));
  const openers = headings.filter((heading) => level(heading) === top);
  const placed = chapterPlacements(openers.length, placements);
  openers.forEach((heading, index) => {
    for (const art of placed[index] ?? []) {
      const marker = heading.ownerDocument.createElement("span");
      for (const [name, value] of Object.entries(decorationMarker(art)))
        marker.setAttribute(name, value);
      heading.append(marker);
    }
  });
}

/** Node types `printsSomething` reads (literals: the unit tests' JSDOM has no global `Node`). */
const TEXT_NODE = 3;
const ELEMENT_NODE = 1;

/** What draws something on its own though it holds no text (`printsSomething`). */
const DRAWN =
  'img, svg, picture, canvas, video, iframe, table, hr, figure, [data-card], [data-slot="document-figure"]';

/**
 * DG-581: whether `node`, which follows the closing band, prints anything. A page break, a
 * decoration marker, a hidden element and an element with no text and nothing drawn print
 * nothing; text, a figure, a card, a list or a table do.
 */
function printsSomething(node: Node): boolean {
  if (node.nodeType === TEXT_NODE)
    return (node.textContent ?? "").trim() !== "";
  if (node.nodeType !== ELEMENT_NODE) return false;
  const element = node as HTMLElement;
  const slot = element.getAttribute("data-slot");
  if (slot === "atlas-pagebreak" || slot === "atlas-decoration") return false;
  if (element.hidden || element.style?.display === "none") return false;
  if ((element.textContent ?? "").trim() !== "") return true;
  return element.matches(DRAWN) || element.querySelector(DRAWN) !== null;
}

/**
 * DG-581: puts the design's closing art into the document's closing band under `root` (the copy
 * of the print view that is laid out): markers at the end of the body's last band, only when
 * nothing printed follows that band in the body (`printsSomething`). The markers are the band's
 * own pictures (`paintPageArt`), so the art sits under the band text and over its fill; a band
 * the layout splits keeps them in its last part. A design without `closing` rules, a body
 * without a band, or a band with text after it gets none.
 */
export function insertClosingArt(
  root: ParentNode,
  placements: readonly DesignPlacement[],
): void {
  const arts = closingPlacements(placements);
  if (!arts.length) return;
  const body = root.querySelector<HTMLElement>(
    '[data-slot="document-print-body"]',
  );
  if (!body) return;
  const bands = Array.from(
    body.querySelectorAll<HTMLElement>('[data-print-bleed="band"]'),
  ).filter((band) => !band.parentElement?.closest('[data-print-bleed="band"]'));
  const band = bands.at(-1);
  if (!band) return;
  for (
    let node: Node | null = band;
    node && node !== body;
    node = node.parentNode
  )
    for (let next = node.nextSibling; next; next = next.nextSibling)
      if (printsSomething(next)) return;
  // DG-598: the closing band clips its art to itself (`../print.css`).
  band.setAttribute("data-atlas-closing", "");
  for (const art of arts) {
    const marker = band.ownerDocument.createElement("span");
    for (const [name, value] of Object.entries(decorationMarker(art)))
      marker.setAttribute(name, value);
    band.append(marker);
  }
}

const NEXT_BLOCK = 'figure, [data-card], [data-slot="document-figure"]';
const TRANSPARENT = /^(?:transparent|rgba\(0,\s*0,\s*0,\s*0\))$/;

/** The next figure or card after `marker` in document order, within `area`. */
function nextBlock(marker: Element, area: Element): Element | null {
  for (const candidate of Array.from(area.querySelectorAll(NEXT_BLOCK)))
    if (
      marker.compareDocumentPosition(candidate) &
      Node.DOCUMENT_POSITION_FOLLOWING
    )
      return candidate;
  return null;
}

/** Whether nothing drawn stands before (`"before"`) or after (`"after"`) `element` on its page. */
function aloneOnPage(
  element: HTMLElement,
  content: HTMLElement,
  side: "before" | "after",
): boolean {
  let node: HTMLElement | null = element;
  while (node && node !== content) {
    let sibling =
      side === "before" ? node.previousElementSibling : node.nextElementSibling;
    while (sibling) {
      const el = sibling as HTMLElement;
      const marker =
        el.getAttribute("data-slot") === "atlas-decoration" ||
        el.getAttribute("data-slot") === "atlas-pagebreak" ||
        el.classList.contains("atlas-band-art");
      if (!marker && el.getBoundingClientRect().height > 0.5) return false;
      sibling =
        side === "before"
          ? sibling.previousElementSibling
          : sibling.nextElementSibling;
    }
    node = node.parentElement;
  }
  return true;
}

/**
 * DG-179: a band that opens a page starts at the content top (no gap above it), and one that
 * closes a page is moved down to the content bottom, so the page's margin boxes can take its
 * colour and the band meets the page edge as the sample whitepaper's opener and About band do. A
 * whole-page band is laid out by the stylesheet and left alone.
 */
function stickBand(
  band: HTMLElement,
  content: HTMLElement,
  view: Window | null,
): void {
  if (band.getAttribute("data-print-page") === "true") return;
  if (band.hasAttribute("data-split-from")) return;
  const first = aloneOnPage(band, content, "before");
  const last =
    !band.hasAttribute("data-split-to") && aloneOnPage(band, content, "after");
  if (first) band.style.marginTop = "0";
  if (!last) return;
  band.style.marginBottom = "0";
  const gap =
    content.getBoundingClientRect().bottom -
    band.getBoundingClientRect().bottom;
  if (gap <= EDGE_TOLERANCE_PX) return;
  const above = Number.parseFloat(
    view?.getComputedStyle(band).marginTop ?? "0",
  );
  band.style.marginTop = `${(Number.isFinite(above) ? above : 0) + gap}px`;
  band.setAttribute("data-atlas-stuck", "bottom");
}

let markerSerial = 0;
/** A marker's id for the art drawn for it (a band laid out again keeps one piece per marker). */
function markerId(marker: HTMLElement): string {
  let id = marker.getAttribute("data-art-id");
  if (!id) {
    id = String(++markerSerial);
    marker.setAttribute("data-art-id", id);
  }
  return id;
}

/**
 * Paints one laid-out page (`afterPageLayout`): marks which margin boxes its bands fill, with the
 * bands' colours, and draws its decorations as images over the page box, behind the content.
 */
export function everyPagePlacements(
  pageNumber: number,
  placements: readonly DesignPlacement[],
): PlacedArt[] {
  return placements.flatMap((rule, index) => {
    const start = rule.startPage ?? 1;
    const every = Math.max(1, Math.floor(rule.every ?? 1));
    if (
      rule.on !== "every" ||
      pageNumber < start ||
      pageNumber > (rule.endPage ?? Infinity) ||
      (pageNumber - start) % every
    )
      return [];
    return [
      placed(
        rule,
        index,
        rule.alternate === true && ((pageNumber - start) / every) % 2 === 1,
      ),
    ];
  });
}

export function paintPageArt(
  page: HTMLElement,
  placements: readonly DesignPlacement[] = [],
  sources: Readonly<Record<string, string | null>> = {},
  closingBottom?: number,
): void {
  const box = page.querySelector<HTMLElement>(".pagedjs_pagebox");
  const area = page.querySelector<HTMLElement>(".pagedjs_area");
  if (!box || !area) return;
  const boxRect = box.getBoundingClientRect();
  const view = page.ownerDocument.defaultView;
  // The content's own box: the page content less the footnote area at its foot.
  const content =
    area.querySelector<HTMLElement>(".pagedjs_page_content") ?? area;
  const root = page.querySelector<HTMLElement>('[data-slot="document-print"]');
  if (root?.dataset.design) page.dataset.atlasDesign = root.dataset.design;

  const bands = Array.from(
    area.querySelectorAll<HTMLElement>('[data-print-bleed="band"]'),
  );
  const closingEdge =
    typeof closingBottom === "number" &&
    Number.isFinite(closingBottom) &&
    closingBottom >= 0 &&
    closingBottom <= 80
      ? boxRect.bottom - closingBottom * (96 / 25.4)
      : undefined;
  for (const band of bands) {
    stickBand(band, content, view);
    // Keep the flow inside Paged.js's content column; move only its painted closing
    // band into the footer inset. A larger margin would create a phantom column.
    if (closingEdge !== undefined && band.dataset.atlasStuck === "bottom") {
      const shift = closingEdge - content.getBoundingClientRect().bottom;
      band.style.transform = `translateY(${shift}px)`;
    }
  }
  const areaRect = content.getBoundingClientRect();

  for (const band of bands) {
    const rect = band.getBoundingClientRect();
    const edges = bandEdges({
      bandTop: rect.top,
      bandBottom: rect.bottom,
      areaTop: areaRect.top,
      areaBottom: areaRect.bottom,
      whole: band.getAttribute("data-print-page") === "true",
    });
    const style = view?.getComputedStyle(band);
    const fill = style?.backgroundColor ?? "";
    if (!fill || TRANSPARENT.test(fill)) continue;
    const ink = style?.color ?? "";
    if (edges.all) {
      page.setAttribute("data-atlas-band-page", "");
      page.style.setProperty("--atlas-band-page-fill", fill);
    }
    if (edges.top) {
      page.setAttribute("data-atlas-band-top", "");
      page.style.setProperty("--atlas-band-top-fill", fill);
    }
    if (edges.bottom) {
      page.setAttribute("data-atlas-band-bottom", "");
      page.style.setProperty("--atlas-band-bottom-fill", fill);
      if (ink) page.style.setProperty("--atlas-band-bottom-ink", ink);
    }
  }

  // The document's own pictures first (null: its theme retires the piece), then the resolver's.
  const source = (src: string | null | undefined) =>
    src && Object.hasOwn(sources, src)
      ? (sources[src] ?? null)
      : resolveArtSource(src);
  const repeated = everyPagePlacements(
    Number(page.dataset.pageNumber),
    placements,
  ).map((art) => {
    const marker = page.ownerDocument.createElement("span");
    for (const [key, value] of Object.entries(decorationMarker(art)))
      marker.setAttribute(key, value);
    return marker;
  });
  for (const marker of [
    ...repeated,
    ...Array.from(
      area.querySelectorAll<HTMLElement>('[data-slot="atlas-decoration"]'),
    ),
  ]) {
    const decoration = readDecoration(
      {
        src: marker.getAttribute("data-src"),
        at: marker.getAttribute("data-at"),
        size: marker.getAttribute("data-size"),
        bleed: marker.getAttribute("data-bleed"),
        x: marker.getAttribute("data-x"),
        y: marker.getAttribute("data-y"),
        flip: marker.getAttribute("data-flip"),
      },
      source,
    );
    if (!decoration) continue;
    const band = marker.closest<HTMLElement>('[data-print-bleed="band"]');
    if (band) {
      // DG-178: artwork inside a band is drawn in the band, under its text (`print.css`).
      if (
        !band.querySelector(
          `.atlas-band-art[data-marker="${markerId(marker)}"]`,
        )
      ) {
        const art = page.ownerDocument.createElement("img");
        art.className = "atlas-band-art";
        art.alt = "";
        art.setAttribute("aria-hidden", "true");
        art.setAttribute("data-at", decoration.at);
        art.setAttribute("data-marker", markerId(marker));
        // Owner report 2026-10-21: a design rule's picture in a band carries its rule too, so
        // the edit layer can grab it.
        for (const name of [
          "data-rule",
          "data-mirrored",
          "data-src",
          "data-offset",
        ]) {
          const value = marker.getAttribute(name);
          if (value !== null) art.setAttribute(name, value);
        }
        art.decoding = "async";
        art.addEventListener(
          "error",
          () => pictureFailed(art, marker, source),
          {
            once: true,
          },
        );
        for (const [name, value] of Object.entries(bandArtStyle(decoration)))
          art.style.setProperty(name, value);
        // DG-598: a hand-placed closing zone's centre is a place in the closing band (the
        // sample band mapped onto this one), in the band's own layout pixels, so neither the
        // band's place on the page, its height nor the view's zoom moves it out of the band.
        if (
          decoration.x !== undefined &&
          decoration.y !== undefined &&
          marker.getAttribute("data-closing") === "true"
        ) {
          const share = closingBandShare(decoration.x, decoration.y);
          for (const name of ["right", "bottom", "transform"])
            art.style.removeProperty(name);
          art.style.setProperty(
            "left",
            `${Number((share.x * band.clientWidth).toFixed(3))}px`,
          );
          art.style.setProperty(
            "top",
            `${Number((share.y * band.clientHeight).toFixed(3))}px`,
          );
          art.style.setProperty(
            "transform",
            decoration.flip
              ? "translate(-50%, -50%) scaleX(-1)"
              : "translate(-50%, -50%)",
          );
        }
        // A hand-placed centre is a share of the page box; the band is the containing block.
        else if (
          decoration.x !== undefined &&
          decoration.y !== undefined &&
          boxRect.width > 0
        ) {
          const rect = band.getBoundingClientRect();
          const zoom = boxRect.width / box.offsetWidth || 1;
          for (const name of ["right", "bottom", "transform"])
            art.style.removeProperty(name);
          art.style.setProperty(
            "left",
            `${(boxRect.left + decoration.x * boxRect.width - rect.left) / zoom}px`,
          );
          art.style.setProperty(
            "top",
            `${(boxRect.top + decoration.y * boxRect.height - rect.top) / zoom}px`,
          );
          art.style.setProperty(
            "transform",
            decoration.flip
              ? "translate(-50%, -50%) scaleX(-1)"
              : "translate(-50%, -50%)",
          );
        }
        art.src = decoration.src;
        band.prepend(art);
      }
      continue;
    }
    let nextCenter: number | null = null;
    if (decoration.at === "behind-next" && boxRect.height > 0) {
      const next = nextBlock(marker, area)?.getBoundingClientRect();
      if (next)
        nextCenter =
          (next.top + next.height / 2 - boxRect.top) / boxRect.height;
    }
    const image = page.ownerDocument.createElement("img");
    image.className = "atlas-page-art";
    image.alt = "";
    image.setAttribute("aria-hidden", "true");
    image.setAttribute("data-at", decoration.at);
    // DG-178: which design rule drew it, for the paged view's edit layer.
    for (const name of [
      "data-rule",
      "data-mirrored",
      "data-src",
      "data-offset",
    ]) {
      const value = marker.getAttribute(name);
      if (value !== null) image.setAttribute(name, value);
    }
    image.decoding = "async";
    // A missing file draws nothing and holds nothing up; a cover logo draws its fallback.
    image.addEventListener(
      "error",
      () => pictureFailed(image, marker, source),
      {
        once: true,
      },
    );
    // DG-179: a design rule's foot art yields to text (owner report 2026-10-19: the chapter
    // data-lines ran through a page of numbered steps); the document's own decorations stay
    // where the author put them.
    if (
      !repeated.includes(marker) &&
      marker.hasAttribute("data-rule") &&
      decoration.at.startsWith("bottom")
    )
      image.addEventListener(
        "load",
        () => {
          if (contentBottom(area) > image.getBoundingClientRect().top)
            image.remove();
        },
        { once: true },
      );
    for (const [name, value] of Object.entries(
      decorationStyle(decoration, nextCenter),
    ))
      image.style.setProperty(name, value);
    image.src = decoration.src;
    box.append(image);
  }
}

/**
 * A painted picture whose file did not load. A decoration is removed: it draws nothing and holds
 * nothing up. A cover logo (DG-328 G, review G1: a marker with `data-logo`, `cover-logo.tsx`
 * `coverLogoMarker`) is never left as an empty place: its pack piece (`data-fallback`) is swapped
 * in once; when there is none, or it fails too, the picture goes and the base lockup its
 * placeholder holds (`data-logo-fallback`) shows in the family's place. A picture swaps at most
 * once (`data-logo-fell-back`), so a failing fallback cannot loop. `source` is the page's own
 * lookup, so the fallback too is the document's picture before the tenant default theme's.
 */
function pictureFailed(
  image: HTMLImageElement,
  marker: HTMLElement,
  source: typeof resolveArtSource,
): void {
  if (marker.hasAttribute("data-logo")) {
    const fallback = source(marker.getAttribute("data-fallback"));
    if (
      fallback &&
      !image.hasAttribute("data-logo-fell-back") &&
      image.getAttribute("src") !== fallback
    ) {
      image.setAttribute("data-logo-fell-back", "");
      image.setAttribute("data-src", marker.getAttribute("data-fallback")!);
      image.addEventListener(
        "error",
        () => pictureFailed(image, marker, source),
        {
          once: true,
        },
      );
      image.src = fallback;
      return;
    }
    marker.parentElement
      ?.querySelector<HTMLElement>("[data-logo-fallback]")
      ?.removeAttribute("hidden");
  }
  image.remove();
}

/** The lowest edge of the page's text and figures, in viewport pixels (0 for an empty page). */
function contentBottom(area: HTMLElement): number {
  let bottom = 0;
  for (const el of Array.from(
    area.querySelectorAll<HTMLElement>(
      "p, li, h1, h2, h3, h4, h5, h6, img:not(.atlas-page-art), table, blockquote, figcaption, [data-print-bleed]",
    ),
  )) {
    const rect = el.getBoundingClientRect();
    if (rect.height > 0 && rect.bottom > bottom) bottom = rect.bottom;
  }
  return bottom;
}
