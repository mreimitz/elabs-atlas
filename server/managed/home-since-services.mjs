import { StoreError } from "./store-errors.mjs";
import { createServiceContext } from "./service-context.mjs";
import { createSourceSelection } from "./source-selection.mjs";
import { capacity, homeAccess, homeActor, people } from "./home-access.mjs";

/**
 * DG-488 step 4: "Changed since your last visit"
 * (docs/managed-platform-contract.md, "Changed since your last visit
 * (DG-488)"). A per-person mark (public.home_visits, schema 114) and what
 * changed around the caller after it, each row checked at read.
 *
 * - `since({ actor, limit, apiKey })` (GET /api/v1/me/since) reads the mark
 *   inside a read-only transaction and never writes it; the MCP read (DG-488
 *   step 5) calls this same function with `apiKey: true`.
 * - `markSeen({ actor })` (POST /api/v1/me/home/seen) moves the caller's
 *   mark to the database time of the request, never backwards. Browser
 *   session only; refused during directory-outage grace by `authenticate`
 *   in a write transaction (503 `session-read-only`). No audit row.
 */
export const SINCE_DEFAULT = 5;
export const SINCE_MAX = 20;
const TOTAL = 100;
const SHARES = 50;
const FOLDER_DOCUMENTS = 200;
const PROJECT_ENTRIES = 50;
const WATCHES = 50;
const RELEASES = 5;
/** Without a mark, the answer starts this long before the read. */
export const FIRST_VISIT_MS = 7 * 24 * 3600 * 1000;

const iso = (value) => new Date(value).toISOString();

export function createHomeSince(config) {
  const c = config.context ?? createServiceContext(config),
    sources =
      config.sources ?? createSourceSelection({ ...config, context: c }),
    access = homeAccess(c, sources);

  async function shares(tx, actor, state, since) {
    if (typeof actor.objectId !== "string") return [];
    const { rows } = await tx.query(
      `SELECT g.document_id, max(g.created_at) AS at
         FROM public.asset_grants g
         JOIN public.documents d
           ON d.id = g.document_id AND d.deleted_at IS NULL
          AND d.visibility = 'shared'
        WHERE g.tenant_id = $1 AND g.principal_type = 'user'
          AND g.object_id = $2 AND g.created_at > $3
        GROUP BY g.document_id
        ORDER BY at DESC, g.document_id
        LIMIT ${SHARES}`,
      [c.settings.tenantId, actor.objectId, since],
    );
    const out = [];
    for (const r of rows) {
      const view = await access.documentView(tx, actor, state, r.document_id);
      if (!view) continue;
      out.push({
        kind: "document-shared",
        actorId: null,
        target: { type: "document", id: r.document_id, title: view.title },
        count: 1,
        at: iso(r.at),
      });
    }
    return out;
  }

  async function folderChanges(tx, actor, state, since) {
    if (typeof actor.objectId !== "string") return [];
    // The folders the caller holds a user grant on and, below each, every
    // folder down to a restricted one; their live shared documents changed
    // by someone else since the mark, the most recently changed first (the
    // cap keeps the newest). Each document is one probe of revisions_history;
    // the publications probe scans that document's publications through
    // publications_target_scan (document_id, id), which carries no time, so
    // it reads every publication of the document rather than one time range.
    // Per document, change and person.
    const { rows } = await tx.query(
      `WITH RECURSIVE tree AS (
         SELECT f.id FROM public.folders f
          WHERE f.id IN (SELECT g.folder_id FROM public.folder_grants g
                          WHERE g.tenant_id = $1 AND g.principal_type = 'user'
                            AND g.object_id = $2)
            AND f.deleted_at IS NULL
         UNION
         SELECT child.id FROM public.folders child
           JOIN tree ON child.parent_id = tree.id
          WHERE child.access_mode = 'inherited' AND child.deleted_at IS NULL),
       docs AS (
         SELECT d.id, d.folder_id FROM public.documents d
           LEFT JOIN LATERAL (
             SELECT max(r.created_at) AS at FROM public.revisions r
              WHERE r.document_id = d.id AND r.created_at > $3
                AND r.actor_id <> $4) rv ON true
           LEFT JOIN LATERAL (
             SELECT max(p.created_at) AS at FROM public.publications p
              WHERE p.document_id = d.id AND p.created_at > $3
                AND p.author_id <> $4) pb ON true
          WHERE d.folder_id IN (SELECT id FROM tree)
            AND d.deleted_at IS NULL AND d.visibility = 'shared'
            AND (rv.at IS NOT NULL OR pb.at IS NOT NULL)
          ORDER BY greatest(rv.at, pb.at) DESC, d.id
          LIMIT ${FOLDER_DOCUMENTS})
       SELECT docs.id AS document_id, docs.folder_id, f.name AS folder_name,
              c.type, c.person, count(*)::int AS n, max(c.at) AS at
         FROM docs
         JOIN public.folders f ON f.id = docs.folder_id
         JOIN LATERAL (
           SELECT 'revision' AS type, r.actor_id AS person, r.created_at AS at
             FROM public.revisions r
            WHERE r.document_id = docs.id AND r.created_at > $3
              AND r.actor_id <> $4
           UNION ALL
           SELECT 'publication', p.author_id, p.created_at
             FROM public.publications p
            WHERE p.document_id = docs.id AND p.created_at > $3
              AND p.author_id <> $4) c ON true
        GROUP BY docs.id, docs.folder_id, f.name, c.type, c.person`,
      [c.settings.tenantId, actor.objectId, since, actor.id],
    );
    const views = new Map(),
      groups = new Map();
    for (const r of rows) {
      if (!views.has(r.document_id))
        views.set(
          r.document_id,
          await access.documentView(tx, actor, state, r.document_id),
        );
      const view = views.get(r.document_id);
      // An author sees every saved revision; a reader the publications.
      if (!view || (view.authors ? "revision" : "publication") !== r.type)
        continue;
      const key = `${r.folder_id}:${r.person}`;
      const g = groups.get(key) ?? {
        kind: "folder-changes",
        actorId: r.person,
        target: { type: "folder", id: r.folder_id, title: r.folder_name },
        count: 0,
        at: iso(r.at),
      };
      g.count += r.n;
      if (new Date(r.at) > new Date(g.at)) g.at = iso(r.at);
      groups.set(key, g);
    }
    return [...groups.values()];
  }

  async function projectUpdates(tx, actor, state, since) {
    const { rows } = await tx.query(
      `SELECT n.event, n.document_id, n.part_document_id, n.publication_id,
              n.actor_id, n.burst_count, n.created_at
         FROM public.notification_entries n
        WHERE n.recipient_id = $1
          AND n.event IN ('project-stage', 'project-release')
          AND n.created_at > $2
        ORDER BY n.created_at DESC, n.id DESC
        LIMIT ${PROJECT_ENTRIES}`,
      [actor.id, since],
    );
    const out = [];
    for (const r of rows) {
      if (!r.publication_id) continue;
      const of =
        r.event === "project-release" ? r.part_document_id : r.document_id;
      if (!(await access.publication(tx, actor, state, of, r.publication_id)))
        continue;
      const view = await access.documentView(tx, actor, state, r.document_id);
      if (!view || view.kind !== "project") continue;
      out.push({
        kind: "project-update",
        actorId: r.actor_id,
        target: { type: "project", id: r.document_id, title: view.title },
        count: Number(r.burst_count) || 1,
        at: iso(r.created_at),
      });
    }
    return out;
  }

  async function watched(tx, actor, state, since) {
    const { rows } = await tx.query(
      `WITH w AS (
         SELECT w.document_id FROM public.asset_watches w
           JOIN public.documents d
             ON d.id = w.document_id AND d.deleted_at IS NULL
          WHERE w.subject_id = $1 AND w.state = 'watch'
          ORDER BY w.updated_at DESC, w.document_id
          LIMIT ${WATCHES})
       SELECT w.document_id, count(p.id)::int AS n, max(p.created_at) AS at,
              (array_agg(p.author_id ORDER BY p.created_at DESC, p.id DESC))[1]
                AS person
         FROM w JOIN public.publications p
           ON p.document_id = w.document_id AND p.created_at > $2
          AND p.author_id <> $1
        GROUP BY w.document_id`,
      [actor.id, since],
    );
    const out = [];
    for (const r of rows) {
      const view = await access.documentView(tx, actor, state, r.document_id);
      if (!view) continue;
      out.push({
        kind: "watched-publication",
        actorId: r.person,
        target: { type: "document", id: r.document_id, title: view.title },
        count: r.n,
        at: iso(r.at),
      });
    }
    return out;
  }

  async function releases(tx, since) {
    const { rows } = await tx.query(
      `SELECT version, announced_at FROM public.release_announcements
        WHERE announced_at > $1
        ORDER BY announced_at DESC, version
        LIMIT ${RELEASES}`,
      [since],
    );
    return rows.map((r) => ({
      kind: "product-update",
      actorId: null,
      target: { type: "release", id: r.version, title: r.version },
      count: 1,
      at: iso(r.announced_at),
    }));
  }

  return Object.freeze({
    /** GET /api/v1/me/since: `{ items, since, total }`; never writes. */
    since({ actor, limit = SINCE_DEFAULT, apiKey = false }) {
      homeActor(actor, apiKey);
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > SINCE_MAX)
        throw new StoreError("invalid-input");
      return c.store
        .read(async (tx) => {
          const state = await c.authenticate(tx, actor);
          const { rows: marks } = await tx.query(
            "SELECT seen_at FROM public.home_visits WHERE subject_id = $1",
            [actor.id],
          );
          const since = marks.length
            ? new Date(marks[0].seen_at)
            : new Date(Number(state.now) - FIRST_VISIT_MS);
          const rows = [
            ...(await shares(tx, actor, state, since)),
            ...(await folderChanges(tx, actor, state, since)),
            ...(await projectUpdates(tx, actor, state, since)),
            ...(await watched(tx, actor, state, since)),
            ...(await releases(tx, since)),
          ]
            .sort(
              (a, b) =>
                b.at.localeCompare(a.at) ||
                a.kind.localeCompare(b.kind) ||
                String(a.target.id).localeCompare(String(b.target.id)),
            )
            .slice(0, TOTAL);
          const shown = rows.slice(0, limit);
          const names = await people(
            tx,
            shown.map((r) => r.actorId),
          );
          return {
            items: shown.map(({ actorId, ...row }) => ({
              kind: row.kind,
              actor: actorId
                ? (names.get(actorId) ?? {
                    id: actorId,
                    displayName: "Unknown person",
                  })
                : null,
              target: row.target,
              count: row.count,
              at: row.at,
            })),
            since: since.toISOString(),
            total: rows.length,
          };
        })
        .catch(capacity);
    },

    /** POST /api/v1/me/home/seen: the caller's mark moves to now. */
    markSeen({ actor }) {
      homeActor(actor, false);
      return c.store.transaction(async (tx) => {
        await c.authenticate(tx, actor);
        await tx.query(
          `INSERT INTO public.home_visits AS v (subject_id, seen_at)
           VALUES ($1, clock_timestamp())
           ON CONFLICT (subject_id)
           DO UPDATE SET seen_at = GREATEST(v.seen_at, EXCLUDED.seen_at)`,
          [actor.id],
        );
        return null;
      });
    },
  });
}
