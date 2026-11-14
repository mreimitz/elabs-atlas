import { StoreError } from "./store-errors.mjs";
import { requireUuid, closedInput } from "./facts.mjs";
import {
  createServiceContext,
  commandAudit,
  validateRequest,
} from "./service-context.mjs";
import { authorizeFolderManager } from "./policy.mjs";
import { assetKind } from "./asset-kinds.mjs";
import { readChecks } from "./used-in-services.mjs";
import { applyTagChange } from "./tag-text.mjs";

/**
 * DG-319: tags on documents and folders (owner design "Tags everywhere",
 * 2026-11-07). Tags are an item's metadata: a change writes no revision,
 * advances no version and needs no If-Match; each change is audited.
 *
 * Who sees them: whoever may read the item (a document's head as
 * GET /documents/{id} reads it, or its current publication; a folder through
 * `folder.read`). Who changes them: whoever may edit the item. For a
 * document that is `document.write` (and `catalog.write` for a shared catalog
 * kind), as a save needs; for a folder its owner, or, for a project or
 * product folder, whoever may edit its project or product file (the folder's
 * tags are the project's tags). Area folders and Personal roots carry no
 * tags.
 */
export const DOCUMENT_TAGS_AUDIT_ACTION = "document.tags.set";
export const FOLDER_TAGS_AUDIT_ACTION = "folder.tags.set";

const refused = (e) =>
  e?.name === "StoreError" &&
  ["not-found", "invalid-input", "forbidden"].includes(e.code);
const sameList = (a, b) =>
  a.length === b.length && a.every((label, i) => label === b[i]);

/**
 * Replaces folder `folderId`'s tags with `next` (normalised) and audits the
 * change, in the caller's write transaction, after its own permission check.
 * Returns the stored labels. Used here and by `project_set`
 * (project-services.mjs), whose tags are its folder's.
 */
export async function writeFolderTags(tx, { folderId, next, audit }) {
  await tx.tags.lock("folder", folderId);
  const was = (await tx.tags.folderTags([folderId]))[folderId];
  if (sameList(was, next)) return was;
  const tags = await tx.tags.replaceFolder(folderId, next);
  await tx.audit.append({
    ...audit,
    resourceId: folderId,
    details: { tags, was },
  });
  return tags;
}

export function createTagServices(config) {
  const c = createServiceContext(config),
    checks = readChecks(c),
    store = c.store;

  /** Whether the caller may edit document `documentId` (a save's checks). */
  async function documentWritable(tx, actor, state, documentId) {
    const resource = { kind: "document", id: documentId },
      f = await checks.factsOrNull(
        tx,
        actor,
        state,
        "document.write",
        resource,
      ),
      d = f?.documents?.[documentId];
    if (!d || d.deletedAt != null) return false;
    const at = { ...resource, revisionId: d.headRevisionId };
    if (!checks.decide(f, actor, state, "document.write", at)) return false;
    if (
      assetKind(d.kind)?.catalog &&
      d.visibility === "shared" &&
      !checks.decide(f, actor, state, "catalog.write", at)
    )
      return false;
    return true;
  }
  /** Throws `not-found` unless the caller may read document `documentId`. */
  async function documentReadable(tx, actor, state, documentId) {
    try {
      await checks.authorizeTarget(tx, actor, state, documentId);
      return true;
    } catch (e) {
      if (refused(e)) return false;
      throw e;
    }
  }
  /** The folder's facts when the caller may read it, else null. */
  async function folderFacts(tx, actor, state, folderId) {
    const resource = { kind: "folder", id: folderId };
    let facts;
    try {
      facts = await c.load(tx, actor, state, "folder.read", resource, {
        visibleParent: true,
      });
    } catch (e) {
      if (refused(e)) return null;
      throw e;
    }
    const folder = facts.folders?.[folderId];
    if (!folder || folder.deletedAt != null) return null;
    return checks.decide(facts, actor, state, "folder.read", resource)
      ? facts
      : null;
  }
  /**
   * Whether the caller may change a readable folder's tags: `fixed` when it
   * is an area folder or a Personal root (no tags), else its owner, or for a
   * project or product folder an editor of that file.
   */
  async function folderWritable(tx, actor, state, folderId, facts) {
    const folder = facts.folders[folderId];
    if (folder.slot != null) return "fixed-folder";
    if (folder.personalOwnerId != null) return "personal-root";
    if (
      authorizeFolderManager({ actor, folderId, facts, now: state.now }).allowed
    )
      return true;
    for (const repo of [tx.projects, tx.products]) {
      const file = repo ? (await repo.profilesOf([folderId]))[0] : null;
      if (file && (await documentWritable(tx, actor, state, file.documentId)))
        return true;
    }
    return false;
  }

  return Object.freeze({
    /** `{ tags, editable }` of a document the caller may read. */
    getDocumentTags(input) {
      closedInput(input, ["actor", "documentId"]);
      const { actor, documentId } = input;
      requireUuid(documentId);
      return store.read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        if (!(await documentReadable(tx, actor, state, documentId)))
          throw new StoreError("not-found");
        return {
          tags: (await tx.tags.documentTags([documentId]))[documentId],
          editable: await documentWritable(tx, actor, state, documentId),
        };
      });
    },
    /**
     * Applies `change` (`{tags}` or `{add?, remove?}`, tag-text.mjs) to a
     * document's tags. A caller who may read but not edit it is `forbidden`;
     * one who may not read it, `not-found`.
     */
    setDocumentTags(input) {
      closedInput(input, ["actor", "documentId", "change", "requestId"]);
      const { actor, documentId, change, requestId } = input;
      requireUuid(documentId);
      validateRequest("SetTags", change);
      const audit = commandAudit(actor, DOCUMENT_TAGS_AUDIT_ACTION, requestId);
      return store.transaction(async (tx) => {
        const state = await c.authenticate(tx, actor);
        if (!(await documentWritable(tx, actor, state, documentId)))
          throw new StoreError(
            (await documentReadable(tx, actor, state, documentId))
              ? "forbidden"
              : "not-found",
          );
        await tx.tags.lock("document", documentId);
        const was = (await tx.tags.documentTags([documentId]))[documentId],
          next = applyTagChange(was, change);
        if (sameList(was, next)) return { tags: was, editable: true };
        const tags = await tx.tags.replaceDocument(documentId, next);
        await tx.audit.append({
          ...audit,
          resourceId: documentId,
          details: { tags, was },
        });
        return { tags, editable: true };
      });
    },
    /** `{ tags, editable }` of a folder the caller may read. */
    getFolderTags(input) {
      closedInput(input, ["actor", "folderId"]);
      const { actor, folderId } = input;
      requireUuid(folderId);
      return store.read(async (tx) => {
        const state = await c.authenticate(tx, actor),
          facts = await folderFacts(tx, actor, state, folderId);
        if (!facts) throw new StoreError("not-found");
        return {
          tags: (await tx.tags.folderTags([folderId]))[folderId],
          editable:
            (await folderWritable(tx, actor, state, folderId, facts)) === true,
        };
      });
    },
    /**
     * Applies `change` to a folder's tags: `fixed-folder` / `personal-root`
     * for an area folder or a Personal root, `forbidden` for a reader who
     * may not edit it, `not-found` for anyone else.
     */
    setFolderTags(input) {
      closedInput(input, ["actor", "folderId", "change", "requestId"]);
      const { actor, folderId, change, requestId } = input;
      requireUuid(folderId);
      validateRequest("SetTags", change);
      const audit = commandAudit(actor, FOLDER_TAGS_AUDIT_ACTION, requestId);
      return store.transaction(async (tx) => {
        const state = await c.authenticate(tx, actor),
          facts = await folderFacts(tx, actor, state, folderId);
        if (!facts) throw new StoreError("not-found");
        const writable = await folderWritable(
          tx,
          actor,
          state,
          folderId,
          facts,
        );
        if (writable !== true)
          throw new StoreError(writable === false ? "forbidden" : writable);
        await tx.tags.lock("folder", folderId);
        const was = (await tx.tags.folderTags([folderId]))[folderId],
          tags = await writeFolderTags(tx, {
            folderId,
            next: applyTagChange(was, change),
            audit,
          });
        return { tags, editable: true };
      });
    },
  });
}
