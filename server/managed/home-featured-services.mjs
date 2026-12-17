import { StoreError } from "./store-errors.mjs";
import {
  commandAudit,
  createServiceContext,
  requireDecision,
} from "./service-context.mjs";
import {
  createAdministratorAuthority,
  createGroupAdministratorEvidence,
  loadAdministrationFacts,
  requireUuid,
} from "./facts.mjs";
import { evaluateAdministration, evaluatePolicy } from "./policy.mjs";
import { projectPublishedDocumentItem } from "./projections.mjs";
import { publishedItem } from "./read-services.mjs";
import { attachTags } from "./folder-services.mjs";
import { areaSlotsOf } from "./catalog-documents.mjs";
import { PUBLIC_ROOT_SLOT } from "./area-slots.mjs";
import { addDays, dayStart, utcDay } from "./stats-rollup.mjs";
import { capacity, homeActor, people } from "./home-access.mjs";
import { inLibrarySql } from "./owned-charts.mjs";

/**
 * DG-494: the publications an administrator features on Home, first in
 * New in Public (docs/managed-platform-contract.md, Home section 5).
 * `public.home_featured` (the home-featured migration) holds at most two
 * rows, ordered by `position`; each names a document.
 *
 * - `featured({ actor, apiKey })` (GET /api/v1/home/featured): `{ items }`,
 *   at most two, in the administrator's order. Each item is the library
 *   listing's own item (`PublishedDocumentItem`: the document's current
 *   publication, with its tags) plus `views30d`. An entry is dropped, never
 *   named, when its document is deleted or has no current publication, when
 *   it no longer sits in the Public tree, when its kind is not Public work
 *   (catalog entries, images, themes, document designs, as New in Public
 *   leaves them out), or when the caller may not read that publication
 *   (`publication.read`, the listing's rule). A caller who may not read
 *   Public therefore gets `{ items: [] }`, never 404. A browser session;
 *   with `apiKey: true` (only an MCP adapter passes it) also a personal API
 *   key acting as its own person. A read: no audit.
 * - `setFeatured({ actor, input, requestId })` (PUT
 *   /api/v1/admin/home/featured): `{ publicationIds }`, zero to two
 *   distinct publication IDs in order; an empty list clears. Administrators
 *   only (`admin.home-featured.manage`); anyone else `not-found`, decided
 *   before `input` is examined, so a malformed list from anyone else is
 *   `not-found` too, never `invalid-input`. Each ID
 *   must be the current publication of a live document the read above
 *   would show to this administrator, else `featured-not-public` and
 *   nothing is written. One transaction under an advisory lock replaces
 *   every row and appends one audit row (`admin.home-featured.set`, on the
 *   tenant, details: the publication and document IDs in order); a list
 *   equal to the stored one writes nothing. Answers what the read answers
 *   the administrator afterwards.
 *
 * `views30d`: people's views of the document in the 30 UTC days ending
 * today, by the statistics rules (stats-rollup.mjs): the `user` channel
 * only (MCP reads are not people's views) and never the owner's own draft
 * views (`asset_views.own`). Days the rollup has completed are read from
 * `stats_asset_daily`; any other day of the window, and today, are counted
 * live from `asset_views` with the statements the rollup uses, so the
 * number equals AssetActivity's `viewsUser` total over `30d`.
 *
 * The store holds no publication summary, so no item carries `summary`.
 */
export const FEATURED_MAX = 2;
export const FEATURED_ACTION = "admin.home-featured.manage";
export const FEATURED_AUDIT_ACTION = "admin.home-featured.set";
/** The window of `views30d`, in UTC days ending today. */
export const FEATURED_VIEW_DAYS = 30;
/** Kinds New in Public never shows (src/managed/home/page-model.ts). */
const NOT_PUBLIC_WORK = new Set([
  "catalog-entry",
  "image",
  "theme",
  "document-design",
  // DG-547: a theme package lives in Design, like its theme.
  "design-package",
]);
/**
 * One writer at a time: the transaction-scoped advisory lock on
 * `hashtextextended('home-featured', 0)`, a key derived from a name as the
 * store's other advisory locks derive theirs, never a bare number that
 * could meet another lock's.
 */
const LOCK_NAME = "home-featured";
/** Decision codes that leave an entry out silently (as home-access.mjs). */
const SKIPPED = Object.freeze([
  "forbidden",
  "not-found",
  "invalid-scope",
  "dependency-denied",
  "audience-unproven",
]);
const refused = (e) =>
  e?.name === "StoreError" && ["not-found", "invalid-input"].includes(e.code);

/** `{ publicationIds }`: 0..2 distinct canonical UUIDs, nothing else. */
function request(input) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).some((key) => key !== "publicationIds") ||
    !Array.isArray(input.publicationIds) ||
    input.publicationIds.length > FEATURED_MAX
  )
    throw new StoreError("invalid-input");
  const ids = input.publicationIds.map((id) => {
    if (typeof id !== "string") throw new StoreError("invalid-input");
    return requireUuid(id).toLowerCase();
  });
  if (new Set(ids).size !== ids.length) throw new StoreError("invalid-input");
  return ids;
}

export function createHomeFeatured(config) {
  const {
    administratorEvidence = createGroupAdministratorEvidence({
      tenantId: config.tenantId,
    }),
    ...serviceConfig
  } = config;
  const c = createServiceContext({ ...serviceConfig, administratorEvidence }),
    tenantId = c.settings.tenantId,
    administrators = createAdministratorAuthority({
      tenantId,
      groupEvidence: administratorEvidence,
    });

  async function administrator(tx, actor) {
    const state = await c.authenticate(tx, actor);
    const facts = await loadAdministrationFacts(tx, {
      tenantId,
      actor,
      now: state.now,
      action: FEATURED_ACTION,
      authority: administrators,
      readBudget: state.readBudget,
      subjectId: null,
      countAdministrators: false,
    });
    const decision = evaluateAdministration({
      actor,
      action: FEATURED_ACTION,
      facts,
      now: state.now,
    });
    // As the administration services map their denials.
    if (!decision.allowed)
      throw new StoreError(
        decision.code === "authentication-required"
          ? "authentication-required"
          : decision.code === "policy-unavailable"
            ? "unavailable"
            : "not-found",
      );
    return state;
  }

  /**
   * The listing item of `documentId`'s current publication as `actor` may
   * read it in Public, with the publication ID; or null.
   */
  async function featuredItem(tx, actor, state, documentId) {
    const { rows } = await tx.query(
      `SELECT d.publication_id, d.kind FROM public.documents d WHERE d.id = $1 AND d.deleted_at IS NULL AND ${inLibrarySql("d")}`,
      [documentId],
    );
    const publicationId = rows[0]?.publication_id;
    if (!publicationId || NOT_PUBLIC_WORK.has(rows[0].kind)) return null;
    const resource = { kind: "publication", id: publicationId };
    let facts;
    try {
      facts = await c.load(tx, actor, state, "publication.read", resource);
    } catch (e) {
      if (refused(e)) return null;
      throw e;
    }
    const decision = evaluatePolicy({
      facts,
      actor,
      now: state.now,
      action: "publication.read",
      resource,
      operation: {},
    });
    if (!decision.allowed) {
      if (SKIPPED.includes(decision.code)) return null;
      requireDecision(decision);
      return null;
    }
    const p = facts.publications?.[publicationId],
      d = facts.documents?.[documentId];
    if (!p || p.documentId !== documentId || !d) return null;
    let slots;
    try {
      slots = await areaSlotsOf(tx, c, state, d.folderId);
    } catch (e) {
      if (refused(e)) return null;
      throw e;
    }
    if (slots.at(-1) !== PUBLIC_ROOT_SLOT) return null;
    // The owner's display name: from the facts that authorized the read,
    // else from the subjects table (the listing's `owner`).
    let subjects = facts.subjects ?? {};
    if (!subjects[d.ownerId]) {
      const found = (await people(tx, [d.ownerId])).get(d.ownerId);
      if (!found) return null;
      subjects = { ...subjects, [d.ownerId]: found };
    }
    const item = projectPublishedDocumentItem(
      publishedItem(p, { ...facts, subjects }),
    );
    return { item: { ...item }, publicationId };
  }

  /** People's views of `documentId` in the window ending at `now`. */
  async function views30d(tx, documentId, now) {
    const today = utcDay(now),
      first = addDays(today, 1 - FEATURED_VIEW_DAYS),
      end = addDays(today, 1);
    const { rows } = await tx.query(
      `WITH marked AS (
         SELECT day FROM public.stats_rollup_days
          WHERE day >= $2::date AND day < $3::date)
       SELECT (COALESCE((SELECT sum(s.views_user) FROM public.stats_asset_daily s
                          WHERE s.document_id = $1 AND s.day >= $2::date
                            AND s.day < $3::date
                            AND s.day IN (SELECT day FROM marked)), 0)
             + (SELECT count(*) FROM public.asset_views v
                 WHERE v.document_id = $1 AND v.own = false
                   AND v.channel = 'user'
                   AND v.started_at >= $4::timestamptz
                   AND v.started_at < $5::timestamptz
                   AND (v.started_at AT TIME ZONE 'UTC')::date
                       NOT IN (SELECT day FROM marked)))::int AS views`,
      [
        documentId,
        first,
        today,
        new Date(dayStart(first)).toISOString(),
        new Date(dayStart(end)).toISOString(),
      ],
    );
    return Number(rows[0]?.views ?? 0);
  }

  /** The stored list, as `actor` may see it, in order. */
  async function readList(tx, actor, state) {
    const { rows } = await tx.query(
      `SELECT document_id FROM public.home_featured
        ORDER BY position LIMIT ${FEATURED_MAX}`,
    );
    const items = [];
    for (const row of rows) {
      const found = await featuredItem(tx, actor, state, row.document_id);
      if (found) items.push(found.item);
    }
    await attachTags(tx, "document", items);
    for (const item of items)
      item.views30d = await views30d(tx, item.id, state.now);
    return { items };
  }

  return Object.freeze({
    /** GET /api/v1/home/featured: `{ items }`; never writes. */
    featured({ actor, apiKey = false }) {
      homeActor(actor, apiKey);
      return c.store
        .read(async (tx) => {
          const state = await c.authenticate(tx, actor);
          return readList(tx, actor, state);
        })
        .catch(capacity);
    },

    /** PUT /api/v1/admin/home/featured: `{ publicationIds }` → `{ items }`. */
    setFeatured({ actor, input, requestId }) {
      const audit = commandAudit(actor, FEATURED_AUDIT_ACTION, requestId);
      return c.store
        .transaction(async (tx) => {
          // The administrator check comes first, so anyone else gets
          // not-found whatever they sent, never a validation detail (the
          // route gates before the body; the MCP tool reaches this directly).
          const state = await administrator(tx, actor);
          const ids = request(input);
          await tx.query(
            "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
            [LOCK_NAME],
          );
          const documents = [];
          for (const id of ids) {
            const { rows } = await tx.query(
              `SELECT d.id FROM public.publications p
                 JOIN public.documents d
                   ON d.id = p.document_id AND d.publication_id = p.id
                  AND d.deleted_at IS NULL
                WHERE p.id = $1`,
              [id],
            );
            const documentId = rows[0]?.id;
            const found = documentId
              ? await featuredItem(tx, actor, state, documentId)
              : null;
            if (!found || found.publicationId !== id)
              throw new StoreError("featured-not-public");
            documents.push(documentId);
          }
          const { rows: stored } = await tx.query(
            "SELECT document_id FROM public.home_featured ORDER BY position",
          );
          const unchanged =
            stored.length === documents.length &&
            stored.every((row, i) => row.document_id === documents[i]);
          if (!unchanged) {
            await tx.query("DELETE FROM public.home_featured");
            for (const [i, documentId] of documents.entries())
              await tx.query(
                `INSERT INTO public.home_featured
                   (position, document_id, featured_by)
                 VALUES ($1, $2, $3)`,
                [i + 1, documentId, actor.id],
              );
            await tx.audit.append({
              ...audit,
              resourceId: tenantId,
              details: { publicationIds: ids, documentIds: documents },
            });
          }
          return readList(tx, actor, state);
        })
        .catch(capacity);
    },
  });
}
