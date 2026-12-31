/** Types of rules.mjs (DG-592). */
import type { ColourRule, ColourTone } from "../table-colours.mjs";
import type { DefinedName, SheetHead } from "../xlsx/read-workbook.mjs";
import type { ConditionalFormat } from "../xlsx/sheet.mjs";
import type { Look } from "../xlsx/styles.mjs";
import type { ImportColumnType } from "./columns.mjs";

export declare const RULE_THRESHOLDS: Readonly<{
  rulesPerSheet: number;
  rangesPerRule: number;
  listSources: number;
  grey: number;
}>;
export declare function sheetReference(
  text: string,
): { sheet: string | null; ref: string } | null;
export declare function sheetPrefix(name: string): string;
export declare function namesByKey(names: DefinedName[]): Map<string, string>;
export interface ListArea {
  sheet: number;
  top: number;
  bottom: number;
  left: number;
  right: number;
  ref: string;
}
export declare function listSource(
  source: string,
  sheetIndex: number,
  sheets: SheetHead[],
  names: Map<string, string>,
): ListArea | { reason: string };
export declare function asChoices(
  values: Iterable<unknown>,
): { values: Set<string> } | { reason: string };
export declare function toneOf(
  style: Look | null,
  palette?: string[],
): ColourTone | null;
export interface MadeColourRule {
  rule: ColourRule;
  /** "Colour rule: Left is below 0, Needs attention, the cell" */
  words: string;
  /** "Red fill when the cell is below 0" */
  source: string;
}
export declare function colourRules(
  format: ConditionalFormat,
  table: {
    first: number;
    last: number;
    columns: {
      column: number;
      key: string;
      label: string;
      type: ImportColumnType;
      scale: number;
    }[];
  },
  options?: { palette?: string[]; date1904?: boolean },
):
  | null
  | { ref: string; reason: string }
  | { ref: string; rules: MadeColourRule[] };
