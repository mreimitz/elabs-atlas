/**
 * DG-562: arranging the parts of a chart (src/chart/chart-arrange.mjs). Where a part can land and
 * what that does to the others, where a plus stands and what it adds, the splits a divider snaps
 * to, and the height of a row: the format field, how it is drawn and how it moves with its chart.
 * A part's comment in the source moves with the part.
 *
 * Run: node --test scripts/tests/chart-arrange.test.mjs
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  CHART_LIMITS,
  PART_COLUMNS,
  PART_WIDTHS,
  partRows,
  rowHeight,
} from "../../src/spec/chart-schema.mjs";
import {
  loadChart,
  serializeChart,
  validateChart,
} from "../../src/spec/chart-source.mjs";
import { CHART_STARTERS } from "../../src/spec/chart-starters.mjs";
import * as arrange from "../../src/chart/chart-arrange.mjs";
import * as edits from "../../src/chart/chart-edit.mjs";
import {
  chartSheetModel,
  heightScale,
} from "../../src/chart/chart-sheet-model.mjs";
import { editChartText } from "../../src/chart/chart-text.mjs";

/** The starters that are drawn charts (a card chart is not arranged on the chart). */
const DRAWN = Object.keys(CHART_STARTERS).filter(
  (name) => !("measures" in loadChart(CHART_STARTERS[name]).chart),
);
function sample(starter = "figures-and-note") {
  const { chart, diagnostics } = loadChart(CHART_STARTERS[starter]);
  assert.deepEqual(diagnostics, []);
  return chart;
}
/** The rows as text: `a:quarter b:half / c:full`. */
const laid = (parts) =>
  partRows(parts)
    .map((row) => row.map((part) => `${part.id}:${part.width}`).join(" "))
    .join(" / ");
const row = (at) => ({ kind: "row", row: at });
const beside = (at, place) => ({ kind: "beside", row: at, at: place });
/** The chart with these parts; the format accepts it and it reads back the same. */
function accepted(chart, parts) {
  const result = edits.setParts(chart, parts);
  assert.deepEqual(result.diagnostics, []);
  const back = loadChart(serializeChart(result.chart));
  assert.deepEqual(back.chart, result.chart);
  return result.chart;
}
const part = (id, kind, width) =>
  kind === "chart"
    ? { id, kind, width }
    : kind === "text"
      ? { id, kind, width, text: "A text.", phone: "show" }
      : { id, kind, width, value: "lowest-last", phone: "show" };
const figures = (count, width = "quarter") =>
  Array.from({ length: count }, (_, at) => part(`f${at + 1}`, "figure", width));
const move = (parts, id, place) => {
  const next = arrange.landPart(
    parts,
    place,
    parts.find((item) => item.id === id),
  );
  return next && laid(next);
};

// ---------------------------------------------------------------- moving a part

test("every place offered for a move gives a chart the format accepts, with the part where the line was", () => {
  for (const name of DRAWN) {
    const chart = sample(name);
    for (const item of chart.parts) {
      for (const place of arrange.movePlaces(chart.parts, item.id)) {
        const next = arrange.landPart(chart.parts, place, item);
        const rows = partRows(accepted(chart, next).parts);
        const now = rows.find((list) => list.some((x) => x.id === item.id));
        const others = now.filter((x) => x.id !== item.id).map((x) => x.id);
        const was =
          place.kind === "row"
            ? []
            : partRows(chart.parts)
                [place.row].filter((x) => x.id !== item.id)
                .map((x) => x.id);
        assert.deepEqual(others, was, `${name} ${item.id}`);
        assert.equal(next.length, chart.parts.length);
        const rest = (list) =>
          partRows(list)
            .map((items) => items.filter((x) => x.id !== item.id))
            .filter((items) => items.length > 0)
            .map((items) => items.map((x) => x.id));
        assert.deepEqual(rest(next), rest(chart.parts), "no other part moves");
        assert.notEqual(laid(next), laid(chart.parts));
      }
    }
  }
});

test("a part dropped beside a chart that fills its row: the chart makes room", () => {
  const parts = [...figures(2), part("c", "chart", "full")];
  assert.equal(
    move(parts, "f1", beside(1, 1)),
    "f2:third / c:three-quarters f1:quarter",
    "and the figure left above is widened, or the chart would move up beside it",
  );
});

test("a chart left alone in its row, or dropped in one of its own, is full again; a small chart stays small", () => {
  const parts = [part("c", "chart", "two-thirds"), part("t", "text", "third")];
  assert.equal(move(parts, "t", row(0)), "t:third / c:full");
  assert.equal(move(parts, "c", row(1)), "t:third / c:full");
  const small = [part("a", "chart", "half"), part("b", "chart", "third")];
  assert.equal(move(small, "b", row(1)), "a:full / b:third");
});

test("a part is never offered where it is, and a chart of one part has no place to go", () => {
  const chart = sample("chart-only");
  assert.deepEqual(arrange.movePlaces(chart.parts, "chart"), []);
  const parts = [...figures(2, "half"), part("c", "chart", "full")];
  const offered = arrange.movePlaces(parts, "f1");
  for (const here of [beside(0, 0), beside(0, 1)])
    assert.ok(!offered.some((p) => JSON.stringify(p) === JSON.stringify(here)));
});

test("a drop that would need a fourth row or a fifth part in a row is not offered", () => {
  const three = [
    part("c1", "chart", "full"),
    part("c2", "chart", "full"),
    part("t", "text", "half"),
    part("f", "figure", "half"),
  ];
  assert.equal(partRows(three).length, CHART_LIMITS.partRows);
  assert.ok(
    arrange.movePlaces(three, "f").every((place) => place.kind === "beside"),
  );
  const five = [
    ...figures(4),
    part("f5", "figure", "quarter"),
    part("c", "chart", "half"),
  ];
  assert.ok(
    arrange
      .movePlaces(five, "f5")
      .every((place) => place.row !== 0 || place.kind === "row"),
  );
});

test("the keyboard steps over the offered places in reading order and stops at the ends", () => {
  const { parts } = sample();
  const forward = [];
  for (
    let place = arrange.stepPlace(parts, "figure-lowest", null, 1);
    place;
    place = arrange.stepPlace(parts, "figure-lowest", place, 1)
  )
    forward.push(place);
  // The second of four figures: before the fourth, at the end, and in a row of its own.
  assert.deepEqual(forward, [beside(0, 3), beside(0, 4), row(1), row(2)]);
  const back = arrange.stepPlace(parts, "figure-lowest", null, -1);
  assert.deepEqual(back, beside(0, 0));
  assert.equal(arrange.stepPlace(parts, "figure-lowest", back, -1), null);
  assert.deepEqual(
    arrange.stepPlace(parts, "figure-lowest", back, 1),
    forward[0],
  );
});

test("the pointer gets the nearest offered place, and none over the part itself or away from the chart", () => {
  const parts = [
    part("a", "text", "half"),
    part("b", "text", "half"),
    part("c", "chart", "full"),
  ];
  const boxes = [
    {
      left: 0,
      right: 1000,
      top: 0,
      bottom: 50,
      parts: [
        { id: "a", left: 0, right: 488 },
        { id: "b", left: 512, right: 1000 },
      ],
    },
    {
      left: 0,
      right: 1000,
      top: 72,
      bottom: 400,
      parts: [{ id: "c", left: 0, right: 1000 }],
    },
  ];
  const at = (x, y) =>
    arrange.placeAt(arrange.movePlaces(parts, "a"), boxes, { x, y }, "a");
  assert.equal(at(200, 20), null);
  assert.equal(at(200, 900), null);
  assert.deepEqual(at(990, 25), beside(0, 2));
  assert.deepEqual(at(500, 396), row(2));
  assert.deepEqual(at(10, 230), beside(1, 0));
  assert.deepEqual(at(995, 230), beside(1, 1));
  assert.equal(move(parts, "a", beside(1, 0)), "b:full / a:half c:half");
});

// ---------------------------------------------------------------- adding a part

test("every kind a plus offers lands at the plus, and no plus is left without a kind", () => {
  for (const name of DRAWN) {
    const chart = sample(name);
    for (const { place, kinds } of arrange.addPlaces(chart)) {
      assert.ok(kinds.length > 0);
      for (const kind of kinds) {
        const { parts, id } = arrange.addedParts(chart, place, kind);
        const next = accepted(chart, parts);
        const rows = partRows(next.parts);
        const now = rows.findIndex((list) => list.some((x) => x.id === id));
        assert.equal(now, place.row, `${name} ${kind}`);
        assert.equal(parts.length, chart.parts.length + 1);
      }
    }
  }
});

test("a figure added beside the only chart leaves it three quarters, a text two thirds", () => {
  const chart = sample("chart-only");
  const add = (kind) =>
    laid(arrange.addedParts(chart, beside(0, 1), kind).parts);
  assert.equal(add("figure"), "chart:three-quarters figure:quarter");
  assert.equal(add("text"), "chart:two-thirds text:third");
  assert.equal(add("chart"), "chart:half chart-2:half");
});

test("at a limit there is no plus, and the reason is said in plain words", () => {
  assert.equal(arrange.addRefusal(sample("chart-only")), null);
  // Four quarters and a chart leave a place for a sixth part, not for a seventh.
  const five = [...figures(4), part("c", "chart", "two-thirds")];
  const six = arrange.landPart(
    five,
    beside(1, 1),
    part("s", "chart", "quarter"),
  );
  assert.equal(six?.length, 6);
  const seventh = part("x", "chart", "full");
  assert.ok(arrange.landPart(five, row(2), seventh), "the row itself is free");
  assert.equal(arrange.landPart(six, row(2), seventh), null);
  const full = sample();
  assert.equal(full.parts.length, CHART_LIMITS.parts);
  assert.deepEqual(arrange.addPlaces(full), []);
  assert.match(arrange.addRefusal(full), /at most six parts/);
  // Three rows, none of which has room or a part that can make room.
  const rows = accepted(sample("chart-only"), [
    part("a", "chart", "half"),
    part("t1", "text", "half"),
    part("chart", "chart", "half"),
    part("t2", "text", "half"),
    part("c3", "chart", "full"),
  ]);
  assert.ok(
    arrange
      .addPlaces(rows)
      .every(({ place }) => place.kind === "beside" && place.row === 2),
  );
});

// ---------------------------------------------------------------- the divider

test("a divider snaps to quarters, thirds and halves and the pair keeps filling its row", () => {
  const charts = [part("a", "chart", "half"), part("b", "chart", "half")];
  assert.deepEqual(
    arrange.splits(charts, "a").map(({ left, right }) => `${left} ${right}`),
    [
      "quarter three-quarters",
      "third two-thirds",
      "half half",
      "two-thirds third",
      "three-quarters quarter",
    ],
  );
  // A text has no quarter, so the pair has no three quarters either.
  const note = [part("c", "chart", "two-thirds"), part("t", "text", "third")];
  assert.deepEqual(
    arrange.splits(note, "c").map(({ left, right }) => `${left} ${right}`),
    ["half half", "two-thirds third"],
  );
  assert.deepEqual(arrange.splits(note, "t"), []);
});

test("every split keeps every part in its row, also in a row with room left", () => {
  const charts = [
    [
      part("a", "chart", "third"),
      part("b", "chart", "third"),
      part("c", "chart", "full"),
    ],
    [
      part("a", "figure", "quarter"),
      part("b", "chart", "half"),
      part("c", "figure", "quarter"),
    ],
    [
      part("a", "figure", "quarter"),
      part("b", "figure", "quarter"),
      part("c", "chart", "half"),
    ],
  ];
  const ids = (parts) => partRows(parts).map((list) => list.map((x) => x.id));
  for (const parts of charts)
    for (const { id } of parts)
      for (const split of arrange.splits(parts, id)) {
        const next = arrange.splitParts(parts, id, split);
        assert.deepEqual(ids(next), ids(parts));
        for (const item of next)
          assert.ok(PART_WIDTHS[item.kind].includes(item.width));
      }
  // The width a pair has now is always one of its splits: the divider never jumps.
  for (const parts of charts)
    partRows(parts).forEach((list) =>
      list
        .slice(0, -1)
        .forEach((item, at) =>
          assert.ok(
            arrange
              .splits(parts, item.id)
              .some(
                (s) => s.left === item.width && s.right === list[at + 1].width,
              ),
          ),
        ),
    );
});

test("the divider takes the split nearest to the pointer", () => {
  const offered = arrange.splits(
    [part("a", "chart", "half"), part("b", "chart", "half")],
    "a",
  );
  const left = (wanted) => arrange.snapSplit(offered, wanted).left;
  assert.equal(left(0), "quarter");
  assert.equal(left(4.4), "third");
  assert.equal(left(6.9), "half");
  assert.equal(left(8.6), "three-quarters");
  assert.equal(left(12), "three-quarters");
});

// ---------------------------------------------------------------- the height of a row

test("three quarters beside a quarter fill a row; only a chart takes it", () => {
  assert.equal(PART_COLUMNS["three-quarters"] + PART_COLUMNS.quarter, 12);
  assert.ok(PART_WIDTHS.chart.includes("three-quarters"));
  assert.ok(!PART_WIDTHS.figure.includes("three-quarters"));
  assert.ok(!PART_WIDTHS.text.includes("three-quarters"));
});

test("a chart without a height is written back byte for byte", () => {
  for (const text of Object.values(CHART_STARTERS)) {
    const { chart } = loadChart(text);
    const fresh = serializeChart(chart);
    assert.doesNotMatch(fresh, /height/);
    assert.equal(serializeChart(loadChart(fresh).chart), fresh);
    assert.equal(editChartText(text, chart, chart), text);
  }
});

test("a height reads, writes and is refused where it does not belong", () => {
  const at = (change) => {
    const value = structuredClone(sample());
    change(value.parts);
    return value;
  };
  for (const height of ["short", "medium", "tall"]) {
    const value = at((parts) => (parts[4].height = height));
    assert.deepEqual(validateChart(value), []);
    const back = loadChart(serializeChart(value)).chart;
    assert.equal(back.parts[4].height, height);
  }
  for (const height of ["huge", 300, ""]) {
    const [problem] = validateChart(at((parts) => (parts[4].height = height)));
    assert.equal(problem?.path, "parts[4].height", String(height));
  }
  // A figure or a text is as tall as what it says.
  for (const index of [0, 5])
    assert.notDeepEqual(
      validateChart(at((parts) => (parts[index].height = "tall"))),
      [],
    );
});

test("a row is as tall as its tallest chart; setting it sets every chart in it and medium is not written", () => {
  const parts = [
    part("f", "figure", "quarter"),
    part("g", "figure", "half"),
    part("a", "chart", "half"),
    part("b", "chart", "half"),
  ];
  const [top, low] = partRows(parts);
  assert.equal(rowHeight(top), null);
  assert.equal(rowHeight(low), "medium");
  assert.equal(rowHeight([low[0], { ...low[1], height: "short" }]), "medium");
  const tall = arrange.heightParts(parts, "b", "tall");
  assert.deepEqual(
    tall.map((item) => item.height),
    [undefined, undefined, "tall", "tall"],
  );
  assert.deepEqual(arrange.heightParts(tall, "a", "medium"), parts);
});

test("a height moves with its chart", () => {
  const parts = arrange.heightParts(
    [part("a", "chart", "full"), part("b", "chart", "full")],
    "a",
    "tall",
  );
  const next = arrange.landPart(parts, row(2), parts[0]);
  assert.deepEqual(
    partRows(next).map((list) => [list[0].id, rowHeight(list)]),
    [
      ["b", "medium"],
      ["a", "tall"],
    ],
  );
});

test("the edge of a row snaps to short, medium and tall", () => {
  assert.equal(arrange.snapHeight("medium", 0.4), "medium");
  assert.equal(arrange.snapHeight("medium", 0.6), "tall");
  assert.equal(arrange.snapHeight("medium", -3), "short");
  assert.equal(arrange.snapHeight("short", 2), "tall");
});

test("the sheet draws every chart of a row at the row's height, at every width", () => {
  const chart = sample("two-charts");
  const tall = accepted(
    chart,
    chart.parts.map((item) =>
      item.id === "chart" ? { ...item, height: "tall" } : item,
    ),
  );
  const heights = (from, width) =>
    chartSheetModel(from, { width })
      .parts.filter((item) => item.kind === "chart")
      .map((item) => item.height);
  for (const width of ["full", "column", "phone"]) {
    assert.deepEqual(heights(chart, width), ["medium", "medium"]);
    assert.deepEqual(heights(tall, width), ["tall", "tall"]);
  }
  assert.equal(heightScale("medium"), 1);
  assert.ok(heightScale("short") < 1 && heightScale("tall") > 1);
});

// ---------------------------------------------------------------- the source

test("a part that moves takes its comment with it", () => {
  const typed = CHART_STARTERS["figures-and-note"]
    .replace(
      "- { id: figure-average",
      "# The average the board asked for.\n  - { id: figure-average",
    )
    .replace(/(- id: note\n)/, "$1    # Written by the operations team.\n");
  const { chart: before } = loadChart(typed);
  assert.ok(typed.includes("# The average") && typed.includes("# Written by"));
  const moved = before.parts.find((item) => item.id === "figure-average");
  const after = accepted(
    before,
    arrange.landPart(before.parts, beside(0, 0), moved),
  );
  const out = editChartText(typed, before, after);
  assert.deepEqual(loadChart(out).chart, after);
  assert.match(
    out,
    /# The average the board asked for\.\n\s*- \{ id: figure-average/,
  );
  assert.match(out, /- id: note\n\s*# Written by the operations team\./);
  const gone = edits.removePart(before, "figure-below").chart;
  assert.match(
    editChartText(typed, before, gone),
    /# The average the board asked for\.\n\s*- \{ id: figure-average/,
  );
});
