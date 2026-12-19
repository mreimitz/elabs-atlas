/**
 * DG-229 slice 3: a story's comments where it is read or presented, read-only (owner decisions
 * S12 and S15, amendment of 2026-10-31):
 *
 * - The presenter view lists the open threads of the scene on screen in its notes column
 *   (`SceneCommentList`): who wrote, what they wrote and how many replies, never a composer,
 *   reply or any other change.
 * - The reader shows a quiet count on the scene's bar (`SceneCommentsButton`); a press lists the
 *   scene's threads in the read-only comments reader (`CommentsReader`).
 * - The audience window binds nothing and the presenter channel carries no comment: the
 *   audience never sees one.
 *
 * Only a signed-in person binds the story's comments (`useStoryReadComments`, and the story page
 * binds them only with a session); the server answers each list with what that person may read,
 * so a reader without comment rights sees none. The toggle of the editor (`visible`) does not
 * gate these: neither surface has it, and the presenter's notes column is their place.
 */
import { useEffect, useMemo } from "react";
import { Button } from "@elabs-ai/components-ui";
import { MessageSquare } from "lucide-react";
import { useManagedSession } from "../managed/session";
import { toHash } from "../routes/use-hash";
import { managedPath } from "../state/managed-path";
import { WithTooltip } from "../shell/with-tooltip";
import type { CommentThreadSummary } from "./model";
import { comments, type CommentsState } from "./store";
import { sceneThreadsOf } from "./story-anchors";
import { useComments } from "./use-comments";

export const STORY_READ_LABELS = {
  heading: "Comments",
  scene: (n: number) =>
    n === 1 ? "1 comment on this scene" : `${n} comments on this scene`,
  replies: (n: number) => (n === 1 ? "1 reply" : `${n} replies`),
  deleted: "Deleted comment",
} as const;

/** The open threads of scene `sceneId` in the bound comments (read-only hosts only). */
export function readSceneThreads(
  state: Pick<CommentsState, "host" | "threads">,
  sceneId: string | null,
): CommentThreadSummary[] {
  if (!state.host?.readOnly) return [];
  return sceneThreadsOf(state.threads, sceneId);
}

/**
 * Binds story `storyId`'s comments read-only while mounted, for a signed-in person only (the
 * presenter view, which runs outside the story's document page).
 */
export function useStoryReadComments(storyId: string, enabled = true): void {
  const session = useManagedSession();
  const subjectId = session?.subject.id ?? null;
  const on = enabled && subjectId !== null;
  useEffect(() => {
    if (!on) return;
    comments.bind({
      documentId: storyId,
      subjectId,
      moderate: false,
      shownPublication: null,
      assetHash: toHash({ kind: "doc", path: managedPath(storyId) }),
      readOnly: true,
    });
    return () => comments.unbind(storyId);
  }, [on, storyId, subjectId]);
}

function useSceneThreads(sceneId: string | null): CommentThreadSummary[] {
  const host = useComments((s) => s.host);
  const threads = useComments((s) => s.threads);
  return useMemo(
    () => readSceneThreads({ host, threads }, sceneId),
    [host, threads, sceneId],
  );
}

/** The presenter's list of the scene's open threads, under its notes; nothing without one. */
export function SceneCommentList({ sceneId }: { sceneId: string }) {
  const threads = useSceneThreads(sceneId);
  const people = useComments((s) => s.people);
  if (threads.length === 0) return null;
  return (
    <section
      aria-labelledby="present-comments-heading"
      data-slot="present-scene-comments"
      data-read-only="true"
      className="mt-4 flex shrink-0 flex-col gap-2 border-t border-border pt-3"
    >
      <h3
        id="present-comments-heading"
        className="text-meta font-medium text-muted-foreground"
      >
        {STORY_READ_LABELS.heading}
      </h3>
      <ul className="flex flex-col gap-2.5">
        {threads.map((thread) => {
          const entry = thread.firstEntry;
          const author =
            entry?.author?.displayName ??
            (entry ? people[entry.authorId]?.displayName : undefined) ??
            "";
          const replies = Math.max(0, thread.entryCount - 1);
          return (
            <li
              key={thread.id}
              data-thread={thread.id}
              className="flex flex-col gap-0.5 text-body"
            >
              <span className="text-meta font-semibold">{author}</span>
              <span className="line-clamp-3 break-words whitespace-pre-wrap">
                {entry && !entry.deletedAt
                  ? entry.body
                  : STORY_READ_LABELS.deleted}
              </span>
              {replies > 0 ? (
                <span className="text-meta text-muted-foreground">
                  {STORY_READ_LABELS.replies(replies)}
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * The reader's quiet mark of the scene's open threads: a bare icon with their count, shown only
 * when there is one; a press lists them in the read-only comments reader.
 */
export function SceneCommentsButton({ sceneId }: { sceneId: string | null }) {
  const threads = useSceneThreads(sceneId);
  if (threads.length === 0) return null;
  const label = STORY_READ_LABELS.scene(threads.length);
  return (
    <WithTooltip label={label}>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        data-slot="explore-scene-comments"
        data-count={threads.length}
        className="gap-1 px-1.5 text-meta text-muted-foreground"
        onClick={() => comments.openThreads(threads.map((t) => t.id))}
      >
        <MessageSquare aria-hidden="true" />
        <span aria-hidden="true">{threads.length}</span>
      </Button>
    </WithTooltip>
  );
}
