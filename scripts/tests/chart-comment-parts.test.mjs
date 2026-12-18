/**
 * DG-557: a comment on a placed chart keeps to its bar. The drawn bars say by name what they stand
 * for, whatever order they are drawn in, and the names are those a converted comment carries
 * (`server/managed/chart-comment-anchors.mjs`): the text in the chart's data, the series' label.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/chart-comment-parts.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  chartFrom,
  GROWN,
  loadSource,
  readSheet,
} from "./helpers/chart-sheet-mount.mjs";

const { placedChartMarks, placedChartPartAt } = await loadSource(
  "src/interaction/document-targets.ts",
);

const chartOf = (form, rows, rest = {}) =>
  chartFrom({
    chart: 1,
    title: "Orders",
    form,
    data: {
      columns: [
        { key: "depot", label: "Depot", type: "text" },
        { key: "web", label: "Web", type: "number" },
        { key: "shop", label: "Shop", type: "number" },
      ],
      rows,
    },
    encoding: { x: "depot", y: ["web", "shop"] },
    text: { headline: { text: "Orders by depot" } },
    parts: [{ id: "chart", kind: "chart", width: "full" }],
    ...rest,
  });

/** How long each value's bar is drawn, read through the names; and the name read back from it. */
const lengths = (side, rows) => (sheet) =>
  rows.map(([category, ...values]) =>
    ["Web", "Shop"].slice(0, values.length).map((series) => {
      const bars = placedChartMarks(sheet, { series, category });
      assert.ok(bars.length < 2, `${series} of ${category} is one bar at most`);
      if (bars.length === 0) return null;
      const part = placedChartPartAt(sheet, bars);
      assert.deepEqual(
        { series: part.series, category: part.category },
        { series, category },
        "a right-click on the bar names it again",
      );
      return Number.parseFloat(bars[0].getAttribute(side));
    }),
  );

const ROWS = [
  ["Harbour", 100, 400],
  ["Airport", 300, null],
  ["Old Town", 200, 50],
];

/** Each bar is as long as its own value, so the names are on the right bars. */
function inScale(drawn, rows) {
  const unit = drawn[0][0] / rows[0][1];
  rows.forEach(([name, ...values], row) =>
    values.forEach((value, at) => {
      if (value === null) return assert.equal(drawn[row][at], null, name);
      assert.ok(
        Math.abs(drawn[row][at] - value * unit) < 1.5,
        `${name}: ${drawn[row][at]} for ${value} at ${unit} a piece`,
      );
    }),
  );
}

for (const [form, side] of [
  ["grouped-bars", "height"],
  ["stacked-bars", "height"],
])
  test(`${form}: every bar is found by its names, and a missing value has none`, async () => {
    const drawn = await readSheet(
      chartOf(form, ROWS),
      900,
      lengths(side, ROWS),
      GROWN,
    );
    inScale(drawn, ROWS);
  });

for (const [form, side] of [
  ["columns", "height"],
  ["bars", "width"],
])
  test(`${form}: bars sorted by value keep their names`, async () => {
    const rows = ROWS.map(([name, web]) => [name, web]);
    const drawn = await readSheet(
      chartOf(form, rows, {
        data: {
          columns: [
            { key: "depot", label: "Depot", type: "text" },
            { key: "web", label: "Web", type: "number" },
          ],
          rows,
        },
        encoding: { x: "depot", y: "web" },
        design: { sort: "desc" },
      }),
      900,
      lengths(side, rows),
      GROWN,
    );
    inScale(drawn, rows);
  });

test("a category without a series is every bar of it; a name the chart has not is none", async () => {
  const [harbour, web, gone] = await readSheet(
    chartOf("grouped-bars", ROWS),
    900,
    (sheet) =>
      [
        { category: "Harbour" },
        { series: "Web" },
        { series: "Web", category: "Station" },
      ].map((part) => placedChartMarks(sheet, part).length),
  );
  assert.deepEqual([harbour, web, gone], [2, 3, 0]);
});

test("bars below zero are drawn by another element and keep their names", async () => {
  const rows = [
    ["Harbour", -100, 400],
    ["Airport", 300, -150],
  ];
  const drawn = await readSheet(
    chartOf("grouped-bars", rows),
    900,
    (sheet) =>
      rows.map(([category]) =>
        ["Web", "Shop"].map((series) => {
          const bars = placedChartMarks(sheet, { series, category });
          assert.equal(bars.length, 1, `${series} of ${category}`);
          assert.equal(placedChartPartAt(sheet, bars).category, category);
          return bars[0].localName;
        }),
      ),
    GROWN,
  );
  assert.deepEqual(drawn, [
    ["path", "rect"],
    ["rect", "path"],
  ]);
});

test("bars in groups, which have headings between them, keep their names", async () => {
  const rows = [
    ["Harbour", 100, "Coast"],
    ["Airport", 300, "Inland"],
    ["Old Town", 200, "Coast"],
  ];
  const drawn = await readSheet(
    chartOf("bars", rows, {
      data: {
        columns: [
          { key: "depot", label: "Depot", type: "text" },
          { key: "web", label: "Web", type: "number" },
          { key: "area", label: "Area", type: "text" },
        ],
        rows,
      },
      encoding: { x: "depot", y: "web" },
      design: { groupBy: "area" },
    }),
    900,
    (sheet) => {
      assert.match(sheet.textContent, /Inland/, "the groups have headings");
      return lengths(
        "width",
        rows.map((row) => row.slice(0, 2)),
      )(sheet);
    },
    GROWN,
  );
  inScale(
    drawn,
    rows.map((row) => row.slice(0, 2)),
  );
});

test("two rows of one name: neither is named by it, the others are", async () => {
  const rows = [
    ["Harbour", 100],
    ["Airport", 240],
    ["Harbour", 310],
  ];
  const found = await readSheet(
    chartOf("columns", rows, {
      data: {
        columns: [
          { key: "depot", label: "Depot", type: "text" },
          { key: "web", label: "Web", type: "number" },
        ],
        rows,
      },
      encoding: { x: "depot", y: "web" },
    }),
    900,
    (sheet) =>
      ["Harbour", "Airport"].map(
        (category) => placedChartMarks(sheet, { category }).length,
      ),
  );
  assert.deepEqual(found, [0, 1]);
});

test("a date is named as the data holds it, not as the axis writes it", async () => {
  const rows = [
    ["2026-01-01", 100],
    ["2026-02-01", 240],
  ];
  const found = await readSheet(
    chartOf("columns", rows, {
      data: {
        columns: [
          { key: "depot", label: "Month", type: "date" },
          { key: "web", label: "Web", type: "number" },
        ],
        rows,
      },
      encoding: { x: "depot", y: "web" },
    }),
    900,
    (sheet) => placedChartMarks(sheet, { category: "2026-02-01" }).length,
  );
  assert.equal(found, 1);
});

test("the names travel with a copy of the drawing, as the paged view shows it", async () => {
  const found = await readSheet(
    chartOf("grouped-bars", ROWS),
    900,
    (sheet) =>
      placedChartMarks(sheet.cloneNode(true), {
        series: "Shop",
        category: "Old Town",
      }).length,
  );
  assert.equal(found, 1);
});
