/**
 * DG-554: what search indexes of a chart (src/spec/search-fields.ts and
 * src/spec/search-parts.ts). The chart is one `card` part named by its title; its body is the
 * headline, subheader and source texts and the column labels. The data rows, marks, parts and
 * design options are not indexed.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { CHART_STARTERS } from "../../src/spec/chart-starters.mjs";
import { loadChart } from "../../src/spec/chart-source.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}/${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { searchPartsOfText } = await load("src/spec/search-parts.ts");
const { searchIndexText, CHART_KIND } = await load("src/spec/search-fields.ts");

const starter = CHART_STARTERS["chart-only"];

test("the chart kind's id is the server's", () => {
  assert.equal(CHART_KIND, "chart");
});

test("a chart is one card part: its title, its three texts and its column labels", () => {
  const { chart, diagnostics } = loadChart(starter);
  assert.deepEqual(diagnostics, []);
  const parts = searchPartsOfText(starter, "chart");
  assert.equal(parts.length, 1);
  assert.equal(parts[0].type, "card");
  assert.equal(parts[0].label, chart.title);
  const body = parts[0].body;
  for (const slot of ["headline", "subheader", "source"]) {
    const text = chart.text[slot]?.text;
    if (text) assert.ok(body.includes(text), slot);
  }
  for (const column of chart.data.columns)
    if (column.label) assert.ok(body.includes(column.label), column.key);
});

test("a chart's index text finds a headline word and a column label, never a data value", () => {
  const text = starter
    .replace("label: Month", "label: Zeitraum")
    .replace("label: Region", "label: Vertriebsgebiet")
    .replace("label: On-time delivery", "label: Kennzahl")
    .replace("Share of orders delivered on time", "Abwanderung steigt")
    .replace("Source: sample data", "Quelle Kundenregister")
    .replaceAll("Islands", "Nordwind");
  assert.deepEqual(loadChart(text).diagnostics, []);
  // The index text is folded as the matcher folds a query word.
  const index = searchIndexText(text, "chart");
  for (const word of [
    "Abwanderung",
    "Kundenregister",
    "Zeitraum",
    "Vertriebsgebiet",
    "Kennzahl",
  ])
    assert.ok(index.includes(word.toLowerCase()), word);
  assert.ok(!index.includes("nordwind"), "a row's value is not indexed");
});

test("a chart text that is not YAML is indexed as nothing rather than throwing", () => {
  assert.doesNotThrow(() => searchPartsOfText("chart: [", "chart"));
  assert.doesNotThrow(() => searchIndexText("chart: [", "chart"));
});
