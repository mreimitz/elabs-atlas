/** Small workbooks for the table import tests (DG-592): cells by their address. */
import { zip } from "./budget-2027-fixture.mjs";
import { cellAt } from "../../../src/spec/xlsx/ranges.mjs";

const RELS =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
export const escape = (text) =>
  String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const rels = (list) =>
  `<Relationships>${list
    .map(
      ([id, type, target]) =>
        `<Relationship Id="${id}" Type="${RELS}/${type}" Target="${target}"/>`,
    )
    .join("")}</Relationships>`;

/**
 * Cell styles: 1 date, 2 percent, 3 six digits with leading zeros, 4 money in CHF, 5 thousands
 * without decimals, 6 a time, 7 a duration, 8 a format that shows nothing.
 */
export const STYLE = {
  date: 1,
  percent: 2,
  id: 3,
  money: 4,
  thousands: 5,
  time: 6,
  duration: 7,
  unseen: 8,
};
const styles = (dxfs) =>
  '<styleSheet><numFmts count="3"><numFmt numFmtId="164" formatCode="000000"/>' +
  '<numFmt numFmtId="166" formatCode=";;;"/>' +
  '<numFmt numFmtId="165" formatCode="#,##0.00 &quot;CHF&quot;"/></numFmts>' +
  `<cellXfs>${[0, 14, 9, 164, 165, 3, 21, 46, 166].map((id) => `<xf numFmtId="${id}"/>`).join("")}</cellXfs>` +
  `<dxfs>${dxfs}</dxfs></styleSheet>`;

/** A text, a number, a boolean, or `{ v, s, f, t }`; `t: "e"` is an error. */
function cell(ref, given) {
  const { v, s, f, t } = typeof given === "object" ? given : { v: given };
  const style = s ? ` s="${s}"` : "";
  const formula = f ? `<f>${escape(f)}</f>` : "";
  if (t === "e")
    return `<c r="${ref}"${style} t="e">${formula}<v>${escape(v)}</v></c>`;
  if (typeof v === "string")
    return f
      ? `<c r="${ref}"${style} t="str">${formula}<v>${escape(v)}</v></c>`
      : `<c r="${ref}"${style} t="inlineStr"><is><t>${escape(v)}</t></is></c>`;
  if (typeof v === "boolean")
    return `<c r="${ref}"${style} t="b">${formula}<v>${v ? 1 : 0}</v></c>`;
  return `<c r="${ref}"${style}>${formula}${v === undefined ? "" : `<v>${v}</v>`}</c>`;
}

export function sheetXml(cells, { before = "", after = "", hidden = [] } = {}) {
  const rows = new Map();
  for (const [ref, value] of Object.entries(cells)) {
    const { row, column } = cellAt(ref);
    if (!rows.has(row)) rows.set(row, []);
    rows.get(row).push({ column, xml: cell(ref, value) });
  }
  const data = [...rows]
    .sort(([a], [b]) => a - b)
    .map(
      ([row, list]) =>
        `<row r="${row + 1}"${hidden.includes(row + 1) ? ' hidden="1"' : ""}>${list
          .sort((a, b) => a.column - b.column)
          .map((item) => item.xml)
          .join("")}</row>`,
    )
    .join("");
  return `<worksheet>${before}<sheetData>${data}</sheetData>${after}</worksheet>`;
}

/**
 * `sheets`: `{ name, cells, state?, before?, after?, hidden?: [row], tables?: [xml],
 * pivots?: [xml] }`. `names` is the XML of the defined names, `dxfs` of the looks conditional
 * formats use.
 */
export function makeBook(
  sheets,
  { names = "", dxfs = "", date1904 = false } = {},
) {
  const files = [
    [
      "xl/workbook.xml",
      `<workbook>${date1904 ? '<workbookPr date1904="1"/>' : ""}<sheets>${sheets
        .map(
          ({ name, state }, at) =>
            `<sheet name="${escape(name)}" sheetId="${at + 1}"${state ? ` state="${state}"` : ""} r:id="rId${at + 1}"/>`,
        )
        .join("")}</sheets><definedNames>${names}</definedNames></workbook>`,
    ],
    [
      "xl/_rels/workbook.xml.rels",
      rels(
        sheets.map((_, at) => [
          `rId${at + 1}`,
          "worksheet",
          `worksheets/sheet${at + 1}.xml`,
        ]),
      ),
    ],
    ["xl/styles.xml", styles(dxfs)],
  ];
  let tables = 0;
  sheets.forEach((sheet, at) => {
    files.push([
      `xl/worksheets/sheet${at + 1}.xml`,
      sheetXml(sheet.cells, sheet),
    ]);
    const own = (sheet.tables ?? []).map((xml) => {
      tables += 1;
      files.push([`xl/tables/table${tables}.xml`, xml]);
      return [`rId${tables}`, "table", `../tables/table${tables}.xml`];
    });
    for (const [index, xml] of (sheet.pivots ?? []).entries()) {
      const name = `pivot${at + 1}_${index + 1}.xml`;
      files.push([`xl/pivotTables/${name}`, xml]);
      own.push([`rIdP${index}`, "pivotTable", `../pivotTables/${name}`]);
    }
    if (!own.length) return;
    files.push([`xl/worksheets/_rels/sheet${at + 1}.xml.rels`, rels(own)]);
  });
  return zip(files, { deflate: true });
}
