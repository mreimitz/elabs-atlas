/**
 * DG-483 (RS-38 build spec, "Tags menu"): the Tags chip. A `Popover` with a find field, the
 * answer's tags with their counts (`tagCounts`), and a foot. Choosing a row keeps the menu open;
 * several tags mean every one of them; the chip shows the first tag and "+n". Enter in the find
 * field toggles the first tag listed. The counts are the server's: each is the result count
 * after adding that tag.
 */
import { useRef, useState, type KeyboardEvent } from "react";
import { Check, ChevronDown, Search, Tag } from "lucide-react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@elabs-ai/components-ui";
import { SEARCH_LABELS } from "./labels";
import { tagRowsOf } from "./model";
import { CHIP, keepKeys } from "./scope-chip";

const ROW =
  "flex h-8 w-full items-center gap-2 rounded-sm px-2 text-start text-caption text-foreground-1 hover:bg-surface-2 focus-visible:bg-surface-2 focus-ring";

export function TagsChip({
  tags,
  tagCounts,
  onToggle,
  onClear,
  onClosed,
}: {
  /** The tags chosen, as spelled. */
  tags: readonly string[];
  tagCounts: readonly { tag: string; count: number }[] | undefined;
  onToggle: (tag: string) => void;
  onClear: () => void;
  /** The menu closed: the question's field takes focus back. */
  onClosed?: () => void;
}) {
  const [find, setFind] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const rows = tagRowsOf(tags, tagCounts, find);
  const set = tags.length > 0;
  const step = (event: KeyboardEvent<HTMLElement>) => {
    const buttons = [
      ...(list.current?.querySelectorAll<HTMLButtonElement>("button") ?? []),
    ];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next =
      event.key === "ArrowDown"
        ? buttons[at + 1]
        : event.key === "ArrowUp" && at > 0
          ? buttons[at - 1]
          : undefined;
    if (next) {
      event.preventDefault();
      next.focus();
    } else if (event.key === "ArrowUp" && at === 0) {
      event.preventDefault();
      (
        list.current?.parentElement?.querySelector("input") as HTMLElement
      )?.focus();
    }
  };
  return (
    <Popover onOpenChange={(open) => open && setFind("")}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-search-tags=""
          data-set={set ? "" : undefined}
          aria-label={
            set
              ? SEARCH_LABELS.tags.chip(tags.join(", "))
              : SEARCH_LABELS.tags.label
          }
          className={CHIP}
        >
          <Tag aria-hidden="true" className="size-3.5" />
          {set ? (
            <span className="max-w-24 truncate font-semibold text-primary-text">
              {tags[0]}
              {tags.length > 1
                ? ` ${SEARCH_LABELS.tags.more(tags.length - 1)}`
                : ""}
            </span>
          ) : (
            <span>{SEARCH_LABELS.tags.label}</span>
          )}
          <ChevronDown aria-hidden="true" className="size-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={4}
        data-search-tags-menu=""
        className="w-[264px] gap-0 overflow-hidden p-0"
        onKeyDown={keepKeys}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onClosed?.();
        }}
      >
        <label className="flex h-9 items-center gap-2 border-b border-rule px-3 text-muted-foreground">
          <Search aria-hidden="true" className="size-3.5 shrink-0" />
          <input
            type="text"
            value={find}
            autoComplete="off"
            spellCheck={false}
            placeholder={SEARCH_LABELS.tags.find}
            aria-label={SEARCH_LABELS.tags.find}
            data-search-tag-find=""
            className="min-w-0 flex-1 bg-transparent text-caption text-foreground-1 outline-none placeholder:text-foreground-3"
            onChange={(event) => setFind(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                if (rows[0]) onToggle(rows[0].tag);
              } else if (event.key === "ArrowDown") {
                event.preventDefault();
                list.current?.querySelector("button")?.focus();
              }
            }}
          />
        </label>
        <div
          ref={list}
          role="group"
          aria-label={SEARCH_LABELS.tags.label}
          onKeyDown={step}
          className="max-h-[264px] overflow-y-auto p-1 pb-0"
        >
          {rows.length ? (
            rows.map((row) => (
              <button
                key={row.tag.toLowerCase()}
                type="button"
                aria-pressed={row.on}
                data-search-tag={row.tag}
                className={ROW}
                onClick={() => onToggle(row.tag)}
              >
                <span className="min-w-0 flex-1 truncate">{row.tag}</span>
                {row.count !== null ? (
                  <span className="text-meta font-medium tabular-nums text-foreground-3">
                    {row.count}
                  </span>
                ) : null}
                <Check
                  aria-hidden="true"
                  className={`size-3.5 shrink-0 text-primary-text ${row.on ? "" : "invisible"}`}
                />
              </button>
            ))
          ) : (
            <p className="px-2 py-3 text-caption text-muted-foreground">
              {find.trim()
                ? SEARCH_LABELS.tags.noMatch
                : SEARCH_LABELS.tags.none}
            </p>
          )}
        </div>
        <div className="flex items-center justify-between border-t border-rule px-3 pb-0.5 pt-1.5 text-meta text-foreground-3">
          <span>
            {tags.length
              ? SEARCH_LABELS.tags.chosen(tags.length)
              : SEARCH_LABELS.tags.counts}
          </span>
          {set ? (
            <button
              type="button"
              data-search-tags-clear=""
              className="text-link underline-offset-2 hover:underline focus-ring"
              onClick={onClear}
            >
              {SEARCH_LABELS.tags.clear}
            </button>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}
