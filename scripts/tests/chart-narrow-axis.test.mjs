/**
 * DG-562: a narrow chart keeps the numbers on its value axis. The chart library leaves them out
 * of a chart under 480 px unless it is told otherwise, and gridlines without numbers say nothing.
 * The sheet is mounted at a phone's width, with every box reporting that width.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/chart-narrow-axis.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  chartFrom,
  numbersIn,
  readDrawing,
} from "./helpers/chart-sheet-mount.mjs";

const chartOf = (form) =>
  chartFrom({
    chart: 1,
    title: "Orders",
    form,
    data: {
      columns: [
        { key: "month", label: "Month", type: "date" },
        { key: "orders", label: "Orders", type: "number" },
      ],
      rows: [
        ["2026-01", 100],
        ["2026-02", 240],
        ["2026-03", 310],
      ],
    },
    encoding: { x: "month", y: "orders" },
    text: { headline: { text: "Orders tripled" } },
    parts: [{ id: "chart", kind: "chart", width: "full" }],
  });

for (const form of ["columns", "area"])
  test(`${form}: the value axis has its numbers on a phone as on a wide page`, async () => {
    const wide = await readDrawing(chartOf(form), 900, numbersIn);
    assert.ok(wide.length >= 3, `wide: ${wide}`);
    const narrow = await readDrawing(chartOf(form), 342, numbersIn);
    assert.ok(narrow.length >= 3, `narrow: ${narrow}`);
    assert.ok(narrow.includes(0) && Math.max(...narrow) >= 300, `${narrow}`);
  });
