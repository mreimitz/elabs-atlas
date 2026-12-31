/**
 * DG-137 D7a: a document's embed directives in the safe Markdown renderer, and the small "changed
 * since approval" control of a publication. The extension replaces each embed leaf directive with
 * an `atlasEmbed` node that carries only its model entry (`document-embeds.ts`), so a restricted
 * part's placeholder has nothing to show but its status. DG-138: each node renders the embed
 * dispatcher (`figures/document-embed.tsx`): a figure where one exists, else the placeholder
 * (`figures/embed-placeholder.tsx`, re-exported here).
 * The caller supplies the text and the references (it owns fetching and memoizing); build the
 * extension with `useMemo` over `[text, references]` so the text is parsed once.
 *
 * DG-138 step 7: an override container (`:::diagram`, `:::story`, `:::element`, `:::catalog`)
 * becomes an `atlasEmbed` node too, keeping its body (drawn by the safe renderer) for the figure
 * or card to show in place of the source text it replaces. Each embed node records the level of
 * the heading it stands under (`under`, 0 before the first heading), which an included
 * documentation's headings are shifted below. `documentBodyExtension` also draws each
 * `:::internal` block with its "Internal" mark; `documentEmbedsExtension` leaves those blocks as
 * they are.
 *
 * Nesting follows the Atlas grammar. A `:::` line closes the innermost open container there, but
 * the Markdown parser checks the outermost container's closing fence first, so a `:::` meant for
 * an inner container ends the outer one too, and the rest of the outer one's content follows it
 * as document text, with its own `:::` line read as text (a paragraph of its own, or a line of the
 * paragraph next to it). Before anything is drawn, each of these closing lines is cut out of the
 * text it was read into: a paragraph is split at it. Then each override container and `:::internal`
 * block takes back the following nodes up to its closing line, as long as a node ends by that
 * line: one running past it (an open code block, a list going on) stays outside, as before.
 * Inner containers are then fixed the same way.
 *
 * DG-142: with an `include` builder (`BodyExtensionOptions`), each include is drawn inside
 * `IncludeHost`, which hands the builder (and the include path, starting at the page's document)
 * to the include component by context: that component cannot import this file, which imports
 * the embed dispatcher that imports it.
 */
import { Children, Fragment, type ReactNode } from "react";
import { Button, Text } from "@elabs-ai/components-ui";
import type {
  MarkdownExtension,
  MarkdownNode,
} from "../documentation/documentation-markdown";
import {
  documentBodyModel,
  type DocumentReferences,
  type EmbedEntry,
  type EmbedRequest,
  type PublicationView,
} from "./document-embeds";
import { DiagramViewFigure, DocumentEmbed } from "./figures/document-embed";
import {
  IncludeHost,
  type IncludeExtensions,
} from "./figures/document-include";
import { DOCUMENT_EMBED_LABELS } from "./figures/embed-placeholder";
import { InternalBlock } from "./figures/internal-mark";
import { StructureBlockView } from "./figures/structure-block";
import { FaqBlock, FaqItem, type FaqQuestion } from "./blocks/faq-block";
import {
  GalleryBlock,
  GalleryItemView,
  type GalleryItem,
} from "./blocks/gallery-block";
import { framingOf, type Framing } from "./figures/framing";
import { slotsOf, type IllustrationSlots } from "../illustration/inline";
import { decodeValue } from "./document-embeds";
import type { StructureBlock } from "./document-embeds";
import {
  brandBlocksOf,
  type BrandBlockModel,
} from "../document-editor/blocks/brand-blocks";
import { BrandBlockView } from "../document-editor/blocks/brand-block-views";
import {
  GALLERY_ITEMS,
  IMAGE_SRC,
} from "../../server/managed/document-references.mjs";
import {
  DecorationMarkerView,
  documentDecorations,
  documentDecorationAttributes,
} from "./figures/decoration";
import type { DecorationMarker } from "../catalog/design-catalog";
import { documentBlocksOf } from "../document-editor/blocks/block-assets";
import { DocumentBlock } from "./figures/document-block";
import { assetSourceOf } from "./document-asset-images-extension";

/** DG-165: a `::block{ref="blk/<id>"}` in the drawn tree, read by `DocumentBlock`. */
interface DocumentBlockNode extends MarkdownNode {
  type: "atlasDocumentBlock";
  blockId: string;
  internal: boolean;
  /** Where the `::block` starts in the whole text (a diagram view's figure key). */
  offset: number;
}

/**
 * A document block's node, built outside the tree walk so the walk's own frame stays small: it
 * recurses once per nested block (`documentation-markdown-depth.test.mjs`).
 */
function documentBlockNode(
  block: {
    blockId: string;
    internal: boolean;
  },
  offset: number,
): DocumentBlockNode {
  return {
    type: "atlasDocumentBlock",
    blockId: block.blockId,
    internal: block.internal,
    offset,
  } as DocumentBlockNode;
}

/** DG-168: a `::decoration` in the drawn tree: its marker, or null for an unknown piece. */
interface DecorationNode extends MarkdownNode {
  type: "atlasDecoration";
  marker: DecorationMarker | null;
  /** DG-569: its attributes, placed again with the document's own design artwork. */
  attributes?: Readonly<Record<string, string | undefined>>;
  /** DG-178: the directive's start offset, so the paged view's edit layer can write it back. */
  offset: number;
}

/** DG-161: a Markdown image node carrying a `::image` directive's framing. */
export interface FramedImageNode extends MarkdownNode {
  type: "image";
  url: string;
  alt: string;
  atlasFraming: Framing;
  atlasCaption?: string;
  /** DG-177: the picture's own title and description, drawn above it. */
  atlasTitle?: string;
  atlasDescription?: string;
  /** DG-170: the illustration slots of a contract SVG source. */
  atlasSlots?: IllustrationSlots;
}

/** DG-159: a structure directive in the drawn tree. */
interface StructureNode extends MarkdownNode {
  type: "atlasStructure";
  block: StructureBlock;
  /** A grid's column count (its `column` children). */
  count?: number;
}

/** DG-162: a hero, chart or data table in the drawn tree; a hero's picture is its child. */
interface BrandBlockNode extends MarkdownNode {
  type: "atlasBrandBlock";
  block: BrandBlockModel;
}

/** DG-250: a `:::faq` in the drawn tree; its children are leading nodes, then `atlasFaqItem`s. */
interface FaqNode extends MarkdownNode {
  type: "atlasFaq";
  block: StructureBlock;
  keys: string[];
}

/** DG-250: one question; its two children are the question's words and the answer. */
interface FaqItemNode extends MarkdownNode {
  type: "atlasFaqItem";
  item: FaqQuestion;
}

/**
 * DG-252: a `:::gallery` in the drawn tree; its children are `atlasGalleryItem`s, then
 * `atlasGalleryRest` holding anything that is not an item (the grammar reports it).
 */
interface GalleryNode extends MarkdownNode {
  type: "atlasGallery";
  block: StructureBlock;
  /** Where the gallery starts in the text. */
  at: number | undefined;
}

/** DG-252: one item of a gallery; its one child is the drawn figure. */
interface GalleryItemNode extends MarkdownNode {
  type: "atlasGalleryItem";
  item: GalleryItem;
}

/**
 * DG-252: a gallery's drawn children as its items: an image, diagram, story or element figure
 * each, labelled by its title, else its caption, else its target's title (a picture: its alt
 * text). Everything else is kept, after the items.
 */
function galleryNode(
  block: StructureBlock,
  at: number | undefined,
  children: MarkdownNode[],
): GalleryNode {
  const items: MarkdownNode[] = [];
  const rest: MarkdownNode[] = [];
  for (const child of children) {
    const entry =
      child.type === "atlasEmbed" ? (child as EmbedNode).entry : undefined;
    const image =
      child.type === "image" && "atlasFraming" in child
        ? (child as FramedImageNode)
        : undefined;
    const item =
      (entry &&
        (GALLERY_ITEMS as readonly string[]).includes(entry.directive)) ||
      image;
    if (!item) {
      rest.push(child);
      continue;
    }
    const title = entry ? entry.attributes?.title : image?.atlasTitle;
    const caption = entry ? entry.attributes?.caption : image?.atlasCaption;
    const label =
      title || caption || (entry ? entry.target?.title : image?.alt) || "";
    items.push({
      type: "atlasGalleryItem",
      item: {
        index: items.length,
        ...(label ? { label } : {}),
        ...(title && caption ? { sub: caption } : {}),
        ...(entry?.directive === "story" && !entry.attributes?.step
          ? { expands: true }
          : {}),
      },
      children: [child],
    } as GalleryItemNode);
  }
  return {
    type: "atlasGallery",
    block,
    at,
    children: [
      ...items,
      ...(rest.length ? [{ type: "atlasGalleryRest", children: rest }] : []),
    ],
  };
}

/**
 * DG-250: a faq's drawn children as questions: each heading the grammar reads as a question opens
 * one, and the nodes up to the next question are its answer. Nodes before the first stay as they
 * are (the grammar warns when there is no question at all).
 */
function faqNode(
  block: StructureBlock,
  children: MarkdownNode[],
  questionAt: (node: MarkdownNode) => string | null | undefined,
): FaqNode {
  const out: MarkdownNode[] = [];
  const keys: string[] = [];
  let answer: MarkdownNode[] | null = null;
  for (const child of children) {
    const id = child.type === "heading" ? questionAt(child) : undefined;
    if (id === undefined) {
      (answer ?? out).push(child);
      continue;
    }
    const key = id ?? `question-${keys.length + 1}`;
    keys.push(key);
    answer = [];
    out.push({
      type: "atlasFaqItem",
      item: {
        key,
        depth: child.depth ?? 1,
        line: (child as Positioned).position?.start?.line,
      },
      children: [
        { type: "atlasFaqPart", children: child.children ?? [] },
        { type: "atlasFaqPart", children: answer },
      ],
    } as FaqItemNode);
  }
  return { type: "atlasFaq", block, keys, children: out };
}

/**
 * DG-249: a picture that fills its block (a band's or a dark quote's `image`, an
 * `::image{background=true}` leaf, a hero's fill); its image node is resolved like any other.
 */
export interface BackgroundNode extends MarkdownNode {
  type: "atlasBackground";
}

export function backgroundNode(src: string): BackgroundNode {
  return {
    type: "atlasBackground",
    children: [{ type: "image", url: src, alt: "" }],
  };
}

/** The `image` attribute a band or a dark quote fills with (contract §1), when it is one. */
function backgroundOf(block: StructureBlock): string | null {
  const src = block.attributes.image;
  if (!src || !IMAGE_SRC.test(src)) return null;
  if (block.name === "band") return src;
  return block.name === "quote" && block.attributes.tone === "dark"
    ? src
    : null;
}

/** A hero's children: its picture's image node, then its fill (`BackgroundNode`). */
function brandBlockNode(block: BrandBlockModel): BrandBlockNode {
  return {
    type: "atlasBrandBlock",
    block,
    children:
      block.kind === "hero"
        ? [
            ...(block.picture
              ? [
                  {
                    type: "image",
                    url: block.picture.src,
                    alt: block.picture.alt,
                  },
                ]
              : []),
            ...(block.background ? [backgroundNode(block.background.src)] : []),
          ]
        : [],
  };
}

/** A hero's drawn children split into its picture and its fill (`brandBlockNode`'s order). */
export function heroParts(
  block: BrandBlockModel,
  children: ReactNode,
): { picture?: ReactNode; background?: ReactNode } {
  if (block.kind !== "hero") return {};
  const drawn = Array.isArray(children) ? children : [children];
  return {
    picture: block.picture ? drawn[0] : undefined,
    background: block.background ? drawn[block.picture ? 1 : 0] : undefined,
  };
}

export {
  DOCUMENT_EMBED_LABELS,
  EmbedPlaceholder,
} from "./figures/embed-placeholder";

const L = DOCUMENT_EMBED_LABELS;

/** DG-142: how a body extension draws an included document's text. */
export interface BodyExtensionOptions {
  /** The level the text's embeds stand under before its first heading (an included text's). */
  under?: number;
  /**
   * The builder an include of a document draws its text with (the preview's own,
   * `use-document-references.ts` `bodyExtensionsOf`); without one, such an include keeps its
   * placeholder and nothing is read.
   */
  include?: IncludeExtensions | null;
  /** False: only the structure directives are drawn; embeds keep the renderer's own drawing. */
  embeds?: boolean;
}

interface EmbedNode extends MarkdownNode {
  entry?: EmbedEntry;
  /** DG-374: the directive's own request, known before its references answer. */
  request?: EmbedRequest;
  /** The level of the heading the embed stands under; 0 before the first heading. */
  under?: number;
}

/**
 * An embed's node, with its request when the directive made one. Built outside the tree walk so
 * the walk's own frame stays small: it recurses once per nested block (the depth test).
 */
function embedNode(
  entry: EmbedEntry,
  request: EmbedRequest | undefined,
  under: number,
  children: MarkdownNode[] | undefined,
): EmbedNode {
  return {
    type: "atlasEmbed",
    entry,
    ...(request ? { request } : {}),
    under,
    ...(children ? { children } : {}),
  } as EmbedNode;
}

interface Point {
  line?: number;
  offset?: number;
}

type Positioned = MarkdownNode & { position?: { start?: Point; end?: Point } };

function startOffset(node: MarkdownNode): number | undefined {
  return (node as Positioned).position?.start?.offset;
}

/** The first and last line a node stands on (1-based, as the Markdown parser counts). */
function lineSpan(node: MarkdownNode): [number, number] | undefined {
  const position = (node as Positioned).position;
  const first = position?.start?.line;
  const last = position?.end?.line;
  return first === undefined || last === undefined ? undefined : [first, last];
}

const onLines = (first: number, last: number) => ({
  start: { line: first },
  end: { line: last },
});

/** A node's text, all of its descendants' text joined. */
const plainText = (node: MarkdownNode): string =>
  node.value ?? (node.children ?? []).map(plainText).join("");

/** A closing line: exactly `:::`, with up to 3 spaces before it and any spaces or tabs after. */
const CLOSER = /^ {0,3}:::[ \t]*$/;
const LINE_END = /\r\n|\r|\n/g;

/**
 * A paragraph that holds container closing lines, split at them (the Markdown parser reads a
 * closing line it does not see as one as plain text, joined to the paragraph before and after
 * it): the paragraphs before, between and after the lines, each line and a hard break next to
 * it dropped. `[]` when the paragraph is only closing lines; null when it holds none, or when a
 * closing line is not plain text on a line of its own (the paragraph is then kept as it is).
 */
function splitAtClosers(
  paragraph: MarkdownNode,
  closers: ReadonlySet<number>,
): MarkdownNode[] | null {
  const span = lineSpan(paragraph);
  if (!span) return null;
  let holds = false;
  for (let line = span[0]; line <= span[1]; line += 1)
    if (closers.has(line)) holds = true;
  if (!holds) return null;
  const segments: MarkdownNode[][] = [[]];
  let cut = false;
  const add = (node: MarkdownNode) => {
    if (cut) segments.push([]);
    cut = false;
    segments[segments.length - 1]!.push(node);
  };
  for (const child of paragraph.children ?? []) {
    const own = lineSpan(child);
    if (!own) return null;
    if (child.type === "text") {
      // A text node runs over lines; each of its lines stands on its own line.
      const parts = (child.value ?? "").split(LINE_END);
      if (parts.length !== own[1] - own[0] + 1) return null;
      let run: string[] = [];
      let from = own[0];
      for (let k = 0; k < parts.length; k += 1) {
        const line = own[0] + k;
        if (!closers.has(line)) {
          if (!run.length) from = line;
          run.push(parts[k]!);
          continue;
        }
        if (parts[k]!.trim() !== ":::") return null;
        if (run.length) {
          const position = onLines(from, line - 1);
          add({ type: "text", value: run.join("\n"), position } as Positioned);
        }
        run = [];
        cut = true;
      }
      if (run.length) {
        const position = onLines(from, own[1]);
        add({ type: "text", value: run.join("\n"), position } as Positioned);
      }
      continue;
    }
    // A hard break ends on the next line; any other inline node must not reach a closing line.
    if (closers.has(own[0])) {
      if (child.type !== "break") return null;
      continue;
    }
    if (child.type !== "break")
      for (let line = own[0] + 1; line <= own[1]; line += 1)
        if (closers.has(line)) return null;
    add(child);
  }
  const out: MarkdownNode[] = [];
  for (const segment of segments) {
    while (segment[0]?.type === "break") segment.shift();
    while (segment[segment.length - 1]?.type === "break") segment.pop();
    const first = segment[0] && lineSpan(segment[0]);
    const last = segment.length && lineSpan(segment[segment.length - 1]!);
    if (!first || !last) continue;
    const position = onLines(first[0], last[1]);
    out.push({ type: "paragraph", children: segment, position } as Positioned);
  }
  return out;
}

/**
 * DG-557: the placed charts of a view that draws no other embed. `stored` is the revision's whole
 * text, front matter and part heads included: the answer counts directives over it. The drawn
 * text is its end (`markdownBody`, same length after masking).
 */
export interface PlacedCharts {
  stored: string;
  references: DocumentReferences | null;
}

/** The model of `placed`'s stored text, its offsets moved to those of the drawn `text`. */
function pinnedChartModel(text: string, placed: PlacedCharts) {
  const model = documentBodyModel(placed.stored, placed.references);
  const cut = placed.stored.length - text.length;
  return {
    embeds: model.embeds.map((entry) => ({
      ...entry,
      offset: entry.offset - cut,
    })),
    requests: new Map(
      [...model.requests].map(([offset, request]) => [offset - cut, request]),
    ),
  };
}

function embedsExtension(
  text: string,
  references: DocumentReferences | null | undefined,
  internalBlocks: boolean,
  {
    under: start = 0,
    include = null,
    embeds = true,
    charts,
    pinnedCharts,
  }: BodyExtensionOptions & {
    charts?: ReadonlyMap<string, string>;
    pinnedCharts?: PlacedCharts;
  } = {},
): MarkdownExtension {
  const model = documentBodyModel(text, references);
  // DG-557: without the embeds, the placed charts the text's own list draws are still drawn,
  // and with `pinnedCharts` every placed saved chart, from that answer.
  const charted = pinnedCharts ? pinnedChartModel(text, pinnedCharts) : model;
  const drawnAsEmbeds = embeds
    ? model.embeds
    : charted.embeds.filter((entry) => {
        if (entry.directive !== "chart-asset") return false;
        const ref = charted.requests.get(entry.offset)?.ref;
        return ref !== undefined && (pinnedCharts ? true : charts?.has(ref));
      });
  const entries = new Map(drawnAsEmbeds.map((entry) => [entry.offset, entry]));
  const internal = new Set(internalBlocks ? model.internalBlocks : []);
  // DG-159: page breaks, grids and columns, drawn by `StructureBlock`.
  const structure = model.structure;
  // DG-162: heroes, charts and data tables, keyed like `structure`.
  const brandBlocks = brandBlocksOf(text);
  // DG-168: decorations, drawn as their hidden marker on every surface.
  const decorations = documentDecorations(text);
  const decorationAttributes = documentDecorationAttributes(text);
  // DG-165: document blocks, read and drawn where the embeds are (not where they keep the
  // renderer's own drawing: no references, so no document to read the block from).
  const documentBlocks = embeds ? documentBlocksOf(text) : new Map();
  // The Markdown parser skips a leading byte order mark without counting it; the Atlas parser
  // counts it, and the store keeps a document's BOM.
  const bom = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  // Each container's last line by the grammar, keyed by its start: its closing line, or no
  // limit when it runs to the end of the text unclosed. The closing lines, by line number.
  const lineStarts = [0];
  for (const match of text.matchAll(LINE_END))
    lineStarts.push(match.index + match[0].length);
  const lineOf = (offset: number) => {
    let line = 1;
    while (line < lineStarts.length && lineStarts[line]! <= offset) line += 1;
    return line;
  };
  const limits = new Map<number, number>();
  const closers = new Set<number>();
  for (const [start, end] of model.containerEnds) {
    const line = lineOf(end);
    const own = text
      .slice(lineStarts[line - 1], lineStarts[line] ?? text.length)
      .replace(/\r?\n$|\r$/, "");
    const closed = CLOSER.test(own);
    if (closed) closers.add(line);
    limits.set(start, closed ? line : Infinity);
  }
  // First, every closing line the Markdown parser read as text leaves the tree: a paragraph is
  // split at it, and a line that is a node of its own (a table's last row) is dropped.
  const unclose = (node: MarkdownNode): MarkdownNode => {
    if (!node.children) return node;
    const children: MarkdownNode[] = [];
    for (const child of node.children) {
      if (child.type === "paragraph") {
        const split = splitAtClosers(child, closers);
        if (split) {
          children.push(...split);
          continue;
        }
      } else {
        const span = lineSpan(child);
        if (
          span &&
          span[0] === span[1] &&
          closers.has(span[0]) &&
          plainText(child).trim() === ":::"
        )
          continue;
      }
      children.push(unclose(child));
    }
    return { ...node, children };
  };
  // Then each container takes back the nodes that follow it up to its closing line, as long as
  // each ends by that line: a node running past it (a code block left open, a list going on)
  // stays outside, and so does everything after it. Its children are fixed in turn.
  const nested = (node: MarkdownNode): MarkdownNode => {
    const from = node.children;
    if (!from) return node;
    const children: MarkdownNode[] = [];
    for (let i = 0; i < from.length; i += 1) {
      let child = from[i]!;
      const start = startOffset(child);
      const limit =
        child.type === "containerDirective" && start !== undefined
          ? limits.get(start + bom)
          : undefined;
      if (limit !== undefined) {
        const taken: MarkdownNode[] = [];
        while (i + 1 < from.length) {
          const span = lineSpan(from[i + 1]!);
          if (!span || span[0] >= limit || span[1] > limit) break;
          taken.push(from[(i += 1)]!);
        }
        if (taken.length)
          child = { ...child, children: [...(child.children ?? []), ...taken] };
      }
      children.push(nested(child));
    }
    return { ...node, children };
  };
  const transform = (parsed: MarkdownNode): MarkdownNode => {
    const tree = nested(unclose(parsed));
    // Document order: a heading sets the level every later embed stands under.
    let under = start;
    const visit = (node: MarkdownNode): MarkdownNode => {
      if (node.type === "heading") under = node.depth ?? under;
      const container = node.type === "containerDirective";
      if (container || node.type === "leafDirective") {
        // DG-247: a node drawn in a directive's place keeps where the directive starts, which
        // is how the Web layout (`web-layout-extension.tsx`) finds the block it places. Called
        // once the children are drawn, so deep nesting costs no extra stack frame.
        const placed = (drawn: MarkdownNode): MarkdownNode =>
          drawn.position || !node.position
            ? drawn
            : { ...drawn, position: node.position };
        const offset = startOffset(node);
        const at = offset === undefined ? undefined : offset + bom;
        const entry = at === undefined ? undefined : entries.get(at);
        if (entry && container === (entry.container === true))
          return placed(
            embedNode(
              entry,
              (embeds ? model : charted).requests.get(at!),
              under,
              container ? (node.children ?? []).map(visit) : undefined,
            ),
          );
        if (container && at !== undefined && internal.has(at))
          return placed({
            type: "atlasInternal",
            children: (node.children ?? []).map(visit),
          });
        // DG-162: a hero, chart or data table is drawn from its model; a hero's picture
        // stays an image node so the asset images extension resolves it.
        const brand =
          container && at !== undefined ? brandBlocks.get(at) : undefined;
        if (brand) return placed(brandBlockNode(brand));
        if (!container && at !== undefined && documentBlocks.has(at))
          return placed(documentBlockNode(documentBlocks.get(at)!, at));
        if (!container && at !== undefined && decorations.has(at))
          return placed({
            type: "atlasDecoration",
            marker: decorations.get(at) ?? null,
            attributes: decorationAttributes.get(at),
            offset: at,
          } as DecorationNode);
        const block = at === undefined ? undefined : structure.get(at);
        if (block && block.name === "gallery" && container)
          return placed(
            galleryNode(block, at, (node.children ?? []).map(visit)),
          );
        if (block && block.name === "faq" && container)
          return placed(
            faqNode(block, (node.children ?? []).map(visit), (heading) => {
              const from = startOffset(heading);
              return from === undefined
                ? undefined
                : model.faqQuestions.get(from + bom);
            }),
          );
        // DG-161: `::image` is an image node with its framing; the asset images extension
        // resolves its source and `FramedPicture` draws it.
        if (
          block &&
          block.name === "image" &&
          !container &&
          block.attributes.background === "true"
        )
          return placed(backgroundNode(block.attributes.src ?? ""));
        if (block && block.name === "image" && !container)
          return placed({
            type: "image",
            url: block.attributes.src ?? "",
            alt: decodeValue(block.attributes.alt ?? ""),
            atlasFraming: framingOf(block.attributes),
            atlasSlots: slotsOf(block.attributes),
            atlasCaption: block.attributes.caption
              ? decodeValue(block.attributes.caption)
              : undefined,
            atlasTitle: block.attributes.title
              ? decodeValue(block.attributes.title)
              : undefined,
            atlasDescription: block.attributes.description
              ? decodeValue(block.attributes.description)
              : undefined,
          } as FramedImageNode);
        if (
          block &&
          container ===
            (block.name !== "pagebreak" &&
              block.name !== "space" &&
              block.name !== "contents")
        ) {
          const fill = backgroundOf(block);
          const children = [
            ...(fill ? [backgroundNode(fill)] : []),
            ...(node.children ?? []).map(visit),
          ];
          return placed({
            type: "atlasStructure",
            block,
            count: children.filter(
              (child) =>
                child.type === "atlasStructure" &&
                (child as StructureNode).block.name === "column",
            ).length,
            children,
          } as StructureNode);
        }
      }
      return node.children
        ? { ...node, children: node.children.map(visit) }
        : node;
    };
    return visit(tree);
  };
  return {
    transform,
    nodes: {
      atlasEmbed: (node, children, key) => {
        const { entry, under, request } = node as EmbedNode;
        if (!entry) return null;
        const embed = (
          <DocumentEmbed
            key={key}
            entry={entry}
            request={request}
            under={under ?? 0}
            {...(entry.container ? { body: children } : {})}
          />
        );
        // DG-142: an include draws its text with the page's builder, handed down by context.
        return include && entry.directive === "include" ? (
          <IncludeHost
            key={key}
            documentId={references?.documentId ?? null}
            extensions={include}
          >
            {embed}
          </IncludeHost>
        ) : (
          embed
        );
      },
      ...(internalBlocks
        ? {
            atlasInternal: (
              _node: MarkdownNode,
              children: ReactNode,
              key: number,
            ) => <InternalBlock key={key}>{children}</InternalBlock>,
          }
        : {}),
      atlasBrandBlock: (node, children, key) => {
        const { block } = node as BrandBlockNode;
        return (
          <BrandBlockView
            key={key}
            model={block}
            {...heroParts(block, children)}
          />
        );
      },
      // DG-165: the latest version in the document's own views, a publication's pin in its own.
      atlasDocumentBlock: (node, _children, key) => (
        <DocumentBlock
          key={key}
          blockId={(node as DocumentBlockNode).blockId}
          diagram={(model) => (
            <DiagramViewFigure
              model={model}
              offset={(node as DocumentBlockNode).offset}
              references={references ?? null}
            />
          )}
          internal={(node as DocumentBlockNode).internal}
          documentId={references?.documentId ?? null}
          revisionId={references?.publicationId ? references.revisionId : null}
          source={assetSourceOf(references ?? null)}
        />
      ),
      atlasBackground: (_node, children, key) => (
        <div key={key} data-part="background" aria-hidden="true">
          {children}
        </div>
      ),
      atlasStructure: (node, children, key) => (
        <StructureBlockView
          key={key}
          block={(node as StructureNode).block}
          count={(node as StructureNode).count ?? 0}
        >
          {children}
        </StructureBlockView>
      ),
      atlasGallery: (node, children, key) => {
        const drawn = Children.toArray(children);
        const rest = (node.children ?? []).at(-1)?.type === "atlasGalleryRest";
        return (
          <GalleryBlock
            key={key}
            at={(node as GalleryNode).at}
            attributes={(node as GalleryNode).block.attributes}
            rest={rest ? drawn.at(-1) : undefined}
          >
            {rest ? drawn.slice(0, -1) : drawn}
          </GalleryBlock>
        );
      },
      atlasGalleryItem: (node, children, key) => (
        <GalleryItemView key={key} item={(node as GalleryItemNode).item}>
          {children}
        </GalleryItemView>
      ),
      atlasGalleryRest: (_node, children, key) => (
        <Fragment key={key}>{children}</Fragment>
      ),
      atlasFaq: (node, children, key) => (
        <FaqBlock
          key={key}
          attributes={(node as FaqNode).block.attributes}
          keys={(node as FaqNode).keys}
        >
          {children}
        </FaqBlock>
      ),
      atlasFaqItem: (node, children, key) => {
        const [question, answer] = Children.toArray(children);
        return (
          <FaqItem
            key={key}
            item={(node as FaqItemNode).item}
            question={question}
          >
            {answer}
          </FaqItem>
        );
      },
      atlasFaqPart: (_node, children, key) => (
        <Fragment key={key}>{children}</Fragment>
      ),
      atlasDecoration: (node, _children, key) => (
        <DecorationMarkerView
          key={key}
          marker={(node as DecorationNode).marker}
          attributes={(node as DecorationNode).attributes}
          offset={(node as DecorationNode).offset}
        />
      ),
    },
  };
}

/**
 * Replaces each matching embed directive (matched by its start offset) with an `atlasEmbed`
 * node and draws it: leaf directives and override containers. Every other node is kept, an
 * `:::internal` block included; the given tree is never changed.
 */
export function documentEmbedsExtension(
  text: string,
  references: DocumentReferences | null | undefined,
): MarkdownExtension {
  return embedsExtension(text, references, false);
}

/**
 * DG-138 step 7: the document body's extension: the embeds as `documentEmbedsExtension` draws
 * them, and each `:::internal` block drawn with its "Internal" mark (nothing is hidden).
 */
export function documentBodyExtension(
  text: string,
  references: DocumentReferences | null | undefined,
  options?: BodyExtensionOptions,
): MarkdownExtension {
  return embedsExtension(text, references, true, options);
}

/**
 * DG-159/DG-161: the structure directives alone (page breaks, column grids, framed `::image`
 * pictures) for a view that resolves no references (a revision's preview, a proposal's
 * review): the embeds keep the renderer's own drawing there. DG-557: but not the placed charts
 * in `charts`, the text's converted charts (`converted-charts.tsx`), which need no references;
 * and, with `pinnedCharts`, the other placed charts, as the shown version or publication fixed
 * them (History's comparison, the publication page, a review's published tab).
 */
export function structureExtension(
  text: string,
  charts?: ReadonlyMap<string, string>,
  pinnedCharts?: PlacedCharts,
): MarkdownExtension {
  return embedsExtension(text, null, false, {
    embeds: false,
    charts,
    pinnedCharts,
  });
}

/**
 * A publication's parts control: how many parts changed since approval (live view only, nothing
 * at 0) and the switch between the current parts and the approved ones. It fetches nothing.
 */
export function ApprovalSummary({
  view,
  changed,
  onViewChange,
}: {
  view: PublicationView;
  changed: number;
  onViewChange: (view: PublicationView) => void;
}) {
  return (
    <div
      role="group"
      aria-label={L.viewSwitch}
      className="flex flex-wrap items-center gap-2"
    >
      {view === "live" && changed > 0 ? (
        <Text role="status" className="text-caption">
          {changed === 1
            ? "1 part changed since approval"
            : `${changed} parts changed since approval`}
        </Text>
      ) : null}
      <Button
        type="button"
        size="sm"
        variant={view === "live" ? "secondary" : "outline"}
        aria-pressed={view === "live"}
        onClick={() => onViewChange("live")}
      >
        {L.currentParts}
      </Button>
      <Button
        type="button"
        size="sm"
        variant={view === "approved" ? "secondary" : "outline"}
        aria-pressed={view === "approved"}
        onClick={() => onViewChange("approved")}
      >
        {L.asApproved}
      </Button>
    </div>
  );
}
