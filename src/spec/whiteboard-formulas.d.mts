/** Types of whiteboard-formulas.mjs: named values and calculations on a whiteboard (DG-596). */
export interface BoardCalc {
  index: number;
  /** Offsets of `:calc[...]` (and its settings) in the object's source text. */
  from: number;
  to: number;
  formula: string;
  value: unknown;
  /** What the board draws for it. */
  shown: string;
  /** The words for a problem (a circle, a missing name, an error); null when there is none. */
  note: string | null;
  circle: boolean;
}
export interface DrawnText {
  text: string;
  calcs: BoardCalc[];
}
export interface BoardFormulaModel {
  readonly today: number;
  readonly drawn: ReadonlyMap<string, DrawnText>;
  /** The objects calculated in this run (the rest kept their results). */
  readonly recalculated: ReadonlySet<string>;
  valueOf(name: string): { value: unknown; type: string } | null;
  /** What a calculation typed in the card comes to; `self` is the edited object's name. */
  trial(
    formula: string,
    options?: { format?: string; decimals?: number; self?: string },
  ): { shown: string; note: string | null; circle: boolean };
}
export declare function dependsOnName(
  model: BoardFormulaModel,
  key: string,
  target: string,
): boolean;
export interface CalcSpan {
  from: number;
  to: number;
  formula: string;
  formulaFrom: number;
  formulaTo: number;
  format?: string;
  decimals?: number;
}
export interface CalcName {
  key: string;
  label: string;
  type: "number" | "date";
}
export declare const CIRCLE_WORDS: string;
export declare function findCalcs(text: string): CalcSpan[];
export declare function replaceCalc(
  text: string,
  index: number,
  formula: string,
  attributes?: { format?: string; decimals?: number },
): string;
export declare function calcNames(
  objects: readonly unknown[],
  options?: { exclude?: string },
): CalcName[];
export declare function calculateBoard(
  objects: readonly unknown[],
  options?: { today?: number; previous?: BoardFormulaModel },
): BoardFormulaModel;
export declare function drawnText(
  model: BoardFormulaModel | undefined,
  id: string,
  fallback: string,
): string;
