/** Types of excel-formula.mjs (DG-592). */
export declare const EXCEL_FORMULA_MAX: number;
/** A formula Atlas does not take over; `message` is the reason in words. */
export declare class NotTranslated extends Error {}
export declare function refuse(reason: string): never;

export type ExcelNode =
  | { type: "number"; value: number }
  | { type: "text"; value: string }
  | { type: "boolean"; value: boolean }
  | { type: "missing" }
  | {
      type: "place";
      sheet: string | null;
      file: unknown;
      ref: string;
      top: number;
      bottom: number;
      left: number;
      right: number;
      fixed: unknown;
      moves: unknown;
    }
  | {
      type: "columns";
      /** The Excel table named, null for the one the formula stands in. */
      table: string | null;
      part: string;
      names: string[];
    }
  | { type: "name"; name: string; sheet: string | null; file: unknown }
  | { type: "call"; name: string; args: ExcelNode[] }
  | { type: "minus" | "percent"; operand: ExcelNode }
  | { type: "binary"; op: string; left: ExcelNode; right: ExcelNode };

/** Reads a formula without its "="; throws `NotTranslated` for one it cannot read. */
export declare function parseExcelFormula(text: string): ExcelNode;
