/**
 * DG-562: a chart without a preview width is laid out for the width of the place it stands in
 * (a page, a text column, a slide region, a phone), not for the screen, and follows it when it
 * changes. Both sheets do: the drawn chart's and the key-figure cards'.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/chart-place-width.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadChart } from "../../src/spec/chart-source.mjs";
import { CHART_CARD_STARTERS } from "../../src/spec/chart-card-starters.mjs";
import { CHART_STARTERS } from "../../src/spec/chart-starters.mjs";
import { readPlaced } from "./helpers/chart-sheet-mount.mjs";

const sheet = (host) => host.querySelector('[data-part="chart-sheet"]');
const size = (host) => sheet(host).dataset.width;

test("a placed chart takes the layout of its place's width and follows it", async () => {
  const { chart } = loadChart(CHART_STARTERS["two-charts"]);
  const read = (host) => [
    size(host),
    sheet(host).style.maxWidth,
    host.querySelector('[data-part-id="chart-south"]').style.gridColumn,
  ];
  const [wide, column, phone, again] = await readPlaced(
    chart,
    [928, 632, 342, 928],
    read,
  );
  assert.deepEqual(wide, ["full", "", "span 6 / span 6"]);
  assert.deepEqual(column, ["column", "", "span 12 / span 12"]);
  assert.deepEqual(phone, ["phone", "", "span 12 / span 12"]);
  assert.deepEqual(again, wide);
});

test("the first drawing already has the size of the place", async () => {
  const { chart } = loadChart(CHART_STARTERS["chart-only"]);
  assert.deepEqual(await readPlaced(chart, [342], size), ["phone"]);
  // Not laid out (a closed tab): the full page until there is a width.
  assert.deepEqual(await readPlaced(chart, [0, 632, 0], size), [
    "full",
    "column",
    "column",
  ]);
});

test("a row of a narrow size starts on a line of its own", async () => {
  const { chart } = loadChart(CHART_STARTERS["figures-and-note"]);
  const [starts] = await readPlaced(chart, [342], (host) =>
    [...host.querySelectorAll("[data-part-id]")].map(
      (node) => node.style.gridColumn,
    ),
  );
  assert.ok(starts[0].startsWith("span 6"));
  assert.ok(starts.some((value) => value.startsWith("1 / span")));
});

test("key-figure cards follow the width of their place too", async () => {
  const { chart } = loadChart(Object.values(CHART_CARD_STARTERS)[0]);
  assert.deepEqual(await readPlaced(chart, [928, 632, 342], size), [
    "full",
    "column",
    "phone",
  ]);
});
