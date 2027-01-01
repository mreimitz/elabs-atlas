import { StoreError } from "./store-errors.mjs";
import { yamlBoundsDiagnostics } from "./safe-yaml.mjs";
import { mayBelong, OWNED_KIND } from "./owned-charts.mjs";
import { MAX_SNAPSHOT_ITEMS } from "./repositories/folder-publications.mjs";
import { parseChart } from "../../src/spec/chart-source.mjs";

/**
 * The table guard: what may not reach Public because a table would stay
 * behind. One rule, asked by folder publications
 * (folder-publication-services.mjs) and by the publications an approval makes
 * along the way (review-services.mjs `refuseTables`).
 */

// DG-593: how many charts one read takes to see which read a table.
const CHART_TEXTS = 50;
// DG-593: how many documents one question about own tables may name
// (`holdingTables` of repositories/folder-publications.mjs refuses more).
// Documents that show charts of their own can bring more charts than that.
const TABLE_PARENTS = 2 * MAX_SNAPSHOT_ITEMS;

/**
 * DG-588: which of `documents` (`{ id, kind, headRevisionId }`) are a table
 * or hold tables. Their rows go to Public only with a request of their own,
 * which asks how they go and what the tables they name may show
 * (table-publishing.mjs), so none of these is copied with a folder: it would
 * arrive without its rows or its tables.
 *
 * DG-593: a chart too, when it has a table or its text reads one. The text
 * is parsed as a chart, never searched, and only within its YAML bound. A
 * text past that bound, or one that cannot be read, is not found here: the
 * creation refuses the first (`requireSourceBounds`). `reads` keeps the
 * answer by revision, for a plan made twice.
 */
export async function holdingTables(tx, documents, reads = new Map()) {
  const fp = tx.folderPublications,
    parents = documents
      .filter((d) => mayBelong(d.kind, "table"))
      .map((d) => d.id),
    found = new Set();
  for (let n = 0; n < parents.length; n += TABLE_PARENTS)
    for (const id of await fp.holdingTables(
      parents.slice(n, n + TABLE_PARENTS),
    ))
      found.add(id);
  for (const d of documents) if (d.kind === "table") found.add(d.id);
  const charts = documents.filter(
      (d) => d.kind === OWNED_KIND && !found.has(d.id),
    ),
    unread = charts.filter((d) => !reads.has(d.headRevisionId));
  for (let n = 0; n < unread.length; n += CHART_TEXTS) {
    const some = unread.slice(n, n + CHART_TEXTS),
      bytes = await fp.sourceBytes(some.map((d) => d.headRevisionId));
    for (const d of some) {
      const r = bytes.get(d.headRevisionId);
      if (!r || r.documentId !== d.id) throw new StoreError("conflict");
      const text = Buffer.from(r.sourceBytes).toString("utf8");
      reads.set(
        d.headRevisionId,
        yamlBoundsDiagnostics(d.kind, text) === null &&
          parseChart(text).value?.data?.table !== undefined,
      );
    }
  }
  for (const d of charts) if (reads.get(d.headRevisionId)) found.add(d.id);
  return found;
}
/**
 * DG-593: the source documents of `items` that stay out because of a chart
 * that has a table or reads one: a chart of the library itself, and the
 * document that shows a chart of its own (`ownCharts`), never that chart.
 * One that is `unchanged` in Public is not asked about.
 */
export async function showingTables(tx, items, reads) {
  const same = new Set(
      items
        .filter((i) => i.action === "unchanged")
        .map((i) => i.sourceDocumentId),
    ),
    staysOut = (i) => i.sourceParentId ?? i.sourceDocumentId,
    charts = items.filter(
      (i) => i.kind === OWNED_KIND && !same.has(staysOut(i)),
    );
  if (!charts.length) return new Set();
  const found = await holdingTables(
    tx,
    charts.map((i) => ({
      id: i.sourceDocumentId,
      kind: i.kind,
      headRevisionId: i.sourceRevisionId,
    })),
    reads,
  );
  return new Set(
    charts.filter((i) => found.has(i.sourceDocumentId)).map(staysOut),
  );
}
