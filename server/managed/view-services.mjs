import { StoreError } from "./store-errors.mjs";
import { createServiceContext, requireDecision } from "./service-context.mjs";
import {
  draftAccess,
  effectiveDocumentAccess,
  evaluatePolicy,
} from "./policy.mjs";
import { requireUuid } from "./facts.mjs";
import { projectSubjectDisplay, validateManagedModel } from "./projections.mjs";
import { DOCUMENT_BUDGETS } from "./document-references.mjs";
import { ASSET_KIND_IDS, assetKind } from "./asset-kinds.mjs";
import { inLibrarySql } from "./owned-charts.mjs";
import { notArchivedDraftSql } from "./archived-drafts.mjs";
// DG-487: the folder id and display path a person may see, as a search hit
// and MCP `find` give them.
import { visibleFolderId, visibleFolderPath } from "./read-services.mjs";
// DG-337: a batch reads the tenant's folder tree in one go up to the one
// tree bound every tree read uses; a larger tenant reads each asset's
// folders on its own, as before.
import { ROLE_MAP_FOLDERS } from "./role-map-cache.mjs";
// The six read counters of one facts load.
import { READ_BUDGET_COUNTERS } from "./repositories/read-models.mjs";
// DG-379: the sections that differ between two revisions of a document.
import { changedSections } from "./document-section-changes.mjs";

/**
 * DG-205: asset views. One `public.asset_views` row per real opening of an
 * asset, split by channel: `user` (a person opening it in the web app:
 * source `viewer`, `presentation`, `review`, or `embed:<documentId>` for an
 * asset shown inside another document) and `mcp` (a read through the hosted
 * MCP endpoint: the API key and tool recorded, source null).
 *
 * Recording (`record`, inside the caller's write transaction):
 * - A re-open by the same viewer on the same channel of the same document
 *   within 30 minutes of that row's `last_seen_at` extends it (`last_seen_at`
 *   and `duration_s`, the seconds since `started_at`); 30 minutes and one
 *   millisecond later it is a new row. The two channels never share a row.
 *   On the user channel `viewer`, `presentation` and `review` are one
 *   opening (switching to presentation extends the row, which keeps the
 *   source it was opened with); an embed is its own opening per containing
 *   document (`embed:<documentId>`), never merged with a direct open.
 *   Concurrent opens of one such key serialize on a transaction advisory
 *   lock, so they cannot both insert.
 * - An `embed:<pageId>` source is accepted only when the viewer may read
 *   the page (the same rule as reading an asset, below) and the page's
 *   current head (for a viewer who may author it) or current publication
 *   pins the asset, directly or through nested embeds up to the include
 *   depth (`reference_edges`, as "Used in" reads it). Anything else is
 *   `invalid-input`, exactly like a malformed source (`embedSourceAllowed`).
 * - `own` is true when the viewer owns the document and opened a draft (no
 *   publication). Own rows are stored but excluded from every count.
 * - The caller authorizes the read first; `record` never decides access.
 *
 * Reading (`forDocument`, `forDocuments`; both read-only):
 * - The asset is authorized exactly as GET /api/v1/documents/{id} (`document.read`
 *   on the head plus the authoring rule) or through its current publication
 *   (`publication.read`). Anything else, including an unknown or trashed
 *   document, is the same `not-found`; the batch omits such ids, so a caller
 *   learns nothing about assets they cannot open.
 * - Counts cover non-own rows with `started_at` inside the window (`Nd`,
 *   1 to 365 days, default 30d), measured on the service clock.
 * - Reader names (`readers`) are returned only to the document's owner, a
 *   folder owner of its folder (co-owners, and administrators in the Public
 *   area by the policy's own rule); for anyone else the key is absent.
 * - `bySource` never names a containing document the caller may not see:
 *   every `embed:<pageId>` row is counted in one `embed` bucket, except that
 *   a caller who gets the readers list keeps `embed:<pageId>` for each page
 *   they may read themselves (at most `EMBED_DETAIL_LIMIT` pages, the most
 *   viewed first; the rest are counted in `embed`).
 *
 * No audit row: views are per-person activity that grants nothing.
 */
export const DEDUP_MS = 30 * 60 * 1000;
/**
 * An MCP view write waits at most this long in the database (lock and
 * statement, from its transaction's first statement), so a blocked write
 * ends and frees its connection and its slot of the protocol's view cap.
 */
export const MCP_VIEW_LOCK_MS = 1000;
export const MCP_VIEW_STATEMENT_MS = 1500;
export const BATCH_LIMIT = 100;
export const READERS_LIMIT = 200;
export const EMBED_DETAIL_LIMIT = 100;
/** Embeds nest at most this deep below the containing page. */
export const EMBED_DEPTH = DOCUMENT_BUDGETS.includeDepth + 1;
export const DEFAULT_WINDOW = "30d";
export const USER_SOURCE =
  /^(viewer|presentation|review|embed:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
/** The MCP tools whose successful read is a view. */
export const READ_TOOLS = Object.freeze([
  "diagram_read",
  "document_read",
  "document_read_flattened",
  "published_read",
  "publication_read",
]);

/**
 * DG-335 E2a: the tool name an MCP visit (the `activity` facade's `visit`
 * verb, reader-marks-services.mjs) records its view under. Not a read tool:
 * the protocol's read hook never records for it; the visit records its own.
 */
export const MCP_VISIT_TOOL = "activity";

const invalid = () => new StoreError("invalid-input");
/**
 * DG-487 recent work (`recent`, GET /api/v1/me/recent; the contract's
 * "Recent work (DG-487)"): one item per document, the later of the person's
 * newest view (`user` channel, not an embed; `last_seen_at`) and newest
 * revision (`actor_id`, any kind; `created_at`), newest first.
 */
export const RECENT_DEFAULT_LIMIT = 9;
export const RECENT_MAX_LIMIT = 50;
/** Distinct documents scanned per source (views, revisions), lowest id first. */
export const RECENT_SCAN_CAP = 5000;
/**
 * Asset kinds recent work never lists, with or without `kind` (owner
 * decision 2026-11-30, "Leave images out"): images and brand templates.
 * The statement leaves them out before its LIMIT, so they never use up a
 * page; statistics still count them.
 */
export const RECENT_EXCLUDED_KINDS = Object.freeze([
  "image",
  "story-template",
  // DG-547: a theme package too, published or a person's draft of one: it opens from its theme
  // in the Design area.
  "design-package",
]);
export const RECENT_ACTIONS = Object.freeze([
  "opened",
  "edited",
  "assistant-edited",
]);
const MICROS = /^(0|[1-9][0-9]{0,17})$/;

/**
 * The candidate statement. $1 person, $2 kind or null, $3 only
 * assistant-edited, $4 and $5 the position (microsecond epoch text and
 * document id, both null on the first page), $6 how many, $7 the scan cap,
 * $8 the kinds never listed (RECENT_EXCLUDED_KINDS).
 * Each source is a skip scan of the person's distinct documents (one index
 * probe per document: `asset_views_dedup`, `revisions_actor_document`), then
 * one probe per document for its newest row. The skip scan's order (document,
 * then channel; document, then newest) is one only those two indexes give:
 * ordered by document alone the planner walked `asset_views_document` and
 * filtered out everyone else's rows (DB suite managed-recent-work).
 */
export const RECENT_CANDIDATES_SQL = `WITH RECURSIVE
  vd(document_id, n) AS (
    (SELECT a.document_id, 1 FROM public.asset_views a
      WHERE a.viewer_id=$1 ORDER BY a.document_id, a.channel LIMIT 1)
    UNION ALL
    SELECT (SELECT a.document_id FROM public.asset_views a
             WHERE a.viewer_id=$1 AND a.document_id>vd.document_id
             ORDER BY a.document_id, a.channel LIMIT 1), vd.n+1
      FROM vd WHERE vd.document_id IS NOT NULL AND vd.n<$7
  ),
  rd(document_id, n) AS (
    (SELECT r.document_id, 1 FROM public.revisions r
      WHERE r.actor_id=$1 ORDER BY r.document_id, r.created_at DESC LIMIT 1)
    UNION ALL
    SELECT (SELECT r.document_id FROM public.revisions r
             WHERE r.actor_id=$1 AND r.document_id>rd.document_id
             ORDER BY r.document_id, r.created_at DESC LIMIT 1), rd.n+1
      FROM rd WHERE rd.document_id IS NOT NULL AND rd.n<$7
  ),
  seen AS (
    SELECT vd.document_id, v.at FROM vd CROSS JOIN LATERAL (
      SELECT a.last_seen_at AS at FROM public.asset_views a
       WHERE a.viewer_id=$1 AND a.document_id=vd.document_id
         AND a.channel='user' AND a.source NOT LIKE 'embed:%'
       ORDER BY a.last_seen_at DESC LIMIT 1) v
     WHERE vd.document_id IS NOT NULL
  ),
  saved AS (
    SELECT rd.document_id, e.at, e.kind FROM rd CROSS JOIN LATERAL (
      SELECT r.created_at AS at, r.revision_kind AS kind FROM public.revisions r
       WHERE r.actor_id=$1 AND r.document_id=rd.document_id
         AND NOT EXISTS (SELECT 1 FROM public.revision_conversions c
           WHERE c.document_id=r.document_id AND c.saved_at=r.created_at)
       ORDER BY r.created_at DESC LIMIT 1) e
     WHERE rd.document_id IS NOT NULL
  ),
  merged AS (
    SELECT coalesce(s.document_id, e.document_id) AS document_id,
           greatest(s.at, e.at) AS at, s.at AS seen_at,
           CASE WHEN e.at IS NOT NULL AND (s.at IS NULL OR e.at>=s.at)
                THEN CASE WHEN e.kind='mcp' THEN 'assistant-edited' ELSE 'edited' END
                ELSE 'opened' END AS action
      FROM seen s FULL JOIN saved e ON e.document_id=s.document_id
  ),
  picked AS (
    SELECT m.document_id, m.at, m.seen_at, m.action, d.kind, d.title,
           d.owner_id, d.head_revision_id, d.publication_id
      FROM merged m JOIN public.documents d ON d.id=m.document_id
     WHERE d.deleted_at IS NULL
       AND ${inLibrarySql("d")}
       AND ${notArchivedDraftSql("d")}
       AND d.kind <> ALL($8::text[])
       AND ($2::text IS NULL OR d.kind=$2::text)
       AND (NOT $3::boolean OR m.action='assistant-edited')
       AND ($4::bigint IS NULL
         OR (floor(extract(epoch FROM m.at)*1000000)::bigint, m.document_id)
            < ($4::bigint, $5::uuid))
     ORDER BY m.at DESC, m.document_id DESC
     LIMIT $6
  )
SELECT p.document_id, p.kind, p.title, p.owner_id, o.display_name AS owner_name,
       p.action, floor(extract(epoch FROM p.at)*1000000)::bigint::text AS us,
       p.seen_at, coalesce(ha.content_hash, h.content_hash) AS head_hash, p.publication_id,
       pub.created_at AS published_at, pub.author_id AS published_by,
       pub.approver_id AS approved_by, coalesce(pa.content_hash, pr.content_hash) AS published_hash,
       md.status AS published_title_status, md.title AS published_title
  FROM picked p
  JOIN public.subjects o ON o.id=p.owner_id
  JOIN public.revisions h ON h.id=p.head_revision_id
  LEFT JOIN public.revision_conversions hc ON hc.revision_id=h.id
  LEFT JOIN public.revisions ha ON ha.id=hc.authored_revision_id
  LEFT JOIN public.publications pub ON pub.id=p.publication_id
  LEFT JOIN public.revisions pr ON pr.id=pub.revision_id
  LEFT JOIN public.revision_conversions pc ON pc.revision_id=pr.id
  LEFT JOIN public.revisions pa ON pa.id=pc.authored_revision_id
  LEFT JOIN public.publication_display_metadata md ON md.publication_id=pub.id
 ORDER BY p.at DESC, p.document_id DESC`;

/** `limit` of a recent read: 1 to 50, default 9; anything else invalid-input. */
export function recentLimit(value) {
  if (value === undefined || value === null) return RECENT_DEFAULT_LIMIT;
  const limit =
    typeof value === "string" && /^[1-9][0-9]{0,2}$/.test(value)
      ? Number(value)
      : value;
  if (!Number.isInteger(limit) || limit < 1 || limit > RECENT_MAX_LIMIT)
    throw invalid();
  return limit;
}
/**
 * `kind` of a recent read: one asset kind recent lists, or absent; an
 * excluded kind (RECENT_EXCLUDED_KINDS) is invalid-input.
 */
export function recentKind(value) {
  if (value === undefined || value === null) return null;
  if (!ASSET_KIND_IDS.includes(value) || RECENT_EXCLUDED_KINDS.includes(value))
    throw invalid();
  return value;
}
/** `by` of a recent read: `assistant` or absent. */
export function recentBy(value) {
  if (value === undefined || value === null) return null;
  if (value !== "assistant") throw invalid();
  return value;
}
const RECENT_ITEM_KEYS = Object.freeze([
  "documentId",
  "kind",
  "title",
  "folderId",
  "place",
  "lastAction",
  "at",
  "unseen",
  "unpublishedChanges",
  "changedSinceVisit",
  "owner",
]);
const UUID_TEXT =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/**
 * The shape of one `RecentItem` (the OpenAPI model follows in a later step
 * of DG-487, so the service checks its own answer); a mismatch is a server
 * defect, never a partial answer.
 */
export function requireRecentItem(item) {
  const ok =
    Object.keys(item).every((key) => RECENT_ITEM_KEYS.includes(key)) &&
    UUID_TEXT.test(item.documentId) &&
    ASSET_KIND_IDS.includes(item.kind) &&
    !RECENT_EXCLUDED_KINDS.includes(item.kind) &&
    typeof item.title === "string" &&
    item.title.length > 0 &&
    (item.folderId === null || UUID_TEXT.test(item.folderId)) &&
    typeof item.place === "string" &&
    RECENT_ACTIONS.includes(item.lastAction) &&
    typeof item.at === "string" &&
    !Number.isNaN(Date.parse(item.at)) &&
    ["unseen", "unpublishedChanges", "changedSinceVisit"].every(
      (key) => typeof item[key] === "boolean",
    ) &&
    (item.owner === undefined ||
      (UUID_TEXT.test(item.owner.id) &&
        typeof item.owner.displayName === "string"));
  if (!ok) throw new TypeError("recent-item-invalid");
  return item;
}
/** The ISO time (milliseconds, as every other time of the API) of a microsecond epoch. */
const microsIso = (us) => new Date(Number(BigInt(us) / 1000n)).toISOString();

const SKIPPED = Object.freeze([
  "forbidden",
  "not-found",
  "invalid-scope",
  "dependency-denied",
  "audience-unproven",
]);
const refused = (e) =>
  e?.name === "StoreError" && ["not-found", "invalid-input"].includes(e.code);

/** `30d` style window to its length in days; anything else is invalid-input. */
export function parseWindow(value = DEFAULT_WINDOW) {
  const m =
    typeof value === "string" ? /^([1-9][0-9]{0,2})d$/.exec(value) : null;
  const days = m ? Number(m[1]) : 0;
  if (days < 1 || days > 365) throw invalid();
  return { window: `${days}d`, days };
}

/** A user-channel source string, or invalid-input. */
export function requireUserSource(source = "viewer") {
  if (typeof source !== "string" || !USER_SOURCE.test(source)) throw invalid();
  return source;
}

const iso = (value) => (value === null ? null : new Date(value).toISOString());

/**
 * DG-379 (RS-33 contract 3 section 4): "changed since your last visit".
 *
 * - The view shown is the revision the request names (`publicationId` or
 *   `revisionId`, at most one; neither: the head when the caller may author
 *   it, else the current publication), authorized exactly as a visit of it.
 * - The current view began at the `started_at` of the caller's own open
 *   view of the document: their latest `user` channel row, not an embed,
 *   last seen at most 30 minutes ago (the row a visit now would extend);
 *   with none, now.
 * - The previous view is the caller's latest `user` channel row of the
 *   document, not an embed, that ended (`last_seen_at`) more than 30 minutes
 *   before the current one began. Only the caller's own rows are read.
 * - Nothing is shown (`previous: null`, `changed: []`) for an asset that is
 *   not a Markdown document, when there is no previous view, when it showed
 *   the same revision, when it was the owner's own draft view (`own`, so an
 *   owner who edited their draft since is not told about their own edits),
 *   when the view shown is the owner's own draft, and when no section's text
 *   differs. Otherwise `previous` is that view's revision and end time and
 *   `changed` the heading ids of the shown revision whose sections differ,
 *   in document order (document-section-changes.mjs).
 */
export function previousViewCutoff(currentStartedAt, now) {
  const start =
    currentStartedAt === null || currentStartedAt === undefined
      ? now
      : Math.min(new Date(currentStartedAt).getTime(), now);
  return new Date(start - DEDUP_MS);
}

export function sinceVisitAnswer({
  documentId,
  revisionId,
  ownShown = false,
  previous = null,
  before,
  after,
}) {
  const nothing = { documentId, revisionId, previous: null, changed: [] };
  if (
    ownShown ||
    previous === null ||
    previous.own ||
    previous.revisionId === null ||
    previous.revisionId === revisionId ||
    typeof before !== "string" ||
    typeof after !== "string"
  )
    return nothing;
  const changed = changedSections(before, after);
  if (changed.length === 0) return nothing;
  return {
    documentId,
    revisionId,
    previous: {
      revisionId: previous.revisionId,
      endedAt: new Date(previous.endedAt).toISOString(),
    },
    changed,
  };
}

const utf8 = new TextDecoder("utf-8");
const plain = (row) => ({
  total: Number(row?.total ?? 0),
  uniqueViewers: Number(row?.viewers ?? 0),
  byChannel: {
    user: Number(row?.user_n ?? 0),
    mcp: Number(row?.mcp_n ?? 0),
  },
  lastViewedAt: iso(row?.last ?? null),
});

export function createViewServices(config) {
  const c = config.context ?? createServiceContext(config);

  /**
   * DG-337: a batch (`forDocuments`) reads the tenant's folder tree once, so
   * every asset's folder decision answers from memory: every folder of the
   * tenant with its owners, grants and owners' people, in one set
   * statement, entered into this read transaction's shared reads
   * (`folders.prefetchTree`). Each asset's facts load then answers its
   * folder chain from memory, still charged to its own budget, and the
   * policy decides every asset from the same facts as before. Nothing is
   * entered past `ROLE_MAP_FOLDERS` folders or without a batched folder read
   * (each asset's folders are then read on its own).
   */
  async function prefetchTree(tx, state) {
    const reads = tx.readModels?.withMetadataBudget({
      maxBytes: state.readBudget.metadataBytes,
      repeatable: true,
      shared: true,
    });
    if (typeof reads?.folders?.prefetchTree !== "function") return;
    await reads.folders.prefetchTree({
      tenantId: c.settings.tenantId,
      maxFolders: ROLE_MAP_FOLDERS,
    });
  }

  /**
   * DG-337: the rows every asset's facts load reads (document, head revision
   * and its pinned closure, publications), for all of `ids` at once, entered
   * into this read transaction's prefetch: each load then answers them
   * from memory, charged and refused exactly as its own reads would be.
   * Nothing without the set read (`documents.prefetchRecords`): each
   * asset's rows are then read on its own.
   */
  async function prefetchRecords(tx, state, ids) {
    const reads = tx.readModels?.withMetadataBudget({
      maxBytes: state.readBudget.metadataBytes,
      repeatable: true,
      shared: true,
    });
    if (typeof reads?.documents?.prefetchRecords !== "function") return;
    await reads.documents.prefetchRecords({
      tenantId: c.settings.tenantId,
      ids,
      budget: Object.fromEntries(
        READ_BUDGET_COUNTERS.map((k) => [k, String(state.readBudget[k])]),
      ),
    });
  }

  /** Whether a decision allows; a skipped denial is false, anything else throws. */
  function allows(decision) {
    if (decision.allowed) return true;
    if (SKIPPED.includes(decision.code)) return false;
    requireDecision(decision);
    return false;
  }
  async function factsOrNull(tx, actor, state, action, resource) {
    try {
      return await c.load(tx, actor, state, action, resource);
    } catch (e) {
      if (refused(e)) return null;
      throw e;
    }
  }
  const decide = (facts, actor, state, action, resource) =>
    allows(
      evaluatePolicy({
        facts,
        actor,
        now: state.now,
        action,
        resource,
        operation: {},
      }),
    );

  /**
   * The document as this caller may read it (head with the authoring rule,
   * or its current publication): `{ d, access }` or null. `access` is the
   * caller's folder access, for the names rule; `head` is true when the
   * caller may read (author) the head.
   */
  async function readable(tx, actor, state, documentId) {
    const facts = await factsOrNull(tx, actor, state, "document.read", {
        kind: "document",
        id: documentId,
      }),
      d = facts?.documents?.[documentId];
    if (!d || d.deletedAt != null) return null;
    const access = effectiveDocumentAccess({
      facts,
      actor,
      now: state.now,
      documentId: d.id,
    });
    const ok = allows(access);
    if (
      ok &&
      decide(facts, actor, state, "document.read", {
        kind: "document",
        id: documentId,
        revisionId: d.headRevisionId,
      }) &&
      (d.visibility === "private"
        ? d.authorId === actor.id
        : ["contributor", "folder-owner"].includes(access.role))
    )
      return { d, access: access.role, head: true };
    if (d.publicationId) {
      const resource = { kind: "publication", id: d.publicationId },
        pub = await factsOrNull(tx, actor, state, "publication.read", resource);
      if (
        pub &&
        decide(pub, actor, state, "publication.read", resource) &&
        pub.publications[d.publicationId]?.documentId === documentId
      )
        return { d, access: ok ? access.role : null, head: false };
    }
    return null;
  }
  const namesAllowed = (actor, readableDocument) =>
    readableDocument.d.ownerId === actor.id ||
    readableDocument.access === "folder-owner";

  /**
   * Whether `source` may be recorded for this viewer opening `documentId`:
   * any non-embed source; `embed:<pageId>` only when the viewer may read the
   * page and the page's current head (only for a viewer who may author it)
   * or current publication pins the asset, directly or through nested
   * embeds (`EMBED_DEPTH`).
   */
  async function embedSourceAllowed(tx, actor, state, documentId, source) {
    if (!source.startsWith("embed:")) return true;
    const pageId = source.slice("embed:".length);
    if (pageId === documentId) return false;
    const page = await readable(tx, actor, state, pageId);
    if (!page) return false;
    const { rows } = await tx.query(
      `WITH RECURSIVE reach(id, depth) AS (
         SELECT e.target_document_id, 1
           FROM public.reference_edges e
           JOIN public.documents d ON d.id=e.source_document_id
          WHERE e.source_document_id=$1 AND d.deleted_at IS NULL
            AND ((e.role='head' AND e.revision_id=d.head_revision_id AND $3::boolean)
              OR (e.role='publication' AND e.publication_id=d.publication_id))
         UNION
         SELECT e.target_document_id, r.depth + 1
           FROM reach r
           JOIN public.reference_edges e ON e.source_document_id=r.id
           JOIN public.documents d ON d.id=e.source_document_id
          WHERE r.depth < $4 AND d.deleted_at IS NULL
            AND ((e.role='head' AND e.revision_id=d.head_revision_id)
              OR (e.role='publication' AND e.publication_id=d.publication_id))
       )
       SELECT EXISTS (SELECT 1 FROM reach WHERE id=$2) AS pinned`,
      [pageId, documentId, page.head, EMBED_DEPTH],
    );
    return rows[0]?.pinned === true;
  }

  /**
   * The visit of a document whose references are not followed (a diagram,
   * component or image; DG-205): true when the caller may read it and the
   * visit names its current publication, a publication of it while the
   * caller may author it, or one of its revisions while the caller may
   * author it. A Markdown document (references followed) is never accepted
   * here: its visit is authorized by its references read.
   */
  async function openedWithoutParts(tx, actor, state, documentId, shown) {
    const found = await readable(tx, actor, state, documentId);
    // DG-288: a story follows its references but has no references read
    // (`requireFollows`), so its visit is authorized here as before.
    if (
      !found ||
      (assetKind(found.d.kind)?.references === "follow" &&
        assetKind(found.d.kind)?.format !== "story")
    )
      return false;
    if (shown.publicationId) {
      if (shown.publicationId === found.d.publicationId) return true;
      if (!found.head) return false;
      const { rows } = await tx.query(
        `SELECT 1 FROM public.publications WHERE id=$1 AND document_id=$2`,
        [shown.publicationId, documentId],
      );
      return rows.length === 1;
    }
    if (!found.head) return false;
    const { rows } = await tx.query(
      `SELECT 1 FROM public.revisions WHERE id=$1 AND document_id=$2`,
      [shown.revisionId, documentId],
    );
    return rows.length === 1;
  }

  /**
   * `bySource` for this caller: `embed:<pageId>` kept only for a names
   * caller and a page they may read, every other embed in one `embed` bucket.
   */
  async function sourcesFor(tx, actor, state, rows, names) {
    const keep = new Set();
    if (names) {
      const pages = rows
        .filter((r) => r.source?.startsWith("embed:"))
        .sort((a, b) => b.n - a.n || (a.source < b.source ? -1 : 1))
        .slice(0, EMBED_DETAIL_LIMIT);
      for (const r of pages)
        if (await readable(tx, actor, state, r.source.slice("embed:".length)))
          keep.add(r.source);
    }
    const counts = new Map();
    for (const r of rows) {
      const source =
        r.source?.startsWith("embed:") && !keep.has(r.source)
          ? "embed"
          : r.source;
      const key = `${r.channel}\u0000${source ?? ""}`;
      const found = counts.get(key);
      if (found) found.count += r.n;
      else counts.set(key, { channel: r.channel, source, count: r.n });
    }
    return [...counts.values()].sort(
      (a, b) =>
        (a.channel < b.channel ? -1 : a.channel > b.channel ? 1 : 0) ||
        (a.source === null ? -1 : b.source === null ? 1 : 0) ||
        (a.source < b.source ? -1 : a.source > b.source ? 1 : 0),
    );
  }

  /**
   * Writes or extends one view row. `view`: `{viewerId, documentId,
   * publicationId?, revisionId?, channel, source?, apiKeyId?, tool?, at}`
   * where `at` is a Date. Returns `{ extended, own }`.
   */
  async function record(tx, view) {
    const { viewerId, documentId, channel, at } = view;
    requireUuid(viewerId);
    requireUuid(documentId);
    if (!(at instanceof Date) || Number.isNaN(at.getTime())) throw invalid();
    const publicationId = view.publicationId ?? null,
      revisionId = view.revisionId ?? null;
    if (publicationId !== null) requireUuid(publicationId);
    if (revisionId !== null) requireUuid(revisionId);
    let source = null,
      apiKeyId = null,
      tool = null;
    if (channel === "user") source = requireUserSource(view.source);
    else if (channel === "mcp") {
      apiKeyId = requireUuid(view.apiKeyId);
      tool = view.tool;
      if (!READ_TOOLS.includes(tool) && tool !== MCP_VISIT_TOOL)
        throw invalid();
    } else throw invalid();
    // One opening per viewer, channel and document; an embed inside another
    // page is its own opening per page, never part of a direct open.
    const embed = source?.startsWith("embed:") ? source : null;
    await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [
      `asset-view:${viewerId}:${documentId}:${channel}:${embed ?? ""}`,
    ]);
    const { rows: owners } = await tx.query(
      `SELECT owner_id FROM public.documents WHERE id=$1`,
      [documentId],
    );
    if (!owners.length) throw new StoreError("not-found");
    const own = owners[0].owner_id === viewerId && publicationId === null;
    const { rows: recent } = await tx.query(
      `SELECT id FROM public.asset_views
        WHERE viewer_id=$1 AND document_id=$2 AND channel=$3
          AND COALESCE(source LIKE 'embed:%', false) = ($6::text IS NOT NULL)
          AND ($6::text IS NULL OR source=$6::text)
          AND last_seen_at >= $4::timestamptz - make_interval(secs => $5)
          AND last_seen_at <= $4::timestamptz
        ORDER BY last_seen_at DESC LIMIT 1`,
      [viewerId, documentId, channel, at, DEDUP_MS / 1000, embed],
    );
    if (recent.length) {
      await tx.query(
        `UPDATE public.asset_views
            SET last_seen_at=$2::timestamptz,
                duration_s=GREATEST(0, floor(extract(epoch FROM ($2::timestamptz - started_at)))::int)
          WHERE id=$1`,
        [recent[0].id, at],
      );
      return { extended: true, own };
    }
    await tx.query(
      `INSERT INTO public.asset_views
              (document_id, publication_id, revision_id, viewer_id, channel,
               source, api_key_id, tool, own, started_at, last_seen_at)
       VALUES ($1, $2,
               COALESCE($3::uuid, (SELECT revision_id FROM public.publications WHERE id=$2)),
               $4, $5, $6, $7, $8, $9, $10::timestamptz, $10::timestamptz)`,
      [
        documentId,
        publicationId,
        revisionId,
        viewerId,
        channel,
        source,
        apiKeyId,
        tool,
        own,
        at,
      ],
    );
    return { extended: false, own };
  }

  /** The counts of one document (`detail`) or several, for one window. */
  async function totals(tx, ids, since) {
    const { rows } = await tx.query(
      `SELECT document_id, count(*)::int AS total,
              count(DISTINCT viewer_id)::int AS viewers,
              (count(*) FILTER (WHERE channel='user'))::int AS user_n,
              (count(*) FILTER (WHERE channel='mcp'))::int AS mcp_n,
              max(last_seen_at) AS last
         FROM public.asset_views
        WHERE document_id = ANY($1::uuid[]) AND own = false
          AND started_at >= $2::timestamptz
        GROUP BY document_id`,
      [ids, since],
    );
    return new Map(rows.map((r) => [r.document_id, r]));
  }
  const sinceOf = (state, days) => new Date(state.now - days * 86400000);

  /**
   * DG-379: the revision this caller is shown, authorized as a visit of it
   * (`openedWithoutParts`, any kind): `{ revisionId, publication }` or null.
   */
  async function shownRevision(tx, found, documentId, shown) {
    const publicationId =
      shown.publicationId ??
      (shown.revisionId === undefined && !found.head
        ? found.d.publicationId
        : undefined);
    if (publicationId) {
      if (publicationId !== found.d.publicationId && !found.head) return null;
      const { rows } = await tx.query(
        `SELECT revision_id FROM public.publications WHERE id=$1 AND document_id=$2`,
        [publicationId, documentId],
      );
      return rows.length === 1
        ? { revisionId: rows[0].revision_id, publication: true }
        : null;
    }
    if (!found.head) return null;
    const revisionId = shown.revisionId ?? found.d.headRevisionId;
    const { rows } = await tx.query(
      `SELECT id FROM public.revisions WHERE id=$1 AND document_id=$2`,
      [revisionId, documentId],
    );
    return rows.length === 1 ? { revisionId, publication: false } : null;
  }

  /**
   * DG-487: a recent candidate as the listing's policy shows it to `actor`:
   * the draft with the authoring rule (`draftAccess`: "author" or "reader",
   * and `document.read` on the head), else the current publication
   * (`publication.read`). `{ d, facts, view }` (`view` null for the
   * publication), or null when the person may read neither.
   */
  async function listed(tx, actor, state, documentId) {
    const head = { kind: "document", id: documentId },
      facts = await factsOrNull(tx, actor, state, "document.read", head),
      d = facts?.documents?.[documentId];
    if (!d || d.deletedAt != null) return null;
    const access = effectiveDocumentAccess({
      facts,
      actor,
      now: state.now,
      documentId,
    });
    const view = allows(access) ? draftAccess(access, d, actor.id) : null;
    if (
      view !== null &&
      decide(facts, actor, state, "document.read", {
        ...head,
        revisionId: d.headRevisionId,
      })
    )
      return { d, facts, view };
    if (!d.publicationId) return null;
    return (await publicationReadable(tx, actor, state, d))
      ? { d, facts, view: null }
      : null;
  }
  /** Whether `actor` may read `d`'s current publication. */
  async function publicationReadable(tx, actor, state, d) {
    const resource = { kind: "publication", id: d.publicationId },
      pub = await factsOrNull(tx, actor, state, "publication.read", resource);
    return Boolean(
      pub &&
      decide(pub, actor, state, "publication.read", resource) &&
      pub.publications[d.publicationId]?.documentId === d.id,
    );
  }

  /** One `RecentItem` from a candidate row and its listing decision. */
  async function recentItem(tx, actor, state, row, { d, facts, view }) {
    const published = row.publication_id !== null && row.published_at !== null;
    const title =
      view !== null
        ? row.title
        : row.published_title_status === "recorded" && row.published_title
          ? row.published_title
          : "Published document";
    // The person's newest view ended before a current publication that
    // someone else asked for and approved.
    let changedSinceVisit =
      published &&
      row.seen_at !== null &&
      new Date(row.seen_at).getTime() < new Date(row.published_at).getTime() &&
      row.published_by !== actor.id &&
      row.approved_by !== actor.id;
    if (changedSinceVisit && view !== null)
      changedSinceVisit = await publicationReadable(tx, actor, state, d);
    const item = {
      documentId: row.document_id,
      kind: row.kind,
      title,
      folderId: visibleFolderId(facts, actor, state.now, d.folderId),
      place: visibleFolderPath(facts, actor, state.now, d.folderId),
      lastAction: row.action,
      at: microsIso(row.us),
      unseen: row.action === "assistant-edited",
      unpublishedChanges:
        view === "author" &&
        d.visibility === "shared" &&
        (!published || row.head_hash !== row.published_hash),
      changedSinceVisit,
    };
    if (row.owner_id !== actor.id)
      item.owner = projectSubjectDisplay({
        id: row.owner_id,
        displayName: row.owner_name,
      });
    return requireRecentItem(item);
  }

  return Object.freeze({
    record,
    /** Whether `record` may be called for this reader (the same rule as reading). */
    readable,
    embedSourceAllowed,
    openedWithoutParts,

    /** Records a user-channel view in its own transaction (embeds, tests). */
    async recordUser({ actor, documentId, publicationId, revisionId, source }) {
      requireUuid(documentId);
      return c.store.transaction(async (tx) => {
        const state = await c.authenticate(tx, actor);
        if (!(await readable(tx, actor, state, documentId)))
          throw new StoreError("not-found");
        const checked = requireUserSource(source);
        if (!(await embedSourceAllowed(tx, actor, state, documentId, checked)))
          throw invalid();
        return record(tx, {
          viewerId: actor.id,
          documentId,
          publicationId,
          revisionId,
          channel: "user",
          source: checked,
          at: new Date(state.now),
        });
      });
    },

    /**
     * An MCP read of `documentId` (a successful diagram_read, document_read,
     * document_read_flattened, published_read or publication_read) as the
     * API key's person. Returns false, recording nothing, when the person
     * cannot read the asset now.
     */
    async recordMcp({ actor, tool, documentId, publicationId, revisionId }) {
      if (actor?.credential !== "api-key") return false;
      requireUuid(documentId);
      // Bounded in the database itself from the transaction's first
      // statement (the policy lock and authentication included): a view
      // write stuck on a lock or a slow statement ends and frees its
      // connection.
      return c.store.transaction(
        async (tx) => {
          const state = await c.authenticate(tx, actor);
          if (!(await readable(tx, actor, state, documentId))) return false;
          await record(tx, {
            viewerId: actor.id,
            documentId,
            publicationId,
            revisionId,
            channel: "mcp",
            apiKeyId: actor.sessionId,
            tool,
            at: new Date(state.now),
          });
          return true;
        },
        {
          bounds: {
            lockMs: MCP_VIEW_LOCK_MS,
            statementMs: MCP_VIEW_STATEMENT_MS,
          },
        },
      );
    },

    /** GET /api/v1/documents/{documentId}/views and MCP asset_stats. */
    async forDocument({ actor, documentId, window = DEFAULT_WINDOW }) {
      requireUuid(documentId);
      const { window: label, days } = parseWindow(window);
      return c.store.read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        const found = await readable(tx, actor, state, documentId);
        if (!found) throw new StoreError("not-found");
        const since = sinceOf(state, days);
        const summary = plain(
          (await totals(tx, [documentId], since)).get(documentId),
        );
        const { rows: bySource } = await tx.query(
          `SELECT channel, source, count(*)::int AS n
             FROM public.asset_views
            WHERE document_id=$1 AND own=false AND started_at >= $2::timestamptz
            GROUP BY channel, source ORDER BY channel, source NULLS FIRST`,
          [documentId, since],
        );
        const { rows: byPublication } = await tx.query(
          `SELECT v.publication_id, p.number, count(*)::int AS n
             FROM public.asset_views v
             LEFT JOIN public.publications p ON p.id=v.publication_id
            WHERE v.document_id=$1 AND v.own=false AND v.started_at >= $2::timestamptz
            GROUP BY v.publication_id, p.number
            ORDER BY p.number DESC NULLS LAST`,
          [documentId, since],
        );
        const body = {
          documentId,
          window: label,
          ...summary,
          bySource: await sourcesFor(
            tx,
            actor,
            state,
            bySource,
            namesAllowed(actor, found),
          ),
          byPublication: byPublication.map((r) => ({
            publicationId: r.publication_id,
            publicationNumber: r.number === null ? null : Number(r.number),
            count: r.n,
          })),
        };
        if (namesAllowed(actor, found)) {
          const { rows } = await tx.query(
            `SELECT s.display_name, count(*)::int AS n, max(v.last_seen_at) AS last
               FROM public.asset_views v
               JOIN public.subjects s ON s.id=v.viewer_id
              WHERE v.document_id=$1 AND v.own=false AND v.started_at >= $2::timestamptz
              GROUP BY s.id, s.display_name
              ORDER BY max(v.last_seen_at) DESC, s.id
              LIMIT $3`,
            [documentId, since, READERS_LIMIT],
          );
          body.readers = rows.map((r) => ({
            name: r.display_name,
            lastViewedAt: iso(r.last),
            count: r.n,
          }));
        }
        return validateManagedModel("AssetViews", body);
      });
    },

    /**
     * DG-379: GET /api/v1/documents/{documentId}/changed-since-visit and MCP
     * document_changed_since_visit. The caller's own previous view and the
     * heading ids that changed since (`sinceVisitAnswer`); an unknown or
     * unreadable document, or a shown revision the caller may not visit, is
     * the same not-found as the document read. Never another reader's views.
     */
    async changedSinceVisit({ actor, documentId, publicationId, revisionId }) {
      requireUuid(documentId);
      if (publicationId !== undefined && revisionId !== undefined)
        throw invalid();
      if (publicationId !== undefined) requireUuid(publicationId);
      if (revisionId !== undefined) requireUuid(revisionId);
      return c.store.read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        const found = await readable(tx, actor, state, documentId);
        if (!found) throw new StoreError("not-found");
        const shown = await shownRevision(tx, found, documentId, {
          publicationId,
          revisionId,
        });
        if (!shown) throw new StoreError("not-found");
        const answer = (facts) =>
          validateManagedModel(
            "DocumentChangedSinceVisit",
            sinceVisitAnswer({
              documentId,
              revisionId: shown.revisionId,
              ...facts,
            }),
          );
        const ownShown = !shown.publication && found.d.ownerId === actor.id;
        if (ownShown) return answer({ ownShown });
        if (assetKind(found.d.kind)?.format !== "markdown") return answer({});
        const now = new Date(state.now);
        // The caller's open view: the row a visit now would extend.
        const { rows: open } = await tx.query(
          `SELECT started_at FROM public.asset_views
            WHERE viewer_id=$1 AND document_id=$2 AND channel='user'
              AND source NOT LIKE 'embed:%'
              AND last_seen_at >= $3::timestamptz - make_interval(secs => $4)
              AND last_seen_at <= $3::timestamptz
            ORDER BY last_seen_at DESC LIMIT 1`,
          [actor.id, documentId, now, DEDUP_MS / 1000],
        );
        const cutoff = previousViewCutoff(
          open[0]?.started_at ?? null,
          state.now,
        );
        const { rows: before } = await tx.query(
          `SELECT revision_id, last_seen_at, own FROM public.asset_views
            WHERE viewer_id=$1 AND document_id=$2 AND channel='user'
              AND source NOT LIKE 'embed:%'
              AND last_seen_at < $3::timestamptz
            ORDER BY last_seen_at DESC LIMIT 1`,
          [actor.id, documentId, cutoff],
        );
        const previous = before[0]
          ? {
              revisionId: before[0].revision_id,
              endedAt: before[0].last_seen_at,
              own: before[0].own,
            }
          : null;
        if (
          !previous ||
          previous.own ||
          previous.revisionId === null ||
          previous.revisionId === shown.revisionId
        )
          return answer({ previous });
        const { rows: texts } = await tx.query(
          `SELECT id, source_bytes FROM public.revisions
            WHERE document_id=$1 AND id = ANY($2::uuid[])`,
          [documentId, [previous.revisionId, shown.revisionId]],
        );
        const textOf = (id) => {
          const row = texts.find((r) => r.id === id);
          return row ? utf8.decode(row.source_bytes) : undefined;
        };
        return answer({
          previous,
          before: textOf(previous.revisionId),
          after: textOf(shown.revisionId),
        });
      });
    },

    /**
     * GET /api/v1/stats/views: counts for up to 100 assets. An id the caller
     * cannot open is left out, exactly like an id that does not exist.
     */
    async forDocuments({ actor, documentIds, window = DEFAULT_WINDOW }) {
      if (
        !Array.isArray(documentIds) ||
        documentIds.length < 1 ||
        documentIds.length > BATCH_LIMIT
      )
        throw invalid();
      const ids = [...new Set(documentIds.map(requireUuid))];
      const { window: label, days } = parseWindow(window);
      return c.store.read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        await prefetchTree(tx, state);
        await prefetchRecords(tx, state, ids);
        const allowed = [];
        for (const id of ids)
          if (await readable(tx, actor, state, id)) allowed.push(id);
        const counts = allowed.length
          ? await totals(tx, allowed, sinceOf(state, days))
          : new Map();
        return validateManagedModel("AssetViewsBatch", {
          window: label,
          items: allowed.map((id) => ({
            documentId: id,
            ...plain(counts.get(id)),
          })),
        });
      });
    },

    /**
     * DG-487: the person's recent work, one item per document, newest
     * first (the contract's "Recent work (DG-487)"). Read-only; never
     * another person's rows. `position` is `{us, id}` (the last item's time
     * in epoch microseconds, as text, and its document id) or null. At most
     * twice `limit` candidates are decided; a page may hold fewer than
     * `limit` items while it is not exhausted. Returns the internal page
     * `{items, nextPosition, exhausted, policyVersion}` for `paginate`.
     */
    async recent({ actor, kind, by, position = null, limit }) {
      const size = recentLimit(limit),
        kindFilter = recentKind(kind),
        assistant = recentBy(by) === "assistant";
      if (
        position !== null &&
        (typeof position !== "object" ||
          typeof position.us !== "string" ||
          !MICROS.test(position.us) ||
          Object.keys(position).length !== 2)
      )
        throw invalid();
      const after = position === null ? null : requireUuid(position.id);
      const fetch = Math.min(size * 2, BATCH_LIMIT);
      return c.store.read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        const { rows } = await tx.query(RECENT_CANDIDATES_SQL, [
          actor.id,
          kindFilter,
          assistant,
          position?.us ?? null,
          after,
          fetch,
          RECENT_SCAN_CAP,
          RECENT_EXCLUDED_KINDS,
        ]);
        const policyVersion = String(tx.policyEpoch);
        if (rows.length > 0) {
          await prefetchTree(tx, state);
          await prefetchRecords(
            tx,
            state,
            rows.map((r) => r.document_id),
          );
        }
        const items = [];
        let last = null;
        for (const row of rows) {
          last = row;
          const shown = await listed(tx, actor, state, row.document_id);
          if (shown) items.push(await recentItem(tx, actor, state, row, shown));
          if (items.length === size) break;
        }
        // Exhausted: the statement found fewer than it asked for and every
        // one was decided. Otherwise the next page starts after the last
        // candidate decided, shown or not.
        const exhausted =
          rows.length < fetch && (last === null || last === rows.at(-1));
        return {
          items,
          nextPosition: exhausted
            ? null
            : { us: last.us, id: last.document_id },
          exhausted,
          policyVersion,
        };
      });
    },
  });
}
