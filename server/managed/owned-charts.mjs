/**
 * DG-574: charts owned by a document, story or whiteboard. An owned chart is
 * an ordinary `chart` document that names its parent
 * (`documents.parent_document_id`); the database keeps its folder,
 * visibility, owner and Trash state equal to the parent's.
 */
/** The one kind that can belong to another document. */
export const OWNED_KIND = "chart";
/** The kinds a chart can belong to (the database checks the same three). */
export const CHART_PARENT_KINDS = Object.freeze(["doc", "story", "whiteboard"]);
export const mayOwnCharts = (kind) => CHART_PARENT_KINDS.includes(kind);
/** The most charts one document, story or whiteboard can own. */
export const MAX_OWNED_CHARTS = 200;
/** The most documents one approval publishes: the document and its own charts. */
export const MAX_TOGETHER = 50;
/**
 * Why a command on an owned chart is refused (StoreError `owned-chart-refused`
 * with `refusal`, 409 `conflict`): each sentence says what to do. All are
 * reached only by someone who may change the chart or its parent.
 */
export const OWNED_CHART_REFUSALS = Object.freeze({
  full: `This document already has ${MAX_OWNED_CHARTS} charts of its own. Move some of them to the library first.`,
  "not-owned": "This chart is in the library already.",
  "private-copy":
    "This chart belongs to your private copy. Suggest the copy's changes first, then move the chart of the original to the library.",
  linked:
    "This chart is published together with the document it belongs to, as a chart of that document's other version, so it stays there.",
  folder:
    "You can change this chart, but you cannot add to the folder it is in. Ask an owner of the folder to move it to the library.",
  "moved-since":
    "A chart in this version was changed, but the chart it came from was moved to the library. Use the library chart instead, or undo the change to the chart, then try again.",
});
/** What an `owned-by-parent` refusal of `action` on document `id` may name. */
export function ownedRefusal(facts, action, id) {
  const parentId = facts?.documents?.[id]?.parentDocumentId ?? null;
  return {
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
export function ownedByParentMessage({ parentTitle, trash } = {}) {
  const title =
    typeof parentTitle === "string" &&
    parentTitle.trim() &&
    !/\p{Cc}/u.test(parentTitle)
      ? [...parentTitle.trim()].slice(0, 200).join("")
      : "the document, story or whiteboard it was made in";
  return `This chart belongs to ${title}. Move it to the library first${trash === true ? ", then move it to the Trash" : ""}.`;
}
/** Whether the document record `row` is a chart that belongs to `documentId`. */
export const ownedBy = (row, documentId) =>
  typeof documentId === "string" &&
  (row?.parentDocumentId ?? null) === documentId;
/**
 * SQL on the `documents` row `alias`: everything but owned charts, which no
 * list, search, Home view or Trash page names; they are found through their
 * parent. Asked in the query, before its LIMIT, so a page is never short.
 * Only a chart's row is turned into JSON, which also reads a schema before
 * migration 136 (no such column, hence not owned).
 */
export const inLibrarySql = (alias) =>
  `(${alias}.kind<>'${OWNED_KIND}' OR to_jsonb(${alias})->>'parent_document_id' IS NULL)`;
/**
 * SQL for the IDs of the charts that belong to document `$1`, in lock order.
 * They are in the parent's folder (the database keeps them there), so the
 * folder finds them; on a schema before migration 136 there are none.
 */
export const OWNED_IDS_SQL = `SELECT c.id FROM documents p JOIN documents c ON c.folder_id=p.folder_id AND c.kind='${OWNED_KIND}'
 WHERE p.id=$1 AND to_jsonb(c)->>'parent_document_id'=p.id::text ORDER BY c.id`;
/**
 * The `documents` facts as they would be were `id` not in the Trash, for the
 * question whether a person could then read a publication of it (a part a
 * published document still pins is shown as withdrawn). An owned chart is in
 * the Trash with its parent and is decided as that parent, so the parent
 * counts as restored with it. Only for deciding; nothing is restored.
 */
export function outOfTrash(documents, id) {
  const live = { ...documents, [id]: { ...documents[id], deletedAt: null } };
  const parentId = documents[id].parentDocumentId ?? null;
  if (parentId !== null && documents[parentId])
    live[parentId] = { ...documents[parentId], deletedAt: null };
  return live;
}
