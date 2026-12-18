/**
 * DG-207 — writing a comment: a new thread (with Comment or Question) or a reply. The field is
 * brand-ui's `MentionInput`: `@` opens the roster of people who can see the diagram, plus the
 * groups Administrators and Owners; arrows move, Enter or Tab picks, Escape closes the roster
 * only. Ctrl+Enter (⌘+Enter on a Mac) posts. One picture may go with an entry (at most 2 MB).
 *
 * DG-209 (owner decision 2026-10-27): on plain words of a document's text a new thread also
 * offers Suggest, with the words to put in their place (one line, prefilled with the selected
 * words); the comment text is then optional. Words across bold, italic, code or a link offer
 * Comment and Question only (`composerModes`).
 *
 * DG-273 visual design (owner examples, 8.png): `floating` draws the composer as its own raised
 * card for a place next to a selection, with the writer's avatar and name and a close X in place
 * of Cancel. Where it floats is the caller's (the document and canvas entry points).
 *
 * DG-308: `feedback` writes the comment of one mark on a feedback screenshot. It belongs to no
 * document: a plain field without mentions, no Comment/Question/Suggest choice and no picture,
 * and the text goes to `onSubmit` only, never to the Comments store.
 */
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import {
  Button,
  IconButton,
  Input,
  Label,
  MentionInput,
  MentionInputContent,
  MentionInputEmpty,
  MentionInputItem,
  MentionInputList,
  MentionInputTextarea,
  SegmentedField,
  Text,
  Textarea,
  serializeMentions,
  type MentionOption,
  type MentionValue,
  cn,
} from "@elabs-ai/components-ui";
import { ImagePlus, X } from "lucide-react";
import { commentErrorMessage, type EntryInput } from "./client";
import {
  COMMENT_MODE_LABELS,
  composerModes,
  GROUP_LABELS,
  GROUP_OPTION_PREFIX,
  mentionPayload,
  type CommentMode,
  type CommentPeople,
  type CommentPicture,
} from "./model";
import { accessLost, comments } from "./store";
import { useComments } from "./use-comments";
import { holdFocus } from "./hold-focus";
import { PersonAvatar } from "../managed/person-avatar";
import { useManagedSession } from "../managed/session";

export const COMPOSER_LABELS = {
  field: "Comment",
  reply: "Reply",
  placeholder: "Write a comment. Type @ to mention someone.",
  replyPlaceholder: "Reply. Type @ to mention someone.",
  mode: "Kind",
  post: "Post",
  cancel: "Cancel",
  close: "Close",
  addPicture: "Add picture",
  removePicture: "Remove picture",
  uploading: "Adding picture…",
  noMatch: "No one by that name can see this diagram.",
  mayNotSee: "May not see this diagram yet",
  postHint: "Ctrl+Enter posts",
  replacement: "Replace with",
  suggestedBody: "Suggested change.",
  feedbackPlaceholder: "Describe what you marked.",
  feedbackSave: "Save",
  feedbackHint: "Ctrl+Enter saves",
} as const;

/** DG-308: the longest comment one feedback mark may carry (the server's limit). */
export const FEEDBACK_COMMENT_MAX = 4000;

const EMPTY: MentionValue = { text: "", mentions: [] };
const MAX_PICTURE = 2 * 1024 * 1024;

/** The roster for one asset, read once per composer. */
function usePeople(documentId: string | null): CommentPeople | null {
  const [people, setPeople] = useState<CommentPeople | null>(null);
  useEffect(() => {
    if (!documentId) return;
    let live = true;
    comments
      .client()
      .people(documentId)
      .then((answer) => {
        if (live) setPeople(answer);
      })
      .catch(() => {
        if (live) setPeople({ people: [], groups: [] });
      });
    return () => {
      live = false;
    };
  }, [documentId]);
  return people;
}

function rosterOf(people: CommentPeople | null): MentionOption[] {
  if (!people) return [];
  return [
    ...people.people.map((person) => ({
      id: person.id,
      label: person.displayName,
      ...(person.access === "unconfirmed"
        ? { description: COMPOSER_LABELS.mayNotSee }
        : {}),
    })),
    ...people.groups.map((group) => ({
      id: `${GROUP_OPTION_PREFIX}${group}`,
      label: GROUP_LABELS[group],
    })),
  ];
}

export interface CommentComposerProps {
  /** A new thread offers Comment or Question; a reply does not. */
  kind: "thread" | "reply";
  /** The asset the comment belongs to; empty in `feedback` mode. */
  documentId: string;
  onPosted?: () => void;
  onCancel?: () => void;
  /** Focus the field when it mounts (a new thread). */
  autoFocus?: boolean;
  /**
   * DG-215: post a new thread somewhere other than the Comments panel's open asset (the Reviews
   * modal, which anchors it and ties it to a proposal). Answers whether it was posted.
   */
  onSubmit?: (input: ComposedThread) => Promise<boolean>;
  /** DG-273: a raised card of its own, next to a selection; the X calls `onCancel`. */
  floating?: boolean;
  /**
   * DG-308: the comment of one feedback mark (needs `onSubmit`). `label` names the field,
   * `initialText` is the comment being edited.
   */
  feedback?: { label: string; initialText?: string };
}

/** What the composer wrote, for `onSubmit`. */
export interface ComposedThread extends EntryInput {
  mode: CommentMode;
}

export function CommentComposer({
  kind,
  documentId,
  onPosted,
  onCancel,
  autoFocus,
  onSubmit,
  floating,
  feedback,
}: CommentComposerProps) {
  const subject = useManagedSession()?.subject ?? null;
  const [value, setValue] = useState<MentionValue>(() =>
    feedback?.initialText
      ? { text: feedback.initialText, mentions: [] }
      : EMPTY,
  );
  // A feedback mark is no comment thread: the Comments panel's draft does not reach it.
  const panelDraft = useComments((s) => s.composer);
  const draft = feedback ? null : panelDraft;
  // DG-541: once the asset may not be read any more, the store's composer posts nothing.
  const lost = useComments(accessLost) && !onSubmit && !feedback;
  const modes = composerModes(
    kind === "thread" && !onSubmit && draft?.suggestable === true,
  );
  const quote = draft?.anchor.kind === "text" ? draft.anchor.quote : "";
  const [mode, setMode] = useState<CommentMode>(draft?.mode ?? "comment");
  const [replacement, setReplacement] = useState(quote);
  const replacementId = useId();
  // A new passage starts again from its own words; Suggest goes where it is not offered.
  useEffect(() => {
    setReplacement(quote);
    setMode(
      (current) =>
        draft?.mode ?? (modes.includes(current) ? current : "comment"),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);
  const [picture, setPicture] = useState<CommentPicture | null>(null);
  const [pictureName, setPictureName] = useState("");
  const [uploading, setUploading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [posting, setPosting] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const feedbackComposer = feedback !== undefined;
  const root = useRef<HTMLDivElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const hintId = useId();
  const people = usePeople(feedback ? null : documentId);
  const roster = useMemo(() => rosterOf(people), [people]);

  useEffect(() => {
    if (!autoFocus) return;
    // In the feedback overlay the composer may start past the screen's edge until it is placed;
    // focusing it must not scroll the overlay sideways (DG-308).
    return holdFocus(
      () => field.current,
      () => root.current,
      undefined,
      undefined,
      feedbackComposer ? { preventScroll: true } : undefined,
    );
  }, [autoFocus, feedbackComposer]);

  const suggesting = mode === "suggestion";
  const empty = suggesting
    ? replacement.trim() === quote.trim()
    : value.text.trim() === "" && picture === null;

  async function post() {
    if (empty || posting || uploading) return;
    setPosting(true);
    setProblem(null);
    const { text, mentionedIds } = serializeMentions(value);
    const input = {
      body: text.trim() || (suggesting ? COMPOSER_LABELS.suggestedBody : ""),
      ...mentionPayload(mentionedIds),
      pictureId: picture?.pictureId ?? null,
    };
    const done = feedback
      ? (await onSubmit?.({ body: text.trim(), pictureId: null, mode })) ===
        true
      : kind === "thread"
        ? onSubmit
          ? await onSubmit({ ...input, mode })
          : (await comments.post({
              ...input,
              mode,
              ...(suggesting ? { patch: { replacement } } : {}),
            })) !== null
        : await comments.reply(input);
    setPosting(false);
    if (!done) return;
    setValue(EMPTY);
    setReplacement(quote);
    setPicture(null);
    setPictureName("");
    onPosted?.();
  }

  async function attach(chosen: File | undefined) {
    if (!chosen) return;
    if (chosen.size > MAX_PICTURE) {
      setProblem("The picture is larger than 2 MB.");
      return;
    }
    setUploading(true);
    setProblem(null);
    try {
      setPicture(await comments.client().uploadPicture(documentId, chosen));
      setPictureName(chosen.name);
    } catch (error) {
      setProblem(commentErrorMessage(error));
    } finally {
      setUploading(false);
      if (file.current) file.current.value = "";
    }
  }

  function onFieldKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (
      event.key === "Enter" &&
      (event.ctrlKey || event.metaKey) &&
      !event.defaultPrevented
    ) {
      event.preventDefault();
      void post();
    } else if (
      event.key === "Escape" &&
      !event.defaultPrevented &&
      empty &&
      onCancel
    ) {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    }
  }

  return (
    <div
      ref={root}
      data-slot="comment-composer"
      data-floating={floating ? "" : undefined}
      data-feedback={feedback ? "" : undefined}
      className={cn(
        "flex flex-col gap-2",
        floating &&
          "border-card-border bg-card w-80 max-w-full rounded-lg border p-3 shadow-lg",
      )}
    >
      {floating ? (
        <div className="flex items-center gap-2">
          {subject ? (
            <>
              <PersonAvatar
                subjectId={subject.id}
                name={subject.displayName}
                className="size-7 shrink-0"
              />
              <Text className="min-w-0 flex-1 truncate font-semibold">
                {subject.displayName}
              </Text>
            </>
          ) : (
            <span className="flex-1" />
          )}
          {onCancel ? (
            <IconButton
              label={COMPOSER_LABELS.close}
              icon={<X />}
              variant="ghost"
              size="icon-sm"
              onClick={onCancel}
            />
          ) : null}
        </div>
      ) : null}
      {kind === "thread" && !feedback ? (
        <SegmentedField
          label={COMPOSER_LABELS.mode}
          value={mode}
          onValueChange={(next) => setMode(next as CommentMode)}
          options={modes.map((value) => ({
            value,
            label: COMMENT_MODE_LABELS[value],
          }))}
        />
      ) : null}
      {suggesting ? (
        <div className="flex flex-col gap-1" data-slot="comment-suggestion">
          <Label htmlFor={replacementId}>{COMPOSER_LABELS.replacement}</Label>
          <Input
            id={replacementId}
            value={replacement}
            maxLength={1000}
            autoComplete="off"
            onChange={(event) =>
              setReplacement(event.target.value.replace(/[\r\n]+/g, " "))
            }
          />
        </div>
      ) : null}
      {feedback ? (
        <Textarea
          ref={field}
          aria-label={feedback.label}
          aria-describedby={hintId}
          aria-keyshortcuts="Control+Enter Meta+Enter"
          placeholder={COMPOSER_LABELS.feedbackPlaceholder}
          rows={3}
          maxLength={FEEDBACK_COMMENT_MAX}
          value={value.text}
          onChange={(event) =>
            setValue({ text: event.target.value, mentions: [] })
          }
          onKeyDown={onFieldKeyDown}
        />
      ) : (
        <MentionInput options={roster} value={value} onValueChange={setValue}>
          <MentionInputTextarea
            ref={field}
            aria-label={
              kind === "thread" ? COMPOSER_LABELS.field : COMPOSER_LABELS.reply
            }
            aria-describedby={hintId}
            aria-keyshortcuts="Control+Enter Meta+Enter"
            placeholder={
              kind === "thread"
                ? COMPOSER_LABELS.placeholder
                : COMPOSER_LABELS.replyPlaceholder
            }
            rows={3}
            maxLength={10000}
            onKeyDown={onFieldKeyDown}
          />
          <MentionInputContent>
            <MentionInputList>
              {(option) => (
                <MentionInputItem key={option.id} option={option}>
                  {/* A person is never a bare name (owner rule 2026-10-27); a group has no face. */}
                  {option.id.startsWith(GROUP_OPTION_PREFIX) ? null : (
                    <PersonAvatar
                      subjectId={option.id}
                      name={option.label}
                      className="size-6 shrink-0"
                    />
                  )}
                  <span className="flex min-w-0 flex-col">
                    <span>{option.label}</span>
                    {option.description ? (
                      <span className="text-muted-foreground text-meta">
                        {option.description}
                      </span>
                    ) : null}
                  </span>
                </MentionInputItem>
              )}
            </MentionInputList>
            <MentionInputEmpty>{COMPOSER_LABELS.noMatch}</MentionInputEmpty>
          </MentionInputContent>
        </MentionInput>
      )}
      {picture ? (
        <div className="flex items-center gap-2">
          <Text
            variant="caption"
            tone="muted"
            className="min-w-0 flex-1 truncate"
          >
            {pictureName}
          </Text>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setPicture(null);
              setPictureName("");
            }}
          >
            <X aria-hidden="true" />
            {COMPOSER_LABELS.removePicture}
          </Button>
        </div>
      ) : null}
      {problem ? (
        <Text role="alert" variant="caption" className="text-destructive">
          {problem}
        </Text>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {feedback ? null : (
          <>
            <input
              ref={file}
              type="file"
              accept="image/png,image/jpeg,image/gif,image/webp"
              className="sr-only"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(event) => void attach(event.target.files?.[0])}
            />
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={uploading || picture !== null}
              onClick={() => file.current?.click()}
            >
              <ImagePlus aria-hidden="true" />
              {uploading
                ? COMPOSER_LABELS.uploading
                : COMPOSER_LABELS.addPicture}
            </Button>
          </>
        )}
        <span className="ms-auto flex items-center gap-2">
          {onCancel && !floating ? (
            <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
              {COMPOSER_LABELS.cancel}
            </Button>
          ) : null}
          <Button
            type="button"
            size="sm"
            disabled={empty || posting || uploading || lost}
            onClick={() => void post()}
          >
            {feedback ? COMPOSER_LABELS.feedbackSave : COMPOSER_LABELS.post}
          </Button>
        </span>
      </div>
      <Text id={hintId} variant="meta" tone="muted">
        {feedback ? COMPOSER_LABELS.feedbackHint : COMPOSER_LABELS.postHint}
      </Text>
    </div>
  );
}
