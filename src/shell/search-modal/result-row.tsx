/**
 * DG-482: one row of the search modal (RS-38 build spec section 3). Two lines at most: the
 * title with its marks, the state word and, at the end, the folder path, the date and the
 * owner's avatar; then, for a match inside the text, the part and its snippet. Marks come from
 * the answer's ranges. The row is a cmdk item: the list owns the selection, the selected row
 * carries `data-selected`.
 */
import { MessageSquare, PanelTop } from "lucide-react";
import { CommandItem, CommandShortcut, cn } from "@elabs-ai/components-ui";
import type { CatalogEntry } from "../../catalog/catalog-entry";
import { LazyMark } from "../../catalog/icon-grid";
import { kindListIcon } from "../../managed/asset-kinds";
import type {
  CommentSearchHit,
  SearchHit,
  SearchReference,
} from "../../managed/guards";
import { PersonAvatar } from "../../managed/person-avatar";
import { shortcutText } from "../keymap";
import { SEARCH_LABELS } from "./labels";
import { HighlightedText } from "../search-evidence";
import {
  commentAuthorName,
  commentDateOf,
  commentPartOf,
  commentTitle,
  idEvidence,
  joinRanges,
  shortDate,
  dateOf,
  type DateField,
} from "./model";
import { commentPartIcon, partIcon, partWord } from "./part-icon";
import type { ModalRow } from "./types";
import { WithTooltip } from "../with-tooltip";

/** The sidebar's hit kinds (DG-111 step 6), kept for the browser checks. */
const HIT_KIND = (hit: SearchHit): string =>
  hit.kind === "catalog-entry" ? "catalog" : "document";

const ROW =
  "relative mx-1.5 grid min-h-9 grid-cols-[1rem_minmax(0,1fr)_auto] items-start gap-x-2.5 gap-y-1 rounded-sm px-3 py-2 text-body text-foreground-1 " +
  "transition-colors duration-fast motion-reduce:transition-none " +
  "data-[selected=true]:bg-surface-2 data-[selected=true]:text-foreground-1 " +
  "before:absolute before:inset-y-2 before:start-0 before:hidden before:w-0.5 before:rounded-full before:bg-primary data-[selected=true]:before:block";

/** The two sides of a row's first line, and the line under it. */
function StateWord({ state }: { state: SearchHit["state"] }) {
  if (state === "draft")
    return (
      <span className="shrink-0 text-meta font-medium text-warning-text">
        {SEARCH_LABELS.states.draft}
      </span>
    );
  if (state === "copy")
    return (
      <span className="shrink-0 text-meta font-medium text-muted-foreground">
        {SEARCH_LABELS.states.copy}
      </span>
    );
  return null;
}

function Owner({ owner }: { owner: SearchHit["owner"] }) {
  if (!owner) return null;
  return (
    <WithTooltip label={SEARCH_LABELS.ownerOf(owner.displayName)} side="top">
      <span className="inline-flex shrink-0" data-search-owner="">
        <PersonAvatar
          subjectId={owner.id}
          name={owner.displayName}
          className="size-[18px]"
        />
      </span>
    </WithTooltip>
  );
}

function Side({
  path,
  date,
  owner,
  tabbed,
  keepPath = false,
}: {
  path?: string;
  date?: string;
  owner?: SearchHit["owner"];
  /** DG-484: the asset has a tab (contract 4 section 6a). */
  tabbed?: boolean;
  /** DG-485: a part's owning asset stays at phone width (no preview shows there). */
  keepPath?: boolean;
}) {
  return (
    <span
      data-search-side=""
      className="col-start-3 row-start-1 flex max-w-[290px] min-w-0 items-center gap-1.5 text-meta max-[900px]:max-w-[150px]"
    >
      {path ? (
        <span
          data-search-path=""
          className={cn(
            "min-w-0 truncate text-muted-foreground",
            !keepPath && "max-[640px]:hidden",
          )}
        >
          {path}
        </span>
      ) : null}
      {date ? (
        <span className="shrink-0 text-foreground-3 tabular-nums">{date}</span>
      ) : null}
      {tabbed ? <TabMark /> : null}
      <Owner owner={owner} />
    </span>
  );
}

/** DG-484: the asset already has a tab (build spec section 3, "Open in a tab"). */
function TabMark() {
  return (
    <WithTooltip label={SEARCH_LABELS.tabMark} side="top">
      <span
        className="inline-flex size-[18px] shrink-0 items-center justify-center text-primary-text"
        data-search-tab-mark=""
        role="img"
      >
        <PanelTop aria-hidden="true" className="size-[14px]" />
      </span>
    </WithTooltip>
  );
}

/** Line two: the part and its snippet, "+n" when more parts match. */
function Evidence({ hit, part }: { hit: SearchHit; part: number }) {
  const shown = hit.parts?.[part];
  if (!shown || (hit.tier ?? 3) < 2) return null;
  const Icon = partIcon(shown.type);
  const more = (hit.parts?.length ?? 0) - 1 + (hit.more ?? 0);
  const id = idEvidence(shown);
  return (
    <span
      data-search-evidence=""
      className="col-start-2 col-end-4 flex min-w-0 items-center gap-1.5 text-caption"
    >
      <Icon
        aria-hidden="true"
        className="size-[13px] shrink-0 text-muted-foreground"
      />
      <span
        className="shrink-0 font-medium text-foreground-1"
        title={partWord(shown.type)}
      >
        <HighlightedText
          text={shown.label}
          ranges={joinRanges(shown.label, shown.labelRanges)}
          ink="mark"
        />
      </span>
      {id ? (
        <span
          data-search-part-id=""
          className="min-w-0 truncate border-s border-rule ps-2 font-mono text-muted-foreground"
        >
          {id}
        </span>
      ) : null}
      {shown.snippet ? (
        <span
          data-search-snippet=""
          className="min-w-0 truncate border-s border-rule ps-2 text-muted-foreground"
        >
          <HighlightedText
            text={shown.snippet.text}
            ranges={joinRanges(shown.snippet.text, shown.snippet.ranges)}
            ink="mark"
          />
        </span>
      ) : null}
      {more > 0 ? (
        <span className="shrink-0 text-meta font-medium text-foreground-3">
          {SEARCH_LABELS.more(more)}
        </span>
      ) : null}
    </span>
  );
}

function Missing({ words }: { words: readonly string[] | undefined }) {
  if (!words?.length) return null;
  return (
    <span
      data-search-missing=""
      className="col-start-2 col-end-4 flex min-w-0 flex-wrap items-center gap-x-1.5 text-meta text-foreground-3"
    >
      <span>{SEARCH_LABELS.missing}</span>
      {words.map((word) => (
        <s key={word}>{word}</s>
      ))}
    </span>
  );
}

export function HitRow({
  hit,
  part,
  path,
  onSelect,
  value,
  dateField = "updated",
  tabbed,
}: {
  /** DG-483: which date the row shows (the time chip's Updated or Created). */
  dateField?: DateField;
  hit: SearchHit;
  /** The part the line shows (the first, unless one was chosen in the preview). */
  part: number;
  /** The folder path as it is drawn. */
  path: string;
  value: string;
  onSelect: () => void;
  /** DG-484: the asset has a tab; the row carries the tab mark. */
  tabbed?: boolean;
}) {
  const Icon = kindListIcon(hit.kind);
  return (
    <CommandItem
      value={value}
      onSelect={onSelect}
      className={ROW}
      data-search-row="hit"
      data-search-hit={HIT_KIND(hit)}
      data-search-id={hit.id}
    >
      <Icon
        aria-hidden="true"
        className="mt-0.5 size-4 text-muted-foreground"
      />
      <span className="col-start-2 flex min-w-0 items-baseline gap-2 font-medium text-foreground">
        <span className="min-w-0 truncate" data-search-title="">
          <HighlightedText
            text={hit.title}
            ranges={joinRanges(hit.title, hit.titleRanges)}
            ink="mark"
            bold
          />
        </span>
        <StateWord state={hit.state} />
      </span>
      <Side
        path={path}
        date={
          dateOf(hit, dateField)
            ? shortDate(dateOf(hit, dateField)?.value as string)
            : undefined
        }
        owner={hit.owner}
        tabbed={tabbed}
      />
      <Evidence hit={hit} part={part} />
      <Missing words={hit.missing} />
    </CommandItem>
  );
}

/**
 * DG-486 (RS-38 contract 4 section 5, build spec section 3, state image 24): a found comment
 * thread. The author's avatar in the icon column; the title "<author> on <asset>" and the
 * thread's state as the state word; at the end the asset's folder path (as an asset row draws
 * it; none when the answer gives no folder), the date and the tab mark. Line two: the part
 * the thread is anchored to (its icon and label, or a fallback when it has no label) and, after
 * the hairline, the comment's snippet with the answer's marks. Line three only for stage `any`.
 */
export function CommentRow({
  comment,
  value,
  onSelect,
  dateField = "updated",
  tabbed,
  path,
}: {
  comment: CommentSearchHit;
  value: string;
  onSelect: () => void;
  /** The folder path of the thread's asset, as it is drawn; empty draws none. */
  path?: string;
  /** Which date the row shows (the time chip's Updated or Created). */
  dateField?: DateField;
  /** The thread's asset has a tab; the row carries the tab mark. */
  tabbed?: boolean;
}) {
  const author = commentAuthorName(comment);
  const part = commentPartOf(comment);
  const PartIcon = part?.type ? commentPartIcon(part.type) : MessageSquare;
  return (
    <CommandItem
      value={value}
      onSelect={onSelect}
      className={ROW}
      data-search-row="comment"
      data-search-hit="comment"
      data-search-thread-id={comment.threadId}
      data-search-document-id={comment.documentId}
    >
      {comment.author ? (
        <PersonAvatar
          subjectId={comment.author.id}
          name={author}
          className="mt-px -ms-px size-[18px]"
        />
      ) : (
        <MessageSquare
          aria-hidden="true"
          className="mt-0.5 size-4 text-muted-foreground"
        />
      )}
      <span className="col-start-2 flex min-w-0 items-baseline gap-2 font-medium text-foreground">
        <span className="min-w-0 truncate" data-search-title="">
          {commentTitle(comment)}
        </span>
        <span
          className="shrink-0 text-meta font-medium text-muted-foreground"
          data-search-thread-state={comment.status}
        >
          {comment.status === "resolved"
            ? SEARCH_LABELS.thread.resolved
            : SEARCH_LABELS.thread.open}
        </span>
      </span>
      <Side
        path={path}
        date={shortDate(commentDateOf(comment, dateField))}
        tabbed={tabbed}
      />
      <span
        data-search-evidence=""
        className="col-start-2 col-end-4 flex min-w-0 items-center gap-1.5 text-caption"
      >
        {part ? (
          <>
            <PartIcon
              aria-hidden="true"
              className="size-[13px] shrink-0 text-muted-foreground"
            />
            <span
              className="max-w-[45%] shrink-0 truncate font-medium text-foreground-1"
              data-search-comment-part={part.type ?? ""}
            >
              {part.label}
            </span>
          </>
        ) : null}
        <span
          data-search-snippet=""
          className={cn(
            "min-w-0 truncate text-muted-foreground",
            part && "border-s border-rule ps-2",
          )}
        >
          <HighlightedText
            text={comment.snippet}
            ranges={joinRanges(comment.snippet, comment.snippetRanges ?? [])}
            ink="mark"
          />
        </span>
      </span>
      <Missing words={comment.missing} />
    </CommandItem>
  );
}

export function LocalRow({
  row,
  path,
  value,
  onSelect,
  tabbed,
}: {
  row: Extract<ModalRow, { type: "recent" | "action" }>;
  path?: string;
  value: string;
  onSelect: () => void;
  /** DG-484: a recent asset that has a tab carries the tab mark. */
  tabbed?: boolean;
}) {
  if (row.type === "recent") {
    const Icon = kindListIcon(row.item.kind);
    return (
      <CommandItem
        value={value}
        onSelect={onSelect}
        className={ROW}
        data-search-row="recent"
        data-search-hit="document"
        data-search-id={row.item.id}
      >
        <Icon
          aria-hidden="true"
          className="mt-0.5 size-4 text-muted-foreground"
        />
        <span
          className="col-start-2 min-w-0 truncate font-medium text-foreground"
          data-search-title=""
        >
          {row.item.title}
        </span>
        <Side path={path} owner={row.item.owner} tabbed={tabbed} />
      </CommandItem>
    );
  }
  const Icon = row.action.icon;
  return (
    <CommandItem
      value={value}
      onSelect={onSelect}
      className={ROW}
      data-search-row="action"
    >
      <Icon
        aria-hidden="true"
        className="mt-0.5 size-4 text-muted-foreground"
      />
      <span
        className="col-start-2 min-w-0 truncate font-medium text-foreground"
        data-search-title=""
      >
        {row.action.title}
      </span>
      {row.action.shortcut ? (
        <CommandShortcut className="col-start-3 row-start-1">
          {shortcutText(row.action.shortcut)}
        </CommandShortcut>
      ) : null}
    </CommandItem>
  );
}

/**
 * DG-485 (contract 4 section 7, build spec section 3): an insert-mode row. A whole asset reads as
 * an asset row; a part row has the part's icon, its label, its type word and at the end the asset
 * it belongs to with the owner's avatar.
 */
export function ReferenceRow({
  item,
  path,
  value,
  onSelect,
  tabbed,
}: {
  item: SearchReference;
  /** The folder path of a whole asset, as it is drawn. */
  path: string;
  value: string;
  onSelect: () => void;
  tabbed?: boolean;
}) {
  const part = item.part;
  const Icon = part ? partIcon(part.type) : kindListIcon(item.kind);
  return (
    <CommandItem
      value={value}
      onSelect={onSelect}
      className={ROW}
      data-search-row="reference"
      data-search-id={item.id}
      data-search-part={part ? part.type : "asset"}
      data-search-part-id={part?.id ?? undefined}
    >
      <Icon
        aria-hidden="true"
        className="mt-0.5 size-4 text-muted-foreground"
      />
      <span className="col-start-2 flex min-w-0 items-baseline gap-2 font-medium text-foreground">
        <span className="min-w-0 truncate" data-search-title="">
          {part ? (
            <HighlightedText
              text={part.label}
              ranges={joinRanges(part.label, part.labelRanges)}
              ink="mark"
              bold
            />
          ) : (
            item.title
          )}
        </span>
        {part ? (
          <span
            className="shrink-0 text-meta font-normal text-muted-foreground"
            data-search-part-word=""
          >
            {partWord(part.type)}
          </span>
        ) : (
          <StateWord state={item.state} />
        )}
      </span>
      <Side
        path={part ? item.title : path}
        owner={item.owner}
        tabbed={tabbed}
        keepPath={part !== undefined}
      />
    </CommandItem>
  );
}

/**
 * DG-516 (contract 4 section 7): a catalog entry of the insert mode's local catalog source: its
 * mark (drawn once the row is near the screen), its name and, at the end, its catalog name.
 */
export function CatalogRow({
  entry,
  value,
  onSelect,
}: {
  entry: CatalogEntry;
  value: string;
  onSelect: () => void;
}) {
  return (
    <CommandItem
      value={value}
      onSelect={onSelect}
      className={ROW}
      data-search-row="catalog"
      data-search-id={`catalog/${entry.name}`}
    >
      <span className="mt-0.5 flex size-4 items-center justify-center">
        <LazyMark icon={entry.icon} size={16} />
      </span>
      <span
        className="col-start-2 min-w-0 truncate font-medium text-foreground"
        data-search-title=""
      >
        {entry.label}
      </span>
      <span className="col-start-3 row-start-1 min-w-0 max-w-[290px] truncate font-mono max-[900px]:max-w-[120px] text-meta text-muted-foreground">
        {entry.name}
      </span>
    </CommandItem>
  );
}
