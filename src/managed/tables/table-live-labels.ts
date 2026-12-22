/** DG-589: the words of live changes in a table. */
import { cellText, dayText, type PersonName } from "./table-cell-editors";
import type { TableColumn } from "./table-client";
import { isMarkedCell } from "./table-paste";

export const LIVE_LABELS = Object.freeze({
  paused:
    "Live changes paused: many people are working here. Updating every 10 seconds.",
  show: "Show",
  keepMine: "Keep mine",
  useTheirs: "Use theirs",
  someone: "Someone else",
  clash: "Changed by someone else",
});

/** Said while rows wait for Show. */
export const changedByOthers = (count: number) =>
  count === 1 ? "1 row changed by others" : `${count} rows changed by others`;

const LONGEST = 80;

/** A value as the sentence quotes it. */
export function quotedValue(
  column: TableColumn,
  value: unknown,
  personName: PersonName,
): string {
  const day =
    column.type === "date" && !isMarkedCell(value) ? dayText(value) : null;
  const text = day
    ? day.full
    : column.type === "person" && typeof value === "string"
      ? (personName(value) ?? "someone else")
      : cellText(value);
  return text.length > LONGEST ? `${text.slice(0, LONGEST)}…` : text;
}

/** "Cyril Frei changed this to “…” while you were typing."; `text` is empty for an emptied cell. */
export const clashSentence = (who: string | null, text: string): string =>
  text === ""
    ? `${who ?? LIVE_LABELS.someone} emptied this while you were typing.`
    : `${who ?? LIVE_LABELS.someone} changed this to “${text}” while you were typing.`;

export const theirsLabel = (who: string | null): string => {
  const first = who?.trim().split(/\s+/)[0];
  return first ? `Use ${first}’s` : LIVE_LABELS.useTheirs;
};
