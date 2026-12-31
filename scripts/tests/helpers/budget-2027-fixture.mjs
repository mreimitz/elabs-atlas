/**
 * DG-592: builds scripts/tests/fixtures/budget-2027.xlsx, the workbook of the prototype's
 * `BUDGET` book (RS-45 prototype/src/imports.jsx) as a real .xlsx file. The same bytes each
 * time: entries are stored, not deflated, and carry one fixed date.
 *
 * Where a real file cannot say what the prototype's sketch says:
 * - "Old code", a hidden column of Suppliers, is column E, so Rate history stands in G:I with
 *   column F empty between the two.
 * - Orders!F8 (days "tbc") holds no formula: `IF(D8="","",D8*E8)` would save #VALUE!, and
 *   the sums over it would too.
 * - Summary!B7 saves what its INDIRECT formula reads, 7680.
 * - No macro module: a .xlsx file cannot hold one.
 *
 * Run to write the file: node scripts/tests/helpers/budget-2027-fixture.mjs
 */
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { crc32, deflateRawSync } from "node:zlib";

export const FIXTURE = new URL("../fixtures/budget-2027.xlsx", import.meta.url);

/** A ZIP archive of `[name, content]` pairs; also used by the reader's test. */
export function zip(files, { deflate = false } = {}) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [name, content] of files) {
    const data = Buffer.from(content);
    const packed = deflate ? deflateRawSync(data) : data;
    const label = Buffer.from(name);
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0); // version needed
    common.writeUInt16LE(deflate ? 8 : 0, 4);
    common.writeUInt16LE(0x21, 8); // 1980-01-01
    common.writeUInt32LE(crc32(data) >>> 0, 10);
    common.writeUInt32LE(packed.length, 14);
    common.writeUInt32LE(data.length, 18);
    common.writeUInt16LE(label.length, 22);
    const local = Buffer.alloc(4);
    local.writeUInt32LE(0x04034b50);
    locals.push(local, common, label, packed);
    const entry = Buffer.alloc(6);
    entry.writeUInt32LE(0x02014b50);
    entry.writeUInt16LE(20, 4);
    const rest = Buffer.alloc(14);
    rest.writeUInt32LE(offset, 10);
    central.push(entry, common, rest, label);
    offset += 30 + label.length + packed.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, directory, end]));
}

// ---------------------------------------------------------------- the book

const DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const RELS =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE = "http://schemas.openxmlformats.org/package/2006/relationships";
const DRAWING = "http://schemas.openxmlformats.org/drawingml/2006/main";
const SHEET_DRAWING =
  "http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing";
const CHART = "http://schemas.openxmlformats.org/drawingml/2006/chart";
const TYPE = "application/vnd.openxmlformats-officedocument";

const escape = (text) =>
  String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const relationships = (list) =>
  `${DECLARATION}<Relationships xmlns="${PACKAGE}">${list
    .map(
      ([type, target, mode], index) =>
        `<Relationship Id="rId${index + 1}" Type="${RELS}/${type}" Target="${target}"${mode ? ` TargetMode="${mode}"` : ""}/>`,
    )
    .join("")}</Relationships>`;

/** Cell styles, as their place in `cellXfs`. */
const DATE = 1;
const PERCENT = 2;
const TITLE = 3;
const HEADER = 4;

const styles = `${DECLARATION}<styleSheet xmlns="${MAIN}"><numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/></numFmts><fonts count="3"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="16"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="9" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles><dxfs count="1"><dxf><font><color rgb="FF9C0006"/></font><fill><patternFill><bgColor rgb="FFFFC7CE"/></patternFill></fill></dxf></dxfs></styleSheet>`;

const day = (iso) =>
  (Date.parse(`${iso}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / 86_400_000;

/** The shared strings, in the order the sheets first use them. */
function stringTable() {
  const list = [];
  const at = new Map();
  return {
    of(text) {
      if (!at.has(text)) at.set(text, list.push(text) - 1);
      return at.get(text);
    },
    xml: () =>
      `${DECLARATION}<sst xmlns="${MAIN}" uniqueCount="${list.length}">${list
        .map((text) => `<si><t>${escape(text)}</t></si>`)
        .join("")}</sst>`,
  };
}

/** A formula cell: `text` saved as `value`; `shared` names its group. */
const formula = (value, text, { shared, ref, style } = {}) => ({
  value,
  text,
  shared,
  ref,
  style,
});
/** The cells of a shared formula, the first holding its text. */
const filled = (values, text, ref, shared, style) =>
  values.map((value, index) =>
    formula(value, index ? "" : text, {
      shared,
      ref: index ? undefined : ref,
      style,
    }),
  );
const styled = (value, style) => ({ value, style });

/** `<row>`s of a grid; null and "" are no cell. */
function sheetData(grid, strings) {
  const rows = grid.map((row, y) => {
    const cells = row.map((given, x) => {
      if (given === null || given === undefined || given === "") return "";
      const cell = typeof given === "object" ? given : { value: given };
      const name = `${String.fromCharCode(65 + x)}${y + 1}`;
      const style = cell.style ? ` s="${cell.style}"` : "";
      const number = typeof cell.value === "number";
      if (cell.text !== undefined) {
        const attrs =
          cell.shared === undefined
            ? ""
            : ` t="shared"${cell.ref ? ` ref="${cell.ref}"` : ""} si="${cell.shared}"`;
        const f = cell.text
          ? `<f${attrs}>${escape(cell.text)}</f>`
          : `<f${attrs}/>`;
        return `<c r="${name}"${style}${number ? "" : ' t="str"'}>${f}<v>${escape(cell.value)}</v></c>`;
      }
      return number
        ? `<c r="${name}"${style}><v>${cell.value}</v></c>`
        : `<c r="${name}"${style} t="s"><v>${strings.of(cell.value)}</v></c>`;
    });
    const body = cells.join("");
    return body ? `<row r="${y + 1}">${body}</row>` : "";
  });
  return `<sheetData>${rows.join("")}</sheetData>`;
}

const MARGINS =
  '<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>';

const worksheet = ({ dimension, cols = [], data, after = "" }) =>
  `${DECLARATION}<worksheet xmlns="${MAIN}" xmlns:r="${RELS}"><dimension ref="${dimension}"/><sheetViews><sheetView workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/>${
    cols.length
      ? `<cols>${cols
          .map(
            ([min, max, width, hidden]) =>
              `<col min="${min}" max="${max}" width="${width}" customWidth="1"${hidden ? ' hidden="1"' : ""}/>`,
          )
          .join("")}</cols>`
      : ""
  }${data}${after || MARGINS}</worksheet>`;

const header = (...names) => names.map((name) => styled(name, HEADER));

function projects(strings) {
  const owners = ["Bea Novak", "Ada Lindt", "Dan Rossi", "Eva Brandt"];
  const names = ["Reporting", "Archive", "Portal", "Training"];
  const states = ["Running", "Planned", "Running", "Closed"];
  const budgets = [25000, 9000, 20000, 6000];
  const ordered = filled(
    [17490, 4170, 22180, 4900],
    "SUMIFS(Orders!F:F,Orders!C:C,A5)",
    "E5:E8",
    0,
  );
  const left = filled([7510, 4830, -2180, 1100], "D5-E5", "F5:F8", 1);
  const data = sheetData(
    [
      [styled("Project budget 2027", TITLE)],
      ["All amounts in CHF, before VAT"],
      [],
      header("Project", "Owner", "Status", "Budget", "Ordered", "Left"),
      ...names.map((name, i) => [
        name,
        owners[i],
        states[i],
        budgets[i],
        ordered[i],
        left[i],
      ]),
      [
        "Total",
        "",
        "",
        formula(60000, "SUBTOTAL(109,tblProjects[Budget])"),
        formula(48740, "SUBTOTAL(109,tblProjects[Ordered])"),
        formula(11260, "SUBTOTAL(109,tblProjects[Left])"),
      ],
    ],
    strings,
  );
  return worksheet({
    dimension: "A1:F9",
    cols: [
      [1, 1, 16],
      [2, 2, 16],
      [3, 6, 12],
    ],
    data,
    after: `<mergeCells count="1"><mergeCell ref="A1:F1"/></mergeCells><conditionalFormatting sqref="F5:F8"><cfRule type="cellIs" dxfId="0" priority="1" operator="lessThan"><formula>0</formula></cfRule></conditionalFormatting><dataValidations count="1"><dataValidation type="list" allowBlank="1" showInputMessage="1" showErrorMessage="1" sqref="C5:C8"><formula1>Lists!$A$2:$A$4</formula1></dataValidation></dataValidations>${MARGINS}<pageSetup paperSize="9" orientation="landscape"/><legacyDrawing r:id="rId1"/><tableParts count="1"><tablePart r:id="rId3"/></tableParts>`,
  });
}

function orders(strings) {
  const rows = [
    ["PO-101", "Alder & Co", "Reporting", 5, 1450, 7250, "2026-11-03"],
    ["PO-102", "Brightline", "Reporting", 8, 1280, 10240, "2026-11-17"],
    ["PO-103", "Cobalt Systems", "Archive", 3, 1390, 4170, "2026-11-24"],
    ["PO-104", "Alder & Co", "Portal", 10, 1450, 14500, "2026-12-01"],
    ["PO-105", "Elm Academy", "Training", 2, 980, 1960, "2026-12-08"],
    ["PO-106", "Brightlne", "Portal", 6, 1280, 7680, "2026-12-14"],
    ["PO-107", "Cobalt Systems", "Archive", "tbc", 1390, "", "2026-12-15"],
    ["PO-108", "Elm Academy", "Training", 3, 980, 2940, "2026-12-16"],
  ];
  const rates = filled(
    rows.map((row) => row[4]),
    "_xlfn.XLOOKUP(B2,Suppliers!A:A,Suppliers!D:D)",
    "E2:E9",
    0,
  );
  // PO-106 reads another file instead.
  rates[5] = formula(1280, "[1]Rates!B4");
  const data = sheetData(
    [
      header(
        "Order",
        "Supplier",
        "Project",
        "Days",
        "Day rate",
        "Price",
        "Ordered on",
        "Note",
      ),
      ...rows.map(([no, supplier, project, days, , price, date], i) => [
        no,
        supplier,
        project,
        days,
        rates[i],
        price === ""
          ? ""
          : formula(price, i ? "" : 'IF(D2="","",D2*E2)', {
              shared: 1,
              ref: i ? undefined : "F2:F9",
            }),
        styled(day(date), DATE),
        no === "PO-106" ? "Rate from Prices.xlsx" : "",
      ]),
    ],
    strings,
  );
  return worksheet({
    dimension: "A1:H9",
    cols: [
      [1, 1, 10],
      [2, 2, 18],
      [3, 6, 12],
      [7, 7, 13],
      [8, 8, 24],
    ],
    data,
    after: `${MARGINS}<legacyDrawing r:id="rId1"/>`,
  });
}

function suppliers(strings) {
  const left = [
    ["Alder & Co", "Zurich", "Mia Keller", 1450, "A-17"],
    ["Brightline", "Basel", "Jonas Graf", 1280, "B-02"],
    ["Cobalt Systems", "Vienna", "Lena Huber", 1390, "C-11"],
    ["Delta Works", "Bern", "Noah Frank", 1100, "D-40"],
    ["Elm Academy", "Zurich", "Sara Vogt", 980, "E-08"],
  ];
  const right = [
    ["Alder & Co", "2025-01-01", 1380],
    ["Alder & Co", "2026-01-01", 1450],
    ["Brightline", "2026-03-01", 1280],
  ];
  const data = sheetData(
    [
      [
        ...header("Name", "City", "Contact", "Day rate", "Old code"),
        "",
        ...header("Supplier", "Since", "Rate"),
      ],
      ...left.map((row, i) => {
        const [supplier, since, rate] = right[i] ?? [];
        return supplier
          ? [...row, "", supplier, styled(day(since), DATE), rate]
          : row;
      }),
    ],
    strings,
  );
  return worksheet({
    dimension: "A1:I6",
    cols: [
      [1, 1, 18],
      [2, 3, 14],
      [4, 4, 10],
      [5, 5, 10, true],
      [6, 6, 4],
      [7, 7, 18],
      [8, 9, 12],
    ],
    data,
  });
}

function summary(strings) {
  const names = ["Reporting", "Archive", "Portal", "Training"];
  const sums = [17490, 4170, 22180, 4900];
  const total = sums.reduce((a, b) => a + b, 0);
  const ordered = filled(sums, "SUMIFS(Orders!F:F,Orders!C:C,A2)", "B2:B5", 0);
  const shares = filled(
    sums.map((sum) => sum / total),
    "B2/SUM(B$2:B$5)",
    "C2:C5",
    1,
    PERCENT,
  );
  return worksheet({
    dimension: "A1:C7",
    cols: [[1, 1, 24]],
    data: sheetData(
      [
        header("Project", "Ordered", "Share"),
        ...names.map((name, i) => [name, ordered[i], shares[i]]),
        [],
        ["Numbers before VAT", formula(7680, 'INDIRECT("Orders!F"&ROW())')],
      ],
      strings,
    ),
  });
}

const lists = (strings) =>
  worksheet({
    dimension: "A1:A4",
    data: sheetData(
      [header("Status"), ["Planned"], ["Running"], ["Closed"]],
      strings,
    ),
  });

const table = `${DECLARATION}<table xmlns="${MAIN}" id="1" name="tblProjects" displayName="tblProjects" ref="A4:F9" totalsRowCount="1"><autoFilter ref="A4:F8"/><tableColumns count="6"><tableColumn id="1" name="Project" totalsRowLabel="Total"/><tableColumn id="2" name="Owner"/><tableColumn id="3" name="Status"/><tableColumn id="4" name="Budget" totalsRowFunction="sum"/><tableColumn id="5" name="Ordered" totalsRowFunction="sum"/><tableColumn id="6" name="Left" totalsRowFunction="sum"/></tableColumns><tableStyleInfo name="TableStyleMedium2" showFirstColumn="0" showLastColumn="0" showRowStripes="1" showColumnStripes="0"/></table>`;

const comments = (ref, text) =>
  `${DECLARATION}<comments xmlns="${MAIN}"><authors><author>Bea Novak</author></authors><commentList><comment ref="${ref}" authorId="0"><text><r><t>${escape(text)}</t></r></text></comment></commentList></comments>`;

/** The note box Excel needs beside a comment; row and column from zero. */
const vml = (row, column) =>
  `<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel"><o:shapelayout v:ext="edit"><o:idmap v:ext="edit" data="1"/></o:shapelayout><v:shapetype id="_x0000_t202" coordsize="21600,21600" o:spt="202" path="m,l,21600r21600,l21600,xe"><v:stroke joinstyle="miter"/><v:path gradientshapeok="t" o:connecttype="rect"/></v:shapetype><v:shape id="_x0000_s1025" type="#_x0000_t202" style="position:absolute;margin-left:200pt;margin-top:20pt;width:108pt;height:60pt;z-index:1;visibility:hidden" fillcolor="#ffffe1" o:insetmode="auto"><v:fill color2="#ffffe1"/><v:shadow on="t" color="black" obscured="t"/><v:path o:connecttype="none"/><v:textbox/><x:ClientData ObjectType="Note"><x:MoveWithCells/><x:SizeWithCells/><x:AutoFill>False</x:AutoFill><x:Row>${row}</x:Row><x:Column>${column}</x:Column></x:ClientData></v:shape></xml>`;

const chartsheet = `${DECLARATION}<chartsheet xmlns="${MAIN}" xmlns:r="${RELS}"><sheetViews><sheetView workbookViewId="0"/></sheetViews>${MARGINS}<drawing r:id="rId1"/></chartsheet>`;

const drawing = `${DECLARATION}<xdr:wsDr xmlns:xdr="${SHEET_DRAWING}" xmlns:a="${DRAWING}"><xdr:absoluteAnchor><xdr:pos x="0" y="0"/><xdr:ext cx="9300000" cy="6070000"/><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="2" name="Chart 1"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="${CHART}"><c:chart xmlns:c="${CHART}" xmlns:r="${RELS}" r:id="rId1"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:absoluteAnchor></xdr:wsDr>`;

const chart = `${DECLARATION}<c:chartSpace xmlns:c="${CHART}" xmlns:a="${DRAWING}" xmlns:r="${RELS}"><c:chart><c:title><c:tx><c:rich><a:bodyPr/><a:p><a:r><a:t>Ordered by project</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/><c:plotArea><c:layout/><c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="0"/><c:ser><c:idx val="0"/><c:order val="0"/><c:tx><c:strRef><c:f>Projects!$E$4</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>Ordered</c:v></c:pt></c:strCache></c:strRef></c:tx><c:cat><c:strRef><c:f>Projects!$A$5:$A$8</c:f><c:strCache><c:ptCount val="4"/><c:pt idx="0"><c:v>Reporting</c:v></c:pt><c:pt idx="1"><c:v>Archive</c:v></c:pt><c:pt idx="2"><c:v>Portal</c:v></c:pt><c:pt idx="3"><c:v>Training</c:v></c:pt></c:strCache></c:strRef></c:cat><c:val><c:numRef><c:f>Projects!$E$5:$E$8</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="4"/><c:pt idx="0"><c:v>17490</c:v></c:pt><c:pt idx="1"><c:v>4170</c:v></c:pt><c:pt idx="2"><c:v>22180</c:v></c:pt><c:pt idx="3"><c:v>4900</c:v></c:pt></c:numCache></c:numRef></c:val></c:ser><c:axId val="1"/><c:axId val="2"/></c:barChart><c:catAx><c:axId val="1"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:crossAx val="2"/></c:catAx><c:valAx><c:axId val="2"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:majorGridlines/><c:numFmt formatCode="General" sourceLinked="1"/><c:crossAx val="1"/></c:valAx></c:plotArea><c:plotVisOnly val="1"/></c:chart></c:chartSpace>`;

const externalLink = `${DECLARATION}<externalLink xmlns="${MAIN}"><externalBook xmlns:r="${RELS}" r:id="rId1"><sheetNames><sheetName val="Rates"/></sheetNames><sheetDataSet><sheetData sheetId="0"><row r="4"><cell r="B4"><v>1280</v></cell></row></sheetData></sheetDataSet></externalBook></externalLink>`;

const SHEETS = [
  ["Projects", "worksheet"],
  ["Orders", "worksheet"],
  ["Suppliers", "worksheet"],
  ["Summary", "worksheet"],
  ["Lists", "worksheet", "hidden"],
  ["Chart", "chartsheet"],
];

const workbook = `${DECLARATION}<workbook xmlns="${MAIN}" xmlns:r="${RELS}"><workbookPr/><bookViews><workbookView/></bookViews><sheets>${SHEETS.map(
  ([name, , state], i) =>
    `<sheet name="${name}" sheetId="${i + 1}"${state ? ` state="${state}"` : ""} r:id="rId${i + 1}"/>`,
).join(
  "",
)}</sheets><externalReferences><externalReference r:id="rId9"/></externalReferences><definedNames><definedName name="_xlnm.Print_Area" localSheetId="0">Projects!$A$1:$F$9</definedName></definedNames><calcPr calcId="191029"/></workbook>`;

const workbookRels = relationships([
  ...[1, 2, 3, 4, 5].map((n) => ["worksheet", `worksheets/sheet${n}.xml`]),
  ["chartsheet", "chartsheets/sheet1.xml"],
  ["styles", "styles.xml"],
  ["sharedStrings", "sharedStrings.xml"],
  ["externalLink", "externalLinks/externalLink1.xml"],
]);

const override = (part, type) =>
  `<Override PartName="/${part}" ContentType="${TYPE}.${type}+xml"/>`;

const contentTypes = `${DECLARATION}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="vml" ContentType="${TYPE}.vmlDrawing"/>${[
  override("xl/workbook.xml", "spreadsheetml.sheet.main"),
  ...[1, 2, 3, 4, 5].map((n) =>
    override(`xl/worksheets/sheet${n}.xml`, "spreadsheetml.worksheet"),
  ),
  override("xl/chartsheets/sheet1.xml", "spreadsheetml.chartsheet"),
  override("xl/styles.xml", "spreadsheetml.styles"),
  override("xl/sharedStrings.xml", "spreadsheetml.sharedStrings"),
  override("xl/tables/table1.xml", "spreadsheetml.table"),
  override("xl/comments1.xml", "spreadsheetml.comments"),
  override("xl/comments2.xml", "spreadsheetml.comments"),
  override("xl/drawings/drawing1.xml", "drawing"),
  override("xl/charts/chart1.xml", "drawingml.chart"),
  override("xl/externalLinks/externalLink1.xml", "spreadsheetml.externalLink"),
].join("")}</Types>`;

export function buildBudget2027() {
  const strings = stringTable();
  const sheets = [projects, orders, suppliers, summary, lists].map((build) =>
    build(strings),
  );
  return zip([
    ["[Content_Types].xml", contentTypes],
    ["_rels/.rels", relationships([["officeDocument", "xl/workbook.xml"]])],
    ["xl/workbook.xml", workbook],
    ["xl/_rels/workbook.xml.rels", workbookRels],
    ["xl/styles.xml", styles],
    ["xl/sharedStrings.xml", strings.xml()],
    ...sheets.map((xml, i) => [`xl/worksheets/sheet${i + 1}.xml`, xml]),
    [
      "xl/worksheets/_rels/sheet1.xml.rels",
      relationships([
        ["vmlDrawing", "../drawings/vmlDrawing1.vml"],
        ["comments", "../comments1.xml"],
        ["table", "../tables/table1.xml"],
      ]),
    ],
    [
      "xl/worksheets/_rels/sheet2.xml.rels",
      relationships([
        ["vmlDrawing", "../drawings/vmlDrawing2.vml"],
        ["comments", "../comments2.xml"],
      ]),
    ],
    ["xl/tables/table1.xml", table],
    ["xl/comments1.xml", comments("A6", "Check the scope with Ada.")],
    ["xl/comments2.xml", comments("H7", "Ask for the current price list.")],
    ["xl/drawings/vmlDrawing1.vml", vml(5, 0)],
    ["xl/drawings/vmlDrawing2.vml", vml(6, 7)],
    ["xl/chartsheets/sheet1.xml", chartsheet],
    [
      "xl/chartsheets/_rels/sheet1.xml.rels",
      relationships([["drawing", "../drawings/drawing1.xml"]]),
    ],
    ["xl/drawings/drawing1.xml", drawing],
    [
      "xl/drawings/_rels/drawing1.xml.rels",
      relationships([["chart", "../charts/chart1.xml"]]),
    ],
    ["xl/charts/chart1.xml", chart],
    ["xl/externalLinks/externalLink1.xml", externalLink],
    [
      "xl/externalLinks/_rels/externalLink1.xml.rels",
      relationships([["externalLinkPath", "Prices.xlsx", "External"]]),
    ],
  ]);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  writeFileSync(FIXTURE, buildBudget2027());
