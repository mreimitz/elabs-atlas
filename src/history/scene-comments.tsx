/**
 * DG-229 (slice 3): the comments on one scene tile in a story's history and compare. A quiet
 * count (bare button: the speech-bubble icon and the number, named "2 comments"); activating it
 * lists the threads read-only under the tile, each as the Comments panel's card face (who, where,
 * state, the first words), with no reply, resolve or composer: the history reads, the editor
 * writes.
 */
import { MessageSquare } from "lucide-react";
import { useId, useState } from "react";
import { Button, Text } from "@elabs-ai/components-ui";
import type { CommentThreadSummary } from "../comments/model";
import { CardFace } from "../comments/thread-card";
import { commentsName } from "./story-scene-comments";

export function SceneComments({
  threads,
}: {
  threads: readonly CommentThreadSummary[];
}) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  if (threads.length === 0) return null;
  const name = commentsName(threads.length);
  return (
    <div
      data-slot="story-scene-comments"
      className="flex min-w-0 flex-col gap-1.5 px-1.5 pb-1.5"
      // A tile sits in a row that opens a full-size view on click: this part stays its own.
      onClick={(event) => event.stopPropagation()}
    >
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="self-start"
        data-slot="story-scene-comments-toggle"
        aria-label={name}
        aria-expanded={open}
        aria-controls={listId}
        title={name}
        onClick={() => setOpen((was) => !was)}
      >
        <MessageSquare aria-hidden="true" />
        <Text as="span" variant="meta" className="tabular-nums">
          {threads.length}
        </Text>
      </Button>
      {open ? (
        <ul
          id={listId}
          aria-label={name}
          data-slot="story-scene-threads"
          className="flex flex-col gap-1.5"
        >
          {threads.map((thread, index) => (
            <li
              key={thread.id}
              data-slot="story-scene-thread"
              data-thread={thread.id}
              className="bg-muted flex min-w-0 flex-col gap-1.5 rounded-md px-2 py-1.5"
            >
              <CardFace
                thread={thread}
                number={index + 1}
                author={thread.author?.displayName ?? ""}
                body={thread.firstEntry?.body ?? ""}
                shownPublication={null}
                unread={false}
                open={false}
              />
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
