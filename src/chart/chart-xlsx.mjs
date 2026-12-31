/**
 * DG-559 milestone 1: the sheets of an Excel workbook as grids of text. DG-592 moved the reader
 * to `src/spec/xlsx/`, which the workbook import shares; see `read-grid.mjs` there.
 */
export {
  XLSX_PART_LIMIT,
  formatKind,
  plainNumber,
  readXlsx,
  serialText,
} from "../spec/xlsx/read-grid.mjs";
