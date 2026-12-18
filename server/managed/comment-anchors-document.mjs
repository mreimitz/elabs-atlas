import { StoreError } from "./store-errors.mjs";
import { registerRevisionHook } from "./revision-hooks.mjs";
import {
  exactKeys,
  readSource,
  registerAnchorStrategy,
} from "./comment-anchors.mjs";
import {
  documentReferenceOf,
  HEADING_ID_PATTERN,
} from "./document-references.mjs";
import {
  convertedAnchorFinder,
  placedBlock,
} from "./chart-comment-anchors.mjs";
import {
  normalizeQuote,
  OPENING_BLOCK_ID,
  quoteInWords,
} from "./document-sections.mjs";

/**
 * DG-208: the anchors of a Markdown document (`doc`), registered with
 * DG-203's anchor registry (comment-anchors.mjs). A block is a heading's
 * section, named by the heading's `{#id}` (document-sections.mjs):
 *
 *   text   { blockId, quote, prefix?, suffix? }  a passage of the block; the
 *          quote is the selected text, prefix and suffix (at most 64
 *          characters each) the text right around it, which the browser uses
 *          to tell repeated quotes apart
 *   block  { blockId, quote? }  the whole block; `quote` is the passage of a
 *          text anchor that fell back to its block, kept for display
 *   chart  { blockId, chartId?, chartIndex?, series?, category? }  a chart
 *          in the block, or a part of it: a series, a category, or one value
 *          (both), by their CSV names. DG-268 (owner decision 2026-11-02):
 *          `chartId` is the chart's hidden name (its `id` attribute),
 *          `chartIndex` its place among the block's charts (from 1) for a
 *          chart without one; at most one of the two. An anchor with
 *          neither (written before DG-268) is on any chart of the block
 *          that has the part
 *   embed  { blockId, ref, series?, category? }  an embedded figure's
 *          placement in the block, by its `ws/` reference ("Comment on its
 *          placement here"). DG-557: on a placed chart (`::chart-asset`) also
 *          a part of it, as a `chart` anchor's: a series by the name the
 *          chart shows it with, a category by its x value. The chart's data
 *          is another asset's, so the names are not checked; a part the chart
 *          no longer has is shown on the whole chart
 *
 * The anchor is user data: stored and returned, never interpreted as
 * instructions.
 *
 * Re-anchoring (owner decision 6): after every revision of a document, each
 * open, unorphaned thread on it is checked against the new text. A text
 * anchor whose quote is gone becomes a block anchor that keeps the old quote;
 * a thread whose block (or chart part, or figure) is gone becomes orphaned at
 * that revision; an orphaned thread whose target is back is restored (a text
 * anchor whose block is back without its quote falls back to the block).
 * DG-268: a chart anchor follows its chart by `chartId` to whichever block
 * holds it now; a `chartIndex` anchor, or one written before DG-268 that
 * fits exactly one chart of its block, takes that chart's `chartId` once the
 * chart has one. A chart is only ever found in the anchor's own block, so a
 * reader's copy of the anchor (DG-238 `followPublicationAnchors`) never names
 * a chart, or a block, the published text does not have there.
 * DG-557: an anchor on a placed chart follows it to the block that places it
 * now. A `chart` anchor whose chart the conversion made a chart of its own goes
 * to that chart (chart-comment-anchors.mjs).
 * Resolved threads that are not orphaned are left as they are, as element
 * threads are. "Restore as new draft" appends a revision, so it re-anchors.
 */
export const DOCUMENT_ANCHOR_KINDS = Object.freeze([
  "text",
  "block",
  "chart",
  "embed",
]);
export const DOCUMENT_ANCHOR_LIMITS = Object.freeze({
  quoteChars: 1000,
  contextChars: 64,
  partChars: 200,
  chartIndex: 10000,
});

const codePoints = (value) => [...value].length;
// A heading's `{#id}`, or `OPENING_BLOCK_ID` for the text before the first
// heading (owner decision 2026-10-27: commentable without editing the text).
function blockId(value) {
  if (
    typeof value !== "string" ||
    (value !== OPENING_BLOCK_ID && !HEADING_ID_PATTERN.test(value))
  )
    throw new StoreError("invalid-input");
  return value;
}
function quote(value) {
  if (
    typeof value !== "string" ||
    value.includes("\0") ||
    codePoints(value) > DOCUMENT_ANCHOR_LIMITS.quoteChars ||
    normalizeQuote(value) === ""
  )
    throw new StoreError("invalid-input");
  return value;
}
function context(value) {
  if (
    typeof value !== "string" ||
    value.includes("\0") ||
    codePoints(value) > DOCUMENT_ANCHOR_LIMITS.contextChars
  )
    throw new StoreError("invalid-input");
  return value;
}
function partName(value) {
  if (
    typeof value !== "string" ||
    value === "" ||
    value.includes("\0") ||
    codePoints(value) > DOCUMENT_ANCHOR_LIMITS.partChars
  )
    throw new StoreError("invalid-input");
  return value;
}
function chartIndex(value) {
  if (
    !Number.isInteger(value) ||
    value < 1 ||
    value > DOCUMENT_ANCHOR_LIMITS.chartIndex
  )
    throw new StoreError("invalid-input");
  return value;
}
const blockOf = (source, anchor) =>
  source.kind === "doc" ? (source.blocks?.get(anchor.blockId) ?? null) : null;

const text = {
  kind: "text",
  validate(anchor) {
    exactKeys(anchor, ["kind", "blockId", "quote"], ["prefix", "suffix"]);
    const normalized = {
      kind: "text",
      blockId: blockId(anchor.blockId),
      quote: quote(anchor.quote),
    };
    if (anchor.prefix !== undefined) normalized.prefix = context(anchor.prefix);
    if (anchor.suffix !== undefined) normalized.suffix = context(anchor.suffix);
    return normalized;
  },
  exists(source, anchor) {
    const block = blockOf(source, anchor);
    return block !== null && quoteInWords(block.words, anchor.quote);
  },
};

const block = {
  kind: "block",
  validate(anchor) {
    exactKeys(anchor, ["kind", "blockId"], ["quote"]);
    const normalized = { kind: "block", blockId: blockId(anchor.blockId) };
    if (anchor.quote !== undefined) normalized.quote = quote(anchor.quote);
    return normalized;
  },
  exists: (source, anchor) => blockOf(source, anchor) !== null,
};

const hasPart = (parts, anchor) =>
  (anchor.series === undefined || parts.series.has(anchor.series)) &&
  (anchor.category === undefined || parts.categories.has(anchor.category));

/** The charts of the anchor's block that it names (the chart by its id or place, else any). */
function chartsNamed(block, anchor) {
  if (anchor.chartId !== undefined)
    return block.charts.filter((parts) => parts.id === anchor.chartId);
  if (anchor.chartIndex !== undefined)
    return block.charts.filter((parts) => parts.index === anchor.chartIndex);
  return block.charts;
}

const chart = {
  kind: "chart",
  validate(anchor) {
    exactKeys(
      anchor,
      ["kind", "blockId"],
      ["chartId", "chartIndex", "series", "category"],
    );
    if (anchor.chartId !== undefined && anchor.chartIndex !== undefined)
      throw new StoreError("invalid-input");
    const normalized = { kind: "chart", blockId: blockId(anchor.blockId) };
    if (anchor.chartId !== undefined) {
      if (
        typeof anchor.chartId !== "string" ||
        !HEADING_ID_PATTERN.test(anchor.chartId)
      )
        throw new StoreError("invalid-input");
      normalized.chartId = anchor.chartId;
    }
    if (anchor.chartIndex !== undefined)
      normalized.chartIndex = chartIndex(anchor.chartIndex);
    if (anchor.series !== undefined)
      normalized.series = partName(anchor.series);
    if (anchor.category !== undefined)
      normalized.category = partName(anchor.category);
    return normalized;
  },
  exists(source, anchor) {
    const found = blockOf(source, anchor);
    if (found === null) return false;
    return chartsNamed(found, anchor).some((parts) => hasPart(parts, anchor));
  },
};

/**
 * Where a chart anchor stands in `source` now: the anchor (possibly moved to
 * its chart's block, or naming its chart by `chartId`), or null when its
 * chart or part is gone.
 */
function placeChart(source, anchor) {
  const found = blockOf(source, anchor);
  if (anchor.chartId !== undefined) {
    if (found?.charts.some((parts) => parts.id === anchor.chartId))
      return chart.exists(source, anchor) ? anchor : null;
    // The chart moved to another block: chart ids are the document's own.
    for (const [id, block] of source.blocks ?? [])
      for (const parts of block.charts)
        if (parts.id === anchor.chartId)
          return hasPart(parts, anchor) ? { ...anchor, blockId: id } : null;
    return null;
  }
  if (found === null) return null;
  const fits = chartsNamed(found, anchor).filter((parts) =>
    hasPart(parts, anchor),
  );
  if (fits.length === 0) return null;
  if (fits.length === 1 && fits[0].id !== null) {
    const { chartIndex: _place, ...rest } = anchor;
    return { ...rest, chartId: fits[0].id };
  }
  return anchor;
}

const embed = {
  kind: "embed",
  validate(anchor) {
    exactKeys(anchor, ["kind", "blockId", "ref"], ["series", "category"]);
    if (
      typeof anchor.ref !== "string" ||
      documentReferenceOf(anchor.ref)?.form !== "ws"
    )
      throw new StoreError("invalid-input");
    const normalized = {
      kind: "embed",
      blockId: blockId(anchor.blockId),
      ref: anchor.ref,
    };
    if (anchor.series !== undefined)
      normalized.series = partName(anchor.series);
    if (anchor.category !== undefined)
      normalized.category = partName(anchor.category);
    return normalized;
  },
  exists(source, anchor) {
    const found = blockOf(source, anchor);
    if (found === null) return false;
    // Only a placed chart has parts.
    return anchor.series === undefined && anchor.category === undefined
      ? found.figures.has(anchor.ref)
      : found.placedCharts.has(anchor.ref);
  },
};

/** Where an embed anchor stands in `source` now, as `placeChart`. */
function placeEmbed(source, anchor) {
  if (embed.exists(source, anchor)) return anchor;
  if (source.kind !== "doc") return null;
  const block = placedBlock(source, anchor.ref);
  return block === null ? null : { ...anchor, blockId: block };
}

for (const strategy of [text, block, chart, embed])
  registerAnchorStrategy(strategy);

/**
 * What a revision does to one thread (`{ anchor, status, orphaned }`) whose
 * document now reads as `source` (`readSource("doc", …)`): `{ anchor,
 * orphaned }`, the thread's new state, or null when nothing changes.
 */
export function reanchorDocumentThread(source, thread) {
  const { anchor, status, orphaned } = thread;
  if (!DOCUMENT_ANCHOR_KINDS.includes(anchor?.kind)) return null;
  if (!orphaned && status !== "open") return null;
  if (anchor.kind === "chart" || anchor.kind === "embed") {
    const placed = (anchor.kind === "chart" ? placeChart : placeEmbed)(
      source,
      anchor,
    );
    if (placed === null) return orphaned ? null : { anchor, orphaned: true };
    if (placed === anchor && !orphaned) return null;
    return { anchor: placed, orphaned: false };
  }
  const present = blockOf(source, anchor) !== null;
  if (!present) return orphaned ? null : { anchor, orphaned: true };
  if (anchor.kind === "text" && !text.exists(source, anchor))
    return {
      anchor: { kind: "block", blockId: anchor.blockId, quote: anchor.quote },
      orphaned: false,
    };
  return orphaned ? { anchor, orphaned: false } : null;
}

async function reanchorDocument(tx, event) {
  if (event.kind !== "doc") return;
  const threads = await tx.comments.documentAnchorThreads(event.documentId);
  if (threads.length === 0) return;
  const source = await readSource(event.kind, event.sourceBytes);
  const changes = [];
  const convertedAnchor = convertedAnchorFinder(tx, {
    documentId: event.documentId,
    source,
  });
  for (const thread of threads) {
    let next = reanchorDocumentThread(source, thread);
    if (thread.anchor.kind === "chart" && (next?.orphaned ?? thread.orphaned)) {
      const anchor = await convertedAnchor(thread.anchor, [
        event.parentRevisionId,
        thread.revisionId,
      ]);
      if (anchor) next = { anchor, orphaned: false };
    }
    if (next) changes.push({ threadId: thread.id, ...next });
  }
  if (changes.length === 0) return;
  await tx.comments.reanchorDocumentThreads({
    revisionId: event.revisionId,
    changes,
  });
}
export const DOCUMENT_ANCHOR_HOOK = "comments.document-anchors";
registerRevisionHook({
  name: DOCUMENT_ANCHOR_HOOK,
  afterRevision: reanchorDocument,
});
