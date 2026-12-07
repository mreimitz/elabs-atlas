/**
 * A stream has no value axis: its bands are shifted at every x value, so no height on it is a
 * value. On a chart's own sheet (the reader, the editor, a slide, a placed chart and print all
 * draw it) and in a chart block written in a document, the axis, its grid lines and the marks
 * placed by a value are left out, with the chart library drawing for real. No style sheet is
 * loaded here: an element counts as left out when a class around it hides it.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/chart-stream-axis.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { addMark } from "../../src/chart/chart-edit.mjs";
import {
  chartFrom,
  readBlock,
  readDrawing,
} from "./helpers/chart-sheet-mount.mjs";

const ROWS = [
  ["2026-01", 10, 90, 30],
  ["2026-02", 20, 80, 40],
  ["2026-03", 30, 70, 50],
  ["2026-04", 40, 60, 60],
];
const sheetOf = (form) =>
  chartFrom({
    chart: 1,
    title: "Orders",
    form,
    data: {
      columns: [
        { key: "month", label: "Month", type: "date" },
        { key: "north", label: "North", type: "number" },
        { key: "south", label: "South", type: "number" },
        { key: "west", label: "West", type: "number" },
      ],
      rows: ROWS,
    },
    encoding: { x: "month", y: ["north", "south", "west"] },
    marks: [
      { id: "target", kind: "reference-line", value: 70, label: "Target" },
      {
        id: "normal",
        kind: "range",
        axis: "y",
        from: 20,
        to: 40,
        label: "Normal",
      },
      {
        id: "campaign",
        kind: "range",
        axis: "x",
        from: "2026-02",
        to: "2026-03",
        label: "Campaign",
      },
    ],
    parts: [{ id: "chart", kind: "chart", width: "full" }],
  });

/** Whether an element around `element`, up to `top`, hides it with a `[&_selector]:hidden`. */
function hidden(element, top) {
  for (
    let around = element.parentElement;
    around;
    around = around.parentElement
  ) {
    for (const name of around.classList) {
      const selector = /^\[&_(.+)\]:hidden$/.exec(name)?.[1];
      if (selector && element.matches(selector)) return true;
    }
    if (around === top) break;
  }
  return false;
}

const read = (drawing) => {
  const shown = (selector) =>
    [...drawing.querySelectorAll(selector)].filter(
      (element) => !hidden(element, drawing),
    ).length;
  return {
    axes: shown('[data-slot="y-axis"]'),
    grids: shown("[data-grid-mode]"),
    areas: drawing.querySelectorAll('path[fill="transparent"]').length,
    // The words drawn in the plot, without the text written for a screen reader.
    words: [...drawing.querySelectorAll("svg text, svg tspan")]
      .map((node) => node.textContent)
      .join(" "),
  };
};

const SURFACES = {
  "a chart's sheet": (form) => readDrawing(sheetOf(form), 900, read, 300),
  "a chart block in a document": (type, paper) =>
    readBlock(
      {
        type,
        head: {
          reference: [{ value: 70, label: "Target" }],
          annotations: [
            { kind: "range", y1: 20, y2: 40, label: "Normal" },
            { kind: "range", x1: "2026-02", x2: "2026-03", label: "Campaign" },
          ],
        },
        csv: ["Month,North,South,West", ...ROWS.map((row) => row.join())].join(
          "\n",
        ),
        paper,
      },
      900,
      read,
      300,
    ),
};

for (const [name, draw] of Object.entries(SURFACES)) {
  test(`${name}: a stream has no value axis, grid lines or value marks`, async () => {
    const { axes, grids, areas, words } = await draw("stream");
    assert.equal(areas, 3, "the bands are drawn");
    assert.deepEqual({ axes, grids }, { axes: 0, grids: 0 });
    assert.doesNotMatch(words, /Target|Normal/);
    assert.match(words, /Campaign/, "a mark placed by an x value stays");
  });

  test(`${name}: an area keeps its value axis and its marks`, async () => {
    const { axes, grids, words } = await draw("area");
    assert.deepEqual({ axes, grids }, { axes: 1, grids: 1 });
    for (const word of ["Target", "Normal", "Campaign"])
      assert.ok(words.includes(word), `${word} is drawn`);
  });
}

test("a stream in a document printed on paper has no value axis either", async () => {
  const { axes, grids, areas } = await SURFACES["a chart block in a document"](
    "stream",
    true,
  );
  assert.deepEqual({ axes, grids, areas }, { axes: 0, grids: 0, areas: 3 });
});

test("a range added to a stream starts over its last two x values, to an area on its values", () => {
  const added = (form) => {
    const { id: _id, ...mark } = addMark(sheetOf(form), "range").chart.marks.at(
      -1,
    );
    return mark;
  };
  assert.deepEqual(added("stream"), {
    kind: "range",
    axis: "x",
    from: "2026-03",
    to: "2026-04",
    label: "",
  });
  assert.equal(added("area").axis, "y");
});
