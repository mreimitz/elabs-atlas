/**
 * DG-555: what the chart Create step decides (src/chart/chart-create-model.mjs). A form is
 * found by a common name; pasted data marks the forms that fit it, with the reason; the new
 * chart's text is the chosen arrangement in the chosen form, on the author's data when pasted,
 * and always a valid chart.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { crc32 } from "node:zlib";
import {
  formFit,
  houseChartText,
  newChartText,
  readChartFile,
  readPasted,
  readTable,
  searchForms,
} from "../../src/chart/chart-create-model.mjs";
import { CHART_FORMS } from "../../src/spec/chart-schema.mjs";
import { TREE_FORM } from "../../src/spec/chart-tree.mjs";
import { loadChart } from "../../src/spec/chart-source.mjs";
import {
  CHART_CARD_STARTERS,
  CHART_STARTERS,
} from "../../src/spec/chart-starters.mjs";

const REGIONS = "Region,2024,2025\nNorth,120,140\nSouth,90,110\nWest,60,85";
const MONTHS =
  "Month\tSales\tCost\n2026-01\t10\t5\n2026-02\t12\t6\n2026-03\t9\t7";
const DAYS =
  "Day,Team,Score\n2026-01-01,A,3\n2026-01-01,B,4\n2026-01-02,A,5\n2026-01-02,B,2";
const profileOf = (text) => readPasted(text).profile;

test("a form is found by its common names, not only by its label", () => {
  assert.deepEqual(
    searchForms("cascade").map((form) => form.id),
    ["waterfall", "bridge-subtotals"],
  );
  assert.ok(searchForms("bridge").some((form) => form.id === "waterfall"));
  assert.deepEqual(
    searchForms("spider").map((form) => form.id),
    ["radar"],
  );
  assert.deepEqual(
    searchForms("Dumbbell").map((form) => form.id),
    ["two-point-rows"],
  );
  // A label match comes before a match on another name.
  assert.equal(searchForms("pie")[0].id, "pie");
  assert.equal(searchForms("").length, CHART_FORMS.length);
  assert.deepEqual(searchForms("no such chart"), []);
});

test("pasted data marks the forms that fit it, with the reason in plain words", () => {
  const months = profileOf(MONTHS);
  assert.deepEqual(formFit("line", months), {
    fits: true,
    reason:
      "Your data has one date column and two number columns, 3 rows: line fits.",
  });
  assert.deepEqual(formFit("pie", months), {
    fits: false,
    reason:
      "Pie may not fit: it needs a text column, a number column and at most 8 rows. Your data has one date column and two number columns, 3 rows.",
  });
  const regions = profileOf(REGIONS);
  assert.equal(formFit("bars", regions).fits, true);
  assert.equal(formFit("grouped-bars", regions).fits, true);
  assert.equal(formFit("line", regions).fits, false);
  assert.equal(formFit("radar", regions).fits, false);
  // A long table counts the series of its group column.
  const days = profileOf(DAYS);
  assert.equal(days.series, 2);
  assert.equal(formFit("stacked-area", days).fits, true);
  assert.equal(formFit("calendar", days).fits, true);
  assert.equal(formFit("calendar", months).fits, false);
  // No mark where the question does not apply.
  assert.equal(formFit("slope", regions).fits, null);
  assert.equal(formFit("line", null).fits, null);
  assert.match(
    formFit("target-bullet", regions).reason,
    /pasted data is not used/,
  );
});

test("pasted data that cannot make a chart is refused with the reason", () => {
  assert.deepEqual(readPasted("  "), { table: null, profile: null, error: "" });
  assert.match(readPasted("Value\n3\n5").error, /two columns or more/);
  assert.match(readPasted("Region,Total").error, /no rows of values/);
  assert.match(
    newChartText({ form: "bars", pasted: "Value\n3\n5" }).error,
    /two columns or more/,
  );
});

test("without data the arrangement is kept as written, under the chart's name", () => {
  const made = newChartText({ form: "line", name: "Delivery by region" });
  assert.equal(made.error, "");
  const loaded = loadChart(made.text);
  assert.deepEqual(loaded.diagnostics, []);
  assert.equal(loaded.chart.title, "Delivery by region");
  assert.deepEqual(loaded.chart, {
    ...loadChart(CHART_STARTERS["chart-only"]).chart,
    title: "Delivery by region",
  });
  const bars = loadChart(
    newChartText({ form: "bars", start: "figures-above", name: "N" }).text,
  ).chart;
  assert.equal(bars.form, "bars");
  assert.equal(bars.parts.filter((part) => part.kind === "figure").length, 4);
});

test("on pasted data the sample's target, steps, panels and note words are gone", () => {
  const made = newChartText({
    form: "bars",
    start: "figures-and-note",
    pasted: REGIONS,
    name: "Revenue by region",
  });
  assert.equal(made.error, "");
  const { chart, diagnostics } = loadChart(made.text);
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(
    chart.data.columns.map((column) => column.label),
    ["Region", "2024", "2025"],
  );
  assert.deepEqual(chart.encoding, {
    x: "region",
    y: ["c_2024", "c_2025"],
    series: null,
  });
  assert.deepEqual(chart.marks, []);
  assert.deepEqual(chart.steps ?? [], []);
  assert.equal(chart.panels ?? null, null);
  assert.equal(chart.emphasis.mode, "off");
  assert.equal(chart.text.headline.text, "Revenue by region");
  assert.equal(chart.text.subheader.text, "2024 and 2025 by Region.");
  assert.equal(chart.text.source.text, "Source: pasted data.");
  assert.doesNotMatch(made.text, /South is the only region|below-count|target/);
});

test("every form that can be created makes a valid chart from every arrangement and data", () => {
  for (const form of CHART_FORMS) {
    for (const start of Object.keys(CHART_STARTERS)) {
      for (const pasted of ["", REGIONS, MONTHS, DAYS]) {
        const made = newChartText({ form: form.id, start, pasted, name: "C" });
        if (!form.valid) {
          assert.match(made.error, /cannot be created yet/, form.id);
          continue;
        }
        // DG-565: a driver tree reads its tree from the data; data without one is refused,
        // saying what the tree needs.
        if (form.id === TREE_FORM && pasted) {
          assert.match(made.error, /naming each item's parent/, start);
          continue;
        }
        // Part D: a plain tree too; a flow or network reads links, which the sample regions,
        // months and days are not (one text column at most).
        if (form.id === "tree" && pasted) {
          assert.match(made.error, /naming each item's parent/, start);
          continue;
        }
        if ((form.id === "flow" || form.id === "network") && pasted) {
          assert.match(made.error, /reads one row per link/, start);
          continue;
        }
        assert.equal(made.error, "", `${form.id} ${start}`);
        const loaded = loadChart(made.text);
        assert.deepEqual(loaded.diagnostics, [], `${form.id} ${start}`);
        assert.equal(loaded.chart.form, form.id);
        assert.equal(loaded.chart.title, "C");
      }
    }
  }
});

test("DG-565: a driver tree is made from pasted rows that name each item's parent", () => {
  const made = newChartText({
    form: TREE_FORM,
    pasted:
      "Item,Parent,Operator,2025\nProfit,,,\nRevenue,Profit,+,100\nCosts,Profit,-,60",
    name: "Mine",
  });
  assert.equal(made.error, "");
  const { chart, diagnostics } = loadChart(made.text);
  assert.deepEqual(diagnostics, []);
  assert.equal(chart.tree.parent, "parent");
  assert.equal(chart.tree.operator, "operator");
  assert.equal(chart.encoding.series, null);
});

test("a house template replaces the arrangement and takes the chosen form", () => {
  const template = CHART_STARTERS["figures-above"].replace(
    "title: On-time delivery 2026",
    "title: House template",
  );
  const same = newChartText({ form: "line", template, name: "Mine" });
  assert.deepEqual(loadChart(same.text).chart, {
    ...loadChart(template).chart,
    title: "Mine",
  });
  const other = loadChart(
    newChartText({ form: "columns", template, name: "Mine" }).text,
  ).chart;
  assert.equal(other.form, "columns");
  assert.equal(other.parts.filter((part) => part.kind === "figure").length, 4);
  assert.match(
    newChartText({ form: "line", template: "chart: 1\n", name: "x" }).error,
    /./,
  );
});

// ---------------------------------------------------------------- DG-580: the person's own table

/** A workbook of plain sheets, `sheets` being each sheet's rows of text, as a real .xlsx file. */
function workbook(sheets) {
  const NS =
    'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const REL =
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const each = (make) => sheets.map((rows, at) => make(at + 1, rows)).join("");
  const files = {
    "_rels/.rels": `<Relationships><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `<workbook ${NS}><sheets>${each((n) => `<sheet name="S${n}" sheetId="${n}" r:id="rId${n}"/>`)}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships>${each((n) => `<Relationship Id="rId${n}" Type="${REL}/worksheet" Target="worksheets/sheet${n}.xml"/>`)}</Relationships>`,
  };
  sheets.forEach((rows, at) => {
    const cells = (row, r) =>
      row
        .map(
          (value, c) =>
            `<c r="${"ABCDEF"[c]}${r + 1}" t="inlineStr"><is><t>${value}</t></is></c>`,
        )
        .join("");
    files[`xl/worksheets/sheet${at + 1}.xml`] =
      `<worksheet ${NS}><sheetData>${rows.map((row, r) => `<row r="${r + 1}">${cells(row, r)}</row>`).join("")}</sheetData></worksheet>`;
  });
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text, "utf8");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt32LE(crc32(raw), 14);
    local.writeUInt32LE(raw.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt32LE(crc32(raw), 16);
    central.writeUInt32LE(raw.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, Buffer.from(name), raw);
    centrals.push(central, Buffer.from(name));
    offset += 30 + name.length + raw.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return new File([...locals, directory, end], "book.xlsx");
}
const HOUSE_CARD = `# a comment only the house template has\n${Object.values(CHART_CARD_STARTERS)[0]}`;

test("a table makes the same chart as the pasted text it was read from, and wins over it", () => {
  const { table } = readPasted(REGIONS);
  const made = newChartText({ form: "bars", table, name: "Orders" });
  assert.equal(made.error, "");
  assert.equal(
    made.text,
    newChartText({ form: "bars", pasted: REGIONS, name: "Orders" }).text,
  );
  assert.equal(
    newChartText({ form: "bars", table, pasted: MONTHS, name: "Orders" }).text,
    made.text,
  );
});

test("a chart from a file names the file as its source", () => {
  const { table } = readPasted(REGIONS);
  const made = newChartText({ form: "bars", table, source: "orders.csv" });
  assert.equal(
    loadChart(made.text).chart.text.source.text,
    "Source: orders.csv.",
  );
});

test("a table needs two columns and a row, as pasted data does", () => {
  const { table } = readPasted(REGIONS);
  assert.deepEqual(readTable(table).profile, profileOf(REGIONS));
  const narrow = { ...table, columns: table.columns.slice(0, 1) };
  assert.match(readTable(narrow).error, /two columns or more/);
  assert.match(readTable({ ...table, rows: [] }).error, /no rows of values/);
  assert.match(
    newChartText({ form: "bars", table: narrow }).error,
    /two columns or more/,
  );
});

test("data that would make the chart larger than a chart may be is refused in words", () => {
  const { table } = readPasted(REGIONS);
  // Every cell and the number of rows are within their limits; the whole chart is not.
  const columns = [
    ...table.columns,
    { key: "note", label: "Note", type: "text" },
  ];
  const rows = Array.from({ length: 5000 }, (_, at) => [
    `${at} ${"name ".repeat(36)}`.trim(),
    at,
    at,
    "note ".repeat(38).trim(),
  ]);
  const made = newChartText({ form: "bars", table: { columns, rows } });
  assert.equal(made.text, "");
  assert.match(made.error, /too large for one chart/);
});

test("a card from a house template keeps the template's own form and text", () => {
  const { table } = readPasted(REGIONS);
  const card = houseChartText({ template: HOUSE_CARD, table, name: "Pace" });
  assert.equal(card.error, "");
  assert.equal(
    loadChart(card.text).chart.form,
    loadChart(HOUSE_CARD).chart.form,
  );
  assert.equal(loadChart(card.text).chart.title, "Pace");
  assert.match(card.text, /a comment only the house template has/);
});

test("a drawn house template keeps its form and draws the person's table", () => {
  const template = newChartText({ form: "columns", name: "House" }).text;
  const bare = houseChartText({ template, table: null, name: "Mine" });
  assert.deepEqual(loadChart(bare.text).chart, {
    ...loadChart(template).chart,
    title: "Mine",
  });
  const { table } = readPasted(MONTHS);
  const chart = loadChart(
    houseChartText({ template, table, name: "Mine" }).text,
  ).chart;
  assert.equal(chart.form, "columns");
  assert.deepEqual(chart.data.rows, table.rows);
  assert.match(
    houseChartText({ template: "chart: 1\n", table: null, name: "x" }).error,
    /./,
  );
});

test("a chart file is read from CSV, or from a workbook's first sheet that has a table", async () => {
  const csv = await readChartFile(new File([REGIONS], "orders.csv"));
  assert.equal(csv.error, "");
  assert.deepEqual(csv.table.rows, readPasted(REGIONS).table.rows);
  const sheet = REGIONS.split("\n").map((line) => line.split(","));
  const book = await readChartFile(workbook([[], [["Notes"]], sheet]));
  assert.equal(book.error, "");
  assert.equal(book.table.rows.length, 3);
});

test("a chart file that holds no table says why", async () => {
  for (const file of [
    new File(["%PDF-1.4"], "a.pdf"),
    new File([""], "empty.csv"),
    workbook([[]]),
  ]) {
    const read = await readChartFile(file);
    assert.equal(read.table, null, file.name);
    assert.match(read.error, /^“.+”: ./, file.name);
  }
});

test("a chart file with only a header row is not called pasted", async () => {
  const { error } = await readChartFile(new File(["Region,Total"], "new.csv"));
  assert.match(error, /no rows of values/);
  assert.doesNotMatch(error, /pasted/);
});
