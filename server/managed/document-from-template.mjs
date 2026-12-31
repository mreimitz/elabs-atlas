/**
 * DG-557: the pure rules of a document made from a template
 * (`content-services.mjs` `createFromTemplate`): what its text becomes, and
 * which of the template's own charts it places. A chart belongs to one
 * document, so the new document gets copies and its text names the copies.
 * A converted template whose publication still holds its charts in the old
 * form is read as every reader of that publication reads it (chart-history.mjs):
 * the charts that reading makes become the new document's own.
 */
import { loadChartDefinition } from "../../src/spec/chart-source.mjs";
import { rebindAssets } from "../../src/spec/whiteboard-remap.mjs";
import { inventoryCharts } from "./chart-conversion.mjs";
import {
  createChartHistory,
  pinnedChartBlocks,
  placedCharts,
  PLACEHOLDERS,
} from "./chart-history.mjs";
import { OWNED_KIND, ownedChartRefused } from "./owned-charts.mjs";
import { fillSizeBound, PLACEHOLDER_TEXT_MAX_BYTES } from "./fill-size.mjs";
import { StoreError } from "./store-errors.mjs";

/** The area slot of the folder whose documents are templates (Public/Templates). */
export const TEMPLATES_SLOT = "public-templates";
/** The kinds a document is made from by the template's ID. */
export const TEMPLATE_KINDS = Object.freeze(["doc", "story", "whiteboard"]);

/** Past the size a text may have to be filled, with both sizes for the caller's own words. */
const tooLarge = (sizeBytes) =>
  Object.assign(new StoreError("content-too-large"), {
    fill: { limitBytes: PLACEHOLDER_TEXT_MAX_BYTES, sizeBytes },
  });

/**
 * The template's text for a document called `title`: its title filled in, and
 * the design `design` named by a document or story (null names none, undefined
 * keeps the template's). The bound is checked before the text is parsed.
 */
export function filledTemplate(engine, { kind, text, title, design }) {
  const name = title.replace(/\s+/g, " ");
  if (kind === "whiteboard") return engine.namedWhiteboardText(text, name);
  const named =
    design === undefined
      ? text
      : engine.setDesignName(
          text,
          kind === "story" ? "template" : "design",
          design,
        );
  if (!named.includes("{{title}}")) return named;
  const bound = fillSizeBound(named, "title", name);
  if (bound > PLACEHOLDER_TEXT_MAX_BYTES) throw tooLarge(bound);
  const filled = engine.fillPlaceholder(named, "title", name);
  if (typeof filled !== "string") throw ownedChartRefused("template-title");
  return filled;
}

/**
 * `text` with every chart of `ids` (`{ template's chart: its copy }`) replaced
 * by its copy, and the charts it places. An ID is swapped for another of the
 * same length, so every diagnostic keeps its place. A chart of the template
 * still named anywhere afterwards refuses the create: the new document would
 * show a chart that belongs to the template.
 */
export function placedCopies(engine, { kind, text, ids }) {
  const own = Object.keys(ids);
  if (!own.length) return { text, placed: [] };
  const swapped =
    kind === "whiteboard"
      ? (rebindAssets(text, ids)?.text ?? text)
      : engine.rewriteWsRefs(text, ids).text;
  const left = swapped.toLowerCase();
  if (own.some((id) => left.includes(id)))
    throw ownedChartRefused("template-placement");
  return { text: swapped, placed: own.filter((id) => left.includes(ids[id])) };
}

/**
 * The text of publication `p` (its version `revision`) of template `d`, with
 * its older charts converted: `{ text, converted }`, `converted` as
 * `[{ id, yaml }]`, `id` the placeholder the text places. A template that was
 * never converted is answered as stored. A chart block of a converted one that
 * no chart came of would be missing from the new document, so it refuses.
 */
export async function publishedReading(tx, { d, p, revision }) {
  const reading = await createChartHistory(tx).convert(
      { ...d, title: p.displayMetadata?.title ?? "" },
      revision,
      PLACEHOLDERS,
    ),
    text = reading?.yaml ?? revision.yaml;
  if (
    d.kind === "doc" &&
    text.includes("::block") &&
    (await tx.chartConversions?.list(d.id))?.length &&
    inventoryCharts({
      kind: d.kind,
      text,
      blocks: await pinnedChartBlocks(tx, revision.documentId, revision.id),
    }).charts.some((chart) => chart.block?.references > 0)
  )
    throw ownedChartRefused("template-old-chart");
  return {
    text,
    converted: (reading?.convertedCharts ?? []).map(({ reference, yaml }) => ({
      id: reference.slice("ws/".length),
      yaml,
    })),
  };
}

/**
 * What `captured`, the references read for the text `text`, says once the
 * charts `converted` are there: they are written together with the text, so
 * the document check misses none of them and a story counts them as its own.
 */
export function withConverted(captured, { kind, text, converted }) {
  if (!converted.length) return;
  const ids = new Set(converted.map((chart) => chart.id)),
    ranges = placedCharts(kind, text)
      .filter((chart) => ids.has(chart.id))
      .map((chart) => chart.range);
  captured.referenceDiagnostics = captured.referenceDiagnostics.filter(
    ({ code, range }) =>
      code !== "ref-missing" ||
      !ranges.some(([from, to]) => range?.[0] === from && range?.[1] === to),
  );
  const targets = captured.presentationTemplate?.embeds?.targets;
  if (targets)
    for (const id of ids)
      targets[id] = { kind: OWNED_KIND, status: "published" };
}

/** Refuses the chart source `text` when it reads a table, or cannot be told not to. */
export function requireNoTable(text) {
  const { chart } = loadChartDefinition(text);
  if (!chart) throw ownedChartRefused("template-chart");
  if (chart.rowsFrom) throw ownedChartRefused("template-table");
}

/**
 * Refuses a create of which any text (the document's, a copied chart's, a
 * converted chart's) names one of `tableIds`, the template's tables, in the
 * Trash or not: they are not copied, so the new document would name the
 * template's, in a link too. An ID is found as it is written, in either case;
 * one spelled with escapes is not, and opening it still asks for the right.
 */
export function requireNoOwnTable(tableIds, { text, converted, charts }) {
  const texts = [
    text,
    ...converted.map((chart) => chart.yaml),
    ...charts.map((chart) => chart.revision.yaml),
  ].map((one) => one.toLowerCase());
  if (tableIds.some((id) => texts.some((one) => one.includes(id))))
    throw ownedChartRefused("template-own-table");
}

/** The pin of a chart of the new document to its first version. */
const pinTo = ({ documentId, revisionId, contentHash }) => ({
  kind: OWNED_KIND,
  reference: `ws/${documentId}`,
  documentId,
  revisionId,
  contentHash,
  authority: { type: "direct" },
});

/**
 * The pins of the new document: each pin of a template's chart names the
 * copy's first version instead, and the charts `added`, which the template
 * holds in its text, have their own. `copies` is keyed by the template's chart.
 */
export function copiedPins(dependencies, copies, templateCharts, added = []) {
  const own = new Set(templateCharts);
  return [
    ...dependencies.map((pin) => {
      if (!own.has(pin.documentId)) return pin;
      const copy = copies.get(pin.documentId);
      if (!copy) throw new StoreError("unavailable");
      return { ...pin, ...pinTo(copy) };
    }),
    ...added.map(pinTo),
  ];
}
