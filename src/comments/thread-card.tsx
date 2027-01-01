/**
 * DG-207 — one thread in the Comments panel's list. Hovering or focusing the card raises its
 * anchor on the canvas (`comments.focus`, read by the marks through `CommentMarksContext`);
 * activating it opens the thread. Carries `data-thread`, as the marks and chips do.
 *
 * DG-273 (owner decision 2026-10-27): every comment is a card, and a thread opens in place
 * (`thread-view.tsx`) instead of on a page of its own. A closed card shows the first comment,
 * how many replies it has, and a small Reply link that opens it with the reply field focused.
 * The card's button (`comment-card`) is a direct child of its list item.
 *
 * DG-665: the author's face opens into their card. It is a button too, so it lies beside the
 * card's button, over the space that one keeps for it.
 *
 * DG-273 visual design (owner 2026-10-27, examples 6–8): a raised card on the panel's tinted
 * surface that lifts on hover, the author's face (their picture, else initials washed in their
 * ink, the colour of their marks on the canvas), who and when above where and what, a long
 * comment clamped with Show all, and the faces of everyone who wrote in the thread beside how
 * many replies it has. The card that is focused has a primary outline and stays lifted; the
 * open one also takes a light primary wash; a resolved card sits flat and muted with its status pill.
 */
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Badge, Button, Text, cn } from "@elabs-ai/components-ui";
import { MapPin, MessageSquare, Reply } from "lucide-react";
import { PersonButton } from "../managed/person-card";
import { PersonFace } from "../managed/person-face";
import { FACE_LABELS } from "../managed/person-face-parts";
import { FaceStack } from "../managed/person-face-stack";
import { ageLabel } from "./marks-seam";
import {
  COMMENT_MODE_LABELS,
  anchorWords,
  firstLine,
  publicationPill,
  type CommentThread,
  type CommentThreadSummary,
  type SuggestionPatch,
} from "./model";
import { comments } from "./store";
import { useComments } from "./use-comments";

/**
 * DG-209: a suggestion's change: the words it replaces struck through, the suggested words
 * after them (an empty suggestion removes the words).
 */
export function SuggestionChange({
  patch,
  className,
}: {
  patch: SuggestionPatch;
  className?: string;
}) {
  return (
    <Text
      as="span"
      variant="body"
      data-slot="comment-suggestion-change"
      className={cn("break-words", className)}
    >
      <del className="text-muted-foreground">{patch.quote}</del>
      {patch.replacement ? (
        <>
          {" "}
          <ins className="text-primary font-medium no-underline">
            {patch.replacement}
          </ins>
        </>
      ) : null}
    </Text>
  );
}

export const CARD_LABELS = {
  suggestion: "Suggestion",
  resolved: "Resolved",
  answered: "Answered",
  unread: "New",
  reattach: "Re-attach",
  reply: "Reply",
  replies: (n: number) => (n === 1 ? "1 reply" : `${n} replies`),
  showAll: "Show all",
  /** The line under the author's name in their card. */
  wrote: (when: string) => `Wrote this · ${when}`,
  participants: (names: string[], more = 0) =>
    `In this thread: ${[...names, ...(more > 0 ? [`+${more} more`] : [])].join(", ")}`,
} as const;

/**
 * The author's face: their picture, else their initials washed in their ink (the colour their
 * avatar has everywhere), pencil grey once the thread is resolved, as its marks are.
 */
export function AuthorAvatar({
  subjectId,
  name,
  resolved,
  small = false,
}: {
  subjectId: string;
  name: string;
  resolved: boolean;
  /** 24 px instead of 32: a reply under the card, and a card in the reader panel. */
  small?: boolean;
}) {
  return (
    <PersonFace
      subjectId={subjectId}
      name={name}
      size={small ? "sm" : "md"}
      resolved={resolved}
    />
  );
}

/**
 * DG-273, DG-664: the faces of the people who wrote in a thread (`participantIds`, the first five
 * in the order they joined), the rest counted as "+N". The group names them for assistive
 * technology, so the faces in it are decoration. Their halo is the colour they stand on: the
 * card's, the panel's in its heading, or the reader panel's.
 */
export function ParticipantStack({
  ids,
  total,
  max = 3,
  heading = false,
  reading = false,
}: {
  ids: readonly string[];
  total: number;
  max?: number;
  heading?: boolean;
  /** In a card of the reader panel: the smaller faces, on that panel's surface. */
  reading?: boolean;
}) {
  const people = useComments((s) => s.people);
  if (ids.length === 0) return null;
  const faces = ids.map((id) => ({
    subjectId: id,
    name: people[id]?.displayName ?? "",
  }));
  const count = Math.max(total, ids.length);
  // Someone whose name is not loaded is counted, never left out.
  const names = faces.map((face) => face.name).filter(Boolean);
  return (
    <span
      role="group"
      aria-label={CARD_LABELS.participants(names, count - names.length)}
      data-slot="comment-participants"
      className="inline-flex shrink-0"
    >
      <FaceStack
        people={faces}
        max={max}
        total={count}
        size={reading ? "xs" : "sm"}
        surface={
          heading
            ? "var(--surface-muted)"
            : reading
              ? "var(--reader-panel-surface)"
              : "var(--surface-elevated)"
        }
      />
    </span>
  );
}

/** The words run past their clamp: the card offers Show all. */
function useClamped(text: string, clamped: boolean) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [over, setOver] = useState(false);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || !clamped) {
      setOver(false);
      return;
    }
    const measure = () => setOver(node.scrollHeight > node.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [text, clamped]);
  return { ref, over };
}

/**
 * DG-273: the thread a Reply link opened, whose reply field takes focus once it shows. Read
 * and cleared by the open card (`thread-view.tsx`).
 */
export const replyFocus: { threadId: string | null } = { threadId: null };

/** Puts the keyboard in the reply field of the open thread `within` holds. */
export function focusReplyField(within: HTMLElement | null): void {
  within
    ?.querySelector<HTMLElement>('[data-slot="comment-composer"] textarea')
    ?.focus();
}

/** The card's face, inside its button: who, where, the badges, the change and the words. */
export function CardFace({
  thread,
  number,
  author,
  body,
  shownPublication,
  unread,
  open,
  reading = false,
  faceApart = false,
}: {
  thread: CommentThread;
  number: number;
  author: string;
  body: string;
  shownPublication: number | null;
  unread: boolean;
  /** The card is open in place: its full words, and the badges the thread's checks read. */
  open: boolean;
  /** The card is in the reader panel, whose faces are smaller. */
  reading?: boolean;
  /** DG-665: the author's face is a button beside this one; only its space is kept here. */
  faceApart?: boolean;
}) {
  const pill = publicationPill(thread, shownPublication);
  const resolved = thread.status === "resolved";
  const slot = (name: string) => (open ? name : undefined);
  const badges =
    unread || thread.mode !== "comment" || pill !== null || resolved;
  const clamp = useClamped(body, !open);
  return (
    <>
      <span
        className={cn(
          "flex min-w-0 items-start gap-2.5",
          // The open card's resolve and more buttons sit in this corner.
          open && "pe-14",
        )}
      >
        {faceApart ? (
          <span
            aria-hidden="true"
            data-slot="comment-face-space"
            className={cn("shrink-0", reading ? "size-6" : "size-8")}
          />
        ) : (
          <AuthorAvatar
            subjectId={thread.createdBy}
            name={author}
            resolved={resolved}
            small={reading}
          />
        )}
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-baseline gap-1.5">
            <Text
              as="span"
              variant="meta"
              data-slot="comment-author"
              className="text-foreground truncate font-semibold"
            >
              {author}
            </Text>
            {open ? null : (
              <Text
                as="span"
                variant="caption"
                tone="muted"
                className="shrink-0"
              >
                {ageLabel(thread.createdAt, Date.now())}
              </Text>
            )}
            <Text
              as="span"
              variant="caption"
              tone="muted"
              className="ms-auto shrink-0 tabular-nums"
            >
              #{number}
            </Text>
          </span>
          <Text
            as="span"
            variant="caption"
            tone="muted"
            title={anchorWords(thread)}
            data-slot="comment-location"
            className="bg-muted inline-flex max-w-full items-start gap-1 self-start rounded-sm px-1.5"
          >
            <MapPin aria-hidden="true" className="mt-0.5 size-3 shrink-0" />
            <span className="min-w-0 break-words">{anchorWords(thread)}</span>
          </Text>
        </span>
      </span>
      {badges ? (
        <span className="flex min-w-0 flex-wrap items-center gap-1">
          {unread ? (
            <Badge variant="default" appearance="tint">
              {CARD_LABELS.unread}
            </Badge>
          ) : null}
          {thread.mode === "question" ? (
            <Badge
              variant="info"
              appearance="tint"
              data-slot={slot("comment-mode")}
            >
              {COMMENT_MODE_LABELS.question}
            </Badge>
          ) : thread.mode === "suggestion" ? (
            <Badge
              variant="info"
              appearance="tint"
              data-slot={slot("comment-mode")}
            >
              {CARD_LABELS.suggestion}
            </Badge>
          ) : null}
          {pill ? (
            <Badge variant="secondary" data-slot={slot("comment-publication")}>
              {pill}
            </Badge>
          ) : null}
          {resolved ? (
            <Badge
              variant="success"
              appearance="tint"
              data-slot={slot("comment-status")}
            >
              {thread.mode === "question"
                ? CARD_LABELS.answered
                : CARD_LABELS.resolved}
            </Badge>
          ) : null}
        </span>
      ) : null}
      {thread.patch ? (
        <SuggestionChange
          patch={thread.patch}
          className={open ? undefined : "line-clamp-2"}
        />
      ) : null}
      {body ? (
        <Text
          as="span"
          ref={clamp.ref}
          data-slot="comment-body"
          variant="body"
          tone={resolved && !open ? "muted" : undefined}
          className={
            open
              ? "break-words whitespace-pre-wrap"
              : "line-clamp-3 break-words"
          }
        >
          {body}
        </Text>
      ) : null}
      {clamp.over ? (
        // The whole card opens the thread with its words in full; this says so.
        <Text
          as="span"
          variant="meta"
          data-slot="comment-show-all"
          className="text-primary-text font-medium group-hover/card:underline"
        >
          {CARD_LABELS.showAll}
        </Text>
      ) : null}
    </>
  );
}

/** The card's list item: hovering it raises the thread's anchor on the canvas. */
export function cardItemProps(threadId: string, status: string, raise = true) {
  return {
    "data-thread": threadId,
    "data-state": status,
    onMouseEnter: raise ? () => comments.focus(threadId) : undefined,
    onMouseLeave: raise ? () => comments.focus(null) : undefined,
  };
}

/** A raised card on the panel's tinted surface, lifted further on hover. */
export const CARD_CLASS =
  "group/card relative grid grid-cols-[minmax(0,1fr)_auto] items-start overflow-hidden rounded-lg border border-border/70 bg-surface-elevated shadow-sm motion-safe:transition-[box-shadow,transform,border-color,background-color] motion-safe:duration-150 motion-safe:ease-out hover:shadow-md motion-safe:hover:-translate-y-px";

/** The card whose mark is hovered or focused: the primary edge and the hover lift. */
const CARD_FOCUSED_CLASS =
  "border-primary shadow-md motion-safe:-translate-y-px";

/** The open card: a solid primary edge at its start, a light primary wash (the theme's accent is a neutral grey) and the lift kept. */
export const CARD_SELECTED_CLASS = `border-primary bg-[color-mix(in_oklab,var(--primary)_6%,var(--surface-elevated))] shadow-md hover:shadow-lg before:absolute before:inset-y-0 before:start-0 before:w-1 before:bg-primary`;

/** A resolved card, closed: flat and muted under its status pill. */
const CARD_RESOLVED_CLASS = "bg-surface-muted shadow-none";

export const CARD_BUTTON_CLASS =
  "flex min-w-0 flex-col gap-2 rounded-lg p-3 text-start focus-ring focus-visible:ring-inset";

/**
 * A thread's card. Closed, its button opens it; open (`open`, the thread's parts from
 * `thread-view.tsx`), the same button closes it again and the parts show under its face. One
 * element either way, so the keyboard focus stays on the button that opened it.
 */
export function ThreadCard({
  thread,
  number,
  shownPublication,
  focused,
  canReattach,
  canReply,
  onOpen,
  viewerId,
  open,
  body,
  reading = false,
}: {
  /** A listed thread, or (open) the thread as last read, which may be listed nowhere. */
  thread: CommentThread &
    Partial<
      Pick<
        CommentThreadSummary,
        | "firstEntry"
        | "entryCount"
        | "lastReadAt"
        | "participantIds"
        | "participantCount"
      >
    >;
  number: number;
  shownPublication: number | null;
  focused: boolean;
  /** An orphaned thread the person may move to another element. */
  canReattach?: boolean;
  /** The person may reply (not in presentation mode). */
  canReply?: boolean;
  /**
   * DG-215: a card listed away from its asset (the Reviews modal) opens the thread its own
   * way and raises no anchor (the canvas under the modal is another page).
   */
  onOpen?: (threadId: string) => void;
  /** Who is reading, when the card is not in the asset's Comments panel. */
  viewerId?: string | null;
  /** DG-273: the thread is open in place; these are its replies, actions and reply field. */
  open?: ReactNode;
  /** The open thread's first comment in full (the list holds only its first line). */
  body?: string;
  /** The card is in the reader panel (`document-reader-panel.css`): its faces are smaller. */
  reading?: boolean;
}) {
  const author = thread.author?.displayName ?? "";
  const inPanel = onOpen === undefined;
  const expanded = open !== undefined;
  // Never read by this person, and not their own.
  const unread =
    !expanded &&
    thread.lastReadAt === null &&
    thread.createdBy !==
      (viewerId !== undefined
        ? viewerId
        : comments.store.get().host?.subjectId);
  const words = anchorWords(thread);
  const first = firstLine(thread.firstEntry?.body);
  // The open card lists its replies and has its own reply field.
  const replies = expanded ? 0 : (thread.entryCount ?? 1) - 1;
  const mayReply = inPanel && canReply === true && thread.status === "open";
  const reply = !expanded && mayReply;
  const openReply = () => {
    replyFocus.threadId = thread.id;
    comments.openThread(thread.id);
  };
  const item = useRef<HTMLLIElement>(null);
  // An open thread has its reply field once it is read, as it has its words (`body`).
  const replyFromFace = !mayReply
    ? undefined
    : !expanded
      ? openReply
      : body !== undefined
        ? () => focusReplyField(item.current)
        : undefined;
  return (
    <li
      ref={item}
      {...cardItemProps(thread.id, thread.status, inPanel)}
      data-comment-conversation=""
      data-expanded={expanded || undefined}
      data-focused={focused || undefined}
      data-slot={expanded ? "comment-thread" : undefined}
      aria-label={expanded ? `Thread ${number}` : undefined}
      className={cn(
        CARD_CLASS,
        thread.status === "resolved" && !expanded && CARD_RESOLVED_CLASS,
        expanded ? CARD_SELECTED_CLASS : focused && CARD_FOCUSED_CLASS,
        // The reader panel's card is flat, its face at the very edge: its focus ring stays whole.
        reading && "overflow-visible",
      )}
    >
      <button
        type="button"
        data-slot="comment-card"
        aria-expanded={inPanel ? expanded : undefined}
        className={cn(CARD_BUTTON_CLASS, "col-span-2")}
        aria-label={`Thread ${number} on ${words}, by ${author}: ${
          expanded ? firstLine(body) : first
        }`}
        onFocus={inPanel ? () => comments.focus(thread.id) : undefined}
        onBlur={inPanel ? () => comments.focus(null) : undefined}
        onClick={() =>
          onOpen
            ? onOpen(thread.id)
            : expanded
              ? comments.closeThread()
              : comments.openThread(thread.id)
        }
      >
        <CardFace
          thread={thread}
          number={number}
          author={author}
          body={expanded ? (body ?? first) : first}
          shownPublication={shownPublication}
          unread={unread}
          open={expanded}
          reading={reading}
          faceApart
        />
      </button>
      {/* At the button's own padding, which the reader panel makes smaller. */}
      <span
        data-slot="comment-author-face"
        className={cn(
          "absolute inline-flex",
          reading ? "start-0 top-1" : "start-3 top-3",
        )}
      >
        <PersonButton
          person={{
            subjectId: thread.createdBy,
            name: author || FACE_LABELS.unnamed,
          }}
          size={reading ? "sm" : "md"}
          place="comment"
          line={CARD_LABELS.wrote(ageLabel(thread.createdAt, Date.now()))}
          resolved={thread.status === "resolved"}
          actions={
            replyFromFace
              ? [
                  {
                    label: CARD_LABELS.reply,
                    icon: <Reply aria-hidden="true" />,
                    onSelect: replyFromFace,
                  },
                ]
              : []
          }
        />
      </span>
      {expanded ? open : null}
      {replies > 0 || reply || canReattach ? (
        <div
          data-slot="comment-card-footer"
          className={cn(
            "col-span-2 flex items-center gap-2 pb-1.5 ps-3 pe-2",
            // A divider only above the replies' faces; a lone Reply sits under the words.
            replies > 0 ? "border-border/60 border-t pt-1.5" : "-mt-3",
          )}
        >
          {replies > 0 ? (
            <>
              <ParticipantStack
                ids={thread.participantIds ?? []}
                total={thread.participantCount ?? 0}
                reading={reading}
              />
              <Text
                as="span"
                variant="caption"
                tone="muted"
                className="inline-flex items-center gap-1"
              >
                <MessageSquare aria-hidden="true" className="size-3.5" />
                {CARD_LABELS.replies(replies)}
              </Text>
            </>
          ) : null}
          {reply ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="ms-auto"
              data-slot="comment-reply-link"
              onClick={openReply}
            >
              <Reply aria-hidden="true" />
              {CARD_LABELS.reply}
            </Button>
          ) : null}
          {canReattach ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="ms-auto"
              data-slot="comment-reattach"
              onClick={() => comments.startReattach(thread.id)}
            >
              {CARD_LABELS.reattach}
            </Button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
