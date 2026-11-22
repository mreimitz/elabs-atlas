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
 * Nothing here draws, fetches or reads Atlas state.
 */
import {
  documentBodyStart,
  isHttpUrl,
  parseDocumentBody,
} from "../../../server/managed/document-references.mjs";
import { readYamlValue } from "../../managed/document-front-matter";
import type { BlockKind } from "../../managed/document-blocks";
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
