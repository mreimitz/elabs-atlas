/**
 * Folder commands from the managed sidebar's folder menu (owner requirements of 2026-10-04,
 * DG-56/DG-73): "New folder…" in a folder the person manages anywhere, and "Delete folder…".
 * React free, so the request shapes and the refusal sentences are tested without a browser.
 *
 * New folder:
 * - In the person's own Personal tree the request names no owners: the server makes the
 *   caller the only owner (`CreateFolder.owners` description), as before.
 * - Everywhere else the contract requires `owners`, and each owner the matching
 *   `folder-owner` grant (server `validateSelections`). The session knows the person's Atlas
 *   subject ID but not their directory object ID, so it is read from the parent folder's grants,
 *   where the person's own `folder-owner` grant carries both (`PrincipalDisplay.subjectId` and
 *   `objectId`), the same source the Share dialog's owner rows use. An administrator inside
 *   Public owns every folder there without a grant of their own (DG-126), so when the grants do
 *   not list them the folder's principal search is asked for their own name and the row whose
 *   `subjectId` is theirs is used (DG-127). The new folder is `inherited`: it has the parent's
 *   access, with the person as its explicit owner.
 *
 * Delete folder (DELETE /api/v1/folders/{id}, not in the contract yet): the folder's current
 * ETag is read first and sent as `If-Match`. A server without the route answers 401 (the
 * foundation's answer for an unmounted `/api/v1` path), 404 without the contract envelope, or
 * 405; a 401 is told apart from an ended session by reading the folder once more.
 */
import {
  ManagedApiError,
  isManagedApiError,
  managedErrorMessage,
  type CreateFolderInput,
  type ManagedClient,
  type OwnerSelection,
  type Tagged,
} from "./client";
import type { Grant, ManagedDocument, ManagedFolder } from "./guards";

export const FOLDER_COMMAND_LABELS = {
  // New folder outside the Personal tree.
  noIdentity:
    "Atlas could not find you among this folder’s owners, so it cannot make you the owner of a new folder here. Reload and try again.",
  // Delete folder.
  // GitHub #16: the server's 409 names what keeps the folder from moving to Trash; this is
  // the sentence for an answer without one.
  blocked:
    "Something inside this folder can’t be moved to Trash. Reload the folders and try again.",
  stale:
    "This folder changed or is no longer available. Reload the folders and try again.",
  unavailable: "Deleting folders is not available on this server yet.",
  forbidden: "Only the folder’s owners can delete it.",
  // Rename folder.
  renameUnavailable: "Renaming folders is not available on this server yet.",
  renameForbidden: "Only the folder’s owners can rename it.",
  personalRoot: "A Personal folder cannot be renamed.",
} as const;

/**
 * The person's own directory identity from a folder's grants: their `folder-owner` user grant
 * (`subjectId` is the session's subject). `null` when the grants do not list them as owner.
 */
export function ownerSelectionFrom(
  grants: readonly Grant[],
  subject: { id: string; tenantId: string },
): OwnerSelection | null {
  const own = grants.find(
    (grant) =>
      grant.role === "folder-owner" &&
      grant.principal.type === "user" &&
      grant.principal.subjectId === subject.id &&
      grant.principal.tenantId === subject.tenantId,
  );
  return own
    ? {
        type: "user",
        tenantId: own.principal.tenantId,
        objectId: own.principal.objectId,
      }
    : null;
}

/** `CreateFolder` for a subfolder outside the Personal tree: the person as its one owner. */
export function ownedFolderInput(
  parentId: string,
  name: string,
  owner: OwnerSelection,
  accessMode: ManagedFolder["accessMode"] = "inherited",
): CreateFolderInput {
  return {
    parentId,
    name,
    accessMode,
    owners: [owner],
    grants: [{ principal: { ...owner }, role: "folder-owner" }],
  };
}

/** The person's identity is not among the parent's owners: nothing is created. */
export class NoOwnerIdentityError extends Error {
  constructor() {
    super(FOLDER_COMMAND_LABELS.noIdentity);
    this.name = "NoOwnerIdentityError";
  }
}

/**
 * The person's own directory identity from the folder's principal search for their name: the
 * user row whose `subjectId` is the session's subject. `null` without a name or a match.
 */
export async function ownerSelectionFromSearch(
  client: Pick<ManagedClient, "searchPrincipals">,
  subject: { id: string; tenantId: string; displayName?: string },
  folderId: string,
): Promise<OwnerSelection | null> {
  const query = subject.displayName?.trim();
  if (!query) return null;
  const page = await client.searchPrincipals(folderId, {
    query,
    type: "user",
    limit: 25,
  });
  const own = page.items.find(
    (principal) =>
      principal.type === "user" &&
      principal.subjectId === subject.id &&
      principal.tenantId === subject.tenantId,
  );
  return own
    ? { type: "user", tenantId: own.tenantId, objectId: own.objectId }
    : null;
}

/**
 * Create a subfolder of a folder outside the person's Personal tree: read the parent's grants
 * (else its principal search) for the person's directory identity, then `POST /api/v1/folders`
 * with them as the owner.
 */
export async function createOwnedFolder(
  client: Pick<
    ManagedClient,
    "listGrants" | "createFolder" | "searchPrincipals"
  >,
  subject: { id: string; tenantId: string; displayName?: string },
  parentId: string,
  name: string,
  accessMode: ManagedFolder["accessMode"] = "inherited",
): Promise<ManagedFolder> {
  const { value } = await client.listGrants(parentId);
  const owner =
    ownerSelectionFrom(value.items, subject) ??
    (await ownerSelectionFromSearch(client, subject, parentId));
  if (!owner) throw new NoOwnerIdentityError();
  return client.createFolder(
    ownedFolderInput(parentId, name, owner, accessMode),
  );
}

/**
 * The person's own standing after a Share save (DG-56 ownership transfer, done with the
 * existing grant operations: add a co-owner, then remove your own co-owner role). `leaving`:
 * they own the folder now and would not after the save, so the dialog asks first.
 */
export function ownershipChange(
  selfSubjectId: string | null,
  before: readonly Pick<Grant, "role" | "principal">[],
  after: readonly Pick<Grant, "role" | "principal">[],
): { leaving: boolean; remaining: string[] } {
  const owners = (rows: readonly Pick<Grant, "role" | "principal">[]) =>
    rows.filter(
      (row) => row.role === "folder-owner" && row.principal.type === "user",
    );
  const isSelf = (row: Pick<Grant, "principal">) =>
    selfSubjectId !== null && row.principal.subjectId === selfSubjectId;
  return {
    leaving: owners(before).some(isSelf) && !owners(after).some(isSelf),
    remaining: owners(after).map((row) => row.principal.displayName),
  };
}

/** The sentence for a refused New folder. */
export function createFolderErrorMessage(error: unknown): string {
  if (error instanceof NoOwnerIdentityError) return error.message;
  return managedErrorMessage(error);
}

export type DeleteFolderRefusal =
  /** 409: something inside may not go to Trash (the server's message names it). */
  | "blocked"
  /** 404 `not-found`, 412, 428: changed, moved or gone; reload. */
  | "stale"
  /** The server has no folder delete yet. */
  | "unavailable"
  | "forbidden"
  /** Anything else: the usual sentence for its code. */
  | "other";

/** What a refused folder delete means for the person. */
export function deleteFolderRefusal(error: unknown): DeleteFolderRefusal {
  if (!isManagedApiError(error)) return "other";
  if (error.status === 405 || error.status === 501) return "unavailable";
  if (error.status === 409) return "blocked";
  if (error.status === 412 || error.status === 428) return "stale";
  if (error.status === 404)
    // The contract's envelope says the folder is gone or out of reach; a bare 404 (no
    // envelope, read as `service-unavailable`) is a server or proxy without the route.
    return error.code === "not-found" ? "stale" : "unavailable";
  if (error.status === 403 && error.code !== "csrf-invalid") return "forbidden";
  return "other";
}

/** The sentence for a refused folder delete. */
export function deleteFolderErrorMessage(error: unknown): string {
  switch (deleteFolderRefusal(error)) {
    case "blocked": {
      // The server's own sentence (GitHub #16): which subfolders or documents block the move.
      // Only from the contract's envelope (a request ID), never a proxy's status text.
      const text =
        isManagedApiError(error) && error.requestId !== null
          ? error.message.trim()
          : "";
      return text && text.length <= 2000 ? text : FOLDER_COMMAND_LABELS.blocked;
    }
    case "stale":
      return FOLDER_COMMAND_LABELS.stale;
    case "unavailable":
      return FOLDER_COMMAND_LABELS.unavailable;
    case "forbidden":
      return FOLDER_COMMAND_LABELS.forbidden;
    default:
      return managedErrorMessage(error);
  }
}

/** A server without the route: the delete is not available (status 405). */
function notAvailable(): ManagedApiError {
  return new ManagedApiError(
    405,
    "method-not-allowed",
    FOLDER_COMMAND_LABELS.unavailable,
  );
}

/**
 * Move a folder and everything inside it to Trash under its current ETag (GitHub #16). Resolves when the server answered 204; throws
 * the refusal otherwise (`deleteFolderErrorMessage` says what it means). A 401 right after a
 * successful read is checked with one more read: still signed in means the route is missing.
 */
export async function deleteManagedFolder(
  client: Pick<ManagedClient, "getFolder" | "deleteFolder">,
  folderId: string,
): Promise<void> {
  const { etag } = await client.getFolder(folderId);
  try {
    await client.deleteFolder(folderId, etag);
  } catch (error) {
    if (isManagedApiError(error) && error.status === 401) {
      // Throws the read's own refusal (an ended session, or the folder gone) when it fails.
      await client.getFolder(folderId);
      throw notAvailable();
    }
    throw error;
  }
}

/** What a refused folder rename means for the person. */
export function renameFolderErrorMessage(error: unknown): string {
  if (!isManagedApiError(error)) return managedErrorMessage(error);
  if (error.status === 405 || error.status === 501)
    return FOLDER_COMMAND_LABELS.renameUnavailable;
  if (error.status === 409) return FOLDER_COMMAND_LABELS.personalRoot;
  if (error.status === 412 || error.status === 428)
    return FOLDER_COMMAND_LABELS.stale;
  if (error.status === 404)
    return error.code === "not-found"
      ? FOLDER_COMMAND_LABELS.stale
      : FOLDER_COMMAND_LABELS.renameUnavailable;
  if (error.status === 403 && error.code !== "csrf-invalid")
    return FOLDER_COMMAND_LABELS.renameForbidden;
  return managedErrorMessage(error);
}

/**
 * Rename a folder under its current ETag; resolves with the renamed folder, throws the refusal
 * otherwise (`renameFolderErrorMessage` says what it means). A 401 right after a successful
 * read is checked with one more read: still signed in means the route is missing.
 */
export async function renameManagedFolder(
  client: Pick<ManagedClient, "getFolder" | "renameFolder">,
  folderId: string,
  name: string,
): Promise<ManagedFolder> {
  const { etag } = await client.getFolder(folderId);
  try {
    return await client.renameFolder(folderId, etag, name);
  } catch (error) {
    if (isManagedApiError(error) && error.status === 401) {
      await client.getFolder(folderId);
      throw new ManagedApiError(
        405,
        "method-not-allowed",
        FOLDER_COMMAND_LABELS.renameUnavailable,
      );
    }
    throw error;
  }
}

/** What a refused document rename means for the person. */
export const DOCUMENT_RENAME_LABELS = {
  stale:
    "This diagram changed or is no longer available. Reload the sidebar and try again.",
  unavailable: "Renaming is not available on this server yet.",
  forbidden: "You cannot rename this diagram.",
} as const;

export function renameDocumentErrorMessage(error: unknown): string {
  if (!isManagedApiError(error)) return managedErrorMessage(error);
  if (error.status === 405 || error.status === 501)
    return DOCUMENT_RENAME_LABELS.unavailable;
  if (error.status === 412 || error.status === 428)
    return DOCUMENT_RENAME_LABELS.stale;
  if (error.status === 404)
    return error.code === "not-found"
      ? DOCUMENT_RENAME_LABELS.stale
      : DOCUMENT_RENAME_LABELS.unavailable;
  if (error.status === 403 && error.code !== "csrf-invalid")
    return DOCUMENT_RENAME_LABELS.forbidden;
  return managedErrorMessage(error);
}

/**
 * Rename a document (diagram, component or template) under its current ETag; resolves with the
 * renamed document and its new ETag, throws the refusal otherwise (`renameDocumentErrorMessage`
 * says what it means). Only the name Atlas shows changes, never the YAML title. A 401 right
 * after a successful read is checked with one more read: still signed in means the route is
 * missing.
 */
export async function renameManagedDocument(
  client: Pick<ManagedClient, "getDocument" | "renameDocument">,
  documentId: string,
  title: string,
): Promise<Tagged<ManagedDocument>> {
  const { etag } = await client.getDocument(documentId);
  try {
    return await client.renameDocument(documentId, etag, title);
  } catch (error) {
    if (isManagedApiError(error) && error.status === 401) {
      await client.getDocument(documentId);
      throw new ManagedApiError(
        405,
        "method-not-allowed",
        DOCUMENT_RENAME_LABELS.unavailable,
      );
    }
    throw error;
  }
}
