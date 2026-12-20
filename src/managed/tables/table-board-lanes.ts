/**
 * DG-585 (V9, V10): a board's lanes, React free. A board lays the shown rows out in lanes by one
 * choice or person column: a choice's lanes are its options in their order (each one, with rows or
 * not), then any value the options no longer hold, in the order it first appears; a person's lanes
 * are the people in the order they first appear. The rows with no value go last, in a lane of their
 * own, only when there are such rows. A lane's count is the server's count of the group when it
 * has one (the whole view), else the rows loaded in it.
 */
import type { TableColumn, TableRow } from "./table-client";
import { groupLabels, groupValue } from "./table-view-state";

export interface BoardLane {
  /** The stored value of the lane's cells; null for the rows with no value. */
  readonly value: string | null;
  readonly label: string;
  readonly count: number;
  readonly rows: readonly TableRow[];
}

/** The lane a row is in: the stored value of its cell in the board's column (as the grid groups). */
export const laneOf = (row: TableRow, key: string): string | null =>
  groupValue(row.cells[key]);

export function boardLanes(
  rows: readonly TableRow[],
  column: TableColumn,
  words: { readonly none: (column: string) => string },
  totals: ReadonlyMap<string | null, number> = new Map(),
  personName: (value: string) => string | null = () => null,
): BoardLane[] {
  const byValue = new Map<string | null, TableRow[]>();
  const order: (string | null)[] =
    column.type === "choice" ? [...(column.options ?? [])] : [];
  for (const value of order) byValue.set(value, []);
  for (const row of rows) {
    const value = laneOf(row, column.key);
    let list = byValue.get(value);
    if (!list) {
      list = [];
      byValue.set(value, list);
      if (value !== null) order.push(value);
    }
    list.push(row);
  }
  if (byValue.has(null)) order.push(null);
  const names =
    column.type === "person"
      ? groupLabels(order, personName)
      : new Map<string, string>();
  return order.map((value) => {
    const laneRows = byValue.get(value) ?? [];
    return {
      value,
      label:
        value === null ? words.none(column.label) : (names.get(value) ?? value),
      count: totals.get(value) ?? laneRows.length,
      rows: laneRows,
    };
  });
}

/**
 * V10: the value of the lane `step` lanes from `value` (-1 left, 1 right); undefined when there is
 * no lane there (the first or the last).
 */
export function laneBeside(
  lanes: readonly BoardLane[],
  value: string | null,
  step: -1 | 1,
): string | null | undefined {
  const at = lanes.findIndex((lane) => lane.value === value);
  if (at < 0) return undefined;
  const next = lanes[at + step];
  return next === undefined ? undefined : next.value;
}
