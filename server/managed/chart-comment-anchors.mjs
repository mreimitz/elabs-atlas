import { loadChart } from "../../src/spec/chart-source.mjs";
import { chartSeries, distinctNames } from "../../src/spec/chart-values.mjs";
import { inventoryCharts, matchCharts } from "./chart-conversion.mjs";
import { csvNumber, documentReferenceOf } from "./document-references.mjs";
import { documentAnchorsOf } from "./document-sections.mjs";

/**
 * DG-557: where a comment on a chart written in a document's text belongs once
 * the conversion (chart-conversion.mjs) made that chart a chart of its own. The
 * comment stays on its chart: a `chart` anchor becomes the `embed` anchor of the
 * placed chart (comment-anchors-document.mjs), on the same series, category or
 * value when that is one thing in the new chart too, else on the whole chart.
 */

/** The text a cell of a chart's data is named by in an anchor. */
const cellName = (value) => (value === null ? null : String(value));

/**
 * The part of the new chart that `{ series, category }` of the old one is: both
 * by the names the new chart shows them with, or `{}` (the whole chart) when a
 * name is gone or stands for several things there. `names` are the old chart's
 * column names after the first, in order; `asset` the converted chart's source.
 */
export function convertedPart({ names, asset }, { series, category }) {
  const { chart } = loadChart(asset);
  const { columns, rows } = chart.data;
  const part = {};
  if (series !== undefined) {
    const column = columns[names.indexOf(series) + 1];
    if (
      !names.includes(series) ||
      chart.encoding.series !== null ||
      !chart.encoding.y.includes(column?.key)
    )
      return {};
    if (
      chartSeries(chart).filter(({ name }) => name === column.label).length !==
      1
    )
      return {};
    part.series = column.label;
  }
  if (category !== undefined) {
    const x = columns.findIndex(({ key }) => key === chart.encoding.x);
    const number = columns[x].type === "number" ? csvNumber(category) : null;
    const name = number === null ? category : String(number);
    const at = rows.flatMap((row, index) =>
      cellName(row[x]) === name ? [index] : [],
    );
    if (at.length === 0) return {};
    // Two rows of one name are two bars or points with that name: neither is meant.
    const drawn = distinctNames(chart).data.rows;
    if (new Set(at.map((index) => drawn[index][x])).size > 1) return {};
    part.category = name;
  }
  return part;
}

/** The chart `anchor` names among `blocks`, `{ blockId, chart }`, or null. */
function namedChart(blocks, anchor) {
  const own = blocks.get(anchor.blockId)?.charts ?? [];
  if (anchor.chartId !== undefined) {
    const named = ({ id }) => id === anchor.chartId;
    if (own.some(named))
      return { blockId: anchor.blockId, chart: own.find(named) };
    for (const [blockId, { charts }] of blocks)
      if (charts.some(named)) return { blockId, chart: charts.find(named) };
    return null;
  }
  const chart =
    anchor.chartIndex !== undefined
      ? own.find(({ index }) => index === anchor.chartIndex)
      : // Written before charts had names: the first chart that has the part.
        (own.find(
          ({ series, categories }) =>
            (anchor.series === undefined || series.has(anchor.series)) &&
            (anchor.category === undefined || categories.has(anchor.category)),
        ) ?? (own.length === 1 ? own[0] : undefined));
  return chart ? { blockId: anchor.blockId, chart } : null;
}

/**
 * A function from a `chart` anchor of the document text `text` to its anchor
 * once `converted` charts are placed: `converted` maps a chart's `index` in
 * `inventory` (`inventoryCharts` of that text) to the id of the chart placed
 * for it. It gives null for an anchor that stays as it is: its chart is not in
 * the text, or was not converted and keeps its place among its block's charts.
 */
export function chartAnchorMover({ text, inventory, converted }) {
  const blocks = documentAnchorsOf(text);
  const byStart = new Map(
    inventory.changes.map((change) => [change.range[0], change.index]),
  );
  const idAt = (chart) => converted.get(byStart.get(chart.start)) ?? null;
  const entries = new Map(
    inventory.charts.map((chart) => [chart.index, chart]),
  );
  return (anchor) => {
    const found = namedChart(blocks, anchor);
    if (found === null) return null;
    const { blockId, chart } = found;
    const id = idAt(chart);
    if (id !== null)
      return {
        kind: "embed",
        blockId,
        ref: `ws/${id}`,
        ...convertedPart(
          {
            names: [...chart.series],
            asset: entries.get(byStart.get(chart.start)).asset,
          },
          anchor,
        ),
      };
    if (anchor.chartIndex === undefined) return null;
    const before = blocks
      .get(blockId)
      .charts.filter(
        (other) => other.index < chart.index && idAt(other) !== null,
      ).length;
    return before === 0
      ? null
      : { ...anchor, chartIndex: anchor.chartIndex - before };
  };
}

/** The charts the conversion made that `documentId` can place, as `matchCharts` compares them. */
async function convertedCharts(tx, documentId) {
  const charts = [];
  const add = (record, chartId) =>
    charts.push({
      chartId,
      blockId: record.blockId,
      source: {
        name: record.sourceName,
        title: record.sourceTitle,
        hash: record.sourceHash,
        occurrence: record.occurrence,
      },
    });
  for (const record of await tx.chartConversions.list(documentId))
    add(record, record.chartId);
  // A copy converted first brings its charts here when it is approved.
  for (const copy of await tx.chartConversions.counterparts(documentId))
    for (const record of await tx.chartConversions.list(copy))
      if ((record.publishedAs ?? null) !== null)
        add(record, record.publishedAs);
  return charts;
}

/**
 * For a comment whose chart the conversion moved while the comment still
 * pointed at the old text: one a reader made on the published version of a
 * document converted since, one made while the conversion ran, or one on an
 * original that received a converted copy. Gives a function
 * `(anchor, revisionIds)` that answers the anchor in `source` (the document's
 * text now, `readSource`), or null. `revisionIds` are the versions the anchor
 * may have been made on; the first that has its chart counts.
 */
export function convertedAnchorFinder(tx, { documentId, source }) {
  let charts = null;
  const movers = new Map();
  const moverOf = async (revisionId) => {
    if (movers.has(revisionId)) return movers.get(revisionId);
    const bytes = await tx.comments.revisionSource(documentId, revisionId);
    let mover = () => null;
    if (bytes !== null) {
      const text = Buffer.from(bytes).toString("utf8");
      const inventory = inventoryCharts({ kind: "doc", text });
      const placed = charts.filter(({ chartId }) =>
        placedBlock(source, `ws/${chartId}`),
      );
      const converted = new Map();
      const taken = new Set();
      const written = inventory.charts.map((chart) => ({
        index: chart.index,
        blockId: null,
        source: chart.source,
      }));
      // A chart both a copy and its original converted is in the list twice.
      for (const [chart, { chartId }] of matchCharts(written, placed)) {
        if (!taken.has(chartId)) converted.set(chart.index, chartId);
        taken.add(chartId);
      }
      mover = chartAnchorMover({ text, inventory, converted });
    }
    movers.set(revisionId, mover);
    return mover;
  };
  return async (anchor, revisionIds) => {
    if (anchor.kind !== "chart" || !tx.chartConversions) return null;
    charts ??= await convertedCharts(tx, documentId);
    if (charts.length === 0) return null;
    for (const revisionId of new Set(revisionIds)) {
      if (!revisionId) continue;
      const moved = (await moverOf(revisionId))(anchor);
      if (moved?.kind === "embed")
        return { ...moved, blockId: placedBlock(source, moved.ref) };
    }
    return null;
  };
}

/** The first block of `source` that places the chart `ref`, or null. */
export function placedBlock(source, ref) {
  if (documentReferenceOf(ref)?.form !== "ws") return null;
  for (const [id, block] of source.blocks ?? [])
    if (block.placedCharts.has(ref)) return id;
  return null;
}
