/**
 * DG-592: what a workbook may cost to read. Every value is an option of the readers; the
 * server's import passes larger ones than these, which suit a browser.
 */
import { ReadError, TOO_LARGE } from "./zip.mjs";

/**
 * The count of one read: `take(name, amount)` adds to what stands against the limit of that
 * name and throws the too-large error past it.
 */
export function budget(limits) {
  const used = {};
  return (name, amount = 1) => {
    used[name] = (used[name] ?? 0) + amount;
    if (used[name] > limits[name]) throw new ReadError(TOO_LARGE);
  };
}

export const XLSX_LIMITS = Object.freeze({
  /** Inflated bytes of one part. */
  maxPartBytes: 64 * 1024 * 1024,
  /** Inflated bytes of all parts together. */
  maxTotalBytes: 256 * 1024 * 1024,
  maxEntries: 4096,
  maxNameLength: 512,
  /** Inflated to packed size of a part larger than 1 MiB. */
  maxRatio: 200,
  /** Cells, and shared strings. */
  maxCells: 2_000_000,
  /** Characters of the formulas handed out, shared and array ones counted in every cell. */
  maxFormulaChars: 32 * 1024 * 1024,
  // The lists a file can grow, each counted over one read unless it says per sheet.
  maxSheets: 1000,
  /** Defined names, and the sheet names of linked files. */
  maxNames: 50_000,
  /** Number formats, cell styles and conditional looks. */
  maxStyles: 100_000,
  /** Per sheet; these are the rows and columns a sheet has. */
  maxHiddenRows: 1_048_576,
  maxHiddenColumns: 16_384,
  maxMerges: 100_000,
  /** Validations and conditional formats, with their ranges, formulas and list values. */
  maxRules: 100_000,
  maxHyperlinks: 100_000,
  /** Comments, their replies and the people who wrote them. */
  maxComments: 100_000,
  /** Tables, pivot tables, linked files, charts, their series, pictures and shapes. */
  maxObjects: 20_000,
  /** Columns of tables and fields of pivot tables. */
  maxFields: 100_000,
  /** Relationships of one part. */
  maxRelationships: 200_000,
  /** Characters of one row or shared string. */
  maxElementLength: 8 * 1024 * 1024,
});
