/**
 * DG-207 — one thread, open in the Comments panel: its entries, a reply field, and the
 * thread's actions. Resolve (Answered for a Question) and Reopen show only to the thread's
 * author and to the people who moderate the asset (`canResolve`); the server checks again.
 * Copy link copies `#…&comment=<id>`, which opens this thread in a fresh tab.
 *
 * DG-209: an open suggestion shows its change and, in place of Resolve, Accept (the people who
 * moderate the asset: the words go into the draft as a new revision) and Reject (anyone who may
 * resolve it, with an optional note; the draft stays as it is).
 *
 * DG-273 (owner decision 2026-10-27): the thread opens in place, inside its card in the list
 * (`ThreadCard`'s `open`), not on a page of its own. Beside the card's face sit a check mark
 * that resolves and a more menu with Edit, Copy link and Mute; under it the replies, joined by
 * a thin thread line, then the reply field.
 */
import { useRef, useState } from "react";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  IconButton,
  Text,
  Textarea,
  toast,
} from "@elabs-ai/components-ui";
import {
  Bell,
  BellOff,
  Check,
  Link,
  MoreHorizontal,
  Pencil,
  Reply as ReplyIcon,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import { PersonButton } from "../managed/person-card";
import { FACE_LABELS } from "../managed/person-face-parts";
import { formatWhen } from "../managed/session";
import { diagramStore } from "../state/diagram-store";
import { copyLink } from "../io/document-controls";
import { CommentComposer } from "./comment-composer";
import { commentUrl } from "./deep-link";
import {
  canDeleteEntry,
  canEditEntry,
  canResolve,
  resolveLabel,
  type CommentEntry,
  type CommentRights,
  type CommentThreadView,
} from "./model";
import { comments } from "./store";
import { CARD_LABELS, focusReplyField, replyFocus } from "./thread-card";
import { ageLabel } from "./marks-seam";

export const THREAD_LABELS = {
  accept: "Accept",
  reject: "Reject",
  rejectNote: "Why not (optional)",
  confirmReject: "Reject suggestion",
  reopen: "Reopen",
  more: "More actions",
  copyLink: "Copy link",
  copied: "Link copied",
  copiedDetail: "It opens this diagram with this comment.",
  copyFailed: "Could not copy the link",
  mute: "Mute",
  unmute: "Unmute",
  edit: "Edit",
  delete: "Delete",
  save: "Save",
  cancel: "Cancel",
  edited: "edited",
  deleted: "This comment was deleted.",
  picture: "Picture with the comment",
  loading: "Loading the thread…",
  truncated: "Only the first replies are shown.",
} as const;

/** An entry's words in an edit field, saved or put back. */
function EntryEditor({
  entry,
  onDone,
}: {
  entry: CommentEntry;
  onDone: () => void;
}) {
  const [draft, setDraft] = useState(entry.body);
  return (
    <div className="flex flex-col gap-2">
      <Textarea
        aria-label={THREAD_LABELS.edit}
        value={draft}
        rows={3}
        autoFocus
        onChange={(event) => setDraft(event.target.value)}
      />
      <div className="flex gap-2">
        <Button
          type="button"
          size="sm"
          disabled={draft.trim() === ""}
          onClick={async () => {
            if (await comments.editEntry(entry.id, { body: draft.trim() }))
              onDone();
          }}
        >
          {THREAD_LABELS.save}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onDone}>
          {THREAD_LABELS.cancel}
        </Button>
      </div>
    </div>
  );
}

/** When an entry was written, and whether it was edited since. */
function Written({ entry }: { entry: CommentEntry }) {
  return (
    <>
      {/* The short age on one line; the full date on hover. */}
      <time
        dateTime={entry.createdAt}
        title={formatWhen(entry.createdAt)}
        className="whitespace-nowrap"
      >
        {ageLabel(entry.createdAt, Date.now())}
      </time>
      {entry.editedAt ? ` · ${THREAD_LABELS.edited}` : ""}
    </>
  );
}

function Picture({ entry }: { entry: CommentEntry }) {
  return entry.pictureId && entry.deletedAt === null ? (
    <img
      src={comments.client().pictureUrl(entry.id)}
      alt={THREAD_LABELS.picture}
      className="max-h-48 max-w-full rounded-md border border-border object-contain"
    />
  ) : null;
}

/** A reply, under the card on the thread line. */
function Reply({
  entry,
  rights,
  readOnly,
  onReply,
}: {
  entry: CommentEntry;
  rights: CommentRights;
  readOnly: boolean;
  /** Puts the keyboard in the thread's reply field; absent where it has none. */
  onReply?: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const name = entry.author?.displayName ?? "";
  const deleted = entry.deletedAt !== null;
  return (
    <li data-entry={entry.id} className="flex gap-2">
      <PersonButton
        person={{
          subjectId: entry.authorId,
          name: name || FACE_LABELS.unnamed,
        }}
        place="comment"
        line={CARD_LABELS.wrote(ageLabel(entry.createdAt, Date.now()))}
        actions={
          onReply
            ? [
                {
                  label: CARD_LABELS.reply,
                  icon: <ReplyIcon aria-hidden="true" />,
                  onSelect: onReply,
                },
              ]
            : []
        }
      />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex min-w-0 items-start gap-1">
          <Text
            as="span"
            variant="meta"
            tone="muted"
            className="min-w-0 flex-1"
          >
            <span className="text-foreground font-semibold">{name}</span>
            {" · "}
            <Written entry={entry} />
          </Text>
          {/* Edit and Delete sit on the name line, as the thread's own buttons do. */}
          {!deleted && !editing && !readOnly ? (
            <span className="-mt-1 -me-1 flex shrink-0 items-center">
              {canEditEntry(entry, rights, Date.now()) ? (
                <IconButton
                  label={THREAD_LABELS.edit}
                  icon={<Pencil />}
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => setEditing(true)}
                />
              ) : null}
              {canDeleteEntry(entry, rights) ? (
                <IconButton
                  label={THREAD_LABELS.delete}
                  icon={<Trash2 />}
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => void comments.deleteEntry(entry.id)}
                />
              ) : null}
            </span>
          ) : null}
        </span>
        {deleted ? (
          <Text variant="body" tone="muted">
            {THREAD_LABELS.deleted}
          </Text>
        ) : editing ? (
          <EntryEditor entry={entry} onDone={() => setEditing(false)} />
        ) : (
          <Text variant="body" className="break-words whitespace-pre-wrap">
            {entry.body}
          </Text>
        )}
        <Picture entry={entry} />
      </div>
    </li>
  );
}

async function copyThreadLink(assetHash: string, threadId: string) {
  try {
    await copyLink(
      commentUrl(window.location, assetHash, threadId),
      diagramStore.get().drawn.spec?.title,
    );
    toast.success(THREAD_LABELS.copied, {
      description: THREAD_LABELS.copiedDetail,
    });
  } catch {
    toast.error(THREAD_LABELS.copyFailed);
  }
}

/** DG-209: Reject's optional note, then the rejection. */
function RejectNote({
  busy,
  onCancel,
  onDone,
}: {
  busy: boolean;
  onCancel: () => void;
  onDone: () => void;
}) {
  const [note, setNote] = useState("");
  return (
    <div data-slot="comment-reject-note" className="flex flex-col gap-2">
      <Textarea
        aria-label={THREAD_LABELS.rejectNote}
        placeholder={THREAD_LABELS.rejectNote}
        rows={2}
        maxLength={10000}
        value={note}
        autoFocus
        onChange={(event) => setNote(event.target.value)}
      />
      <span className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          {THREAD_LABELS.cancel}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          data-slot="comment-reject-confirm"
          onClick={async () => {
            if (await comments.reject(note.trim() || null)) onDone();
          }}
        >
          {THREAD_LABELS.confirmReject}
        </Button>
      </span>
    </div>
  );
}

/** The open thread's parts inside its card: the actions beside the face, the rest under it. */
export function ThreadView({
  view,
  rights,
  assetHash,
  busy,
  readOnly = false,
}: {
  view: CommentThreadView;
  rights: CommentRights;
  assetHash: string;
  busy: boolean;
  /** DG-218: presentation mode reads the thread: no reply, resolve, edit, delete or mute. */
  readOnly?: boolean;
}) {
  const { thread } = view;
  const [first, ...replies] = view.entries;
  const resolved = thread.status === "resolved";
  const mayResolve = !readOnly && canResolve(thread, rights);
  const suggestion = thread.mode === "suggestion";
  const [rejecting, setRejecting] = useState(false);
  const [editingFirst, setEditingFirst] = useState(false);
  // A Reply link opened this thread: its reply field takes focus.
  const [focusReply] = useState(() => {
    const asked = replyFocus.threadId === thread.id;
    if (asked) replyFocus.threadId = null;
    return asked;
  });
  const mayReply = !resolved && !readOnly;
  const body = useRef<HTMLDivElement>(null);
  const mayEditFirst =
    !readOnly &&
    first !== undefined &&
    first.deletedAt === null &&
    canEditEntry(first, rights, Date.now());
  return (
    <>
      <div className="absolute end-2 top-2 flex items-center gap-0.5">
        {suggestion && !resolved ? null : mayResolve ? (
          resolved ? (
            <IconButton
              label={THREAD_LABELS.reopen}
              icon={<RotateCcw />}
              variant="ghost"
              size="icon-sm"
              disabled={busy}
              data-slot="comment-reopen"
              onClick={() => void comments.reopen()}
            />
          ) : (
            <IconButton
              label={resolveLabel(thread.mode)}
              icon={<Check />}
              variant="ghost"
              size="icon-sm"
              disabled={busy}
              data-slot="comment-resolve"
              onClick={() => void comments.resolve()}
            />
          )
        ) : null}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton
              label={THREAD_LABELS.more}
              icon={<MoreHorizontal />}
              variant="ghost"
              size="icon-sm"
              data-slot="comment-more"
            />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {mayEditFirst ? (
              <DropdownMenuItem
                data-slot="comment-edit"
                onSelect={() => setEditingFirst(true)}
              >
                <Pencil aria-hidden="true" />
                {THREAD_LABELS.edit}
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem
              data-slot="comment-copy-link"
              onSelect={() => void copyThreadLink(assetHash, thread.id)}
            >
              <Link aria-hidden="true" />
              {THREAD_LABELS.copyLink}
            </DropdownMenuItem>
            {readOnly ? null : (
              <DropdownMenuItem
                data-slot="comment-mute"
                disabled={busy}
                onSelect={() => void comments.mute(!view.muted)}
              >
                {view.muted ? (
                  <BellOff aria-hidden="true" />
                ) : (
                  <Bell aria-hidden="true" />
                )}
                {view.muted ? THREAD_LABELS.unmute : THREAD_LABELS.mute}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div
        ref={body}
        data-slot="comment-thread-body"
        className="col-span-2 flex flex-col gap-3 px-3 pb-3"
      >
        {first ? (
          <Text as="span" variant="meta" tone="muted">
            <Written entry={first} />
          </Text>
        ) : null}
        {first && editingFirst ? (
          <EntryEditor entry={first} onDone={() => setEditingFirst(false)} />
        ) : null}
        {first ? <Picture entry={first} /> : null}
        {suggestion && !resolved && !readOnly ? (
          <div className="flex flex-wrap gap-1">
            {rights.moderate ? (
              <Button
                type="button"
                size="sm"
                disabled={busy}
                data-slot="comment-accept"
                onClick={() => void comments.accept()}
              >
                <Check aria-hidden="true" />
                {THREAD_LABELS.accept}
              </Button>
            ) : null}
            {mayResolve && !rejecting ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                data-slot="comment-reject"
                onClick={() => setRejecting(true)}
              >
                <X aria-hidden="true" />
                {THREAD_LABELS.reject}
              </Button>
            ) : null}
          </div>
        ) : null}
        {rejecting ? (
          <RejectNote
            busy={busy}
            onCancel={() => setRejecting(false)}
            onDone={() => setRejecting(false)}
          />
        ) : null}
        {replies.length > 0 ? (
          <ol
            data-slot="comment-replies"
            className="border-border ms-3 flex flex-col gap-3 border-s-2 ps-3"
          >
            {replies.map((entry) => (
              <Reply
                key={entry.id}
                entry={entry}
                rights={rights}
                readOnly={readOnly}
                onReply={
                  mayReply ? () => focusReplyField(body.current) : undefined
                }
              />
            ))}
          </ol>
        ) : null}
        {view.truncated ? (
          <Text variant="meta" tone="muted">
            {THREAD_LABELS.truncated}
          </Text>
        ) : null}
        {mayReply ? (
          <CommentComposer
            kind="reply"
            documentId={thread.documentId}
            autoFocus={focusReply}
          />
        ) : null}
      </div>
    </>
  );
}
