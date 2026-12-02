import { withComment } from "../../comments/deep-link";
import { comments } from "../../comments/store";
import { toHash } from "../../routes/use-hash";
import { flushAuthoring } from "../../state/authoring-flush";
import { managedPath } from "../../state/managed-path";

/** The thread's link in the app (DG-207): `#m/doc/<id>&comment=<threadId>`. */
export function commentThreadLink(
  documentId: string,
  threadId: string,
): string {
  return withComment(
    toHash({ kind: "doc", path: managedPath(documentId) }),
    threadId,
  );
}

/**
 * The thread on its asset: directly when that asset's comments are bound, else by its link.
 * `replace` (DG-486: an Open tab's tab shown for the first time) lands without a new history
 * entry, as an Open tab finding does. False when unsaved edits refused the move.
 */
export function openCommentThread(
  documentId: string,
  threadId: string,
  { replace = false }: { replace?: boolean } = {},
): boolean {
  if (comments.store.get().host?.documentId === documentId) {
    comments.openThread(threadId);
    return true;
  }
  const hash = commentThreadLink(documentId, threadId);
  if (!flushAuthoring()) return false;
  if (replace) window.location.replace(hash);
  else window.location.hash = hash;
  return true;
}
