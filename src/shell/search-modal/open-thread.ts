import { withComment } from "../../comments/deep-link";
import { comments } from "../../comments/store";
import { toHash } from "../../routes/use-hash";
import { flushAuthoring } from "../../state/authoring-flush";
import { managedPath } from "../../state/managed-path";

/** The thread on its asset: directly when that asset's comments are bound, else by its link. */
export function openCommentThread(documentId: string, threadId: string): void {
  if (comments.store.get().host?.documentId === documentId) {
    comments.openThread(threadId);
    return;
  }
  const hash = withComment(
    toHash({ kind: "doc", path: managedPath(documentId) }),
    threadId,
  );
  if (!flushAuthoring()) return;
  window.location.hash = hash;
}
