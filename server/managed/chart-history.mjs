import { assetKind } from "./asset-kinds.mjs";
import {
  CONVERSION_KINDS,
  diagnosticsAfter,
  inventoryCharts,
  isPlaceholderChartId,
} from "./chart-conversion.mjs";
import { referenceDiagnostic } from "./document-pins.mjs";
import {
  documentBodyStart,
  parseDocumentBody,
} from "./document-references.mjs";
import {
  ProjectionValidationError,
  validateManagedModel,
} from "./projections.mjs";
import { storyInlineReferenceText } from "./story-embeds.mjs";

/**
 * DG-557: an earlier revision of a document whose old charts were converted
 * is read as the conversion would have written it: its text places charts
 * (`::chart-asset`), and `convertedCharts` carries the source of each. Worked
 * out from the stored text for every read and never stored; the revision's
 * id, number and hash stay those of the stored text.
 *
 * A chart's source comes from the old text alone, never from the chart asset
 * it became: whoever may read the revision reads what the revision said, and
 * nothing of the chart's later versions.
 */

/** The bounds of `convertedCharts` in the contract (`Revision`, `SnapshotText`). */
const MAX_CHARTS = 200;
const MAX_CHART_TEXT = 1_000_000;
/** The size of `convertedCharts` as JSON; a whole answer has 12 MB (projections.mjs). */
const MAX_CHARTS_BYTES = 4_000_000;

/**
 * Which chart ids of the records an answer may name, `keep(chartId)`. A
 * recorded id says that the draft still held this chart unchanged when it was
 * converted, and names an asset of the draft. So only a reader of the
 * document's own history gets them (`RECORDED`). A publication, or a proposal,
 * gives every reader placeholders whatever the records say (`PLACEHOLDERS`);
 * beside a text its reader has too, also the ids that text places
 * (`placedIn`).
 */
export const RECORDED = () => true;
export const PLACEHOLDERS = () => false;
export const placedIn = (kind, text) => {
  const ids = new Set(placedCharts(kind, text).map((chart) => chart.id));
  return (chartId) => ids.has(chartId);
};

/** The charts a document or story places (`::chart-asset`), `[{ id, range }]` in text order. */
export function placedCharts(kind, text) {
  if (
    !CONVERSION_KINDS.includes(kind) ||
    typeof text !== "string" ||
    !text.includes("chart-asset")
  )
    return [];
  const body = kind === "story" ? storyInlineReferenceText(text) : text;
  return parseDocumentBody(body, documentBodyStart(body)).directives.flatMap(
    (directive) =>
      directive.name === "chart-asset" && directive.ref?.form === "ws"
        ? [
            {
              id: directive.attributes.ref.slice("ws/".length),
              range: directive.headRange,
            },
          ]
        : [],
  );
}

/** What a save says where it would place a chart only an earlier version shows. */
export const PLACEHOLDER_MESSAGE =
  "This chart comes from an earlier version of this document. Restore that version to get it back, or remove this line.";

/**
 * `diagnostics` of a text about to be saved in `documentId`, with an error
 * wherever it places a placeholder: that chart exists only in the answer to a
 * read of an earlier version, so a save would keep a line that draws nothing.
 * It takes the place of what was said there about an unknown reference.
 * `problems` says the same for a refusal's own message (story-save-problems.mjs),
 * one for each such line. Only for a document that has conversion records,
 * asked for only when the text holds a placeholder; null when there is nothing
 * to refuse.
 */
export async function refusedPlaceholders(
  tx,
  { documentId, kind, text, diagnostics },
) {
  const ranges = placedCharts(kind, text)
    .filter((chart) => isPlaceholderChartId(chart.id))
    .map((chart) => chart.range);
  if (!ranges.length) return null;
  if (!(await tx.chartConversions?.list(documentId))?.length) return null;
  const same = (diagnostic) =>
    ["ref-missing", "ref-invalid"].includes(diagnostic.code) &&
    ranges.some(
      ([from, to]) =>
        diagnostic.range?.[0] === from && diagnostic.range?.[1] === to,
    );
  return {
    diagnostics: [
      ...diagnostics.filter((diagnostic) => !same(diagnostic)),
      ...ranges.map((range) =>
        referenceDiagnostic("ref-missing", "error", PLACEHOLDER_MESSAGE, range),
      ),
    ],
    problems: ranges.map(([from]) => ({
      message: PLACEHOLDER_MESSAGE,
      sceneId: null,
      line: text.slice(0, from).split("\n").length,
    })),
  };
}

/** Whether `text` may hold an old chart at all; never says no to one that does. */
export const mayHoldOldChart = (kind, text) =>
  CONVERSION_KINDS.includes(kind) &&
  typeof text === "string" &&
  (text.includes(":::") || (kind === "doc" && text.includes("::block")));

/** The chart blocks a revision shows, each in the version it pins. */
export const pinnedChartBlocks = async (tx, documentId, revisionId) =>
  (await tx.documentBlocks.pinned(documentId, revisionId)).filter(
    (block) => block.kind === "chart",
  );

const converts = (chart) => chart.asset !== null && chart.placements.length > 0;

/**
 * Which record each of `charts` is, as a Map from its index to the record's
 * chart: the same content of the same block at the same place among equal
 * charts first, then the same content of the same block. Each record once.
 */
function recordedCharts(charts, records) {
  const found = new Map();
  let free = [...records];
  for (const exact of [true, false])
    for (const { index, source, block } of charts) {
      if (found.has(index)) continue;
      const record = free.find(
        (item) =>
          item.sourceHash === source.hash &&
          (item.blockId ?? null) === (block?.id ?? null) &&
          (!exact || item.occurrence === source.occurrence),
      );
      if (!record) continue;
      found.set(index, record.chartId);
      free = free.filter((item) => item !== record);
    }
  return found;
}

/**
 * One historical text with its old charts converted, or null when it is
 * answered as stored: another kind, a document without conversion records, no
 * chart that converts, or an answer past a bound of the contract (never half
 * of one). `blocks` are the chart blocks the revision pins, `[{ id, title,
 * definition }]`; `records` the document's (`tx.chartConversions.list`).
 *
 * Returns `{ yaml, convertedCharts: [{ reference, yaml }], changes }`,
 * `changes` as an inventory's. A chart with a record `keep` allows (see
 * `RECORDED`) has that chart's id; any other gets a placeholder, numbered by
 * its place among the old charts of the text, the same one in every read. A
 * chart that cannot be converted stays in its old form.
 *
 * Whether the answer passes the contract's bounds is decided here, for the
 * text, its references, its comparison and its export parts alike.
 */
export function convertHistoricalText({
  kind,
  title = "",
  text,
  blocks = [],
  records,
  keep,
}) {
  if (typeof keep !== "function") throw new TypeError("keep is a function.");
  if (!records?.length || !mayHoldOldChart(kind, text)) return null;
  const inventory = (ids) =>
    inventoryCharts({
      kind,
      text,
      blocks,
      documentTitle: title,
      ...(ids ? { chartId: (n) => ids[n - 1] } : {}),
    });
  let result = inventory();
  const placed = result.charts.filter(converts);
  if (!placed.length || placed.length > MAX_CHARTS) return null;
  // A chart the text already places is that chart, not an old one's text.
  const recorded = recordedCharts(
    placed,
    records.filter(
      (record) => keep(record.chartId) && !text.includes(record.chartId),
    ),
  );
  if (recorded.size)
    result = inventory(
      result.charts.map((chart) => recorded.get(chart.index) ?? chart.chartId),
    );
  if (result.problems.length || result.rewritten === null) return null;
  const convertedCharts = result.charts.filter(converts).map((chart) => ({
    reference: `ws/${chart.chartId}`,
    yaml: chart.asset,
  }));
  const references = new Set(convertedCharts.map((chart) => chart.reference));
  if (
    references.size !== convertedCharts.length ||
    [...references].some((reference) => text.includes(reference)) ||
    convertedCharts.some(
      ({ yaml }) => !yaml.length || yaml.length > MAX_CHART_TEXT,
    ) ||
    Buffer.byteLength(JSON.stringify(convertedCharts), "utf8") >
      MAX_CHARTS_BYTES ||
    Buffer.byteLength(result.rewritten, "utf8") > assetKind(kind).maxBytes
  )
    return null;
  return {
    yaml: result.rewritten,
    convertedCharts,
    changes: result.changes,
  };
}

/**
 * The conversions of historical texts in one read transaction, each
 * document's records read once. The caller has authorized the revision: this
 * asks nothing about rights and answers only what its text says.
 *
 * `document` is `{ id, kind, title, headRevisionId }`, the document whose
 * history or publication is read, and `revision` `{ id, documentId, yaml }`.
 * They differ in `documentId` when a publication shows a private copy's
 * revision; the records are the document's, the blocks the revision's.
 * `keep` is `RECORDED`, `PLACEHOLDERS` or `placedIn(…)`: a caller always says
 * which.
 *
 * A long document takes the process some 90 ms, and a list reads many: from
 * the second conversion on, whatever else waits runs first.
 */
export function createChartHistory(tx) {
  const lists = new Map();
  let converted = false;
  const recordsOf = (documentId) => {
    // A test double of an older transaction has no such repository.
    if (!lists.has(documentId))
      lists.set(documentId, tx.chartConversions?.list(documentId) ?? []);
    return lists.get(documentId);
  };
  const blocksOf = async (kind, { id, documentId, yaml }) =>
    kind === "doc" && yaml.includes("::block")
      ? await pinnedChartBlocks(tx, documentId, id)
      : [];
  return {
    /** `convertHistoricalText` of the revision, or null; a head is always null. */
    async convert(document, revision, keep) {
      if (typeof keep !== "function")
        throw new TypeError("keep is a function.");
      if (
        revision.id === document.headRevisionId ||
        !mayHoldOldChart(document.kind, revision.yaml)
      )
        return null;
      const records = await recordsOf(document.id);
      if (!records.length) return null;
      const blocks = await blocksOf(document.kind, revision);
      if (converted) await new Promise((resolve) => setImmediate(resolve));
      converted = true;
      return convertHistoricalText({
        kind: document.kind,
        title: document.title,
        text: revision.yaml,
        blocks,
        records,
        keep,
      });
    },
  };
}

/**
 * `value`, a projected model `name`, with the text at `value` (a `Revision`)
 * or `value.root` (a `RenderSnapshot`) answered as `converted`; unchanged when
 * that is null. `convertHistoricalText` has decided the bounds; only a
 * snapshot whose other parts already fill the answer still falls back here.
 */
export function withConvertedCharts(name, value, converted) {
  if (converted === null) return value;
  const { yaml, convertedCharts, changes } = converted;
  const answered = (text) => ({
    ...text,
    yaml,
    ...diagnosticsAfter(text.diagnostics, text.valid, changes),
    convertedCharts,
  });
  try {
    return validateManagedModel(
      name,
      name === "RenderSnapshot"
        ? { ...value, root: answered(value.root) }
        : answered(value),
    );
  } catch (error) {
    if (error instanceof ProjectionValidationError) return value;
    throw error;
  }
}
