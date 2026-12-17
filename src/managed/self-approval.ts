/**
 * Whether the person may approve their own change, which decides only the words: Publish… for
 * them, Suggest changes… for everyone else (DG-199, owner decision 2026-10-24). The server
 * decides every request; a refused approval leaves the proposal submitted. No React, no store.
 */
import { proposeCopy } from "../shell/copy";
import type { ManagedSession } from "./session-api";
import type { ManagedDocument, ManagedFolder } from "./guards";

/**
 * Whether the person reviews this document's proposals, so Publish approves its own proposal:
 * the document's owner or an owner of its folder or a folder above it. Only what the button
 * says; the server decides (a refused approval leaves the proposal submitted).
 */
export function mayApprove(
  session: ManagedSession | null,
  document: Pick<ManagedDocument, "ownerId" | "folderId">,
  folders: readonly ManagedFolder[],
): boolean {
  if (!session) return false;
  const me = session.subject.id;
  if (document.ownerId === me) return true;
  const byId = new Map(folders.map((f) => [f.id, f]));
  let folder = byId.get(document.folderId);
  for (let depth = 0; folder && depth < 32; depth += 1) {
    if (folder.ownerIds.includes(me)) return true;
    folder = folder.parentId ? byId.get(folder.parentId) : undefined;
  }
  return false;
}

/**
 * Whether the proposal this document's Suggest changes… makes may be approved by the person: it
 * targets the document itself (`proposalInput`) and they review that document (`mayApprove`). A
 * private copy proposes to its source and a Personal document published into Public to that
 * Public document; neither target's owners are loaded here, so those say Suggest changes…. A
 * design's owner also says Suggest changes…: they approve it afterwards, past the impact report.
 */
export function approvesOwnProposal(
  session: ManagedSession | null,
  document: Pick<
    ManagedDocument,
    "kind" | "ownerId" | "folderId" | "lineage" | "publishedAs"
  >,
  folders: readonly ManagedFolder[],
): boolean {
  if (document.lineage?.sourceDocumentId || document.publishedAs) return false;
  // DG-326: a design's Approve waits for its impact report, so Publish now would step around it.
  if (
    document.kind === "theme" ||
    document.kind === "story-template" ||
    document.kind === "document-design" ||
    document.kind === "design-package"
  )
    return false;
  return mayApprove(session, document, folders);
}

/**
 * A built item menu with its proposal entry ("submit") in the person's words: Publish… where
 * `approve` (`approvesOwnProposal`), else the definition's Suggest changes…. Only the label.
 */
export function withProposeLabel<Entry extends { id: string; label: string }>(
  entries: Entry[],
  approve: boolean,
): Entry[] {
  if (!approve) return entries;
  return entries.map((entry) =>
    entry.id === "submit" ? { ...entry, label: proposeCopy(true).menu } : entry,
  );
}
