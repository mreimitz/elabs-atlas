import { StoreError } from "./store-errors.mjs";
import { createServiceContext, requireDecision } from "./service-context.mjs";
import { effectiveDocumentAccess, evaluatePolicy } from "./policy.mjs";
import { requireUuid } from "./facts.mjs";
import { validateManagedModel } from "./projections.mjs";
import { DOCUMENT_BUDGETS } from "./document-references.mjs";
import { assetKind } from "./asset-kinds.mjs";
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
  });
}
