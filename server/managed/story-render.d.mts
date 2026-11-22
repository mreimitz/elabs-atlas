/**
 * Types of story-render.mjs: the static slide renderer (DG-222 hardened check 7).
 *
 * Seam for DG-223 (the reveal player reuses this renderer instead of writing its own):
 * - `renderSlide` returns exactly ONE element, `<div class="pr-slide" …>…</div>`, laid out on the
 *   manifest's canvas (1920 × 1080 for the corporate template). The player wraps each in a
 *   reveal `<section>` and configures reveal with the canvas `width`/`height`, so the slide is
 *   scaled as a whole and the fixed zones keep their §4 positions.
 * - Builds are on the markup as data attributes: `data-reveal`, `data-only` and `data-animate`
 *   from a node's build, `data-fragment="true"` for `{.fragment}` list items and nodes.
 *   `options.annotate(node)` lets the player add the reveal classes (for example `fragment`) and
 *   `data-fragment-index` per node; `annotate` classes are the one place a class outside the
 *   issued vocabulary may appear, so the player owns their CSS.
 * - `data-id` carries the author's stable element id for auto-animate matching.
 * - `options.embed(node)` supplies live diagram/story embeds; without it an embed is a static
 *   placeholder `figure[data-embed]`.
 * - The stylesheet is shared: `presentationStylesheet(manifest)` gives the layered stack; the
 *   player adds only its engine CSS through the `engine` layer.
 */
import type { PresentationTreeNode } from "./story-compile.mjs";
import type { EngineStylesheet } from "./story-stylesheet.mjs";
import type {
  TemplateManifest,
  TemplateVocabulary,
} from "./story-template.mjs";

/** The only classes the renderer adds besides issued vocabulary classes (`pr-fixed-` is a prefix). */
export const STRUCTURAL_CLASSES: readonly string[];

export interface RenderSlideOptions {
  /** A URL for `design/<slug>` or `asset:<id>`, or null; only http(s), root-relative, blob: and data:image URLs are used. */
  resolve?: (ref: string) => string | null | undefined;
  /** The catalog SVG text of `set/name`, or null; inlined and recoloured by story-icons.mjs. */
  icon?: (ref: string) => string | null | undefined;
  /** The page number of the page-number zone; omitted when null. */
  number?: string | number | null;
  /** The text of the confidentiality zone. */
  confidentiality?: string | null;
  /** The presentation-wide footnote when the slide sets none. */
  footnote?: string | null;
  /** Trusted markup for an embed node (DG-223 live embeds), or null for the static placeholder. */
  embed?: (node: PresentationTreeNode) => string | null | undefined;
  /**
   * Extra attributes for a node: `data-*` keys (escaped) and `class` (space-separated names
   * matching `[a-z][a-z0-9-]*`). Called for the slide (its `data-*` only: the player's
   * `<section>` carries slide classes) and for every heading, primitive, box, embed and
   * container node. Markdown list items are not nodes; they carry `data-fragment` instead.
   */
  annotate?: (
    node: PresentationTreeNode,
  ) => Record<string, string | number | boolean> | null | undefined;
  /** Drop `:::internal` blocks (customer audiences). */
  omitInternal?: boolean;
  /** An icon cache shared between the slides of one presentation. */
  iconCache?: Map<string, string | null>;
  /** A precomputed `templateVocabulary(manifest)`. */
  vocabulary?: TemplateVocabulary | null;
}

/** Escapes text for an element body or a quoted attribute value. */
export function escapeHtml(value: unknown): string;

/**
 * Every icon reference `renderSlide` asks `icon(ref)` for in a slide node, deck or compiled tree:
 * primitive and part icons and the `data-icon` spans of free slide HTML (DG-418).
 */
export function slideIconRefs(tree: unknown): string[];

/** The markup of one compiled `slide` node: a single `.pr-slide` element, no script. */
export function renderSlide(
  slide: PresentationTreeNode,
  manifest: TemplateManifest,
  options?: RenderSlideOptions,
): string;

/** The renderer's CSS for the `layouts` layer, derived from the manifest; colours only as `var(--pr-<role>)`. */
export function rendererCss(manifest: TemplateManifest): string;

/**
 * The whole layered stylesheet for rendered slides; throws when a template part could escape its
 * layer. `engine` entries are what `buildStylesheet` reads: `{ css }` (wrapped in the engine
 * layer) or `{ href }` (an import into it).
 */
export function presentationStylesheet(
  manifest: TemplateManifest,
  options?: { engine?: EngineStylesheet[]; base?: string },
): string;

/** A self-contained static HTML page (no script, a CSP that allows none) holding the slides. */
export function slideDocument(input: {
  stylesheet: string;
  slides: string[];
  title?: string;
  lang?: string;
}): string;
