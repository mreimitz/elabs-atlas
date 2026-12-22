/** Types of table-colours.mjs: a table's colour rules (DG-586). */

export type ColourTone =
  | "attention"
  | "watch"
  | "good"
  | "note"
  | `chart-${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8}`;

export interface ColourRule {
  readonly key: string;
  readonly op: string;
  readonly value?: string;
  readonly tone: ColourTone;
  readonly scope: "row" | "cell";
}

export interface ColourReading {
  /** The reader's calendar day (`localDay`). */
  readonly today: string;
  /** The signed-in person's id, for a condition on "@me". */
  readonly me?: string | null;
}

export declare const COLOUR_DAYS: Readonly<Record<"today" | "week", number>>;
export declare function localDay(now: Date): string;
export declare function colourHolds(
  rule: Pick<ColourRule, "key" | "op" | "value">,
  cell: unknown,
  where: ColourReading,
): boolean;
export declare function colourRuleFor(
  rules: readonly ColourRule[],
  cells: Readonly<Record<string, unknown>>,
  where: ColourReading,
): ColourRule | null;
