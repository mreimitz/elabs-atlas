import { StoreError } from "./store-errors.mjs";
import {
  createServiceContext,
  requireDecision,
  decideTrash,
} from "./service-context.mjs";
import {
  draftAccess,
  effectiveDocumentAccess,
  effectiveFolderAccess,
  evaluatePolicy,
} from "./policy.mjs";
import { requireUuid } from "./facts.mjs";
import { SHOWN_TITLE_LIMIT, shownTitle } from "./shown-title.mjs";
import { validateManagedModel } from "./projections.mjs";
import { boundEntryReferences } from "./product-catalog.mjs";
import { tableReadBy } from "./table-row-services.mjs";

/**
 * DG-143 step 2: "Used in", the documents whose head revision or current
 * publication pins a document, read from the reverse index `reference_edges`
 * (migration 027) and filtered for one caller.
 *
 * - Target: readable when the caller may read it as `GET
 *   /api/v1/documents/{documentId}` does (`document.read` on its head and the
 *   authoring rule) or may read its current publication (`publication.read`,
 *   as `GET /api/v1/documents/{documentId}/published`). An unknown, trashed
 *   or unreadable target is the same `not-found`.
 * - Source: never trashed, of kind diagram, component or doc (and, for a
 *   document's own Used in, DG-256, a product whose defaults or children pin
 *   it and, DG-554, a story whose slides pin it; a project's uses keep the
 *   three). A source with a legacy title
 *   (over 512 code points or 2048 bytes) is listed too, its title shown
 *   shortened (DG-525, shown-title.mjs). First, from metadata only (its folder's chain
 *   and grants), a source whose folder the caller cannot reach is skipped
 *   before any of its content loads. `latest` when a `head` edge exists, the
 *   caller may author the source (the authoring rule of GET
 *   /documents/{id}: contributor or folder owner, a private document only
 *   for its author) and may read its head revision (`history.read`);
 *   `published` when a `publication` edge exists and the caller may read the
 *   source's current publication (`publication.read`). A source with
 *   neither is skipped silently: it is not listed, counted or reflected in
 *   the response. DG-541: except for a whiteboard, whose answer carries
 *   `unreadableCount`, how many such sources this page passed (add up the
 *   pages): a number only, never an ID, a title or a kind.
 * - Part (DG-541): `part` (`<type>:<id>`, a frame, layout, step or object)
 *   keeps the uses of that one part of a whiteboard; a use of the whole board
 *   or of another part is neither listed nor counted. The ID is not checked
 *   against the board: a removed part still has its consumers. On a document
 *   of another kind it is `invalid-input`.
 * - Charts of a table (DG-593): a table's answer also lists the live charts
 *   whose head revision (`latest`) or current publication (`published`) reads
 *   rows from it, under the same per-reader rule. No edge records this, so
 *   the charts whose bytes hold `ws/<id>` are the candidates and the server's
 *   one reading rule (`tableReadBy`) confirms each. The request's one search
 *   and its byte reads share one time limit, which runs from the start of the
 *   search to the last read, the rights checks between them included; running
 *   out is `unavailable`, never a shorter answer. Each chart is examined on a
 *   copy of the read budget as it stood before the first candidate. Only who
 *   may move the table to the Trash (`decideTrash`) gets `unreadableCount`,
 *   the confirmed charts they may not open; every other reader's answer has no
 *   such field. A table and its place in Public are two documents, each
 *   answering the charts that name its own ID.
 * - Title: the head's title for a `latest` source, otherwise the
 *   publication's recorded display title (as document-resolution `title`).
 * - Order: lower(left(title, 512)), then id, of the source document row
 *   (DG-525: the bounded key, so a position never holds more than 512
 *   characters of title; the order of titles up to 512 is unchanged); a page
 *   examines at most `USED_IN_PAGE_CANDIDATES` sources, so it may hold fewer
 *   than `limit` items while a continuation remains. A continuation is
 *   reported only when another readable source exists (`limit + 1`
 *   look-ahead) or the examine/read budget stopped the page; it then starts
 *   after the last returned (look-ahead) or last examined (budget) source.
 *   A budget failure before any source was examined is `capacity-exceeded`.
 *
 * Reads only: no audit, no events. `policyVersion` is the policy epoch this
 * read transaction evaluated, which the route binds into the next cursor.
 */
export const USED_IN_PAGE_CANDIDATES = 200;
const SOURCE_KINDS = Object.freeze(["diagram", "component", "doc"]);
// DG-256: a document's Used in also lists the products that pin it (a
// product's `defaults` and `children`, migration 057). Product uses
// (`productCandidates`) and project uses keep SOURCE_KINDS: a parent product
// is not a use of its sub-product. DG-554: and the stories whose slides pin it
// (a chart, an image or a diagram placed on a slide). DG-541: and the
// whiteboards that place it.
const USED_IN_SOURCE_KINDS = Object.freeze([
  ...SOURCE_KINDS,
  "product",
  "story",
  "whiteboard",
]);
/**
 * DG-593: for a table's Used in, the time from the start of one request's
 * search to its last byte read (wall clock, so the rights checks between the
 * reads count: it bounds the work), how many rows one read takes (each brings its chart's text) and the most
 * candidates a page examines. The last is far over the other targets', so a
 * page with a cursor does not in practice come from charts the reader may not
 * open.
 */
export const TABLE_CHARTS_LIMITS = Object.freeze({
  timeMs: 2_000,
  batch: 25,
  candidates: 2_000,
});
/** Refusals of `decideTrash` that say the caller cannot trash the document now. */
const NOT_TRASHABLE = Object.freeze([
  "forbidden",
  "not-found",
  "invalid-input",
  "owned-by-parent",
  "document-in-use",
  "proposal-open",
]);
/** DG-541: one part of a whiteboard a use may name, `<type>:<id>`. */
export const USED_IN_PART =
  /^(frame|layout|step|object):([A-Za-z][A-Za-z0-9_-]{0,63})$/;
const BATCH = 100;
// Denials a list skips silently, exactly as the live list scan; any other
// denial (unavailable policy, lost session) fails the page.
const SKIPPED = Object.freeze([
  "forbidden",
  "not-found",
  "invalid-scope",
  "dependency-denied",
  "audience-unproven",
]);
// The read budget ran out (facts loader or members cap).
const budgetStop = (e) =>
  e?.name === "StoreError" &&
  ["read-budget-exceeded", "capacity-exceeded"].includes(e.code);
// A refusal of the facts load itself (unknown or malformed resource) reads
// as a denial; every other failure propagates.
const refused = (e) =>
  e?.name === "StoreError" && ["not-found", "invalid-input"].includes(e.code);

/**
 * The internal position: the last source's order key (its title's first 512
 * characters, as left(title, 512); UTF-8, base64url) and id.
 */
function encodePosition(row) {
  const key = [...row.title].slice(0, SHOWN_TITLE_LIMIT).join("");
  return { i: row.id, t: Buffer.from(key, "utf8").toString("base64url") };
}
function decodePosition(position) {
  if (position === null || position === undefined) return null;
  if (
    !position ||
    typeof position !== "object" ||
    Array.isArray(position) ||
    Object.keys(position).sort().join() !== "i,t" ||
    typeof position.t !== "string" ||
    !/^[A-Za-z0-9_-]{1,4096}$/.test(position.t)
  )
    throw new StoreError("invalid-input");
  const title = Buffer.from(position.t, "base64url").toString("utf8");
  if (!title || Buffer.from(title, "utf8").toString("base64url") !== position.t)
    throw new StoreError("invalid-input");
  return { id: requireUuid(position.i), title };
}
/**
 * DG-258 product uses: the vias in their order, the most items a first
 * page counts per via, and the most products one `subproducts` read covers.
 */
export const USES_VIAS = Object.freeze(["product", "catalog", "asset"]);
export const USES_COUNT_CAP = 100;
const USES_PRODUCT_SET = 1000;

/** The product-uses position: the last row's title, id, via and product. */
function encodeUsesPosition(row) {
  return { ...encodePosition(row), v: row.rank, p: row.product };
}
function decodeUsesPosition(position) {
  if (position === null || position === undefined) return null;
  if (
    !position ||
    typeof position !== "object" ||
    Array.isArray(position) ||
    Object.keys(position).sort().join() !== "i,p,t,v" ||
    !Number.isSafeInteger(position.v) ||
    position.v < 0 ||
    position.v >= USES_VIAS.length
  )
    throw new StoreError("invalid-input");
  const { i, t, v, p } = position;
  return {
    ...decodePosition({ i, t }),
    rank: v,
    product: requireUuid(p),
  };
}
function displayTitle(p) {
  const metadata = p.displayMetadata;
  return metadata?.status === "recorded" && typeof metadata.title === "string"
    ? metadata.title
    : "Published document";
}

/**
 * The read checks a list of documents makes per item for one caller (used
 * here and by the Projects list, project-services.mjs): skipped denials are
 * false, a policy failure throws. `c` is a service context.
 */
export function readChecks(c) {
  /** Whether a policy decision allows; a skipped denial is false, anything else throws. */
  function allows(decision) {
    if (decision.allowed) return true;
    if (SKIPPED.includes(decision.code)) return false;
    requireDecision(decision);
    return false;
  }
  /** Facts for one read, or null when the load itself refuses the resource. */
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
   * The authoring rule of GET /documents/{id} (read-services, history and
   * source selection): folder access, then a private document only for its
   * author, a shared one for a contributor or folder owner.
   */
  function authors(facts, actor, state, d) {
    const access = effectiveDocumentAccess({
      facts,
      actor,
      now: state.now,
      documentId: d.id,
    });
    return allows(access) && draftAccess(access, d, actor.id) !== null;
  }
  /**
   * From metadata only (the folder's chain and grants): null when the caller
   * cannot reach the folder, else whether the caller may author `row`.
   */
  async function reach(tx, actor, state, row) {
    const place = { kind: "folder", id: row.folder_id },
      facts = await factsOrNull(tx, actor, state, "folder.read", place);
    if (!facts) return null;
    const access = effectiveFolderAccess({
      facts,
      actor,
      now: state.now,
      folderId: row.folder_id,
    });
    if (!allows(access)) return null;
    return (
      draftAccess(
        access,
        { visibility: row.visibility, authorId: row.author_id },
        actor.id,
      ) !== null
    );
  }

  /** The caller's facts and the publication when they may read the document's current one. */
  async function readablePublication(tx, actor, state, documentId, id) {
    const resource = { kind: "publication", id },
      facts = await factsOrNull(tx, actor, state, "publication.read", resource);
    if (!facts || !decide(facts, actor, state, "publication.read", resource))
      return null;
    const p = facts.publications[id];
    return p?.documentId === documentId ? { p, facts } : null;
  }

  /** The caller may read the document's current publication. */
  async function publicationReadable(tx, actor, state, documentId, id) {
    return (
      (await readablePublication(tx, actor, state, documentId, id))?.p ?? null
    );
  }

  /**
   * The one document read rule (DG-533 shares it with the whiteboard scopes):
   * the document read as GET /documents/{id} (head and authoring rule), else
   * through its current publication; anything else is `not-found`. Answers the
   * document's facts `d`, which revision the caller reads (`source` "head" or
   * "publication") and that revision's facts (`revision`, null when the facts
   * do not hold it).
   */
  async function readAccess(tx, actor, state, documentId) {
    const facts = await factsOrNull(tx, actor, state, "document.read", {
        kind: "document",
        id: documentId,
      }),
      d = facts?.documents?.[documentId];
    if (!d || d.deletedAt != null) throw new StoreError("not-found");
    if (
      decide(facts, actor, state, "document.read", {
        kind: "document",
        id: documentId,
        revisionId: d.headRevisionId,
      }) &&
      authors(facts, actor, state, d)
    )
      return {
        d,
        source: "head",
        revision: facts.revisions?.[d.headRevisionId] ?? null,
      };
    if (d.publicationId) {
      const readable = await readablePublication(
        tx,
        actor,
        state,
        documentId,
        d.publicationId,
      );
      if (readable)
        return {
          d,
          source: "publication",
          revision: readable.facts.revisions?.[readable.p.revisionId] ?? null,
        };
    }
    throw new StoreError("not-found");
  }

  /**
   * The target, read as GET /documents/{id} (head and authoring rule) or
   * through its current publication; anything else is `not-found`.
   * Returns the document's facts.
   */
  async function authorizeTarget(tx, actor, state, documentId) {
    return (await readAccess(tx, actor, state, documentId)).d;
  }

  return Object.freeze({
    allows,
    factsOrNull,
    decide,
    authors,
    reach,
    publicationReadable,
    readablePublication,
    readAccess,
    authorizeTarget,
  });
}

export function createUsedIn(config) {
  const c = config.context ?? createServiceContext(config);
  // Tests may lower the bound to reach a continuation with few sources.
  const bound = config.pageCandidates ?? USED_IN_PAGE_CANDIDATES;
  if (!Number.isSafeInteger(bound) || bound < 1)
    throw new Error("Invalid used-in page bound.");

  const {
    factsOrNull,
    decide,
    authors,
    reach,
    publicationReadable,
    authorizeTarget,
  } = readChecks(c);

  /**
   * One page of candidate sources after `after`, in title order: the
   * documents pinning `target.documentId`, or (`target.projectFolderId`,
   * DG-260) pinning any live document in that project folder or below it,
   * the project file included, less the documents in that tree themselves.
   */
  async function candidates(tx, target, after, limit) {
    const project = target.projectFolderId ?? null;
    const { rows } = await tx.query(
      `WITH RECURSIVE down AS (
          SELECT id, 0 AS depth FROM public.folders WHERE $6::uuid IS NOT NULL AND id=$6::uuid
          UNION ALL
          SELECT f.id, down.depth+1 FROM public.folders f JOIN down ON f.parent_id=down.id WHERE down.depth<256)
       SELECT d.id, d.kind, d.title, d.head_revision_id, d.publication_id,
              d.folder_id, d.visibility,
              (SELECT r.actor_id FROM public.revisions r
                WHERE r.document_id=d.id AND r.parent_revision_id IS NULL
                ORDER BY r.id LIMIT 1) AS author_id,
              bool_or(e.role='head' AND e.revision_id=d.head_revision_id) AS head,
              bool_or(e.role='publication' AND e.publication_id=d.publication_id) AS publication
         FROM public.reference_edges e
         JOIN public.documents d ON d.id=e.source_document_id
        WHERE (CASE WHEN $6::uuid IS NULL THEN e.target_document_id=$1::uuid
               ELSE e.target_document_id IN (SELECT t.id FROM public.documents t JOIN down ON t.folder_id=down.id WHERE t.deleted_at IS NULL)
                    AND d.folder_id NOT IN (SELECT id FROM down) END)
          AND d.deleted_at IS NULL
          AND d.kind=ANY($2::text[])
          AND ($3::text IS NULL OR (lower(left(d.title, 512)), d.id) > (lower($3::text), $4::uuid))
          AND ($7::text IS NULL OR (e.target_scope=$7::text AND e.target_scope_ref=$8::text))
        GROUP BY d.id
        ORDER BY lower(left(d.title, 512)), d.id
        LIMIT $5`,
      [
        target.documentId ?? null,
        project ? SOURCE_KINDS : USED_IN_SOURCE_KINDS,
        after?.title ?? null,
        after?.id ?? null,
        limit + 1,
        project,
        target.part?.type ?? null,
        target.part?.id ?? null,
      ],
    );
    return {
      items: rows.slice(0, limit),
      exhausted: rows.length <= limit,
    };
  }

  /**
   * DG-593: `collect`'s `fetch` for a table, for one request: the sources
   * that pin it and the charts whose text names it, in the one order, after
   * `after`. One search answers their ids and order keys (`max` of them, and
   * one more to know of further ones); each batch then reads its rows by id,
   * a chart's head and published text in that one statement. One deadline
   * runs from the start of the search to the last of these reads, whatever
   * happens in between: running out is `unavailable`. A chart's
   * `head` and `publication` say whether that version reads this table, both
   * false where its text only holds the same words.
   */
  function tableCandidates(tx, tableId, after, max) {
    const clock = config.chartClock ?? Date.now;
    let end = null,
      found = null,
      at = 0,
      more = false;
    async function inTime(sql, values) {
      const left = end - clock(),
        read =
          left > 0 &&
          (await tx.bounded(Math.ceil(left), () => tx.query(sql, values)));
      if (!read?.finished) throw new StoreError("unavailable");
      return read.value.rows;
    }
    async function search() {
      end = clock() + TABLE_CHARTS_LIMITS.timeMs;
      const rows = await inTime(
        `SELECT c.id, c.title FROM (
           SELECT d.id, d.title
             FROM public.reference_edges e
             JOIN public.documents d ON d.id=e.source_document_id
            WHERE e.target_document_id=$1::uuid AND d.deleted_at IS NULL
              AND d.kind=ANY($2::text[])
            GROUP BY d.id
           UNION ALL
           SELECT d.id, d.title
             FROM public.documents d
             JOIN public.subjects u ON u.id=d.owner_id
             LEFT JOIN public.revisions h
               ON h.id=d.head_revision_id AND h.document_id=d.id
              AND position(convert_to($3, 'UTF8') IN h.source_bytes) > 0
             LEFT JOIN public.publications n
               ON n.id=d.publication_id AND n.document_id=d.id
             LEFT JOIN public.revisions p
               ON p.id=n.revision_id AND p.document_id=n.revision_document_id
              AND position(convert_to($3, 'UTF8') IN p.source_bytes) > 0
            WHERE u.tenant_id=$4::uuid AND d.kind='chart' AND d.deleted_at IS NULL
              AND (h.id IS NOT NULL OR p.id IS NOT NULL)
         ) c
        WHERE ($5::text IS NULL OR (lower(left(c.title, 512)), c.id) > (lower($5::text), $6::uuid))
        ORDER BY lower(left(c.title, 512)), c.id
        LIMIT $7`,
        [
          tableId,
          USED_IN_SOURCE_KINDS,
          `ws/${tableId}`,
          c.settings.tenantId,
          after?.title ?? null,
          after?.id ?? null,
          max + 1,
        ],
      );
      more = rows.length > max;
      return rows.slice(0, max);
    }
    const reads = (bytes) =>
      Boolean(bytes) &&
      tableReadBy(Buffer.from(bytes).toString("utf8"))?.tableId === tableId;
    return async (_, n) => {
      found ??= await search();
      const batch = found.slice(at, at + n);
      at += batch.length;
      const rows = batch.length
        ? await inTime(
            `SELECT d.id, d.kind, d.head_revision_id, d.publication_id,
                    d.folder_id, d.visibility,
                    (SELECT r.actor_id FROM public.revisions r
                      WHERE r.document_id=d.id AND r.parent_revision_id IS NULL
                      ORDER BY r.id LIMIT 1) AS author_id,
                    EXISTS (SELECT 1 FROM public.reference_edges e
                      WHERE e.source_document_id=d.id AND e.target_document_id=$2::uuid
                        AND e.role='head' AND e.revision_id=d.head_revision_id) AS head,
                    EXISTS (SELECT 1 FROM public.reference_edges e
                      WHERE e.source_document_id=d.id AND e.target_document_id=$2::uuid
                        AND e.role='publication' AND e.publication_id=d.publication_id) AS publication,
                    h.source_bytes AS head_bytes, p.source_bytes AS publication_bytes
               FROM public.documents d
               LEFT JOIN public.revisions h
                 ON d.kind='chart' AND h.id=d.head_revision_id AND h.document_id=d.id
               LEFT JOIN public.publications n
                 ON d.kind='chart' AND n.id=d.publication_id AND n.document_id=d.id
               LEFT JOIN public.revisions p
                 ON p.id=n.revision_id AND p.document_id=n.revision_document_id
              WHERE d.id=ANY($1::uuid[]) AND d.deleted_at IS NULL`,
            [batch.map(({ id }) => id), tableId],
          )
        : [];
      const byId = new Map(rows.map((row) => [row.id, row]));
      const last = at >= found.length;
      return {
        items: batch.flatMap(({ id, title }) => {
          const read = byId.get(id);
          if (!read) return [];
          const { head_bytes, publication_bytes, ...row } = read;
          return [
            row.kind === "chart"
              ? {
                  ...row,
                  title,
                  head: reads(head_bytes),
                  publication: reads(publication_bytes),
                }
              : { ...row, title },
          ];
        }),
        exhausted: last && !more,
        // More matched than one request examines.
        spent: last && more,
      };
    };
  }

  /** Whether the caller may move `documentId` to the Trash now. */
  async function mayTrash(tx, actor, state, documentId) {
    try {
      await decideTrash(c, tx, actor, state, documentId);
      return true;
    } catch (e) {
      if (e?.name === "StoreError" && NOT_TRASHABLE.includes(e.code))
        return false;
      throw e;
    }
  }

  /** The entry for one source, or undefined when the caller may read neither use. */
  async function entry(tx, actor, state, row) {
    // DG-593: a chart that only holds the table's words costs nothing more.
    if (row.kind === "chart" && !row.head && !row.publication) return undefined;
    // Metadata first: an unreachable folder loads no content at all.
    const author = await reach(tx, actor, state, row);
    if (author === null) return undefined;
    let latest = false,
      publication = null;
    if (row.head && author) {
      const resource = {
          kind: "document",
          id: row.id,
          revisionId: row.head_revision_id,
        },
        facts = await factsOrNull(tx, actor, state, "history.read", resource),
        d = facts?.documents?.[row.id];
      latest =
        Boolean(d) &&
        decide(facts, actor, state, "history.read", resource) &&
        authors(facts, actor, state, d);
    }
    if (row.publication && row.publication_id)
      publication = await publicationReadable(
        tx,
        actor,
        state,
        row.id,
        row.publication_id,
      );
    if (!latest && !publication) return undefined;
    return {
      documentId: row.id,
      kind: row.kind,
      title: shownTitle(latest ? row.title : displayTitle(publication)),
      latest,
      published: Boolean(publication),
    };
  }

  /**
   * DG-258 (RS-22 contract §6): one page of candidate uses of the products
   * `set` after `after`, in the order lower(title), id, via (product,
   * catalog, asset), product id. `set.root` is the product's folder and
   * `set.rootProduct` its product file; `set.product`, `set.asset` are the
   * products whose `::product` pins and asset pins count, `set.catalog`
   * `[reference, product]` pairs of bound entry spellings. An asset is a
   * live document other than a product file, owned by the product whose
   * folder is its nearest product folder. Sources inside the product's
   * folder tree are never uses.
   */
  async function productCandidates(tx, set, after, limit) {
    const { rows } = await tx.query(
      `WITH RECURSIVE tree AS (
          SELECT f.id, $2::uuid AS owner, 0 AS depth FROM public.folders f WHERE f.id=$1::uuid
          UNION ALL
          SELECT f.id, COALESCE((SELECT p.id FROM public.documents p
                                  WHERE p.folder_id=f.id AND p.kind='product' AND p.deleted_at IS NULL), tree.owner),
                 tree.depth+1
            FROM public.folders f JOIN tree ON f.parent_id=tree.id WHERE tree.depth<256),
       uses AS (
          SELECT e.source_document_id AS source, 0 AS rank, e.target_document_id AS product,
                 e.role, e.revision_id, e.publication_id
            FROM public.reference_edges e
           WHERE e.target_document_id=ANY($3::uuid[]) AND e.kind='product'
          UNION ALL
          SELECT e.source_document_id, 1, b.product, e.role, e.revision_id, e.publication_id
            FROM unnest($5::text[], $6::uuid[]) AS b(reference, product)
            JOIN public.catalog_reference_edges e ON e.reference=b.reference
          UNION ALL
          SELECT e.source_document_id, 2, tree.owner, e.role, e.revision_id, e.publication_id
            FROM tree
            JOIN public.documents t ON t.folder_id=tree.id AND t.deleted_at IS NULL AND t.kind<>'product'
            JOIN public.reference_edges e ON e.target_document_id=t.id
           WHERE tree.owner=ANY($4::uuid[]))
       SELECT d.id, d.kind, d.title, d.head_revision_id, d.publication_id,
              d.folder_id, d.visibility, u.rank, u.product,
              (SELECT r.actor_id FROM public.revisions r
                WHERE r.document_id=d.id AND r.parent_revision_id IS NULL
                ORDER BY r.id LIMIT 1) AS author_id,
              bool_or(u.role='head' AND u.revision_id=d.head_revision_id) AS head,
              bool_or(u.role='publication' AND u.publication_id=d.publication_id) AS publication
         FROM uses u
         JOIN public.documents d ON d.id=u.source
        WHERE d.deleted_at IS NULL
          AND d.kind=ANY($7::text[])
          AND d.folder_id NOT IN (SELECT id FROM tree)
          AND ($8::text IS NULL OR (lower(left(d.title, 512)), d.id, u.rank, u.product) > (lower($8::text), $9::uuid, $10::int, $11::uuid))
        GROUP BY d.id, u.rank, u.product
        ORDER BY lower(left(d.title, 512)), d.id, u.rank, u.product
        LIMIT $12`,
      [
        set.root,
        set.rootProduct,
        set.product,
        set.asset,
        set.catalog.map(([reference]) => reference),
        set.catalog.map(([, product]) => product),
        SOURCE_KINDS,
        after?.title ?? null,
        after?.id ?? null,
        after?.rank ?? null,
        after?.product ?? null,
        limit + 1,
      ],
    );
    return {
      items: rows.slice(0, limit),
      exhausted: rows.length <= limit,
    };
  }

  /**
   * The live product files of the product in `folderId` (itself first) and,
   * with `subproducts`, of every folder below it: `[{ id, folderId }]`. More
   * than `USES_PRODUCT_SET` is the read budget.
   */
  async function productSet(tx, documentId, folderId, subproducts) {
    if (!subproducts) return [{ id: documentId, folderId }];
    const { rows } = await tx.query(
      `WITH RECURSIVE tree AS (
          SELECT f.id, 0 AS depth FROM public.folders f WHERE f.id=$1::uuid
          UNION ALL
          SELECT f.id, tree.depth+1 FROM public.folders f JOIN tree ON f.parent_id=tree.id WHERE tree.depth<256)
       SELECT d.id, d.folder_id FROM public.documents d JOIN tree ON d.folder_id=tree.id
        WHERE d.kind='product' AND d.deleted_at IS NULL AND d.id<>$2::uuid
        ORDER BY d.id LIMIT $3`,
      [folderId, documentId, USES_PRODUCT_SET],
    );
    if (rows.length >= USES_PRODUCT_SET)
      throw new StoreError("read-budget-exceeded");
    return [
      { id: documentId, folderId },
      ...rows.map((r) => ({ id: r.id, folderId: r.folder_id })),
    ];
  }

  /** Whether the caller may read product `documentId` (as the target rule). */
  async function productReadable(tx, actor, state, documentId) {
    try {
      return (
        (await authorizeTarget(tx, actor, state, documentId)).kind === "product"
      );
    } catch (e) {
      if (e?.name === "StoreError" && e.code === "not-found") return false;
      throw e;
    }
  }

  return Object.freeze({
    /**
     * GET /api/v1/documents/{documentId}/used-in: one internal page
     * `{items, nextPosition, exhausted, policyVersion}`, for a whiteboard
     * also `unreadableCount`; `part` keeps the uses of one part of it.
     */
    usedIn({ actor, documentId, part, position = null, limit = 50 }) {
      return scanPage({
        actor,
        documentId,
        part,
        position,
        limit,
        project: false,
      });
    },
    /**
     * DG-260 GET /api/v1/projects/{documentId}/uses (RS-22 listProductUses
     * without sub-products): the documents outside a project's folder that
     * pin its project file or any live document in its folder or below, as
     * `usedIn` (same entries, order, bounds and page). The target must be a
     * project file the caller may read, else `not-found`.
     */
    projectUses({ actor, documentId, position = null, limit = 50 }) {
      return scanPage({ actor, documentId, position, limit, project: true });
    },
    /**
     * DG-258 GET /api/v1/products/{documentId}/uses (RS-22 contract §6,
     * listProductUses): the documents outside a product's folder that use
     * it, one item per (source, via, product), each as a `usedIn` entry
     * (same readability, title and bounds) with `via` and
     * `productDocumentId`:
     *
     * - `product`: the source pins the product file (`::product`);
     * - `catalog`: the source pins the catalog entry the product binds
     *   (a Public product's `catalog`, either spelling of the entry);
     * - `asset`: the source pins a live document the product owns (in its
     *   folder or a plain folder below it, not in a sub-product's).
     *
     * With `subproducts`, every product below counts as well, each under
     * its own id; a sub-product the caller may not read contributes nothing
     * and is never named. `via` keeps one kind. The target must be a
     * product file the caller may read, else `not-found`. The first page
     * (`position` null) also carries `counts`: for each of the three vias,
     * whatever `via` keeps, the readable items up to `USES_COUNT_CAP`,
     * `capped` when the cap or the read budget stopped the count (a count
     * the budget stopped is 0).
     */
    productUses({
      actor,
      documentId,
      subproducts = false,
      via = null,
      position = null,
      limit = 50,
    }) {
      requireUuid(documentId);
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100)
        throw new StoreError("invalid-input");
      if (typeof subproducts !== "boolean")
        throw new StoreError("invalid-input");
      if (via !== null && !USES_VIAS.includes(via))
        throw new StoreError("invalid-input");
      const start = decodeUsesPosition(position);
      return c.store
        .read(async (tx) => {
          const state = await c.authenticate(tx, actor);
          const d = await authorizeTarget(tx, actor, state, documentId);
          if (d.kind !== "product") throw new StoreError("not-found");
          const readable = [];
          for (const p of await productSet(
            tx,
            documentId,
            d.folderId,
            subproducts,
          ))
            if (
              p.id === documentId ||
              (await productReadable(tx, actor, state, p.id))
            )
              readable.push(p.id);
          const bound = await boundEntryReferences(tx, {
            tenantId: c.settings.tenantId,
            documentIds: readable,
          });
          const setOf = (kept) => ({
            root: d.folderId,
            rootProduct: documentId,
            product: kept === null || kept === "product" ? readable : [],
            asset: kept === null || kept === "asset" ? readable : [],
            catalog:
              kept === null || kept === "catalog"
                ? readable.flatMap((id) =>
                    (bound.get(id) ?? []).map((reference) => [reference, id]),
                  )
                : [],
          });
          // One source's readability is checked once per page.
          const seen = new Map();
          const examine = async (row) => {
            const key = `${row.id}:${row.head}:${row.publication}`;
            if (!seen.has(key))
              seen.set(key, await entry(tx, actor, state, row));
            const item = seen.get(key);
            return item === undefined
              ? undefined
              : {
                  ...item,
                  via: USES_VIAS[row.rank],
                  productDocumentId: row.product,
                };
          };
          const fetch = (set) => (after, n) =>
            productCandidates(tx, set, after, n);
          const page = await collect({
            fetch: fetch(setOf(via)),
            after: start,
            limit,
            examine,
          });
          let counts;
          if (position === null) {
            counts = {};
            for (const kept of USES_VIAS) {
              let count;
              try {
                count = await collect({
                  fetch: fetch(setOf(kept)),
                  after: null,
                  limit: USES_COUNT_CAP,
                  examine,
                });
              } catch (e) {
                if (!budgetStop(e)) throw e;
                count = { items: [], outcome: "budget" };
              }
              counts[kept] = {
                count: count.items.length,
                capped: count.outcome !== "exhausted",
              };
            }
          }
          const items = page.items;
          const policyVersion = String(tx.policyEpoch);
          validateManagedModel("ProductUses", {
            items,
            nextCursor: null,
            ...(counts ? { counts } : {}),
          });
          const extra = counts ? { counts } : {};
          if (page.outcome === "exhausted")
            return {
              items,
              nextPosition: null,
              exhausted: true,
              policyVersion,
              ...extra,
            };
          if (page.next === null) throw new StoreError("capacity-exceeded");
          return {
            items,
            nextPosition: encodeUsesPosition(page.next),
            exhausted: false,
            policyVersion,
            ...extra,
          };
        })
        .catch((e) => {
          if (e?.code === "read-budget-exceeded")
            throw new StoreError("capacity-exceeded");
          throw e;
        });
    },
  });

  /**
   * The scan of one page: candidate rows from `fetch(after, n)` in order,
   * each examined (`examine(row)`, undefined when the caller may read
   * none of it) until `limit` items and one more readable row (`more`),
   * the end (`exhausted`) or the examine/read budget (`budget`). `next` is
   * the row a continuation starts after: the last returned (`more`) or the
   * last examined (`budget`), null when a budget stop examined nothing.
   * `unreadable` counts the live uses before `next` the caller may not read
   * (a source whose edges are all of an older revision is no use).
   */
  async function collect({
    fetch,
    after,
    limit,
    examine,
    max = bound,
    batch = BATCH,
    counts = () => true,
  }) {
    const items = [];
    let examined = 0,
      lastReturned = null,
      unreadable = 0,
      unreadableAtLast = 0,
      outcome = null;
    scanning: while (outcome === null) {
      if (examined >= max) {
        outcome = "budget";
        break;
      }
      const page = await fetch(after, Math.min(batch, max - examined));
      for (const row of page.items) {
        let item;
        try {
          item = await examine(row);
        } catch (e) {
          if (examined > 0 && budgetStop(e)) {
            outcome = "budget";
            break scanning;
          }
          throw e;
        }
        examined++;
        after = row;
        if (item === undefined) {
          if ((row.head || row.publication) && counts(row)) unreadable++;
          continue;
        }
        if (items.length === limit) {
          // Look-ahead found another readable source: not returned.
          outcome = "more";
          break scanning;
        }
        items.push(item);
        lastReturned = row;
        unreadableAtLast = unreadable;
      }
      if (page.exhausted && outcome === null) outcome = "exhausted";
      if (page.spent && outcome === null) outcome = "budget";
    }
    return {
      items,
      outcome,
      next: outcome === "more" ? lastReturned : examined ? after : null,
      unreadable: outcome === "more" ? unreadableAtLast : unreadable,
    };
  }

  /** `state` with its own copy of `readBudget`, so what is loaded costs no one else. */
  function apart(state, readBudget = state.readBudget) {
    return { ...state, readBudget: { ...readBudget } };
  }

  /**
   * DG-593: one candidate of a table's Used in. A chart is examined on its
   * own copy of `budget`, the request's read budget before the first
   * candidate (as owned-chart-cascade.mjs decides each), so neither the other
   * charts nor the other sources decide whether it is shown; one whose own
   * check runs over it is treated as one the caller may not open.
   */
  async function tableEntry(tx, actor, state, budget, row) {
    if (row.kind !== "chart") return entry(tx, actor, state, row);
    try {
      return await entry(tx, actor, apart(state, budget), row);
    } catch (e) {
      if (budgetStop(e)) return undefined;
      throw e;
    }
  }

  /** One internal page of `usedIn` or `projectUses`. */
  function scanPage({ actor, documentId, part, position, limit, project }) {
    requireUuid(documentId);
    const named =
      part === undefined
        ? null
        : typeof part === "string" && USED_IN_PART.exec(part);
    if (part !== undefined && !named) throw new StoreError("invalid-input");
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100)
      throw new StoreError("invalid-input");
    const start = decodePosition(position);
    // DG-593: a table's only; carried on every error decided after it.
    let trashes;
    return c.store
      .read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        const d = await authorizeTarget(tx, actor, state, documentId);
        if (project && d.kind !== "project") throw new StoreError("not-found");
        const board = !project && d.kind === "whiteboard";
        if (named && !board) throw new StoreError("invalid-input");
        const table = !project && d.kind === "table";
        // DG-593: decided before the search, so that its running out of time
        // still says whether the caller may move the table to the Trash.
        trashes = table
          ? await mayTrash(tx, actor, apart(state), documentId)
          : undefined;
        const target = project
          ? { projectFolderId: d.folderId }
          : {
              documentId,
              part: named ? { type: named[1], id: named[2] } : null,
            };
        const budget = { ...state.readBudget };
        const { items, outcome, next, unreadable } = await collect({
          fetch: (after, n) => candidates(tx, target, after, n),
          after: start,
          limit,
          examine: (row) => entry(tx, actor, state, row),
          ...(table
            ? {
                fetch: tableCandidates(
                  tx,
                  documentId,
                  start,
                  config.pageCandidates ?? TABLE_CHARTS_LIMITS.candidates,
                ),
                examine: (row) => tableEntry(tx, actor, state, budget, row),
                max: config.pageCandidates ?? TABLE_CHARTS_LIMITS.candidates,
                batch: TABLE_CHARTS_LIMITS.batch,
                // A table's count is of its charts alone.
                counts: (row) => row.kind === "chart",
              }
            : {}),
        });
        const policyVersion = String(tx.policyEpoch);
        const counted = board || trashes ? { unreadableCount: unreadable } : {};
        validateManagedModel("DocumentUsedIn", {
          items,
          nextCursor: null,
          ...counted,
        });
        if (outcome === "exhausted")
          return {
            items,
            nextPosition: null,
            exhausted: true,
            policyVersion,
            ...counted,
          };
        // A budget stop before any source was examined cannot progress.
        if (next === null) throw new StoreError("capacity-exceeded");
        return {
          items,
          nextPosition: encodePosition(next),
          exhausted: false,
          policyVersion,
          ...counted,
        };
      })
      .catch((e) => {
        const error =
          e?.code === "read-budget-exceeded"
            ? new StoreError("capacity-exceeded")
            : e;
        // DG-593: a caller of this service learns who could not be answered.
        // Every HTTP answer is built from code and message alone.
        if (
          trashes !== undefined &&
          error instanceof Object &&
          Object.isExtensible(error)
        )
          error.mayTrash = trashes;
        throw error;
      });
  }
}
