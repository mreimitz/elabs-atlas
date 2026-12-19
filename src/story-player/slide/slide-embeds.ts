/**
 * DG-224: diagrams inside a slide, the four modes of P16 (concept section 7), pure and DOM-free.
 * The slide renderer asks its `embed(node)` option for trusted markup (`renderSlide`); this
 * module writes that markup from pictures the caller has already drawn (`slide-embed-figures.ts`
 * draws them through the document figure pipeline), so the renderer stays synchronous and the
 * same markup serves Present, thumbnails and print.
 *
 * - `figure` (`::diagram` or `::story`): the drawn picture in the region. A `::story` figure with
 *   `step=n` draws that one step (as the expanded slides do), else the whole diagram.
 * - `stepping` (`::story`): one picture of the whole diagram for the opening (beat 0) and one
 *   frame per story step, stacked; the slide stepper marks them `before|current|after`
 *   (`slide-stepper.ts`) and the player CSS shows the whole picture at the opening and the
 *   current step's frame afterwards. A step frame is the figure pipeline's story step: its
 *   targets lit, every other node dimmed, its callout pins.
 * - `expand` (`::story`): the compiler expands the slide (`story-compile.mjs`); the authored slide
 *   draws the whole diagram as a figure, each derived slide its step (`mode=figure step=n`).
 * - `live`: the drawn picture inside a pan-and-zoom viewport (`slide-live-embed.ts` binds the
 *   pointer inside the region only); print and renders show the fitted picture, as the figure.
 *
 * - `::scene{ref scene}` (another story's scene, S23): drawn once as a figure. A diagram scene
 *   shows its drawing (`figure` markup), any other scene its tile (`sceneThumbnailSource`: the
 *   scene's type and title, DG-226 swaps in a picture). An unreadable story or scene draws the
 *   DG-288 placeholder card (`scenePlaceholderCard`, the description the stage and a document's
 *   story part draw), node by node with nothing of its own; the slide frames it by its classes.
 *
 * One beat per story step: `steppingStepCount` is the count a stepping embed steps through,
 * read from `resolveStory` output, the grain DG-290's diagram adapter uses for its beats (RS-26
 * study 5: one beat per `story.steps` entry), so one walkthrough step is one beat in both.
 */
import type { ResolvedStory } from "../../story/types";
import type { PlaceholderNode } from "../placeholder-adapter";
import { storyFirstStep } from "./slide-steps";
import {
  isFigureHero,
  isFigureStyle,
} from "../../illustration/figure/display.mjs";
import type { FigureDisplayOverride } from "../../managed/figures/figure-renderer";

/** The modes of a diagram embed on a slide (contract section 6: `::diagram` takes two). */
export const SLIDE_EMBED_MODES = {
  diagram: ["figure", "live"],
  story: ["figure", "stepping", "expand", "live"],
} as const;
export type SlideEmbedMode = "figure" | "live" | "stepping" | "expand";

/**
 * DG-475: a diagram embed's `figurestyle` / `figurehero`, a figure model's display over the
 * file's own (documents' meaning); words the dialect does not know are ignored (the compiler
 * refuses them). Undefined when the embed sets neither.
 */
export function embedDisplay(node: {
  name?: unknown;
  attributes?: unknown;
}): FigureDisplayOverride | undefined {
  if (node.name !== "diagram") return undefined;
  const a = (node.attributes ?? {}) as Record<string, unknown>;
  const style = isFigureStyle(a.figurestyle) ? a.figurestyle : undefined;
  const hero = isFigureHero(a.figurehero) ? a.figurehero : undefined;
  if (!style && !hero) return undefined;
  return { ...(style ? { style } : {}), ...(hero ? { hero } : {}) };
}

/** Marks a live embed's viewport, for `slide-live-embed.ts`. */
export const LIVE_EMBED_SELECTOR = '[data-embed-mode="live"]';

/** The number of story steps (beats) a stepping embed walks: one per resolved step. */
export function steppingStepCount(story: {
  readonly steps: ResolvedStory["steps"] | readonly unknown[];
}): number {
  return Array.isArray(story?.steps) ? story.steps.length : 0;
}

/** The embed fields this module reads of a compiled tree node. */
export interface EmbedNode {
  type?: unknown;
  name?: unknown;
  id?: unknown;
  attributes?: unknown;
  build?: unknown;
  /** DG-370: the element's link, `{ scene }` or `{ url }` (compiler `linkOf`). */
  link?: unknown;
}

const attributesOf = (node: EmbedNode): Record<string, string> =>
  node.attributes && typeof node.attributes === "object"
    ? (node.attributes as Record<string, string>)
    : {};

/** A diagram embed's mode, or null for a node this module does not draw. */
export function embedMode(node: EmbedNode): SlideEmbedMode | null {
  if (node?.type !== "embed") return null;
  if (node.name !== "diagram" && node.name !== "story") return null;
  const listed: readonly string[] = SLIDE_EMBED_MODES[node.name];
  const mode = attributesOf(node).mode ?? "figure";
  return listed.includes(mode) ? (mode as SlideEmbedMode) : null;
}

/** A one-step figure: `::story{mode=figure step=n}` (a derived slide of an expanded story). */
function figureStep(node: EmbedNode): number | null {
  const n = Number(attributesOf(node).step);
  return node.name === "story" && Number.isInteger(n) && n >= 1 ? n : null;
}

/** One picture an embed needs: the whole diagram, or one story step (1-based). */
export type EmbedPicture = { kind: "whole" } | { kind: "step"; step: number };

/** The pictures an embed draws, given its story's step count (stepping only reads it). */
export function embedPictures(
  node: EmbedNode,
  storySteps: number,
): EmbedPicture[] {
  const mode = embedMode(node);
  if (!mode) return [];
  if (mode === "stepping") {
    const steps: EmbedPicture[] = [];
    for (let step = 1; step <= storySteps; step++)
      steps.push({ kind: "step", step });
    return [{ kind: "whole" }, ...steps];
  }
  const step = mode === "figure" ? figureStep(node) : null;
  return [step === null ? { kind: "whole" } : { kind: "step", step }];
}

/** A drawn picture: an object URL of its SVG (never inline markup) and its size. */
export interface DrawnPicture {
  url: string;
  width: number;
  height: number;
}

/** What the caller drew for one embed. */
export interface DrawnEmbed {
  /** The part's title: the pictures' text alternative when the embed has no caption. */
  title: string;
  whole: DrawnPicture | null;
  /** Step frames by 1-based step number. */
  steps: ReadonlyMap<number, DrawnPicture>;
}

const escape = (text: unknown) =>
  String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const img = (
  picture: DrawnPicture,
  alt: string,
  extra: string,
  part = "picture",
) =>
  `<img data-part="${part}" src="${escape(picture.url)}" width="${Math.round(picture.width)}" height="${Math.round(picture.height)}" alt="${escape(alt)}" draggable="false"${extra}>`;

const SCENE_ID = /^[a-z][a-z0-9-]*$/;

/**
 * DG-370: an embed's link (linkElement) as the renderer writes it for any element:
 * `data-link-scene` for a scene of the story, `data-link-url` for a web address.
 */
export function linkAttributes(node: EmbedNode): string {
  const { link } = node;
  if (!link || typeof link !== "object") return "";
  const { scene, url } = link as { scene?: unknown; url?: unknown };
  if (typeof scene === "string" && SCENE_ID.test(scene))
    return ` data-link-scene="${escape(scene)}"`;
  if (typeof url === "string" && /^https?:\/\//i.test(url))
    return ` data-link-url="${escape(url)}"`;
  return "";
}

/**
 * The trusted markup of a diagram embed, or null to keep the renderer's placeholder (a mode
 * this module does not draw, or nothing drawn yet). The figure carries `data-id`, the node's
 * builds (`data-reveal`, `data-only`, `data-animate`) and its link (`linkAttributes`) as the
 * renderer writes them for any element.
 */
export function slideEmbedMarkup(
  node: EmbedNode,
  drawn: DrawnEmbed | null,
): string | null {
  const mode = embedMode(node);
  if (!mode || !drawn) return null;
  const a = attributesOf(node);
  const caption = a.caption?.trim() ?? "";
  const alt = caption || drawn.title;
  const id = typeof node.id === "string" ? ` data-id="${escape(node.id)}"` : "";
  const build =
    node.build && typeof node.build === "object"
      ? (node.build as Record<string, unknown>)
      : {};
  const builds = ["reveal", "only", "animate"]
    .filter((key) => typeof build[key] === "string")
    .map((key) => ` data-${key}="${escape(build[key])}"`)
    .join("");
  // DG-464: a diagram fitted to its region says so (only then, so other markup is unchanged).
  const fit =
    node.name === "diagram" && a.fit === "region"
      ? ' data-embed-fit="region"'
      : "";
  const head = `data-embed="${escape(node.name)}" data-embed-mode="${mode}"${fit}${a.ref ? ` data-ref="${escape(a.ref)}"` : ""}${id}${builds}${linkAttributes(node)}`;
  const figcaption = caption
    ? `<figcaption data-part="caption">${escape(caption)}</figcaption>`
    : "";

  if (mode === "stepping") {
    if (!drawn.whole) return null;
    const first = storyFirstStep(a.step);
    const frames = [...drawn.steps.entries()]
      .sort(([x], [y]) => x - y)
      .map(([step, picture]) =>
        img(
          picture,
          `${alt}, step ${step}`,
          ` data-story-step="${step}" data-story-role="frame"`,
          "frame",
        ),
      )
      .join("");
    return `<figure ${head} data-story-stepping="true" data-story-first="${first}"><div data-part="frames">${img(drawn.whole, alt, ' data-story-role="whole"', "frame")}${frames}</div>${figcaption}</figure>`;
  }

  const step = mode === "figure" ? figureStep(node) : null;
  const picture = step === null ? drawn.whole : drawn.steps.get(step);
  if (!picture) return null;
  const stepAttr = step === null ? "" : ` data-story-step-shown="${step}"`;
  if (mode === "live")
    return `<figure ${head} data-lens="${a.lens === "technical" ? "technical" : "visual"}"${displayAttributes(node)} data-embed-live="true"><div data-part="viewport">${img(picture, alt, "")}</div>${figcaption}</figure>`;
  // `figure`, and `expand` on its authored slide: the whole diagram.
  return `<figure ${head}${stepAttr}><div data-part="frames">${img(picture, alt, "", "frame")}</div>${figcaption}</figure>`;
}

/** DG-475: the display words a live embed's source is looked up by (only when set). */
function displayAttributes(node: EmbedNode): string {
  const display = embedDisplay(node);
  return (
    (display?.style ? ` data-figurestyle="${display.style}"` : "") +
    (display?.hero ? ` data-figurehero="${display.hero}"` : "")
  );
}

/**
 * DG-575: the trusted markup of a diagram embed this reader may not see: the neutral card and the
 * slide's own caption, with nothing of the diagram. Always a figure: nothing to step or to pan.
 */
export function refusedEmbedMarkup(
  node: EmbedNode,
  card: PlaceholderNode,
): string | null {
  if (!embedMode(node)) return null;
  const a = attributesOf(node);
  const caption = a.caption?.trim() ?? "";
  const id = typeof node.id === "string" ? ` data-id="${escape(node.id)}"` : "";
  const build =
    node.build && typeof node.build === "object"
      ? (node.build as Record<string, unknown>)
      : {};
  const builds = ["reveal", "only", "animate"]
    .filter((key) => typeof build[key] === "string")
    .map((key) => ` data-${key}="${escape(build[key])}"`)
    .join("");
  const figcaption = caption
    ? `<figcaption data-part="caption">${escape(caption)}</figcaption>`
    : "";
  return `<figure data-embed="${escape(node.name)}" data-embed-mode="figure"${a.ref ? ` data-ref="${escape(a.ref)}"` : ""}${id}${builds}${linkAttributes(node)}>${placeholderMarkup(card)}${figcaption}</figure>`;
}

/** Whether `node` is a `::scene` embed (one scene of another story, S23). */
export function isSceneEmbed(node: EmbedNode): boolean {
  return node?.type === "embed" && node.name === "scene";
}

/**
 * Whether `node` is a `::slide{ref n}` embed (DG-224, RS-18 template contract): slide `n` of
 * another story, drawn as that slide's scene is for `::scene`.
 */
export function isSlideEmbed(node: EmbedNode): boolean {
  return node?.type === "embed" && node.name === "slide";
}

/**
 * What was drawn for one `::scene` embed. `placeholder`: the scene (or its story) cannot be
 * read; `card` is the DG-288 description (`scenePlaceholderCard`), `status` the server's
 * placeholder status, null when the story itself could not be read.
 */
export type DrawnScene =
  | { kind: "figure"; title: string; picture: DrawnPicture }
  | { kind: "tile"; label: string; title: string; type: string }
  | { kind: "placeholder"; status: string | null; card: PlaceholderNode };

/**
 * Writes a placeholder card as trusted markup, node by node as `mountPlaceholderCard` builds it
 * (tag, class, role, accessible name, tab index, text): every value escaped, nothing added.
 */
function placeholderMarkup(node: PlaceholderNode): string {
  const attrs = [
    ` class="${escape(node.className)}"`,
    node.role ? ` role="${escape(node.role)}"` : "",
    node.label !== undefined ? ` aria-label="${escape(node.label)}"` : "",
    node.tabIndex !== undefined
      ? ` tabindex="${Math.trunc(Number(node.tabIndex)) || 0}"`
      : "",
  ].join("");
  const body =
    node.text !== undefined
      ? escape(node.text)
      : node.children.map(placeholderMarkup).join("");
  // The card's tags are typed constants; checked again here because this is markup.
  const tag = node.tag === "p" ? "p" : "div";
  return `<${tag}${attrs}>${body}</${tag}>`;
}

/**
 * The trusted markup of a `::scene` embed, or null to keep the renderer's placeholder (nothing
 * drawn: the story or the scene cannot be read). Builds and `data-id` as for a diagram embed.
 * DG-224: a `::slide` embed the same way, as `data-embed="slide"` with its `data-n`.
 */
export function sceneEmbedMarkup(
  node: EmbedNode,
  drawn: DrawnScene | null,
): string | null {
  const slide = isSlideEmbed(node);
  if (!(slide || isSceneEmbed(node)) || !drawn) return null;
  const a = attributesOf(node);
  const caption = a.caption?.trim() ?? "";
  const id = typeof node.id === "string" ? ` data-id="${escape(node.id)}"` : "";
  const build =
    node.build && typeof node.build === "object"
      ? (node.build as Record<string, unknown>)
      : {};
  const builds = ["reveal", "only", "animate"]
    .filter((key) => typeof build[key] === "string")
    .map((key) => ` data-${key}="${escape(build[key])}"`)
    .join("");
  const named = slide
    ? ` data-n="${escape(a.n ?? "1")}"`
    : a.scene
      ? ` data-scene="${escape(a.scene)}"`
      : "";
  const head = `data-embed="${slide ? "slide" : "scene"}" data-embed-mode="figure"${a.ref ? ` data-ref="${escape(a.ref)}"` : ""}${named}${id}${builds}${linkAttributes(node)}`;
  const figcaption = caption
    ? `<figcaption data-part="caption">${escape(caption)}</figcaption>`
    : "";
  if (drawn.kind === "placeholder")
    return `<figure ${head}${drawn.status ? ` data-scene-status="${escape(drawn.status)}"` : ""}>${placeholderMarkup(drawn.card)}${figcaption}</figure>`;
  if (drawn.kind === "figure")
    return `<figure ${head} data-scene-type="diagram"><div data-part="frames">${img(drawn.picture, caption || drawn.title, "", "frame")}</div>${figcaption}</figure>`;
  // Plain card for now (owner, 2026-11-06): poster/thumbnail from DG-226/DG-293 when available.
  return `<figure ${head} data-scene-type="${escape(drawn.type)}"><div data-part="tile" role="group" aria-label="${escape(`${drawn.label}. ${drawn.title}`)}"><span data-part="tile-label">${escape(drawn.label)}</span><span data-part="tile-title">${escape(drawn.title)}</span></div>${figcaption}</figure>`;
}

/** DG-554: whether `node` is a `::chart-asset` embed (a saved chart, drawn static). */
export function isChartEmbed(node: EmbedNode): boolean {
  return node?.type === "embed" && node.name === "chart-asset";
}

/** Whether `node` is an embed the hosted figures draw (and so needs the resolved references). */
export function isDrawnEmbed(node: EmbedNode): boolean {
  return (
    embedMode(node) !== null ||
    isSceneEmbed(node) ||
    isSlideEmbed(node) ||
    isChartEmbed(node)
  );
}

/**
 * DG-575: something a slide places could not be read for print. It carries no HTTP status of its
 * own: to the print page a slide's 403 or 404 means the story itself can no longer be read.
 */
export class PlacedReadError extends Error {
  constructor(cause: unknown) {
    super("Something placed on the slide could not be read.", { cause });
    this.name = "PlacedReadError";
  }
}

/**
 * Whether `error` is a read that failed (an API refusal, which carries its status, or a file the
 * browser could not load), not a part that was read and cannot be drawn.
 */
export const isFailedRead = (error: unknown): boolean =>
  typeof (error as { status?: unknown } | null)?.status === "number" ||
  error instanceof TypeError;

/**
 * DG-554: the element a placed chart is drawn in. The hosted figures define it
 * (`managed/figures/slide-charts.tsx`); the slide only writes it, with the key of the chart text
 * the caller registered, and sees it as an empty box until then.
 */
export const SLIDE_CHART_ELEMENT = "slide-chart-sheet";

/**
 * What was drawn for one `::chart-asset`: `chart`, the key its text is registered under (the
 * element draws it) and the chart's title; `placeholder`, the card of a chart this reader may not
 * see (or one that could not be read), with nothing of the chart.
 */
export type DrawnChart =
  | { kind: "chart"; key: string; title: string }
  | { kind: "placeholder"; status: string | null; card: PlaceholderNode };

/**
 * DG-554: the trusted markup of a `::chart-asset`, or null to keep the renderer's placeholder
 * (nothing drawn: the save has not resolved it yet). The reference's own `title` and
 * `description` stand above the chart and `caption` below it, as in a document; builds,
 * `data-id` and the link as for a diagram embed.
 */
export function chartEmbedMarkup(
  node: EmbedNode,
  drawn: DrawnChart | null,
): string | null {
  if (!isChartEmbed(node) || !drawn) return null;
  const a = attributesOf(node);
  const caption = a.caption?.trim() ?? "";
  const title = a.title?.trim() ?? "";
  const description = a.description?.trim() ?? "";
  const id = typeof node.id === "string" ? ` data-id="${escape(node.id)}"` : "";
  const build =
    node.build && typeof node.build === "object"
      ? (node.build as Record<string, unknown>)
      : {};
  const builds = ["reveal", "only", "animate"]
    .filter((key) => typeof build[key] === "string")
    .map((key) => ` data-${key}="${escape(build[key])}"`)
    .join("");
  const head = `data-embed="chart-asset" data-embed-mode="figure"${a.ref ? ` data-ref="${escape(a.ref)}"` : ""}${id}${builds}${linkAttributes(node)}`;
  const figcaption = caption
    ? `<figcaption data-part="caption">${escape(caption)}</figcaption>`
    : "";
  if (drawn.kind === "placeholder")
    return `<figure ${head}${drawn.status ? ` data-chart-status="${escape(drawn.status)}"` : ""}>${placeholderMarkup(drawn.card)}${figcaption}</figure>`;
  const heading =
    title || description
      ? `<div data-part="chart-heading">${title ? `<p data-part="chart-title">${escape(title)}</p>` : ""}${description ? `<p data-part="chart-description">${escape(description)}</p>` : ""}</div>`
      : "";
  const label = caption || title || drawn.title;
  return `<figure ${head} role="group" aria-label="${escape(label)}">${heading}<div data-part="frames"><${SLIDE_CHART_ELEMENT} data-chart="${escape(drawn.key)}"${a.heading === "false" ? ' data-heading="false"' : ""}></${SLIDE_CHART_ELEMENT}></div>${figcaption}</figure>`;
}

/**
 * The player CSS for diagram embeds (engine layer, with `slidePlayerCss`). The template's own
 * `[data-embed]` rule centres an embed's children (`align-items: center`) and wins over this
 * layer, so the picture box stretches itself (`align-self`, `width`): a live viewport holds only
 * an absolutely placed picture and would otherwise collapse to no width.
 * Its texts keep the ink of the surface the slide stands on, the one colour a design promises to be
 * readable there: a role such as `muted` is made for the light surface only.
 */
export function slideEmbedCss(): string {
  return `
[data-embed-mode] { border: none !important; display: flex; flex-direction: column; align-items: stretch; justify-content: center; gap: 12px; margin: 0; width: 100%; height: 100%; min-height: 0; }
[data-embed-mode] > figcaption { flex: none; text-align: center; font-size: 22px; line-height: 1.3; }
[data-embed-mode] [data-part="frames"], [data-embed-mode] [data-part="viewport"] { position: relative; flex: 1 1 auto; align-self: stretch; width: 100%; min-height: 0; display: grid; }
[data-embed-mode] [data-part="frames"] > img { grid-area: 1 / 1; width: 100%; height: 100%; min-height: 0; object-fit: contain; }
[data-story-role="frame"][data-sv-story] { visibility: hidden !important; opacity: 0 !important; }
[data-story-role="frame"][data-sv-story="current"] { visibility: visible !important; opacity: 1 !important; animation: sv-appear var(--sv-build) var(--sv-ease) both; }
[data-story-stepping][data-sv-position]:not([data-sv-position="0"]) [data-story-role="whole"] { visibility: hidden !important; }
[data-embed-live] [data-part="viewport"] { overflow: hidden; cursor: grab; touch-action: none; }
[data-embed-live] [data-part="viewport"][data-dragging] { cursor: grabbing; }
[data-embed-live] [data-part="picture"] { position: absolute; left: 0; top: 0; max-width: none; transform-origin: 0 0; }
[data-embed-live] [data-part="viewport"][data-live-canvas="ready"] [data-part="picture"] { visibility: hidden; }
:is([data-embed="scene"], [data-embed="slide"]) [data-part="tile"] { flex: 1 1 auto; align-self: stretch; min-height: 0; display: flex; flex-direction: column; justify-content: space-between; gap: 16px; box-sizing: border-box; padding: 32px; border: 2px solid color-mix(in srgb, currentColor 18%, transparent); border-radius: 16px; overflow: hidden; }
:is([data-embed="scene"], [data-embed="slide"]) [data-part="tile-label"] { align-self: flex-start; padding: 4px 14px; border: 2px solid color-mix(in srgb, currentColor 25%, transparent); border-radius: 999px; font-size: 20px; line-height: 1.3; }
:is([data-embed="scene"], [data-embed="slide"]) [data-part="tile-title"] { font-size: 36px; font-weight: 600; line-height: 1.2; overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; }
[data-embed-mode] .story-placeholder { flex: 1 1 auto; align-self: stretch; min-height: 0; display: flex; flex-direction: column; justify-content: center; align-items: center; gap: 12px; box-sizing: border-box; padding: 32px; border: 2px dashed color-mix(in srgb, currentColor 25%, transparent); border-radius: 16px; text-align: center; overflow: hidden; outline: none; }
[data-embed-mode] .story-placeholder-title { margin: 0; font-size: 32px; font-weight: 600; line-height: 1.2; }
[data-embed-mode] .story-placeholder-text { margin: 0; max-width: 40em; font-size: 24px; line-height: 1.35; overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 4; overflow: hidden; }
[data-embed="chart-asset"] [data-part="chart-heading"] { flex: none; display: flex; flex-direction: column; gap: 4px; }
[data-embed="chart-asset"] [data-part="chart-title"] { margin: 0; font-size: 28px; font-weight: 600; line-height: 1.25; }
[data-embed="chart-asset"] [data-part="chart-description"] { margin: 0; font-size: 22px; line-height: 1.35; }
[data-embed="chart-asset"] ${SLIDE_CHART_ELEMENT} { grid-area: 1 / 1; position: relative; display: block; width: 100%; height: 100%; min-height: 0; overflow: hidden; }
@media print {
  [data-embed-live] [data-part="viewport"] { cursor: auto; }
  [data-embed-live] slot[data-part="live-canvas"] { display: none; }
  [data-embed-live] [data-part="viewport"][data-live-canvas="ready"] [data-part="picture"] { visibility: visible; }
}
`;
}
