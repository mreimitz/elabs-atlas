/**
 * DG-482: the preview of the selected row (RS-38 contract 4 section 6, build spec section 3):
 * the folder path, the title, one meta line, the tags, the cover through the shared
 * `AssetCoverById` (never a second renderer), the "Contents" outline and the action row. It
 * reads only what the answer holds and the cover's own route, 120 ms after the selection
 * settles; a newer selection unmounts the older cover, which cancels its read.
 */
import { useEffect, useRef, useState } from "react";
import {
  Braces,
  Folder,
  Link as LinkIcon,
  MessageSquare,
  PanelTop,
  Pencil,
} from "lucide-react";
import { Button, IconButton } from "@elabs-ai/components-ui";
import { AssetCoverById, AssetPlaceholder } from "../../home/asset-cover";
import { comments } from "../../comments/store";
import type { CommentEntry, CommentThreadView } from "../../comments/model";
import { assetKind } from "../../managed/asset-kinds";
import type {
  CommentSearchHit,
  SearchHit,
  SearchPart,
  SearchReference,
} from "../../managed/guards";
import { TagList } from "../../managed/item-tags";
import { ArchMark } from "../../nodes/arch-mark";
import { PersonButton } from "../../managed/person-card";
import { shortcutText } from "../keymap";
import { WithTooltip } from "../with-tooltip";
import { SEARCH_LABELS } from "./labels";
import { HighlightedText } from "../search-evidence";
import {
  canEdit,
  commentAuthorName,
  commentDateOf,
  commentPartOf,
  entryMarks,
  figureOf,
  idEvidence,
  joinRanges,
  outlineOf,
  referenceLine,
  shortDate,
  dateOf,
  type DateField,
  type Row,
} from "./model";
import { partIcon, partWord } from "./part-icon";
import type { ModalRow } from "./types";

/** The preview waits for a selection to settle before it loads anything (contract 4). */
export const PREVIEW_DELAY_MS = 120;

/** `value`, once it has stayed the same for `ms`. */
function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), ms);
    return () => window.clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

export interface PreviewActions {
  open: () => void;
  edit: () => void;
  showInFolder: () => void;
  /** Copy `text` to the clipboard; the label of the button flips to "Copied" for a moment. */
  copy: (text: string) => void;
  /**
   * DG-484 (contract 4 section 6a): add the asset's tab behind the modal; `tabbed` when the asset
   * already has one.
   */
  openTab?: { run: () => void; tabbed: boolean };
  /** DG-485: the insert mode's primary action (Insert, or Choose for a choose-only picker). */
  insert?: () => void;
}

function StateDot({ state }: { state: SearchHit["state"] }) {
  const word =
    state === "draft"
      ? SEARCH_LABELS.preview.draft
      : state === "copy"
        ? SEARCH_LABELS.preview.copy
        : SEARCH_LABELS.preview.published;
  const tone =
    state === "draft"
      ? "bg-warning-text"
      : state === "copy"
        ? "bg-foreground-3"
        : "bg-primary";
  return (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden="true" className={`size-1.5 rounded-full ${tone}`} />
      {word}
    </span>
  );
}

function Meta({
  hit,
  dateField = "updated",
}: {
  hit: SearchHit;
  dateField?: DateField;
}) {
  const date = dateOf(hit, dateField);
  const when = date?.value;
  return (
    <p
      data-search-preview-meta=""
      className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-meta text-muted-foreground"
    >
      <span>{assetKind(hit.kind).label}</span>
      {hit.state ? <StateDot state={hit.state} /> : null}
      {when ? (
        <span className="tabular-nums">
          {date?.field === "updated"
            ? SEARCH_LABELS.preview.updated(shortDate(when))
            : SEARCH_LABELS.preview.created(shortDate(when))}
        </span>
      ) : null}
      {hit.owner ? (
        <span className="inline-flex items-center gap-1.5">
          <span className="-m-1 inline-flex shrink-0">
            <PersonButton
              person={{
                subjectId: hit.owner.id,
                name: hit.owner.displayName,
              }}
              size="2xs"
              place="owner"
              line={SEARCH_LABELS.preview.ownerLine}
            />
          </span>
          {hit.owner.displayName}
        </span>
      ) : null}
    </p>
  );
}

/** The outline of the parts the answer shows; choosing one moves where Enter opens. */
function Outline({
  hit,
  part,
  onPart,
}: {
  hit: SearchHit;
  part: number;
  onPart: (index: number) => void;
}) {
  const { parts, hidden } = outlineOf(hit);
  if (parts.length === 0) return null;
  return (
    <section aria-labelledby="search-preview-contents" className="mt-3.5">
      <h3
        id="search-preview-contents"
        className="mb-1 text-eyebrow uppercase text-foreground-3"
      >
        {SEARCH_LABELS.preview.contentsMatch(parts.length)}
      </h3>
      <ul className="flex flex-col" data-search-outline="">
        {parts.map((entry, index) => {
          const Icon = partIcon(entry.type);
          const current = index === part;
          return (
            <li key={`${entry.id ?? "x"}:${index}`}>
              <button
                type="button"
                aria-current={current ? "true" : undefined}
                data-search-outline-part={index}
                onClick={() => onPart(index)}
                className={`relative flex min-h-[30px] w-full items-center gap-2 rounded-sm py-1.5 ps-3 pe-2 text-start text-body focus-ring hover:bg-surface-2 ${
                  current
                    ? "bg-surface-2 font-medium before:absolute before:inset-y-1.5 before:start-0 before:w-0.5 before:rounded-full before:bg-primary"
                    : ""
                }`}
              >
                <Icon
                  aria-hidden="true"
                  className="size-[13px] shrink-0 text-muted-foreground"
                />
                <span className="min-w-0 flex-1 truncate">
                  <HighlightedText
                    text={entry.label}
                    ranges={joinRanges(entry.label, entry.labelRanges)}
                    ink="mark"
                  />
                </span>
                <span
                  role="img"
                  aria-label={SEARCH_LABELS.preview.hasMatch}
                  className="size-1.5 shrink-0 rounded-full bg-highlight-active"
                />
              </button>
            </li>
          );
        })}
      </ul>
      {hidden > 0 ? (
        <p className="ps-3 pt-1 text-meta text-foreground-3">
          {SEARCH_LABELS.preview.more(hidden)}
        </p>
      ) : null}
    </section>
  );
}

/** The label of a copy button: the result of the last copy for a moment, else its name. */
function copyLabel(copied: string | null, what: string, name: string): string {
  if (copied === what) return SEARCH_LABELS.buttons.copied;
  if (copied === `failed-${what}`) return SEARCH_LABELS.buttons.copyFailed;
  return name;
}

function ActionRow({
  hit,
  actions,
  copied,
}: {
  hit: SearchHit | null;
  actions: PreviewActions;
  copied: string | null;
}) {
  const edit = SEARCH_LABELS.buttons.editTip(shortcutText(["Mod", "↵"]));
  const reference = hit ? referenceLine(hit) : null;
  return (
    <div
      data-search-preview-actions=""
      className="flex items-center gap-1 border-t border-rule px-5 py-3"
    >
      <WithTooltip label={SEARCH_LABELS.buttons.open} shortcut="↵" side="top">
        <Button size="sm" onClick={actions.open} data-search-open="">
          {SEARCH_LABELS.buttons.open}
        </Button>
      </WithTooltip>
      {actions.openTab ? (
        <WithTooltip
          label={
            actions.openTab.tabbed
              ? SEARCH_LABELS.openTab.alreadyTip
              : SEARCH_LABELS.openTab.tip
          }
          shortcut={shortcutText(["Shift", "↵"])}
          side="top"
        >
          <Button
            size="sm"
            variant="outline"
            className="ms-2.5"
            onClick={actions.openTab.run}
            data-search-open-tab=""
          >
            {SEARCH_LABELS.openTab.button}
          </Button>
        </WithTooltip>
      ) : null}
      {hit && canEdit(hit) ? (
        <IconButton
          icon={<Pencil aria-hidden="true" />}
          label={edit}
          size="icon-sm"
          className="ms-2.5"
          onClick={actions.edit}
        />
      ) : null}
      {hit ? (
        <IconButton
          icon={<LinkIcon aria-hidden="true" />}
          label={copyLabel(copied, "link", SEARCH_LABELS.buttons.copyLink)}
          size="icon-sm"
          onClick={() => actions.copy("link")}
        />
      ) : null}
      {reference ? (
        <IconButton
          icon={<Braces aria-hidden="true" />}
          label={copyLabel(
            copied,
            "reference",
            SEARCH_LABELS.buttons.copyReference,
          )}
          size="icon-sm"
          onClick={() => actions.copy("reference")}
        />
      ) : null}
      {hit && hit.folderId ? (
        <IconButton
          icon={<Folder aria-hidden="true" />}
          label={SEARCH_LABELS.buttons.showInFolder}
          size="icon-sm"
          onClick={actions.showInFolder}
        />
      ) : null}
    </div>
  );
}

/**
 * DG-485 (contract 4 section 6 and 7): the insert mode's action row: the primary button "Insert"
 * (a choose-only picker's "Choose"), one icon button "Open tab" (the modal and the target stay),
 * and "Used in N places" at the end.
 */
function InsertActionRow({
  item,
  line,
  choose,
  actions,
}: {
  item: SearchReference;
  line: string | null;
  choose: boolean;
  actions: PreviewActions;
}) {
  const label = choose
    ? SEARCH_LABELS.insert.choose
    : SEARCH_LABELS.insert.insert;
  return (
    <div
      data-search-preview-actions="insert"
      className="flex items-center gap-1 border-t border-rule px-5 py-3"
    >
      <WithTooltip label={label} shortcut="↵" side="top">
        <Button
          size="sm"
          onClick={actions.insert}
          disabled={!choose && line === null}
          data-search-insert=""
        >
          {label}
        </Button>
      </WithTooltip>
      {actions.openTab ? (
        <IconButton
          icon={<PanelTop aria-hidden="true" />}
          label={
            actions.openTab.tabbed
              ? SEARCH_LABELS.openTab.alreadyTip
              : SEARCH_LABELS.openTab.tip
          }
          size="icon-sm"
          className="ms-2.5"
          onClick={actions.openTab.run}
          data-search-open-tab=""
        />
      ) : null}
      <span
        className="ms-auto text-meta text-muted-foreground tabular-nums"
        data-search-used-in={item.usedIn}
      >
        {SEARCH_LABELS.insert.usedIn(item.usedIn)}
      </span>
    </div>
  );
}

/** DG-485: "Writes this line": the directive Insert writes, in the code face. */
function WritesLine({ line }: { line: string | null }) {
  return (
    <section aria-labelledby="search-preview-writes" className="mt-3.5">
      <h3
        id="search-preview-writes"
        className="mb-1 text-eyebrow uppercase text-foreground-3"
      >
        {SEARCH_LABELS.insert.writes}
      </h3>
      {line ? (
        <code
          data-search-writes=""
          className="block break-all rounded-sm bg-surface-muted px-3.5 py-3 font-mono text-[12.5px] leading-5 text-foreground-1"
        >
          {line}
        </code>
      ) : (
        <p
          data-search-writes-none=""
          className="text-meta text-muted-foreground"
        >
          {SEARCH_LABELS.insert.noLine}
        </p>
      )}
    </section>
  );
}

/**
 * The matched part as a sheet (state image 03): its kind word, its heading and the text that
 * matched, both with the answer's marks, over the quiet lines of the rest of the sheet. Nothing
 * is outlined: state image 03 draws the heading plain; the matched element of a drawing is the
 * drawing's own outline (spec: "the drawing with the matched element outlined"), not this sheet.
 */
function PartSheet({ part }: { part: SearchPart }) {
  const Icon = partIcon(part.type);
  const id = idEvidence(part);
  const heading = (
    <HighlightedText
      text={part.label}
      ranges={joinRanges(part.label, part.labelRanges)}
      ink="mark"
    />
  );
  return (
    <div
      data-search-sheet=""
      data-search-sheet-type={part.type}
      className="rounded-sm border bg-card p-4"
    >
      <p className="flex items-center gap-1.5 text-eyebrow uppercase text-foreground-3">
        <Icon aria-hidden="true" className="size-[13px] shrink-0" />
        {partWord(part.type)}
      </p>
      <p
        data-search-sheet-heading=""
        className="mt-1.5 break-words text-subtitle font-semibold text-foreground"
      >
        {heading}
      </p>
      {id ? (
        <p
          data-search-sheet-id=""
          className="mt-1 break-all font-mono text-meta text-foreground-3"
        >
          {id}
        </p>
      ) : null}
      {part.snippet ? (
        <p
          data-search-sheet-text=""
          className="mt-2 break-words text-body text-foreground-1"
        >
          <HighlightedText
            text={part.snippet.text}
            ranges={joinRanges(part.snippet.text, part.snippet.ranges)}
            ink="mark"
          />
        </p>
      ) : null}
      <div aria-hidden="true" className="mt-3 flex flex-col gap-1.5">
        <span className="h-1.5 w-full rounded-full bg-surface-muted" />
        <span className="h-1.5 w-11/12 rounded-full bg-surface-muted" />
        <span className="h-1.5 w-3/5 rounded-full bg-surface-muted" />
      </div>
    </div>
  );
}

/**
 * A story's matched slide: the story cover's own path (`AssetCoverById`) at the slide the part
 * names, the sheet's text beneath.
 */
function SlideFigure({
  hit,
  part,
}: {
  hit: Pick<SearchHit, "id" | "kind">;
  part: SearchPart;
}) {
  return (
    <div className="flex flex-col gap-2.5" data-search-slide="">
      <div className="overflow-hidden rounded-sm border bg-card">
        <AssetCoverById
          id={hit.id}
          kind={hit.kind}
          sceneKey={part.id ?? null}
        />
      </div>
      <PartSheet part={part} />
    </div>
  );
}

/**
 * DG-486 (contract 4 section 6, build spec "comment thread"): the matching entry as the answer
 * holds it: the author's avatar and name, the entry's time, and its snippet with the answer's
 * marks. `ThreadPreview` shows it until the whole thread has loaded, and keeps it when the read
 * fails or is refused.
 */
function CommentPreview({
  comment,
  dateField,
}: {
  comment: CommentSearchHit;
  dateField?: DateField;
}) {
  const name = commentAuthorName(comment);
  return (
    <div className="rounded-sm border bg-card p-3.5" data-search-thread="">
      <p className="flex items-center gap-2 text-body">
        {comment.author ? (
          <span className="-m-0.5 inline-flex shrink-0">
            <PersonButton
              person={{ subjectId: comment.author.id, name }}
              size="xs"
              place="comment"
              line={SEARCH_LABELS.preview.wrote(shortDate(comment.createdAt))}
            />
          </span>
        ) : (
          <MessageSquare
            aria-hidden="true"
            className="size-4 text-muted-foreground"
          />
        )}
        <span className="font-semibold text-foreground">{name}</span>
        <span className="text-meta text-foreground-3 tabular-nums">
          {shortDate(commentDateOf(comment, dateField))}
        </span>
      </p>
      <p
        className="mt-2 break-words text-body text-foreground-1"
        data-search-thread-text=""
      >
        <HighlightedText
          text={comment.snippet}
          ranges={joinRanges(comment.snippet, comment.snippetRanges ?? [])}
          ink="mark"
        />
      </p>
    </div>
  );
}

/**
 * DG-486 (contract 4 section 5, "a comment shows the thread"): the found thread, read through
 * the Comments panel's own route (`GET /api/v1/comments/<id>`, the same read permission) once
 * the selection has settled; a newer selection aborts the older read. `null` while it loads;
 * `failed` when the read was refused or failed, and the preview keeps the matched entry alone.
 */
function useCommentThread(
  threadId: string | null,
  ready: boolean,
): { view: CommentThreadView | null; failed: boolean } | null {
  const [load, setLoad] = useState<{
    threadId: string;
    view: CommentThreadView | null;
    failed: boolean;
  } | null>(null);
  useEffect(() => {
    if (!ready || threadId === null) return;
    const abort = new AbortController();
    comments
      .client()
      .get(threadId, abort.signal)
      .then(
        (view) => {
          if (!abort.signal.aborted) setLoad({ threadId, view, failed: false });
        },
        () => {
          if (!abort.signal.aborted)
            setLoad({ threadId, view: null, failed: true });
        },
      );
    return () => abort.abort();
  }, [ready, threadId]);
  return load !== null && load.threadId === threadId ? load : null;
}

/** One entry of the thread in the preview; the matched one carries the answer's marks. */
function ThreadEntry({
  entry,
  comment,
}: {
  entry: CommentEntry;
  comment: CommentSearchHit;
}) {
  const matched = entry.id === comment.entryId;
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    // Inside the preview's own scroll box: the matched entry comes into view.
    if (matched) ref.current?.scrollIntoView({ block: "nearest" });
  }, [matched]);
  const name = entry.author?.displayName || SEARCH_LABELS.commentAuthorUnknown;
  return (
    <li
      ref={ref}
      className="py-3 first:pt-0 last:pb-0"
      data-search-thread-entry={entry.id}
      data-search-thread-match={matched ? "" : undefined}
    >
      <p className="flex items-center gap-2 text-body">
        {entry.author ? (
          <span className="-m-0.5 inline-flex shrink-0">
            <PersonButton
              person={{ subjectId: entry.authorId, name }}
              size="xs"
              place="comment"
              line={SEARCH_LABELS.preview.wrote(shortDate(entry.createdAt))}
            />
          </span>
        ) : (
          <MessageSquare
            aria-hidden="true"
            className="size-4 text-muted-foreground"
          />
        )}
        <span className="font-semibold text-foreground">{name}</span>
        <span className="text-meta text-foreground-3 tabular-nums">
          {shortDate(entry.editedAt ?? entry.createdAt)}
        </span>
      </p>
      <p
        className="mt-2 break-words whitespace-pre-wrap text-body text-foreground-1"
        data-search-thread-text={matched ? "" : undefined}
      >
        {matched ? (
          <HighlightedText
            text={entry.body}
            ranges={entryMarks(
              entry.body,
              comment.snippet,
              comment.snippetRanges ?? [],
            )}
            ink="mark"
          />
        ) : (
          entry.body
        )}
      </p>
    </li>
  );
}

/**
 * DG-486: the whole thread, its entries in order with hairlines between them (deleted entries
 * left out), the matched entry marked and scrolled into view. Until the thread has loaded, or
 * when its read failed, or when it no longer holds the matched entry, the matched entry alone
 * as the answer holds it (`CommentPreview`).
 */
function ThreadPreview({
  comment,
  ready,
  dateField,
}: {
  comment: CommentSearchHit;
  ready: boolean;
  dateField?: DateField;
}) {
  const load = useCommentThread(comment.threadId, ready);
  const entries =
    load?.view?.entries.filter((entry) => entry.deletedAt === null) ?? [];
  if (!entries.some((entry) => entry.id === comment.entryId))
    return <CommentPreview comment={comment} dateField={dateField} />;
  return (
    <div
      className="rounded-sm border bg-card p-3.5"
      data-search-thread=""
      data-search-thread-loaded=""
    >
      <ol className="divide-y">
        {entries.map((entry) => (
          <ThreadEntry key={entry.id} entry={entry} comment={comment} />
        ))}
      </ol>
    </div>
  );
}

/** DG-486: where a found thread sits, for the preview's path line: "<asset> · <part>". */
function commentPlace(comment: CommentSearchHit): string {
  const part = commentPartOf(comment);
  return part
    ? `${comment.documentTitle} · ${part.label}`
    : comment.documentTitle;
}

/** What the preview needs of the selected row, whatever its kind. */
export interface PreviewTarget {
  row: ModalRow | undefined;
  /** The part the outline has chosen. */
  part: number;
  onPart: (index: number) => void;
  /** The folder path of the row, as the list draws it. */
  path: string;
  actions: PreviewActions;
  copied: string | null;
}

export function ResultPreview({
  row,
  part,
  onPart,
  path,
  actions,
  copied,
  dateField,
  chosenTags,
  onTag,
}: PreviewTarget & {
  /** DG-483: which date the preview shows. */
  dateField?: DateField;
  /** DG-483: the tags chosen in the Tags chip; the preview's tags are toggles for them. */
  chosenTags?: readonly string[];
  onTag?: (tag: string) => void;
}) {
  const key = row?.key ?? "";
  const settled = useSettled(key, PREVIEW_DELAY_MS);
  const ready = settled === key;
  const hit: SearchHit | null = row?.type === "hit" ? row.hit : null;
  const recent = row?.type === "recent" ? row.item : null;
  const comment = row?.type === "comment" ? row.comment : null;
  // DG-516: a catalog entry of the local catalog source: its mark, its words and Choose.
  const entry = row?.type === "catalog" ? row.entry : null;
  if (entry)
    return (
      <aside
        aria-label={SEARCH_LABELS.preview.label}
        data-slot="search-preview"
        className="hidden min-h-0 min-w-0 flex-col border-s border-rule min-[901px]:flex"
      >
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-4 pb-3">
          <p className="flex min-w-0 items-center gap-1.5 text-meta text-muted-foreground">
            <Folder aria-hidden="true" className="size-[13px] shrink-0" />
            <span className="truncate" data-search-preview-path="">
              {path}
            </span>
          </p>
          <h2
            className="mt-1.5 line-clamp-2 break-words text-title font-semibold text-foreground"
            data-search-preview-title=""
          >
            {entry.label}
          </h2>
          <p
            data-search-preview-meta=""
            className="mt-2 truncate font-mono text-meta text-muted-foreground"
          >
            {entry.name}
          </p>
          <div
            className="mt-3.5 flex aspect-video items-center justify-center rounded-sm border bg-card"
            data-search-figure=""
          >
            {ready ? <ArchMark icon={entry.icon} size={64} /> : null}
          </div>
          {entry.description ? (
            <p className="mt-3 line-clamp-4 text-body text-muted-foreground">
              {entry.description}
            </p>
          ) : null}
        </div>
        <div
          data-search-preview-actions="catalog"
          className="flex items-center gap-1 border-t border-rule px-5 py-3"
        >
          <WithTooltip
            label={SEARCH_LABELS.insert.choose}
            shortcut="↵"
            side="top"
          >
            <Button size="sm" onClick={actions.insert} data-search-insert="">
              {SEARCH_LABELS.insert.choose}
            </Button>
          </WithTooltip>
        </div>
      </aside>
    );
  // DG-485: an insert-mode row.
  const reference = row?.type === "reference" ? row : null;
  if (reference)
    return (
      <aside
        aria-label={SEARCH_LABELS.preview.label}
        data-slot="search-preview"
        className="hidden min-h-0 min-w-0 flex-col border-s border-rule min-[901px]:flex"
      >
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-4 pb-3">
          <p className="flex min-w-0 items-center gap-1.5 text-meta text-muted-foreground">
            <Folder aria-hidden="true" className="size-[13px] shrink-0" />
            <span className="truncate" data-search-preview-path="">
              {path}
            </span>
          </p>
          <h2
            className="mt-1.5 line-clamp-2 break-words text-title font-semibold text-foreground"
            data-search-preview-title=""
          >
            {reference.item.title}
          </h2>
          <p
            data-search-preview-meta=""
            className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-meta text-muted-foreground"
          >
            <span>{assetKind(reference.item.kind).label}</span>
            <StateDot state={reference.item.state} />
          </p>
          <div className="mt-3.5" data-search-figure="">
            {ready && reference.item.part ? (
              figureOf(reference.item.kind, reference.item.part) === "slide" ? (
                <SlideFigure
                  hit={{ id: reference.item.id, kind: reference.item.kind }}
                  part={reference.item.part}
                />
              ) : (
                <PartSheet part={reference.item.part} />
              )
            ) : ready ? (
              <div className="overflow-hidden rounded-sm border bg-card">
                <AssetCoverById
                  id={reference.item.id}
                  kind={reference.item.kind}
                />
              </div>
            ) : (
              <div
                className="aspect-video rounded-sm border bg-surface-muted"
                aria-hidden="true"
              />
            )}
          </div>
          {reference.choose ? null : <WritesLine line={reference.line} />}
        </div>
        <InsertActionRow
          item={reference.item}
          line={reference.line}
          choose={reference.choose === true}
          actions={actions}
        />
      </aside>
    );
  // A match inside the text (tier 2 and above) shows its part; a title hit keeps the cover.
  const sheetPart: SearchPart | null =
    hit && (hit.tier ?? 0) >= 2
      ? (hit.parts?.[part] ?? hit.parts?.[0] ?? null)
      : null;
  return (
    <aside
      aria-label={SEARCH_LABELS.preview.label}
      data-slot="search-preview"
      className="hidden min-h-0 min-w-0 flex-col border-s border-rule min-[901px]:flex"
    >
      {hit || recent || comment ? (
        <>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-4 pb-3">
            <p className="flex min-w-0 items-center gap-1.5 text-meta text-muted-foreground">
              <Folder aria-hidden="true" className="size-[13px] shrink-0" />
              <span className="truncate" data-search-preview-path="">
                {comment ? commentPlace(comment) : path}
              </span>
            </p>
            <h2
              className="mt-1.5 line-clamp-2 break-words text-title font-semibold text-foreground"
              data-search-preview-title=""
            >
              {hit?.title ?? recent?.title ?? SEARCH_LABELS.preview.thread}
            </h2>
            {hit ? <Meta hit={hit} dateField={dateField} /> : null}
            {hit?.tags?.length ? (
              <TagList
                tags={hit.tags}
                max={12}
                className="mt-2.5 gap-1.5"
                pressed={chosenTags}
                onToggle={onTag}
                toggleTip={(on) =>
                  on
                    ? SEARCH_LABELS.tags.removeTip
                    : SEARCH_LABELS.tags.filterTip
                }
              />
            ) : null}
            <div className="mt-3.5" data-search-figure="">
              {comment ? (
                <ThreadPreview
                  comment={comment}
                  ready={ready}
                  dateField={dateField}
                />
              ) : ready && hit && sheetPart ? (
                figureOf(hit.kind, sheetPart) === "slide" ? (
                  <SlideFigure hit={hit} part={sheetPart} />
                ) : (
                  <PartSheet part={sheetPart} />
                )
              ) : ready && (hit ?? recent) ? (
                <div className="overflow-hidden rounded-sm border bg-card">
                  {(hit?.kind ?? recent?.kind) === "catalog-entry" ? (
                    <AssetPlaceholder kind="catalog-entry" />
                  ) : (
                    <AssetCoverById
                      id={(hit?.id ?? recent?.id) as string}
                      kind={(hit?.kind ?? recent?.kind) as SearchHit["kind"]}
                    />
                  )}
                </div>
              ) : (
                <div
                  className="aspect-video rounded-sm border bg-surface-muted"
                  aria-hidden="true"
                />
              )}
            </div>
            {hit ? <Outline hit={hit} part={part} onPart={onPart} /> : null}
          </div>
          <ActionRow hit={hit} actions={actions} copied={copied} />
        </>
      ) : null}
    </aside>
  );
}

export type { Row };
