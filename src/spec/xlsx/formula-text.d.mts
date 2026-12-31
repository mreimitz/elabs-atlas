/** Types of formula-text.mjs (DG-592). */
export declare function columnNumber(letters: string): number;
export declare function columnLetters(index: number): string;
export declare function shownFormula(text: string): string;
export type FormulaParts = (
  string | ((rows: number, columns: number) => string)
)[];
export declare function compileFormula(text: string): FormulaParts;
export declare function renderFormula(
  parts: FormulaParts,
  rows: number,
  columns: number,
): string;
export declare function shiftFormula(
  text: string,
  rows: number,
  columns: number,
): string;
export declare function externalReferences(text: string): number[];
