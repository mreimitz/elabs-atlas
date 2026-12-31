import { randomUUID } from "node:crypto";
import { loadChart } from "../../src/spec/chart-source.mjs";
import { MAX_ASSET_SOURCE_BYTES } from "./asset-kinds.mjs";
import {
  CONVERSION_KINDS,
  diagnosticsAfter,
  inventoryCharts,
  matchCharts,
} from "./chart-conversion.mjs";
import { chartAnchorMover } from "./chart-comment-anchors.mjs";
import { mayHoldOldChart, pinnedChartBlocks } from "./chart-history.mjs";
import { MAX_DOCUMENT_PINS } from "./document-pins.mjs";
import { MAX_OWNED_CHARTS, MAX_TOGETHER, OWNED_KIND } from "./owned-charts.mjs";
import { emptyPlan, publicRevision } from "./public-copies.mjs";
import { commandAudit } from "./service-context.mjs";
import { CONTENT_RENDERER } from "./source-selection.mjs";
import { isRefusal, StoreError } from "./store-errors.mjs";

/**
 * DG-557: converts the older charts one document or story holds in its own
 * text (chart-conversion.mjs) into charts that belong to it, in one
 * transaction: the charts, the document's next revision that places them, and
 * the records of both (migration 148). It publishes nothing, and every
 * earlier revision keeps its text. What it writes carries the name of the
 * person whose version it converts: only a draft's author may propose it.
 *
 * A private copy and its original are converted each on its own, in any
 * order. Whichever comes second links the charts they share, the copy's chart
 * to the original's (`published_as`), so an approved copy changes the
 * original's charts instead of adding new ones. Both hold the original's row,
 * so the two conversions never pass each other.
 */

/** The summary of a revision the conversion wrote, in the document's history. */
export const CONVERSION_SUMMARY = "Charts moved into chart assets";
/** The audited action of everything it writes. */
export const CONVERSION_AUDIT_ACTION = "document.convert-charts";

/** Why a document is left as it is for now, or cannot be converted at all. */
export const CONVERSION_SKIPS = Object.freeze({
  trash: "The document is in the Trash.",
  editing: "Someone is editing the document.",
  proposal: "Changes of the document, or of a copy, wait for approval.",
  "folder-publication": "The document is in a folder that is being published.",
  "not-utf8": "The document is not UTF-8 text.",
  placement: "The text with the new charts would have an error.",
  charts: `The document would have more than ${MAX_OWNED_CHARTS} charts of its own.`,
  together: `The document would place ${MAX_TOGETHER} charts of its own or more, which cannot be published together.`,
  references: `The document would name more than ${MAX_DOCUMENT_PINS} other assets.`,
  size: "The document's text would be too long.",
});

const UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const textOf = (revision) => UTF8.decode(revision.sourceBytes);
/** A stored record (`tx.chartConversions`) as `matchCharts` compares it. */
const recorded = (record) => ({
  record,
  blockId: record.blockId,
  source: {
    name: record.sourceName,
    title: record.sourceTitle,
    hash: record.sourceHash,
    occurrence: record.occurrence,
  },
});
/** An inventory's chart as `matchCharts` compares it. */
const found = (chart) => ({
  chart,
  blockId: chart.block?.id ?? null,
  source: chart.source,
});
const converts = (chart) => chart.asset !== null && chart.placements.length > 0;

/** The document a converted chart becomes, as its first version is written: `yaml` its source. */
export const convertedChart = (yaml) => ({
  title: loadChart(yaml).chart.title,
  kind: OWNED_KIND,
  revision: {
    sourceBytes: new Uint8Array(Buffer.from(yaml, "utf8")),
    schemaVersion: "1",
    rendererVersion: CONTENT_RENDERER,
    summary: "",
    valid: true,
    diagnostics: [],
    reviewBasePublicationId: null,
    dependencies: [],
  },
});

/** A read PostgreSQL itself holds read only: a write in it fails whoever sends it. */
const readOnly = (store, fn) =>
  store.read(async (tx) => {
    await tx.query("SELECT set_config('transaction_read_only','on',true)");
    return fn(tx);
  });

/**
 * The rows a conversion read changed before it held them; it starts again. An
 * error of the store's own, which hands on no other as it is; its code is no
 * refusal, and `settled` never lets it out.
 */
class Moved extends StoreError {
  constructor() {
    super("rows-moved");
  }
}
const ATTEMPTS = 3;
/** A limit of the store a converted text would pass, and the stored one does not. */
const LIMITS = ["capacity-exceeded", "content-too-large"];
/** The most rows a restore holds for the conversion after it; past them it converts nothing. */
const MAX_RESTORE_ROWS = 1000;

/**
 * Whether the conversion after a restore that failed with `error` leaves the
 * restored text as it is stored: refused, past a limit, or, in the `last`
 * attempt, with rows that keep moving. A fault of the store or of the program
 * is none of these, and takes the restore back.
 */
export const leavesRestoredText = (error, last) =>
  isRefusal(error) ||
  (error instanceof StoreError && LIMITS.includes(error.code)) ||
  (last && error instanceof Moved);

/**
 * One conversion run at a time on a server, even with several replicas: each
 * converting transaction first takes this transaction advisory lock, without
 * waiting, so while one run converts another answers `busy` and stops (the
 * pattern of the search repair, search-text.mjs). Derived from a name, as the
 * store's other advisory locks are.
 */
const CONVERSION_LOCK =
  "SELECT pg_try_advisory_xact_lock(hashtextextended('atlas.chart-conversion',0)) AS locked";

/** `work(last)`'s answer, started again up to twice when its rows moved. */
export async function settled(work) {
  for (let attempt = 1; ; attempt++)
    try {
      return await work(attempt >= ATTEMPTS);
    } catch (error) {
      if (!(error instanceof Moved)) throw error;
      if (attempt >= ATTEMPTS) throw new StoreError("conflict");
    }
}

export function createChartConversionServices({ store }) {
  const live = (record) => record.owned && !record.deleted;
  const optional = async (read) => {
    try {
      return await read();
    } catch (error) {
      if (error instanceof StoreError && error.code === "not-found")
        return null;
      throw error;
    }
  };

  /**
   * The document `doc` is a private copy of or is published as, or null when
   * there is none or it is gone.
   */
  const originalOf = async (tx, doc) => {
    const id = doc.lineage?.sourceDocumentId ?? doc.publishedAs ?? null;
    return id === null ? null : optional(() => tx.documents.get(id));
  };

  /** The old charts in the text of revision `revisionId`, its blocks as it pins them. */
  async function chartsIn(tx, revisionId) {
    const r = await optional(() => tx.revisions.get(revisionId));
    if (r === null) return [];
    const { kind } = await tx.documents.get(r.documentId);
    let text;
    try {
      text = textOf(r);
    } catch {
      return [];
    }
    const blocks =
      kind === "doc" ? await pinnedChartBlocks(tx, r.documentId, r.id) : [];
    return inventoryCharts({ kind, text, blocks }).charts;
  }

  /** Those of `revisionId` as a person wrote it: before its conversion, when it is one. */
  async function chartsAt(tx, revisionId) {
    const own = (await tx.chartConversions.authored([revisionId])).get(
      revisionId,
    );
    return (await chartsIn(tx, own ?? revisionId)).filter(
      (chart) => chart.source,
    );
  }

  /**
   * The charts `doc` (head revision `head`) and `original` had in common:
   * those of the version the copy was made from or last brought up to, and of
   * the one the original last took from it, by a proposal or with its folder.
   */
  async function sharedCharts(tx, doc, head, original) {
    const base = head.reviewBasePublicationId
      ? await optional(() => tx.publications.get(head.reviewBasePublicationId))
      : null;
    const received = await tx.proposals.lastReceived(doc.id, original.id);
    const [delivered = null] =
      doc.publishedAs && tx.folderPublications
        ? await tx.folderPublications.copiesOf([doc.id])
        : [];
    const from = base?.revisionId ?? doc.lineage?.sourceRevisionId ?? null;
    const charts = [];
    for (const revisionId of new Set([
      from,
      received,
      delivered?.publishedSourceRevisionId ?? null,
    ]))
      if (revisionId !== null) charts.push(...(await chartsAt(tx, revisionId)));
    return charts.map(found);
  }

  /**
   * The publication the converted version of `doc` is based on when it is not
   * the one its head has (then undefined). A version that is what readers see
   * is based on its own publication, as a person's next edit would be. A copy
   * is based on the original's publication when that differs from the base it
   * had only by the original's own conversion: otherwise a copy that changed
   * nothing would be asked to take over changes nobody made.
   */
  async function convertedBase(tx, doc, head, original) {
    if (original === null)
      return doc.publicationId &&
        (await tx.publications.get(doc.publicationId)).revisionId === head.id
        ? doc.publicationId
        : undefined;
    if (!original.publicationId || !head.reviewBasePublicationId)
      return undefined;
    if (original.publicationId === head.reviewBasePublicationId)
      return undefined;
    const current = await tx.publications.get(original.publicationId),
      base = await optional(() =>
        tx.publications.get(head.reviewBasePublicationId),
      );
    const authored = (
      await tx.chartConversions.authored([current.revisionId])
    ).get(current.revisionId);
    return base !== null && authored === base.revisionId
      ? current.id
      : undefined;
  }

  /**
   * Moves the comments on charts of `text` (the head's) to the charts placed
   * for them, `converted` from a chart's index to its id; resolved comments
   * too. Before the new version is written, whose re-anchoring then finds each
   * of them in place. The readers' copy of an anchor is on the published text
   * and follows with the next publication.
   */
  async function moveThreads(tx, doc, head, text, inventory, converted) {
    const threads = await tx.comments.chartAnchorThreads(doc.id);
    if (threads.length === 0) return;
    const moved = chartAnchorMover({ text, inventory, converted });
    await tx.comments.reanchorDocumentThreads({
      revisionId: head.id,
      changes: threads.flatMap(({ id, anchor, orphaned }) => {
        const next = moved(anchor);
        return next === null
          ? []
          : [
              {
                threadId: id,
                anchor: next,
                orphaned: next.kind === "embed" ? false : orphaned,
              },
            ];
      }),
    });
  }

  /** The charts of the copies of `documentId` that may get a link to one of its charts. */
  async function unlinkedCharts(tx, documentId) {
    const charts = [];
    for (const id of await tx.chartConversions.counterparts(documentId))
      charts.push(
        ...(await tx.chartConversions.list(id)).filter(
          (record) => live(record) && (record.publishedAs ?? null) === null,
        ),
      );
    return charts;
  }
  /**
   * The rows a conversion of `doc` holds: its own, its charts', its
   * original's and those of the charts on either side that a link may join (a
   * link holds the chart it names too). All are taken at once, in the order
   * of their ids, as a chart's save takes the chart and its document.
   */
  async function rowsOf(tx, doc, original) {
    const linked = [
      ...(original ? await tx.chartConversions.list(original.id) : []),
      ...(await unlinkedCharts(tx, doc.id)),
    ];
    return new Set([
      doc.id,
      ...(original ? [original.id] : []),
      ...(await tx.documents.ownedChartIds(doc.id)),
      ...linked.map((record) => record.chartId),
    ]);
  }

  /**
   * `preview`: every decision up to the first write, on a read transaction without locks.
   * `held`: the head was written earlier in this transaction, by a restore, which holds these
   * rows; one more that is needed is not waited for out of order: the restore starts again. It
   * takes no conversion lock: that one only keeps two runs from doing the same work, and
   * a run at another document must not stop it. The writer's own editing lock does not count.
   */
  async function convertIn(
    tx,
    documentId,
    requestId,
    { preview = false, held = null } = {},
  ) {
    const restored = held !== null;
    if (!preview) {
      tx.write();
      if (!restored && !(await tx.query(CONVERSION_LOCK, [])).rows[0].locked)
        return { status: "busy", reason: null, charts: [] };
    }
    const first = await tx.documents.get(documentId);
    if (!CONVERSION_KINDS.includes(first.kind))
      throw new StoreError("invalid-input");
    const linkedId =
      first.lineage?.sourceDocumentId ?? first.publishedAs ?? null;
    const original0 = await originalOf(tx, first);
    const locked = await rowsOf(tx, first, original0);
    if (restored) {
      for (const id of locked) if (!held.has(id)) throw new Moved();
    } else if (!preview) await tx.documents.lockMany([...locked]);

    const doc = await tx.documents.get(documentId),
      skipped = (reason, charts = []) => ({
        status: "skipped",
        reason,
        charts,
      });
    if ((doc.lineage?.sourceDocumentId ?? doc.publishedAs ?? null) !== linkedId)
      throw new Moved();
    const head = await tx.revisions.get(doc.headRevisionId);
    let text;
    try {
      text = textOf(head);
    } catch {
      return skipped("not-utf8");
    }
    const blocks =
      doc.kind === "doc"
        ? restored
          ? // A restored version shows the blocks of that version, not their newest.
            await pinnedChartBlocks(tx, doc.id, head.id)
          : ((await tx.chartConversions.blocks([doc.id])).get(doc.id) ?? [])
        : [];
    const inventory = (chartId) =>
      inventoryCharts({
        kind: doc.kind,
        text,
        blocks,
        documentTitle: doc.title,
        ...(chartId ? { chartId } : {}),
      });
    const before = inventory(),
      wanted = before.charts.filter(converts);
    if (!wanted.length)
      return { status: "unchanged", reason: null, charts: before.charts };
    if (doc.deletedAt) return skipped("trash", before.charts);
    const busy = await tx.chartConversions.busy(doc.id, { editing: !restored });
    if (busy) return skipped(busy, before.charts);
    if (
      tx.folderPublications &&
      (await tx.folderPublications.openReaching({
        folderIds: [],
        documentIds: [doc.id],
      })) > 0
    )
      return skipped("folder-publication", before.charts);
    if (before.problems.length) return skipped("placement", before.charts);

    // A chart converted before whose old text came back with an earlier
    // version is placed again, when nobody changed it since.
    const pinned = new Set(head.dependencies.map((pin) => pin.documentId)),
      own = await tx.documents.ownedChartIds(doc.id),
      reusable = (await tx.chartConversions.list(doc.id)).filter(
        (record) =>
          live(record) && record.unchanged && !pinned.has(record.chartId),
      ),
      again = new Map();
    for (const chart of wanted) {
      const index = reusable.findIndex(
        (record) =>
          record.sourceHash === chart.source.hash &&
          record.blockId === (chart.block?.id ?? null),
      );
      if (index !== -1) again.set(chart.index, reusable.splice(index, 1)[0]);
    }
    const ids = new Map(
        wanted.map((chart) => [
          chart.index,
          again.get(chart.index)?.chartId ?? randomUUID(),
        ]),
      ),
      created = wanted.filter((chart) => !again.has(chart.index));
    for (const id of own) if (!locked.has(id)) throw new Moved();
    if (own.length + created.length > MAX_OWNED_CHARTS)
      return skipped("charts", before.charts);
    const placedOwn = own.filter((id) => pinned.has(id)).length;
    if (placedOwn + wanted.length >= MAX_TOGETHER)
      return skipped("together", before.charts);
    if (head.dependencies.length + wanted.length > MAX_DOCUMENT_PINS)
      return skipped("references", before.charts);

    // The same text again, its placements naming the real charts. A chart
    // block the text does not place stays a block.
    const result = inventory(
      (n) => ids.get(n) ?? "00000000-0000-4000-8000-000000000000",
    );
    const sourceBytes = new Uint8Array(Buffer.from(result.rewritten, "utf8"));
    if (
      sourceBytes.length > MAX_ASSET_SOURCE_BYTES &&
      sourceBytes.length > head.sourceBytes.length
    )
      return skipped("size", before.charts);
    if (preview)
      return { status: "would-convert", reason: null, charts: result.charts };

    const original = await originalOf(tx, doc);
    const published = original
      ? await sharedCharts(tx, doc, head, original)
      : doc.publicationId
        ? (
            await chartsAt(
              tx,
              (await tx.publications.get(doc.publicationId)).revisionId,
            )
          ).map(found)
        : null;
    // The original's charts the copy's are, when it is converted already.
    const ownRecords = await tx.chartConversions.list(doc.id),
      takenByCopy = new Set(
        ownRecords.filter(live).map((record) => record.publishedAs),
      ),
      originals = original
        ? (await tx.chartConversions.list(original.id)).filter(
            (record) =>
              live(record) &&
              record.visibility === "shared" &&
              !takenByCopy.has(record.chartId),
          )
        : [];
    const createdCharts = created.map(found),
      up = matchCharts(createdCharts, originals.map(recorded));
    // Whether the chart is a change of what is published already.
    const changed = (item) =>
      published !== null &&
      !published.some(
        (other) =>
          other.source.hash === item.source.hash &&
          other.blockId === item.blockId,
      ) &&
      up.get(item)?.source.hash !== item.source.hash;

    const actor = { id: head.actorId },
      audit = () => commandAudit(actor, CONVERSION_AUDIT_ACTION, requestId),
      pins = new Map();
    const pin = async (chartId, revisionId) =>
      pins.set(chartId, {
        kind: OWNED_KIND,
        reference: `ws/${chartId}`,
        documentId: chartId,
        revisionId,
        contentHash: (await tx.revisions.get(revisionId)).contentHash,
        authority: { type: "direct" },
      });
    for (const item of createdCharts) {
      const chartId = ids.get(item.chart.index),
        { revision, ...asset } = convertedChart(item.chart.asset),
        chart = await tx.documents.createWithRevision({
          ...asset,
          id: chartId,
          folderId: doc.folderId,
          ownerId: doc.ownerId,
          visibility: doc.visibility,
          parentDocumentId: doc.id,
          revision: { ...revision, actorId: actor.id },
          audit: audit(),
        });
      await tx.chartConversions.recordRevision({
        revisionId: chart.headRevisionId,
        documentId: chartId,
      });
      await tx.chartConversions.recordChart({
        chartId,
        chartRevisionId: chart.headRevisionId,
        documentId: doc.id,
        sourceRevisionId: head.id,
        blockId: item.blockId,
        source: item.source,
        changedFromPublication: changed(item),
      });
      await pin(chartId, chart.headRevisionId);
    }
    for (const record of again.values())
      await pin(record.chartId, record.headRevisionId);

    const stored = publicRevision(
      null,
      head,
      await tx.overrideBases.list(head.id),
      emptyPlan(),
    );
    if (doc.kind === "doc") await moveThreads(tx, doc, head, text, result, ids);
    const written = await tx.documents.append({
      documentId: doc.id,
      expectedHeadRevisionId: head.id,
      expectedVersion: doc.version,
      revision: {
        sourceBytes,
        actorId: actor.id,
        schemaVersion: head.schemaVersion,
        rendererVersion: head.rendererVersion,
        summary: CONVERSION_SUMMARY,
        ...diagnosticsAfter(head.diagnostics, head.valid, result.changes),
        reviewBasePublicationId: await convertedBase(tx, doc, head, original),
        dependencies: [...stored.dependencies, ...pins.values()],
        overrideBases: stored.overrideBases,
        manifest: head.manifest.version === 2 ? head.manifest : undefined,
        assetIds: head.assetIds,
        // The text shows the blocks it showed, never newer ones.
        pinsFromRevisionId: head.id,
      },
      audit: audit(),
    });
    await tx.chartConversions.recordRevision({
      revisionId: written.headRevisionId,
      documentId: doc.id,
      authoredRevisionId: head.id,
    });

    const link = async (chartId, publishedAs) =>
      tx.documents.linkPublishedAs({
        id: chartId,
        expectedVersion: (await tx.documents.get(chartId)).version,
        publishedAs,
        audit: audit(),
      });
    for (const [item, { record }] of up)
      await link(ids.get(item.chart.index), record.chartId);
    // The copies converted before this document: their charts, by copy.
    if (doc.visibility === "shared") {
      const copies = new Map();
      for (const record of await unlinkedCharts(tx, doc.id)) {
        if (!locked.has(record.chartId)) throw new Moved();
        copies.set(record.documentId, [
          ...(copies.get(record.documentId) ?? []),
          recorded(record),
        ]);
      }
      for (const records of copies.values())
        for (const [{ record }, item] of matchCharts(records, createdCharts))
          await link(record.chartId, ids.get(item.chart.index));
    }
    return {
      status: "converted",
      reason: null,
      charts: result.charts,
      revisionId: written.headRevisionId,
    };
  }

  return {
    /**
     * Converts document `documentId` (kind `doc` or `story`). Answers
     * `{ status, reason, charts }`: `converted`; `unchanged` (no old chart
     * that could be converted is placed in it); `skipped` with a `reason`
     * of `CONVERSION_SKIPS`, nothing written; or `busy`, nothing read or
     * written, while another run holds the conversion lock. `charts` are the inventory's,
     * a chart that cannot be converted among them with its `refusals`.
     * Running it again converts what is left.
     */
    convertDocument: (documentId) =>
      settled(() =>
        store.transaction((tx) =>
          convertIn(tx, documentId, `chart-conversion:${randomUUID()}`),
        ),
      ),
    /**
     * The rows `convertRestored` needs beside the document's own when `text`
     * is restored in it, for the restore to take with its first locks; none
     * for a document that was never converted, null when they are too many.
     */
    async restoredRows(tx, { documentId, kind, text }) {
      if (!mayHoldOldChart(kind, text)) return [];
      if (!(await tx.chartConversions?.list(documentId))?.length) return [];
      const doc = await tx.documents.get(documentId),
        rows = await rowsOf(tx, doc, await originalOf(tx, doc));
      return rows.size > MAX_RESTORE_ROWS
        ? null
        : [...rows].filter((id) => id !== documentId);
    },
    /**
     * The same as `convertDocument` for a head that this transaction has just
     * written by restoring an earlier version, as the person who restored it.
     * A chart the document had before is placed again when nobody changed it
     * since. A document that was never converted is left alone (null). `rows`
     * are those `restoredRows` named, which the transaction holds. Its caller
     * runs the whole restore in `settled`.
     */
    async convertRestored(tx, { documentId, kind, text, requestId, rows }) {
      if (rows === null || !mayHoldOldChart(kind, text)) return null;
      if (!(await tx.chartConversions?.list(documentId))?.length) return null;
      return convertIn(tx, documentId, requestId, {
        held: new Set([documentId, ...rows]),
      });
    },
    /**
     * What `convertDocument` would answer now, `would-convert` in place of
     * `converted`. Writes nothing and locks nothing.
     */
    previewDocument: (documentId) =>
      settled(() =>
        readOnly(store, (tx) =>
          convertIn(tx, documentId, null, { preview: true }),
        ),
      ),
    /**
     * The next documents a run looks at (`tx.chartConversions.candidates`), as
     * short as a request: changes to rights wait for this transaction.
     */
    candidates: ({ after, limit }) =>
      readOnly(store, (tx) =>
        tx.chartConversions.candidates({
          kinds: CONVERSION_KINDS,
          after,
          limit,
        }),
      ),
    /**
     * How many older charts the published version of `documentId` still draws
     * from its text; 0 when nothing is published.
     */
    publishedOldCharts: (documentId) =>
      readOnly(store, async (tx) => {
        const { publicationId } = await tx.documents.get(documentId);
        if (!publicationId) return 0;
        const { revisionId } = await tx.publications.get(publicationId);
        return (await chartsIn(tx, revisionId)).length;
      }),
  };
}
