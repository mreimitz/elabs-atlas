/**
 * DG-165: a document block (`::block{ref="blk/<id>"}`) as a pure model, the same for the editor's
 * preview, the Web and Pages views and the PDF (`block-asset-views.tsx` draws it,
 * `../../managed/figures/document-block.tsx` reads it).
 *
 * A chart, data table or hero is drawn from the inline directive the server writes for its
 * definition (`BlockDetail.markdown`, `server/managed/block-kinds.mjs` `blockMarkdown`), read by
 * DG-162's model (`brandBlocksOf`): a block and an inline directive draw exactly alike. A
 * comparison, pricing table or diagram view has no inline form; its YAML definition is read with
 * the browser's bounded YAML read (`readYamlValue`) and modelled here, as far as it goes: the
 * server checked it against its kind's schema on save, so a value of the wrong type is left out
 * rather than refused. A definition that cannot be read at all is `unreadable`, which draws the
 * "not available" state.
 *
 * DG-165 part 8b: a diagram view draws through the figure a `::diagram{ref="ws/…"}` directive
 * draws (`diagramViewFigure`): its fields become that directive's attributes, read by the same
 * rules (`figureAttributes`), and its `ws/` target is the references answer's entry for that
 * document (`diagramViewTarget`), taken into the same states (`resolvedEmbedEntry`). `hide` and
 * `highlight` are modelled but not drawn: no document figure draws either today.
 *
 * Nothing here draws, fetches or reads Atlas state.
 */
import {
  documentBodyStart,
  isHttpUrl,
  parseDocumentBody,
} from "../../../server/managed/document-references.mjs";
import { readYamlValue } from "../../managed/document-front-matter";
import type { BlockKind } from "../../managed/document-blocks";
import {
  figureAttributes,
  resolvedEmbedEntry,
  type DocumentReferences,
  type EmbedEntry,
  type EmbedRequest,
  type ResolvedEmbed,
  type WrittenDirective,
} from "../../managed/document-embeds";
import { brandBlocksOf, type BrandBlockModel } from "./brand-blocks";

/** One `::block` of a document body: the block it names, keyed by where it starts. */
export interface DocumentBlockRef {
  blockId: string;
  /** The directive is internal (its own `internal=true`, or inside an internal container). */
  internal: boolean;
}

/**
 * Every `::block{ref="blk/<id>"}` leaf of a document text (front matter skipped), keyed by its
 * first colon in the whole text, as the preview matches Markdown nodes to the grammar's
 * directives (`brandBlocksOf`). A `::block` the grammar does not read as a `blk/` reference is
 * left out: the grammar reports it, and the renderer keeps its own drawing.
 */
export function documentBlocksOf(text: string): Map<number, DocumentBlockRef> {
  const out = new Map<number, DocumentBlockRef>();
  const parsed = parseDocumentBody(text, documentBodyStart(text));
  for (const directive of parsed.directives) {
    if (directive.name !== "block" || directive.container) continue;
    if (directive.ref?.form !== "blk") continue;
    out.set(directive.range[0], {
      blockId: directive.ref.blockId,
      internal: directive.internal === true,
    });
  }
  return out;
}

/** A comparison's cell: a tick, a cross, nothing (`null`), or a short text. */
export type ComparisonValue = boolean | null | string;

export interface ComparisonModel {
  kind: "comparison";
  title: string;
  caption: string;
  columns: { name: string; highlight: boolean }[];
  rows: { feature: string; values: ComparisonValue[] }[];
}

export interface PricingPlan {
  name: string;
  /** As written: a number is written as it reads (`49`), a text as it is (`On request`). */
  price: string;
  period: string;
  summary: string;
  features: string[];
  /** `safe` links go somewhere; the others are shown as their label. */
  cta: { label: string; href: string; safe: boolean } | null;
  highlight: boolean;
}

export interface PricingModel {
  kind: "pricing";
  title: string;
  caption: string;
  plans: PricingPlan[];
}

export interface DiagramViewModel {
  kind: "diagram-view";
  /** The referenced diagram or component, `ws/<document id>`. */
  ref: string;
  lens: "technical" | "visual";
  title: string;
  description: string;
  caption: string;
  /** A story step the view shows, as written (`st-…`), else empty. */
  step: string;
  /** The figure's maximum height in CSS pixels, else null. */
  height: number | null;
  /** The crop window as written (`x,y,w,h`), else empty. */
  crop: string;
  /** Element ids the view hides and highlights, as written (not drawn yet). */
  hide: string[];
  highlight: string[];
}

/** What one block draws as. */
export type BlockDrawing =
  | { kind: "brand"; model: BrandBlockModel }
  | ComparisonModel
  | PricingModel
  | DiagramViewModel
  | { kind: "unreadable" };

type Obj = Record<string, unknown>;

const isObj = (value: unknown): value is Obj =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const textOf = (value: unknown): string =>
  typeof value === "string" ? value : "";
const listOf = (value: unknown, max: number): unknown[] =>
  Array.isArray(value) ? value.slice(0, max) : [];

function comparisonModel(d: Obj): ComparisonModel | null {
  const columns = listOf(d.columns, 8)
    .filter(isObj)
    .map((c) => ({ name: textOf(c.name), highlight: c.highlight === true }));
  if (!columns.length) return null;
  const rows = listOf(d.rows, 200)
    .filter(isObj)
    .map((r) => ({
      feature: textOf(r.feature),
      // One value per column: a short row is padded, a long one cut (the schema refuses both).
      values: columns.map((_, k): ComparisonValue => {
        const cell = Array.isArray(r.values) ? r.values[k] : null;
        return typeof cell === "boolean" || typeof cell === "string"
          ? cell
          : null;
      }),
    }));
  return {
    kind: "comparison",
    title: textOf(d.title),
    caption: textOf(d.caption),
    columns,
    rows,
  };
}

function priceOf(value: unknown): string {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return textOf(value);
}

function pricingModel(d: Obj): PricingModel | null {
  const plans = listOf(d.plans, 6)
    .filter(isObj)
    .map((p): PricingPlan => {
      const cta = isObj(p.cta) ? p.cta : null;
      const href = textOf(cta?.href);
      return {
        name: textOf(p.name),
        price: priceOf(p.price),
        period: textOf(p.period),
        summary: textOf(p.summary),
        features: listOf(p.features, 40).map(textOf).filter(Boolean),
        cta:
          cta && textOf(cta.label)
            ? { label: textOf(cta.label), href, safe: isHttpUrl(href) }
            : null,
        highlight: p.highlight === true,
      };
    });
  if (!plans.length) return null;
  // At most one plan is highlighted (the schema's rule): the first that says so.
  const first = plans.findIndex((plan) => plan.highlight);
  plans.forEach((plan, i) => (plan.highlight = i === first));
  return {
    kind: "pricing",
    title: textOf(d.title),
    caption: textOf(d.caption),
    plans,
  };
}

function diagramViewModel(d: Obj): DiagramViewModel | null {
  const ref = textOf(d.ref);
  if (!ref.startsWith("ws/")) return null;
  return {
    kind: "diagram-view",
    ref,
    lens: d.lens === "visual" ? "visual" : "technical",
    title: textOf(d.title),
    description: textOf(d.description),
    caption: textOf(d.caption),
    step: textOf(d.step),
    height:
      typeof d.height === "number" && Number.isInteger(d.height)
        ? d.height
        : null,
    crop: textOf(d.crop),
    hide: listOf(d.hide, 200).map(textOf).filter(Boolean),
    highlight: listOf(d.highlight, 200).map(textOf).filter(Boolean),
  };
}

/** A value as a directive writes it: `&` as its reference, so reading it back keeps it. */
const written = (value: string) => value.replaceAll("&", "&amp;");

/** The `::diagram` directive a diagram view stands for, as `figureAttributes` reads one. */
export function diagramViewDirective(
  model: DiagramViewModel,
): WrittenDirective {
  const attributes: Record<string, string> = {
    ref: model.ref,
    lens: model.lens,
  };
  if (model.title) attributes.title = written(model.title);
  if (model.description) attributes.description = written(model.description);
  if (model.caption) attributes.caption = written(model.caption);
  if (model.height !== null) attributes.height = String(model.height);
  if (model.crop) attributes.crop = model.crop;
  return {
    attributes,
    ...(model.step ? { fragment: { step: model.step } } : {}),
  };
}

const SHOWN: ReadonlySet<string> = new Set(["published", "draft", "withdrawn"]);
const DIAGRAM_KINDS: ReadonlySet<string> = new Set(["diagram", "component"]);

/**
 * The references answer's entry for a diagram view's `ws/` target, keyed by its document id:
 * the reader's own answer (a revision's or a publication's), so the writer gets what the
 * document's `::diagram` of that target would show and a reader the pinned one. Only the
 * answer's own entries count (an include's nested ones belong to another document). First a
 * `diagram` entry that shows the target, then any entry that shows it as a diagram or component,
 * then a `diagram` entry for that reference that does not (restricted and the like); none: the
 * target is unresolved.
 */
export function diagramViewTarget(
  references: DocumentReferences | null | undefined,
  ref: string,
): ResolvedEmbed | undefined {
  const documentId = ref.slice("ws/".length);
  const embeds = references?.embeds ?? [];
  const shows = (embed: ResolvedEmbed) =>
    SHOWN.has(embed.status) && embed.target?.documentId === documentId;
  return (
    embeds.find((embed) => embed.name === "diagram" && shows(embed)) ??
    embeds.find(
      (embed) => shows(embed) && DIAGRAM_KINDS.has(embed.target?.kind ?? ""),
    ) ??
    embeds.find(
      (embed) =>
        embed.name === "diagram" && !embed.target && embed.reference === ref,
    )
  );
}

/**
 * What a diagram view draws: the figure entry and request of the `::diagram` directive it stands
 * for, at the offset of its `::block` (each figure of a text is keyed by where it starts).
 */
export function diagramViewFigure(
  model: DiagramViewModel,
  offset: number,
  references: DocumentReferences | null | undefined,
): { entry: EmbedEntry; request: EmbedRequest } {
  const directive = diagramViewDirective(model);
  return {
    entry: resolvedEmbedEntry(
      offset,
      "diagram",
      directive,
      diagramViewTarget(references, model.ref),
      {},
    ),
    request: { ref: model.ref, attributes: figureAttributes(directive) },
  };
}

/** What a block read from the server draws as. */
export function blockDrawingOf(block: {
  kind: BlockKind;
  definition: string;
  markdown: string | null;
}): BlockDrawing {
  if (
    block.kind === "chart" ||
    block.kind === "datatable" ||
    block.kind === "hero"
  ) {
    const model = block.markdown
      ? brandBlocksOf(block.markdown).values().next().value
      : undefined;
    return model && model.kind === block.kind
      ? { kind: "brand", model }
      : { kind: "unreadable" };
  }
  const read = readYamlValue(block.definition);
  if (!read.ok || !isObj(read.value)) return { kind: "unreadable" };
  const model =
    block.kind === "comparison"
      ? comparisonModel(read.value)
      : block.kind === "pricing"
        ? pricingModel(read.value)
        : diagramViewModel(read.value);
  return model ?? { kind: "unreadable" };
}
