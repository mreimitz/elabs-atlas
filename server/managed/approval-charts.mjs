/**
 * DG-557: which revision of a chart an approval publishes. One rule, asked by
 * every function that publishes a chart with its document, by the table guard
 * that looks at it first, and by what shows it before. Nothing here reads the
 * database: the caller holds the locks and brings the rows.
 *
 * Every answer is `{ use, revisionId, reason }`:
 * - `wanted`: `revisionId` is published.
 * - `current`: the chart's publication stays; `revisionId` is what it shows.
 * - `none`: nothing is published, for `reason`.
 */
import { loadChartDefinition } from "../../src/spec/chart-source.mjs";
import { chartColumnUses } from "./chart-publish-checks.mjs";
import { ownedBy } from "./owned-charts.mjs";
import { yamlBoundsDiagnostics } from "./safe-yaml.mjs";

/**
 * DG-443: the YAML bound diagnostics of stored revision `r` as a document of `kind`
 * (safe-yaml.mjs `yamlBoundsDiagnostics`: null within its kind's write bounds, or for a kind
 * that is not YAML). A revision stored before DG-64 can be past one; a publish path checks it
 * before anything parses that text or anything is published.
 */
export const storedPastBound = (kind, r) =>
  yamlBoundsDiagnostics(kind, Buffer.from(r.sourceBytes).toString("utf8"));

/**
 * Why a chart a whiteboard shows fails the board's approval, as its refusal
 * says it (owned-charts.mjs `ownedChartMessage`), or null for any other reason
 * nothing is published. Only a chart that is broken fails it: in the Trash,
 * with errors, or past its YAML bound.
 */
export const brokenChart = (reason) =>
  reason === "linked-trashed"
    ? "trashed"
    : ["trashed", "invalid", "past-bound"].includes(reason)
      ? reason
      : null;

/**
 * Whether `reason` refuses the approval of every document that shows the
 * chart, whatever readers see of it now: `moved-since` (its Public copy moved
 * to the library, `chartIntoLinked`), and `changed-since` (what the approval
 * was asked for is no longer there), which a folder publication's read notes.
 */
export const refusesApproval = (reason) =>
  reason === "moved-since" || reason === "changed-since";

const none = (reason) => ({ use: "none", revisionId: null, reason });
const answer = (name, revisionId) => ({ use: name, revisionId, reason: null });

/**
 * The revision of a chart its document asks to publish. A whiteboard pins
 * nothing: it is the chart as it was when the proposal was submitted
 * (`atProposal`), null when it had no revision then. A document published at
 * its head (`atHead`) takes the chart's head, any other the revision it pins.
 */
export const wantedChartRevision = ({
  board = false,
  atHead = false,
  atProposal = null,
  headRevisionId = null,
  pinnedRevisionId = null,
}) => (board ? atProposal : atHead ? headRevisionId : pinnedRevisionId);

/** Why revision `r` of `chart`, a chart of `ownerId`, cannot be published, or null. */
function unusable(chart, ownerId, r) {
  if (chart.deletedAt) return "trashed";
  if (!ownedBy(chart, ownerId)) return "not-own";
  if (r.documentId !== chart.id) return "not-its-revision";
  return null;
}
const unfit = (chart, r) =>
  r.valid !== true
    ? "invalid"
    : storedPastBound(chart.kind, r)
      ? "past-bound"
      : null;

/**
 * A chart of `parentId`, the document published in place, as revision `r`.
 * `published` is the revision its current publication shows, or null. That
 * revision, or a later one, stays public: a chart never goes back.
 */
export function chartInPlace({ chart, parentId, r, published = null }) {
  const reason =
    unusable(chart, parentId, r) ??
    (chart.visibility !== "shared" ? "not-shared" : null);
  if (reason) return none(reason);
  if (
    published &&
    (published.id === r.id ||
      Date.parse(published.createdAt) > Date.parse(r.createdAt))
  )
    return answer("current", published.id);
  const broken = unfit(chart, r);
  return broken ? none(broken) : answer("wanted", r.id);
}

/** Revision `r` of a chart of `sourceId`, to be published as a chart of another document. */
export function chartFromSource({ chart, sourceId, r }) {
  const reason = unusable(chart, sourceId, r) ?? unfit(chart, r);
  return reason ? none(reason) : answer("wanted", r.id);
}

/**
 * What the chart `linked` of `parentId` shows once revision `r` of the chart
 * it was published from (`chartFromSource`) is approved. `published` is the
 * revision `linked` shows now, or null; `received` the revision it last got
 * from there, or null; `converted` the conversion's record of that chart
 * (DG-557), or null. It is left as it is when it shows that content already,
 * and when nothing changed since it was last published this way: a proposal
 * about something else never takes back what another person did since.
 * One moved to the library is changed there, by its own writers.
 */
export function chartIntoLinked({
  linked,
  parentId,
  r,
  published = null,
  received = null,
  converted = null,
}) {
  const inLibrary = (linked.parentDocumentId ?? null) === null;
  if (linked.deletedAt) return none("linked-trashed");
  if (!(inLibrary || ownedBy(linked, parentId))) return none("linked-not-own");
  if (!linked.publicationId)
    return inLibrary ? none("linked-unpublished") : answer("wanted", r.id);
  if (
    published.contentHash === r.contentHash ||
    received?.contentHash === r.contentHash ||
    (converted?.chartRevisionId === r.id && !converted.changedFromPublication)
  )
    return answer("current", published.id);
  return inLibrary ? none("moved-since") : answer("wanted", r.id);
}

/**
 * DG-593: what the chart in `text` reads its rows from, `{ tableId, view, columns }`, `columns` being
 * every column of the table its text uses (not those it works out itself). Null for a chart with rows
 * of its own, and for a text that is no sound chart: that one is refused where it is published.
 */
export function chartTable(text) {
  const { chart } = loadChartDefinition(text);
  if (!chart?.rowsFrom) return null;
  const own = new Set(
    chart.data.columns.flatMap(({ key, formula }) =>
      typeof formula === "string" ? [key] : [],
    ),
  );
  return {
    tableId: chart.rowsFrom.ref.replace(/^ws\//, "").toLowerCase(),
    view: chart.rowsFrom.view,
    columns: [
      ...new Set(chartColumnUses(text).map(({ column }) => column)),
    ].filter((key) => !own.has(key)),
  };
}

/** Whether `copy` (table-published.mjs `waitingCopyOf`) holds every column `source` (`chartTable`) uses. */
export const holdsColumns = (copy, source) => {
  const held = new Set(copy.table.columns.map(({ key }) => key));
  return source.columns.every((key) => held.has(key));
};
