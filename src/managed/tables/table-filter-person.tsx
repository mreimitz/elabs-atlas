/**
 * DG-585: the value of a person condition ("Owner is …", "Owner is not …") in the Filter popover.
 * It is the one people picker (`../people-picker.tsx`) over the same people list a person cell's
 * picker uses (`usePersonSearch`, `table-cell-picker.tsx`), never free text: the condition holds
 * the picked person's id, and the field and the chip show the display name, never an email.
 *
 * The list is the people the page already knows by name (the person cells read so far, the people
 * found by a search, and the signed-in person), matched on the typed text, then, for someone who
 * may change the rows, the table's person search from 2 letters (with the sign-in address under
 * each found name, as in a cell). A reader has no search (the server refuses it; owner decision
 * 2026-12-19), so a reader picks from the people the table shows. The person the condition holds
 * comes first while nothing is typed, so Enter on the field keeps it.
 *
 * "Me" (`FILTER_ME`, orchestrator call 2026-12-20) heads the list, after the held person while
 * nothing is typed: it names whoever reads the table, resolved by the server on every read, so a
 * view saved for everyone with it shows each person their own rows. The chip says "Owner is me".
 */
import { useEffect, useRef, useState } from "react";
import { PeoplePicker, type PeoplePickerOption } from "../people-picker";
import { TABLE_LABELS, peopleCountLabel } from "./labels";
import {
  PEOPLE_LIMIT,
  SEARCH_MAX_LETTERS,
  usePersonSearch,
  type SearchPhase,
  type TableCellPickerProps,
} from "./table-cell-picker";
import type { TablePerson } from "./table-client";
import { FILTER_ME } from "./table-view-state";

/** One person the page knows by name: never an email. */
export interface KnownPerson {
  readonly id: string;
  readonly name: string;
}

/** The people a person condition can pick from, as the table page knows them. */
export interface FilterPeople {
  /** Everyone the page knows by name (cells read so far, search answers, the signed-in person). */
  readonly known: readonly KnownPerson[];
  /** The name of a person id, or null when the page knows none. */
  readonly nameOf: (id: string) => string | null;
  /** The table's person search; given only to someone who may change the rows. */
  readonly search?: TableCellPickerProps["search"];
  /** The signed-in person's id: the avatar of the "Me" entry. */
  readonly me?: string;
}

/** One entry of the list: a known person has no `email`; a found one may carry the address. */
export interface FilterPersonEntry {
  readonly id: string;
  readonly name: string;
  readonly email: string | null;
}

/**
 * The list for `query`: "Me" (`meName`, id `FILTER_ME`) when its name holds the query; the known
 * people whose name holds it (any case), by name; then the people the search found that are not
 * listed yet. While nothing is typed the person held now comes first, before "Me". At most
 * `PEOPLE_LIMIT` entries. Ids are compared without case.
 */
export function filterPeopleEntries(
  known: readonly KnownPerson[],
  query: string,
  found: readonly TablePerson[],
  current: string,
  meName: string = TABLE_LABELS.me,
): FilterPersonEntry[] {
  const q = query.trim().toLowerCase();
  const held = current.toLowerCase();
  const seen = new Set<string>();
  const out: FilterPersonEntry[] = [];
  const add = (entry: FilterPersonEntry) => {
    const id = entry.id.toLowerCase();
    if (seen.has(id) || out.length >= PEOPLE_LIMIT) return;
    seen.add(id);
    out.push(entry);
  };
  const matches = known
    .filter((p) => p.name.trim() !== "" && p.name.toLowerCase().includes(q))
    .sort(
      (a, b) =>
        (q === ""
          ? Number(b.id.toLowerCase() === held) -
            Number(a.id.toLowerCase() === held)
          : 0) ||
        a.name.localeCompare(b.name) ||
        a.id.localeCompare(b.id),
    );
  const first = matches[0];
  if (q === "" && first !== undefined && first.id.toLowerCase() === held)
    add({ id: first.id, name: first.name, email: null });
  if (meName.toLowerCase().includes(q))
    add({ id: FILTER_ME, name: meName, email: null });
  for (const p of matches) add({ id: p.id, name: p.name, email: null });
  for (const p of found) add({ id: p.id, name: p.displayName, email: p.email });
  return out;
}

/** The status line: how many people are listed, or why the list is waiting or empty. */
export function filterPersonStatus(
  query: string,
  listed: number,
  phase: SearchPhase,
  canSearch: boolean,
): string {
  if (!canSearch || query.trim() === "")
    return listed > 0
      ? peopleCountLabel(listed)
      : canSearch
        ? TABLE_LABELS.typeToSearch
        : TABLE_LABELS.noOneFound;
  switch (phase) {
    case "searching":
      return TABLE_LABELS.searching;
    case "limited":
      return listed > 0
        ? peopleCountLabel(listed)
        : TABLE_LABELS.tooManySearches;
    case "failed":
      return listed > 0
        ? peopleCountLabel(listed)
        : TABLE_LABELS.searchUnavailable;
    case "short":
      return listed > 0 ? peopleCountLabel(listed) : TABLE_LABELS.typeToSearch;
    default:
      return listed > 0 ? peopleCountLabel(listed) : TABLE_LABELS.noOneFound;
  }
}

/** The name a held person id is shown by in the field: the name, "Unknown person", or nothing. */
const shownName = (value: string, nameOf: FilterPeople["nameOf"]) =>
  value === ""
    ? ""
    : value === FILTER_ME
      ? TABLE_LABELS.me
      : (nameOf(value) ?? TABLE_LABELS.unknownPerson);

export function PersonFilterValue({
  value,
  people,
  onPick,
}: {
  /** The person id the condition holds, "" for none yet. */
  readonly value: string;
  readonly people: FilterPeople;
  readonly onPick: (id: string) => void;
}) {
  const held = shownName(value, people.nameOf);
  const [text, setText] = useState(held);
  // The held person's name changes (a pick, or the name learnt later): the field follows it.
  const last = useRef(held);
  useEffect(() => {
    if (last.current !== held) setText(held);
    last.current = held;
  }, [held]);
  // While the field shows the held name, nothing is typed: the list is everyone known.
  const typed = text === held ? "" : text;
  const { query, phase, people: found } = usePersonSearch(typed, people.search);
  const entries = filterPeopleEntries(people.known, query, found, value);
  const canSearch = people.search !== undefined;
  const options: PeoplePickerOption[] = entries.map((entry) =>
    entry.id === FILTER_ME
      ? {
          key: entry.id,
          subjectId: people.me ?? null,
          name: entry.name,
          detail: TABLE_LABELS.meDetail,
        }
      : {
          key: entry.id,
          subjectId: entry.id,
          name: entry.name,
          ...(entry.email ? { detail: entry.email } : {}),
        },
  );
  const currentKey =
    entries.find((e) => e.id.toLowerCase() === value.toLowerCase())?.id ?? null;
  return (
    <PeoplePicker
      className="min-w-0 flex-1"
      label={TABLE_LABELS.valueLabel}
      labelHidden
      placeholder={TABLE_LABELS.findPerson}
      value={text}
      onValueChange={setText}
      options={options}
      listLabel={TABLE_LABELS.valueLabel}
      status={filterPersonStatus(query, entries.length, phase, canSearch)}
      busy={canSearch && phase === "searching"}
      currentKey={currentKey}
      onPick={(key) => {
        const entry = entries.find((e) => e.id === key);
        if (!entry) return;
        setText(entry.name);
        onPick(entry.id.toLowerCase());
      }}
      maxLength={SEARCH_MAX_LETTERS}
      slot="table-filter-person"
      statusSlot="table-filter-person-status"
      listSlot="table-filter-person-list"
      optionSlot="table-filter-person-option"
    />
  );
}
