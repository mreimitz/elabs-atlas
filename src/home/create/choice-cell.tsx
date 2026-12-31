/**
 * DG-580: one choice of the title block: its label, the value, and a menu. Moving through the menu
 * with the pointer or the arrows shows each option in the picture (`onPeek`); leaving it without
 * choosing brings the old one back. A choice with one option is plain text.
 */
import { useId, useRef, useState, type KeyboardEvent } from "react";
import { Check, ChevronDown, Search } from "lucide-react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
  cn,
} from "@elabs-ai/components-ui";
import { isComposingKey } from "./keys";
import { CREATE_LABELS } from "./labels";

export interface Choice {
  id: string;
  label: string;
  group?: string;
  /** A word beside the label, such as which design is the organization's default. */
  mark?: string;
  /** What choosing it means, under the label. */
  line?: string;
  /** Listed but not choosable; `line` says why. */
  disabled?: boolean;
}

/** The title block's cells, named for the walks and for moving the focus to one. */
export type CellName =
  | "start"
  | "description"
  | "design"
  | "slides"
  | "data"
  | "arrangement"
  | "rows"
  | "tables";

/** A menu with more options than this has a search field. */
const MANY = 10;

/**
 * The box every cell of the title block's second row stands in. It takes its height from the row:
 * a higher one would let focusing a cell scroll the sheet.
 */
export const CELL =
  "flex min-w-0 flex-1 flex-col justify-center border-border px-3 py-1.5 text-start not-first:border-s";
export const CELL_LABEL = "block text-xs leading-4 text-muted-foreground";
const CELL_VALUE =
  "flex min-w-0 items-center justify-between gap-1.5 text-sm leading-5";

export function ChoiceCell({
  cell,
  label,
  value,
  current,
  choices,
  chosen,
  state,
  disabled,
  onChoose,
  onPeek,
  onRetry,
}: {
  cell: CellName;
  label: string;
  /** What the cell reads: the chosen option's label, or what there is to do. */
  value: string;
  /** The chosen option; null when none is chosen yet. */
  current: string | null;
  choices: readonly Choice[];
  /** Any number of the choices may be on: choosing turns one on or off, and the menu stays. */
  chosen?: readonly string[];
  state?: "loading" | "failed";
  disabled?: boolean;
  onChoose: (id: string) => void;
  onPeek: (id: string | null) => void;
  onRetry?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const opened = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const settled =
    choices.length === 0 ||
    (choices.length === 1 && current === choices[0]!.id);
  if (state || settled)
    return (
      <div data-slot="create-cell" data-cell={cell} className={CELL}>
        <span className={CELL_LABEL}>{label}</span>
        <span className={CELL_VALUE}>
          <span className="truncate">
            {state === "loading"
              ? CREATE_LABELS.loading
              : state === "failed"
                ? CREATE_LABELS.notLoaded
                : value}
          </span>
          {state === "failed" && onRetry ? (
            <button
              type="button"
              disabled={disabled}
              onClick={onRetry}
              className="relative shrink-0 cursor-pointer rounded-sm text-sm font-medium underline underline-offset-2 focus-ring after:absolute after:-inset-3"
            >
              {CREATE_LABELS.retry}
            </button>
          ) : null}
        </span>
      </div>
    );

  const close = () => {
    // Once only: a late report of focus leaving the menu must not call the focus back from what
    // the choice brought up.
    if (!opened.current) return;
    opened.current = false;
    setOpen(false);
    onPeek(null);
    trigger.current?.focus({ preventScroll: true });
  };
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (!next) return close();
        opened.current = true;
        setOpen(true);
      }}
    >
      <PopoverTrigger asChild>
        <button
          ref={trigger}
          type="button"
          aria-haspopup="listbox"
          disabled={disabled}
          data-slot="create-cell"
          data-cell={cell}
          className={cn(
            CELL,
            "focus-ring-inset cursor-pointer transition-colors duration-fast ease-standard hover:bg-muted disabled:cursor-default disabled:hover:bg-transparent data-[state=open]:bg-muted motion-reduce:transition-none",
          )}
        >
          <span className={CELL_LABEL}>{label}</span>
          <span className={cn(CELL_VALUE, "w-full")}>
            <span className="truncate">{value}</span>
            <ChevronDown
              aria-hidden="true"
              className="size-4 shrink-0 text-muted-foreground"
            />
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        // The focus is already back on the cell, or on what the choice asks for next.
        onCloseAutoFocus={(event) => event.preventDefault()}
        className="w-(--radix-popover-trigger-width) min-w-56 p-1"
      >
        <Menu
          label={label}
          choices={choices}
          current={current}
          chosen={chosen}
          onPeek={chosen ? undefined : onPeek}
          onChoose={(id) => {
            onChoose(id);
            if (!chosen) close();
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

/** Where a key leads in a list of `count` from `at`; null for a key that does not move. */
function moved(key: string, at: number, count: number): number | null {
  if (count === 0) return null;
  switch (key) {
    case "ArrowDown":
      return (at + 1) % count;
    case "ArrowUp":
      return at <= 0 ? count - 1 : at - 1;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}

function Menu({
  label,
  choices,
  current,
  chosen,
  onPeek,
  onChoose,
}: {
  label: string;
  choices: readonly Choice[];
  current: string | null;
  chosen?: readonly string[];
  onPeek?: (id: string | null) => void;
  onChoose: (id: string) => void;
}) {
  const id = useId();
  const isOn = (choice: Choice) =>
    chosen ? chosen.includes(choice.id) : choice.id === current;
  const searches = choices.length > MANY;
  const [query, setQuery] = useState("");
  const [at, setAt] = useState<string | null>(current);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const listed = choices.filter((choice) =>
    words.every((word) => choice.label.toLowerCase().includes(word)),
  );
  // After a search the first match stands ready, as Enter would choose it.
  const index = Math.max(
    listed.findIndex((choice) => choice.id === at),
    words.length > 0 ? 0 : -1,
  );
  const optionId = (choice: Choice) => `${id}-${choices.indexOf(choice)}`;
  const go = (choice: Choice) => {
    setAt(choice.id);
    // DG-557: a disabled option has no picture of its own, so no other option's stays up.
    if (choice.id !== at) onPeek?.(choice.disabled ? null : choice.id);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (isComposingKey(event.nativeEvent)) return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const typing = searches && (event.key === "Home" || event.key === "End");
    const to = typing ? null : moved(event.key, index, listed.length);
    if (to !== null) {
      event.preventDefault();
      go(listed[to]!);
      document
        .getElementById(optionId(listed[to]!))
        ?.scrollIntoView?.({ block: "nearest" });
      return;
    }
    if (event.key === "Enter" || (event.key === " " && !searches)) {
      event.preventDefault();
      if (listed[index] && !listed[index].disabled) onChoose(listed[index].id);
      return;
    }
    // Without a search field a letter goes to the next option that starts with it.
    if (searches || event.key.length !== 1) return;
    const letter = event.key.toLowerCase();
    const next = [
      ...listed.slice(index + 1),
      ...listed.slice(0, index + 1),
    ].find((choice) => choice.label.toLowerCase().startsWith(letter));
    if (next) go(next);
  };
  const active = listed[index] ? optionId(listed[index]) : undefined;
  return (
    <>
      {searches ? (
        <label className="mb-1 flex h-9 items-center gap-2 border-b border-border px-2 max-[860px]:h-11">
          <Search
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground"
          />
          <input
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-autocomplete="list"
            aria-controls={`${id}-list`}
            aria-activedescendant={active}
            aria-label={CREATE_LABELS.searchMenu(label)}
            placeholder={CREATE_LABELS.searchMenu(label)}
            autoComplete="off"
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            onKeyDown={onKeyDown}
            className="h-full min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground max-[860px]:text-base"
          />
        </label>
      ) : null}
      <div
        id={`${id}-list`}
        role="listbox"
        aria-label={label}
        aria-multiselectable={chosen ? true : undefined}
        tabIndex={searches ? -1 : 0}
        aria-activedescendant={searches ? undefined : active}
        onKeyDown={searches ? undefined : onKeyDown}
        className="max-h-[min(20rem,calc(var(--radix-popover-content-available-height)-3.5rem))] overflow-y-auto overscroll-contain outline-none"
      >
        {listed.map((choice, i) => (
          <div key={choice.id} role="presentation">
            {choice.group && choice.group !== listed[i - 1]?.group ? (
              <div
                role="presentation"
                className="px-2 pt-2.5 pb-1 text-xs leading-4 text-muted-foreground"
              >
                {choice.group}
              </div>
            ) : null}
            <div
              id={optionId(choice)}
              role="option"
              aria-selected={isOn(choice)}
              aria-disabled={choice.disabled || undefined}
              data-at={i === index || undefined}
              onPointerMove={(event) => {
                // A finger that scrolls the list is not looking at an option.
                if (event.pointerType !== "touch" && choice.id !== at)
                  go(choice);
              }}
              onClick={() => {
                if (!choice.disabled) onChoose(choice.id);
              }}
              className="flex cursor-pointer items-start gap-2 rounded-sm px-2 py-1.5 text-sm leading-5 data-at:bg-secondary aria-disabled:cursor-default aria-disabled:text-muted-foreground max-[860px]:py-3"
            >
              <Check
                aria-hidden="true"
                className={cn(
                  "mt-0.5 size-4 shrink-0",
                  !isOn(choice) && "invisible",
                )}
              />
              <span data-option-label="" className="min-w-0 wrap-break-word">
                {choice.label}
                {choice.line ? (
                  <span className="block text-xs leading-4 text-muted-foreground">
                    {choice.line}
                  </span>
                ) : null}
              </span>
              {choice.mark ? (
                <span
                  data-option-mark=""
                  className="ms-auto shrink-0 ps-2 text-xs leading-5 text-muted-foreground"
                >
                  {choice.mark}
                </span>
              ) : null}
            </div>
          </div>
        ))}
      </div>
      {listed.length === 0 ? (
        <p role="status" className="px-2 py-2 text-sm text-muted-foreground">
          {CREATE_LABELS.noMatch(query.trim())}
        </p>
      ) : null}
    </>
  );
}
