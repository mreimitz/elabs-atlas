/**
 * DG-562: the highlighted series of a combined chart stands out whatever its place in the data.
 * Some of the theme's chart colours are greys, as the series around a highlight are, so the
 * highlighted one has the emphasis colour: in the colour key, the key figure, the line, its end
 * point and the part that draws this series alone. Without a highlight every series keeps the
 * colour of its place.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/chart-highlight-colour.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { chartFrom, readSheet } from "./helpers/chart-sheet-mount.mjs";

const KEYS = ["north", "south", "east", "west", "coast", "hills"];
const EMPHASIS = "var(--atlas-wp-teal-ink, var(--chart-accent))";
const CONTEXT = "var(--chart-mono-2, var(--muted-foreground))";

/** Six series: a line of each, the columns of one, and that one's latest value. */
const chartOf = (shown, emphasis) =>
  chartFrom({
    chart: 1,
    title: "Orders",
    form: "line",
    data: {
      columns: [
        { key: "month", label: "Month", type: "date" },
        ...KEYS.map((key) => ({ key, label: key, type: "number" })),
      ],
      rows: ["2026-01", "2026-02", "2026-03"].map((month, row) => [
        month,
        ...KEYS.map((_, index) => 20 + index * 10 + row * 3),
      ]),
    },
    encoding: { x: "month", y: KEYS },
    text: { headline: { text: "Orders by region" } },
    emphasis,
    parts: [
      { id: "latest", kind: "figure", value: "latest", series: shown },
      { id: "lines", kind: "chart", width: "half" },
      {
        id: "alone",
        kind: "chart",
        width: "half",
        form: "columns",
        series: shown,
      },
    ],
  });

/** A colour as the browser reads it here: a variable set on an element around it is followed. */
function inkOf(element, value) {
  const name = /^var\((--[\w-]+)\)$/.exec(value ?? "")?.[1];
  for (let at = element; name && at; at = at.parentElement) {
    const set = at.style?.getPropertyValue(name);
    if (set) return set;
  }
  return value;
}

/** The colours drawn, by where: in the key, the figure, the lines, their end points, the columns. */
function inks(sheet) {
  const all = (selector, from = sheet) => [...from.querySelectorAll(selector)];
  const swatches = (around) =>
    all(`${around} [data-part="chart-swatch"]`).map(
      (swatch) => swatch.style.background,
    );
  const [bars] = all('[data-part="chart-auto"]');
  const strokes = all("svg path[stroke]").map((line) =>
    line.getAttribute("stroke"),
  );
  return {
    key: swatches('[data-part="chart-colour-key"]'),
    figure: swatches('[data-part="chart-figure"]'),
    dots: all('[data-part="chart-end-dots"] circle').map((dot) =>
      dot.getAttribute("fill"),
    ),
    lines: strokes.filter((stroke) => stroke.startsWith("var(--")),
    bars: all("svg rect[rx]", bars).map((bar) =>
      inkOf(bar, bar.getAttribute("fill")),
    ),
  };
}

for (const [place, key] of [
  ["third", "east"],
  ["sixth", "hills"],
])
  test(`a highlight on the ${place} series has the emphasis colour in every part`, async () => {
    const drawn = await readSheet(
      chartOf(key, { mode: "pick", pick: key }),
      900,
      inks,
    );
    const toned = KEYS.map((each) => (each === key ? EMPHASIS : CONTEXT));
    assert.deepEqual(drawn, {
      key: toned,
      figure: [EMPHASIS],
      dots: toned,
      // The highlighted line is drawn last, over the others.
      lines: [...KEYS.slice(1).map(() => CONTEXT), EMPHASIS],
      bars: [EMPHASIS, EMPHASIS, EMPHASIS],
    });
  });

test("without a highlight every series has the colour of its place in every part", async () => {
  const drawn = await readSheet(chartOf("east", { mode: "off" }), 900, inks);
  const placed = KEYS.map((_, index) => `var(--chart-${index + 1})`);
  assert.deepEqual(drawn, {
    key: placed,
    figure: ["var(--chart-3)"],
    dots: placed,
    lines: placed,
    bars: ["var(--chart-3)", "var(--chart-3)", "var(--chart-3)"],
  });
});
