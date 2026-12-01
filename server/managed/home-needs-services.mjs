import { createServiceContext } from "./service-context.mjs";
import { createSourceSelection } from "./source-selection.mjs";
import { presentationFront, versionStep } from "./story-templates.mjs";
import { compareVersions, parseTemplate } from "./story-template.mjs";
import {
  capacity,
  displayTitle,
  homeAccess,
  homeActor,
  people,
} from "./home-access.mjs";

/**
 * DG-488 step 3: "What needs you" (docs/managed-platform-contract.md, "What
 * needs you (DG-488)"; GET /api/v1/me/needs). One row per open cause,
 * grouped on the server, each checked at read; read state is never looked
 * at. The kinds and the stored fact that keeps each open:
 *
 * - `mention`, `reply`: open threads the caller takes part in
 *   (comment_participants; a mentioned person is added as a participant),
 *   the caller's newest live entry, the newest live entry and the newest
 *   live entry naming the caller in `mentions` after it.
 * - `takeover-request`: editing_locks held by the caller with a request,
 *   still live (index editing_locks_takeover_holder, schema 114).
 * - `template-update`: the caller's `template-published` entries of a story
 *   template whose story's head still names the template and pins a lower
 *   version; one row per template publication. `template.step` (DG-502) is
 *   how that publication's version differs from the template document's
 *   previous publication (the inbox's `step`), when that one has the same
 *   template name and a lower version.
 * - `project-application`: open applications on live projects the caller
 *   may decide, confirmed through the project services' own listing.
 * - `review-request`: the reviewable proposal listing and the reviewer
 *   folder publication listing.
 * - `starter-content`, `orphaned-folders`: the administration reads; a
 *   refusal (not an administrator) leaves the kind out.
 *
 * `config.peers` (each optional; a missing one leaves its kinds out):
 * `proposals({ actor })` → `{ items }` (Proposal), `folderPublications({
 * actor })` → `{ items }`, `starterContent({ actor })` → `{ canAdd }`,
 * `orphanedFolders({ actor })` → `{ items }`, `projectApplications({ actor,
 * documentId })` → `{ items }` (Application).
 *
 * `needs({ actor, apiKey })` writes nothing; `apiKey: true` is only for the
 * MCP adapter (DG-488 step 5).
 */
export const NEEDS_LIMIT = 20;

/**
 * DG-502: `{ step }` when manifest `before` (the template document's previous
 * publication) names the same template as `next` at a lower version, `step`
 * `major`, `minor` or `patch` (versionStep); else `{}`.
 */
export function templateStep(next, before) {
  if (!next || !before || before.template !== next.template) return {};
  const step = versionStep(before.version, next.version);
  return step ? { step } : {};
}
const PARTICIPATIONS = 200;
const LOCKS = 50;
const APPLICATIONS = 50;
const TEMPLATE_ENTRIES = 200;
const PROPOSALS = 50;
const ORPHANS = 100;
const EXCERPT = 200;
// An excerpt is one line of plain text: control characters become spaces.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]+/g;

const iso = (value) => new Date(value).toISOString();
function excerpt(body) {
  if (typeof body !== "string") return null;
  const flat = body.replace(CONTROL, " ").replace(/\s+/g, " ").trim();
  return [...flat].slice(0, EXCERPT).join("");
}
/**
 * Refusals that leave a peer's kind out instead of failing the read: the
 * caller may not use that peer (not an administrator, not a reviewer).
 * Anything else, `invalid-input` included, is a fault and fails the read.
 */
const peerRefused = (e) =>
  e?.name === "StoreError" && ["not-found", "forbidden"].includes(e.code);

export function createHomeNeeds(config) {
  const c = config.context ?? createServiceContext(config),
    sources =
      config.sources ?? createSourceSelection({ ...config, context: c }),
    peers = config.peers ?? {},
    access = homeAccess(c, sources);

  async function peer(name, input) {
    if (typeof peers[name] !== "function") return null;
    try {
      return await peers[name](input);
    } catch (e) {
      if (peerRefused(e)) return null;
      throw e;
    }
  }

  async function comments(tx, actor, state) {
    const { rows } = await tx.query(
      // The cap keeps the threads with the newest live entry (one probe of
      // comment_entries_thread per open participation), so a new mention in
      // an old thread is never cut off by newer quiet threads.
      `WITH mine AS (
         SELECT t.id, t.document_id
           FROM public.comment_participants cp
           JOIN public.comment_threads t
             ON t.id = cp.thread_id AND t.status = 'open'
           LEFT JOIN LATERAL (
             SELECT max(e.created_at) AS at FROM public.comment_entries e
              WHERE e.thread_id = t.id AND e.deleted_at IS NULL) newest ON true
          WHERE cp.subject_id = $1
          ORDER BY newest.at DESC NULLS LAST, t.id DESC
          LIMIT ${PARTICIPATIONS})
       SELECT m.id AS thread_id, m.document_id, own.at AS own_at,
              last.author_id AS last_author, last.body AS last_body,
              last.created_at AS last_at,
              men.author_id AS mention_author, men.body AS mention_body,
              men.created_at AS mention_at
         FROM mine m
         LEFT JOIN LATERAL (
           SELECT max(e.created_at) AS at FROM public.comment_entries e
            WHERE e.thread_id = m.id AND e.author_id = $1
              AND e.deleted_at IS NULL) own ON true
         LEFT JOIN LATERAL (
           SELECT e.author_id, e.body, e.created_at
             FROM public.comment_entries e
            WHERE e.thread_id = m.id AND e.deleted_at IS NULL
            ORDER BY e.created_at DESC, e.id DESC LIMIT 1) last ON true
         LEFT JOIN LATERAL (
           SELECT e.author_id, e.body, e.created_at
             FROM public.comment_entries e
            WHERE e.thread_id = m.id AND e.deleted_at IS NULL
              AND e.author_id <> $1 AND $1 = ANY(e.mentions)
              AND (own.at IS NULL OR e.created_at > own.at)
            ORDER BY e.created_at DESC, e.id DESC LIMIT 1) men ON true`,
      [actor.id],
    );
    const out = [],
      cache = new Map();
    for (const r of rows) {
      let kind = null,
        by = null,
        at = null,
        body = null;
      if (r.mention_author) {
        kind = "mention";
        by = r.mention_author;
        at = r.mention_at;
        body = r.mention_body;
      } else if (
        r.own_at &&
        r.last_author &&
        r.last_author !== actor.id &&
        new Date(r.last_at) > new Date(r.own_at)
      ) {
        kind = "reply";
        by = r.last_author;
        at = r.last_at;
        body = r.last_body;
      }
      if (!kind) continue;
      const title = await access.threadTitle(
        tx,
        actor,
        state,
        r.document_id,
        r.thread_id,
        cache,
      );
      if (title === null) continue;
      out.push({
        id: `${kind}:${r.thread_id}`,
        kind,
        actorId: by,
        count: 1,
        createdAt: iso(at),
        excerpt: excerpt(body),
        document: { documentId: r.document_id, title },
      });
    }
    return out;
  }

  async function takeovers(tx, actor, state) {
    const { rows } = await tx.query(
      `SELECT document_id, takeover_requested_by, takeover_requested_at
         FROM public.editing_locks
        WHERE holder_id = $1 AND takeover_requested_by IS NOT NULL
          AND expires_at > $2
        ORDER BY takeover_requested_at DESC, document_id
        LIMIT ${LOCKS}`,
      [actor.id, new Date(Number(state.now))],
    );
    const out = [];
    for (const r of rows) {
      const d = await access.authored(tx, actor, state, r.document_id);
      if (!d) continue;
      out.push({
        id: `takeover-request:${r.document_id}`,
        kind: "takeover-request",
        actorId: r.takeover_requested_by,
        count: 1,
        createdAt: iso(r.takeover_requested_at),
        excerpt: null,
        document: { documentId: r.document_id, title: d.title },
      });
    }
    return out;
  }

  async function templates(tx, actor, state) {
    // One statement: the entries, once per template publication the one
    // before it (DG-502, publications' UNIQUE (document_id, number)), and
    // once each the texts they need.
    const { rows } = await tx.query(
      `WITH e AS (
         SELECT n.publication_id, n.part_document_id, n.document_id,
                n.created_at, d.head_revision_id AS story_revision,
                p.revision_id AS template_revision, p.number
           FROM public.notification_entries n
           JOIN public.documents d
             ON d.id = n.document_id AND d.deleted_at IS NULL
            AND d.kind = 'story'
           JOIN public.documents td
             ON td.id = n.part_document_id AND td.deleted_at IS NULL
            AND td.kind = 'story-template'
           JOIN public.publications p
             ON p.id = n.publication_id AND p.document_id = n.part_document_id
          WHERE n.recipient_id = $1 AND n.event = 'template-published'
          ORDER BY n.created_at DESC, n.id DESC
          LIMIT ${TEMPLATE_ENTRIES}),
       prev AS (
         SELECT u.publication_id,
                (SELECT b.revision_id FROM public.publications b
                  WHERE b.document_id = u.part_document_id
                    AND b.number < u.number
                  ORDER BY b.number DESC LIMIT 1) AS revision_id
           FROM (SELECT DISTINCT publication_id, part_document_id, number
                   FROM e) u)
       SELECT (SELECT coalesce(json_agg(e), '[]'::json) FROM e) AS entries,
              (SELECT coalesce(json_object_agg(prev.publication_id,
                        prev.revision_id), '{}'::json)
                 FROM prev WHERE prev.revision_id IS NOT NULL) AS previous,
              (SELECT coalesce(json_object_agg(r.id,
                        convert_from(r.source_bytes, 'UTF8')), '{}'::json)
                 FROM public.revisions r
                WHERE r.id IN (SELECT story_revision FROM e
                               UNION SELECT template_revision FROM e
                               UNION SELECT revision_id FROM prev)) AS texts`,
      [actor.id],
    );
    const { entries, previous, texts } = rows[0];
    const manifests = new Map(),
      stories = new Map(),
      readable = new Map(),
      groups = new Map();
    const manifestOf = (revisionId) => {
      if (!manifests.has(revisionId)) {
        let m = null;
        try {
          m = parseTemplate(texts[revisionId] ?? "").manifest ?? null;
        } catch {
          m = null;
        }
        manifests.set(revisionId, m);
      }
      return manifests.get(revisionId);
    };
    for (const e of entries) {
      const m = manifestOf(e.template_revision);
      if (!m) continue;
      const front = presentationFront(texts[e.story_revision] ?? "");
      if (
        front.name !== m.template ||
        front.version === null ||
        compareVersions(front.version, m.version) !== -1
      )
        continue;
      if (!stories.has(e.document_id))
        stories.set(
          e.document_id,
          await access.authored(tx, actor, state, e.document_id),
        );
      if (!stories.get(e.document_id)) continue;
      if (!readable.has(e.publication_id))
        readable.set(
          e.publication_id,
          await access.publication(
            tx,
            actor,
            state,
            e.part_document_id,
            e.publication_id,
          ),
        );
      const p = readable.get(e.publication_id);
      if (!p) continue;
      const g = groups.get(e.publication_id) ?? {
        id: `template-update:${e.publication_id}`,
        kind: "template-update",
        actorId: null,
        count: 0,
        createdAt: iso(e.created_at),
        excerpt: null,
        template: {
          documentId: e.part_document_id,
          title: displayTitle(p),
          version: m.version,
          publicationId: e.publication_id,
          ...templateStep(
            m,
            previous[e.publication_id]
              ? manifestOf(previous[e.publication_id])
              : null,
          ),
        },
        storyIds: new Set(),
      };
      if (!g.storyIds.has(e.document_id)) {
        g.storyIds.add(e.document_id);
        g.count += 1;
      }
      if (new Date(e.created_at) > new Date(g.createdAt))
        g.createdAt = iso(e.created_at);
      groups.set(e.publication_id, g);
    }
    return [...groups.values()].map(({ storyIds: _, ...row }) => row);
  }

  /** Open applications the caller may decide: candidates, confirmed after. */
  async function applicationCandidates(tx, actor) {
    const { rows } = await tx.query(
      `SELECT a.id, a.project_document_id, a.applicant_subject_id, a.created_at
         FROM public.project_applications a
         JOIN public.documents d
           ON d.id = a.project_document_id AND d.deleted_at IS NULL
          AND d.kind = 'project'
        WHERE a.status = 'open' AND a.applicant_subject_id <> $1
          AND (d.owner_id = $1
               OR EXISTS (SELECT 1 FROM public.notification_entries n
                           WHERE n.recipient_id = $1 AND n.application_id = a.id)
               OR EXISTS (SELECT 1 FROM public.folder_owners o
                           WHERE o.folder_id = d.folder_id AND o.subject_id = $1)
               OR EXISTS (SELECT 1 FROM public.folder_grants g
                           WHERE g.folder_id = d.folder_id AND g.tenant_id = $2
                             AND g.principal_type = 'user' AND g.object_id = $3
                             AND g.role = 'folder-owner'))
        ORDER BY a.created_at DESC, a.id DESC
        LIMIT ${APPLICATIONS}`,
      [actor.id, c.settings.tenantId, actor.objectId ?? null],
    );
    return rows;
  }

  async function proposalRows(tx, actor, state, items) {
    const out = [];
    for (const p of items.slice(0, PROPOSALS)) {
      if (p.status !== "submitted") continue;
      const resource = { kind: "proposal", id: p.id },
        facts = await access.factsOrNull(
          tx,
          actor,
          state,
          "proposal.read",
          resource,
        );
      if (
        !facts ||
        !access.decide(facts, actor, state, "proposal.read", resource)
      )
        continue;
      // The caller's own submission waits on its other reviewers.
      const record = facts.proposals?.[p.id],
        m = record?.displayMetadata;
      if (record?.authorId === actor.id) continue;
      out.push({
        id: `review-request:proposal:${p.id}`,
        kind: "review-request",
        actorId: record?.authorId ?? null,
        count: 1,
        createdAt: iso(p.createdAt),
        excerpt: null,
        document: {
          documentId: p.targetDocumentId ?? p.submittedDocumentId,
          title:
            m?.status === "recorded" && typeof m.title === "string"
              ? m.title
              : "Review submission",
        },
      });
    }
    return out;
  }

  return Object.freeze({
    /** GET /api/v1/me/needs: `{ items, total }`. */
    async needs({ actor, apiKey = false }) {
      homeActor(actor, apiKey);
      const [proposals, folderPublications, starter, orphans] =
        await Promise.all([
          peer("proposals", { actor }),
          peer("folderPublications", { actor }),
          peer("starterContent", { actor }),
          peer("orphanedFolders", { actor }),
        ]);
      const { rows, candidates } = await c.store
        .read(async (tx) => {
          const state = await c.authenticate(tx, actor);
          const rows = [
            ...(await comments(tx, actor, state)),
            ...(await takeovers(tx, actor, state)),
            ...(await templates(tx, actor, state)),
            ...(await proposalRows(tx, actor, state, proposals?.items ?? [])),
          ];
          const candidates = await applicationCandidates(tx, actor);
          const titles = new Map();
          for (const id of new Set(
            candidates.map((a) => a.project_document_id),
          ))
            titles.set(id, await access.documentView(tx, actor, state, id));
          return {
            rows,
            candidates: candidates
              .filter((a) => titles.get(a.project_document_id))
              .map((a) => ({
                ...a,
                title: titles.get(a.project_document_id).title,
              })),
          };
        })
        .catch(capacity);
      // An application row stays only while the project services list it
      // for the caller as its manager (the rule its decision checks).
      const decidable = new Set();
      for (const documentId of new Set(
        candidates.map((a) => a.project_document_id),
      )) {
        const listed = await peer("projectApplications", {
          actor,
          documentId,
        });
        for (const a of listed?.items ?? [])
          if (a.status === "open" && a.applicant?.id !== actor.id)
            decidable.add(a.id);
      }
      for (const a of candidates)
        if (decidable.has(a.id))
          rows.push({
            id: `project-application:${a.id}`,
            kind: "project-application",
            actorId: a.applicant_subject_id,
            count: 1,
            createdAt: iso(a.created_at),
            excerpt: null,
            project: { documentId: a.project_document_id, title: a.title },
          });
      for (const f of (folderPublications?.items ?? []).slice(0, PROPOSALS))
        if (f.status === "submitted")
          rows.push({
            id: `review-request:folder-publication:${f.id}`,
            kind: "review-request",
            actorId: f.requesterId,
            count: 1,
            createdAt: iso(f.createdAt),
            excerpt: null,
            folderPublication: { id: f.id, name: f.name },
          });
      const now = new Date((c.clock ?? Date.now)()).toISOString();
      if (starter?.canAdd === true)
        rows.push({
          id: "starter-content",
          kind: "starter-content",
          actorId: null,
          count: 1,
          createdAt: now,
          excerpt: null,
        });
      const orphaned = (orphans?.items ?? []).length;
      if (orphaned > 0)
        rows.push({
          id: "orphaned-folders",
          kind: "orphaned-folders",
          actorId: null,
          count: Math.min(orphaned, ORPHANS),
          createdAt: now,
          excerpt: null,
        });
      const names = await c.store
        .read(async (tx) =>
          people(
            tx,
            rows.map((r) => r.actorId),
          ),
        )
        .catch(capacity);
      const items = rows
        .map(({ actorId, ...row }) => ({
          ...row,
          actor: actorId
            ? (names.get(actorId) ?? {
                id: actorId,
                displayName: "Unknown person",
              })
            : null,
        }))
        .sort(
          (a, b) =>
            (a.actor ? 0 : 1) - (b.actor ? 0 : 1) ||
            b.createdAt.localeCompare(a.createdAt) ||
            (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
        );
      return { items: items.slice(0, NEEDS_LIMIT), total: items.length };
    },
  });
}
