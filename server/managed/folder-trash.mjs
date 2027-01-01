/**
 * Folders in the Trash (GitHub #16, owner decision 2026-11-06: "Whole folder
 * to Trash"). Deleting a folder moves it and everything inside it to the
 * Trash in one step; restoring it brings all of that back. Migration 073
 * holds the state: every folder of the tree names its Trash entry (the
 * folder deleted) and every document that was live inside it names that
 * entry too.
 *
 * The server decides every item inside on its own: `folder.delete` for each
 * subfolder and `document.delete` for each document (the rules a person
 * deleting them one by one meets). When any of them is refused nothing moves
 * and the refusal (`folder-blocked`, 409) names what blocks it: folders the
 * person does not own (by name when they can open them, otherwise only
 * counted), documents that cannot be deleted (by title; every one of them is
 * in a folder the person owns, so they may read it), other people's
 * private documents (only counted, never named) and open requests to
 * publish a folder to Public that reach into the tree (only counted: they
 * are decided or withdrawn first, so no request is left pointing into the
 * Trash).
 *
 * A restore puts the folder back where it was. The folder it was in must be
 * live (a folder deleted before the folder it was in waits for that one)
 * and the person must still be allowed to add a folder there (folder-owner,
 * the rule of folder.create and of moving a folder in); else
 * `folder-blocked` says so and nothing moves. Every document coming back is
 * decided as `document.restore` where it now is (its closure and its
 * publication's audience, as a restore one by one meets them; the folder
 * may have moved or its readers changed while it was in the Trash), with
 * the other documents of the same entry counted as back too; a refused one
 * is named and nothing moves.
 *
 * These helpers run inside the caller's exclusive policy transaction, after
 * the caller authorized the folder itself and checked its If-Match.
 */
import { effectiveFolderAccess, evaluatePolicy } from "./policy.mjs";
import { commandAudit, requireDecision } from "./service-context.mjs";
import { StoreError } from "./store-errors.mjs";
import { recordPartWithdrawn } from "./notification-services.mjs";
import { profilesPlaceable } from "./profile-placement.mjs";
import { isProfileKind } from "./profile-checks.mjs";
import { shownTitle } from "./shown-title.mjs";
import {
  catalogPlace,
  claimCatalogSlot,
  projectCatalogDocument,
  releaseCatalogSlot,
} from "./catalog-documents.mjs";

/**
 * The most one deletion moves: every item is decided on its own facts in one
 * transaction, so a bigger tree is refused (`folder-blocked` with
 * `tooLarge`) and goes to the Trash in parts.
 */
export const FOLDER_TRASH_LIMITS = Object.freeze({
  folders: 100,
  documents: 300,
});
export const FOLDER_RESTORE_AUDIT_ACTION = "folder.restore";

// Refusals that make an item a blocker; anything else (a lost session, an
// unavailable policy) fails the request as it would on its own.
const BLOCKING = Object.freeze([
  "forbidden",
  "not-found",
  "document-in-use",
  // DG-570: a design draft under an open proposal.
  "proposal-open",
  "fixed-folder",
  "personal-root",
  "invalid-scope",
  "dependency-denied",
  "gate-closed",
]);
const NAMED = 5;
// DG-574: the charts of a document in the tree go and return with it.
const WITH_PARENT = Object.freeze({ withParent: true });

// One item's decision gets the whole read budget of the request again: the
// item caps above bound the total.
const itemState = (state) => ({
  ...state,
  readBudget: { ...state.readBudget },
});

function blockers() {
  return {
    folders: [],
    hiddenFolders: 0,
    documents: [],
    privateDocuments: 0,
    openPublications: 0,
    tooLarge: false,
    parentInTrash: false,
    parentDenied: false,
  };
}
const blocked = (b) =>
  b.tooLarge ||
  b.folders.length > 0 ||
  b.hiddenFolders > 0 ||
  b.documents.length > 0 ||
  b.privateDocuments > 0 ||
  b.openPublications > 0 ||
  b.parentInTrash ||
  b.parentDenied ||
  b.unrestorable?.length > 0;

function refusal(name, b, restoring = false) {
  return Object.assign(new StoreError("folder-blocked"), {
    blockers: { name, restoring, ...b },
  });
}

// A legacy title over 512 characters is quoted shortened (DG-525), so the
// refusal stays readable and within the error body's limits.
const quoted = (names) => {
  const shown = names.slice(0, NAMED).map((n) => `“${shownTitle(n)}”`);
  const more = names.length - shown.length;
  return more > 0
    ? `${shown.join(", ")} and ${more} more`
    : shown.length > 1
      ? `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`
      : shown.join("");
};
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/**
 * The plain-language refusal of a `folder-blocked` error (HTTP and MCP):
 * what keeps the folder from moving to (or back from) the Trash. At most
 * five names; the rest are counted.
 */
export function folderBlockedMessage(details) {
  const d = details ?? {},
    folder = typeof d.name === "string" ? `“${d.name}”` : "this folder";
  if (d.tooLarge)
    return `Atlas can't move ${folder} to the Trash in one step: it holds more than ${FOLDER_TRASH_LIMITS.folders} folders or ${FOLDER_TRASH_LIMITS.documents} documents. Delete or move some of its contents first.`;
  if (d.parentInTrash)
    return `Atlas can't restore ${folder}: the folder it was in is in the Trash too. Restore that folder first.`;
  if (d.parentDenied)
    return `Atlas can't restore ${folder}: you can no longer add folders to the folder it was in. Ask an owner of that folder to restore it.`;
  const parts = [];
  if (d.folders?.length)
    parts.push(
      `you don't own the ${d.folders.length === 1 ? "folder" : "folders"} ${quoted(d.folders)}`,
    );
  if (d.hiddenFolders > 0)
    parts.push(
      d.restoring
        ? `${count(d.hiddenFolders, "folder", "folders")} inside it ${d.hiddenFolders === 1 ? "is" : "are"} not yours to restore`
        : `${count(d.hiddenFolders, "folder", "folders")} inside it ${d.hiddenFolders === 1 ? "is" : "are"} not open to you`,
    );
  const inUse = (d.documents ?? []).filter((x) => x.inUse).map((x) => x.title),
    proposed = (d.documents ?? [])
      .filter((x) => !x.inUse && x.proposed)
      .map((x) => x.title),
    others = (d.documents ?? [])
      .filter((x) => !x.inUse && !x.proposed)
      .map((x) => x.title);
  if (others.length)
    parts.push(
      `you can't delete the ${others.length === 1 ? "document" : "documents"} ${quoted(others)}`,
    );
  if (inUse.length)
    parts.push(
      `${quoted(inUse)} ${inUse.length === 1 ? "is" : "are"} still used by a published document elsewhere`,
    );
  // DG-570: a design draft whose proposal is still open.
  if (proposed.length)
    parts.push(
      `${quoted(proposed)} ${proposed.length === 1 ? "is a design draft" : "are design drafts"} still proposed; withdraw ${proposed.length === 1 ? "its proposal" : "their proposals"} first`,
    );
  if (d.unrestorable?.length)
    parts.push(
      `${d.unrestorable.length === 1 ? "the document" : "the documents"} ${quoted(d.unrestorable)} ${d.unrestorable.length === 1 ? "uses" : "use"} something that is gone or no longer open to you or to ${d.unrestorable.length === 1 ? "its" : "their"} readers`,
    );
  if (d.privateDocuments > 0)
    parts.push(
      `it holds ${count(d.privateDocuments, "private document", "private documents")} of someone else`,
    );
  if (d.openPublications > 0)
    parts.push(
      `${d.openPublications === 1 ? "an open request to publish to Public is" : `${d.openPublications} open requests to publish to Public are`} waiting on it; withdraw or decide ${d.openPublications === 1 ? "it" : "them"} first`,
    );
  const action = d.restoring
    ? `restore ${folder}`
    : `move ${folder} to the Trash`;
  return parts.length
    ? `Atlas can't ${action}: ${parts.join("; ")}.`
    : `Atlas can't ${action}.`;
}

async function decide(tx, c, actor, state, action, resource, operation) {
  const facts = await c.load(tx, actor, itemState(state), action, resource);
  return {
    facts,
    decision: evaluatePolicy({
      facts,
      actor,
      now: state.now,
      action,
      resource,
      operation,
    }),
  };
}
function blocking(decision) {
  if (decision.allowed) return false;
  if (BLOCKING.includes(decision.code)) return true;
  requireDecision(decision);
  return true;
}

/**
 * Moves the live tree below `folderId` to the Trash: decides every subfolder
 * (`folder.delete`) and every document (`document.delete`), refuses with
 * `folder-blocked` when any is refused, else soft-deletes the documents
 * (each with its own audit row; a Catalog entry gives up its slot first)
 * and marks the folders. `name` is the folder's name for the refusal.
 * Returns `{ catalog }`: whether the hosted catalog changed.
 */
export async function trashFolderTree(
  tx,
  c,
  actor,
  state,
  { folderId, name, audit, requestId, notices = null },
) {
  const tree = await tx.folders.liveSubtree({
    id: folderId,
    maxFolders: FOLDER_TRASH_LIMITS.folders,
    maxDocuments: FOLDER_TRASH_LIMITS.documents,
    maxDepth: c.settings.limits.maxFolderDepth,
  });
  const found = blockers();
  if (tree === null) throw refusal(name, { ...found, tooLarge: true });
  // The folder itself was decided by the caller; a subfolder is decided only
  // when its parent passed (a refused folder already names its contents).
  const passed = new Set([folderId]);
  for (const f of tree.folders.slice(1)) {
    if (!passed.has(f.parentId)) continue;
    const resource = { kind: "folder", id: f.id },
      { facts, decision } = await decide(
        tx,
        c,
        actor,
        state,
        "folder.delete",
        resource,
      );
    if (!blocking(decision)) {
      passed.add(f.id);
      continue;
    }
    const readable = evaluatePolicy({
      facts,
      actor,
      now: state.now,
      action: "folder.read",
      resource,
    }).allowed;
    if (readable && typeof facts.folders?.[f.id]?.name === "string")
      found.folders.push(facts.folders[f.id].name);
    else found.hiddenFolders++;
  }
  const documents = tree.documents.filter((d) => passed.has(d.folderId));
  // DG-574: a chart that belongs to a document is decided after it and goes
  // with it; when that document already blocks, the chart adds no blocker.
  // DG-593: the table of such a chart after both.
  const refused = new Set(),
    parents = new Map(documents.map((d) => [d.id, d.parentDocumentId])),
    steps = (d) =>
      d.parentDocumentId === null
        ? 0
        : (parents.get(d.parentDocumentId) ?? null) === null
          ? 1
          : 2;
  for (const d of [0, 1, 2].flatMap((n) =>
    documents.filter((x) => steps(x) === n),
  )) {
    if (refused.has(d.parentDocumentId)) {
      refused.add(d.id);
      continue;
    }
    const resource = { kind: "document", id: d.id };
    let outcome;
    try {
      outcome = await decide(
        tx,
        c,
        actor,
        state,
        "document.delete",
        resource,
        WITH_PARENT,
      );
    } catch (e) {
      // A document whose facts the person may not load is someone else's
      // private draft: counted, never named.
      if (e instanceof StoreError && e.code === "not-found") {
        refused.add(d.id);
        found.privateDocuments++;
        continue;
      }
      throw e;
    }
    if (!blocking(outcome.decision)) continue;
    refused.add(d.id);
    const doc = outcome.facts.documents?.[d.id];
    if (
      !doc ||
      typeof doc.title !== "string" ||
      (doc.visibility === "private" && doc.authorId !== actor.id)
    )
      found.privateDocuments++;
    else
      found.documents.push({
        title: doc.title,
        inUse: outcome.decision.code === "document-in-use",
        // DG-570: only on a draft under an open proposal.
        ...(outcome.decision.code === "proposal-open"
          ? { proposed: true }
          : {}),
      });
  }
  // An open folder publication reaching into the tree: its source, its
  // destination or any folder or document of it.
  found.openPublications = await tx.folderPublications.openReaching({
    folderIds: tree.folders.map((f) => f.id),
    documentIds: tree.documents.map((d) => d.id),
  });
  if (blocked(found)) throw refusal(name, found);
  const changes = { catalog: false },
    documentAudit = commandAudit(actor, "document.delete", requestId);
  for (const d of documents) {
    const locked = (await tx.documents.lockMany([d.id]))[0];
    // DG-129: a Public/Catalog entry gives up its slot and its hosted
    // source before it goes to the trash.
    if (locked.kind === "catalog-entry") {
      const released = await releaseCatalogSlot(tx, {
        tenantId: c.settings.tenantId,
        documentId: d.id,
        audit: commandAudit(actor, "catalog.write", requestId),
      });
      if (released?.changed) changes.catalog = true;
    }
    await tx.documents.softDelete({
      id: d.id,
      expectedVersion: locked.version,
      withFolderId: folderId,
      audit: { ...documentAudit, details: { trashEntryId: folderId } },
    });
    await recordPartWithdrawn(tx, {
      partId: d.id,
      actorId: actor.id,
      notices,
    });
  }
  await tx.folders.trash({
    rootId: folderId,
    ids: tree.folders.map((f) => f.id),
    documentIds: tree.documents.map((d) => d.id),
    actorId: actor.id,
    audit,
  });
  return changes;
}

/**
 * Restores the Trash entry `folderId` (its folders were read by the caller,
 * root first) into `parentId`, the folder it was in (null for a root): that
 * folder must be live and the person a folder-owner of it, and every
 * subfolder must allow `folder.delete` under this entry (else
 * `folder-blocked`), then the folders leave the Trash and every
 * document deleted with them is restored, each with its own audit row; a
 * project or product file keeps its placement rules and a Catalog entry in
 * the Catalog area takes its slot back. Returns `{ catalog }`.
 */
export async function restoreFolderTree(
  tx,
  c,
  actor,
  state,
  { folderId, parentId, name, folderIds, requestId },
) {
  const found = blockers(),
    operation = { trashRootId: folderId };
  if (parentId !== null) {
    const parent = await tx.folders.get(parentId);
    if (parent.deletedAt != null)
      throw refusal(name, { ...found, parentInTrash: true }, true);
    // The rule of folder.create there: a current folder-owner of it.
    let role = null;
    try {
      const resource = { kind: "folder", id: parentId },
        facts = await c.load(
          tx,
          actor,
          itemState(state),
          "folder.read",
          resource,
        ),
        access = effectiveFolderAccess({
          actor,
          folderId: parentId,
          facts,
          now: state.now,
        });
      role = access.allowed ? access.role : null;
    } catch (e) {
      if (!(e instanceof StoreError && e.code === "not-found")) throw e;
    }
    if (role !== "folder-owner")
      throw refusal(name, { ...found, parentDenied: true }, true);
  }
  for (const id of folderIds.slice(1)) {
    const { decision } = await decide(
      tx,
      c,
      actor,
      state,
      "folder.delete",
      { kind: "folder", id },
      operation,
    );
    if (blocking(decision)) found.hiddenFolders++;
  }
  if (blocked(found)) throw refusal(name, found, true);
  // The folders first: each document below comes back into its settled place, so whether a
  // design in it counts as a default again (DG-682) is read where the folder now is.
  await tx.folders.untrash({
    rootId: folderId,
    ids: folderIds,
    audit: commandAudit(actor, FOLDER_RESTORE_AUDIT_ACTION, requestId),
  });
  // The rule of document.restore for every document deleted with the
  // folder, decided on the folders as they now are (back from the Trash in
  // this transaction; a refusal rolls that back) and with the other
  // documents of the entry counted as back too, so one using another
  // returns with it.
  const documentIds = await tx.folders.trashDocuments(folderId),
    returning = new Set(documentIds),
    unrestorable = new Map();
  for (const id of documentIds) {
    const resource = { kind: "document", id };
    let facts, decision;
    try {
      facts = await c.load(
        tx,
        actor,
        itemState(state),
        "document.restore",
        resource,
      );
      const documents = {};
      for (const [key, d] of Object.entries(facts.documents ?? {}))
        documents[key] =
          key !== id && returning.has(key) && d ? { ...d, deletedAt: null } : d;
      decision = evaluatePolicy({
        facts: { ...facts, documents },
        actor,
        now: state.now,
        action: "document.restore",
        resource,
        operation: WITH_PARENT,
      });
    } catch (e) {
      if (!(e instanceof StoreError && BLOCKING.includes(e.code))) throw e;
      decision = { allowed: false, code: e.code };
    }
    if (blocking(decision))
      unrestorable.set(id, (await tx.documents.lockMany([id]))[0]);
  }
  if (unrestorable.size > 0)
    throw refusal(
      name,
      {
        ...found,
        // DG-574: a chart is named by the document it belongs to.
        unrestorable: [...unrestorable.values()]
          .filter((d) => !unrestorable.has(d.parentDocumentId))
          .map((d) => d.title),
      },
      true,
    );
  const changes = { catalog: false },
    documentAudit = {
      ...commandAudit(actor, "document.restore", requestId),
      details: { trashEntryId: folderId },
    };
  for (const id of documentIds) {
    const locked = (await tx.documents.lockMany([id]))[0];
    // DG-260: a restored project or product file keeps the profile
    // placement rules (one per folder, no nesting, RS-22 §3).
    if (isProfileKind(locked.kind))
      await profilesPlaceable(tx, c, itemState(state), locked.folderId, [
        locked.kind,
      ]);
    await tx.documents.restoreDeleted({
      id,
      expectedVersion: locked.version,
      audit: documentAudit,
    });
    // DG-129, DG-299: an entry restored into the Catalog area takes its
    // slot back (or `catalog-slot-taken`) and projects its publication.
    if (
      locked.kind === "catalog-entry" &&
      (await catalogPlace(tx, c, itemState(state), locked.folderId)) ===
        "catalog"
    ) {
      await claimCatalogSlot(tx, {
        documentId: id,
        descriptor: locked.catalogSource,
        audit: commandAudit(actor, "catalog.write", requestId),
      });
      const written = await projectCatalogDocument(tx, {
        tenantId: c.settings.tenantId,
        documentId: id,
        actorId: actor.id,
      });
      if (written?.changed) changes.catalog = true;
    }
  }
  return changes;
}
