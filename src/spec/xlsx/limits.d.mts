/** Types of limits.mjs (DG-592). */
export interface XlsxLimits {
  maxPartBytes: number;
  maxTotalBytes: number;
  maxEntries: number;
  maxNameLength: number;
  maxRatio: number;
  maxCells: number;
  maxElementLength: number;
  maxFormulaChars: number;
  maxSheets: number;
  maxNames: number;
  maxStyles: number;
  maxHiddenRows: number;
  maxHiddenColumns: number;
  maxMerges: number;
  maxRules: number;
  maxHyperlinks: number;
  maxComments: number;
  maxObjects: number;
  maxFields: number;
  maxRelationships: number;
}
/** Adds to what stands against a limit and throws the too-large error past it. */
export type Take = (name: keyof XlsxLimits, amount?: number) => void;
export declare function budget(limits: XlsxLimits): Take;
export declare const XLSX_LIMITS: Readonly<XlsxLimits>;
