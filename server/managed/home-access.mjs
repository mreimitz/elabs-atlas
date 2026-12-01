import { StoreError } from "./store-errors.mjs";
import { API_KEY_CREDENTIAL, requireDecision } from "./service-context.mjs";
import {
  draftAccess,
  effectiveDocumentAccess,
  evaluatePolicy,
} from "./policy.mjs";
import { commentAccess, threadVisible } from "./comment-policy.mjs";
import { inspectProfileDescriptor } from "./profile-descriptor.mjs";
import { PROJECT_STAGES } from "./project-text.mjs";

/**
 * DG-488: the read-time access checks Home's two reads share
 * (home-needs-services.mjs, home-since-services.mjs). Each answers the value
 * the caller may see, or null when the caller may not see it; a refusal
 * names nothing. The rules are the inbox's (notification-services.mjs
 * `createInbox`): a document as GET /api/v1/documents/{id} reads it for its
 * author, else its current publication through `publication.read`.
 *
 * `homeActor(actor, apiKey)`: a browser session, or with `apiKey: true` (only
 * the later MCP adapter passes it) a personal API key acting as its own
 * person; anything else is `not-found`, as the inbox.
 */
const SKIPPED = Object.freeze([
  "forbidden",
  "not-found",
  "invalid-scope",
  "dependency-denied",
  "audience-unproven",
]);
const refused = (e) =>
  e?.name === "StoreError" && ["not-found", "invalid-input"].includes(e.code);

export function homeActor(actor, apiKey) {
  if (apiKey !== false && apiKey !== true)
    throw new StoreError("invalid-input");
  if (apiKey && actor?.credential === API_KEY_CREDENTIAL) return;
  if (actor?.credential !== undefined) throw new StoreError("not-found");
}

/** A publication's recorded display title. */
export function displayTitle(p) {
  const metadata = p.displayMetadata;
  return metadata?.status === "recorded" && typeof metadata.title === "string"
    ? metadata.title
    : "Published document";
}

/** Read budget exhaustion is the contract's 503 `capacity-exceeded`. */
export const capacity = (e) => {
  if (e?.code === "read-budget-exceeded")
    throw new StoreError("capacity-exceeded");
  throw e;
};

/** Display names of `ids`: a Map from id to `{ id, displayName }`. */
export async function people(tx, ids) {
  const list = [...new Set(ids.filter((id) => typeof id === "string"))];
  const out = new Map();
  if (!list.length) return out;
  const { rows } = await tx.query(
    "SELECT id, display_name FROM public.subjects WHERE id = ANY($1::uuid[])",
    [list],
  );
  for (const row of rows)
    out.set(row.id, { id: row.id, displayName: row.display_name });
  return out;
}

/** The checks, over a service context `c` and its source selection. */
export function homeAccess(c, sources) {
  function allows(decision) {
    if (decision.allowed) return true;
    if (SKIPPED.includes(decision.code)) return false;
    requireDecision(decision);
    return false;
  }
  async function factsOrNull(tx, actor, state, action, resource, operation) {
    try {
      return await c.load(tx, actor, state, action, resource, operation);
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

  /** The document, readable and authorable as GET /documents/{id}; else null. */
  async function authored(tx, actor, state, id) {
    const facts = await factsOrNull(tx, actor, state, "document.read", {
        kind: "document",
        id,
      }),
      d = facts?.documents?.[id];
    if (!d || d.deletedAt != null) return null;
    if (
      !decide(facts, actor, state, "document.read", {
        kind: "document",
        id,
        revisionId: d.headRevisionId,
      })
    )
      return null;
    const access = effectiveDocumentAccess({
      facts,
      actor,
      now: state.now,
      documentId: d.id,
    });
    return allows(access) && draftAccess(access, d, actor.id) !== null
      ? d
      : null;
  }
  /** Publication `id` of document `documentId`, readable as `publication.read`. */
  async function publication(tx, actor, state, documentId, id) {
    const resource = { kind: "publication", id },
      facts = await factsOrNull(tx, actor, state, "publication.read", resource);
    if (!facts || !decide(facts, actor, state, "publication.read", resource))
      return null;
    const p = facts.publications[id];
    return p?.documentId === documentId ? p : null;
  }
  /**
   * DG-502: the project stage publication `id` of document `documentId`
   * records (the inbox's `projectPublication` reading), when the caller may
   * read it as `publication.read`: `{ stage }`, `stage` one of
   * PROJECT_STAGES or null when its revision names none; null when refused.
   */
  async function projectPublication(tx, actor, state, documentId, id) {
    const resource = { kind: "publication", id },
      facts = await factsOrNull(tx, actor, state, "publication.read", resource);
    if (!facts || !decide(facts, actor, state, "publication.read", resource))
      return null;
    const p = facts.publications[id];
    if (p?.documentId !== documentId) return null;
    const text = facts.revisions?.[p.revisionId]?.yaml;
    const stage =
      typeof text === "string"
        ? inspectProfileDescriptor("project", text).profile?.stage
        : undefined;
    return { stage: PROJECT_STAGES.includes(stage) ? stage : null };
  }
  /** DG-502: whether the caller may read live folder `id` (`folder.read`). */
  async function folderReadable(tx, actor, state, id) {
    const resource = { kind: "folder", id },
      facts = await factsOrNull(tx, actor, state, "folder.read", resource);
    return !!facts && decide(facts, actor, state, "folder.read", resource);
  }
  /**
   * A live document as the caller may see it: `{ title, authors }` with the
   * head's title for its author, else its current publication's; or null.
   */
  async function documentView(tx, actor, state, documentId) {
    const d = await authored(tx, actor, state, documentId);
    if (d) return { title: d.title, authors: true, kind: d.kind };
    const { rows } = await tx.query(
      "SELECT publication_id, kind FROM public.documents WHERE id=$1 AND deleted_at IS NULL",
      [documentId],
    );
    const id = rows[0]?.publication_id;
    if (!id) return null;
    const p = await publication(tx, actor, state, documentId, id);
    return p
      ? { title: displayTitle(p), authors: false, kind: rows[0].kind }
      : null;
  }
  /** A comment thread's document title as the caller may see it, or null. */
  async function threadTitle(tx, actor, state, documentId, threadId, cache) {
    let a = cache.get(documentId);
    if (a === undefined) {
      try {
        a = await commentAccess(sources, tx, actor, state, documentId);
      } catch (e) {
        if (!refused(e) && e?.code !== "forbidden") throw e;
        a = null;
      }
      cache.set(documentId, a);
    }
    if (a === null) return null;
    const t = await tx.comments.thread(threadId);
    if (!t || t.documentId !== documentId || !threadVisible(a, t)) return null;
    if (a.draft) return a.document.title;
    const p = a.facts.publications?.[a.publication.id];
    return p ? displayTitle(p) : null;
  }
  return Object.freeze({
    factsOrNull,
    decide,
    authored,
    publication,
    projectPublication,
    folderReadable,
    documentView,
    threadTitle,
  });
}
