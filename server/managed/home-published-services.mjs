import { StoreError } from "./store-errors.mjs";
import { createServiceContext } from "./service-context.mjs";
import { createSourceSelection } from "./source-selection.mjs";
import { capacity, homeAccess, homeActor } from "./home-access.mjs";
import { inLibrarySql } from "./owned-charts.mjs";
import { addDays, dayStart, windowDays } from "./stats-rollup.mjs";
// DG-337: the decisions below answer their folder chains and records from
// memory after one tree read and one set read, as the views batch does.
import { ROLE_MAP_FOLDERS } from "./role-map-cache.mjs";
import { READ_BUDGET_COUNTERS } from "./repositories/read-models.mjs";

/**
 * DG-495: "Your published work" on Home (GET /api/v1/me/published, RS-39
 * draft contract section 8). The signed-in person's live publications, the
 * most viewed first, each with three figures:
 *
 * - `views30d` and `mcpReads30d`: the statistics rules as they are
 *   (stats-rollup.mjs, DG-217): the `user` and `mcp` channels of
 *   `asset_views` over the window of the statistics page's `30d`, the 30 UTC
 *   days ending today. A day the rollup marked complete comes from
 *   `stats_asset_daily`; today and every unmarked day are counted live from
 *   `asset_views`, with `own = false` (the owner's own draft views are never
 *   counted). So each figure equals that asset's activity totals
 *   (`viewsUser`, `viewsMcp`) for `30d`. One statement for every candidate
 *   at once; it also orders them. This read never rolls a day up.
 * - `openComments`: the asset's open comment threads the caller sees
 *   (`threadVisible`): every open thread for a caller who authors the
 *   document, else those on its current publication or an earlier one. One
 *   statement for the rows shown.
 * - `usedIn`: the live assets (the kinds of the "Used in" read) whose current
 *   publication pins the asset (`reference_edges`, role `publication`) and
 *   whose current publication the caller may read; another source is never
 *   counted. At most `USED_IN_COUNTED` sources are examined per asset. One
 *   statement for the rows shown, then one policy decision per source.
 *
 * "The person's publications": live documents (`deleted_at` null; a trashed
 * one is withdrawn and absent) that the caller owns (`owner_id`) and that
 * have a current publication. At most `PUBLISHED_SCAN` of them (lowest id
 * first) are considered, and at most `PUBLISHED_CANDIDATES` of the most
 * viewed are decided; each row is shown only when the caller may still read
 * the document as Home reads it (home-access.mjs `documentView`), with the
 * head's title for its author, else the publication's recorded title.
 *
 * `published({ actor, limit, apiKey })`: `limit` 1 to `PUBLISHED_MAX`
 * (default `PUBLISHED_DEFAULT`); `{ items }`, empty for a person without a
 * publication. Read-only, no audit. Browser session only: the route never
 * passes `apiKey` (no MCP tool, lead ruling 2026-12-01, RS-39).
 */
export const PUBLISHED_DEFAULT = 3;
export const PUBLISHED_MAX = 10;
export const PUBLISHED_WINDOW_DAYS = 30;
/** Owned live publications one read considers, lowest id first. */
export const PUBLISHED_SCAN = 1000;
/** The most viewed candidates one read decides, in order, before it stops. */
export const PUBLISHED_CANDIDATES = 50;
/** Sources examined per row for `usedIn`, lowest id first. */
export const USED_IN_COUNTED = 50;
/** The source kinds of the "Used in" read (used-in-services.mjs). */
const USED_IN_SOURCE_KINDS = Object.freeze([
  "diagram",
  "component",
  "doc",
  "product",
  "story",
]);

const iso = (time) => new Date(time).toISOString();

/**
 * $1 the caller, $2 the window's first day, $3 today (both dates), $4 and $5
 * the window's start and end (times). The rollup's rows count only on a
 * marked day; `asset_views` counts every other day of the window, today
 * included, exactly as the statistics read (`series`) splits them.
 */
const VIEWS_SQL = `WITH mine AS (
    SELECT d.id FROM public.documents d
     WHERE d.owner_id = $1 AND d.deleted_at IS NULL
       AND d.publication_id IS NOT NULL
       AND ${inLibrarySql("d")}
     ORDER BY d.id
     LIMIT ${PUBLISHED_SCAN}
  ), marked AS (
    SELECT day FROM public.stats_rollup_days
     WHERE day >= $2::date AND day < $3::date
  ), rolled AS (
    SELECT s.document_id, sum(s.views_user) AS views_user,
           sum(s.views_mcp) AS views_mcp
      FROM public.stats_asset_daily s
      JOIN marked m ON m.day = s.day
     WHERE s.document_id IN (SELECT id FROM mine)
       AND s.day >= $2::date AND s.day < $3::date
     GROUP BY s.document_id
  ), live AS (
    SELECT v.document_id,
           count(*) FILTER (WHERE v.channel = 'user') AS views_user,
           count(*) FILTER (WHERE v.channel = 'mcp') AS views_mcp
      FROM public.asset_views v
     WHERE v.document_id IN (SELECT id FROM mine) AND v.own = false
       AND v.started_at >= $4::timestamptz AND v.started_at < $5::timestamptz
       AND NOT EXISTS (SELECT 1 FROM marked m
                        WHERE m.day = (v.started_at AT TIME ZONE 'UTC')::date)
     GROUP BY v.document_id
  )
  SELECT mine.id AS document_id,
         (COALESCE(r.views_user, 0) + COALESCE(l.views_user, 0))::int AS views,
         (COALESCE(r.views_mcp, 0) + COALESCE(l.views_mcp, 0))::int AS mcp
    FROM mine
    LEFT JOIN rolled r ON r.document_id = mine.id
    LEFT JOIN live l ON l.document_id = mine.id
   ORDER BY views DESC, mcp DESC, mine.id
   LIMIT ${PUBLISHED_CANDIDATES}`;

/**
 * $1 the rows' documents: their open threads, all of them and those a
 * publication reader sees (on the current publication or an earlier one).
 */
const COMMENTS_SQL = `SELECT t.document_id,
         count(*)::int AS open_all,
         (count(*) FILTER (WHERE p.number <= cur.number))::int AS open_published
    FROM public.comment_threads t
    JOIN public.documents d ON d.id = t.document_id
    LEFT JOIN public.publications p ON p.id = t.publication_id
    LEFT JOIN public.publications cur ON cur.id = d.publication_id
   WHERE t.document_id = ANY($1::uuid[]) AND t.status = 'open'
   GROUP BY t.document_id`;

/**
 * $1 the rows' documents, $2 the source kinds: per row, the live sources whose
 * current publication pins it, at most USED_IN_COUNTED, lowest id first.
 * A source with a legacy title counts too, as Used in lists it (DG-525).
 */
const USED_IN_SQL = `SELECT t.id AS target_id, s.id AS source_id, s.publication_id
    FROM unnest($1::uuid[]) AS t(id)
    CROSS JOIN LATERAL (
      SELECT d.id, d.publication_id
        FROM public.reference_edges e
        JOIN public.documents d ON d.id = e.source_document_id
       WHERE e.target_document_id = t.id AND e.role = 'publication'
         AND e.publication_id = d.publication_id
         AND d.deleted_at IS NULL AND d.id <> t.id
         AND d.kind = ANY($2::text[])
       ORDER BY d.id
       LIMIT ${USED_IN_COUNTED}) s`;

export function createHomePublished(config) {
  const c = config.context ?? createServiceContext(config),
    sources =
      config.sources ?? createSourceSelection({ ...config, context: c }),
    access = homeAccess(c, sources);

  /**
   * The folder tree and the records of `ids`, entered into this read
   * transaction's shared reads; each later facts load answers them from
   * memory, charged and refused as its own reads would be. Nothing without
   * the set reads.
   */
  async function prefetch(tx, state, ids, tree) {
    const budget = state?.readBudget;
    if (!budget || !ids.length) return;
    const reads = tx.readModels?.withMetadataBudget?.({
      maxBytes: String(budget.metadataBytes),
      repeatable: true,
      shared: true,
    });
    if (typeof reads?.documents?.prefetchRecords !== "function") return;
    if (tree && typeof reads.folders?.prefetchTree === "function")
      await reads.folders.prefetchTree({
        tenantId: c.settings.tenantId,
        maxFolders: ROLE_MAP_FOLDERS,
      });
    await reads.documents.prefetchRecords({
      tenantId: c.settings.tenantId,
      ids,
      budget: Object.fromEntries(
        READ_BUDGET_COUNTERS.map((k) => [k, String(budget[k])]),
      ),
    });
  }

  /** Per row, the sources the caller may read through their publication. */
  async function usedIn(tx, actor, state, ids) {
    const { rows } = await tx.query(USED_IN_SQL, [ids, USED_IN_SOURCE_KINDS]);
    const out = new Map(ids.map((id) => [id, 0]));
    if (!rows.length) return out;
    await prefetch(tx, state, [...new Set(rows.map((r) => r.source_id))]);
    const readable = new Map();
    for (const r of rows) {
      if (!readable.has(r.source_id))
        readable.set(
          r.source_id,
          (await access.publication(
            tx,
            actor,
            state,
            r.source_id,
            r.publication_id,
          )) !== null,
        );
      if (readable.get(r.source_id))
        out.set(r.target_id, out.get(r.target_id) + 1);
    }
    return out;
  }

  return Object.freeze({
    /** GET /api/v1/me/published: `{ items }`, the most viewed first. */
    published({ actor, limit = PUBLISHED_DEFAULT, apiKey = false }) {
      homeActor(actor, apiKey);
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > PUBLISHED_MAX)
        throw new StoreError("invalid-input");
      return c.store
        .read(async (tx) => {
          const state = await c.authenticate(tx, actor);
          const days = windowDays(state.now, PUBLISHED_WINDOW_DAYS),
            first = days[0],
            today = days.at(-1);
          const { rows } = await tx.query(VIEWS_SQL, [
            actor.id,
            first,
            today,
            iso(dayStart(first)),
            iso(dayStart(addDays(today, 1))),
          ]);
          if (!rows.length) return { items: [] };
          await prefetch(
            tx,
            state,
            rows.map((r) => r.document_id),
            true,
          );
          const shown = [];
          for (const r of rows) {
            if (shown.length >= limit) break;
            const view = await access.documentView(
              tx,
              actor,
              state,
              r.document_id,
            );
            if (view) shown.push({ row: r, view });
          }
          if (!shown.length) return { items: [] };
          const ids = shown.map((s) => s.row.document_id);
          const { rows: threads } = await tx.query(COMMENTS_SQL, [ids]);
          const open = new Map(threads.map((t) => [t.document_id, t]));
          const uses = await usedIn(tx, actor, state, ids);
          return {
            items: shown.map(({ row, view }) => {
              const t = open.get(row.document_id);
              return {
                documentId: row.document_id,
                title: view.title,
                kind: view.kind,
                views30d: row.views,
                mcpReads30d: row.mcp,
                openComments: t
                  ? view.authors
                    ? t.open_all
                    : t.open_published
                  : 0,
                usedIn: uses.get(row.document_id) ?? 0,
              };
            }),
          };
        })
        .catch(capacity);
    },
  });
}
