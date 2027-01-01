/**
 * DG-574: charts owned by a document, story or whiteboard. An owned chart is
 * an ordinary `chart` document that names its parent
 * (`documents.parent_document_id`); the database keeps its folder,
 * visibility, owner and Trash state equal to the parent's.
 */
import { StoreError } from "./store-errors.mjs";

/** The one kind that a document's published text pins. */
export const OWNED_KIND = "chart";
/**
 * DG-587: the kinds that can belong to another document. A table can belong to
 * the same three as a chart, and to a workbook. It shares their place, owner,
 * sharing and Trash, and goes to Public with them (DG-588, review-services.mjs
 * `deliverTables`); no text pins it, so what a document pins still reads
 * `OWNED_KIND` and `mayOwnCharts`.
 */
export const OWNED_KINDS = Object.freeze(["chart", "table"]);
/** The kinds a chart can belong to (the database checks the same three). */
export const CHART_PARENT_KINDS = Object.freeze(["doc", "story", "whiteboard"]);
export const mayOwnCharts = (kind) => CHART_PARENT_KINDS.includes(kind);
/** Whether a document of kind `parent` may own one of `kind` (the database's rule). */
export const mayOwn = (parent, kind) =>
  OWNED_KINDS.includes(kind) &&
  (mayOwnCharts(parent) || (parent === "workbook" && kind === "table"));
/**
 * DG-593: the same, and a chart with its table. The database keeps such a
 * table, but nothing creates one yet: whoever creates or places a document
 * asks `mayOwn` (and `requireOpenParent`), whoever reads what is stored asks
 * this.
 */
export const mayBelong = (parent, kind) =>
  mayOwn(parent, kind) || (parent === "chart" && kind === "table");
/**
 * Whether a document of `kind` may own any other document. Not a chart: what
 * asks this offers tables to people and assistants, which no chart has yet
 * (DG-593). What must follow a stored table asks `mayBelong`.
 */
export const mayOwnDocuments = (kind) =>
  mayOwnCharts(kind) || kind === "workbook";
/** The most tables one workbook holds (src/spec `TABLE_LIMITS.tablesPerWorkbook`). */
export const MAX_WORKBOOK_TABLES = 20;
/** The most charts one document, story or whiteboard can own. */
export const MAX_OWNED_CHARTS = 200;
/** The most documents one approval publishes: the document and its own charts. */
export const MAX_TOGETHER = 50;
/**
 * Why a command on an owned chart is refused (StoreError `owned-chart-refused`
 * with `refusal`, 409 `conflict`): each sentence says what to do. All are
 * reached only by someone who may change the chart or its parent, except the
 * `template-` ones (DG-557): anyone who reads the template meets those, so
 * they name nothing. The `board-` ones (DG-557) are met by who approves a
 * board: these name nothing either, and `ownedChartMessage` names the chart to
 * an approver who may read it.
 */
export const OWNED_CHART_REFUSALS = Object.freeze({
  "full-of-tables": `This already holds ${MAX_WORKBOOK_TABLES} tables, the most there can be. Let one of them stand alone first.`,
  full: `This document already has ${MAX_OWNED_CHARTS} charts of its own. Move some of them to the library first.`,
  "not-owned": "This chart is in the library already.",
  "private-copy":
    "This chart belongs to your private copy. Suggest the copy's changes first, then move the chart of the original to the library.",
  linked:
    "This chart is published together with the document it belongs to, as a chart of that document's other version, so it stays there.",
  folder:
    "You can change this chart, but you cannot add to the folder it is in. Ask an owner of the folder to move it to the library.",
  "table-owned":
    "This table is in a workbook or document already. Add the new table there.",
  "table-private":
    "This table is a private copy. Suggest its changes first, then do this with the original.",
  "table-folder":
    "You can change this table, but you cannot add to the folder it is in. Ask an owner of the folder to do this.",
  "table-published":
    "This table is published, or waits for a review, by itself, so no workbook can be made around it. Make a copy of it and use the copy.",
  "workbook-copy": "This workbook cannot be copied with its tables yet.",
  "chart-copy": "This chart cannot be copied with its data table yet.",
  "board-copy":
    "This board has a chart with a data table of its own, which cannot be copied yet.",
  "chart-table": "A chart cannot get a data table of its own yet.",
  "table-alone": "This table stands alone already.",
  "table-linked":
    "This table is published together with the document it belongs to, so it stays there.",
  "template-kind":
    "This is not a template. Choose a document, story or whiteboard of Public › Templates.",
  "template-other-kind":
    "This template makes another kind of document. Choose a template of the kind you are making.",
  "template-unpublished":
    "This template is not published yet. Ask an administrator to publish it.",
  "template-table":
    "This template has a chart that takes its numbers from a data table, and such a chart cannot be copied yet. Choose another template.",
  "template-own-table":
    "This template names a data table that belongs to it, and such a table cannot be copied yet. Choose another template, or ask an administrator to remove the table from it and publish it again.",
  "template-chart":
    "This template has a chart that cannot be copied. Ask an administrator to publish the template again.",
  "template-old-chart":
    "This template shows charts of an older kind that cannot all be copied. Ask an administrator to check its charts and publish the template again.",
  "template-placement":
    "This template names one of its charts in a way that cannot be copied. Ask an administrator to place the chart again.",
  "template-title":
    "This template's header could not take the name. Choose another start, or fix the template.",
  "template-full": `This template has more than ${MAX_OWNED_CHARTS} charts of its own, the most a document can have. Choose another template.`,
  "board-chart":
    "This board shows a chart of its own that cannot be published. Restore or correct the chart, or take it off the board, then send the board for review again.",
  "board-library-chart":
    "This board shows a library chart that cannot be published. Restore or correct the chart, or take it off the board, then send the board for review again.",
  "moved-since":
    "A chart in this version was changed, but the chart it came from was moved to the library. Use the library chart instead, or undo the change to the chart, then try again.",
});
/** The error for one of `OWNED_CHART_REFUSALS`, with what `ownedChartMessage` may name. */
export const ownedChartRefused = (refusal, named = {}) =>
  Object.assign(new StoreError("owned-chart-refused"), { refusal, ...named });
// What is wrong with a board's chart, by reason (approval-charts.mjs), and what helps.
const BOARD_CHART_REASONS = new Map([
  ["trashed", ["is in the Trash", "Restore the chart"]],
  ["invalid", ["has errors", "Correct the chart"]],
  ["past-bound", ["is too large", "Make the chart smaller"]],
]);
/**
 * The sentence for an `owned-chart-refused` error, or null for a refusal
 * unknown here. Only a `board-` refusal says more: with the chart's `title`,
 * set only for an approver who may read that chart, it names the chart and,
 * when `reason` is known, what is wrong with it. A reason without a title is
 * never told.
 */
export function ownedChartMessage({ refusal, title, reason } = {}) {
  if (!Object.hasOwn(OWNED_CHART_REFUSALS, refusal ?? "")) return null;
  const name = quotable(title);
  if (!refusal.startsWith("board-") || name === null)
    return OWNED_CHART_REFUSALS[refusal];
  const [wrong, help] = BOARD_CHART_REASONS.get(reason) ?? [
    "cannot be published",
    "Restore or correct the chart",
  ];
  return `This board shows ${refusal === "board-chart" ? "its own" : "the library"} chart “${name}”, which ${wrong}. ${help}, or take it off the board, then send the board for review again.`;
}
/** `title` cut to a length fit to quote, or null when it is not fit. */
function quotable(title) {
  return typeof title === "string" && title.trim() && !/\p{Cc}/u.test(title)
    ? [...title.trim()].slice(0, 200).join("")
    : null;
}
/**
 * DG-593: the gate every write of a new document passes. A table under a chart
 * is written only when the code that writes it says `chartTable: true`; no
 * request, setting or archive is read for it, and nothing says it yet.
 */
export function requireOpenParent(parentKind, kind, { chartTable } = {}) {
  if (parentKind === "chart" && kind === "table" && chartTable !== true)
    throw ownedChartRefused("chart-table");
}
/** What an `owned-by-parent` refusal of `action` on document (or publication) `target` may name. */
export function ownedRefusal(facts, action, target) {
  const id = facts?.publications?.[target]?.documentId ?? target;
  const parentId = facts?.documents?.[id]?.parentDocumentId ?? null;
  return {
    kind: facts?.documents?.[id]?.kind ?? OWNED_KIND,
    parentKind:
      parentId === null ? null : (facts.documents[parentId]?.kind ?? null),
    parentTitle:
      parentId === null ? null : (facts.documents[parentId]?.title ?? null),
    trash: action === "document.delete",
  };
}
/**
 * The sentence for an `owned-by-parent` refusal (`ownedRefusal`'s fields on
 * the error): only someone who may do this to the parent gets it, so it names
 * the parent; without a title fit to quote it describes it.
 */
export function ownedByParentMessage({
  kind,
  parentKind,
  parentTitle,
  trash,
} = {}) {
  const ofChart = kind === "table" && parentKind === "chart";
  const title =
    quotable(parentTitle) ??
    (ofChart
      ? "the chart it was made in"
      : kind === "table"
        ? "the workbook or document it is in"
        : "the document, story or whiteboard it was made in");
  if (ofChart)
    return trash === true
      ? `This table holds the data of ${title}. The chart would lose its data, so the table goes to the Trash only with the chart.`
      : `This table holds the data of ${title}, so it is moved and shared only with that chart.`;
  if (kind === "table")
    return `This table belongs to ${title}. Let it stand alone first${trash === true ? ", then move it to the Trash" : ""}.`;
  return `This chart belongs to ${title}. Move it to the library first${trash === true ? ", then move it to the Trash" : ""}.`;
}
/**
 * SQL on the `documents` row `alias`: whether it is a table that went to the
 * Trash on its own, its parent staying (migration 173). Such a table is not
 * part of what happens to its parent, but keeps its place, owner and folder.
 * Read through JSON, so an older schema answers false.
 */
export const trashedAloneSql = (alias) =>
  `(${alias}.kind='table' AND COALESCE((to_jsonb(${alias})->>'trashed_alone')::boolean,false))`;
/**
 * The same, and it is an entry of the Trash by itself: its parent is live, or
 * is a chart, which it never goes back to (DG-593).
 */
export const trashEntrySql = (alias) =>
  `(${trashedAloneSql(alias)} AND EXISTS(SELECT 1 FROM documents trashed_parent WHERE trashed_parent.id::text=to_jsonb(${alias})->>'parent_document_id' AND (trashed_parent.deleted_at IS NULL OR trashed_parent.kind='chart')))`;
/** Whether the document record `row` is one that belongs to `documentId`. */
export const ownedBy = (row, documentId) =>
  typeof documentId === "string" &&
  (row?.parentDocumentId ?? null) === documentId;
/**
 * SQL on the `documents` row `alias`: everything but owned charts and tables, which no
 * list, search, Home view or Trash page names; they are found through their
 * parent. Asked in the query, before its LIMIT, so a page is never short.
 * Only the row of a chart or table is turned into JSON, which also reads a schema before
 * migration 136 (no such column, hence not owned).
 */
export const inLibrarySql = (alias) =>
  `(${alias}.kind NOT IN ('${OWNED_KINDS.join("','")}') OR to_jsonb(${alias})->>'parent_document_id' IS NULL)`;
/**
 * SQL for the IDs of the charts of `$1`, in lock order: what is published
 * together with it. They are in the parent's folder (the database keeps them
 * there), so the folder finds them; on a schema before migration 136 there
 * are none.
 */
export const OWNED_CHART_IDS_SQL = `SELECT c.id FROM documents p JOIN documents c ON c.folder_id=p.folder_id AND c.kind='${OWNED_KIND}'
 WHERE p.id=$1 AND to_jsonb(c)->>'parent_document_id'=p.id::text ORDER BY c.id`;
/**
 * Everything that belongs to `$1`: what is moved, trashed and restored with
 * it. The tables of its charts (DG-593) come after what belongs to it
 * directly, so each is decided after its chart. A table that is in the Trash
 * on its own is not in it.
 */
export const OWNED_IDS_SQL = `SELECT c.id FROM documents p JOIN documents c ON c.folder_id=p.folder_id AND c.kind IN ('${OWNED_KINDS.join("','")}')
 LEFT JOIN documents m ON c.kind='table' AND m.folder_id=p.folder_id AND m.kind='chart' AND m.id::text=to_jsonb(c)->>'parent_document_id'
 WHERE p.id=$1 AND (to_jsonb(c)->>'parent_document_id'=p.id::text OR to_jsonb(m)->>'parent_document_id'=p.id::text) AND NOT ${trashedAloneSql("c")}
 ORDER BY (to_jsonb(c)->>'parent_document_id'=p.id::text) DESC,c.id`;
/**
 * The shared tables of `$1` and of its charts that are in the Trash on their own: a move of `$1`
 * takes them along in the store, so it counts the drafts in them. A private one is its author's
 * alone in any folder.
 */
export const TRASHED_TABLE_IDS_SQL = `SELECT c.id FROM documents p JOIN documents c ON c.folder_id=p.folder_id AND c.kind='table' AND c.visibility='shared'
 LEFT JOIN documents m ON m.folder_id=p.folder_id AND m.kind='chart' AND m.id::text=to_jsonb(c)->>'parent_document_id'
 WHERE p.id=$1 AND (to_jsonb(c)->>'parent_document_id'=p.id::text OR to_jsonb(m)->>'parent_document_id'=p.id::text) AND ${trashedAloneSql("c")}
 ORDER BY c.id`;
/** Whether `$1`, or a chart that belongs to it, is a chart with a live table of its own. */
export const HAS_CHART_TABLE_SQL = `SELECT 1 FROM documents p JOIN documents t ON t.folder_id=p.folder_id AND t.kind='table' AND t.deleted_at IS NULL
 JOIN documents m ON m.folder_id=p.folder_id AND m.kind='chart' AND m.id::text=to_jsonb(t)->>'parent_document_id'
 WHERE p.id=$1 AND (m.id=p.id OR to_jsonb(m)->>'parent_document_id'=p.id::text) LIMIT 1`;
/**
 * DG-557: the IDs of every table of `$1` and of its charts, in the Trash or
 * not: what a copy of `$1` must not name. Found by the parent, not the folder.
 */
export const OWNED_TABLE_IDS_SQL = `SELECT t.id FROM documents t WHERE t.kind='table'
 AND t.parent_document_id=ANY(ARRAY(SELECT c.id FROM documents c WHERE c.parent_document_id=$1 AND c.kind='${OWNED_KIND}' UNION ALL SELECT $1::uuid)) ORDER BY t.id`;
/**
 * The `documents` facts as they would be were `id` not in the Trash, for the
 * question whether a person could then read a publication of it (a part a
 * published document still pins is shown as withdrawn). An owned chart is in
 * the Trash with its parent and is decided as that parent, so the parent
 * counts as restored with it, and for the table of an owned chart the
 * document above both. Only for deciding; nothing is restored.
 */
export function outOfTrash(documents, id) {
  const live = { ...documents, [id]: { ...documents[id], deletedAt: null } };
  let parentId = documents[id].parentDocumentId ?? null;
  for (let step = 0; step < 2 && documents[parentId]; step++) {
    live[parentId] = { ...documents[parentId], deletedAt: null };
    parentId = documents[parentId].parentDocumentId ?? null;
  }
  return live;
}
