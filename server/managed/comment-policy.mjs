import { StoreError } from "./store-errors.mjs";
import { effectiveDocumentAccess, storedFolderRole } from "./policy.mjs";
import { requireAuthoring } from "./source-selection.mjs";

/**
 * DG-203 comment policy (owner decisions 2026-10-24). Every check is a
 * policy.mjs decision on facts loaded by the service context:
 *
 * - Who sees comments: anyone who can read the asset. A caller with draft
 *   access (the `document.read` decision on the head revision plus the
 *   authoring rule: a private document's author, or a contributor or owner
 *   of a shared one's folder) sees every thread; anyone else must be allowed
 *   `publication.read` on the document's current publication vN and sees
 *   only threads made on v1..vN. Anything else, an unknown, trashed or
 *   unreadable document included, is `not-found`: the same refusal as
 *   reading the document, so existence never leaks.
 * - Who resolves and reopens: the thread's author, the document's owner,
 *   the folder's owners and co-owners, and its contributors (people who can
 *   edit the folder). Anyone else who can see the thread is `forbidden`.
 * - Who deletes any entry: the document's owner and the folder's owners and
 *   co-owners (`moderator`); the author deletes their own.
 * - Who may be mentioned: any known, active person (owner decision
 *   2026-10-24, "allow, check on delivery"); the notification item (DG-210)
 *   checks access at delivery. `mentionable` only marks a people-suggest
 *   candidate `confirmed`: a person who would see the thread on their stored
 *   grants (`storedFolderRole`): for a draft thread draft access, for a
 *   publication thread at least reader. Group grants do not count (no one's
 *   group memberships but the caller's are stored).
 */
const NOT_FOUND = new Set(["not-found"]);

async function attempt(load) {
  try {
    return await load();
  } catch (error) {
    if (error instanceof StoreError && NOT_FOUND.has(error.code)) return null;
    throw error;
  }
}

/**
 * The caller's comment access to one document, or `not-found`:
 * `{ facts, document, draft, publication, role, scope, moderator, editor }`.
 * `publication` is the current one (`{ id, number, revisionId }`) or null.
 */
export async function commentAccess(sources, tx, actor, state, documentId) {
  const draftFacts = await attempt(async () => {
    const f = await sources.load(tx, actor, state, "document.read", {
      kind: "document",
      id: documentId,
    });
    requireAuthoring(f, actor, state.now, documentId);
    return f;
  });
  let facts = draftFacts;
  const draft = draftFacts !== null;
  let publication = null;
  if (!draft) {
    const head = await attempt(async () => {
      const { rows } = await tx.query(
        `SELECT p.id FROM public.documents d
           JOIN public.publications p ON p.id = d.publication_id
          WHERE d.id=$1 AND d.deleted_at IS NULL`,
        [documentId],
      );
      if (!rows.length) return null;
      return sources.load(tx, actor, state, "publication.read", {
        kind: "publication",
        id: rows[0].id,
      });
    });
    if (head === null) throw new StoreError("not-found");
    facts = head;
  }
  const d = facts.documents[documentId];
  if (!d || d.deletedAt !== null) throw new StoreError("not-found");
  if (d.publicationId) {
    const p = await tx.comments.publication(documentId, d.publicationId);
    if (p)
      publication = { id: p.id, number: p.number, revisionId: p.revisionId };
  }
  if (!draft && !publication) throw new StoreError("not-found");
  const access = effectiveDocumentAccess({
    facts,
    actor,
    now: state.now,
    documentId: d.id,
  });
  if (!access.allowed) throw new StoreError("not-found");
  const owner = d.ownerId === actor.id || access.role === "folder-owner";
  return Object.freeze({
    facts,
    document: d,
    draft,
    publication,
    role: access.role,
    scope: draft
      ? { draft: true }
      : { draft: false, maxPublicationNumber: publication.number },
    moderator: owner,
    editor:
      owner ||
      (d.visibility === "shared" && access.role === "contributor") ||
      (d.visibility === "private" && d.authorId === actor.id),
  });
}

/** Whether `access` admits this thread (see the scope rule). */
export function threadVisible(access, thread) {
  if (access.draft) return true;
  return (
    thread.publicationNumber !== null &&
    thread.publicationNumber <= access.publication.number
  );
}

/** Resolve and reopen: the thread's author or an editor; else forbidden. */
export function requireResolver(access, actor, thread) {
  if (thread.createdBy !== actor.id && !access.editor)
    throw new StoreError("forbidden");
}

/** Delete an entry: its author or a moderator; else forbidden. */
export function requireEntryDeleter(access, actor, entry) {
  if (entry.authorId !== actor.id && !access.moderator)
    throw new StoreError("forbidden");
}

/**
 * Whether a person (`{ id, objectId }`) would see a thread made with
 * `draftThread` on this document, from their stored grants alone (the
 * people route's `confirmed` mark; mentions do not require it).
 */
export function mentionable(access, actor, now, person, draftThread) {
  const d = access.document;
  if (d.visibility === "private") return person.id === d.authorId;
  const stored = storedFolderRole({
    actor,
    facts: access.facts,
    now,
    folderId: d.folderId,
    objectId: person.objectId,
  });
  if (!stored.allowed || stored.role === null) return false;
  return draftThread
    ? ["contributor", "folder-owner"].includes(stored.role)
    : access.publication !== null;
}
