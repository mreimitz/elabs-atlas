/**
 * DG-585: the picker a choice or person cell opens for someone who may change the row (never for
 * a reader). It opens under the cell when the person types a character (it seeds the filter),
 * presses Enter or F2, or double-clicks; the grid (`table-grid.tsx`) catches those before the
 * library's text editor sees them, and writes the pick through its one write path.
 *
 * The keys follow the prototype (`planning/Research/RS-45-user-tables/outputs/prototype/src/parts.jsx`,
 * `Picker`): every keystroke highlights the first entry; arrows move (no wrap); Enter takes; Tab
 * and Shift+Tab with nothing typed move to the next or previous cell without a change, with text
 * typed take the highlighted entry and move; Escape closes without a change. "Clear" ends the list
 * when the cell holds a value and nothing is typed, and the value held now carries a check mark.
 *
 * One rule over the prototype (DG-585 review, 2026-12-20): with nothing typed no entry is
 * highlighted, so Enter closes the picker without a change. A cell is emptied only by choosing
 * "Clear" on purpose: a click, or an arrow to it and Enter. Enter, Enter on a filled cell never
 * empties it.
 *
 * - Choice: its own listbox, the column's options that hold the typed text (any case), in the
 *   column's order, at most 60. "Add" (a plus and `Add <word>`) ends the list when the grid gave
 *   the picker `onAddChoice` (only someone who may change the table's definition), the typed word
 *   is not empty and is no option, compared without case. Taking it (click, or arrows and Enter)
 *   calls `onAddChoice(word)`, which adds the option at the end of the column and sets the cell,
 *   and closes the picker like a pick. Typed text highlights the first entry, so Enter on a word
 *   with no match takes "Add" (it is then the only entry); with matches it takes the first
 *   match, and "Add" takes an arrow or a click. Without `onAddChoice` a word with no match and
 *   Enter keeps the word as typed; the cell is then marked.
 * - Person: the one people picker (`../people-picker.tsx`, owner request 2026-11-30), fed by this
 *   table's person search: from 2 letters, one search after a 250 ms pause; each new letter cancels
 *   the search before it, so a late answer never replaces a newer list. Each match is the name with
 *   the sign-in address under it (the search answers row writers only). A refusal says so; nothing
 *   is stored.
 */
import {
  Input,
  Popover,
  PopoverAnchor,
  PopoverContent,
  cn,
} from "@elabs-ai/components-ui";
import { Check, Plus } from "lucide-react";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { isAbort } from "../client";
import { PeoplePicker, type PeoplePickerOption } from "../people-picker";
import {
  CHOICE_ADD_LABELS,
  TABLE_LABELS,
  choiceCountLabel,
  peopleCountLabel,
} from "./labels";
import { ChoicePill } from "./table-cell-editors";
import {
  isTableApiError,
  type TableColumn,
  type TablePerson,
} from "./table-client";
import { parseCellText } from "./table-paste";

/** At most this many choices are listed. */
export const CHOICE_LIMIT = 60;
/** At most this many people are listed (the search's own cap). */
export const PEOPLE_LIMIT = 20;
/** The pause after the last letter before a person search is sent. */
export const SEARCH_PAUSE_MS = 250;
/** Letters a person search needs. */
export const SEARCH_MIN_LETTERS = 2;
/** The longest text a person search takes. */
export const SEARCH_MAX_LETTERS = 100;

export type PickerEntry =
  | { readonly kind: "clear" }
  | { readonly kind: "choice"; readonly value: string }
  | { readonly kind: "add"; readonly word: string }
  | { readonly kind: "person"; readonly person: TablePerson };

/** The choices that hold `text` (any case), in the column's order, at most 60. */
export function matchingChoices(
  options: readonly string[],
  text: string,
): string[] {
  const wanted = text.trim().toLowerCase();
  return options
    .filter((option) => option.toLowerCase().includes(wanted))
    .slice(0, CHOICE_LIMIT);
}

const hasValue = (value: unknown) =>
  value !== null && value !== undefined && value !== "";

/** Whether an entry is the cell's current value (it carries the check mark). */
export function isCurrent(entry: PickerEntry, value: unknown): boolean {
  if (entry.kind === "choice") return entry.value === value;
  if (entry.kind === "person")
    return (
      typeof value === "string" &&
      entry.person.id.toLowerCase() === value.toLowerCase()
    );
  return false;
}

/**
 * The list: the matches, then "Add" when `canAdd` and the typed word is no option (any case), then
 * "Clear" last when the cell holds a value and nothing is typed.
 */
export function pickerEntries(
  column: TableColumn,
  text: string,
  value: unknown,
  people: readonly TablePerson[] = [],
  canAdd = false,
): PickerEntry[] {
  const clear: PickerEntry[] =
    hasValue(value) && text.trim() === "" ? [{ kind: "clear" }] : [];
  if (column.type === "person")
    return [
      ...people
        .slice(0, PEOPLE_LIMIT)
        .map((person): PickerEntry => ({ kind: "person", person })),
      ...clear,
    ];
  const word = text.trim();
  const options = column.options ?? [];
  const add: PickerEntry[] =
    canAdd &&
    word !== "" &&
    !options.some((option) => option.toLowerCase() === word.toLowerCase())
      ? [{ kind: "add", word }]
      : [];
  return [
    ...matchingChoices(options, text).map((option): PickerEntry => ({
      kind: "choice",
      value: option,
    })),
    ...add,
    ...clear,
  ];
}

/** How a person search stands: what the status line says and whether the list is waiting. */
export type SearchPhase =
  "short" | "searching" | "found" | "limited" | "failed";

/** The words of the status line (read out politely), from the list and the search. */
export function pickerStatus(
  column: TableColumn,
  text: string,
  entries: readonly PickerEntry[],
  phase: SearchPhase,
): string {
  const matches = entries.filter(
    (entry) => entry.kind !== "clear" && entry.kind !== "add",
  ).length;
  if (column.type !== "person") {
    if (matches > 0) return choiceCountLabel(matches);
    return text.trim() === "" ? "" : TABLE_LABELS.noMatch;
  }
  switch (phase) {
    case "short":
      return TABLE_LABELS.typeToSearch;
    case "searching":
      return TABLE_LABELS.searching;
    case "limited":
      return TABLE_LABELS.tooManySearches;
    case "failed":
      return TABLE_LABELS.searchUnavailable;
    default:
      return matches > 0 ? peopleCountLabel(matches) : TABLE_LABELS.noOneFound;
  }
}

/** What the picker ends with. `picked` false: nothing changes. */
export interface PickerOutcome {
  readonly picked: boolean;
  /** The value to store (null clears); read only when `picked`. */
  readonly value: unknown;
  /** The person picked, so the cell can show the name at once. */
  readonly person: TablePerson | null;
  /** Move to the next (1) or previous (-1) cell afterwards, or stay (0). */
  readonly move: -1 | 0 | 1;
  /** Focus goes back to the cell (false when the person clicked elsewhere). */
  readonly refocus: boolean;
}

export interface TableCellPickerProps {
  readonly column: TableColumn;
  /** The cell's stored value. */
  readonly value: unknown;
  /** The character that opened the picker ("" for Enter, F2 or a double-click). */
  readonly seed: string;
  /** The cell the picker opens under. */
  readonly anchor: Element;
  /** The person search (`searchTablePeople` for this table); person columns only. */
  readonly search?: (
    q: string,
    signal: AbortSignal,
  ) => Promise<readonly TablePerson[]>;
  readonly onDone: (outcome: PickerOutcome) => void;
  /**
   * Choice columns: adds a word that is no option to the column and sets the cell to it. Given
   * only to someone who may change the table's definition; without it there is no "Add".
   */
  readonly onAddChoice?: (word: string) => void;
}

interface SearchState {
  /** The text this answer is for: an answer for older text is never shown. */
  readonly query: string;
  readonly phase: "found" | "limited" | "failed";
  readonly people: readonly TablePerson[];
}

/** How a picker body ends: one outcome, once. */
interface Finish {
  readonly pick: (
    value: unknown,
    move: -1 | 0 | 1,
    person?: TablePerson | null,
  ) => void;
  readonly leave: (move: -1 | 0 | 1) => void;
}

export function TableCellPicker({
  column,
  value,
  seed,
  anchor,
  search,
  onDone,
  onAddChoice,
}: TableCellPickerProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const finished = useRef(false);
  const finish = (outcome: PickerOutcome) => {
    if (finished.current) return;
    finished.current = true;
    onDone(outcome);
  };
  const leave = (move: -1 | 0 | 1, refocus = true) =>
    finish({ picked: false, value: null, person: null, move, refocus });
  const end: Finish = {
    pick: (picked, move, person = null) =>
      finish({ picked: true, value: picked, person, move, refocus: true }),
    leave,
  };

  return (
    <Popover
      open
      onOpenChange={(next) => {
        if (!next) leave(0, false);
      }}
    >
      <PopoverAnchor virtualRef={{ current: anchor }} />
      <PopoverContent
        data-slot="table-cell-picker"
        align="start"
        side="bottom"
        sideOffset={2}
        collisionPadding={8}
        className="w-64 max-w-[calc(100vw-1rem)] p-1"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          const input = inputRef.current;
          if (!input) return;
          input.focus();
          input.setSelectionRange(input.value.length, input.value.length);
        }}
        // The grid puts focus back on the cell itself, or leaves it where the person clicked.
        onCloseAutoFocus={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => {
          event.preventDefault();
          leave(0);
        }}
      >
        {column.type === "person" ? (
          <PersonBody
            column={column}
            value={value}
            seed={seed}
            search={search}
            inputRef={inputRef}
            end={end}
          />
        ) : (
          <ChoiceBody
            column={column}
            value={value}
            seed={seed}
            inputRef={inputRef}
            end={end}
            onAddChoice={onAddChoice}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}

/** A choice cell's field and list (the same keys as the person picker). */
function ChoiceBody({
  column,
  value,
  seed,
  inputRef,
  end,
  onAddChoice,
}: {
  readonly column: TableColumn;
  readonly value: unknown;
  readonly seed: string;
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly end: Finish;
  readonly onAddChoice?: (word: string) => void;
}) {
  const id = useId();
  const listId = `${id}-list`;
  const statusId = `${id}-status`;
  const optionId = (index: number) => `${id}-option-${index}`;
  const [text, setText] = useState(seed);
  // Typed text highlights the first entry, every keystroke goes back to it; with nothing typed
  // nothing is highlighted until an arrow moves (so Enter closes without a change).
  const firstFor = (typed: string) => (typed.trim() === "" ? -1 : 0);
  const [at, setAt] = useState(() => firstFor(seed));
  const listRef = useRef<HTMLUListElement>(null);
  const query = text.trim();
  const entries = pickerEntries(
    column,
    text,
    value,
    [],
    onAddChoice !== undefined,
  );
  const active =
    at >= 0 && entries.length > 0 ? Math.min(at, entries.length - 1) : -1;
  const open = entries.length > 0;
  const status = pickerStatus(column, text, entries, "found");

  // Keep the highlighted option in view while the arrows move it.
  useEffect(() => {
    if (active < 0) return;
    const row = listRef.current?.children[active];
    if (row instanceof HTMLElement && typeof row.scrollIntoView === "function")
      row.scrollIntoView({ block: "nearest" });
  }, [active]);

  /** Takes the entry at `index`, or the typed word when nothing matches it. */
  const take = (index: number, move: -1 | 0 | 1) => {
    const entry = index >= 0 ? entries[index] : undefined;
    if (entry?.kind === "clear") end.pick(null, move);
    else if (entry?.kind === "choice") end.pick(entry.value, move);
    else if (entry?.kind === "add") {
      onAddChoice?.(entry.word);
      end.leave(move);
    } else if (query === "") end.leave(move);
    // A word that is not a choice is kept as typed (and marked); no new choice is made.
    else end.pick(parseCellText(column, text, "pasted"), move);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) return;
      setAt(
        event.key === "ArrowDown"
          ? Math.min(entries.length - 1, active + 1)
          : active < 0
            ? -1
            : Math.max(0, active - 1),
      );
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      // Nothing highlighted (nothing typed): `take` closes without a change.
      take(active, 0);
      return;
    }
    if (event.key === "Tab") {
      event.preventDefault();
      const move = event.shiftKey ? -1 : 1;
      // Nothing typed: move on without a change. Typed: take the highlighted entry, then move.
      if (query === "") end.leave(move);
      else take(active, move);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      end.leave(0);
    }
  };

  return (
    <>
      <Input
        ref={inputRef}
        type="text"
        role="combobox"
        data-slot="table-cell-picker-input"
        aria-label={column.label}
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={
          open && active >= 0 ? optionId(active) : undefined
        }
        aria-describedby={statusId}
        placeholder={TABLE_LABELS.findChoice}
        value={text}
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => {
          setText(event.target.value);
          setAt(firstFor(event.target.value));
        }}
        onKeyDown={onKeyDown}
      />
      <ul
        ref={listRef}
        id={listId}
        role="listbox"
        aria-label={column.label}
        data-slot="table-cell-picker-list"
        // A press on an option keeps focus in the field.
        onMouseDown={(event) => event.preventDefault()}
        className="m-0 mt-1 max-h-[min(16rem,40dvh)] list-none overflow-y-auto overscroll-contain p-0"
      >
        {entries.map((entry, index) => (
          <Option
            key={
              entry.kind === "choice"
                ? `c:${entry.value}`
                : entry.kind === "add"
                  ? "add"
                  : "clear"
            }
            id={optionId(index)}
            selected={index === active}
            kind={entry.kind}
            current={isCurrent(entry, value)}
            onHover={() => {
              if (index !== active) setAt(index);
            }}
            onTake={() => take(index, 0)}
          >
            {entry.kind === "choice" ? (
              <span className="flex min-w-0 flex-1">
                <ChoicePill column={column} value={entry.value} />
              </span>
            ) : entry.kind === "add" ? (
              <>
                <Plus aria-hidden="true" className="size-4 shrink-0" />
                <span className="min-w-0 flex-1 truncate">
                  {CHOICE_ADD_LABELS.add} <b>{entry.word}</b>
                </span>
              </>
            ) : (
              <span className="text-muted-foreground">
                {TABLE_LABELS.clear}
              </span>
            )}
          </Option>
        ))}
      </ul>
      <p
        id={statusId}
        role="status"
        aria-live="polite"
        data-slot="table-cell-picker-status"
        className={cn(
          "m-0 px-2 py-1 text-meta text-muted-foreground",
          status === "" && "sr-only",
        )}
      >
        {status}
      </p>
    </>
  );
}

function Option({
  id,
  selected,
  kind,
  current,
  onHover,
  onTake,
  children,
}: {
  readonly id: string;
  readonly selected: boolean;
  readonly kind: PickerEntry["kind"];
  readonly current: boolean;
  readonly onHover: () => void;
  readonly onTake: () => void;
  readonly children: ReactNode;
}) {
  return (
    <li
      id={id}
      role="option"
      aria-selected={selected}
      data-slot="table-cell-picker-option"
      data-kind={kind}
      onMouseMove={onHover}
      onClick={onTake}
      className="flex min-w-0 cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-body aria-selected:bg-accent aria-selected:text-accent-foreground"
    >
      {children}
      {current ? (
        <Check aria-hidden="true" className="ms-auto size-4 shrink-0" />
      ) : null}
    </li>
  );
}

/**
 * The person search behind a people list (a person cell's picker, and a person filter's value,
 * `table-filter-person.tsx`): from 2 letters, one search after the pause; each new text cancels
 * the search before it, so a late answer never replaces a newer list. Without `search` a query of
 * 2 letters stays "searching" (the caller decides what a list without search shows).
 */
export function usePersonSearch(
  text: string,
  search?: TableCellPickerProps["search"],
): {
  readonly query: string;
  readonly phase: SearchPhase;
  readonly people: readonly TablePerson[];
} {
  const [answer, setAnswer] = useState<SearchState | null>(null);
  // The grid hands a new search function each time it draws; only the text starts a search.
  const searchRef = useRef(search);
  searchRef.current = search;
  const canSearch = search !== undefined;

  const query = text.trim();
  const phase: SearchPhase =
    query.length < SEARCH_MIN_LETTERS
      ? "short"
      : answer?.query === query
        ? answer.phase
        : "searching";
  const people = phase === "found" && answer ? answer.people : [];

  // From 2 letters, after the pause; the next letter cancels the search before it.
  useEffect(() => {
    const run = searchRef.current;
    if (!run || query.length < SEARCH_MIN_LETTERS) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        setAnswer({ query, phase: "failed", people: [] });
        return;
      }
      run(query, controller.signal).then(
        (found) => {
          if (controller.signal.aborted) return;
          setAnswer({
            query,
            phase: "found",
            people: found.slice(0, PEOPLE_LIMIT),
          });
        },
        (error: unknown) => {
          if (controller.signal.aborted || isAbort(error)) return;
          setAnswer({
            query,
            phase:
              isTableApiError(error) && error.status === 429
                ? "limited"
                : "failed",
            people: [],
          });
        },
      );
    }, SEARCH_PAUSE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [canSearch, query]);
  return { query, phase, people };
}

/** A person cell's field: the one people picker over this table's person search. */
function PersonBody({
  column,
  value,
  seed,
  search,
  inputRef,
  end,
}: {
  readonly column: TableColumn;
  readonly value: unknown;
  readonly seed: string;
  readonly search?: TableCellPickerProps["search"];
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly end: Finish;
}) {
  const [text, setText] = useState(seed);
  const { query, phase, people } = usePersonSearch(text, search);
  const entries = pickerEntries(column, text, value, people);
  const status = pickerStatus(column, text, entries, phase);
  const showClear = hasValue(value) && query === "";
  const options: PeoplePickerOption[] = people
    .slice(0, PEOPLE_LIMIT)
    .map((person) => ({
      key: person.id,
      subjectId: person.id,
      name: person.displayName,
      ...(person.email ? { detail: person.email } : {}),
    }));
  const currentKey =
    typeof value === "string"
      ? (people.find((p) => p.id.toLowerCase() === value.toLowerCase())?.id ??
        null)
      : null;

  const personOf = (key: string | null) =>
    key === null ? undefined : people.find((p) => p.id === key);

  return (
    <PeoplePicker
      label={column.label}
      labelHidden
      placeholder={TABLE_LABELS.findPerson}
      value={text}
      onValueChange={setText}
      options={options}
      listLabel={column.label}
      status={status}
      onPick={(key) => {
        const person = personOf(key);
        if (person) end.pick(person.id, 0, person);
      }}
      busy={phase === "searching"}
      onTab={(direction, key) => {
        // Nothing typed: move on without a change. Typed: take the highlighted person, then
        // move; with no one to take, close without a change.
        if (query === "") return end.leave(direction);
        const person = personOf(key);
        if (person) end.pick(person.id, direction, person);
        else end.leave(0);
      }}
      {...(showClear
        ? {
            clearLabel: TABLE_LABELS.clear,
            onClear: () => end.pick(null, 0),
          }
        : {})}
      currentKey={currentKey}
      inlineList
      onEmptyEnter={() => {
        // Enter with nothing typed and nothing highlighted closes without a change. With text
        // typed, an Enter with nothing to take does nothing.
        end.leave(0);
      }}
      maxLength={SEARCH_MAX_LETTERS}
      inputRef={inputRef}
      slot="table-cell-picker-input"
      statusSlot="table-cell-picker-status"
      listSlot="table-cell-picker-list"
      optionSlot="table-cell-picker-option"
    />
  );
}
