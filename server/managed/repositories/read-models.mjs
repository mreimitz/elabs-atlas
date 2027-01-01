import { historySchema, row, requireRow } from "./common.mjs";
import { SUBJECT_COLUMNS, subjectRowSql } from "./identity.mjs";
import {
  ROLE_MAP_TREE_FOLDERS,
  TREE_TOO_LARGE,
  treeSnapshot,
} from "../role-map-cache.mjs";
import {
  DESCRIPTOR_COLUMNS,
  DESCRIPTOR_QUERY,
  MANIFEST_COLUMNS,
  SNAPSHOT_COLUMNS,
  SOURCE_COLUMNS,
  assembleManifests,
  normalizeAuthority,
  withoutBatchColumns,
} from "./catalog.mjs";
import { DEPENDENCY_COLUMNS } from "./content.mjs";
import { prepared } from "../statement-names.mjs";
import { StoreError, withBudget } from "../store-errors.mjs";
import { validateCatalogSourceDescriptor } from "../catalog-compatibility.mjs";
import {
  assetKind,
  MAX_OWNED_MEDIA_BYTES,
  PERSONAL_ROOT_MARK,
} from "../asset-kinds.mjs";
import {
  OWNED_IDS_SQL,
  TRASHED_TABLE_IDS_SQL,
  inLibrarySql,
  trashEntrySql,
} from "../owned-charts.mjs";
import {
  CATALOG_ROOT_SLOT,
  DESIGN_ROOT_SLOT,
  PUBLIC_ROOT_SLOT,
} from "../area-slots.mjs";
import { OPEN_PROPOSAL_SQL, notArchivedDraftSql } from "../archived-drafts.mjs";
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
/**
 * A folder and its ancestors as `w`, nearest first by `depth`: `folder` and
 * `levels` (the most steps up) are SQL expressions. `folders.areaSlots` and
 * `inPublicSql` both read a place through it.
 */
const areaWalkSql = (folder, levels) =>
  `WITH RECURSIVE w AS (SELECT id,parent_id,slot,personal_owner_id,0 AS depth,ARRAY[id] AS path,false AS cycle FROM folders WHERE id=${folder} UNION ALL SELECT f.id,f.parent_id,f.slot,f.personal_owner_id,w.depth+1,w.path||f.id,f.id=ANY(w.path) FROM folders f JOIN w ON f.id=w.parent_id WHERE NOT w.cycle AND w.depth<${levels})`;
/**
 * Whether the folder `folder` lies in Public now, for one statement about many
 * documents (DG-593): the last of its `folders.areaSlots` is `public-root`.
 * Where that walk throws (deeper than `maxDepth`, a circle) this is false.
 * Both arguments are SQL expressions. With `everyone`, no folder on the way
 * to the Public root may be restricted: Public can hold a hidden folder only
 * chosen people read. The root itself is always restricted, so it is left aside.
 */
export const inPublicSql = (folder, maxDepth, { everyone = false } = {}) =>
  `EXISTS (${areaWalkSql(folder, `${maxDepth}::int+1`)} SELECT 1 FROM w WHERE parent_id IS NULL AND NOT cycle AND depth<=${maxDepth}::int AND personal_owner_id IS NULL AND slot='${PUBLIC_ROOT_SLOT}'${everyone ? " AND NOT EXISTS (SELECT 1 FROM w h JOIN folders f ON f.id=h.id WHERE h.parent_id IS NOT NULL AND f.access_mode='restricted')" : ""})`;
// The additive counters of a read budget and of its consumption (`depth`,
// the seventh, is a maximum, not a sum). The scan ledger and its prefetch
// budget (read-services) use the same list.
export const READ_BUDGET_COUNTERS = Object.freeze([
  "nodes",
  "edges",
  "rawBytes",
  "catalogMetadataBytes",
  "metadataBytes",
  "assetBytes",
]);
const counters = READ_BUDGET_COUNTERS;
// DG-536: a kind may hold its pictures to a limit of its own, above the
// budget's. A prefetch does not know the kind, so it compares the sizes with
// the largest of these limits; the revision's own read still applies the
// right one, so this only decides how much is read ahead.
const MOST_PICTURE_BYTES = BigInt(MAX_OWNED_MEDIA_BYTES);
const passes = (cost, left) =>
  counters.some(
    (k) =>
      cost[k] > left[k] &&
      !(k === "assetBytes" && cost[k] <= MOST_PICTURE_BYTES),
  );
const bad = () => {
  throw new StoreError("invalid-input");
};
const inconsistent = () => {
  throw new StoreError("inconsistent-read-model");
};
function integer(v, max = 100000) {
  if (!Number.isSafeInteger(v) || v < 1 || v > max) bad();
  return v;
}
function uuid(v) {
  if (typeof v !== "string" || !UUID.test(v)) bad();
  return v;
}
function input(v, keys) {
  if (
    !v ||
    Object.getPrototypeOf(v) !== Object.prototype ||
    Object.keys(v).some((k) => !keys.includes(k))
  )
    bad();
  uuid(v.tenantId);
  return v;
}
function allowance(v) {
  if (typeof v === "number") {
    if (!Number.isSafeInteger(v) || v < 0) bad();
    return BigInt(v);
  }
  if (typeof v !== "string" || !/^(0|[1-9][0-9]{0,18})$/.test(v)) bad();
  return BigInt(v);
}
function budgetOf(v) {
  if (
    !v ||
    Object.getPrototypeOf(v) !== Object.prototype ||
    Object.keys(v).length !== 7 ||
    Object.keys(v).some((k) => ![...counters, "depth"].includes(k))
  )
    bad();
  return Object.fromEntries(
    [...counters, "depth"].map((k) => [k, allowance(v[k])]),
  );
}
function display(m, publication = false) {
  return {
    status: m.status,
    title: publication ? m.title : m.submittedTitle,
    kind: publication ? m.kind : m.submittedKind,
    summary: m.status === "recorded" ? m.submissionSummary : null,
  };
}
// What the facts loads of one read transaction have read (see `shared` in
// `withMetadataBudget`), by transaction.
const transactionReads = new WeakMap();
// DG-160: the rows one page of document candidates prefetched in batches
// (`prefetchDocuments`), by read transaction, for one scan call only (see
// `releasePrefetch`). Only a `shared` instance (a read transaction)
// consults them.
const transactionPrefetch = new WeakMap();
// DG-245: every folder's place in the tree (id, parent, access mode, slot
// and Personal owner), by read transaction (`folders.prefetchTree`). The
// tree's shape changes only under the policy lock, which a read transaction
// holds against every change until it ends, so the ancestry and area walks
// of that transaction answer from it instead of a recursive query each.
const transactionTrees = new WeakMap();
// The most member rows (owners and grants of every folder) or people a tree
// prefetch reads; a larger tenant reads its folders one by one, as before.
const TREE_MEMBERS = 100000;
// DG-337: the tree's access shape (`treeSnapshot`'s rows) in one
// statement: the folders in id order (at most `$1`, one past the bound), and
// only while the tenant has no more than `$3` folders, its owners with their
// subjects' tenant and object IDs and its grants (each at most `$2`, one past
// TREE_MEMBERS), every one a fixed-shape row as JSON (uuid and text values
// arrive as the same strings a row read returns). The later folder columns
// (Personal owner, slot, Trash and its entry) and the grant's `provisioned`
// are read through the row's JSON, as absent on the older schemas the
// upgrade suites seed.
const ACCESS_TREE_SQL =
  "SELECT (SELECT coalesce(json_agg(t ORDER BY t.id),'[]'::json) FROM (SELECT id,parent_id,access_mode,(to_jsonb(f)->>'personal_owner_id')::uuid AS personal_owner_id,to_jsonb(f)->>'slot' AS slot,to_jsonb(f)->>'deleted_at' AS deleted_at,(to_jsonb(f)->>'deleted_root_id')::uuid AS deleted_root_id FROM folders f ORDER BY id LIMIT $1) t) AS folders,(SELECT coalesce(json_agg(t),'[]'::json) FROM (SELECT o.folder_id,o.subject_id,s.tenant_id,s.object_id FROM folder_owners o LEFT JOIN subjects s ON s.id=o.subject_id WHERE NOT EXISTS (SELECT 1 FROM folders OFFSET $3) LIMIT $2) t) AS owners,(SELECT coalesce(json_agg(t),'[]'::json) FROM (SELECT folder_id,id,tenant_id,principal_type,object_id,role,(to_jsonb(g)->>'provisioned')::boolean AS provisioned FROM folder_grants g WHERE NOT EXISTS (SELECT 1 FROM folders OFFSET $3) LIMIT $2) t) AS grants";
// A publication prefetch follows each proposal's expected publication this
// many steps back and reads at most this many publications; the rest are
// read one by one. One step: a load reads the base an open proposal is
// compared with and none before it (DG-573).
const PUBLICATION_CHAIN = 1,
  PREFETCH_PUBLICATIONS = 1000;
/**
 * The rows the recursive folder walks below return, computed from a
 * prefetched tree: from `id`, each next row the folder `next(row)` names,
 * with the same depth, path and cycle columns, the same stop (a cycle row or
 * the depth limit ends the walk after it) and the same row limit. Null when
 * a named folder is not in the tree (the query then answers).
 */
function treeWalk(tree, id, depthLimit, rowLimit, next) {
  const rows = [],
    path = [];
  let node = tree.get(id),
    depth = 0,
    cycle = false;
  if (!node) return null;
  for (;;) {
    path.push(node.id);
    rows.push({ ...node, depth, cycle });
    if (rows.length >= rowLimit || cycle || depth >= depthLimit) return rows;
    const parentId = next(node);
    if (parentId === null) return rows;
    node = tree.get(parentId);
    if (!node) return null;
    depth++;
    cycle = path.includes(parentId);
  }
}
// A scan call (every candidate page it fetches, until `releasePrefetch`)
// prefetches document rows and the revision rows, catalog snapshots,
// dependencies and image links of their head revisions only while every byte
// of them (measured in PostgreSQL first) stays under this; the rest are read
// one by one, as before.
const PREFETCH_CONTENT_BYTES = 4n * 1024n * 1024n;
// The largest document row a read decodes (`size`).
const DOCUMENT_ROW_BYTES = 2000000;
// A prefetched answer is named by the exact SQL text and parameters of the
// read it stands for: the readers and `prefetchDocuments` build both from the
// same `perRow` builders, so they cannot name a read differently.
const keyOf = (sql, values) => `${sql}\u0000${JSON.stringify(values)}`;
/**
 * DG-625: a prefetched revision's answer to a render read's first check of
 * it (`perRow.renderPreflight` with nothing known yet), from its measures:
 * the source size of the one revision measured (`raw_bytes`) and its
 * catalog entries and image links (`catalog_nodes`, `asset_links`), counted
 * as that check counts them. A design overview reads each design's root
 * this way, so it reads no statement per design for it.
 */
function answerRenderPreflight(answer, doc, rev, measures, children) {
  if (String(measures.revision_nodes) !== "1") return;
  answer(perRow.renderPreflight(doc, rev, [], []), [
    {
      source_bytes: measures.raw_bytes,
      new_catalog_entries: children.catalog_nodes,
      new_assets: children.asset_links,
    },
  ]);
}
// Every column of `documents` and `revisions` (the integration test
// managed-listing-cost compares them with the live schema). One-by-one and
// batched reads select these, never `*`. The exceptions are
// `revisions.whiteboard_ids` (DG-533, migration 130), read only by the
// whiteboard paths of content.mjs (`whiteboardChain`,
// `revisions.whiteboardIds`), and `revisions.whiteboard_placements` (DG-537,
// migration 135), read only by the reference index's `placement_edges_of()`,
// and `revisions.board_scopes` (DG-540, migration 146), read only by its
// `board_scope_edges_of()`: all are store-internal and stripped from revision
// values there, so these reads leave them out.
export const DOCUMENT_COLUMNS =
    "id,folder_id,owner_id,title,kind,visibility,head_revision_id,publication_id,version,deleted_at,created_at,creation_xid,published_as,updated_at,deleted_with_folder_id,parent_document_id,position,trashed_alone",
  REVISION_COLUMNS =
    "id,document_id,parent_revision_id,restored_from_revision_id,actor_id,created_at,source_bytes,content_hash,schema_version,renderer_version,summary,valid,diagnostics,review_target_id,review_base_publication_id,creation_xid,revision_kind";
// The document columns later migrations added (021, 031, 073, 136, 173) are read through
// the row's JSON, as the proposal read does, so a document reads the same on
// the older schemas the upgrade suites seed (absent there, hence NULL).
const LATER_DOCUMENT_COLUMNS = {
  published_as: "uuid",
  updated_at: "timestamptz",
  deleted_with_folder_id: "uuid",
  parent_document_id: "uuid",
  position: "integer",
  trashed_alone: "boolean",
};
// The revision column migration 042 added is absent on the older schemas the
// upgrade suites seed. Revision reads name it unqualified inside a query
// nested under `LATER_REVISION_DEFAULTS`: PostgreSQL resolves a name in the
// innermost FROM first, so it reads the revision's own column where it
// exists and this NULL where it does not, without encoding the row as JSON
// (`to_jsonb(r)` would hex-encode its whole source).
const LATER_REVISION_DEFAULTS = "(SELECT NULL::text AS revision_kind) later";
const laterRevisions = (query) =>
  `SELECT q.* FROM ${LATER_REVISION_DEFAULTS} CROSS JOIN LATERAL (${query}) q`;
const DOCUMENT_SELECT = `${DOCUMENT_COLUMNS.split(",")
  .map((c) =>
    Object.hasOwn(LATER_DOCUMENT_COLUMNS, c)
      ? `(to_jsonb(d)->>'${c}')::${LATER_DOCUMENT_COLUMNS[c]} AS ${c}`
      : `d.${c}`,
  )
  .join()},o.source_document_id,o.source_publication_id,o.source_revision_id FROM documents d LEFT JOIN copy_origins o ON o.document_id=d.id`;
// The per-revision measures of `measure` and their batched form share these
// expressions, so a page answers each revision exactly as its own read does.
const REVISION_MEASURES = `count(*)::bigint AS revision_nodes,COALESCE(sum(octet_length(source_bytes)),0)::bigint AS raw_bytes,
      COALESCE(sum(octet_length(canonical_catalog_json(diagnostics))+octet_length(canonical_catalog_json(jsonb_build_object('id',id,'documentId',document_id,'parentRevisionId',parent_revision_id,'restoredFromRevisionId',restored_from_revision_id,'actorId',actor_id,'createdAt',created_at,'contentHash',content_hash,'schemaVersion',schema_version,'rendererVersion',renderer_version,'summary',summary,'valid',valid,'reviewTargetId',review_target_id,'reviewBasePublicationId',review_base_publication_id,'creationXid',creation_xid)))),0)::bigint AS header_bytes,
      to_regclass('revision_override_bases') IS NOT NULL AS override_bases`;
const documentMetadataBytes = (id) =>
  `COALESCE((SELECT octet_length(canonical_catalog_json(to_jsonb(c))) FROM catalog_source_descriptors c WHERE document_id=${id}),0)+COALESCE((SELECT octet_length(canonical_catalog_json(to_jsonb(o))) FROM copy_origins o WHERE document_id=${id}),0)`;
// `ids` is the SQL of a uuid[] of revisions.
const childMeasures = (ids, overrideBases) => {
  const overrideBytes = overrideBases
    ? `(SELECT COALESCE(sum(octet_length(canonical_catalog_json(to_jsonb(o)))),0) FROM revision_override_bases o WHERE revision_id=ANY(${ids}))+`
    : "";
  return `
      (SELECT count(*) FROM revision_catalog_snapshots WHERE revision_id=ANY(${ids}))::bigint AS catalog_nodes,
      (SELECT count(*) FROM revision_dependencies WHERE revision_id=ANY(${ids}))::bigint AS dependency_edges,
      (SELECT count(*) FROM revision_catalog_sources WHERE revision_id=ANY(${ids}))::bigint AS source_edges,
      (SELECT count(*) FROM revision_assets WHERE revision_id=ANY(${ids}))::bigint AS asset_links,
      (SELECT COALESCE(sum(a.byte_length),0) FROM revision_assets l JOIN asset_objects a ON a.id=l.asset_id WHERE l.revision_id=ANY(${ids}))::bigint AS asset_bytes,
      (SELECT COALESCE(sum(octet_length(canonical_metadata)+octet_length(canonical_catalog_json(requested_references))),0) FROM revision_catalog_snapshots WHERE revision_id=ANY(${ids}))::bigint AS catalog_bytes,
      ((SELECT COALESCE(sum(octet_length(canonical_catalog_json(registration_snapshot))),0) FROM revision_catalog_manifests WHERE revision_id=ANY(${ids}))+
       (SELECT COALESCE(sum(octet_length(canonical_catalog_json(to_jsonb(d)))),0) FROM revision_dependencies d WHERE revision_id=ANY(${ids}))+
       ${overrideBytes}
       (SELECT COALESCE(sum(octet_length(canonical_catalog_json(to_jsonb(s)-'catalog_entry'-'canonical_metadata'-'requested_references'))),0) FROM revision_catalog_snapshots s WHERE revision_id=ANY(${ids}))+
       (SELECT COALESCE(sum(octet_length(canonical_catalog_json(to_jsonb(s)))),0) FROM revision_catalog_sources s WHERE revision_id=ANY(${ids}))+
       (SELECT COALESCE(sum(octet_length(canonical_catalog_json(to_jsonb(a)))),0) FROM revision_assets l JOIN asset_objects a ON a.id=l.asset_id WHERE l.revision_id=ANY(${ids})))::bigint AS child_bytes`;
};
// The JSON of a revision row without its source: built from the other
// columns, so measuring it never encodes the source (`to_jsonb(r)` would
// hex-encode all of it first). The same text as `to_jsonb(r)-'source_bytes'`.
const REVISION_HEADER_JSON = `jsonb_build_object(${REVISION_COLUMNS.split(",")
  .filter((c) => c !== "source_bytes")
  .map((c) => `'${c}',${c === "revision_kind" ? c : `r.${c}`}`)
  .join()})`;
// DG-337: what one image link row of a prefetch carries besides its image
// row (four ids and two sizes, as text), at most.
const IMAGE_LINK_BYTES = 256;
// What a page's prefetch of one revision (`id`, SQL) carries across the
// driver: the revision row and every manifest, snapshot, source, dependency
// and image link row, and (DG-337) every linked image's row, as JSON text
// (bytea counted raw, by its stored length), so at least what the rows
// decode to.
const contentBytes = (id) => `(
      (SELECT COALESCE(sum(octet_length(r.source_bytes)+octet_length(${REVISION_HEADER_JSON}::text)),0) FROM revisions r WHERE r.id=${id})+
      (SELECT COALESCE(sum(octet_length(to_jsonb(m)::text)),0) FROM revision_catalog_manifests m WHERE revision_id=${id})+
      (SELECT COALESCE(sum(octet_length((to_jsonb(s)-'canonical_metadata')::text)),0) FROM revision_catalog_snapshots s WHERE revision_id=${id})+
      (SELECT COALESCE(sum(octet_length(to_jsonb(s)::text)),0) FROM revision_catalog_sources s WHERE revision_id=${id})+
      (SELECT COALESCE(sum(octet_length(to_jsonb(d)::text)),0) FROM revision_dependencies d WHERE revision_id=${id})+
      (SELECT COALESCE(sum(octet_length(to_jsonb(l)::text)),0) FROM revision_assets l WHERE revision_id=${id})+
      (SELECT COALESCE(sum(octet_length(to_jsonb(a)::text)+${IMAGE_LINK_BYTES}),0) FROM revision_assets l JOIN asset_objects a ON a.id=l.asset_id WHERE l.revision_id=${id}))::bigint`;
// The columns a proposal read selects. The DG-128 columns (and DG-181's
// approved revision, migration 037, and DG-610's redraw, 178) are read through the row's JSON, so a
// proposal reads the same on schemas before migration 021 (absent there,
// hence NULL), where the upgrade suites seed legacy proposals.
//
// `expected_publication_document_id` (DG-573): the document of the publication
// the proposal was made against, so that a decided proposal's load needs no
// earlier publication (facts.mjs `proposal`).
const PROPOSAL_SELECT =
  "id,target_document_id,(to_jsonb(p)->>'target_folder_id')::uuid AS target_folder_id,submitted_document_id,submitted_revision_id,expected_publication_id,author_id,status,version,created_at,creation_xid,decision_actor_id,decision_at,decision_comment,(to_jsonb(p)->>'created_document_id')::uuid AS created_document_id,(to_jsonb(p)->>'created_revision_id')::uuid AS created_revision_id,(to_jsonb(p)->>'approved_revision_id')::uuid AS approved_revision_id,(to_jsonb(p)->>'redraw_design')::text AS redraw_design,(SELECT e.document_id FROM publications e WHERE e.id=p.expected_publication_id) AS expected_publication_document_id";
/** DG-547: the most folders the changed members of one theme package proposal may lie in. */
const MAX_PACKAGE_FOLDERS = 20;
// DG-573 (`publications.sourceRun`): from publication $1 of document $2
// (revision $3) back over each release whose published copy was itself copied
// from a release of the same document, at most $4 of them. `next_id` is set
// when the walk stopped before the first release. Only the releases passed
// over are proven here: the policy decides the first one as it decides any.
const SOURCE_RUN_SQL = `WITH RECURSIVE run AS (
  SELECT p.*,o.source_publication_id AS next_id,1 AS n FROM publications p
    LEFT JOIN copy_origins o ON o.document_id=p.revision_document_id AND o.source_document_id=p.document_id
    WHERE p.id=$1 AND p.document_id=$2 AND p.revision_id=$3
  UNION ALL
  SELECT p.*,o.source_publication_id,run.n+1 FROM run
    JOIN publications p ON p.id=run.next_id AND p.document_id=run.document_id
    LEFT JOIN copy_origins o ON o.document_id=p.revision_document_id AND o.source_document_id=p.document_id
    WHERE run.n<$4)
SELECT count(*)::int AS releases,
  (array_agg(run.id ORDER BY run.n DESC))[1] AS first_id,
  (array_agg(run.next_id ORDER BY run.n DESC))[1] AS next_id,
  coalesce(bool_and(coalesce(
    v.valid AND v.actor_id=run.author_id
    AND v.review_base_publication_id IS NOT DISTINCT FROM q.expected_publication_id
    AND d.deleted_at IS NULL AND d.visibility='private' AND d.kind=t.kind
    AND (to_jsonb(d)->>'parent_document_id') IS NULL
    AND EXISTS(SELECT 1 FROM subjects s WHERE s.id=d.owner_id AND s.tenant_id=$5::uuid)
    AND EXISTS(SELECT 1 FROM revisions f WHERE f.document_id=d.id AND f.parent_revision_id IS NULL AND f.actor_id=q.author_id)
    AND q.status='approved' AND q.author_id=run.author_id AND q.target_document_id=run.document_id
    AND q.submitted_document_id=run.revision_document_id AND q.submitted_revision_id=run.revision_id
    AND (to_jsonb(q)->>'approved_revision_id') IS NULL
    AND q.expected_publication_id IS DISTINCT FROM run.id
    AND (q.expected_publication_id IS NULL OR EXISTS(SELECT 1 FROM publications e WHERE e.id=q.expected_publication_id AND e.document_id=run.document_id))
    AND NOT EXISTS(SELECT 1 FROM revision_dependencies x WHERE x.revision_id=run.revision_id)
    AND NOT EXISTS(SELECT 1 FROM revision_catalog_snapshots x WHERE x.revision_id=run.revision_id)
  ,false)) FILTER (WHERE run.next_id IS NOT NULL),true) AS proven
FROM run
LEFT JOIN documents t ON t.id=run.document_id
LEFT JOIN documents d ON d.id=run.revision_document_id
LEFT JOIN revisions v ON v.id=run.revision_id AND v.document_id=run.revision_document_id
LEFT JOIN proposals q ON q.id=run.proposal_id`;
// A publication's display metadata with its reviewed summary, as JSON.
const PUBLICATION_JOINED_JSON =
  "canonical_catalog_json(to_jsonb(m)||jsonb_build_object('submission_summary',reviewed.submission_summary))";
// The largest display metadata row (a proposal's, or a publication's with
// its reviewed summary) a read decodes.
const SIDECAR_BYTES = 32768;
/**
 * DG-337: one row with its size measured by the statement that reads it:
 * `batch_bytes` (the size of `measure`, over `from`'s row where `key` is
 * `$1`), and the row's `columns` only while that size is at most `$2`, so a
 * row past it never crosses the driver and no separate size statement is
 * sent. `columns` may carry its own FROM; `extra` adds conditions. No row
 * when `from` has none (`sizedRow`).
 */
const sized = (from, key, measure, columns, extra = "") =>
  `SELECT z.batch_bytes,x.* FROM ${from} CROSS JOIN LATERAL (SELECT ${measure}::bigint AS batch_bytes) z LEFT JOIN LATERAL (SELECT true AS batch_found,${columns} WHERE z.batch_bytes<=$2${extra}) x ON true WHERE ${key}=$1`;
const canonicalBytes = (json) =>
  `octet_length(canonical_catalog_json(${json}))`;
// The size of an image link as `revisionLink` charges it.
const IMAGE_LINK_MEASURE =
  "octet_length(canonical_catalog_json(jsonb_build_object('revision_id',l.revision_id,'document_id',r.document_id,'actor_id',r.actor_id,'owner_id',d.owner_id)))::bigint";
// The one-by-one reads a prefetch may answer, each as `[sql, values]`.
/**
 * DG-331: how deep below its folder the `folderTree` candidate filter
 * reaches: the policy's folder depth limit (facts.mjs maxFolderDepth, 64).
 */
const FOLDER_TREE_DEPTH = 64;
/** DG-331: the most documents `excludeIds` leaves out of the candidates. */
export const EXCLUDE_IDS_MAX = 20;
/**
 * DG-477 (owner decision 2026-11-30): a folder's listing is ordered by title,
 * then id. `TITLE_ORDER[table]` is the title a candidate sorts by, as stored
 * (a document's title; a publication's recorded display title, else the
 * fallback "Published document" its item shows). The order key is that
 * title lower-cased under the collation `public.atlas_title` of migration
 * 108 (natural numbers, case- and accent-blind where ICU is available),
 * which the documents' indexes of migration 108 cover, of the title's first
 * 512 characters (`titleKey`, DG-519).
 */
const TITLE_ORDER = {
  documents: "title",
  publications:
    "COALESCE((SELECT m.title FROM publication_display_metadata m WHERE m.publication_id=publications.id AND m.status='recorded'),'Published document')",
};
/**
 * The longest title a title-ordered position may carry, and the length of
 * the title prefix the order key reads (DG-519). Atlas writes titles of at
 * most 512 characters, so for those the key is the whole title; an older
 * longer title sorts by its first 512 characters, then id. Migration 108's
 * indexes key on the same expression: one row of a btree index must fit in
 * 2704 bytes, and a whole older title need not.
 */
const POSITION_TITLE_MAX = 512;
const titlePrefix = (title) => `left(${title}, ${POSITION_TITLE_MAX})`;
const titleKey = (title) =>
  `lower(${titlePrefix(title)}) COLLATE public.atlas_title`;
/**
 * DG-477: a title-ordered candidate position, `{title, id}`: the stored title
 * of the last candidate (at most 512 characters, no control characters) and
 * its id. Anything else is invalid input. Characters are counted as
 * PostgreSQL's `left` counts them, by code point (DG-519): a title of 512
 * characters outside the Basic Multilingual Plane is 1024 UTF-16 units.
 */
export function titlePosition(v) {
  if (
    !v ||
    typeof v !== "object" ||
    Object.getPrototypeOf(v) !== Object.prototype ||
    Object.keys(v).sort().join() !== "id,title" ||
    typeof v.title !== "string" ||
    v.title.length > 2 * POSITION_TITLE_MAX ||
    [...v.title].length > POSITION_TITLE_MAX ||
    // eslint-disable-next-line no-control-regex
    /[\u0000-\u001f\u007f]/.test(v.title)
  )
    bad();
  uuid(v.id);
  return v;
}
/**
 * DG-547: a theme package's approval publishes each changed member through an internal proposal of
 * its own (`publishPackageProposal`). Nobody submitted or decided it, so a proposal list names the
 * package's proposal only. Such a row is the approved one whose member draft and revision a package
 * proposal's snapshot holds; an added or removed member's snapshot row names the design itself, not
 * a draft, and hides nothing. DG-548: a design the package published for the first time was an
 * internal proposal into its Design section; its snapshot row expects no publication.
 */
const NOT_A_PACKAGE_MEMBERS_OWN =
  "NOT (status='approved' AND EXISTS(SELECT 1 FROM design_package_proposal_members s WHERE s.submitted_document_id=proposals.submitted_document_id AND s.submitted_revision_id=proposals.submitted_revision_id AND ((s.member_document_id=proposals.target_document_id AND s.submitted_document_id<>s.member_document_id) OR (proposals.target_document_id IS NULL AND s.expected_publication_id IS NULL))))";
// DG-584: the columns of `asset_objects` (unchanged since migration 001),
// listed rather than `*` so that the named statements reading an image row
// (`perRow.asset`, `CONTENT_SQL`) keep their result type when a later
// add-only migration adds a column (statement-names.mjs, `prepared`).
export const ASSET_COLUMNS = [
  "id",
  "object_key",
  "content_hash",
  "byte_length",
  "content_type",
  "status",
  "created_at",
];
const perRow = {
  size: (table, id) => [
    `SELECT octet_length(canonical_catalog_json(${table === "proposals" ? "to_jsonb(t)-'comment'" : "to_jsonb(t)"}))::bigint AS bytes FROM ${table} t WHERE id=$1`,
    [id],
  ],
  placement: (id) => [
    "SELECT owner_id,folder_id,kind FROM documents WHERE id=$1",
    [id],
  ],
  rootPlace: (id) => [
    "SELECT owner_id,folder_id FROM documents WHERE id=$1",
    [id],
  ],
  rootAuthor: (id) => [
    "SELECT actor_id FROM revisions WHERE document_id=$1 AND parent_revision_id IS NULL ORDER BY id LIMIT 2",
    [id],
  ],
  subject: (id) => [
    sized(
      "subjects s",
      "s.id",
      canonicalBytes("to_jsonb(s)"),
      "s.id,s.tenant_id,s.object_id,s.display_name",
      " AND octet_length(s.display_name)<=16000",
    ),
    [id, String(DOCUMENT_ROW_BYTES)],
  ],
  folder: (id) => [
    sized("folders f", "f.id", canonicalBytes("to_jsonb(f)"), "f.*"),
    [id, String(DOCUMENT_ROW_BYTES)],
  ],
  // A folder's owners and grants, one past `maxMembers`: an owner as its
  // subject id, a grant as its row (measured, null past SIDECAR_BYTES).
  folderMembers: (id, maxMembers) => [
    `SELECT m.id AS batch_member_id,m.member AS batch_member,z.batch_bytes,x.* FROM (SELECT subject_id AS id,'owner' AS member FROM folder_owners WHERE folder_id=$1 UNION ALL SELECT id,'grant' FROM folder_grants WHERE folder_id=$1 LIMIT $2) m LEFT JOIN folder_grants g ON m.member='grant' AND g.id=m.id LEFT JOIN LATERAL (SELECT ${canonicalBytes("to_jsonb(g)")}::bigint AS batch_bytes WHERE g.id IS NOT NULL) z ON true LEFT JOIN LATERAL (SELECT true AS batch_found,g.* WHERE z.batch_bytes<=$3) x ON true`,
    [id, maxMembers + 1, String(SIDECAR_BYTES)],
  ],
  document: (id, deleted) => [
    sized(
      "documents t",
      "t.id",
      canonicalBytes("to_jsonb(t)"),
      DOCUMENT_SELECT,
      ` AND d.id=t.id AND d.deleted_at IS ${deleted ? "NOT " : ""}NULL`,
    ),
    [id, String(DOCUMENT_ROW_BYTES)],
  ],
  descriptor: (id) => [DESCRIPTOR_QUERY, [id]],
  // DG-301: a document's own grants, by id, one past the 1,000 a read takes.
  assetGrants: (id) => [
    "SELECT id,tenant_id,principal_type,object_id,role FROM asset_grants WHERE document_id=$1 ORDER BY id LIMIT 1001",
    [id],
  ],
  measure: (documentId, ids) => [
    `SELECT ${REVISION_MEASURES} FROM revisions WHERE document_id=$1 AND id=ANY($2::uuid[])`,
    [documentId, ids],
  ],
  documentMetadata: (id) => [
    `SELECT ${documentMetadataBytes("$1")} AS bytes`,
    [id],
  ],
  measureChildren: (ids, overrideBases) => [
    `SELECT${childMeasures("$1::uuid[]", overrideBases)}`,
    [ids],
  ],
  revisionCount: (documentId, revisionId) => [
    "SELECT count(*)::bigint AS n FROM revisions WHERE document_id=$1 AND ($2::uuid IS NULL OR id=$2)",
    [documentId, revisionId],
  ],
  revisionIds: (documentId, revisionId) => [
    "SELECT id FROM revisions WHERE document_id=$1 AND ($2::uuid IS NULL OR id=$2) ORDER BY id",
    [documentId, revisionId],
  ],
  revisionActor: (id) => ["SELECT actor_id FROM revisions WHERE id=$1", [id]],
  // DG-625: a render read's check of one revision (`preflightRenderRecord`):
  // its source size and the catalog entries and image links it adds to what
  // the render already holds.
  renderPreflight: (documentId, revisionId, catalog, assets) => [
    "SELECT octet_length(source_bytes)::bigint AS source_bytes,(SELECT count(*) FROM revision_catalog_snapshots c WHERE c.revision_id=r.id AND c.reference<>ALL($3::text[]))::bigint AS new_catalog_entries,(SELECT count(*) FROM revision_assets a WHERE a.revision_id=r.id AND a.asset_id<>ALL($4::uuid[]))::bigint AS new_assets FROM revisions r WHERE document_id=$1 AND id=$2",
    [documentId, revisionId, catalog, assets],
  ],
  revision: (documentId, id) => [
    laterRevisions(
      `SELECT ${REVISION_COLUMNS} FROM revisions WHERE document_id=$1 AND id=$2`,
    ),
    [documentId, id],
  ],
  origin: (documentId) => [
    "SELECT source_document_id,source_publication_id,source_revision_id FROM copy_origins WHERE document_id=$1",
    [documentId],
  ],
  revisionAssets: (id) => [
    "SELECT asset_id FROM revision_assets WHERE revision_id=$1 ORDER BY asset_id",
    [id],
  ],
  proposal: (id) => [
    sized(
      "proposals p",
      "p.id",
      canonicalBytes("to_jsonb(p)-'comment'"),
      PROPOSAL_SELECT,
    ),
    [id, String(DOCUMENT_ROW_BYTES)],
  ],
  proposalMetadata: (id) => [
    sized(
      "proposal_display_metadata m",
      "m.proposal_id",
      canonicalBytes("to_jsonb(m)"),
      "m.*",
    ),
    [id, String(SIDECAR_BYTES)],
  ],
  folderExists: (id) => ["SELECT 1 FROM folders WHERE id=$1", [id]],
  // DG-337: an image object's row (`assets.get`) and its link to one
  // revision (`revisionLink`), so a set prefetch can answer both.
  asset: (id) => [
    `SELECT ${ASSET_COLUMNS.join()} FROM asset_objects WHERE id=$1`,
    [id],
  ],
  revisionLink: (revisionId, id) => [
    `SELECT l.revision_id,r.document_id,r.actor_id,d.owner_id,${IMAGE_LINK_MEASURE} AS bytes FROM revision_assets l JOIN revisions r ON r.id=l.revision_id JOIN documents d ON d.id=r.document_id WHERE l.revision_id=$1 AND l.asset_id=$2`,
    [revisionId, id],
  ],
  publication: (id) => [
    sized("publications t", "t.id", canonicalBytes("to_jsonb(t)"), "t.*"),
    [id, String(DOCUMENT_ROW_BYTES)],
  ],
  // A publication's display metadata with its reviewed summary.
  publicationMetadata: (id) => [
    sized(
      "publication_display_metadata m JOIN proposal_display_metadata reviewed ON reviewed.proposal_id=m.source_reviewed_proposal_id",
      "m.publication_id",
      `octet_length(${PUBLICATION_JOINED_JSON})`,
      "m.*,reviewed.submission_summary",
    ),
    [id, String(SIDECAR_BYTES)],
  ],
  /**
   * The candidate query of `candidates`: ids after `v.after`, by id; with
   * `v.order` "title" (DG-477), after the position `v.after` (`{title, id}`)
   * by the title key, then id, each row with its stored title's first 512
   * characters (`sort_title`, the order key's prefix).
   */
  candidates(table, v, filters, active) {
    const byTitle = v.order === "title";
    const values = byTitle
        ? [v.after?.id ?? null, v.limit + 1, v.after?.title ?? null]
        : [v.after, v.limit + 1],
      clauses = [
        byTitle
          ? `($1::uuid IS NULL OR (${titleKey(TITLE_ORDER[table])},id)>(${titleKey("$3::text")},$1::uuid))`
          : "($1::uuid IS NULL OR id>$1)",
      ];
    if (active) clauses.push(active);
    const at = (value) => {
      values.push(value);
      return `$${values.length}`;
    };
    for (const [key, column] of Object.entries(filters))
      if (v[key] !== undefined) {
        const rootAuthor = (actor) =>
          `EXISTS(SELECT 1 FROM revisions r WHERE r.document_id=documents.id AND r.parent_revision_id IS NULL AND r.actor_id=${actor})`;
        const draftScope = (d) =>
          `((visibility='shared' AND folder_id=ANY(${at(d.shared)}::uuid[])) OR (visibility='private' AND folder_id=ANY(${at(d.private)}::uuid[]) AND ${rootAuthor(at(d.authorId))}))`;
        if (column === "tag-keys") {
          // DG-319: the documents holding every one of these tag keys (a
          // project file also through its project folder's tags). Each key
          // is an uncorrelated initplan over the key indexes of migration
          // 077, so the term does not slow with the document count.
          for (const k of v[key]) {
            const p = at(k);
            clauses.push(
              `id=ANY(ARRAY(SELECT t.document_id FROM document_tags t WHERE t.tag_key=${p} UNION SELECT d.id FROM folder_tags ft JOIN documents d ON d.folder_id=ft.folder_id AND d.kind='project' WHERE ft.tag_key=${p}))`,
            );
          }
          continue;
        }
        if (column === "kinds") {
          // DG-331: documents of these stored kinds only (the MCP find's
          // `kind`), in the candidate query itself.
          clauses.push(`kind=ANY(${at(v[key])}::text[])`);
          continue;
        }
        if (column === "exclude-ids") {
          // DG-331: not these documents (the find's title hits, which its
          // whole search would otherwise load again only to leave out).
          clauses.push(`id<>ALL(${at(v[key])}::uuid[])`);
          continue;
        }
        if (column === "folder-tree") {
          // DG-331: documents in this folder or any folder below it (the
          // MCP find's `folder`), one uncorrelated initplan over the
          // folders' parent index, bounded in depth as every folder walk.
          clauses.push(
            `folder_id=ANY(ARRAY(WITH RECURSIVE s(id,depth) AS (SELECT id,0 FROM folders WHERE id=${at(v[key])}::uuid UNION ALL SELECT f.id,s.depth+1 FROM folders f JOIN s ON f.parent_id=s.id WHERE s.depth<${FOLDER_TREE_DEPTH}) SELECT id FROM s))`,
          );
          continue;
        }
        if (column === "search-scope") {
          // DG-245: the documents whose text the caller could match and
          // whose indexed text holds every query word: in a folder whose
          // drafts the caller may author (the draft scope), the head row;
          // in any other readable folder, the current publication's row.
          // An unextracted row (stored without the engine) is always a
          // candidate, and so is every document of an `unsettled` folder
          // (one whose decision failed, so it fails the page as before).
          // Each hit list is an uncorrelated initplan: the trigram index
          // finds the matching rows once, whatever the document count.
          const s = v[key],
            draft = draftScope(s),
            likes = s.words.map(
              (w) =>
                `t.search_text LIKE ${at(`%${w.replace(/[\\%_]/g, "\\$&")}%`)}`,
            );
          const hits = (source) =>
            `id=ANY(ARRAY(SELECT t.document_id FROM document_search_text t WHERE t.source='${source}' AND (NOT t.extracted OR (${likes.join(" AND ")}))))`;
          clauses.push(
            `(folder_id=ANY(${at(s.unsettled)}::uuid[]) OR (${draft} AND ${hits("head")}) OR (NOT ${draft} AND folder_id=ANY(${at(s.readable)}::uuid[]) AND ${hits("publication")}))`,
          );
          continue;
        }
        if (column === "read-scope") {
          // DG-337: a document the caller could read: its head in the draft
          // scope, else its current publication in a readable folder; every
          // document of an `unsettled` folder stays (see `listCandidates`).
          const s = v[key];
          clauses.push(
            `(folder_id=ANY(${at(s.unsettled)}::uuid[]) OR ${draftScope(s)} OR (publication_id IS NOT NULL AND folder_id=ANY(${at(s.readable)}::uuid[])))`,
          );
          continue;
        }
        clauses.push(
          column === "root-author"
            ? rootAuthor(at(v[key]))
            : column === "document-folder"
              ? // A publication's document directly in that folder.
                `EXISTS(SELECT 1 FROM documents d WHERE d.id=publications.document_id AND d.folder_id=${at(v[key])}::uuid)`
              : column === "document-folders"
                ? // DG-245: a publication's document in one of these folders.
                  `EXISTS(SELECT 1 FROM documents d WHERE d.id=publications.document_id AND d.folder_id=ANY(${at(v[key])}::uuid[]))`
                : column === "ids"
                  ? `id=ANY(${at(v[key])}::uuid[])`
                  : column === "draft-scope"
                    ? // DG-245: a shared document in a folder whose drafts
                      // the caller may read, or a private one in a folder
                      // they may read whose root revision is theirs.
                      draftScope(v[key])
                    : // A title-ordered scan compares a set value with
                      // `=`, so the folder indexes of migration 108 apply.
                      byTitle && v[key] !== null
                      ? `${column}=${at(v[key])}`
                      : `${column} IS NOT DISTINCT FROM ${at(v[key])}`,
        );
      }
    return byTitle
      ? [
          `SELECT id,${titlePrefix(TITLE_ORDER[table])} AS sort_title FROM ${table} WHERE ${clauses.join(" AND ")} ORDER BY ${titleKey(TITLE_ORDER[table])},id LIMIT $2`,
          values,
        ]
      : [
          `SELECT id FROM ${table} WHERE ${clauses.join(" AND ")} ORDER BY id LIMIT $2`,
          values,
        ];
  },
};
// The candidate query with any limit (`$2`): a prefetched first page of
// more rows answers every smaller limit with its first rows.
const anyLimitKey = ([sql, values]) =>
  keyOf(
    sql,
    values.map((x, i) => (i === 1 ? null : x)),
  );
const AUTHORITY_FILTERS = {
  targetDocumentId: "document_id",
  revisionDocumentId: "revision_document_id",
  revisionId: "revision_id",
};
// The first-page key of `publications.findExactRevisionAuthority` for a
// document's own revision, as that read builds it.
const authorityKey = (documentId, revisionId) =>
  anyLimitKey(
    perRow.candidates(
      "publications",
      {
        after: null,
        limit: 100,
        targetDocumentId: documentId,
        revisionDocumentId: documentId,
        revisionId,
      },
      AUTHORITY_FILTERS,
      "",
    ),
  );
// DG-337: the session recheck's two reads (`subjects.getWithSession`) in
// one statement: the row of `SELECT * FROM sessions WHERE id=$3 AND
// version=$4 AND revoked_at IS NULL AND absolute_expires_at>$5 AND
// idle_expires_at>$5` (the identity repository's `getValid`; all null when
// none), and the columns of the subject read `perRow.subject($1)` under
// SESSION_SUBJECT_PREFIX (all null when there is no such subject), and the
// row the identity repository's `subjects.get($1)` reads under
// IDENTITY_SUBJECT_PREFIX (all null when there is none), which the
// administrator evidence of the same request reads again otherwise.
const SESSION_SUBJECT_PREFIX = "batch_session_subject_";
const IDENTITY_SUBJECT_PREFIX = "batch_identity_subject_";
// DG-602: the session row's columns by name, never `se.*`, in the table's
// order (migrations 001 and 007), so the statement is named (`prepared`). The
// columns migration 007 added are read through the row's JSON (as
// FOLDER_COLUMNS reads later folder columns), so the statement also runs on
// the older schemas the upgrade suites seed. A session row of another width
// (`batch_session_width`: an older schema, or a later add-only migration)
// leaves the recheck to its two reads: `getWithSession` answers null.
export const SESSION_COLUMNS = Object.freeze([
  "id",
  "subject_id",
  "token_hash",
  "csrf_hash",
  "absolute_expires_at",
  "idle_expires_at",
  "revoked_at",
  "version",
  "created_at",
  "eligibility_checked_at",
  "eligibility_identity_version",
  "eligibility_group_ids",
]);
// Their types, for the columns read through the row's JSON (migration 007).
const SESSION_LATER_COLUMNS = Object.freeze({
  eligibility_checked_at: "timestamptz",
  eligibility_identity_version: "text",
  eligibility_group_ids: "jsonb",
});
const SESSION_SELECT = SESSION_COLUMNS.map((c) =>
  SESSION_LATER_COLUMNS[c]
    ? `(to_jsonb(se)->>'${c}')::${SESSION_LATER_COLUMNS[c]} AS ${c}`
    : `se.${c}`,
).join();
// The subject read `perRow.subject`, its row's columns listed by name.
const SESSION_SUBJECT_READ = (() => {
  const [sql] = perRow.subject(null),
    star = "SELECT z.batch_bytes,x.* ";
  if (!sql.startsWith(star)) throw new Error("subject read changed");
  return `SELECT z.batch_bytes,x.batch_found,x.id,x.tenant_id,x.object_id,x.display_name ${sql.slice(star.length)}`;
})();
export const SESSION_SUBJECT_SQL = prepared(
  `SELECT ${SESSION_SELECT},(SELECT count(*) FROM jsonb_object_keys(to_jsonb(se)))::int AS batch_session_width,${[
    "batch_bytes",
    "batch_found",
    "id",
    "tenant_id",
    "object_id",
    "display_name",
  ]
    .map((c) => `sub.${c} AS ${SESSION_SUBJECT_PREFIX}${c}`)
    .join()},${[...SUBJECT_COLUMNS, "invited"]
    .map((c) => `isub.${c} AS ${IDENTITY_SUBJECT_PREFIX}${c}`)
    .join()} FROM (SELECT 1) one LEFT JOIN sessions se ON se.id=$3 AND se.version=$4 AND se.revoked_at IS NULL AND se.absolute_expires_at>$5 AND se.idle_expires_at>$5 LEFT JOIN LATERAL (${SESSION_SUBJECT_READ}) sub ON true LEFT JOIN LATERAL (${subjectRowSql("$1")}) isub ON true`,
);
// What a `sized` read returns for a batch row (`batch_bytes` and its other
// columns): the row's columns only within the read's limit.
const sizedAnswer = (r, max) =>
  BigInt(r.batch_bytes) <= BigInt(max)
    ? {
        ...withoutBatchColumns(r),
        batch_bytes: r.batch_bytes,
        batch_found: true,
      }
    : { batch_bytes: r.batch_bytes };
/**
 * DG-503: the copy `structuredClone(v)` makes, built directly for the plain
 * values a read holds (plain objects, dense arrays, dates and primitives),
 * several times faster than the serializing clone; any other value (maps,
 * sets, class instances, other typed arrays, functions) is handed to
 * `structuredClone` itself, so the result, and every error, is the one it
 * gives. Bytes (a Buffer or a Uint8Array) are copied as a Uint8Array of
 * their own view only, as `structuredClone` types them but without the rest
 * of their backing buffer (a small Buffer is a slice of an 8 KB pool);
 * `withBuffers` wraps them as a Buffer again. Shared references and cycles
 * stay shared within plain data (and bytes); an object reached both
 * through a value handed to `structuredClone` and directly is copied twice,
 * where one whole `structuredClone` would keep it once. A shared read is
 * handed out as such a copy, so no reader can change what the next one is
 * answered with.
 */
export function copyData(v, seen) {
  if (v === null || typeof v !== "object")
    return typeof v === "function" || typeof v === "symbol"
      ? structuredClone(v)
      : v;
  const known = seen?.get(v);
  if (known !== undefined) return known;
  const cloned = () => {
    const out = structuredClone(v);
    (seen ??= new Map()).set(v, out);
    return out;
  };
  const proto = Object.getPrototypeOf(v);
  if (proto === Uint8Array.prototype || Buffer.isBuffer(v)) {
    const out = new Uint8Array(v);
    (seen ??= new Map()).set(v, out);
    return out;
  }
  if (proto === Date.prototype) {
    const out = new Date(v.getTime());
    (seen ??= new Map()).set(v, out);
    return out;
  }
  if (proto === Array.prototype && Array.isArray(v)) {
    // Dense, with no other key: its keys are exactly 0 to length - 1.
    const keys = Object.keys(v);
    if (
      keys.length !== v.length ||
      (v.length > 0 && keys[v.length - 1] !== String(v.length - 1))
    )
      return cloned();
    const out = new Array(v.length);
    (seen ??= new Map()).set(v, out);
    for (let i = 0; i < v.length; i++) out[i] = copyData(v[i], seen);
    return out;
  }
  if (proto !== Object.prototype && proto !== null) return cloned();
  const out = {};
  (seen ??= new Map()).set(v, out);
  for (const k of Object.keys(v)) {
    const value = copyData(v[k], seen);
    // An own `__proto__` key (JSON may hold one) stays an own key.
    if (k === "__proto__")
      Object.defineProperty(out, k, {
        value,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    else out[k] = value;
  }
  return out;
}
// A prefetched row is handed out as a copy, so no reader can change what the
// next one is answered with (bytea values are never changed in place).
const copyRow = (r) =>
  Object.fromEntries(
    Object.entries(r).map(([k, v]) => [
      k,
      v !== null &&
      typeof v === "object" &&
      !(v instanceof Date) &&
      !Buffer.isBuffer(v)
        ? copyData(v)
        : v,
    ]),
  );
// A structured clone turns a Buffer into a plain Uint8Array; a shared
// complete record hands its revision bytes out as a Buffer again.
function withBuffers(v) {
  if (v instanceof Uint8Array)
    return Buffer.isBuffer(v)
      ? v
      : Buffer.from(v.buffer, v.byteOffset, v.byteLength);
  if (Array.isArray(v)) return v.map(withBuffers);
  if (v !== null && typeof v === "object" && !(v instanceof Date)) {
    for (const k of Object.keys(v)) v[k] = withBuffers(v[k]);
  }
  return v;
}
// DG-337: how often the shared reads of a write transaction were dropped
// because the transaction wrote (`observeWrites`), by transaction. A read
// that started before a write never enters its answer after it.
const transactionGenerations = new WeakMap();
// A statement that can change rows: anything but a plain SELECT (a WITH may
// hold a data-modifying statement, which MAY_WRITE finds; a read-only WITH,
// like a set prefetch's recursive one, is a read). A locking SELECT is counted too, at every
// lock strength (FOR UPDATE, FOR NO KEY UPDATE, FOR SHARE, FOR KEY SHARE):
// it only drops the memo early, and a row it locks is read again after it.
// So is a SELECT taking or releasing an advisory lock (pg_advisory_lock,
// pg_advisory_xact_lock, their try_ and _shared forms, and unlock): what the
// lock serializes may have changed by the time it is granted.
//
// DG-584 invariant: a plain SELECT is a read here, so `tx.hasWritten` stays
// false after it, and a write transaction that has not written takes its
// epoch's cached folder tree (`accessTree`). A SELECT that calls a function
// which writes a tree table (folders, folder_owners, folder_grants,
// subjects) would write without being counted and break that argument: the
// cached tree would no longer be the tree the transaction sees. No such
// function may be called from a SELECT; scripts/tests/
// managed-statement-names.test.mjs checks that no migration defines a
// function that writes a tree table.
const MAY_WRITE = /\b(insert|update|delete|merge|truncate)\b/i,
  LOCKING =
    /\bfor\s+(no\s+key\s+update|update|key\s+share|share)\b|\bpg_(try_)?advisory_(xact_)?(un)?lock(_shared|_all)?\s*\(/i;
export const mayWrite = (sql) =>
  typeof sql !== "string" ||
  !/^\s*(select|with)\b/i.test(sql) ||
  MAY_WRITE.test(sql) ||
  LOCKING.test(sql);
// DG-342 (owner decision 2026-11-12): a write keeps the shared reads of the
// policy's place tables (`POLICY_PLACE_KEYS`: subjects `s:`, folders with
// their owners, grants and members `f:`, folder walks `w:`, area roots
// `ar:`) when every table its statement names is one of
// `KEEPS_POLICY_PLACE` (content, history, audit, outbox, locks, comments,
// search): none of them is a place table, and no trigger on one writes a
// place table (scripts/tests/managed-write-memo.test.mjs checks the
// migrations). Every other shared read is dropped as before. A statement
// naming any other table (a folder, owner, grant, subject, session or
// policy write), or one whose tables cannot be read off its text (an
// advisory lock, TRUNCATE, a comma-joined locking read), drops everything.
// Place rows written by another transaction stay out of reach while this
// one holds the policy lock (`sharedSeen`), as for every shared read.
// A frozen list (a frozen Set's contents would stay mutable); ask
// `keepsPolicyPlace(name)`.
export const KEEPS_POLICY_PLACE = Object.freeze([
  "audit",
  "catalog_source_descriptors",
  "comment_entries",
  "comment_participants",
  "comment_pictures",
  "comment_threads",
  "copy_origins",
  "document_import_sources",
  "document_media_items",
  "document_search_text",
  "document_tags",
  "documents",
  "editing_locks",
  "event_clock",
  "event_outbox",
  "file_import_jobs",
  "idempotency_results",
  "move_previews",
  "notification_entries",
  "publication_dependencies",
  "publication_display_metadata",
  "publications",
  "revision_assets",
  "revision_catalog_manifests",
  "revision_catalog_snapshots",
  "revision_catalog_sources",
  "revision_dependencies",
  "revision_digests",
  "revision_override_bases",
  "revisions",
  "search_index_state",
  "table_import_parts",
  "table_imports",
]);
const keptTables = new Set(KEEPS_POLICY_PLACE);
/** DG-342: whether a write to table `name` keeps the policy place reads. */
export const keepsPolicyPlace = (name) => keptTables.has(name);
const POLICY_PLACE_KEYS = /^(?:s|f|w|ar):/;
/**
 * DG-342: the tables `sql` names (after FROM, JOIN, INTO, UPDATE, USING,
 * MERGE INTO and DELETE FROM; its own WITH names read after FROM, JOIN or
 * USING and function calls left out), lower case and without a `public.`
 * schema; null when a statement may touch a table its text does not show
 * this way (an advisory lock, TRUNCATE, a locking read over a comma-joined
 * FROM list, a comment, which may split a name from its keyword, or a WITH
 * name written as a target: an INSERT, UPDATE, DELETE or MERGE always
 * writes a real table, never a WITH name).
 */
export function namedTables(sql) {
  if (typeof sql !== "string") return null;
  const text = sql.toLowerCase();
  if (/\bpg_(try_)?advisory_|\btruncate\b|\/\*|--/.test(text)) return null;
  if (
    !MAY_WRITE.test(text) &&
    /\bfrom\s+[\w."]+(\s+(as\s+)?\w+)?\s*,/.test(text)
  )
    return null;
  const own = new Set(
    [...text.matchAll(/(?:\bwith(?:\s+recursive)?|,)\s*(\w+)\s+as\s*\(/g)].map(
      (m) => m[1],
    ),
  );
  const names = new Set();
  for (const m of text.matchAll(
    /\b(from|join|using|into|(?<!\b(?:for|do|key)\s+)update)(?:\s+|(?="))((?:"?public"?\.)?"?[a-z_][a-z0-9_]*"?)(\s*\()?/g,
  )) {
    // A function call in a FROM list (`unnest(...)`) reads no table; a
    // column list follows an INSERT's table.
    if (m[3] && m[1] !== "into") continue;
    const name = m[2].replace(/^"?public"?\./, "").replaceAll('"', "");
    // The pattern skips a locking clause's and an upsert's UPDATE.
    const target =
      m[1] === "into" ||
      m[1] === "update" ||
      (m[1] === "from" && /\bdelete\s*$/.test(text.slice(0, m.index)));
    if (own.has(name)) {
      if (target) return null;
    } else names.add(name);
  }
  return names;
}
/** DG-342: whether a write by `sql` keeps the policy place reads. */
export const writeKeepsPlaceReads = (sql) => {
  const names = namedTables(sql);
  return names !== null && names.size > 0 && [...names].every(keepsPolicyPlace);
};
// DG-342 (owner decision 2026-11-12, "any policy write still drops
// everything"): the transactions that announced a policy write
// (`tx.policyWrite`, postgres.mjs: a document move, trash, restore or
// shared-owner change, every folder, owner, grant or subject write). Every
// write of a marked transaction drops every shared read, whatever tables it
// names.
const policyWriters = new WeakSet();
/** DG-342: marks `tx` as a policy write; called by `tx.policyWrite`. */
export function markPolicyWrite(tx) {
  policyWriters.add(tx);
}
/** DG-342: whether `tx` announced a policy write (`markPolicyWrite`). */
export const policyWriteMarked = (tx) => policyWriters.has(tx);
// Drops the shared answers of `tx` in place, so every instance holding the
// map sees it, with the prefetched rows and tree: every answer, or (DG-342)
// all but the policy place reads when `sql` writes no place table and `tx`
// announced no policy write.
function dropShared(tx, sql) {
  const reads = transactionReads.get(tx);
  if (reads && !policyWriters.has(tx) && writeKeepsPlaceReads(sql)) {
    for (const key of [...reads.keys()])
      if (!POLICY_PLACE_KEYS.test(key)) reads.delete(key);
  } else reads?.clear();
  transactionTrees.delete(tx);
  transactionTreeIds.delete(tx);
  const p = transactionPrefetch.get(tx);
  if (p) {
    p.answers = new Map();
    p.values = new Map();
    p.content = 0n;
  }
  transactionGenerations.set(tx, (transactionGenerations.get(tx) ?? 0) + 1);
}
/** DG-574: drops every shared read of `tx`, whose last writes were undone (`tx.attempt`). */
export const dropSharedReads = (tx) => dropShared(tx);
// DG-337: a write transaction shares its reads like a read transaction until
// it writes: every statement it sends through `tx.query` that may change a
// row drops them (`dropShared`), before and after it runs. False when the
// query cannot be observed (a frozen test double); its reads then are not
// shared.
function observeWrites(tx) {
  if (transactionReads.has(tx)) return true;
  const query = tx.query;
  if (typeof query !== "function") return false;
  const observed = async function (sql, ...rest) {
    if (!mayWrite(sql)) return query.call(this, sql, ...rest);
    dropShared(tx, sql);
    try {
      return await query.call(this, sql, ...rest);
    } finally {
      dropShared(tx, sql);
    }
  };
  try {
    tx.query = observed;
  } catch {
    return false;
  }
  if (tx.query !== observed) return false;
  transactionReads.set(tx, new Map());
  return true;
}
const generation = (tx) => transactionGenerations.get(tx) ?? 0;
/**
 * DG-337: how often `tx` has dropped its shared reads because it wrote (0
 * while it has not, and always in a read transaction). A per-request memo
 * outside the read models (the Public-area administrator evidence) is
 * valid while this is unchanged. Null while `tx` shares no reads (its
 * writes are then not observed): nothing may be memoized.
 */
export const writeGeneration = (tx) =>
  transactionReads.has(tx) ? generation(tx) : null;
// DG-337: the answer of a transaction's `prefetchTree` (the folder IDs, or
// null past its bounds), so a second call sends nothing; dropped with the
// shared reads when the transaction writes.
const transactionTreeIds = new WeakMap();
/**
 * DG-503: whether `tx` may write: `tx.canWrite()`, which answers without an
 * exception; a transaction without it (a test double) is probed with
 * `tx.write()`, which refuses a read with `read-only-transaction`. A closed
 * transaction throws `transaction-closed` either way.
 */
export function canWrite(tx) {
  if (typeof tx.canWrite === "function") return tx.canWrite();
  try {
    tx.write();
    return true;
  } catch (e) {
    if (e?.code === "read-only-transaction") return false;
    throw e;
  }
}
function sharedSeen(tx) {
  // A read transaction shares: nothing can be written between two of its
  // loads, and its policy lock (FOR SHARE) holds off every folder, owner and
  // grant change until it ends, so a shared answer stays what a re-read
  // would return. DG-337: a write transaction holds the same lock (or the
  // exclusive one, under which only it changes the policy), so it shares
  // too, and drops what it shared whenever it writes (`observeWrites`). One
  // whose writes cannot be observed gets a map of its own, shared with no
  // other instance.
  if (!canWrite(tx)) {
    let seen = transactionReads.get(tx);
    if (!seen) transactionReads.set(tx, (seen = new Map()));
    return seen;
  }
  return observeWrites(tx) ? transactionReads.get(tx) : new Map();
}
// DG-337: a set prefetch builds a descriptor's rows with
// jsonb_build_object, whose keys come back in jsonb's order (shortest first:
// `role` before `format`), not the column order of the one-by-one read they
// answer. A reader compares a descriptor by its JSON text (a catalog slot
// against its registration), so an answer carries the read's column order.
const inColumns = (rows, columns) =>
  rows.map((r) =>
    Object.fromEntries(columns.split(",").map((k) => [k, r[k] ?? null])),
  );
// DG-337: the most (document, revision) pairs a set prefetch
// (`documents.prefetchRecords`) reads; a larger closure reads the rest one
// by one.
const SET_PAIRS = 1000;
const SET_DOCUMENT_KEYS = [
    ...DOCUMENT_COLUMNS.split(","),
    "source_document_id",
    "source_publication_id",
    "source_revision_id",
  ],
  SET_MEASURE_KEYS = [
    "revision_nodes",
    "raw_bytes",
    "header_bytes",
    "override_bases",
  ],
  // The columns of `childMeasures`, in its order.
  SET_CHILD_KEYS = [
    "catalog_nodes",
    "dependency_edges",
    "source_edges",
    "asset_links",
    "asset_bytes",
    "catalog_bytes",
    "child_bytes",
  ];
// DG-601: the closure statement's columns by name, never `x.*`: a named
// statement keeps its plan, so what it lists fixes its result.
const SET_COLUMNS = [
  ...["batch_found", ...SET_DOCUMENT_KEYS].map((c) => `x.${c}`),
  ...[
    "batch_copied",
    "batch_descriptors",
    "batch_root_authors",
    "batch_grants",
    "batch_metadata",
  ].map((c) => `y.${c}`),
  ...["batch_actor", ...SET_MEASURE_KEYS].map((c) => `m.${c}`),
  "a.batch_authority",
  ...[...SET_CHILD_KEYS, "batch_content"].map((c) => `ch.${c}`),
].join();
/**
 * DG-337: the one statement of a set prefetch. `$1` the documents, `$2` the
 * most pairs, `$3` the largest document row, `$4` the content allowance.
 * One row per (document, revision) of the closure: every revision a head
 * pins (dependencies and catalog sources), recursively, once. The first row
 * of a document carries its row (only within `$3` and, by id order, the
 * allowance), copy origin, descriptor, root authors, own grants (with
 * `grants`) and metadata size, built from the same expressions as the
 * one-by-one reads; every row carries its revision's measures and its
 * exact-revision authorities (at most 101), and (DG-337) every existing
 * revision its child measures and content size (`overrideBases`: the
 * schema has override bases), as the one-by-one `measureChildren` reads.
 * DG-503: each document of the closure is read by its key (a lateral
 * lookup per distinct document), never by a scan of `documents`: the
 * planner expects `$2` pairs and otherwise hashes the whole table.
 */
// DG-584: one text per shape, each a named prepared statement
// (`prepared`): it is the hottest statement of a decision.
const SET_SQL = new Map();
export const setSql = (grants, overrideBases) => {
  const key = `${Boolean(grants)}:${Boolean(overrideBases)}`;
  let text = SET_SQL.get(key);
  if (text === undefined)
    SET_SQL.set(key, (text = prepared(setSqlText(grants, overrideBases))));
  return text;
};
const setSqlText = (grants, overrideBases) => `WITH RECURSIVE c(doc,rev) AS (
  SELECT d.id,d.head_revision_id FROM documents d WHERE d.id=ANY($1::uuid[])
  UNION
  SELECT p.document_id,p.revision_id FROM c CROSS JOIN LATERAL (SELECT document_id,dependency_revision_id AS revision_id FROM revision_dependencies WHERE revision_id=c.rev UNION ALL SELECT document_id,source_revision_id FROM revision_catalog_sources WHERE revision_id=c.rev) p
), pairs AS (SELECT doc,rev FROM c LIMIT $2),
docs AS (SELECT z.id,z.batch_bytes,sum(z.batch_bytes) OVER (ORDER BY z.id) AS batch_running FROM (SELECT DISTINCT doc FROM pairs) q CROSS JOIN LATERAL (SELECT t.id,${canonicalBytes("to_jsonb(t)")}::bigint AS batch_bytes FROM documents t WHERE t.id=q.doc OFFSET 0) z),
ranked AS (SELECT p.doc,p.rev,row_number() OVER (PARTITION BY p.doc ORDER BY p.rev NULLS FIRST)=1 AS batch_first FROM pairs p)
SELECT k.doc AS batch_document,k.rev AS batch_revision,k.batch_first,s.batch_bytes,${SET_COLUMNS}
FROM ranked k JOIN docs s ON s.id=k.doc
LEFT JOIN LATERAL (SELECT true AS batch_found,${DOCUMENT_SELECT} WHERE k.batch_first AND s.batch_bytes<=$3::bigint AND s.batch_running<=$4::bigint AND d.id=k.doc) x ON true
LEFT JOIN LATERAL (SELECT EXISTS(SELECT 1 FROM copy_origins WHERE document_id=k.doc) AS batch_copied,
  (SELECT COALESCE(jsonb_agg(jsonb_build_object('format',c.format,'role',c.role,'vendor',c.vendor)),'[]'::jsonb) FROM catalog_source_descriptors c WHERE c.document_id=k.doc) AS batch_descriptors,
  (SELECT COALESCE(jsonb_agg(r.actor_id ORDER BY r.id),'[]'::jsonb) FROM (SELECT id,actor_id FROM revisions WHERE document_id=k.doc AND parent_revision_id IS NULL ORDER BY id LIMIT 2) r) AS batch_root_authors,
  ${grants ? "(SELECT COALESCE(jsonb_agg(jsonb_build_object('id',g.id,'tenant_id',g.tenant_id,'principal_type',g.principal_type,'object_id',g.object_id,'role',g.role) ORDER BY g.id),'[]'::jsonb) FROM (SELECT id,tenant_id,principal_type,object_id,role FROM asset_grants WHERE document_id=k.doc ORDER BY id LIMIT 1001) g)" : "'[]'::jsonb"} AS batch_grants,
  ${documentMetadataBytes("k.doc")} AS batch_metadata
  WHERE x.batch_found) y ON true
LEFT JOIN LATERAL (SELECT (array_agg(actor_id))[1] AS batch_actor,${REVISION_MEASURES} FROM revisions WHERE document_id=k.doc AND id=k.rev) m ON k.rev IS NOT NULL
LEFT JOIN LATERAL (SELECT COALESCE(jsonb_agg(q.id ORDER BY q.id),'[]'::jsonb) AS batch_authority FROM (SELECT id FROM publications WHERE document_id=k.doc AND revision_document_id=k.doc AND revision_id=k.rev ORDER BY id LIMIT 101) q) a ON true
LEFT JOIN LATERAL (SELECT ${childMeasures("ARRAY[k.rev]", overrideBases)},${contentBytes("k.rev")} AS batch_content FROM ${LATER_REVISION_DEFAULTS}) ch ON m.revision_nodes=1`;
// DG-337: the scan prefetch's measures of the revisions `$2` of the
// documents `$1` that exist (`REVISION_MEASURES`), each with its child
// measures and content size (as `perRow.measureChildren` measures them) and
// its document's metadata size (`perRow.documentMetadata`). The outer alias
// is `k`: the measure helpers alias their own tables `m`, `l`, `a`, `c`, `o`.
export const scanMeasuresSql = (overrideBases) =>
  `SELECT k.*,ch.* FROM (SELECT r.document_id AS batch_document,r.id AS batch_revision,r.actor_id AS batch_actor,${REVISION_MEASURES}
      FROM revisions r JOIN unnest($1::uuid[],$2::uuid[]) AS p(doc,rev) ON r.document_id=p.doc AND r.id=p.rev GROUP BY r.document_id,r.id) k
      CROSS JOIN LATERAL (SELECT ${childMeasures("ARRAY[k.batch_revision]", overrideBases)},${contentBytes("k.batch_revision")} AS batch_content,${documentMetadataBytes("k.batch_document")} AS batch_document_metadata FROM ${LATER_REVISION_DEFAULTS}) ch`;
// The columns a person is read with in a set (`enterSubjects`).
const SUBJECT_SEED_SELECT =
  "SELECT id,tenant_id,object_id,display_name,octet_length(canonical_catalog_json(to_jsonb(s)))::bigint AS batch_bytes,octet_length(display_name) AS batch_name FROM subjects s";
// A grant as JSON for the set statements below: its row's columns, with
// `created_at` (DG-502, timestamptz) written as the row read returns it, the
// JavaScript ISO form in UTC to the millisecond (`row`), not PostgreSQL's
// own text; NULL stays null.
const GRANT_JSON = `to_jsonb(g0)||jsonb_build_object('created_at',to_char(date_trunc('milliseconds',g0.created_at) AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))`;
// DG-601: a folder row's columns by name, never `f.*` (a named statement
// keeps its plan, so what it lists fixes its result), in the table's order.
// The columns later migrations added (008, 019, 031, 073) are read through
// the row's JSON, so the statement runs on the older schemas the upgrade
// suites seed; there the row's width (`batch_width`) differs and the tree is
// read folder by folder, as a folder's own read (`SELECT *`) answers it.
export const FOLDER_COLUMNS = {
    id: null,
    parent_id: null,
    name: null,
    access_mode: null,
    policy_revision: null,
    version: null,
    personal_owner_id: "uuid",
    slot: "text",
    created_at: "timestamptz",
    updated_at: "timestamptz",
    deleted_at: "timestamptz",
    deleted_by: "uuid",
    deleted_root_id: "uuid",
  },
  FOLDER_WIDTH = Object.keys(FOLDER_COLUMNS).length,
  // DG-602: the columns of the folder row aliased `alias`.
  folderSelect = (alias) =>
    Object.entries(FOLDER_COLUMNS)
      .map(([c, type]) =>
        type
          ? `(to_jsonb(${alias})->>'${c}')::${type} AS ${c}`
          : `${alias}.${c}`,
      )
      .join(),
  FOLDER_SELECT = folderSelect("f");
// DG-337: the one statement of `seedFolders`. `$1` the folders, `$2` the
// largest folder row, `$3` the largest grant row, `$4` one past the most
// grants and people, `$5` further people. One row per folder within `$2`,
// with its owners (at most 10,001); the first row also carries every grant
// of the folders (`batch_grants`, the row's columns only within `$3`, as
// the grant read measures it) and the people of their owners and of `$5`
// (`batch_people`, `SUBJECT_SEED_SELECT`'s columns), each as JSON: a grant
// (`GRANT_JSON`) and a person hold uuid, text and boolean values and a
// grant's time as the row read writes it, so each arrives as the same
// strings and booleans a row read returns.
// DG-602: a named prepared statement (`prepared`): it runs on every table
// row edit. It lists the folder's columns (`folderSelect`) with the row's
// width (`batch_width`), as TREE_SQL does; a folder row of another width
// (an older or a newer schema) leaves every folder to its own read.
export const SEED_FOLDERS_SQL =
  prepared(`SELECT z.batch_bytes,(SELECT array_agg(q.subject_id) FROM (SELECT subject_id FROM folder_owners o WHERE o.folder_id=t.id LIMIT 10001) q) AS batch_owners,
  CASE WHEN row_number() OVER ()=1 THEN (SELECT coalesce(json_agg(g.v),'[]'::json) FROM (SELECT CASE WHEN gz.batch_bytes<=$3::bigint THEN ${GRANT_JSON} ELSE '{}'::jsonb END||jsonb_build_object('batch_bytes',gz.batch_bytes::text) AS v FROM folder_grants g0 CROSS JOIN LATERAL (SELECT ${canonicalBytes("to_jsonb(g0)")}::bigint AS batch_bytes) gz WHERE g0.folder_id=ANY($1::uuid[]) LIMIT $4) g) END AS batch_grants,
  CASE WHEN row_number() OVER ()=1 THEN (SELECT coalesce(json_agg(p),'[]'::json) FROM (${SUBJECT_SEED_SELECT} WHERE s.id IN (SELECT subject_id FROM folder_owners WHERE folder_id=ANY($1::uuid[])) OR s.id=ANY($5::uuid[]) LIMIT $4) p) END AS batch_people,
  (SELECT count(*) FROM jsonb_object_keys(to_jsonb(t)))::int AS batch_width,${folderSelect("t")} FROM folders t CROSS JOIN LATERAL (SELECT octet_length(canonical_catalog_json(to_jsonb(t)))::bigint AS batch_bytes) z WHERE t.id=ANY($1::uuid[]) AND z.batch_bytes<=$2`);
// DG-337: the one statement of a transaction's tree (`readTree`; it was
// three). Every folder in id order (at most `$1`, one past the bound), with
// its size, its owners and the tenant's owner count up to `$2` (one past
// TREE_MEMBERS; past it no owner crosses the driver); the first row also
// carries every grant (`batch_grants`, at most `$2`, each row's columns
// with its measured size, as the grant statement this replaces read them)
// and, within the owner bound, the owners' people (`batch_people`,
// `SUBJECT_SEED_SELECT`'s columns), each as JSON: a grant (`GRANT_JSON`) and
// a person hold uuid, text and boolean values and a grant's time as the row
// read writes it, so each arrives as the same strings and booleans a row
// read returns.
// DG-601: a named prepared statement (`prepared`).
export const TREE_SQL =
  prepared(`SELECT ${FOLDER_SELECT},(SELECT count(*) FROM jsonb_object_keys(to_jsonb(f)))::int AS batch_width,octet_length(canonical_catalog_json(to_jsonb(f)))::bigint AS batch_bytes,n.c AS batch_owner_count,CASE WHEN n.c<$2::int THEN ARRAY(SELECT o.subject_id FROM folder_owners o WHERE o.folder_id=f.id) END AS batch_owners,
  CASE WHEN row_number() OVER (ORDER BY f.id)=1 THEN (SELECT coalesce(json_agg(g.v),'[]'::json) FROM (SELECT ${GRANT_JSON}||jsonb_build_object('batch_bytes',octet_length(canonical_catalog_json(to_jsonb(g0)))::text) AS v FROM folder_grants g0 LIMIT $2) g) END AS batch_grants,
  CASE WHEN row_number() OVER (ORDER BY f.id)=1 AND n.c<$2::int THEN (SELECT coalesce(json_agg(p),'[]'::json) FROM (${SUBJECT_SEED_SELECT} WHERE s.id IN (SELECT subject_id FROM folder_owners) LIMIT $2) p) END AS batch_people
  FROM folders f CROSS JOIN (SELECT count(*)::int AS c FROM (SELECT 1 FROM folder_owners LIMIT $2::int) x) n ORDER BY f.id LIMIT $1`);
// DG-337: a column list as `[{ expr, name }]` (`expr AS name` or a column).
const columnsOf = (columns) =>
  columns.split(",").map((c) => {
    const m = /^(.*\S)\s+AS\s+(\w+)$/i.exec(c.trim());
    return m ? { expr: m[1], name: m[2] } : { expr: c.trim(), name: c.trim() };
  });
// DG-337: a row of kind `kind` of a set statement, its `columns` read from
// `batch_<kind>_<n>`, under their own names and in their order.
const setRow = (r, kind, columns) =>
  Object.fromEntries(columns.map((c, n) => [c.name, r[`batch_${kind}_${n}`]]));
const PROPOSAL_SET_COLUMNS = columnsOf(PROPOSAL_SELECT),
  SUBJECT_SET_COLUMNS = columnsOf(
    "id,tenant_id,object_id,display_name,octet_length(display_name) AS batch_name",
  );
/**
 * DG-337: the display metadata columns `prefetchPublications` reads in its
 * one statement, each typed as its table types it in every branch where it
 * is NULL (`type`): a publication's (`m.*` and its reviewed summary, as
 * `perRow.publicationMetadata` selects them) and a proposal's (`m.*`, as
 * `perRow.proposalMetadata`). `width` is how many columns the table has:
 * a row whose table holds another number (a later migration added one) is
 * not answered here, so its own read selects every column.
 */
const metadataColumns = (table, columns) =>
  columns.map((c) => ({
    expr: `m.${c}`,
    name: c,
    type: `(NULL::${table}).${c}`,
  }));
const PUBLICATION_METADATA_SET_COLUMNS = [
    ...metadataColumns("publication_display_metadata", [
      "publication_id",
      "tenant_id",
      "source_reviewed_proposal_id",
      "status",
      "title",
      "kind",
    ]),
    {
      expr: "reviewed.submission_summary",
      name: "submission_summary",
      type: "(NULL::proposal_display_metadata).submission_summary",
    },
  ],
  PUBLICATION_METADATA_WIDTH = 6,
  PROPOSAL_METADATA_SET_COLUMNS = metadataColumns("proposal_display_metadata", [
    "proposal_id",
    "tenant_id",
    "status",
    "submitted_title",
    "submitted_kind",
    "submission_summary",
  ]),
  PROPOSAL_METADATA_WIDTH = 6;
/**
 * DG-337: the one statement of `prefetchPublications` (it was six): the
 * publications `$1` names and those their proposals expected, as far as
 * `$2` steps back and at most `$3` of them (`p`, every column, as
 * `perRow.publication` reads them, after the size its statement measures),
 * their proposals (`q`, `PROPOSAL_SELECT`, measured as `perRow.proposal`
 * measures them), their people (`s`, `SUBJECT_SEED_SELECT`'s columns), the
 * publications' display metadata with the reviewed summary (`m`, measured
 * as `perRow.publicationMetadata` measures it) and their proposals' display
 * metadata (`r`, measured as `perRow.proposalMetadata`). Both metadata sets
 * depend only on the ids of `pubs`, the same rows `p` returns, so they read
 * exactly what the two statements after the first read before. The
 * proposal, person and metadata columns are `batch_<kind>_<n>`, NULL
 * elsewhere, with `batch_width` the metadata table's column count; the
 * publication columns come last, NULL outside `p`. PostgreSQL resolves a
 * UNION's column types pair by pair from the left, and two untyped NULLs
 * resolve to text, so the two branches that own the sparse columns (`q`,
 * `s`) come first; the metadata and publication columns are typed in every
 * branch.
 */
// DG-601: the publication columns by name (migration 001, unchanged since),
// never `t.*` or `(NULL::publications).*`: a named statement keeps its plan,
// so what it lists fixes its result. A `p` row whose table holds other
// columns (`batch_width`) is left to its own read (`SELECT t.*`).
export const PUBLICATION_COLUMNS = [
  "id",
  "document_id",
  "number",
  "revision_document_id",
  "revision_id",
  "proposal_id",
  "author_id",
  "approver_id",
  "renderer_version",
  "created_at",
  "artifact_asset_id",
  "creation_xid",
];
export const PUBLICATION_SET_SQL = prepared(
  (() => {
    const nulls = (kind, columns) =>
      columns.map((_, n) => `NULL AS batch_${kind}_${n}`);
    const typed = (kind, columns) =>
      columns.map((c, n) => `${c.type} AS batch_${kind}_${n}`);
    const own = (kind, columns) =>
      columns.map((c, n) => `${c.expr} AS batch_${kind}_${n}`);
    const meta = (kind) =>
      [
        ...(kind === "m"
          ? own("m", PUBLICATION_METADATA_SET_COLUMNS)
          : typed("m", PUBLICATION_METADATA_SET_COLUMNS)),
        ...(kind === "r"
          ? own("r", PROPOSAL_METADATA_SET_COLUMNS)
          : typed("r", PROPOSAL_METADATA_SET_COLUMNS)),
        kind === "m" || kind === "r"
          ? "(SELECT count(*) FROM jsonb_object_keys(to_jsonb(m)))::int AS batch_width"
          : kind === "p"
            ? "(SELECT count(*) FROM jsonb_object_keys(to_jsonb(t)))::int AS batch_width"
            : "NULL::int AS batch_width",
      ].join();
    const none = PUBLICATION_COLUMNS.map(
      (c) => `(NULL::publications).${c} AS ${c}`,
    ).join();
    const columns = PUBLICATION_COLUMNS.map((c) => `t.${c}`).join();
    return `WITH RECURSIVE c(id,n) AS (SELECT DISTINCT x,0 FROM unnest($1::uuid[]) AS x UNION SELECT q.expected_publication_id,c.n+1 FROM c JOIN publications p ON p.id=c.id JOIN proposals q ON q.id=p.proposal_id WHERE q.expected_publication_id IS NOT NULL AND c.n<$2),
ids AS (SELECT DISTINCT id FROM c LIMIT $3),
pubs AS (SELECT id,proposal_id,author_id,approver_id FROM publications WHERE id IN (SELECT id FROM ids)),
props AS (SELECT id,author_id,decision_actor_id FROM proposals WHERE id IN (SELECT proposal_id FROM pubs))
SELECT 'q' AS batch_kind,${canonicalBytes("to_jsonb(p)-'comment'")}::bigint AS batch_bytes,${[...own("q", PROPOSAL_SET_COLUMNS), ...nulls("s", SUBJECT_SET_COLUMNS)].join()},${meta("q")},${none} FROM proposals p WHERE p.id IN (SELECT id FROM props)
UNION ALL SELECT 's',${canonicalBytes("to_jsonb(s)")}::bigint,${[...nulls("q", PROPOSAL_SET_COLUMNS), ...own("s", SUBJECT_SET_COLUMNS)].join()},${meta("s")},${none} FROM subjects s WHERE s.id IN (SELECT author_id FROM pubs UNION SELECT approver_id FROM pubs UNION SELECT author_id FROM props UNION SELECT decision_actor_id FROM props)
UNION ALL SELECT 'p',${canonicalBytes("to_jsonb(t)")}::bigint,${[...nulls("q", PROPOSAL_SET_COLUMNS), ...nulls("s", SUBJECT_SET_COLUMNS)].join()},${meta("p")},${columns} FROM publications t WHERE t.id IN (SELECT id FROM pubs)
UNION ALL SELECT 'm',octet_length(${PUBLICATION_JOINED_JSON})::bigint,${[...nulls("q", PROPOSAL_SET_COLUMNS), ...nulls("s", SUBJECT_SET_COLUMNS)].join()},${meta("m")},${none} FROM publication_display_metadata m JOIN proposal_display_metadata reviewed ON reviewed.proposal_id=m.source_reviewed_proposal_id WHERE m.publication_id IN (SELECT id FROM pubs)
UNION ALL SELECT 'r',${canonicalBytes("to_jsonb(m)")}::bigint,${[...nulls("q", PROPOSAL_SET_COLUMNS), ...nulls("s", SUBJECT_SET_COLUMNS)].join()},${meta("r")},${none} FROM proposal_display_metadata m WHERE m.proposal_id IN (SELECT proposal_id FROM pubs)`;
  })(),
);
/**
 * DG-337: the row sets the content of a prefetched revision is read from,
 * each as the one-by-one read selects it (same columns, same order): its
 * revision row (`v`, as `perRow.revision` reads it), its
 * catalog manifest (`m`), snapshots (`s`) and
 * sources (`c`), its dependencies (`d`), its image links (`a`), and each
 * linked image's row with the link (`i`). `order` is that read's ORDER BY.
 * A column with an `alias` is returned under it instead of
 * `batch_<kind>_<n>`.
 */
const CONTENT_KINDS = [
  {
    // The revision row in its one-by-one read's shape (`laterRevisions`:
    // `revision_kind` from the row where the schema has it, else NULL). Its
    // source keeps its column name (`source_bytes`, unique in the result):
    // it is the bulk of the content, and the listing-cost tests measure
    // every revision source that crosses the driver by that column.
    kind: "v",
    columns: REVISION_COLUMNS.split(",").map((c) => ({
      expr: `v.${c}`,
      name: c,
      ...(c === "source_bytes" ? { alias: "source_bytes" } : {}),
    })),
    from: `${LATER_REVISION_DEFAULTS} CROSS JOIN LATERAL (SELECT ${REVISION_COLUMNS} FROM revisions WHERE id=ANY($1::uuid[])) v`,
    revision: "v.id",
    order: "v.id",
  },
  {
    kind: "m",
    columns: columnsOf(MANIFEST_COLUMNS),
    from: "revision_catalog_manifests WHERE revision_id=ANY($1::uuid[])",
    revision: "revision_id",
    order: "revision_id",
  },
  {
    kind: "s",
    columns: columnsOf(SNAPSHOT_COLUMNS),
    from: "revision_catalog_snapshots WHERE revision_id=ANY($1::uuid[])",
    revision: "revision_id",
    order: "revision_id,position",
  },
  {
    kind: "c",
    columns: columnsOf(`reference AS batch_reference,${SOURCE_COLUMNS}`),
    from: "revision_catalog_sources WHERE revision_id=ANY($1::uuid[])",
    revision: "revision_id",
    order: "revision_id,reference,position",
  },
  {
    kind: "d",
    columns: columnsOf(DEPENDENCY_COLUMNS),
    from: "revision_dependencies WHERE revision_id=ANY($1::uuid[])",
    revision: "revision_id",
    order: "revision_id,reference",
  },
  {
    kind: "a",
    columns: columnsOf("asset_id"),
    from: "revision_assets WHERE revision_id=ANY($1::uuid[])",
    revision: "revision_id",
    order: "revision_id,asset_id",
  },
  {
    kind: "i",
    // Listed, not split: the measures hold commas.
    columns: [
      { expr: "l.asset_id", name: "asset_id" },
      { expr: "ib.batch_image_bytes", name: "asset_bytes" },
      { expr: "l.revision_id", name: "revision_id" },
      { expr: "r.document_id", name: "document_id" },
      { expr: "r.actor_id", name: "actor_id" },
      { expr: "d.owner_id", name: "owner_id" },
      { expr: IMAGE_LINK_MEASURE, name: "bytes" },
    ],
    // The image row itself (`perRow.asset`, every column) only within the
    // size its own read allows (`$2`). Its size and the row-or-NULL are
    // computed once per link in two lateral subqueries that OFFSET 0 keeps
    // from being inlined: `(expr).*` evaluates `expr` once per column, so
    // the CASE (and its canonical JSON) must not appear there itself.
    from: `revision_assets l JOIN revisions r ON r.id=l.revision_id JOIN documents d ON d.id=r.document_id JOIN asset_objects a ON a.id=l.asset_id CROSS JOIN LATERAL (SELECT ${canonicalBytes("to_jsonb(a)")}::bigint AS batch_image_bytes OFFSET 0) ib CROSS JOIN LATERAL (SELECT CASE WHEN ib.batch_image_bytes<=$2::bigint THEN a END AS batch_image OFFSET 0) im WHERE l.revision_id=ANY($1::uuid[])`,
    image: "im.batch_image",
    revision: "l.revision_id",
    order: "l.revision_id,l.asset_id",
  },
];
/**
 * DG-337: one statement for every row set of `CONTENT_KINDS` of the
 * revisions `$1` (`$2` the largest image row): one branch per kind, each row
 * tagged with its kind, revision and place in its read's order, its own
 * columns under `batch_<kind>_<n>` (NULL in the other branches, so every
 * value keeps its column's type) and, last, the image row's columns (NULL
 * outside `i`). `contentRows` rebuilds each read's rows from it.
 */
//
// PostgreSQL resolves a UNION's column types pair by pair from the left, and
// two untyped NULLs resolve to text, which no later typed branch matches. So
// the first branch returns no row and types every column: each kind's
// columns from its own read, `LIMIT 0`.
// DG-584: a named prepared statement (`prepared`). The image row's columns
// are listed (`ASSET_COLUMNS`), never `(row).*`, so the result type stays
// when a migration adds a column to `asset_objects`; so are each kind's
// (DG-601: no `*` in a named statement).
const imageColumns = (row) => ASSET_COLUMNS.map((c) => `(${row}).${c}`).join();
export const CONTENT_SQL = prepared(
  [
    `SELECT NULL::text AS batch_kind,NULL::uuid AS batch_revision,NULL::bigint AS batch_n,${CONTENT_KINDS.flatMap(
      (k) =>
        k.columns.map(
          (c, n) => `k_${k.kind}.${c.alias ?? `batch_${k.kind}_${n}`}`,
        ),
    ).join()},${imageColumns("NULL::asset_objects")} FROM ${CONTENT_KINDS.map(
      (k) =>
        `(SELECT ${k.columns
          .map((c, n) => `${c.expr} AS ${c.alias ?? `batch_${k.kind}_${n}`}`)
          .join()} FROM ${k.from} LIMIT 0) k_${k.kind}`,
    ).join(" CROSS JOIN ")}`,
    ...CONTENT_KINDS.map(
      (k) =>
        `SELECT '${k.kind}',${k.revision},row_number() OVER (ORDER BY ${k.order}),${CONTENT_KINDS.flatMap(
          (o) => o.columns.map((c) => (o === k ? c.expr : "NULL")),
        ).join()},${imageColumns(k.image ?? "NULL::asset_objects")} FROM ${k.from}`,
    ),
  ].join(" UNION ALL "),
);
// The columns of `CONTENT_SQL` a kind returns under an alias instead of
// `batch_<kind>_<n>`: they are in every row, NULL outside their kind.
const CONTENT_ALIASES = new Set(
  CONTENT_KINDS.flatMap((k) => k.columns.flatMap((c) => c.alias ?? [])),
);
// The image row of an `i` row of `CONTENT_SQL` (its trailing
// `asset_objects` columns) as `perRow.asset` returns it: every column but
// the batch columns and the other kinds' aliased ones.
const contentImage = (r) =>
  Object.fromEntries(
    Object.entries(withoutBatchColumns(r)).filter(
      ([k]) => !CONTENT_ALIASES.has(k),
    ),
  );
// The rows of kind `kind` of one revision, from `CONTENT_SQL`, under the
// column names of their own read.
const contentRow = (r, kind) =>
  Object.fromEntries(
    CONTENT_KINDS.find((k) => k.kind === kind).columns.map((c, n) => [
      c.name,
      r[c.alias ?? `batch_${kind}_${n}`],
    ]),
  );
/**
 * DG-584: the `perRow` reads that read a table's whole row with `*`
 * (folders, folder grants, publications and both display metadata tables,
 * each altered by later migrations). They stay unnamed: a migration that
 * adds a column changes their result type, and a connection of an older
 * process that had prepared one would fail it once (`0A000`) during a
 * rolling deploy. Every other `perRow` text lists its columns.
 */
export const ROW_STAR_READS = new Set([
  perRow.folder(null)[0],
  perRow.folderMembers(null, 0)[0],
  perRow.proposalMetadata(null)[0],
  perRow.publication(null)[0],
  perRow.publicationMetadata(null)[0],
]);
/** The text `ask` sends for the `perRow` text `sql`: named, unless it reads a row with `*`. */
export const perRowText = (sql) =>
  ROW_STAR_READS.has(sql) ? sql : prepared(sql);
export function readModelRepositories(
  tx,
  metadataLimit = null,
  repeatable = false,
  shared = null,
) {
  let headerBytes = 0n,
    immutableBytes = 0n,
    // The header bytes this instance's reads measured, with or without a
    // limit, so a shared `once` entry records what its read cost (below).
    measuredHeaders = 0n;
  const remainingMetadata = () =>
    metadataLimit === null
      ? null
      : metadataLimit - headerBytes - immutableBytes;
  function reserveMetadata(n, immutable = false) {
    if (!immutable) measuredHeaders += n;
    if (metadataLimit === null) return;
    if (n < 0n || n > remainingMetadata())
      throw new StoreError("read-budget-exceeded");
    if (immutable) immutableBytes += n;
    else headerBytes += n;
  }
  function measured(v) {
    return BigInt(v ?? 0);
  }
  // A `repeatable` instance (one facts load, which writes nothing while it
  // holds it) answers a folder, subject or root author it has already read
  // from `seen`, and charges the bytes that read reserved again, so its
  // budget runs out exactly where re-reading would. Every document,
  // proposal and publication of a load reads its folder and their owners;
  // a Public/Catalog closure would otherwise re-read the same rows hundreds
  // of times (DG-129). A `shared` instance answers from what every load of
  // its read transaction has read: a list page authorizes each item with its
  // own load, and re-reading the same folders, owners and grants for every
  // item made a page of 25 cost about 1,700 queries (production defect
  // 2026-10-12).
  // Every other instance in a read transaction answers from that
  // transaction's shared reads too: it cannot write, and its policy lock
  // holds off every owner, folder and grant change, so a shared answer is
  // what a re-read would return (production 2026-11-03: one MCP call re-read
  // the caller's subject and the same documents' places dozens of times in
  // the instances services take outside a facts load). It charges what the
  // first read measured, so a limited instance runs out where re-reading
  // would. Outside a read transaction it reads every time, as before.
  // DG-337: a write transaction shares its reads too, until it writes
  // (`sharedSeen`).
  let seen = repeatable ? (shared ?? new Map()) : undefined;
  function memo() {
    if (seen !== undefined) return seen;
    seen = null;
    if (typeof tx.write !== "function") return seen;
    try {
      if (!canWrite(tx)) seen = sharedSeen(tx);
      else if (observeWrites(tx)) seen = transactionReads.get(tx);
    } catch {
      // A closed transaction shares nothing, as before.
    }
    return seen;
  }
  // DG-160: a shared instance answers a read a page prefetched from those
  // rows (`prefetchDocuments`); every other read, and every instance outside
  // a read transaction, queries as before. A prefetched answer is keyed by
  // the SQL text and parameters of the read it answers (`keyOf`).
  let prefetched = null;
  if (shared) {
    prefetched = transactionPrefetch.get(tx);
    if (!prefetched)
      transactionPrefetch.set(
        tx,
        (prefetched = { answers: new Map(), values: new Map(), content: 0n }),
      );
  }
  // DG-584: every `perRow` read is one of a few fixed texts, so each is a
  // named prepared statement (`prepared`), except those that read a
  // table's whole row with `*` (`ROW_STAR_READS`).
  function ask([sql, values]) {
    const rows = prefetched?.answers.get(keyOf(sql, values));
    return rows
      ? { rows: rows.map(copyRow) }
      : tx.query(perRowText(sql), values);
  }
  // `catalogs.manifest` and `dependencies.list` of a prefetched revision.
  async function prefetchedOr(method, id, read) {
    const key = keyOf(method, [id]);
    return prefetched?.values.has(key)
      ? copyData(prefetched.values.get(key))
      : read(id);
  }
  // A catalog descriptor is written only in its document's creation
  // transaction and never changes (migration 003), so a repeatable instance
  // reads it once however many revisions or pins name the document.
  function descriptor(documentId) {
    return once(`cd:${documentId}`, async () =>
      row((await ask(perRow.descriptor(documentId))).rows[0]),
    );
  }
  // A document's owner and folder change only under the policy lock, so a
  // repeatable instance reads them once: a closure pins the same catalog
  // file for every entry it uses (production 2026-11-03: 13 entries of one
  // file read its owner and folder 44 times in one call).
  function rootPlace(documentId) {
    return once(`rp:${documentId}`, async () =>
      row((await ask(perRow.rootPlace(documentId))).rows[0]),
    );
  }
  async function once(key, read) {
    const shared = memo();
    if (!shared) return read();
    const hit = shared.get(key);
    if (hit) {
      reserveMetadata(hit.bytes);
      return copyData(hit.value);
    }
    const before = measuredHeaders,
      at = generation(tx);
    const value = await read();
    // A write of this transaction while it read leaves it unshared.
    if (generation(tx) === at)
      shared.set(key, {
        bytes: measuredHeaders - before,
        value: copyData(value),
      });
    return value;
  }

  function subject(id, tenantId) {
    return once(`s:${tenantId}:${id}`, () => readSubject(id, tenantId));
  }
  async function readSubject(id, tenantId) {
    const s = await sizedRow(perRow.subject(id));
    if (s.tenantId !== tenantId.toLowerCase()) inconsistent();
    return s;
  }
  /**
   * DG-337: the row of a `sized` read, its measured bytes charged first
   * (past the read's limit, `$2`, refused before any column is decoded); no
   * row, or none within its conditions, is `not-found`.
   */
  async function sizedRow(read) {
    return sizedResult((await ask(read)).rows[0], read[1][1]);
  }
  // A publication's display metadata with its reviewed summary (see
  // `readPublication`): `$2` is the remaining metadata budget when that is
  // below SIDECAR_BYTES, so nothing past the budget is materialized. Under a
  // budget, that bound is reserved before the statement is sent, so every
  // byte PostgreSQL may materialize is already charged; once the row is
  // back, the reservation is settled to the exact measured bytes (or the
  // read is refused). A statement that fails keeps the bound charged.
  async function joinedMetadata(id) {
    const read = perRow.publicationMetadata(id),
      hit = prefetched?.answers.get(keyOf(...read));
    if (hit) return sizedResult(copyRow(hit[0] ?? {}), SIDECAR_BYTES);
    const rest = remainingMetadata(),
      limit =
        rest === null || rest >= BigInt(SIDECAR_BYTES)
          ? BigInt(SIDECAR_BYTES)
          : rest < 0n
            ? 0n
            : rest;
    const bound = rest === null ? 0n : limit;
    headerBytes += bound;
    const row = (await tx.query(read[0], [id, limit.toString()])).rows[0];
    headerBytes -= bound;
    return sizedResult(row, SIDECAR_BYTES);
  }
  function sizedResult(r, max) {
    const bytes = measured(r?.batch_bytes);
    if (bytes > BigInt(max)) throw new StoreError("read-budget-exceeded");
    reserveMetadata(bytes);
    // `batch_found`, not a column of the row: a display metadata row has no
    // `id` (its key is its proposal's or publication's).
    return requireRow(
      r?.batch_found === true ? withoutBatchColumns(r) : undefined,
    );
  }
  async function size(table, id, max = DOCUMENT_ROW_BYTES) {
    const n = (await ask(perRow.size(table, id))).rows[0];
    const bytes = measured(n?.bytes);
    if (bytes > BigInt(max)) throw new StoreError("read-budget-exceeded");
    reserveMetadata(bytes);
    return bytes;
  }
  // A document's owner and folder change only under the policy lock, and its
  // kind never, so a shared read stays valid for the whole read transaction.
  function placement(documentId) {
    return once(`p:${documentId}`, async () =>
      requireRow((await ask(perRow.placement(documentId))).rows[0]),
    );
  }
  function root(tenantId, documentId) {
    uuid(documentId);
    return once(`r:${tenantId}:${documentId}`, () =>
      readRoot(tenantId, documentId),
    );
  }
  async function readRoot(tenantId, documentId) {
    const owning = await rootPlace(documentId);
    if (!owning) inconsistent();
    await subject(owning.ownerId, tenantId);
    await folder(tenantId, owning.folderId);
    const rs = (await ask(perRow.rootAuthor(documentId))).rows;
    if (rs.length !== 1) inconsistent();
    await subject(rs[0].actor_id, tenantId);
    return rs[0].actor_id;
  }
  async function folder(tenantId, id, maxMembers = 1000) {
    uuid(id);
    integer(maxMembers, 10000);
    // DG-337: in a read transaction with a tree (`prefetchTree`,
    // `accessTree`), a folder not read yet is read together with the
    // ancestry its walk reads next (`walk`: up to the restricted boundary),
    // as one set (`seedFolders`), so a document's folder and its parents
    // cost one folders and one members statement, not two each.
    await seedAncestry(tenantId, id);
    // A read that succeeded read every member, so a later, smaller limit is
    // checked against the same members.
    const f = await once(`f:${tenantId}:${id}`, () =>
      readFolder(tenantId, id, maxMembers),
    );
    if (f.owners.length + f.grants.length > maxMembers)
      throw new StoreError("read-budget-exceeded");
    return f;
  }
  // DG-337: the folder `id` and its ancestry as the transaction's tree has
  // it (the rows `walk` would read, at its deepest bound), entered as one
  // set when two or more of them are not read yet; nothing without a tree
  // or for a folder not in it (its own read then answers, as before).
  // `people` are read in the same statement (`seedFolders`).
  async function seedAncestry(tenantId, id, people = []) {
    // Deliberate in a write transaction too, when `prefetchTree` built the
    // tree in this same transaction: its rows are this transaction's own,
    // fresh, and a write or lock drops the tree and the memo (`dropShared`).
    const tree = transactionTrees.get(tx);
    if (!tree) return;
    const shared = memo();
    if (!shared || shared.has(`f:${tenantId}:${id}`)) return;
    const rows = treeWalk(tree, id, 257, 258, (n) =>
      n.access_mode !== "restricted" ? n.parent_id : null,
    );
    if (rows)
      await seedFolders(
        tenantId,
        rows.map((r) => r.id),
        people,
      );
  }
  async function readFolder(tenantId, id, maxMembers) {
    const f = await sizedRow(perRow.folder(id));
    // DG-337: every grant row comes with the members, measured in the same
    // statement (one statement where each grant took two).
    const members = (await tx.query(...perRow.folderMembers(id, maxMembers)))
      .rows;
    if (members.length > maxMembers)
      throw new StoreError("read-budget-exceeded");
    f.owners = [];
    f.grants = [];
    for (const m of members) {
      if (m.batch_member === "owner")
        f.owners.push(await subject(m.batch_member_id, tenantId));
      else {
        const g = sizedResult(m, SIDECAR_BYTES);
        if (g.tenantId !== tenantId.toLowerCase()) inconsistent();
        f.grants.push(g);
      }
    }
    if (!f.owners.length) inconsistent();
    f.owners.sort((a, b) => a.id.localeCompare(b.id));
    f.grants.sort((a, b) => a.id.localeCompare(b.id));
    f.ownerIds = f.owners.map((s) => s.id);
    return f;
  }
  async function document(tenantId, id, deleted = false) {
    uuid(id);
    const d = await sizedRow(perRow.document(id, deleted));
    // DG-337: the folder and its ancestry, read with the document's owner
    // in one statement (it only prefetches; the reads below still decide).
    await seedAncestry(tenantId, d.folderId, [d.ownerId]);
    d.owner = await subject(d.ownerId, tenantId);
    d.authorId = await root(tenantId, id);
    d.author = await subject(d.authorId, tenantId);
    await folder(tenantId, d.folderId);
    d.lineage = d.sourceDocumentId
      ? {
          sourceDocumentId: d.sourceDocumentId,
          sourcePublicationId: d.sourcePublicationId,
          sourceRevisionId: d.sourceRevisionId,
        }
      : null;
    delete d.sourceDocumentId;
    delete d.sourcePublicationId;
    delete d.sourceRevisionId;
    d.catalogSource = await descriptor(id);
    d.assetGrants = await assetGrants(tenantId, id);
    return d;
  }
  /**
   * DG-301: the document's own grants (single-asset sharing), sorted by id,
   * at most 1,000 (more fails the read). Each row is charged to the
   * metadata budget; a row of another tenant is inconsistent. A page's
   * grants come from one prefetch query; a database older than the grants
   * (migration 065, the upgrade suites) has none.
   */
  function assetGrants(tenantId, documentId) {
    return once(`ag:${tenantId}:${documentId}`, async () => {
      const read = perRow.assetGrants(documentId);
      if (
        !prefetched?.answers.has(keyOf(...read)) &&
        !(await historySchema(tx)).assetGrants
      )
        return [];
      const rows = (await ask(read)).rows.map(row);
      if (rows.length > 1000) throw new StoreError("read-budget-exceeded");
      reserveMetadata(BigInt(rows.length) * 160n);
      return rows.map((g) => {
        if (g.tenantId !== tenantId.toLowerCase()) inconsistent();
        return {
          id: g.id,
          role: g.role,
          tenantId: g.tenantId,
          principalType: g.principalType,
          objectId: g.objectId,
        };
      });
    });
  }
  // A decided proposal never changes again (guard_proposal_snapshot,
  // migration 037), so the loads of one read transaction share one read of
  // it, charged as `once` charges; a submitted one is read every time.
  async function proposal(tenantId, id) {
    uuid(id);
    const shared = memo(),
      key = `q:${tenantId}:${id}`,
      hit = shared?.get(key);
    if (hit) {
      reserveMetadata(hit.bytes);
      return copyData(hit.value);
    }
    const before = measuredHeaders,
      at = generation(tx);
    const p = await readProposal(tenantId, id);
    if (shared && p.status !== "submitted" && generation(tx) === at)
      shared.set(key, {
        bytes: measuredHeaders - before,
        value: copyData(p),
      });
    return p;
  }
  async function readProposal(tenantId, id) {
    // See PROPOSAL_SELECT for the columns read through the row's JSON.
    const p = await sizedRow(perRow.proposal(id));
    const m = await sizedRow(perRow.proposalMetadata(id));
    if (m.tenantId !== tenantId.toLowerCase()) inconsistent();
    p.author = await subject(p.authorId, tenantId);
    p.decisionActor = p.decisionActorId
      ? await subject(p.decisionActorId, tenantId)
      : null;
    // A folder proposal (DG-128) has a target folder instead of a target
    // document and, once approved, the document its approval created. An
    // empty folder may since have been deleted; the proposal keeps its id.
    if (p.targetFolderId && (await folderExists(p.targetFolderId)))
      await folder(tenantId, p.targetFolderId);
    for (const did of p.targetDocumentId
      ? [p.targetDocumentId, p.submittedDocumentId]
      : [p.submittedDocumentId, p.createdDocumentId].filter(Boolean)) {
      const d = await placement(did);
      await subject(d.ownerId, tenantId);
      await folder(tenantId, d.folderId);
      if (d.kind !== m.submittedKind) inconsistent();
    }
    p.displayMetadata = display(m);
    delete p.comment;
    // DG-547: the folders of the members a theme package proposal changes (its submit's member
    // snapshot), which decide who reviews it (policy.mjs `reviewer`). No other kind has any.
    // DG-548: a design it publishes for the first time counts as in the Design section it will be
    // published into; without that section it stays in its author's folder, which no one reviews.
    // DG-611: except a design system in a folder, proposed to itself (`in_place`: the package's
    // root is no curated root, as review-services.mjs `folderSystemPlace` decides): its new
    // designs are published where they lie, so they count in their own folders.
    if (m.submittedKind === "design-package") {
      const rows = (
        await tx.query(
          "WITH RECURSIVE up AS (SELECT f.id,f.parent_id,f.slot,0 AS depth FROM proposals p JOIN documents t ON t.id=p.target_document_id AND t.id=p.submitted_document_id JOIN folders f ON f.id=t.folder_id WHERE p.id=$1 UNION ALL SELECT f.id,f.parent_id,f.slot,up.depth+1 FROM folders f JOIN up ON f.id=up.parent_id WHERE up.depth<256), in_place AS (SELECT EXISTS(SELECT 1 FROM up WHERE up.parent_id IS NULL AND (up.slot IS NULL OR up.slot<>ALL($3::text[]))) AS yes) SELECT DISTINCT COALESCE(s.id,d.folder_id) AS folder_id FROM design_package_proposal_members m JOIN documents d ON d.id=m.member_document_id CROSS JOIN in_place LEFT JOIN folders s ON m.expected_publication_id IS NULL AND NOT in_place.yes AND s.deleted_at IS NULL AND s.slot=CASE d.kind WHEN 'theme' THEN 'design-themes' WHEN 'story-template' THEN 'design-stories' WHEN 'document-design' THEN 'design-documents' END WHERE m.proposal_id=$1 ORDER BY 1 LIMIT $2",
          [
            id,
            MAX_PACKAGE_FOLDERS + 1,
            [PUBLIC_ROOT_SLOT, CATALOG_ROOT_SLOT, DESIGN_ROOT_SLOT],
          ],
        )
      ).rows;
      if (rows.length > MAX_PACKAGE_FOLDERS)
        throw new StoreError("read-budget-exceeded");
      reserveMetadata(BigInt(rows.length) * 40n);
      p.memberFolderIds = rows.map((r) => r.folder_id);
    }
    return p;
  }
  async function revisionLink({ tenantId, id, revisionId }) {
    const l = (await ask(perRow.revisionLink(revisionId, id))).rows[0];
    if (!l) throw new StoreError("not-found");
    reserveMetadata(measured(l.bytes));
    await subject(l.actor_id, tenantId);
    await subject(l.owner_id, tenantId);
    return {
      revisionId: l.revision_id,
      documentId: l.document_id,
      actorId: l.actor_id,
      ownerId: l.owner_id,
    };
  }
  // A folder named by a proposal; a prefetched tree (`prefetchTree`) of
  // the read transaction answers without a query.
  async function folderExists(id) {
    const tree = transactionTrees.get(tx);
    if (tree) return tree.has(id);
    return (await ask(perRow.folderExists(id))).rows.length > 0;
  }
  // Publications, their display metadata and the reviewed proposal's display
  // metadata are immutable (migrations 001 and 004), so a read transaction
  // shares one read of each.
  function publication(tenantId, id) {
    uuid(id);
    return once(`pub:${tenantId}:${id}`, () => readPublication(tenantId, id));
  }
  async function readPublication(tenantId, id) {
    const p = await sizedRow(perRow.publication(id));
    // The joined payload is measured by the statement that reads it, which
    // materializes the sidecar and reviewed summary only within what is left
    // of the metadata budget (`$2`, at most SIDECAR_BYTES): one byte past
    // it, PostgreSQL returns the size alone and the read is refused before
    // anything is decoded; within it, exactly those bytes are charged. A
    // prefetched answer (measured against SIDECAR_BYTES) is charged the
    // same. Its later proposal read is a separate read.
    const m = await joinedMetadata(id);
    if (
      m.tenantId !== tenantId.toLowerCase() ||
      m.sourceReviewedProposalId !== p.proposalId
    )
      inconsistent();
    p.author = await subject(p.authorId, tenantId);
    p.approver = await subject(p.approverId, tenantId);
    await proposal(tenantId, p.proposalId);
    p.displayMetadata = display(m, true);
    return p;
  }
  /**
   * `prepare(ids)` runs before the selected candidates are validated (the
   * documents prefetch). With `sliced`, a first page (`after` null) is
   * answered by the first `limit + 1` rows of a prefetched answer of the same
   * query with a larger limit: both are ordered by id.
   *
   * DG-477: with `v.order` "title" (a table of `TITLE_ORDER`), `v.after` is
   * a title position (`titlePosition`) and the candidates come by title key,
   * then id; the answer then carries `positions`, each candidate's own
   * position, and `nextPosition` is the last selected one's.
   */
  async function candidates(
    table,
    v,
    filters,
    validate,
    active = "",
    { prepare, sliced = false } = {},
  ) {
    uuid(v.tenantId);
    integer(v.limit, 100);
    const byTitle = v.order === "title";
    if (byTitle && !Object.hasOwn(TITLE_ORDER, table)) bad();
    if (v.order !== undefined && !byTitle && v.order !== "id") bad();
    if (v.after !== null) (byTitle ? titlePosition : uuid)(v.after);
    const query = perRow.candidates(table, v, filters, active);
    const answered =
      sliced && v.after === null
        ? prefetched?.answers.get(anyLimitKey(query))
        : undefined;
    const rs = answered
      ? answered.slice(0, v.limit + 1).map(copyRow)
      : // DG-601: a listing's page reuses its plan (`perRowText`).
        (await tx.query(perRowText(query[0]), query[1])).rows;
    const exhausted = rs.length <= v.limit,
      selected = rs.slice(0, v.limit);
    if (prepare) await prepare(selected.map((r) => r.id));
    const items = [];
    for (const r of selected) items.push(await validate(v.tenantId, r.id));
    if (!byTitle)
      return {
        items,
        nextPosition: exhausted ? null : selected.at(-1).id,
        exhausted,
      };
    const positions = selected.map((r) => ({ title: r.sort_title, id: r.id }));
    return {
      items,
      positions,
      nextPosition: exhausted ? null : positions.at(-1),
      exhausted,
    };
  }
  // A scan's `prefetch: {budget}` option, validated (a shared instance
  // only), as the six read counters; null without one. With `allowSets`,
  // also `{budget, sets: true}` (DG-331, listCandidates) and (DG-337)
  // `{budget, sets: true, page: true}`.
  function prefetchOption(p, allowSets = false) {
    if (p === undefined) return null;
    if (
      !prefetched ||
      !p ||
      Object.getPrototypeOf(p) !== Object.prototype ||
      !(
        Object.keys(p).join() === "budget" ||
        (allowSets &&
          Object.keys(p).join() === "budget,sets" &&
          p.sets === true) ||
        (allowSets &&
          Object.keys(p).join() === "budget,sets,page" &&
          p.sets === true &&
          p.page === true)
      ) ||
      !p.budget ||
      Object.getPrototypeOf(p.budget) !== Object.prototype ||
      Object.keys(p.budget).length !== counters.length ||
      counters.some((k) => !Object.hasOwn(p.budget, k))
    )
      bad();
    return Object.fromEntries(counters.map((k) => [k, allowance(p.budget[k])]));
  }
  // A candidate filter's folder IDs: an array of UUIDs, at most 100,000.
  function folderList(ids) {
    if (!Array.isArray(ids) || ids.length > 100000) bad();
    ids.forEach(uuid);
  }
  /**
   * DG-245: a library page's batched reads. A publication's load reads its
   * document and the document holding its revision, that revision (the
   * published one, not the head) and the publication's proposal chain.
   */
  async function prefetchLibrary(tenantId, ids, budget) {
    const rows = new Map(
      (
        await tx.query(
          "SELECT id,document_id,revision_document_id,revision_id FROM publications WHERE id=ANY($1::uuid[])",
          [ids],
        )
      ).rows.map((r) => [r.id, r]),
    );
    const documents = [],
      revisionOf = new Map();
    for (const id of ids) {
      const r = rows.get(id);
      if (!r) continue;
      for (const d of [r.document_id, r.revision_document_id])
        if (!documents.includes(d)) documents.push(d);
      if (!revisionOf.has(r.revision_document_id))
        revisionOf.set(r.revision_document_id, r.revision_id);
    }
    const more = await prefetchDocuments(documents, budget, revisionOf);
    await prefetchPublications(tenantId, [...ids, ...more]);
  }
  /**
   * DG-160: reads, in a fixed number of batched queries, the rows that
   * validating these document candidates and loading each one's head
   * revision facts would otherwise read one query at a time (a page of 100
   * shared documents sent about 2,000 queries). Each batch returns the same
   * columns as the read it answers, under that read's key. Folders, grants
   * and people are not prefetched here: the shared reads of the transaction
   * answer them under its policy lock (and `prefetchTree` enters them all).
   * With `revisionOf` (document to revision), the revision measured and
   * fetched is that one instead of the head. Returns the IDs of the
   * publications the loads will read (each fresh document's current one and
   * the authorities found), for `prefetchPublications`. A read nothing here answers
   * (a vanished or changed row and every fact of its candidate, a revision
   * past the budget or the content allowance, a later page of authorities)
   * queries as before.
   *
   * Sizes come first, measured in PostgreSQL. A document row or a revision's
   * content is fetched only for a candidate whose document row and head
   * revision measures fit `budget` (the scan's remaining read budget) after
   * those of the candidates before it, and only while everything the scan
   * call has fetched stays under PREFETCH_CONTENT_BYTES (`prefetched.content`,
   * kept until `releasePrefetch`, so a scan that fetches candidates again
   * after denials does not start over). Those measures are a lower bound of
   * what a load charges (it also reads its owner, folder and author), so a
   * page may stop before a candidate whose content was fetched; what is
   * fetched stays within the allowance either way.
   *
   * A candidate's facts are answered only together with its document row:
   * one whose row is not prefetched (changed since it was measured, or past
   * the allowance) reads its row and every fact of its head revision one by
   * one, as before, so it never pairs a newer row with older batched facts
   * (a publication the batched authorities did not see).
   *
   * A listing so reflects its documents as of this prefetch: one consistent
   * moment, no later than the one-by-one reads (READ COMMITTED) would see
   * them. Folders, grants and subjects stay live; the policy lock holds off
   * every move, deletion and access change until the transaction ends, and
   * revisions and their child rows never change. The answers last for one
   * scan call (`releasePrefetch`).
   */
  async function prefetchDocuments(ids, budget, revisionOf = null) {
    const answers = new Map(),
      values = new Map(),
      // The publications these candidates' loads read (DG-245).
      publications = [],
      answer = ([sql, params], rows) => answers.set(keyOf(sql, params), rows);
    prefetched.answers = answers;
    prefetched.values = values;
    if (!ids.length) return publications;
    // copy_origins.document_id is its primary key: one row per document.
    const light = new Map();
    for (const r of (
      await tx.query(
        "SELECT d.id,d.owner_id,d.folder_id,d.kind,d.head_revision_id,d.version,d.deleted_at IS NOT NULL AS deleted,octet_length(canonical_catalog_json(to_jsonb(d)))::bigint AS bytes,o.document_id IS NOT NULL AS copied,o.source_document_id,o.source_publication_id,o.source_revision_id FROM documents d LEFT JOIN copy_origins o ON o.document_id=d.id WHERE d.id=ANY($1::uuid[])",
        [ids],
      )
    ).rows)
      light.set(r.id, r);
    const known = ids.filter((id) => light.has(id));
    if (!known.length) return publications;
    // Validating the page reserves each document row in page order and
    // stops at the first one past its size limit or the metadata budget.
    let metadata = budget.metadataBytes,
      stopped = false;
    const rowIds = [];
    for (const id of known) {
      const bytes = BigInt(light.get(id).bytes);
      if (stopped || bytes > BigInt(DOCUMENT_ROW_BYTES) || bytes > metadata) {
        stopped = true;
        continue;
      }
      metadata -= bytes;
      if (prefetched.content + bytes > PREFETCH_CONTENT_BYTES) continue;
      prefetched.content += bytes;
      rowIds.push(id);
    }
    // A row changed since it was measured is left to its own read, size
    // included: a size from here with a newer row would make that read miss
    // its own row (owner, folder, deletion and kind cannot change under the
    // policy lock; title, head and publication can).
    // The page's ids also restrict the documents scan itself: joined on id
    // and size alone, PostgreSQL may hash every row of the documents table
    // (all tenants) on both keys, measuring each row's size (2,000 rows:
    // about 90 ms, where the page's 50 take 3 ms).
    const fresh = new Set();
    if (rowIds.length)
      for (const r of (
        await tx.query(
          `SELECT ${DOCUMENT_SELECT} JOIN unnest($1::uuid[],$2::bigint[]) AS p(id,bytes) ON p.id=d.id AND octet_length(canonical_catalog_json(to_jsonb(d)))=p.bytes WHERE d.id=ANY($1::uuid[])`,
          [rowIds, rowIds.map((id) => light.get(id).bytes)],
        )
      ).rows) {
        const l = light.get(r.id);
        if (
          String(r.version) !== String(l.version) ||
          r.head_revision_id !== l.head_revision_id ||
          (r.deleted_at !== null) !== l.deleted
        )
          continue;
        fresh.add(r.id);
        if (r.publication_id) publications.push(r.publication_id);
        // The fused read (`sized`): its size, and the row only where the
        // deletion matches.
        for (const deleted of [false, true])
          answer(perRow.document(r.id, deleted), [
            l.deleted === deleted
              ? { batch_bytes: l.bytes, batch_found: true, ...r }
              : { batch_bytes: l.bytes },
          ]);
      }
    // Only candidates with a prefetched row (`fresh`) are answered from here.
    const page = known.filter((id) => fresh.has(id));
    for (const id of page) {
      const r = light.get(id);
      answer(perRow.placement(id), [
        { owner_id: r.owner_id, folder_id: r.folder_id, kind: r.kind },
      ]);
      answer(perRow.rootPlace(id), [
        { owner_id: r.owner_id, folder_id: r.folder_id },
      ]);
      answer(
        perRow.origin(id),
        r.copied
          ? [
              {
                source_document_id: r.source_document_id,
                source_publication_id: r.source_publication_id,
                source_revision_id: r.source_revision_id,
              },
            ]
          : [],
      );
      answer(perRow.descriptor(id), []);
      answer(perRow.rootAuthor(id), []);
      answer(perRow.assetGrants(id), []);
    }
    if (page.length) {
      for (const r of (
        await tx.query(
          `SELECT document_id AS batch_document,${DESCRIPTOR_COLUMNS} FROM catalog_source_descriptors WHERE document_id=ANY($1::uuid[])`,
          [page],
        )
      ).rows)
        answers
          .get(keyOf(...perRow.descriptor(r.batch_document)))
          .push(withoutBatchColumns(r));
      for (const r of (
        await tx.query(
          "SELECT batch_document,actor_id FROM (SELECT document_id AS batch_document,actor_id,row_number() OVER (PARTITION BY document_id ORDER BY id) AS batch_n FROM revisions WHERE document_id=ANY($1::uuid[]) AND parent_revision_id IS NULL) s WHERE batch_n<=2 ORDER BY batch_document,batch_n",
          [page],
        )
      ).rows)
        answers
          .get(keyOf(...perRow.rootAuthor(r.batch_document)))
          .push(withoutBatchColumns(r));
      // DG-301: every page document's own grants, up to the 1,001 its
      // one-by-one read would see; none on a database without them.
      if ((await historySchema(tx)).assetGrants)
        for (const r of (
          await tx.query(
            "SELECT batch_document,id,tenant_id,principal_type,object_id,role FROM (SELECT document_id AS batch_document,id,tenant_id,principal_type,object_id,role,row_number() OVER (PARTITION BY document_id ORDER BY id) AS batch_n FROM asset_grants WHERE document_id=ANY($1::uuid[])) s WHERE batch_n<=1001 ORDER BY batch_document,batch_n",
            [page],
          )
        ).rows)
          answers
            .get(keyOf(...perRow.assetGrants(r.batch_document)))
            .push(withoutBatchColumns(r));
    }
    // A page whose validation stops loads no candidate's facts.
    if (stopped) return publications;
    // Every candidate's head revision (or, with `revisionOf`, the revision
    // its load reads: a library page reads published revisions, DG-245) is
    // measured, so the budget walk below follows the page in order; only
    // fresh ones are answered or fetched.
    const pairs = known
      .filter((id) => !light.get(id).deleted)
      .map((id) => [
        id,
        revisionOf ? revisionOf.get(id) : light.get(id).head_revision_id,
      ])
      .filter(([, rev]) => rev);
    if (!pairs.length) return publications;
    const documentMetadata = new Map();
    const freshPairs = pairs.filter(([doc]) => fresh.has(doc));
    if (freshPairs.length) {
      for (const r of (
        await tx.query(
          "SELECT batch_document,batch_revision,id FROM (SELECT document_id AS batch_document,revision_id AS batch_revision,id,row_number() OVER (PARTITION BY document_id,revision_id ORDER BY id) AS batch_n FROM publications WHERE (document_id,revision_document_id,revision_id) IN (SELECT doc,doc,rev FROM unnest($1::uuid[],$2::uuid[]) AS p(doc,rev))) s WHERE batch_n<=101 ORDER BY batch_document,batch_revision,id",
          [freshPairs.map((p) => p[0]), freshPairs.map((p) => p[1])],
        )
      ).rows) {
        const key = authorityKey(r.batch_document, r.batch_revision);
        answers.set(key, [...(answers.get(key) ?? []), withoutBatchColumns(r)]);
        publications.push(r.id);
      }
      for (const [doc, rev] of freshPairs)
        if (!answers.has(authorityKey(doc, rev)))
          answers.set(authorityKey(doc, rev), []);
    }
    // DG-337: each found revision's measures, its child measures and
    // content size (as `perRow.measureChildren` measures them, under the
    // schema's own probe), and its document's metadata size, in one
    // statement (it was three).
    const { overrideBases } = await historySchema(tx);
    const found = new Map(),
      children = new Map();
    for (const r of (
      await tx.query(scanMeasuresSql(overrideBases), [
        pairs.map((p) => p[0]),
        pairs.map((p) => p[1]),
      ])
    ).rows) {
      const doc = r.batch_document,
        rev = r.batch_revision,
        measures = Object.fromEntries(SET_MEASURE_KEYS.map((k) => [k, r[k]])),
        child = Object.fromEntries(SET_CHILD_KEYS.map((k) => [k, r[k]]));
      found.set(rev, r);
      if (!documentMetadata.has(doc)) {
        documentMetadata.set(doc, BigInt(r.batch_document_metadata));
        if (fresh.has(doc))
          answer(perRow.documentMetadata(doc), [
            { bytes: r.batch_document_metadata },
          ]);
      }
      // Children measured otherwise than the revision's own read would
      // measure them are not used: the page stops there (as without them).
      if (r.override_bases === overrideBases)
        children.set(rev, { ...child, batch_content: r.batch_content });
      if (!fresh.has(doc)) continue;
      // The revision exists: its count is one and its ids are itself.
      answer(perRow.revisionCount(doc, rev), [{ n: r.revision_nodes }]);
      answer(perRow.revisionIds(doc, rev), [{ id: rev }]);
      answer(perRow.revisionActor(rev), [{ actor_id: r.batch_actor }]);
      answer(perRow.measure(doc, [rev]), [measures]);
      if (children.has(rev)) {
        answer(perRow.measureChildren([rev], overrideBases), [child]);
        answerRenderPreflight(answer, doc, rev, r, child);
      }
    }
    if (!found.size) return publications;
    // Each load charges at least its head revision's measures (as
    // `measure`) and its document row, and the first one refused ends the
    // page; a candidate that passes may still be refused for what it reads
    // besides. Image bytes are charged per distinct image, so they are only
    // compared, never summed.
    const running = { ...budget, metadataBytes: metadata },
      heavy = [];
    for (const [doc, rev] of pairs) {
      const r = found.get(rev),
        c = children.get(rev);
      if (!r || !c) break;
      const cost = {
        nodes:
          BigInt(r.revision_nodes) +
          BigInt(c.catalog_nodes) +
          BigInt(c.asset_links),
        edges:
          BigInt(c.dependency_edges) +
          BigInt(c.source_edges) +
          BigInt(c.asset_links),
        rawBytes: BigInt(r.raw_bytes),
        catalogMetadataBytes: BigInt(c.catalog_bytes),
        metadataBytes:
          BigInt(r.header_bytes) +
          BigInt(c.child_bytes) +
          documentMetadata.get(doc) +
          BigInt(light.get(doc).bytes),
        assetBytes: BigInt(c.asset_bytes),
      };
      if (passes(cost, running)) break;
      for (const k of counters) if (k !== "assetBytes") running[k] -= cost[k];
      // A candidate read on its own, or past the allowance: this revision
      // is read on its own, the rest still in the batch.
      if (!fresh.has(doc)) continue;
      const bytes = BigInt(c.batch_content);
      if (prefetched.content + bytes > PREFETCH_CONTENT_BYTES) continue;
      prefetched.content += bytes;
      heavy.push(rev);
    }
    if (!heavy.length) return publications;
    await readContent(heavy, answer, values);
    return publications;
  }
  /**
   * DG-337: the content of these revisions in one statement
   * (`CONTENT_SQL`; it was two): each revision's row, its image links,
   * catalog manifest and dependencies,
   * and each linked image's size, row and link, entered through `answer`
   * and `values` under the keys of the one-by-one reads they stand for,
   * with the rows those reads return.
   */
  async function readContent(heavy, answer, values) {
    const by = new Map(CONTENT_KINDS.map((k) => [k.kind, new Map()]));
    for (const k of by.values()) for (const id of heavy) k.set(id, []);
    const rows = (
      await tx.query(CONTENT_SQL, [heavy, String(DOCUMENT_ROW_BYTES)])
    ).rows.sort((a, b) => Number(a.batch_n) - Number(b.batch_n));
    for (const r of rows) by.get(r.batch_kind).get(r.batch_revision)?.push(r);
    for (const id of heavy)
      for (const r of by.get("v").get(id)) {
        const revision = contentRow(r, "v");
        answer(perRow.revision(revision.document_id, revision.id), [revision]);
      }
    for (const id of heavy) {
      answer(
        perRow.revisionAssets(id),
        by
          .get("a")
          .get(id)
          .map((r) => contentRow(r, "a")),
      );
      values.set(
        keyOf("dependencies.list", [id]),
        by
          .get("d")
          .get(id)
          .map((r) => normalizeAuthority(row(contentRow(r, "d")))),
      );
      for (const r of by.get("i").get(id)) {
        const { asset_id, asset_bytes, ...link } = contentRow(r, "i");
        answer(perRow.size("asset_objects", asset_id), [
          { bytes: asset_bytes },
        ]);
        // The image row is there only within its read's limit; past it,
        // `size` refuses before the row is read.
        if (r.id !== null) answer(perRow.asset(asset_id), [contentImage(r)]);
        answer(perRow.revisionLink(id, asset_id), [link]);
      }
    }
    const pick = (kind) =>
      new Map(
        heavy.map((id) => [
          id,
          by
            .get(kind)
            .get(id)
            .map((r) => contentRow(r, kind)),
        ]),
      );
    for (const [id, m] of assembleManifests(
      heavy,
      pick("m"),
      pick("s"),
      pick("c"),
    ))
      values.set(keyOf("catalogs.manifest", [id]), m);
  }
  // DG-245: the people of `rows` (`SUBJECT_SEED_SELECT`'s columns) as the
  // shared entries (`once`) `subject` reads and charges, each person not
  // entered yet; a person that read would refuse (a row past its size limit
  // or display-name cap, another tenant) is left to it. Adds each person's
  // bytes to `known`: an already entered person keeps the bytes it was
  // entered with, the charge every use of that entry makes. Nothing when
  // this transaction wrote since `at` (DG-337: a write of it while they were
  // read leaves them unshared).
  function enterSubjects(tenantId, rows, at, known = new Map()) {
    if (generation(tx) !== at) return known;
    for (const r of rows) {
      const bytes = BigInt(r.batch_bytes);
      if (
        bytes > BigInt(DOCUMENT_ROW_BYTES) ||
        Number(r.batch_name) > 16000 ||
        r.tenant_id !== tenantId.toLowerCase()
      )
        continue;
      const key = `s:${tenantId}:${r.id}`,
        hit = seen.get(key);
      if (!hit) seen.set(key, { bytes, value: row(withoutBatchColumns(r)) });
      known.set(r.id, hit ? hit.bytes : bytes);
    }
    return known;
  }
  /**
   * DG-245: every folder of the tenant with its owners and grants, in one
   * statement (DG-337, `TREE_SQL`; it was three), entered as the shared
   * entries `folder` reads (same value, same bytes charged on every use),
   * and the tree's shape for the ancestry and area walks of this read
   * transaction. A folder that read would refuse
   * (a row past its size limit, a grant past 32 KiB, no owner, another
   * tenant's grant or owner) is not entered: its own read refuses it as
   * before. Null, and nothing entered, past `maxFolders` folders or
   * TREE_MEMBERS owners and grants. Returns the folder IDs in id order.
   */
  async function prefetchTree(tenantId, maxFolders) {
    // DG-337: once per transaction (and tenant and bound) until it writes.
    const done = transactionTreeIds.get(tx),
      key = `${tenantId}:${maxFolders}`;
    if (done?.key === key && done.seen === seen)
      return done.ids && [...done.ids];
    const at = generation(tx);
    const ids = await readTree(tenantId, maxFolders);
    if (generation(tx) === at)
      transactionTreeIds.set(tx, { key, seen, ids: ids && [...ids] });
    return ids;
  }
  async function readTree(tenantId, maxFolders) {
    const at = generation(tx);
    // DG-337: each folder carries its owners (`batch_owners`), and every
    // row the tenant's owner count up to one past TREE_MEMBERS
    // (`batch_owner_count`); the first row carries the grants and the
    // owners' people (`TREE_SQL`).
    const rows = (await tx.query(TREE_SQL, [maxFolders + 1, TREE_MEMBERS + 1]))
      .rows;
    if (rows.length > maxFolders) return null;
    // DG-601: a folder table of other columns than FOLDER_COLUMNS (an
    // older or newer schema) is read folder by folder.
    if (rows.some((r) => r.batch_width !== FOLDER_WIDTH)) return null;
    const ownerCount = rows.length ? Number(rows[0].batch_owner_count) : 0;
    if (!Number.isSafeInteger(ownerCount) || ownerCount < 0) inconsistent();
    if (ownerCount > TREE_MEMBERS) return null;
    const grants = rows.length ? rows[0].batch_grants : [],
      found = rows.length ? rows[0].batch_people : [];
    // A missing list enters nothing (never "no grants", never "no people"):
    // every folder is then read on its own, as without a tree.
    if (!Array.isArray(grants) || !Array.isArray(found)) return null;
    if (ownerCount + grants.length > TREE_MEMBERS) return null;
    for (const r of rows) {
      delete r.batch_grants;
      delete r.batch_people;
      delete r.batch_width;
    }
    const owners = rows.flatMap((r) =>
      (r.batch_owners ?? []).map((id) => ({ folder_id: r.id, subject_id: id })),
    );
    // The bytes of every owner already known, then of those just read.
    const people = new Map();
    for (const { subject_id: id } of owners) {
      const hit = seen.get(`s:${tenantId}:${id}`);
      if (hit) people.set(id, hit.bytes);
    }
    enterSubjects(tenantId, found, at, people);
    const tree = new Map();
    for (const r of rows)
      tree.set(r.id, {
        id: r.id,
        parent_id: r.parent_id,
        access_mode: r.access_mode,
        personal_owner_id: r.personal_owner_id ?? null,
        slot: r.slot ?? null,
      });
    // DG-337: a write of this transaction while it read enters nothing (its
    // folders are then read one by one).
    if (generation(tx) !== at) return null;
    enterFolders(tenantId, rows, owners, grants, people);
    transactionTrees.set(tx, tree);
    return rows.map((r) => r.id);
  }
  /**
   * The shared entries `folder` reads, from batch rows (`batch_bytes` on
   * each folder and grant row) and the people `enterSubjects` entered. A
   * folder its own read would refuse is not entered (see `prefetchTree`).
   */
  function enterFolders(tenantId, rows, owners, grants, people) {
    const members = new Map();
    for (const r of rows) members.set(r.id, { owners: [], grants: [] });
    for (const o of owners) members.get(o.folder_id)?.owners.push(o.subject_id);
    for (const g of grants) members.get(g.folder_id)?.grants.push(g);
    for (const r of rows) {
      const key = `f:${tenantId}:${r.id}`,
        m = members.get(r.id);
      let bytes = BigInt(r.batch_bytes);
      if (
        seen.has(key) ||
        bytes > BigInt(DOCUMENT_ROW_BYTES) ||
        !m.owners.length ||
        m.owners.some((id) => !people.has(id)) ||
        m.grants.some(
          (g) =>
            BigInt(g.batch_bytes) > 32768n ||
            g.tenant_id !== tenantId.toLowerCase(),
        )
      )
        continue;
      const f = row(withoutBatchColumns(r));
      f.owners = m.owners.map((id) => {
        bytes += people.get(id);
        return copyData(seen.get(`s:${tenantId}:${id}`).value);
      });
      f.grants = m.grants.map((g) => {
        bytes += BigInt(g.batch_bytes);
        return row(withoutBatchColumns(g));
      });
      f.owners.sort((a, b) => a.id.localeCompare(b.id));
      f.grants.sort((a, b) => a.id.localeCompare(b.id));
      f.ownerIds = f.owners.map((s) => s.id);
      seen.set(key, { bytes, value: f });
    }
  }
  /**
   * DG-337: the shared entries of these folders (`folder`), read as a set
   * in one statement (`SEED_FOLDERS_SQL`: folders with their owners, their
   * grants and the owners' people) instead of two or more each. `people`
   * are further people read in the same statement (a document's owner),
   * entered as `subject` reads them. A row past its size limit never
   * crosses the driver; that folder, and any other its own read would
   * refuse, is left to its read.
   */
  async function seedFolders(tenantId, ids, people = []) {
    const shared = memo();
    if (!shared) return;
    const wanted = [
      ...new Set(ids.filter((id) => !shared.has(`f:${tenantId}:${id}`))),
    ];
    if (wanted.length < 2) return;
    const at = generation(tx);
    // Each folder with its owners (at most one past the 10,000 members a
    // folder read takes); a folder past its size limit is not returned.
    // The first row carries the grants and the people.
    const rows = (
      await tx.query(SEED_FOLDERS_SQL, [
        wanted,
        String(DOCUMENT_ROW_BYTES),
        String(SIDECAR_BYTES),
        TREE_MEMBERS + 1,
        [...new Set(people)],
      ])
    ).rows;
    // No folder within its limit: nothing to enter. Otherwise the first row
    // carries both lists; a missing one enters nothing (never "no grants").
    if (rows.length === 0) return;
    // DG-602: a folder row of another width than the columns listed (an
    // older or a newer schema): every folder is left to its own read.
    if (rows.some((r) => r.batch_width !== FOLDER_WIDTH)) return;
    const grants = rows[0].batch_grants,
      found = rows[0].batch_people;
    // A grant past its limit has no columns: every folder is then left to
    // its own read, which refuses it; so is every folder past the people
    // the statement reads.
    if (
      !Array.isArray(grants) ||
      !Array.isArray(found) ||
      grants.length > TREE_MEMBERS ||
      found.length > TREE_MEMBERS ||
      grants.some((g) => g.id == null)
    )
      return;
    for (const r of rows) {
      delete r.batch_grants;
      delete r.batch_people;
      delete r.batch_width;
    }
    const owners = rows.flatMap((r) =>
      (r.batch_owners ?? []).map((id) => ({ folder_id: r.id, subject_id: id })),
    );
    // The bytes of every person already known, then of those just read.
    const known = new Map();
    for (const { subject_id: id } of owners) {
      const hit = seen.get(`s:${tenantId}:${id}`);
      if (hit) known.set(id, hit.bytes);
    }
    enterSubjects(tenantId, found, at, known);
    if (generation(tx) !== at) return;
    enterFolders(tenantId, rows, owners, grants, known);
  }
  // DG-337: the rows of `treeSnapshot`, or null past `maxFolders` folders
  // or TREE_MEMBERS owners and grants, in one statement (ACCESS_TREE_SQL).
  async function readAccessTree(tenantId, maxFolders) {
    const r = (
      await tx.query(ACCESS_TREE_SQL, [
        maxFolders + 1,
        TREE_MEMBERS + 1,
        maxFolders,
      ])
    ).rows[0];
    const folders = r?.folders ?? [],
      owners = r?.owners ?? [],
      grants = r?.grants ?? [];
    if (
      !Array.isArray(folders) ||
      !Array.isArray(owners) ||
      !Array.isArray(grants)
    )
      inconsistent();
    if (folders.length > maxFolders) return null;
    if (owners.length + grants.length > TREE_MEMBERS) return null;
    return treeSnapshot(tenantId, { folders, owners, grants });
  }
  /**
   * DG-245: the publications these loads read, the earlier publications
   * their proposals expected (as far as PUBLICATION_CHAIN steps), their
   * proposals, display metadata and people, in a fixed number of queries,
   * under the keys of the one-by-one reads they answer. All of them are
   * immutable once approved; a row missing here is read on its own.
   */
  async function prefetchPublications(tenantId, ids) {
    if (!prefetched || !ids.length) return;
    // DG-337: every answer is collected here and entered only if this
    // transaction did not write while it was read.
    const at = generation(tx),
      answers = new Map(),
      answer = ([sql, params], rows) => answers.set(keyOf(sql, params), rows),
      people = [];
    for (const r of (
      await tx.query(PUBLICATION_SET_SQL, [
        [...new Set(ids)],
        PUBLICATION_CHAIN,
        PREFETCH_PUBLICATIONS,
      ])
    ).rows) {
      if (r.batch_kind === "p") {
        if (r.batch_width !== PUBLICATION_COLUMNS.length) continue;
        answer(perRow.publication(r.id), [
          sizedAnswer(
            { ...withoutBatchColumns(r), batch_bytes: r.batch_bytes },
            DOCUMENT_ROW_BYTES,
          ),
        ]);
      } else if (r.batch_kind === "m") {
        // A row whose table holds other columns than those read here is
        // left to its own read (`batch_width`).
        if (r.batch_width !== PUBLICATION_METADATA_WIDTH) continue;
        const m = setRow(r, "m", PUBLICATION_METADATA_SET_COLUMNS);
        answer(perRow.publicationMetadata(m.publication_id), [
          sizedAnswer({ ...m, batch_bytes: r.batch_bytes }, SIDECAR_BYTES),
        ]);
      } else if (r.batch_kind === "r") {
        if (r.batch_width !== PROPOSAL_METADATA_WIDTH) continue;
        const m = setRow(r, "r", PROPOSAL_METADATA_SET_COLUMNS);
        answer(perRow.proposalMetadata(m.proposal_id), [
          sizedAnswer({ ...m, batch_bytes: r.batch_bytes }, SIDECAR_BYTES),
        ]);
      } else if (r.batch_kind === "q") {
        const q = setRow(r, "q", PROPOSAL_SET_COLUMNS);
        answer(perRow.proposal(q.id), [
          sizedAnswer({ ...q, batch_bytes: r.batch_bytes }, DOCUMENT_ROW_BYTES),
        ]);
      } else
        people.push({
          ...setRow(r, "s", SUBJECT_SET_COLUMNS),
          batch_bytes: r.batch_bytes,
        });
    }
    if (generation(tx) !== at) return;
    for (const [k, v] of answers) prefetched.answers.set(k, v);
    enterSubjects(tenantId, people, at);
  }
  /**
   * DG-337: reads, in a fixed number of set statements whatever the count,
   * the rows the facts loads of these documents read one statement at a
   * time: each document's row, place, copy origin, catalog descriptor, root
   * authors, own grants and metadata size; and for its head revision and
   * every revision that head pins, directly or through other pins (the
   * revision closure, one recursive statement), the revision's measures,
   * child measures, row, catalog manifest, dependencies, image links and
   * exact-revision authorities; then the publications they name
   * (`prefetchPublications`). Every answer is keyed by the SQL text and
   * parameters of the one-by-one read it stands for (`keyOf`) and holds the
   * rows that read returns, so a load answered from here reads, charges and
   * refuses exactly as it would without it.
   *
   * Unlike a scan's prefetch, each document's load has a budget of its own
   * (`budget`, the six read counters of one load): a revision whose own
   * measures pass it has its content fetched, one past it is left to its
   * own read (which refuses it). What is fetched stays within the content
   * allowance of the transaction's prefetch (PREFETCH_CONTENT_BYTES, until
   * `releasePrefetch`); a document row past its size limit or the
   * allowance, a vanished document and every fact of a document whose row
   * is not answered are read one by one, as before. Answers already
   * prefetched (a page's) are kept; nothing is entered when the
   * transaction writes while this reads.
   *
   * With `page` (a scan page, DG-337), `budget` is the page's: the content
   * walk follows `ids` in order over their head revisions, reserving each
   * document row first and then charging each head's measures together, as
   * `prefetchDocuments` does, and ends at the first document whose row is
   * not answered or whose head does not fit; a revision the head pins is
   * measured but its content is left to its own read.
   */
  async function prefetchSet(tenantId, ids, budget, { page = false } = {}) {
    // Only where this transaction shares its reads (a read transaction,
    // or a write transaction whose writes are seen): a write drops every
    // answer entered here (`dropShared`).
    if (!prefetched || !ids.length || !transactionReads.has(tx)) return;
    const at = generation(tx),
      answers = new Map(),
      values = new Map(),
      answer = ([sql, params], rows) => answers.set(keyOf(sql, params), rows),
      known = (read) => prefetched.answers.has(keyOf(...read));
    const wanted = [...new Set(ids)].filter(
      (id) => !known(perRow.document(id, false)),
    );
    if (!wanted.length) return;
    const { assetGrants: grants, overrideBases } = await historySchema(tx);
    let allowance = PREFETCH_CONTENT_BYTES - prefetched.content;
    if (allowance <= 0n) return;
    const rows = (
      await tx.query(setSql(grants, overrideBases), [
        wanted,
        SET_PAIRS,
        String(DOCUMENT_ROW_BYTES),
        allowance.toString(),
      ])
    ).rows;
    // The documents whose row is answered, and their row's bytes; with
    // `page`, each one's row bytes, metadata bytes and head revision.
    const answered = new Map(),
      heads = new Map(),
      publications = [];
    for (const r of rows) {
      if (r.batch_first !== true || r.batch_found !== true) continue;
      const bytes = BigInt(r.batch_bytes);
      allowance -= bytes;
      const doc = Object.fromEntries(SET_DOCUMENT_KEYS.map((k) => [k, r[k]]));
      // A load charges at least the row and the document's metadata.
      answered.set(r.batch_document, bytes + BigInt(r.batch_metadata));
      heads.set(r.batch_document, {
        rev: r.head_revision_id,
        row: bytes,
        metadata: BigInt(r.batch_metadata),
      });
      const id = r.batch_document,
        deleted = r.deleted_at !== null;
      for (const d of [false, true])
        answer(perRow.document(id, d), [
          d === deleted
            ? { batch_bytes: r.batch_bytes, batch_found: true, ...doc }
            : { batch_bytes: r.batch_bytes },
        ]);
      answer(perRow.placement(id), [
        { owner_id: r.owner_id, folder_id: r.folder_id, kind: r.kind },
      ]);
      answer(perRow.rootPlace(id), [
        { owner_id: r.owner_id, folder_id: r.folder_id },
      ]);
      answer(
        perRow.origin(id),
        r.batch_copied
          ? [
              {
                source_document_id: r.source_document_id,
                source_publication_id: r.source_publication_id,
                source_revision_id: r.source_revision_id,
              },
            ]
          : [],
      );
      answer(
        perRow.descriptor(id),
        inColumns(r.batch_descriptors, DESCRIPTOR_COLUMNS),
      );
      answer(
        perRow.rootAuthor(id),
        r.batch_root_authors.map((a) => ({ actor_id: a })),
      );
      if (grants) answer(perRow.assetGrants(id), r.batch_grants);
      answer(perRow.documentMetadata(id), [{ bytes: r.batch_metadata }]);
      if (r.publication_id) publications.push(r.publication_id);
    }
    // Each answered document's revisions of the closure that exist.
    const found = [];
    for (const r of rows) {
      if (!answered.has(r.batch_document) || r.batch_revision === null)
        continue;
      const doc = r.batch_document,
        rev = r.batch_revision;
      // `authorityKey` is already a key (any limit answers the first page).
      answers.set(
        authorityKey(doc, rev),
        r.batch_authority.map((id) => ({ id })),
      );
      publications.push(...r.batch_authority);
      if (r.revision_nodes !== "1") continue;
      const measures = Object.fromEntries(
        SET_MEASURE_KEYS.map((k) => [k, r[k]]),
      );
      answer(perRow.revisionCount(doc, rev), [{ n: r.revision_nodes }]);
      answer(perRow.revisionIds(doc, rev), [{ id: rev }]);
      answer(perRow.revisionActor(rev), [{ actor_id: r.batch_actor }]);
      answer(perRow.measure(doc, [rev]), [measures]);
      found.push({ doc, rev, r });
    }
    const heavy = [];
    if (found.length) {
      // Each revision's child measures came with it (`setSql`), measured
      // as the schema's own probe (`override_bases`) says they are read.
      const children = new Map();
      for (const { doc, rev, r } of found) {
        if (children.has(rev) || r.override_bases !== overrideBases) continue;
        const c = Object.fromEntries(SET_CHILD_KEYS.map((k) => [k, r[k]]));
        children.set(rev, { ...c, batch_content: r.batch_content });
        answer(perRow.measureChildren([rev], overrideBases), [c]);
        answerRenderPreflight(answer, doc, rev, r, c);
      }
      if (page) {
        // A scan page (`page`): as `prefetchDocuments`, every row of the
        // page is reserved in order first, answered or not (a document
        // missing from the result is skipped); a row past its size limit
        // or what is left means the page is refused: no content. Then each
        // head's measures, child measures, row and document metadata are
        // charged together in page order, and the walk ends at the first
        // document whose row is not answered, whose head was not measured
        // as its read measures it, or whose cost passes what is left. A
        // head past the content allowance is skipped (its own read fetches
        // it); the rest still follow.
        const running = { ...budget },
          measured = new Map(found.map((f) => [f.rev, f.r])),
          rowBytes = new Map();
        for (const r of rows)
          if (r.batch_first === true)
            rowBytes.set(r.batch_document, BigInt(r.batch_bytes));
        let reserved = true;
        for (const id of wanted) {
          const bytes = rowBytes.get(id);
          if (bytes === undefined) continue;
          if (
            bytes > BigInt(DOCUMENT_ROW_BYTES) ||
            bytes > running.metadataBytes
          ) {
            reserved = false;
            break;
          }
          running.metadataBytes -= bytes;
        }
        for (const id of reserved ? wanted : []) {
          const h = heads.get(id),
            r = h && measured.get(h.rev),
            c = r && children.get(h.rev);
          if (!c) break;
          const cost = {
            nodes:
              BigInt(r.revision_nodes) +
              BigInt(c.catalog_nodes) +
              BigInt(c.asset_links),
            edges:
              BigInt(c.dependency_edges) +
              BigInt(c.source_edges) +
              BigInt(c.asset_links),
            rawBytes: BigInt(r.raw_bytes),
            catalogMetadataBytes: BigInt(c.catalog_bytes),
            metadataBytes:
              BigInt(r.header_bytes) +
              BigInt(c.child_bytes) +
              h.metadata +
              h.row,
            assetBytes: BigInt(c.asset_bytes),
          };
          if (passes(cost, running)) break;
          for (const k of counters)
            if (k !== "assetBytes") running[k] -= cost[k];
          const bytes = BigInt(c.batch_content);
          if (bytes > allowance || heavy.includes(h.rev)) continue;
          allowance -= bytes;
          heavy.push(h.rev);
        }
      }
      // A revision whose own measures pass one load's budget is fetched;
      // one past it is refused by its own read, before any content.
      const heavySet = new Set();
      for (const { doc, rev, r } of page ? [] : found) {
        const c = children.get(rev);
        if (!c || heavySet.has(rev)) continue;
        const cost = {
          nodes:
            BigInt(r.revision_nodes) +
            BigInt(c.catalog_nodes) +
            BigInt(c.asset_links),
          edges:
            BigInt(c.dependency_edges) +
            BigInt(c.source_edges) +
            BigInt(c.asset_links),
          rawBytes: BigInt(r.raw_bytes),
          catalogMetadataBytes: BigInt(c.catalog_bytes),
          metadataBytes:
            BigInt(r.header_bytes) + BigInt(c.child_bytes) + answered.get(doc),
          assetBytes: BigInt(c.asset_bytes),
        };
        if (passes(cost, budget)) continue;
        const bytes = BigInt(c.batch_content);
        if (bytes > allowance) continue;
        allowance -= bytes;
        heavySet.add(rev);
        heavy.push(rev);
      }
    }
    if (heavy.length) await readContent(heavy, answer, values);
    // A write of this transaction while it read enters nothing.
    if (generation(tx) !== at) return;
    for (const [k, v] of answers)
      if (!prefetched.answers.has(k)) prefetched.answers.set(k, v);
    for (const [k, v] of values)
      if (!prefetched.values.has(k)) prefetched.values.set(k, v);
    prefetched.content = PREFETCH_CONTENT_BYTES - allowance;
    await prefetchPublications(tenantId, publications);
  }
  /** The IDs that `sql`, a listing by document, names: at most `maxNodes`, or none at all. */
  async function belongingIds(sql, { tenantId, documentId, maxNodes }) {
    integer(maxNodes, 10000);
    uuid(tenantId);
    uuid(documentId);
    const ids = (
      await tx.query(`${sql} LIMIT $2`, [documentId, maxNodes + 1])
    ).rows.map((r) => r.id);
    if (ids.length > maxNodes) throw new StoreError("read-budget-exceeded");
    reserveMetadata(BigInt(ids.length) * 36n);
    return ids;
  }
  // DG-245: the last row of the walk from `id` to its tree's root (the
  // area walks' `ORDER BY depth DESC LIMIT 1`), as one row, from a
  // prefetched tree; undefined without one or for a folder not in it.
  function treeTop(id, maxDepth) {
    const tree = transactionTrees.get(tx);
    const rows =
      tree && treeWalk(tree, id, maxDepth + 1, Infinity, (n) => n.parent_id);
    return rows ? [rows.at(-1)] : undefined;
  }
  async function walk(v, subtree) {
    input(v, ["tenantId", "id", "maxDepth", "maxNodes", "maxMembers"]);
    uuid(v.id);
    if (!Number.isSafeInteger(v.maxDepth) || v.maxDepth < 0 || v.maxDepth > 256)
      bad();
    integer(v.maxNodes, 10000);
    integer(v.maxMembers, 10000);
    // GitHub #16: a subfolder in the Trash, and everything below it, is
    // not part of a live folder's subtree (it moves with it untouched and
    // keeps its own Trash entry); an ancestry walk still reaches a folder
    // in the Trash, which the policy then decides.
    const q = subtree
      ? "f.parent_id=w.id AND f.deleted_at IS NULL"
      : "f.id=w.parent_id AND w.access_mode<>'restricted'";
    // The tree's shape changes only under the policy lock, so a `once`
    // answer holds for the whole transaction.
    // DG-245: an ancestry walk of a read transaction with a prefetched tree
    // answers from it (same rows, same stops); a subtree walk queries.
    const tree = subtree ? undefined : transactionTrees.get(tx);
    const rows = await once(
      `w:${v.tenantId}:${v.id}:${subtree}:${v.maxDepth}:${v.maxNodes}`,
      async () =>
        (tree &&
          treeWalk(tree, v.id, v.maxDepth + 1, v.maxNodes + 1, (n) =>
            n.access_mode !== "restricted" ? n.parent_id : null,
          )?.map(({ id, depth, cycle, parent_id, access_mode }) => ({
            id,
            depth,
            cycle,
            parent_id,
            access_mode,
          }))) ??
        (
          await tx.query(
            `WITH RECURSIVE w AS (SELECT id,parent_id,access_mode,0 AS depth,ARRAY[id] AS path,false AS cycle FROM folders WHERE id=$1 UNION ALL SELECT f.id,f.parent_id,f.access_mode,w.depth+1,w.path||f.id,f.id=ANY(w.path) FROM folders f JOIN w ON ${q} WHERE NOT w.cycle AND w.depth<$2) SELECT id,depth,cycle,parent_id,access_mode FROM w LIMIT $3`,
            [v.id, v.maxDepth + 1, v.maxNodes + 1],
          )
        ).rows,
    );
    if (!rows.length) throw new StoreError("not-found");
    if (
      rows.length > v.maxNodes ||
      rows.some((r) => r.cycle || r.depth > v.maxDepth)
    )
      throw new StoreError("read-budget-exceeded");
    // DG-337: the walk's folders not yet read are read as one set.
    await seedFolders(
      v.tenantId,
      rows.map((r) => r.id),
    );
    const items = [];
    let members = 0;
    for (const r of rows) {
      const f = await folder(v.tenantId, r.id, v.maxMembers);
      members += f.owners.length + f.grants.length;
      if (members > v.maxMembers)
        throw withBudget(new StoreError("read-budget-exceeded"), {
          walkFolders: items.length + 1,
          walkMembers: members,
          walkLimit: v.maxMembers,
        });
      items.push(f);
    }
    return { items, complete: true };
  }
  // Aggregate immutable sizes in PostgreSQL before any bytea/JSON/arrays cross
  // the driver boundary. Catalog entry+alias accounting uses exact canonical JSON.
  async function measure(documentId, ids) {
    const result = await ask(perRow.measure(documentId, ids));
    const r = result.rows[0];
    const documentMetadata = (await ask(perRow.documentMetadata(documentId)))
      .rows[0].bytes;
    // Override rows (migration 026) count as child metadata. The current runtime
    // also writes legacy rows into an older schema (the schema 5 review and
    // publication test), where that table does not exist yet and has no rows.
    const c = (await ask(perRow.measureChildren(ids, r.override_bases)))
      .rows[0];
    return {
      nodes:
        BigInt(r.revision_nodes) +
        BigInt(c.catalog_nodes) +
        BigInt(c.asset_links),
      edges:
        BigInt(c.dependency_edges) +
        BigInt(c.source_edges) +
        BigInt(c.asset_links),
      rawBytes: BigInt(r.raw_bytes),
      catalogMetadataBytes: BigInt(c.catalog_bytes),
      metadataBytes:
        BigInt(r.header_bytes) +
        BigInt(c.child_bytes) +
        BigInt(documentMetadata) * BigInt(ids.length),
      assetBytes: BigInt(c.asset_bytes),
      depth: ids.length ? 1n : 0n,
    };
  }
  async function complete(v, history) {
    input(
      v,
      history
        ? ["tenantId", "documentId", "budget"]
        : ["tenantId", "documentId", "revisionId", "budget"],
    );
    uuid(v.documentId);
    const budget = budgetOf(v.budget);
    if (history) return readComplete(v, true, budget);
    uuid(v.revisionId);
    // One revision's complete record is immutable (its row, manifest,
    // snapshots, sources, dependencies, image links and lineage never
    // change), and its owner, folder and publications change only under
    // the policy lock, so the loads of one read transaction share one read
    // of it (production 2026-11-03: every load of a call re-read each
    // catalog file the diagram pins, about 17 statements each). A shared
    // answer is checked against this load's budget and charges the bytes
    // the read reserved, in the same order, so it fails where re-reading
    // would.
    const shared = memo();
    if (!shared) return readComplete(v, false, budget);
    const key = `cr:${v.tenantId}:${v.documentId}:${v.revisionId}`;
    const hit = shared.get(key);
    if (hit) {
      for (const k of [...counters, "depth"])
        if (BigInt(hit.value.consumption[k]) > budget[k])
          throw new StoreError("read-budget-exceeded");
      reserveMetadata(hit.immutable, true);
      reserveMetadata(hit.bytes);
      return withBuffers(copyData(hit.value));
    }
    const before = measuredHeaders,
      at = generation(tx);
    const value = await readComplete(v, false, budget);
    // DG-337: a write of this transaction while it read leaves it unshared.
    if (generation(tx) === at)
      shared.set(key, {
        bytes: measuredHeaders - before,
        immutable: BigInt(value.consumption.metadataBytes),
        value: copyData(value),
      });
    return value;
  }
  async function readComplete(v, history, budget) {
    const count = (
      await ask(
        perRow.revisionCount(v.documentId, history ? null : v.revisionId),
      )
    ).rows[0].n;
    if (BigInt(count) > budget.nodes || BigInt(count) > 10000n)
      throw new StoreError("read-budget-exceeded");
    if (!history && count !== "1") throw new StoreError("not-found");
    const ids = (
      await ask(perRow.revisionIds(v.documentId, history ? null : v.revisionId))
    ).rows.map((r) => r.id);
    const consumption = await measure(v.documentId, ids);
    for (const k of [...counters, "depth"])
      if (consumption[k] > budget[k])
        throw new StoreError("read-budget-exceeded");
    // Reserve the shared supplemental ledger before nested header reads or any
    // immutable payload is decoded. Later headers use this same reservation.
    reserveMetadata(consumption.metadataBytes, true);
    // The owning document may be retained/deleted; tombstone policy remains A2.
    const d = await placement(v.documentId);
    await subject(d.ownerId, v.tenantId);
    await root(v.tenantId, v.documentId);
    await folder(v.tenantId, d.folderId);
    // DG-137 (D9): a document's pins are followed references, never loaded
    // as closure, so their targets' headers are not read here either.
    const follows = assetKind(d.kind)?.references === "follow";
    const records = [];
    for (const id of ids) {
      const actor = requireRow((await ask(perRow.revisionActor(id))).rows[0]);
      await subject(actor.actorId, v.tenantId);
      const record = requireRow(
        (await ask(perRow.revision(v.documentId, id))).rows[0],
      );
      record.catalogSource = await descriptor(v.documentId);
      record.manifest = await prefetchedOr(
        "catalogs.manifest",
        id,
        (revisionId) => tx.catalogs.manifest(revisionId),
      );
      record.manifestVersion = record.manifest.version;
      record.catalogSnapshots = record.manifest.catalogSnapshots;
      const origin = row((await ask(perRow.origin(v.documentId))).rows[0]);
      record.lineage = origin;
      record.dependencies = await prefetchedOr(
        "dependencies.list",
        id,
        (revisionId) => tx.dependencies.list(revisionId),
      );
      record.assetIds = (await ask(perRow.revisionAssets(id))).rows.map(
        (a) => a.asset_id,
      );
      for (const pin of [
        ...(follows ? [] : record.dependencies),
        ...record.manifest.catalogSnapshots.flatMap((s) => s.sources),
      ]) {
        const owner = requireRow(await rootPlace(pin.documentId));
        await subject(owner.ownerId, v.tenantId);
        await folder(v.tenantId, owner.folderId);
        if (pin.authority.type === "publication")
          await publication(v.tenantId, pin.authority.publicationId);
      }
      records.push(record);
    }
    const measured = Object.fromEntries(
      counters.map((k) => [k, consumption[k].toString()]),
    );
    measured.depth = Number(consumption.depth);
    return history
      ? { records, consumption: measured, complete: true }
      : { record: records[0], consumption: measured };
  }
  const api = {
    // `repeatable: true` only for a caller that writes nothing while it
    // holds the instance (see `once`); `shared: true` (with it) only in a
    // read transaction.
    withMetadataBudget(v) {
      if (
        !v ||
        Object.getPrototypeOf(v) !== Object.prototype ||
        ![
          "maxBytes",
          "maxBytes,repeatable",
          "maxBytes,repeatable,shared",
        ].includes(Object.keys(v).join()) ||
        (v.repeatable !== undefined && v.repeatable !== true) ||
        (v.shared !== undefined && v.shared !== true)
      )
        bad();
      return readModelRepositories(
        tx,
        allowance(v.maxBytes),
        v.repeatable === true,
        v.shared === true ? sharedSeen(tx) : null,
      ).readModels;
    },
    // DG-160: ends the prefetch of a scan call (`documents.listCandidates`
    // with `prefetch`); its answers are never served after it, and the next
    // scan call starts a new content allowance.
    releasePrefetch() {
      const p = transactionPrefetch.get(tx);
      if (p) {
        p.answers = new Map();
        p.values = new Map();
        p.content = 0n;
      }
    },
    metadataConsumption() {
      return {
        headers: headerBytes.toString(),
        immutable: immutableBytes.toString(),
        total: (headerBytes + immutableBytes).toString(),
      };
    },
    subjects: {
      async findByObject({ tenantId, objectId }) {
        uuid(tenantId);
        uuid(objectId);
        const found = (
          await tx.query(
            "SELECT id FROM subjects WHERE tenant_id=$1 AND object_id=$2",
            [tenantId, objectId],
          )
        ).rows[0];
        return found ? subject(found.id, tenantId) : null;
      },
      get(v) {
        input(v, ["tenantId", "id"]);
        uuid(v.id);
        return subject(v.id, v.tenantId);
      },
      /**
       * DG-508: the display names of up to 200 people of one tenant by
       * object id, in ONE statement (a listing's sharing names): a person's
       * own Atlas name (`subject_profiles`) else the directory name the
       * subject carries, at most 256 characters. A `Map` of lower-case
       * object id to name; anyone without a subject is left out.
       */
      async displayNames({ tenantId, objectIds }) {
        uuid(tenantId);
        if (!Array.isArray(objectIds) || objectIds.length > 200)
          throw new TypeError("objectIds");
        objectIds.forEach(uuid);
        const names = new Map();
        if (!objectIds.length) return names;
        const { rows } = await tx.query(
          "SELECT s.object_id,left(COALESCE(p.display_name,s.display_name),256) AS name FROM subjects s LEFT JOIN subject_profiles p ON p.tenant_id=s.tenant_id AND p.subject_id=s.id WHERE s.tenant_id=$1 AND s.object_id=ANY($2::uuid[])",
          [tenantId, objectIds],
        );
        for (const row of rows)
          names.set(String(row.object_id).toLowerCase(), row.name);
        return names;
      },
      /**
       * DG-337: the session recheck's two reads in one statement
       * (`SESSION_SUBJECT_SQL`): the session row exactly as the identity
       * repository's `sessions.getValid({id, version, now})` returns it
       * (same conditions: this id and version, not revoked, before its
       * absolute and idle expiry at `now`), and the subject `id` exactly as
       * `get` reads it. Resolves to `{session, subject}`: `session` is that
       * row or null; `subject()` decides, charges and shares the subject
       * read as `get` would, only when called (the recheck calls it only
       * for a valid session of its actor), and may be called once. Also
       * `identitySubject`, the row the identity repository's
       * `subjects.get(id)` reads (raw, null when there is none), and
       * `generation`, this transaction's write generation at the statement
       * (`writeGeneration`). Null when this transaction already shares the
       * subject (the caller then reads the session and `get` as before).
       */
      async getWithSession(v) {
        input(v, ["tenantId", "id", "sessionId", "version", "now"]);
        uuid(v.id);
        uuid(v.sessionId);
        if (
          typeof v.version !== "string" ||
          !/^[1-9][0-9]{0,18}$/.test(v.version) ||
          !(v.now instanceof Date) ||
          !Number.isFinite(v.now.getTime())
        )
          bad();
        const key = `s:${v.tenantId}:${v.id}`,
          shared = memo();
        if (shared?.has(key)) return null;
        const at = generation(tx);
        const r = (
          await tx.query(SESSION_SUBJECT_SQL, [
            v.id,
            String(DOCUMENT_ROW_BYTES),
            v.sessionId,
            v.version,
            v.now,
          ])
        ).rows[0];
        if (!r) inconsistent();
        // DG-602: a session row of another width than SESSION_COLUMNS (an
        // older or a newer schema): the caller reads it as before.
        const width = r.batch_session_width;
        delete r.batch_session_width;
        if (r.id != null && width !== SESSION_COLUMNS.length) return null;
        const session = {},
          read = {},
          identity = {};
        for (const [k, value] of Object.entries(r))
          if (k.startsWith(IDENTITY_SUBJECT_PREFIX))
            identity[k.slice(IDENTITY_SUBJECT_PREFIX.length)] = value;
          else if (k.startsWith(SESSION_SUBJECT_PREFIX))
            read[k.slice(SESSION_SUBJECT_PREFIX.length)] = value;
          else session[k] = value;
        let used = false;
        return {
          session: session.id == null ? null : row(session),
          // The identity repository's `subjects.get(id)` row, raw as its
          // statement returns it (null when there is none), and the write
          // generation it was read at (`writeGeneration`).
          identitySubject: identity.id == null ? null : identity,
          generation: at,
          subject() {
            if (used) bad();
            used = true;
            const before = measuredHeaders;
            // No such subject: every column null, `not-found` as `get`.
            const s = sizedResult(read, DOCUMENT_ROW_BYTES);
            if (s.tenantId !== v.tenantId.toLowerCase()) inconsistent();
            // As `once` shares a read: only while this transaction has not
            // written since the statement, and never over an answer shared
            // meanwhile.
            if (shared && generation(tx) === at && !shared.has(key))
              shared.set(key, {
                bytes: measuredHeaders - before,
                value: copyData(s),
              });
            return s;
          },
        };
      },
    },
    documents: {
      /**
       * DG-337: the set read of these documents' facts (`prefetchSet`):
       * `{tenantId, ids, budget}`, `ids` 1 to 1,000 document IDs (a single
       * document is a set of one), `budget` the six read counters of one
       * facts load. A shared instance only; elsewhere it reads nothing.
       * The answers serve this transaction's reads until `releasePrefetch`
       * or its next write. Resolves to nothing.
       */
      async prefetchRecords(v) {
        input(v, ["tenantId", "ids", "budget"]);
        if (!Array.isArray(v.ids) || v.ids.length < 1 || v.ids.length > 1000)
          bad();
        v.ids.forEach(uuid);
        const b = v.budget;
        if (
          !b ||
          Object.getPrototypeOf(b) !== Object.prototype ||
          Object.keys(b).length !== counters.length ||
          counters.some((k) => !Object.hasOwn(b, k))
        )
          bad();
        const budget = Object.fromEntries(
          counters.map((k) => [k, allowance(b[k])]),
        );
        await prefetchSet(
          v.tenantId,
          v.ids.map((id) => id.toLowerCase()),
          budget,
        );
      },
      /**
       * DG-337: the rows of `ids` this transaction's set reads hold
       * (`prefetchRecords`), without a statement and without a charge:
       * `{ rows, unanswered }`, `rows` a Map of each live one's
       * `{ id, kind, head_revision_id, publication_id }`, `unanswered` the
       * ids whose row was not read (or not as a whole), as given. A
       * deleted document is in neither. A shared instance only; elsewhere
       * every id is unanswered.
       */
      prefetchedRows(ids) {
        if (!Array.isArray(ids)) bad();
        const rows = new Map(),
          unanswered = [];
        const found = (id, deleted) =>
          prefetched?.answers.get(keyOf(...perRow.document(id, deleted)))?.[0]
            ?.batch_found === true;
        for (const given of new Set(ids)) {
          // The prefetch keys its answers by the lowercase id; anything else
          // is left to the caller's statement, which answers it as before.
          const id = typeof given === "string" ? given : "";
          if (!UUID.test(id) || id !== id.toLowerCase()) {
            unanswered.push(given);
            continue;
          }
          if (found(id, false)) {
            const r = prefetched.answers.get(
              keyOf(...perRow.document(id, false)),
            )[0];
            rows.set(id, {
              id: r.id,
              kind: r.kind,
              head_revision_id: r.head_revision_id,
              publication_id: r.publication_id,
            });
          } else if (!found(id, true)) unanswered.push(given);
        }
        return { rows, unanswered };
      },
      /**
       * The documents of a folder tree, those in the Trash too: they move with it (DG-673).
       * A private one in the Trash is left out whoever asks: moving it gives nobody anything, so as
       * part of the folder it is neither read nor counted. A living document in the folder that uses
       * it still reaches it, and the move then answers not-found, as before.
       */
      async listSubtreeDocumentIds({ tenantId, folderIds, maxNodes }) {
        integer(maxNodes, 10000);
        if (!Array.isArray(folderIds) || folderIds.length > 10000) bad();
        folderIds.forEach(uuid);
        uuid(tenantId);
        const n = (
          await tx.query(
            "SELECT count(*)::bigint AS n FROM documents WHERE folder_id=ANY($1::uuid[]) AND (deleted_at IS NULL OR visibility='shared')",
            [folderIds],
          )
        ).rows[0].n;
        if (BigInt(n) > BigInt(maxNodes))
          throw new StoreError("read-budget-exceeded");
        reserveMetadata(BigInt(n) * 36n);
        return (
          await tx.query(
            "SELECT id FROM documents WHERE folder_id=ANY($1::uuid[]) AND (deleted_at IS NULL OR visibility='shared') ORDER BY id LIMIT $2",
            [folderIds, maxNodes + 1],
          )
        ).rows.map((r) => r.id);
      },
      /**
       * The shared documents of folders in the Trash (`listTrashedSubfolderIds`), whether a document
       * is marked as deleted itself or not. A private one is left out, as above.
       */
      async listTrashedFolderDocumentIds({ tenantId, folderIds, maxNodes }) {
        integer(maxNodes, 10000);
        if (!Array.isArray(folderIds) || folderIds.length > 10000) bad();
        folderIds.forEach(uuid);
        uuid(tenantId);
        const ids = (
          await tx.query(
            "SELECT id FROM documents WHERE folder_id=ANY($1::uuid[]) AND visibility='shared' ORDER BY id LIMIT $2",
            [folderIds, maxNodes + 1],
          )
        ).rows.map((r) => r.id);
        if (ids.length > maxNodes) throw new StoreError("read-budget-exceeded");
        reserveMetadata(BigInt(ids.length) * 36n);
        return ids;
      },
      /** DG-574, DG-587: the IDs of the charts and tables that belong to a document. */
      listOwnedIds: (v) => belongingIds(OWNED_IDS_SQL, v),
      /** DG-593: those of its tables, and of its charts' tables, in the Trash on their own. */
      listTrashedTableIds: (v) => belongingIds(TRASHED_TABLE_IDS_SQL, v),
      getProjectionRecord(v) {
        input(v, ["tenantId", "id"]);
        return document(v.tenantId, v.id);
      },
      getDeletedProjectionRecord(v) {
        input(v, ["tenantId", "id"]);
        return document(v.tenantId, v.id, true);
      },
      getRootAuthor(v) {
        input(v, ["tenantId", "documentId"]);
        return root(v.tenantId, v.documentId);
      },
      async hasRetainedForeignPublication(v) {
        input(v, ["tenantId", "documentId"]);
        uuid(v.documentId);
        const d = requireRow(
          (
            await tx.query("SELECT owner_id FROM documents WHERE id=$1", [
              v.documentId,
            ])
          ).rows[0],
        );
        await subject(d.ownerId, v.tenantId);
        // DG-570: a design draft's open proposal, if any (null otherwise),
        // which keeps the draft out of the Trash (`proposal-open`).
        const open =
          (await tx.query(OPEN_PROPOSAL_SQL, [v.documentId])).rows[0] ?? null;
        return {
          complete: true,
          hasRetainedForeignPublication: (
            await tx.query(
              "SELECT EXISTS(SELECT 1 FROM publications WHERE revision_document_id=$1 AND document_id<>$1) AS found",
              [v.documentId],
            )
          ).rows[0].found,
          openProposal:
            open === null
              ? null
              : {
                  id: open.id,
                  authorId: open.author_id,
                  designTitle: open.design_title ?? null,
                },
        };
      },
      listCandidates(v) {
        input(v, [
          "tenantId",
          "visibility",
          "folderId",
          "ownerId",
          "authorId",
          "draftScope",
          "searchScope",
          "readScope",
          "tagKeys",
          "kinds",
          "folderTree",
          "excludeIds",
          "ids",
          "order",
          "owned",
          "archived",
          "after",
          "limit",
          "prefetch",
        ]);
        // DG-574: `owned: true` keeps the charts that belong to a document,
        // story or whiteboard; every list leaves them out.
        if (v.owned !== undefined && v.owned !== true) bad();
        // DG-570: `archived: true` keeps the archived design drafts (a
        // private draft whose head an approved proposal submitted); every
        // list and search leaves them out.
        if (v.archived !== undefined && v.archived !== true) bad();
        // DG-480: `ids` (1 to 100 distinct document IDs) keeps only those
        // documents: the ranked search's page, read and checked as any scan.
        if (v.ids !== undefined) {
          const x = v.ids;
          if (
            !Array.isArray(x) ||
            x.length < 1 ||
            x.length > 100 ||
            new Set(x).size !== x.length
          )
            bad();
          x.forEach(uuid);
        }
        // DG-331: `excludeIds` (1 to EXCLUDE_IDS_MAX distinct document IDs)
        // leaves those documents out of the candidates.
        if (v.excludeIds !== undefined) {
          const x = v.excludeIds;
          if (
            !Array.isArray(x) ||
            x.length < 1 ||
            x.length > EXCLUDE_IDS_MAX ||
            new Set(x).size !== x.length
          )
            bad();
          x.forEach(uuid);
        }
        // DG-331: `kinds` (1 to 16 distinct stored kinds) keeps the
        // documents of those kinds.
        if (v.kinds !== undefined) {
          const k = v.kinds;
          if (
            !Array.isArray(k) ||
            k.length < 1 ||
            k.length > 16 ||
            new Set(k).size !== k.length ||
            k.some(
              (t) => typeof t !== "string" || !/^[a-z][a-z0-9-]{0,63}$/.test(t),
            )
          )
            bad();
        }
        // DG-319: `tagKeys` (1 to 8 lower-cased tag keys) keeps the
        // documents holding every one of them. Needs schema 77.
        if (v.tagKeys !== undefined) {
          const k = v.tagKeys;
          if (
            !Array.isArray(k) ||
            k.length < 1 ||
            k.length > 8 ||
            k.some(
              (t) =>
                typeof t !== "string" ||
                !t ||
                t.length > 160 ||
                t !== t.toLowerCase(),
            )
          )
            bad();
        }
        // DG-160: `prefetch: {budget}` (a shared instance only) reads the
        // selected candidates' rows in batches before validating them, as
        // far as `budget` (the six read counters left to the page) allows.
        const prefetchBudget = prefetchOption(v.prefetch, true);
        // DG-331: `prefetch: {budget, sets: true}` reads the candidates as
        // `prefetchRecords` does (each row, its head revision with the
        // closure that head pins, its publications), so a facts load of a
        // head that pins other documents (a diagram's catalog documents)
        // reads none of them one by one; `budget` is then one load's.
        const prefetchSets = v.prefetch?.sets === true;
        // DG-337: `prefetch: {budget, sets: true, page: true}` reads them
        // in the same set statement, but `budget` is the scan page's: the
        // head revisions' content is fetched in page order only while their
        // measures fit it together (as `prefetchDocuments`), so a page
        // fetches no content its read budget refuses.
        const prefetchPage = v.prefetch?.page === true;
        // DG-245: `draftScope: {shared, private, authorId}` keeps only shared
        // documents in the `shared` folders and private ones in the
        // `private` folders whose root revision `authorId` wrote.
        if (v.draftScope !== undefined) {
          const d = v.draftScope;
          if (
            !d ||
            Object.getPrototypeOf(d) !== Object.prototype ||
            Object.keys(d).join() !== "shared,private,authorId"
          )
            bad();
          folderList(d.shared);
          folderList(d.private);
          uuid(d.authorId);
        }
        // DG-245: `searchScope: {shared, private, authorId, readable,
        // unsettled, words}` keeps the documents whose indexed text (the
        // head's in the draft scope, else the current publication's in the
        // `readable` folders) holds every folded query word, and every
        // document in the `unsettled` folders. Needs schema 44.
        if (v.searchScope !== undefined) {
          const s = v.searchScope;
          if (
            !s ||
            Object.getPrototypeOf(s) !== Object.prototype ||
            Object.keys(s).join() !==
              "shared,private,authorId,readable,unsettled,words" ||
            !Array.isArray(s.words) ||
            s.words.length < 1 ||
            s.words.length > 16 ||
            s.words.some((w) => typeof w !== "string" || !w || w.length > 2000)
          )
            bad();
          folderList(s.shared);
          folderList(s.private);
          folderList(s.readable);
          folderList(s.unsettled);
          uuid(s.authorId);
        }
        // DG-337: `readScope: {shared, private, authorId, readable,
        // unsettled}` keeps the documents the caller could read at all: the
        // draft scope's (their head), a published one in a `readable` folder
        // (its current publication), and every document in the `unsettled`
        // folders (one whose decision failed, so it fails the page as
        // before). The rest are hidden and never examined.
        if (v.readScope !== undefined) {
          const s = v.readScope;
          if (
            !s ||
            Object.getPrototypeOf(s) !== Object.prototype ||
            Object.keys(s).join() !==
              "shared,private,authorId,readable,unsettled"
          )
            bad();
          folderList(s.shared);
          folderList(s.private);
          folderList(s.readable);
          folderList(s.unsettled);
          uuid(s.authorId);
        }
        for (const k of ["folderId", "ownerId", "authorId", "folderTree"])
          if (v[k] !== undefined) uuid(v[k]);
        if (
          v.visibility !== undefined &&
          !["shared", "private"].includes(v.visibility)
        )
          bad();
        return candidates(
          "documents",
          v,
          {
            visibility: "visibility",
            folderId: "folder_id",
            ownerId: "owner_id",
            authorId: "root-author",
            draftScope: "draft-scope",
            searchScope: "search-scope",
            readScope: "read-scope",
            tagKeys: "tag-keys",
            kinds: "kinds",
            folderTree: "folder-tree",
            excludeIds: "exclude-ids",
            ids: "ids",
          },
          document,
          [
            "deleted_at IS NULL",
            ...(v.owned ? [] : [inLibrarySql("documents")]),
            ...(v.archived ? [] : [notArchivedDraftSql("documents")]),
          ].join(" AND "),
          prefetchBudget
            ? {
                prepare: async (ids) =>
                  prefetchSets
                    ? prefetchSet(v.tenantId, ids, prefetchBudget, {
                        page: prefetchPage,
                      })
                    : prefetchPublications(
                        v.tenantId,
                        await prefetchDocuments(ids, prefetchBudget),
                      ),
              }
            : {},
        );
      },
      /**
       * DG-245: whether full-text search may select candidates with the
       * search index: schema 44 and a completed backfill (every document
       * then has its rows; later ones get them in their own transaction).
       */
      async searchIndexReady() {
        if (!(await historySchema(tx)).searchText) return false;
        return (
          (
            await tx.query(
              "SELECT backfilled_at IS NOT NULL AS ready FROM search_index_state WHERE singleton",
            )
          ).rows[0]?.ready === true
        );
      },
      /**
       * DG-480: whether the ranked search may answer (contract 2, A5): the
       * part index of schema 111 and its completed backfill
       * (`parts_built_at`). Until then search answers as before.
       */
      async rankedSearchReady() {
        if (!(await historySchema(tx)).searchParts) return false;
        return (
          (
            await tx.query(
              "SELECT parts_built_at IS NOT NULL AS ready FROM search_index_state WHERE singleton",
            )
          ).rows[0]?.ready === true
        );
      },
      listDeletedCandidates(v) {
        input(v, ["tenantId", "folderId", "after", "limit"]);
        if (v.folderId !== undefined) uuid(v.folderId);
        return candidates(
          "documents",
          v,
          { folderId: "folder_id" },
          (tenant, id) => document(tenant, id, true),
          // GitHub #16: a document deleted with its folder is in the Trash
          // as part of that folder's entry, not as one of its own; DG-574:
          // an owned chart is part of its parent's; DG-587: so is an owned
          // table, unless it went to the Trash on its own.
          `deleted_at IS NOT NULL AND deleted_with_folder_id IS NULL AND (${inLibrarySql("documents")} OR ${trashEntrySql("documents")})`,
        );
      },
    },
    proposals: {
      getProjectionRecord(v) {
        input(v, ["tenantId", "id"]);
        return proposal(v.tenantId, v.id);
      },
      listCandidates(v) {
        input(v, [
          "tenantId",
          "authorId",
          "targetDocumentId",
          "status",
          "after",
          "limit",
        ]);
        for (const k of ["authorId", "targetDocumentId"])
          if (v[k] !== undefined) uuid(v[k]);
        if (
          v.status !== undefined &&
          ![
            "submitted",
            "changes-requested",
            "rejected",
            "withdrawn",
            "approved",
          ].includes(v.status)
        )
          bad();
        // DG-547: before migration 138 no package approval made any proposal.
        return historySchema(tx).then(({ designPackages }) =>
          candidates(
            "proposals",
            v,
            {
              authorId: "author_id",
              targetDocumentId: "target_document_id",
              status: "status",
            },
            proposal,
            designPackages ? NOT_A_PACKAGE_MEMBERS_OWN : "",
          ),
        );
      },
    },
    publications: {
      async listCompleteTargetPublicationIds({
        tenantId,
        documentId,
        maxNodes,
      }) {
        uuid(tenantId);
        uuid(documentId);
        if (!Number.isSafeInteger(maxNodes) || maxNodes < 0 || maxNodes > 10000)
          bad();
        const n = (
          await tx.query(
            "SELECT count(*)::bigint AS n FROM publications WHERE document_id=$1",
            [documentId],
          )
        ).rows[0].n;
        if (BigInt(n) > BigInt(maxNodes))
          throw new StoreError("read-budget-exceeded");
        reserveMetadata(BigInt(n) * 36n);
        const ids = (
          await tx.query(
            "SELECT id FROM publications WHERE document_id=$1 ORDER BY id LIMIT $2",
            [documentId, maxNodes + 1],
          )
        ).rows.map((r) => r.id);
        if (ids.length > maxNodes || BigInt(ids.length) !== BigInt(n))
          throw new StoreError("read-budget-exceeded");
        return ids;
      },
      getProjectionRecord(v) {
        input(v, ["tenantId", "id"]);
        return publication(v.tenantId, v.id);
      },
      /**
       * DG-573: the run of releases of one document a copy's source ends
       * in. Every release of a design is a copy of the release before it,
       * so the policy's walk of copy sources (`traverse`) passes each of
       * them, and each is the same question: may the caller read that
       * document? This answers with the run's first release
       * (`publicationId`), from which the walk goes on, or null when there
       * is nothing to pass over or a passed release is not proven.
       *
       * Proven: what the policy would require of every release passed over
       * (policy.mjs `publication`, `revision`, `traverse`), besides access
       * to the document itself, which the walk asks at the first release:
       * an approved proposal of the same document, by the author of the
       * release, from a private copy of that author's that still exists
       * and belongs to no other document; a valid revision; and nothing
       * else the revision needs (no pins, no catalog entries). Asked in
       * every load, never remembered: a copy can be deleted or shared.
       */
      async sourceRun(v) {
        input(v, [
          "tenantId",
          "documentId",
          "publicationId",
          "revisionId",
          "maxReleases",
        ]);
        uuid(v.tenantId);
        for (const k of ["documentId", "publicationId", "revisionId"])
          uuid(v[k]);
        integer(v.maxReleases, 10000);
        const found = (
          await tx.query(SOURCE_RUN_SQL, [
            v.publicationId,
            v.documentId,
            v.revisionId,
            v.maxReleases,
            v.tenantId.toLowerCase(),
          ])
        ).rows[0];
        reserveMetadata(BigInt(found.releases) * 36n);
        return found.releases > 1 &&
          found.proven === true &&
          found.next_id === null
          ? { publicationId: found.first_id }
          : null;
      },
      listCandidates(v) {
        input(v, [
          "tenantId",
          "documentId",
          "folderId",
          "folderIds",
          "currentOnly",
          "order",
          "after",
          "limit",
          "prefetch",
        ]);
        for (const k of ["documentId", "folderId"])
          if (v[k] !== undefined) uuid(v[k]);
        // DG-245: `folderIds` keeps publications of documents in those
        // folders; `prefetch` reads the page's publications, proposals and
        // documents and the published revisions in batches, as documents do.
        if (v.folderIds !== undefined) folderList(v.folderIds);
        const prefetchBudget = prefetchOption(v.prefetch);
        if (typeof v.currentOnly !== "boolean") bad();
        // The library's title `query` is never a candidate filter: it is
        // matched only against already authorized items (read-services scan).
        return candidates(
          "publications",
          v,
          {
            documentId: "document_id",
            folderId: "document-folder",
            folderIds: "document-folders",
          },
          publication,
          v.currentOnly
            ? `EXISTS(SELECT 1 FROM documents d WHERE d.id=publications.document_id AND d.publication_id=publications.id AND d.deleted_at IS NULL${v.documentId === undefined ? ` AND ${inLibrarySql("d")}` : ""})`
            : "",
          prefetchBudget
            ? {
                prepare: (ids) =>
                  prefetchLibrary(v.tenantId, ids, prefetchBudget),
              }
            : {},
        );
      },
      findExactRevisionAuthority(v) {
        input(v, [
          "tenantId",
          "targetDocumentId",
          "revisionDocumentId",
          "revisionId",
          "after",
          "limit",
        ]);
        for (const k of [
          "targetDocumentId",
          "revisionDocumentId",
          "revisionId",
        ])
          uuid(v[k]);
        return candidates(
          "publications",
          v,
          AUTHORITY_FILTERS,
          publication,
          "",
          { sliced: true },
        );
      },
    },
    folders: {
      listAllCandidates(v) {
        input(v, ["tenantId", "ids", "after", "limit"]);
        // DG-245: `ids` keeps only these folders.
        if (v.ids !== undefined) folderList(v.ids);
        // GitHub #16: a folder in the Trash is never a candidate.
        return candidates(
          "folders",
          v,
          { ids: "ids" },
          folder,
          "deleted_at IS NULL",
        );
      },
      /**
       * DG-245 (a shared instance only): every folder with its owners and
       * grants, read once for this read transaction (`prefetchTree`). The
       * folder IDs in id order, or null past `maxFolders`.
       */
      prefetchTree(v) {
        input(v, ["tenantId", "maxFolders"]);
        uuid(v.tenantId);
        integer(v.maxFolders, 100000);
        if (!prefetched) bad();
        return prefetchTree(v.tenantId, v.maxFolders);
      },
      /**
       * DG-337: the tree's access shape (`role-map-cache.mjs`
       * `treeSnapshot`) for this transaction's policy epoch, from `cache`
       * or, on a miss, from one set statement (folders, owners with
       * their subjects' object IDs, grants), all fixed-shape rows bounded
       * by their counts. Null past `maxFolders` folders or TREE_MEMBERS
       * members, without an epoch, or in a write transaction that has
       * written (its tree may differ from its epoch's until it commits).
       * It also
       * answers this transaction's ancestry and area walks (as
       * `prefetchTree` does).
       */
      async accessTree(v) {
        input(v, ["tenantId", "maxFolders", "cache"]);
        uuid(v.tenantId);
        integer(v.maxFolders, ROLE_MAP_TREE_FOLDERS);
        const cache = v.cache;
        if (
          !cache ||
          typeof cache.tree !== "function" ||
          typeof cache.storeTree !== "function"
        )
          bad();
        const epoch = tx.policyEpoch;
        if (
          epoch === undefined ||
          epoch === null ||
          typeof tx.write !== "function"
        )
          return null;
        // A write transaction only while it has written nothing
        // (`tx.hasWritten`, which the store counts for every statement it
        // sends, before any read model observed its queries) and its later
        // writes are observed (`observeWrites`: a write drops the tree from
        // this transaction, `dropShared`). DG-584: until its first write a
        // write transaction sees exactly its epoch's committed tree, as a
        // read transaction does: it read `epoch` under the policy queue
        // lock, which it holds until it ends, and the tree only changes in
        // a policy write, which commits under that lock held exclusively
        // and advances the epoch. So the tree cached for (tenant, epoch) is
        // the tree it sees, a tree of an older epoch has another key and is
        // never answered, and nothing it wrote is in the cache: a tree it
        // reads or stores is read before its first write. One that has
        // written walks as before (its tree may differ from its epoch's).
        if (
          canWrite(tx) &&
          (typeof tx.hasWritten !== "function" ||
            tx.hasWritten() ||
            !observeWrites(tx))
        )
          return null;
        let snapshot = cache.tree(v.tenantId, epoch);
        if (snapshot === undefined) {
          snapshot = await readAccessTree(v.tenantId, v.maxFolders);
          cache.storeTree(v.tenantId, epoch, snapshot ?? TREE_TOO_LARGE);
        }
        if (!snapshot || snapshot === TREE_TOO_LARGE) return null;
        if (snapshot.nodes.size > v.maxFolders) return null;
        if (!transactionTrees.has(tx)) {
          const tree = new Map();
          for (const n of snapshot.nodes.values())
            tree.set(n.id, {
              id: n.id,
              parent_id: n.parentId,
              access_mode: n.accessMode,
              personal_owner_id: n.personalOwnerId,
              slot: n.slot,
            });
          transactionTrees.set(tx, tree);
        }
        return snapshot;
      },
      getWithOwnersAndGrants(v) {
        input(v, ["tenantId", "id", "maxMembers"]);
        integer(v.maxMembers, 10000);
        return folder(v.tenantId, v.id, v.maxMembers);
      },
      /**
       * GitHub #16: the Trash entries (each folder deleted with what was
       * inside it), in id order. Candidates only; every one is authorized.
       */
      listTrashCandidates(v) {
        input(v, ["tenantId", "after", "limit"]);
        return candidates("folders", v, {}, folder, "deleted_root_id=id");
      },
      listCandidates(v) {
        input(v, ["tenantId", "parentId", "after", "limit"]);
        if (v.parentId !== null) uuid(v.parentId);
        return candidates(
          "folders",
          v,
          { parentId: "parent_id" },
          folder,
          "deleted_at IS NULL",
        );
      },
      /**
       * Shared-area candidates: folders carrying an explicit grant to the
       * actor's user object or one of its groups, or naming the actor as an
       * explicit owner, in id order. Candidates only; every one is authorized.
       */
      /** The Public root ID (slot `public-root`, DG-126), or null. */
      async publicRootId(v) {
        input(v, ["tenantId"]);
        const found = (
          await tx.query("SELECT id FROM folders WHERE slot='public-root'")
        ).rows[0];
        return found ? found.id : null;
      },
      /** The Catalog root ID (slot `catalog-root`, DG-299), or null. */
      async catalogRootId(v) {
        input(v, ["tenantId"]);
        const found = (
          await tx.query("SELECT id FROM folders WHERE slot='catalog-root'")
        ).rows[0];
        return found ? found.id : null;
      },
      /** The Design root ID (slot `design-root`, DG-320), or null. */
      async designRootId(v) {
        input(v, ["tenantId"]);
        const found = (
          await tx.query("SELECT id FROM folders WHERE slot='design-root'")
        ).rows[0];
        return found ? found.id : null;
      },
      /**
       * Whether the person with directory object `objectId` holds their own
       * folder-owner grant on an ordinary (slot-less) folder of the Catalog
       * area (DG-299): the only way anyone but an administrator owns part of
       * it (the curated-area rule of policy.mjs). A hint for the catalog
       * page's write gate only; every write still decides on the folder
       * holding the file it changes.
       */
      async ownsInCatalog(v) {
        input(v, ["tenantId", "objectId"]);
        uuid(v.objectId);
        return (
          (
            await tx.query(
              "WITH RECURSIVE up(id,parent_id,slot,depth) AS (SELECT f.id,f.parent_id,f.slot,0 FROM folder_grants g JOIN folders f ON f.id=g.folder_id WHERE g.tenant_id=$1 AND g.principal_type='user' AND g.object_id=$2 AND g.role='folder-owner' AND f.slot IS NULL UNION ALL SELECT p.id,p.parent_id,p.slot,u.depth+1 FROM up u JOIN folders p ON p.id=u.parent_id WHERE u.depth<64) SELECT EXISTS(SELECT 1 FROM up WHERE parent_id IS NULL AND slot='catalog-root') AS owns",
              [v.tenantId, v.objectId],
            )
          ).rows[0].owns === true
        );
      },
      /** The subject's Personal root ID in this tenant, or null. */
      async personalRootId(v) {
        input(v, ["tenantId", "subjectId"]);
        uuid(v.subjectId);
        const found = (
          await tx.query(
            "SELECT f.id FROM folders f JOIN subjects s ON s.id=f.personal_owner_id WHERE f.personal_owner_id=$1 AND s.tenant_id=$2",
            [v.subjectId, v.tenantId],
          )
        ).rows[0];
        return found ? found.id : null;
      },
      async listGrantedCandidates(v) {
        input(v, [
          "tenantId",
          "subjectId",
          "objectId",
          "groupIds",
          "after",
          "limit",
        ]);
        uuid(v.subjectId);
        uuid(v.objectId);
        if (!Array.isArray(v.groupIds) || v.groupIds.length > 10000) bad();
        // Grant object IDs are UUIDs; any other group ID cannot match one.
        const groups = v.groupIds.filter(
          (g) => typeof g === "string" && UUID.test(g),
        );
        integer(v.limit, 100);
        if (v.after !== null) uuid(v.after);
        const rs = (
          await tx.query(
            // Candidates: grants to the actor, their groups or everyone signed in
            // (DG-109), and ownership; the policy still decides each one.
            // A folder whose parent also carries such a grant or ownership has
            // a readable parent, so it can never be top-most: skip it in SQL.
            "WITH mine AS (SELECT g.folder_id FROM folder_grants g WHERE g.tenant_id=$3 AND ((g.principal_type='user' AND g.object_id=$4) OR (g.principal_type='group' AND g.object_id=ANY($5::uuid[])) OR (g.principal_type='everyone-signed-in' AND g.object_id=$3)) UNION SELECT o.folder_id FROM folder_owners o WHERE o.subject_id=$6) SELECT f.id FROM folders f WHERE ($1::uuid IS NULL OR f.id>$1) AND f.deleted_at IS NULL AND f.id IN (SELECT folder_id FROM mine) AND (f.parent_id IS NULL OR f.parent_id NOT IN (SELECT folder_id FROM mine)) ORDER BY f.id LIMIT $2",
            [v.after, v.limit + 1, v.tenantId, v.objectId, groups, v.subjectId],
          )
        ).rows;
        const exhausted = rs.length <= v.limit,
          selected = rs.slice(0, v.limit),
          items = [];
        for (const r of selected) items.push(await folder(v.tenantId, r.id));
        return {
          items,
          nextPosition: exhausted ? null : selected.at(-1).id,
          exhausted,
        };
      },
      /**
       * Personal owner of the tree containing a folder (null for a team
       * tree), walking the trusted hierarchy to its root within maxDepth.
       */
      async personalArea(v) {
        input(v, ["tenantId", "id", "maxDepth"]);
        uuid(v.id);
        if (
          !Number.isSafeInteger(v.maxDepth) ||
          v.maxDepth < 0 ||
          v.maxDepth > 256
        )
          bad();
        const rows =
          treeTop(v.id, v.maxDepth) ??
          (
            await tx.query(
              "WITH RECURSIVE w AS (SELECT id,parent_id,personal_owner_id,0 AS depth,ARRAY[id] AS path,false AS cycle FROM folders WHERE id=$1 UNION ALL SELECT f.id,f.parent_id,f.personal_owner_id,w.depth+1,w.path||f.id,f.id=ANY(w.path) FROM folders f JOIN w ON f.id=w.parent_id WHERE NOT w.cycle AND w.depth<$2) SELECT id,parent_id,personal_owner_id,depth,cycle FROM w ORDER BY depth DESC LIMIT 1",
              [v.id, v.maxDepth + 1],
            )
          ).rows;
        if (!rows.length) throw new StoreError("not-found");
        const top = rows[0];
        if (top.cycle || top.depth > v.maxDepth || top.parent_id !== null)
          throw new StoreError("read-budget-exceeded");
        return top.personal_owner_id ?? null;
      },
      /**
       * The root of the tree containing a folder: its area slot (`public-root`
       * for the Public area, `catalog-root` for the Catalog area, else null) and its personal owner (null for a
       * team or Public tree), walking the trusted hierarchy within maxDepth.
       */
      async areaRoot(v) {
        input(v, ["tenantId", "id", "maxDepth"]);
        uuid(v.id);
        if (
          !Number.isSafeInteger(v.maxDepth) ||
          v.maxDepth < 0 ||
          v.maxDepth > 256
        )
          bad();
        // DG-342: the walk reads only folders, whose shape changes only
        // under the policy lock, so a `once` answer holds for the
        // transaction until it writes a place table (`dropShared`).
        const rows =
          treeTop(v.id, v.maxDepth) ??
          (await once(
            `ar:${v.tenantId}:${v.id}:${v.maxDepth}`,
            async () =>
              (
                await tx.query(
                  "WITH RECURSIVE w AS (SELECT id,parent_id,personal_owner_id,slot,0 AS depth,ARRAY[id] AS path,false AS cycle FROM folders WHERE id=$1 UNION ALL SELECT f.id,f.parent_id,f.personal_owner_id,f.slot,w.depth+1,w.path||f.id,f.id=ANY(w.path) FROM folders f JOIN w ON f.id=w.parent_id WHERE NOT w.cycle AND w.depth<$2) SELECT id,parent_id,personal_owner_id,slot,depth,cycle FROM w ORDER BY depth DESC LIMIT 1",
                  [v.id, v.maxDepth + 1],
                )
              ).rows,
          ));
        if (!rows.length) throw new StoreError("not-found");
        const top = rows[0];
        if (top.cycle || top.depth > v.maxDepth || top.parent_id !== null)
          throw new StoreError("read-budget-exceeded");
        return {
          slot: top.slot ?? null,
          personalOwnerId: top.personal_owner_id ?? null,
        };
      },
      /**
       * The slots of a folder and of each ancestor up to its root, nearest
       * first (null where a folder has none). A Personal root, which carries
       * no slot, answers `PERSONAL_ROOT_MARK` (DG-297), so the last entry
       * names the area: `public-root`, `catalog-root` (DG-299),
       * `personal-root`, or null for a team tree. A folder proposal (DG-128)
       * goes into the Public area, or (a catalog entry) into the Catalog.
       */
      async areaSlots(v) {
        input(v, ["tenantId", "id", "maxDepth"]);
        uuid(v.id);
        if (
          !Number.isSafeInteger(v.maxDepth) ||
          v.maxDepth < 0 ||
          v.maxDepth > 256
        )
          bad();
        const rows = (
          await tx.query(
            `${areaWalkSql("$1", "$2")} SELECT parent_id,slot,personal_owner_id IS NOT NULL AS personal_root,depth,cycle FROM w ORDER BY depth`,
            [v.id, v.maxDepth + 1],
          )
        ).rows;
        if (!rows.length) throw new StoreError("not-found");
        const top = rows[rows.length - 1];
        if (top.cycle || top.depth > v.maxDepth || top.parent_id !== null)
          throw new StoreError("read-budget-exceeded");
        return rows.map((r) =>
          r.personal_root ? PERSONAL_ROOT_MARK : (r.slot ?? null),
        );
      },
      readAncestry(v) {
        return walk(v, false);
      },
      readSubtree(v) {
        return walk(v, true);
      },
      /**
       * The folders in the Trash at any depth below living folders (`readSubtree`), which leaves
       * them out: they keep their place, so they move with the folder above them. A folder below
       * one in the Trash counts whatever its own mark says.
       */
      async listTrashedSubfolderIds({
        tenantId,
        folderIds,
        maxDepth,
        maxNodes,
      }) {
        integer(maxDepth, 256);
        integer(maxNodes, 10000);
        if (!Array.isArray(folderIds) || folderIds.length > 10000) bad();
        folderIds.forEach(uuid);
        uuid(tenantId);
        const rows = (
          await tx.query(
            "WITH RECURSIVE gone AS (SELECT f.id,1 AS depth FROM folders f WHERE f.parent_id=ANY($1::uuid[]) AND f.deleted_at IS NOT NULL UNION ALL SELECT f.id,g.depth+1 FROM folders f JOIN gone g ON f.parent_id=g.id WHERE g.depth<=$2) SELECT id,depth FROM gone ORDER BY depth,id LIMIT $3",
            [folderIds, maxDepth, maxNodes + 1],
          )
        ).rows;
        if (rows.length > maxNodes || rows.some((r) => r.depth > maxDepth))
          throw new StoreError("read-budget-exceeded");
        reserveMetadata(BigInt(rows.length) * 36n);
        return rows.map((r) => r.id);
      },
    },
    revisions: {
      async scanHistoryIds(v) {
        input(v, ["tenantId", "documentId", "position", "limit"]);
        uuid(v.documentId);
        integer(v.limit, 100);
        if (v.position !== null) {
          if (
            !v.position ||
            Object.getPrototypeOf(v.position) !== Object.prototype ||
            Object.keys(v.position).length !== 2 ||
            !/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{6}Z$/.test(
              v.position.createdAt,
            )
          )
            bad();
          uuid(v.position.id);
        }
        await document(v.tenantId, v.documentId);
        const params = [
          v.documentId,
          v.position?.createdAt ?? null,
          v.position?.id ?? null,
          v.limit + 1,
        ];
        const count = (
          await tx.query(
            "SELECT count(*)::bigint AS n FROM (SELECT id FROM revisions WHERE document_id=$1 AND ($2::timestamptz IS NULL OR (created_at,id)<($2::timestamptz,$3::uuid)) ORDER BY created_at DESC,id DESC LIMIT $4) candidates",
            params,
          )
        ).rows[0].n;
        reserveMetadata(BigInt(count) * 63n);
        const rows = (
          await tx.query(
            `SELECT id,to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS position_time FROM revisions WHERE document_id=$1 AND ($2::timestamptz IS NULL OR (created_at,id)<($2::timestamptz,$3::uuid)) ORDER BY created_at DESC,id DESC LIMIT $4`,
            params,
          )
        ).rows;
        const selected = rows.slice(0, v.limit),
          last = selected.at(-1),
          exhausted = rows.length <= v.limit;
        return {
          ids: selected.map((row) => row.id),
          exhausted,
          nextPosition: exhausted
            ? null
            : { createdAt: last.position_time, id: last.id },
        };
      },
      async preflightRenderRecord(v) {
        input(v, [
          "tenantId",
          "documentId",
          "revisionId",
          "knownCatalogReferences",
          "knownAssetIds",
          "maxSourceBytes",
          "maxNewCatalogEntries",
          "maxNewAssets",
        ]);
        uuid(v.documentId);
        uuid(v.revisionId);
        if (
          !Array.isArray(v.knownCatalogReferences) ||
          v.knownCatalogReferences.length > 1000 ||
          v.knownCatalogReferences.some(
            (r) => typeof r !== "string" || r.length > 4096,
          ) ||
          !Array.isArray(v.knownAssetIds) ||
          v.knownAssetIds.length > 500
        )
          bad();
        v.knownAssetIds.forEach(uuid);
        for (const [k, max] of Object.entries({
          maxSourceBytes: 2000000,
          maxNewCatalogEntries: 1000,
          maxNewAssets: 500,
        }))
          if (!Number.isSafeInteger(v[k]) || v[k] < 0 || v[k] > max) bad();
        // DG-625: a revision a scan page prefetched answers its first check
        // (nothing known yet) from the page's measures, without a statement.
        const r = (
          await ask(
            perRow.renderPreflight(
              v.documentId,
              v.revisionId,
              v.knownCatalogReferences,
              v.knownAssetIds,
            ),
          )
        ).rows[0];
        if (!r) throw new StoreError("not-found");
        if (
          BigInt(r.source_bytes) > BigInt(v.maxSourceBytes) ||
          BigInt(r.new_catalog_entries) > BigInt(v.maxNewCatalogEntries) ||
          BigInt(r.new_assets) > BigInt(v.maxNewAssets)
        )
          throw new StoreError("read-budget-exceeded");
        return {
          sourceBytes: r.source_bytes,
          newCatalogEntries: r.new_catalog_entries,
          newAssets: r.new_assets,
        };
      },
      async listCompleteHistoryIds({ tenantId, documentId, maxNodes }) {
        uuid(tenantId);
        uuid(documentId);
        integer(maxNodes, 10000);
        const n = (
          await tx.query(
            "SELECT count(*)::bigint AS n FROM revisions WHERE document_id=$1",
            [documentId],
          )
        ).rows[0].n;
        if (BigInt(n) > BigInt(maxNodes))
          throw new StoreError("read-budget-exceeded");
        reserveMetadata(BigInt(n) * 36n);
        return (
          await tx.query(
            "SELECT id FROM revisions WHERE document_id=$1 ORDER BY id LIMIT $2",
            [documentId, maxNodes + 1],
          )
        ).rows.map((r) => r.id);
      },
      getCompleteRecord(v) {
        return complete(v, false);
      },
      readCompleteHistory(v) {
        return complete(v, true);
      },
    },
    assets: {
      async listDocumentRevisionLinks(v) {
        input(v, ["tenantId", "documentId", "assetId", "maxLinks"]);
        uuid(v.documentId);
        uuid(v.assetId);
        integer(v.maxLinks, 10000);
        await document(v.tenantId, v.documentId);
        const count = (
          await tx.query(
            "SELECT count(*)::bigint AS n FROM revision_assets a JOIN revisions r ON r.id=a.revision_id WHERE a.asset_id=$1 AND r.document_id=$2",
            [v.assetId, v.documentId],
          )
        ).rows[0].n;
        if (BigInt(count) > BigInt(v.maxLinks))
          throw new StoreError("read-budget-exceeded");
        reserveMetadata(BigInt(count) * 36n);
        return (
          await tx.query(
            "SELECT a.revision_id FROM revision_assets a JOIN revisions r ON r.id=a.revision_id WHERE a.asset_id=$1 AND r.document_id=$2 ORDER BY a.revision_id LIMIT $3",
            [v.assetId, v.documentId, v.maxLinks + 1],
          )
        ).rows.map((row) => row.revision_id);
      },
      /**
       * The image object `id` and its link to `revisionId`:
       * `{...asset, link}` (see `getRevisionLink`). Only that one link is
       * read, never the object's links to other revisions, so neither the
       * cost nor the answer depends on how many revisions elsewhere in the
       * tenant link the same object (DG-145 review: a person who saves a
       * copy of a readable image a thousand times must not make the image
       * fail to load for everyone else).
       */
      async getWithRevisionLink(v) {
        input(v, ["tenantId", "id", "revisionId"]);
        uuid(v.id);
        uuid(v.revisionId);
        await size("asset_objects", v.id);
        // `assets.get`, through `ask`: a set prefetch may answer it.
        const a = requireRow((await ask(perRow.asset(v.id))).rows[0]);
        return { ...a, link: await revisionLink(v) };
      },
      /**
       * The link of image object `id` to `revisionId` alone, through the
       * (revision_id, asset_id) primary key: `{revisionId, documentId,
       * actorId, ownerId}`, the revision's document, its actor and that
       * document's owner (both checked subjects of the tenant), the link's
       * bytes charged first. No such link is `not-found`.
       */
      async getRevisionLink(v) {
        input(v, ["tenantId", "id", "revisionId"]);
        uuid(v.id);
        uuid(v.revisionId);
        return revisionLink(v);
      },
    },
    catalogs: {
      async readRegistrationSlots(v) {
        input(v, ["tenantId", "descriptors", "maxSlots"]);
        integer(v.maxSlots, 192);
        if (!Array.isArray(v.descriptors) || v.descriptors.length > v.maxSlots)
          bad();
        const seen = new Set(),
          slots = [];
        for (const descriptor of v.descriptors) {
          let d;
          try {
            d = validateCatalogSourceDescriptor(descriptor);
          } catch {
            bad();
          }
          const key = JSON.stringify([d.role, d.vendor]);
          if (seen.has(key)) bad();
          seen.add(key);
          const r = row(
            (
              await tx.query(
                "SELECT document_id,generation FROM catalog_registrations WHERE role=$1 AND vendor IS NOT DISTINCT FROM $2",
                [d.role, d.vendor],
              )
            ).rows[0],
          );
          if (r) {
            const doc = await document(v.tenantId, r.documentId);
            if (
              doc.visibility !== "shared" ||
              doc.kind !== "catalog-entry" ||
              JSON.stringify(doc.catalogSource) !== JSON.stringify(d)
            )
              inconsistent();
          }
          slots.push({
            descriptor: { ...d },
            documentId: r?.documentId ?? null,
            generation: r?.generation ?? null,
          });
        }
        return { slots, complete: true };
      },
      /**
       * DG-129, DG-297: the live catalog-entry documents the person owns
       * anywhere in their own Personal area (any folder, nested ones
       * included, down to maxDepth below the root; before DG-297 only
       * directly in Personal/Catalog), one per (role, vendor): the one whose
       * head changed last. They never hold a registration (only
       * Public/Catalog registers); they are the person's own overlay on the
       * Public catalog. A catalog entry someone else placed in a folder of
       * this person's area is not theirs and never counts. More than
       * maxDocuments slots is `complete: false`.
       */
      async readOwnCatalogDocuments(v) {
        input(v, ["tenantId", "ownerId", "maxDepth", "maxDocuments"]);
        uuid(v.ownerId);
        if (
          !Number.isSafeInteger(v.maxDepth) ||
          v.maxDepth < 0 ||
          v.maxDepth > 256
        )
          bad();
        integer(v.maxDocuments, 192);
        const rows = (
          await tx.query(
            "WITH RECURSIVE area(id,depth) AS (SELECT f.id,0 FROM folders f WHERE f.personal_owner_id=$1 UNION SELECT c.id,a.depth+1 FROM folders c JOIN area a ON c.parent_id=a.id WHERE a.depth<$2) SELECT DISTINCT ON (c.role,c.vendor) d.id AS document_id,c.role,c.vendor FROM documents d JOIN catalog_source_descriptors c ON c.document_id=d.id JOIN revisions r ON r.id=d.head_revision_id WHERE d.deleted_at IS NULL AND d.kind='catalog-entry' AND d.owner_id=$1 AND d.folder_id IN (SELECT id FROM area) ORDER BY c.role,c.vendor NULLS FIRST,r.created_at DESC,d.id LIMIT $3",
            [v.ownerId, v.maxDepth, v.maxDocuments + 1],
          )
        ).rows.map(row);
        if (rows.length > v.maxDocuments)
          return { documents: [], complete: false };
        const documents = [];
        for (const r of rows) {
          const d = validateCatalogSourceDescriptor({
            format: "atlas-catalog-v1",
            role: r.role,
            vendor: r.vendor,
          });
          const doc = await document(v.tenantId, r.documentId);
          if (
            doc.kind !== "catalog-entry" ||
            JSON.stringify(doc.catalogSource) !== JSON.stringify(d)
          )
            inconsistent();
          documents.push({
            documentId: r.documentId,
            headRevisionId: doc.headRevisionId,
            descriptor: { ...d },
          });
        }
        return { documents, complete: true };
      },
      /**
       * DG-129: candidates for the catalog files shared with the person (the
       * catalog page's "Mine" scope): live catalog-entry documents without a
       * registration, in a folder tree a grant to the person, their groups
       * or everyone signed in reaches, or one they own, but not their own
       * files (`readOwnCatalogDocuments`: one they own anywhere in their own
       * Personal area, DG-297). Newest head first; the
       * caller decides each one under policy. More than maxDocuments is
       * `complete: false` with the newest maxDocuments.
       */
      async readSharedCatalogCandidates(v) {
        input(v, [
          "tenantId",
          "subjectId",
          "objectId",
          "groupIds",
          "maxDepth",
          "maxDocuments",
        ]);
        uuid(v.subjectId);
        uuid(v.objectId);
        integer(v.maxDepth, 64);
        integer(v.maxDocuments, 192);
        if (!Array.isArray(v.groupIds) || v.groupIds.length > 10000) bad();
        const groups = v.groupIds.filter(
          (g) => typeof g === "string" && UUID.test(g),
        );
        const rows = (
          await tx.query(
            "WITH RECURSIVE mine AS (SELECT g.folder_id FROM folder_grants g WHERE g.tenant_id=$1 AND ((g.principal_type='user' AND g.object_id=$2) OR (g.principal_type='group' AND g.object_id=ANY($3::uuid[])) OR (g.principal_type='everyone-signed-in' AND g.object_id=$1)) UNION SELECT o.folder_id FROM folder_owners o WHERE o.subject_id=$4), tree(id,depth) AS (SELECT f.id,0 FROM folders f WHERE f.id IN (SELECT folder_id FROM mine) UNION SELECT c.id,t.depth+1 FROM folders c JOIN tree t ON c.parent_id=t.id WHERE t.depth<$5), own_area(id,depth) AS (SELECT f.id,0 FROM folders f WHERE f.personal_owner_id=$4 UNION SELECT c.id,a.depth+1 FROM folders c JOIN own_area a ON c.parent_id=a.id WHERE a.depth<$5) SELECT DISTINCT d.id AS document_id,c.role,c.vendor,r.created_at FROM documents d JOIN catalog_source_descriptors c ON c.document_id=d.id JOIN revisions r ON r.id=d.head_revision_id JOIN folders f ON f.id=d.folder_id WHERE d.deleted_at IS NULL AND d.kind='catalog-entry' AND d.folder_id IN (SELECT id FROM tree) AND NOT EXISTS(SELECT 1 FROM catalog_registrations x WHERE x.document_id=d.id) AND NOT (d.owner_id=$4 AND d.folder_id IN (SELECT id FROM own_area)) ORDER BY r.created_at DESC,d.id LIMIT $6",
            [
              v.tenantId,
              v.objectId,
              groups,
              v.subjectId,
              v.maxDepth,
              v.maxDocuments + 1,
            ],
          )
        ).rows.map(row);
        const documents = [];
        for (const r of rows.slice(0, v.maxDocuments)) {
          const d = validateCatalogSourceDescriptor({
            format: "atlas-catalog-v1",
            role: r.role,
            vendor: r.vendor,
          });
          const doc = await document(v.tenantId, r.documentId);
          if (
            doc.kind !== "catalog-entry" ||
            JSON.stringify(doc.catalogSource) !== JSON.stringify(d)
          )
            inconsistent();
          documents.push({
            documentId: r.documentId,
            headRevisionId: doc.headRevisionId,
            publicationId: doc.publicationId ?? null,
            descriptor: { ...d },
          });
        }
        return { documents, complete: rows.length <= v.maxDocuments };
      },
    },
  };
  return { readModels: api };
}
