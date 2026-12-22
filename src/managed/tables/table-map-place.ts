/**
 * DG-587: where the cards of a workbook's map stand and how their connections run. Tables that
 * point at others stand left, the ones they point at right; the same tables always give the same
 * map. Pure.
 */
export const CARD_WIDTH = 208;
export const CARD_HEAD = 38;
export const CARD_ROW = 26;
/** Columns a card names; the rest are counted in one line. */
export const CARD_COLUMNS = 8;
const CARD_PAD = 4;
const BESIDE = 88;
const BELOW = 24;

export interface MapColumn {
  readonly key: string;
  readonly label: string;
  readonly type: string;
  /** The id of the table a link column points to. */
  readonly to?: string | null;
}
export interface MapTable {
  readonly id: string;
  readonly title: string;
  /** null while it is not known. */
  readonly rows: number | null;
  readonly columns: readonly MapColumn[];
}
export interface MapCard {
  readonly table: MapTable;
  readonly shown: readonly MapColumn[];
  /** Columns the card only counts. */
  readonly more: number;
  readonly x: number;
  readonly y: number;
  readonly height: number;
}
export interface MapLine {
  readonly id: string;
  readonly path: string;
  readonly from: readonly [x: number, y: number];
  readonly to: readonly [x: number, y: number];
}

/** One column over the limit is named rather than counted: the line is as high. */
const shownOf = (table: MapTable): readonly MapColumn[] =>
  table.columns.length > CARD_COLUMNS + 1
    ? table.columns.slice(0, CARD_COLUMNS)
    : table.columns;

/** How far right each table stands: one step further than the last table that points at it. */
function levels(tables: readonly MapTable[]): number[] {
  const at = new Map(tables.map(({ id }, i) => [id, i]));
  const targets = tables.map((table, i) => [
    ...new Set(
      table.columns.flatMap(({ to }) => {
        const target = to ? at.get(to) : undefined;
        return target === undefined || target === i ? [] : [target];
      }),
    ),
  ]);
  if (targets.every((list) => list.length === 0))
    return tables.map((_, i) => i % 4);
  const level = tables.map(() => 0);
  // Tables cannot point in a circle, so the levels settle in at most one pass a table; the bound
  // keeps a text that says otherwise from running on.
  for (let pass = 0; pass < tables.length; pass += 1) {
    let moved = false;
    targets.forEach((list, i) => {
      for (const target of list)
        if (level[target]! <= level[i]! && level[i]! + 1 < tables.length) {
          level[target] = level[i]! + 1;
          moved = true;
        }
    });
    if (!moved) break;
  }
  return level;
}

export function placeTables(tables: readonly MapTable[]): {
  cards: MapCard[];
  lines: MapLine[];
  width: number;
  height: number;
} {
  const level = levels(tables);
  const used = [...new Set(level)].sort((a, b) => a - b);
  const stacks = used.map((each) => tables.filter((_, i) => level[i] === each));
  const heightOf = (table: MapTable) => {
    const shown = shownOf(table).length;
    const lines = shown + (table.columns.length > shown ? 1 : 0);
    return CARD_HEAD + CARD_ROW * lines + CARD_PAD * 2;
  };
  const stackHeights = stacks.map((stack) =>
    stack.reduce((sum, table) => sum + heightOf(table) + BELOW, -BELOW),
  );
  const height = Math.max(0, ...stackHeights);
  const placed = new Map<string, MapCard>();
  stacks.forEach((stack, column) => {
    let y = (height - stackHeights[column]!) / 2;
    for (const table of stack) {
      const shown = shownOf(table);
      placed.set(table.id, {
        table,
        shown,
        more: table.columns.length - shown.length,
        x: column * (CARD_WIDTH + BESIDE),
        y,
        height: heightOf(table),
      });
      y += heightOf(table) + BELOW;
    }
  });
  const lines = tables.flatMap((table) =>
    table.columns.flatMap(({ key, to }, i): MapLine[] => {
      const start = placed.get(table.id);
      const end = to ? placed.get(to) : undefined;
      if (!start || !end) return [];
      const row = Math.min(i, start.shown.length);
      const x1 = start.x + CARD_WIDTH;
      const y1 = start.y + CARD_HEAD + CARD_PAD + CARD_ROW * (row + 0.5);
      const y2 = end.y + CARD_HEAD / 2;
      // A target that does not stand further right is reached around its right side.
      const around = end.x <= start.x;
      const x2 = around ? end.x + CARD_WIDTH : end.x;
      const bend = around ? x2 + 44 : x2 - 44;
      return [
        {
          id: `${table.id}/${key}`,
          path: `M${x1} ${y1}C${x1 + 44} ${y1} ${bend} ${y2} ${x2} ${y2}`,
          from: [x1, y1],
          to: [x2, y2],
        },
      ];
    }),
  );
  return {
    cards: tables.map(({ id }) => placed.get(id)!),
    lines,
    width: Math.max(0, stacks.length * (CARD_WIDTH + BESIDE) - BESIDE),
    height,
  };
}
