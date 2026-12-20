/**
 * The one people picker (owner request 2026-11-30): a search field whose matches open in a
 * panel under it, each a row with the person's avatar, name and one quiet detail line. A row is
 * chosen by click, or with the arrow keys and Enter; a person already chosen (or who already
 * has access) reads that on the right and is not offered again. Every place that finds a person
 * draws this field: Share, Change owner, a project's people, a folder's publication people, the
 * administrator's Invite and Handover. Each place keeps its own search (the folder's colleague
 * search, the administrator's directory search, or the people already loaded) and hands this
 * component the matches and the one sentence that says how the search went.
 *
 * An ARIA 1.2 combobox with a listbox popup: focus stays in the field, the highlighted row is its
 * `aria-activedescendant`. Hand-built rather than brand-ui's `Command`, whose input is a borderless
 * palette row and whose root clips a popup; `Combobox` searches only a fixed option list.
 *
 * A table's person cell (DG-585) draws it too, inside the cell's popover: there the list sits in
 * the flow (`inlineList`), says when a search is on its way (`busy`), marks the person the cell
 * holds (`currentKey`), ends with "Clear" on a filled cell (`clearLabel`, `onClear`), and Tab or
 * Shift+Tab hand the highlighted row to the cell, which takes it and moves on (`onTab`), and
 * while nothing is typed no row is highlighted and Enter hands back to the cell (`onEmptyEnter`). Unset,
 * each of these leaves the field as every other place draws it.
 */
import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type MutableRefObject,
  type ReactNode,
  type Ref,
} from "react";
import { Check, Search } from "lucide-react";
import { Input, Label, cn } from "@elabs-ai/components-ui";
import { PersonAvatar } from "./person-avatar";

/** One match. `state` set: already chosen (or has access); shown on the right, not pickable. */
export interface PeoplePickerOption {
  /** Unique among the options (a directory object id, or a subject id). */
  key: string;
  /** For the avatar; `null` shows initials only. */
  subjectId: string | null;
  name: string;
  /** One quiet line under the name: an email, "Group", or what tells two namesakes apart. */
  detail?: string;
  state?: string | null;
  /** The row's accessible name when the action needs saying ("Add Eve Newcomer"). */
  label?: string;
}

export interface PeoplePickerProps {
  /** The field's label, shown above it unless `labelHidden`. */
  label: string;
  labelHidden?: boolean;
  placeholder?: string;
  value: string;
  onValueChange: (text: string) => void;
  options: readonly PeoplePickerOption[];
  /** The accessible name of the list of matches. */
  listLabel: string;
  /**
   * The one sentence about the search (type more, searching, how many found, no match, busy, an
   * error). Shown under the field, and announced; empty shows nothing.
   */
  status: string;
  /**
   * Keep two lines for the sentence even while it is empty, so a dialog that measures itself
   * (Share) never changes height as the search goes on.
   */
  reserveStatus?: boolean;
  onPick: (key: string) => void;
  /** Several people may be chosen: the matches stay open after a pick. */
  multiple?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
  maxLength?: number;
  /** The field fails its form's check (`aria-invalid`). */
  invalid?: boolean;
  /** Ids of a hint and an error that also describe the field. */
  describedBy?: string;
  /** Under the sentence: a "Sign in again" button when the directory needs it. */
  footer?: ReactNode;
  inputRef?: Ref<HTMLInputElement>;
  /** `data-slot` of the field, its sentence and its list (kept per place for the tests). */
  slot?: string;
  statusSlot?: string;
  statusState?: string;
  listSlot?: string;
  optionSlot?: string;
  /**
   * Inside a dialog: Escape reaches the dialog first (Radix listens in the capture phase), so the
   * dialog asks here whether the matches were open; `true` means they were, and are now closed.
   */
  escapeRef?: MutableRefObject<(() => boolean) | null>;
  className?: string;
  /** A search is on its way: the list says so (`aria-busy`). */
  busy?: boolean;
  /**
   * Tab and Shift+Tab hand the highlighted row's key (null: none, or "Clear") to the caller, with
   * the direction (1 next, -1 previous), instead of moving focus. Unset, Tab moves focus as usual.
   */
  onTab?: (direction: 1 | -1, key: string | null) => void;
  /** The words of a last row that empties the value; drawn only with `onClear`. */
  clearLabel?: string;
  onClear?: () => void;
  /** The key of the person held now: that row carries a check mark. */
  currentKey?: string | null;
  /** The list sits in the flow under the field (inside a popover), not as a panel over the page. */
  inlineList?: boolean;
  /**
   * Set: while the field is empty no row is highlighted, and Enter calls this instead of taking a
   * row; only an arrow, a click or a typed letter reaches a row. Unset, the first row is
   * highlighted whenever the list changes.
   */
  onEmptyEnter?: () => void;
}

/**
 * The first row at or after `from` (stepping by `step`) that can be chosen, else -1. `extra` rows
 * after the options (the "Clear" row) can always be chosen.
 */
function nextPickable(
  options: readonly PeoplePickerOption[],
  from: number,
  step: 1 | -1,
  extra = 0,
): number {
  for (
    let index = from;
    index >= 0 && index < options.length + extra;
    index += step
  )
    if (index >= options.length || !options[index]?.state) return index;
  return -1;
}

export function PeoplePicker({
  label,
  labelHidden = false,
  placeholder,
  value,
  onValueChange,
  options,
  listLabel,
  status,
  reserveStatus = false,
  onPick,
  multiple = false,
  disabled = false,
  autoFocus = false,
  maxLength,
  invalid = false,
  describedBy,
  footer,
  inputRef,
  slot,
  statusSlot,
  statusState,
  listSlot,
  optionSlot,
  escapeRef,
  className,
  busy = false,
  onTab,
  clearLabel,
  onClear,
  currentKey = null,
  inlineList = false,
  onEmptyEnter,
}: PeoplePickerProps) {
  const id = useId();
  const listId = `${id}-list`;
  const statusId = `${id}-status`;
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [active, setActive] = useState(-1);
  const listRef = useRef<HTMLUListElement>(null);
  // "Clear" is one more row after the matches, at index `options.length`.
  const extra = clearLabel !== undefined && onClear ? 1 : 0;
  const open = focused && !dismissed && !disabled && options.length + extra > 0;

  // An empty field with `onEmptyEnter` highlights nothing until an arrow moves.
  const idle = onEmptyEnter !== undefined && value.trim() === "";
  // New matches: highlight the first one that can be chosen. A row just chosen: move on to the
  // next one that can. Keyed by content, since callers build the options afresh each render; the
  // field emptying or filling under `onEmptyEnter` counts as new matches too.
  const people =
    options.map((option) => option.key).join("|") +
    (extra ? "|\u0000" : "") +
    (idle ? "|\u0001" : "");
  const chosenMarks = options
    .map((option) => (option.state ? "+" : "-"))
    .join("");
  const latest = useRef({ options, extra, idle });
  latest.current = { options, extra, idle };
  const shownPeople = useRef(people);
  useEffect(() => {
    const fresh = shownPeople.current !== people;
    shownPeople.current = people;
    setActive((current) => {
      const { options: now, extra: more, idle: blank } = latest.current;
      if (fresh || current < 0)
        return blank ? -1 : nextPickable(now, 0, 1, more);
      if (current >= now.length || !now[current]?.state) return current;
      const after = nextPickable(now, current, 1, more);
      return after >= 0 ? after : nextPickable(now, current, -1, more);
    });
  }, [people, chosenMarks]);

  useEffect(() => {
    if (!escapeRef) return;
    escapeRef.current = () => {
      if (!open) return false;
      setDismissed(true);
      return true;
    };
    return () => {
      escapeRef.current = null;
    };
  }, [open, escapeRef]);

  // Keep the highlighted row in view while the arrow keys move it.
  useEffect(() => {
    if (!open || active < 0) return;
    const row = listRef.current?.children[active];
    if (row instanceof HTMLElement && typeof row.scrollIntoView === "function")
      row.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  const pick = (index: number) => {
    if (extra && index === options.length) {
      onClear?.();
      if (!multiple) setDismissed(true);
      return;
    }
    const option = options[index];
    if (!option || option.state) return;
    onPick(option.key);
    if (!multiple) setDismissed(true);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (
      event.key === "Tab" &&
      onTab &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey
    ) {
      event.preventDefault();
      const highlighted =
        open && active >= 0 && active < options.length
          ? (options[active]?.key ?? null)
          : null;
      onTab(event.shiftKey ? -1 : 1, highlighted);
      return;
    }
    if (event.key === "Escape") {
      if (open) {
        event.preventDefault();
        setDismissed(true);
      }
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        setDismissed(false);
        return;
      }
      const step = event.key === "ArrowDown" ? 1 : -1;
      const next = nextPickable(options, active + step, step, extra);
      if (next >= 0) setActive(next);
      return;
    }
    if (event.key === "Home" && open) {
      event.preventDefault();
      setActive(nextPickable(options, 0, 1, extra));
      return;
    }
    if (event.key === "End" && open) {
      event.preventDefault();
      setActive(nextPickable(options, options.length + extra - 1, -1, extra));
      return;
    }
    if (event.key === "Enter" && idle && active < 0) {
      // Nothing typed and nothing highlighted: the caller decides (the cell closes unchanged).
      event.preventDefault();
      onEmptyEnter?.();
      return;
    }
    if (event.key === "Enter" && open && active >= 0) {
      // Enter chooses the highlighted person; with the matches closed it submits as usual.
      event.preventDefault();
      pick(active);
    }
  };

  const optionId = (index: number) => `${id}-option-${index}`;
  return (
    <div
      data-slot="people-picker"
      className={cn("flex min-w-0 flex-col gap-1", className)}
    >
      <Label htmlFor={`${id}-input`} className={labelHidden ? "sr-only" : ""}>
        {label}
      </Label>
      <div
        className="relative"
        onFocus={() => setFocused(true)}
        onBlur={(event) => {
          const next = event.relatedTarget;
          if (!(next instanceof Node && event.currentTarget.contains(next)))
            setFocused(false);
        }}
      >
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          ref={inputRef}
          id={`${id}-input`}
          type="text"
          role="combobox"
          data-slot={slot}
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={listId}
          aria-activedescendant={
            open && active >= 0 ? optionId(active) : undefined
          }
          aria-describedby={
            [status ? statusId : "", describedBy ?? ""]
              .filter(Boolean)
              .join(" ") || undefined
          }
          aria-invalid={invalid || undefined}
          className="ps-8"
          value={value}
          placeholder={placeholder}
          disabled={disabled}
          autoFocus={autoFocus}
          maxLength={maxLength}
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="search"
          onChange={(event) => {
            onValueChange(event.target.value);
            setDismissed(false);
          }}
          onClick={() => setDismissed(false)}
          onKeyDown={onKeyDown}
        />
        <ul
          ref={listRef}
          id={listId}
          role="listbox"
          aria-label={listLabel}
          aria-busy={busy || undefined}
          data-slot={listSlot}
          hidden={!open}
          // A press on a row keeps focus in the field (Safari never focuses a pressed row).
          onMouseDown={(event) => event.preventDefault()}
          className={cn(
            "m-0 mt-1 max-h-[min(16rem,40dvh)] list-none overflow-y-auto overscroll-contain",
            inlineList
              ? "p-0"
              : "absolute inset-x-0 top-full z-20 rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-popover",
          )}
        >
          {options.map((option, index) => {
            const chosen = Boolean(option.state);
            const current =
              !chosen && currentKey !== null && option.key === currentKey;
            return (
              <li
                key={option.key}
                id={optionId(index)}
                role="option"
                aria-selected={index === active}
                aria-disabled={chosen || undefined}
                aria-label={
                  option.label
                    ? chosen
                      ? `${option.name}, ${option.state}`
                      : option.label
                    : undefined
                }
                data-slot={optionSlot}
                data-state={chosen ? "chosen" : undefined}
                onMouseMove={() => {
                  if (!chosen && index !== active) setActive(index);
                }}
                onClick={() => pick(index)}
                className={cn(
                  "flex min-w-0 items-center gap-2.5 rounded-sm px-2 py-1.5 text-body",
                  chosen
                    ? "cursor-default"
                    : "cursor-pointer aria-selected:bg-accent aria-selected:text-accent-foreground",
                )}
              >
                <PersonAvatar subjectId={option.subjectId} name={option.name} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate" title={option.name}>
                    {option.name}
                  </span>
                  {option.detail ? (
                    <span
                      className="truncate text-meta text-muted-foreground"
                      title={option.detail}
                    >
                      {option.detail}
                    </span>
                  ) : null}
                </span>
                {chosen ? (
                  <span className="flex shrink-0 items-center gap-1 text-meta text-muted-foreground">
                    <Check aria-hidden="true" className="size-3.5" />
                    {option.state}
                  </span>
                ) : current ? (
                  <Check aria-hidden="true" className="size-4 shrink-0" />
                ) : null}
              </li>
            );
          })}
          {extra ? (
            <li
              id={optionId(options.length)}
              role="option"
              aria-selected={active === options.length}
              data-slot={optionSlot}
              data-kind="clear"
              onMouseMove={() => {
                if (active !== options.length) setActive(options.length);
              }}
              onClick={() => pick(options.length)}
              className="flex min-w-0 cursor-pointer items-center rounded-sm px-2 py-1.5 text-body text-muted-foreground aria-selected:bg-accent aria-selected:text-accent-foreground"
            >
              {clearLabel}
            </li>
          ) : null}
        </ul>
      </div>
      <p
        id={statusId}
        role="status"
        aria-live="polite"
        data-slot={statusSlot}
        data-state={statusState}
        className={cn(
          "m-0 text-meta text-muted-foreground",
          reserveStatus ? "min-h-[2lh]" : status ? "" : "sr-only",
        )}
      >
        {status}
      </p>
      {footer}
    </div>
  );
}

/**
 * Two matches with one name are told apart by a short directory id under each; a unique name
 * needs no second line.
 */
export function namesakeDetails<T extends { displayName: string }>(
  items: readonly T[],
  detail: (item: T) => string,
): (item: T) => string | undefined {
  const names = new Map<string, number>();
  for (const item of items)
    names.set(item.displayName, (names.get(item.displayName) ?? 0) + 1);
  return (item) =>
    (names.get(item.displayName) ?? 0) > 1 ? detail(item) : undefined;
}
