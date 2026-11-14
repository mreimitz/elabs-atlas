/**
 * DG-215 — the threads on one proposal, in the Reviews modal's right column: the target
 * document's threads opened on this review (`GET …/comments?status=all&proposal=<id>`), with
 * how many are open, and Add comment. A new thread is stored with the proposal's id
 * (`proposalId`), so its author and every reviewer find it here.
 *
 * The server anchors a thread to an element of the target document's current draft and lets
 * only people with draft access tie it to a proposal, so Add comment is offered on the kinds
 * with element anchors (diagram, component, catalog entry) once the comparison has named the
 * changed elements; a Markdown document's block anchors wait for DG-208 (logged in DG-215).
 * Opening a card opens the thread on its document (the modal closes as the page changes).
 */
import { useEffect, useId, useState } from "react";
import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StatePanel,
  Text,
  Label,
} from "@elabs-ai/components-ui";
import { MessageSquarePlus } from "lucide-react";
import { commentErrorMessage } from "../comments/client";
import { CommentComposer } from "../comments/comment-composer";
import { withComment } from "../comments/deep-link";
import type { CommentThreadSummary } from "../comments/model";
import { comments } from "../comments/store";
import { ThreadCard } from "../comments/thread-card";
import { isAbort } from "../managed/client";
import { toHash } from "../routes/use-hash";
import { REVIEWS_MODAL_LABELS } from "./reviews-model";

/** An element a new thread may be anchored to. */
export interface ThreadAnchorOption {
  elementId: string;
  label: string;
}

type ThreadsState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; threads: CommentThreadSummary[] };

/** Open threads first, then oldest first: the order of the Comments panel's list. */
function ordered(threads: CommentThreadSummary[]): CommentThreadSummary[] {
  return [...threads].sort(
    (a, b) =>
      Number(a.status !== "open") - Number(b.status !== "open") ||
      a.createdAt.localeCompare(b.createdAt),
  );
}

export function ProposalThreads({
  proposalId,
  documentId,
  viewerId,
  anchors,
  onOpenCount,
}: {
  proposalId: string;
  /** The proposal's target document; `null` for a new document (nothing to comment on yet). */
  documentId: string | null;
  viewerId: string | null;
  /** The elements a thread may be anchored to; `null` when commenting is not offered. */
  anchors: ThreadAnchorOption[] | null;
  /** How many threads are open, once read (`null` while unknown). */
  onOpenCount: (count: number | null) => void;
}) {
  const [state, setState] = useState<ThreadsState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [composing, setComposing] = useState(false);
  const [anchor, setAnchor] = useState<string | undefined>(undefined);
  const [problem, setProblem] = useState<string | null>(null);
  const id = useId();

  useEffect(() => {
    if (!documentId) {
      setState({ kind: "ready", threads: [] });
      onOpenCount(0);
      return;
    }
    const controller = new AbortController();
    setState({ kind: "loading" });
    onOpenCount(null);
    comments
      .client()
      .list(documentId, controller.signal, { proposalId })
      .then(
        (list) => {
          if (controller.signal.aborted) return;
          setState({ kind: "ready", threads: ordered(list.threads) });
          onOpenCount(
            list.threads.filter((thread) => thread.status === "open").length,
          );
        },
        (error: unknown) => {
          if (controller.signal.aborted || isAbort(error)) return;
          setState({ kind: "error", message: commentErrorMessage(error) });
        },
      );
    return () => controller.abort();
    // `onOpenCount` is the entry's setter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documentId, proposalId, attempt]);

  useEffect(() => {
    setComposing(false);
    setProblem(null);
    setAnchor(undefined);
  }, [proposalId]);
  useEffect(() => {
    if (anchors && !anchors.some((option) => option.elementId === anchor))
      setAnchor(anchors[0]?.elementId);
  }, [anchors, anchor]);

  const open =
    state.kind === "ready"
      ? state.threads.filter((thread) => thread.status === "open").length
      : null;
  const chosen = anchors?.find((option) => option.elementId === anchor);
  return (
    <section
      data-slot="reviews-threads"
      aria-labelledby={`${id}-title`}
      className="flex min-w-0 flex-col gap-2"
    >
      <div className="flex items-baseline gap-2">
        <h3 id={`${id}-title`} className="text-heading">
          {REVIEWS_MODAL_LABELS.threads}
        </h3>
        {open !== null ? (
          <Text
            as="span"
            variant="meta"
            tone="muted"
            data-slot="reviews-threads-open"
            className="ms-auto"
          >
            {REVIEWS_MODAL_LABELS.threadsOpen(open)}
          </Text>
        ) : null}
      </div>
      {state.kind === "loading" ? (
        <StatePanel
          kind="loading"
          titleAs="h4"
          title={REVIEWS_MODAL_LABELS.threadsLoading}
        />
      ) : state.kind === "error" ? (
        <StatePanel
          kind="error"
          titleAs="h4"
          title={REVIEWS_MODAL_LABELS.threadsFailed}
          description={state.message}
          actions={
            <Button onClick={() => setAttempt((n) => n + 1)}>
              {REVIEWS_MODAL_LABELS.retry}
            </Button>
          }
        />
      ) : state.threads.length === 0 ? (
        <Text variant="meta" tone="muted">
          {REVIEWS_MODAL_LABELS.noThreads}
        </Text>
      ) : (
        <ul className="flex flex-col gap-2">
          {state.threads.map((thread, index) => (
            <ThreadCard
              key={thread.id}
              thread={thread}
              number={index + 1}
              shownPublication={null}
              focused={false}
              viewerId={viewerId}
              onOpen={(threadId) => {
                if (!documentId) return;
                window.location.hash = withComment(
                  toHash({ kind: "managed", view: "document", id: documentId }),
                  threadId,
                );
              }}
            />
          ))}
        </ul>
      )}
      {documentId && anchors !== null ? (
        composing ? (
          <div className="flex flex-col gap-2">
            {anchors.length === 0 ? (
              <Text variant="meta" tone="muted">
                {REVIEWS_MODAL_LABELS.anchorNone}
              </Text>
            ) : (
              <>
                <Label htmlFor={`${id}-anchor`}>
                  {REVIEWS_MODAL_LABELS.anchor}
                </Label>
                <Select value={anchor} onValueChange={setAnchor}>
                  <SelectTrigger id={`${id}-anchor`} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {anchors.map((option) => (
                      <SelectItem
                        key={option.elementId}
                        value={option.elementId}
                      >
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <CommentComposer
                  kind="thread"
                  documentId={documentId}
                  autoFocus
                  onCancel={() => setComposing(false)}
                  onSubmit={async (input) => {
                    if (!chosen) return false;
                    setProblem(null);
                    try {
                      await comments.client().create(documentId, {
                        ...input,
                        anchor: {
                          kind: "element",
                          elementId: chosen.elementId,
                        },
                        anchorLabel: chosen.label,
                        proposalId,
                      });
                      return true;
                    } catch (error) {
                      setProblem(commentErrorMessage(error));
                      return false;
                    }
                  }}
                  onPosted={() => {
                    setComposing(false);
                    setAttempt((n) => n + 1);
                  }}
                />
              </>
            )}
            {problem ? (
              <Text
                role="alert"
                variant="meta"
                className="text-destructive-text"
              >
                {problem}
              </Text>
            ) : null}
          </div>
        ) : (
          <Button
            variant="outline"
            className="self-start"
            onClick={() => setComposing(true)}
          >
            <MessageSquarePlus aria-hidden="true" />
            {REVIEWS_MODAL_LABELS.addComment}
          </Button>
        )
      ) : null}
    </section>
  );
}
