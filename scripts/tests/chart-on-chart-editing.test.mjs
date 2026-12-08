/**
 * DG-556: editing on the chart, in the whole chart editor. What is clicked is selected and has its
 * tools beside it; texts are typed where they stand; marks are added, dragged and removed on the
 * drawing and stored as values of the data; the bar under the chart sets the period.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/chart-on-chart-editing.test.mjs
 */
import assert from "node:assert/strict";
import test from "node:test";
import { parse } from "yaml";
import { CHART_CARD_STARTERS } from "../../src/spec/chart-card-starters.mjs";
import { loadChart } from "../../src/spec/chart-source.mjs";
import {
  chartFrom,
  numbersIn,
  readSheet,
  withEditor,
} from "./helpers/chart-sheet-mount.mjs";

const WIDTH = 900;
const MONTHS = ["01", "02", "03", "04", "05", "06", "07", "08"];
const SOURCE = {
  chart: 1,
  title: "Orders",
  form: "line",
  data: {
    columns: [
      { key: "month", label: "Month", type: "date" },
      { key: "north", label: "North", type: "number" },
      { key: "south", label: "South", type: "number" },
    ],
    rows: MONTHS.map((month, at) => [`2026-${month}`, 20 + at * 10, 90 - at]),
  },
  encoding: { x: "month", y: ["north", "south"] },
  marks: [
    { id: "goal", kind: "reference-line", value: 60, label: "Goal" },
    {
      id: "sale",
      kind: "range",
      axis: "x",
      from: "2026-03",
      to: "2026-05",
      label: "Sale",
    },
    {
      id: "why",
      kind: "note",
      at: { x: "2026-04", series: "north" },
      text: "New shop",
    },
  ],
  text: {
    headline: { text: "Orders rose" },
    subheader: { text: "North passes South in August" },
  },
  parts: [{ id: "chart", kind: "chart", width: "full" }],
};
const bare = (form, more = {}) => ({ ...SOURCE, form, marks: [], ...more });
const mark = (chart, id) => chart.marks.find((item) => item.id === id);
const handle = (id, part) =>
  `[data-part="chart-handle"][data-mark="${id}"][data-handle="${part}"]`;
const STAGE = '[data-part="chart-plot-stage"]';
const selection = ({ find }) =>
  find('[data-part="chart-inspector"]').getAttribute("data-selection");
const tool = (label) =>
  `[data-slot="atlas-floating-toolbar"] [aria-label^="${label}"]`;
const px = (node, ...names) =>
  names.map((name) => Number(node.getAttribute(name)));
/** Where the plot lies in the stage: the layer of handles lies exactly on it. */
const plotAt = ({ find }) => {
  const { left, top } = find('[data-part="chart-plot-handles"]').style;
  return [Number.parseFloat(left), Number.parseFloat(top)];
};
/** The middle of a note's pointing end, in the stage's pixels. */
const pointOf = (editor, id) => {
  const [x, y] = px(editor.find(handle(id, "point")), "cx", "cy");
  const [left, top] = plotAt(editor);
  return [left + x, top + y];
};

test("a click on a line selects the series; its toolbar makes it the story", async () => {
  await withEditor(SOURCE, WIDTH, async (editor) => {
    const [x, y] = pointOf(editor, "why");
    await editor.click(editor.find(STAGE), x + 30, y - 5);
    assert.equal(selection(editor), "series");
    await editor.click(editor.find(tool("Make this the story")));
    assert.deepEqual(
      [editor.doc().emphasis.mode, editor.doc().emphasis.pick],
      ["pick", "north"],
    );
    await editor.click(editor.find(tool("Make this the story")));
    assert.equal(editor.doc().emphasis.mode, "off");
  });
});

test("a note: its text and its pointing end are dragged, and stored as values", async () => {
  await withEditor(SOURCE, WIDTH, async (editor) => {
    const text = editor.find(handle("why", "text"));
    const [x, y, width, height] = px(text, "x", "y", "width", "height");
    const [left, top] = plotAt(editor);
    const from = [left + x + width / 2, top + y + height / 2];
    await editor.drag(text, from, [from[0] - 120, from[1] - 30]);
    assert.equal(selection(editor), "mark");
    const moved = mark(editor.doc(), "why");
    assert.match(moved.textAt.x, /^2026-0[1-4]/);
    assert.equal(typeof moved.textAt.y, "number");
    assert.equal(moved.at.x, "2026-04", "it still points at April");

    const april = pointOf(editor, "why");
    await editor.drag(editor.find(handle("why", "point")), april, [
      april[0] + 2 * ((april[0] - left) / 3),
      april[1],
    ]);
    const pointed = mark(editor.doc(), "why").at;
    assert.equal(pointed.x, "2026-06", "two months on");
    assert.ok(editor.doc().marks.length === 3);
  });
});

test("a range is resized by its edges; a reference line is moved to a value", async () => {
  await withEditor(SOURCE, WIDTH, async (editor) => {
    const april = pointOf(editor, "why");
    // In the range, off both lines and the goal.
    const [left, top] = plotAt(editor);
    await editor.click(editor.find(STAGE), april[0], top + 4);
    assert.equal(selection(editor), "mark");
    const edge = editor.find(handle("sale", "to"));
    const month = (april[0] - left) / 3;
    const at = [left + 4 * month, top + 40];
    await editor.drag(edge, at, [at[0] + 2 * month, at[1]]);
    assert.deepEqual(
      [mark(editor.doc(), "sale").from, mark(editor.doc(), "sale").to],
      ["2026-03", "2026-07"],
    );
  });
  // Every form but the line has the overlay's own handle on a reference line.
  await withEditor(
    bare("area", { marks: [SOURCE.marks[0]] }),
    WIDTH,
    async (editor) => {
      const line = editor.find(handle("goal", "value"));
      const [x, y] = px(line, "x1", "y1");
      const [left, top] = plotAt(editor);
      const from = [left + x + 50, top + y];
      await editor.drag(line, from, [from[0], from[1] - 40]);
      const { value } = mark(editor.doc(), "goal");
      assert.ok(value > 62, `dragged up from 60 to ${value}`);
    },
  );
});

test("a handle stands on the mark the library drew", async () => {
  for (const form of ["area", "columns", "stacked-bars"])
    await withEditor(
      bare(form, { marks: [SOURCE.marks[0]] }),
      WIDTH,
      async (editor) => {
        const [y] = px(editor.find(handle("goal", "value")), "y1");
        const [left, top] = plotAt(editor);
        assert.ok(left > 0, `${form}: the plot begins beside its axis`);
        const drawn = [
          ...editor.host.querySelectorAll("[data-annotation-index]"),
        ].filter((node) => node.style.visibility !== "hidden");
        const line = drawn
          .map((node) =>
            node.matches("line") ? node : node.querySelector("line"),
          )
          .find(Boolean);
        assert.ok(line, `${form}: the library drew the goal`);
        assert.ok(
          Math.abs(px(line, "y1")[0] - y) < 1,
          `${form}: handle at ${y}, line at ${px(line, "y1")[0]}`,
        );
        assert.ok(top >= 0);
      },
    );
});

test("the keyboard moves the selected mark and removes it", async () => {
  await withEditor(SOURCE, WIDTH, async (editor) => {
    await editor.click(
      editor.find('[data-part="chart-plot"] button[data-mark="why"]'),
    );
    const stage = editor.find(STAGE);
    stage.focus();
    await editor.key(stage, "ArrowRight");
    assert.equal(mark(editor.doc(), "why").at.x, "2026-05");
    await editor.key(stage, "ArrowLeft", { shiftKey: true });
    assert.ok(mark(editor.doc(), "why").textAt, "Shift moves its text");
    await editor.key(stage, "Delete");
    assert.equal(mark(editor.doc(), "why"), undefined);
    assert.equal(editor.doc().marks.length, 2);
  });
});

test("a click beside everything drawn selects the chart; its toolbar adds marks", async () => {
  await withEditor(bare("line"), WIDTH, async (editor) => {
    await editor.click(editor.find(STAGE), WIDTH / 2, 2);
    assert.equal(selection(editor), "part");
    for (const label of ["Add line", "Add note", "Add range"])
      assert.equal(
        document.querySelectorAll(tool(label)).length,
        1,
        `${label} is offered`,
      );
    await editor.click(editor.find(tool("Add range")));
    assert.equal(selection(editor), "mark");
    assert.equal(editor.doc().marks[0].kind, "range");
  });
});

test("marks do not fade in while the chart is edited", async () => {
  await withEditor(SOURCE, WIDTH, async (editor) => {
    for (const part of ["reference-line", "range", "note"])
      assert.doesNotMatch(
        editor.find(`[data-part="chart-${part}"]`).getAttribute("class") ?? "",
        /transition-opacity/,
        part,
      );
  });
});

test("a double click adds the mark the form draws, and none where it draws none", async () => {
  const added = async (form) => {
    let kind = null;
    await withEditor(bare(form), WIDTH, async (editor) => {
      const stage = editor.host.querySelector(STAGE);
      if (!stage) return;
      await editor.pointer(stage, "dblclick", WIDTH / 2, 60, { detail: 2 });
      await editor.pause();
      kind = editor.doc().marks[0]?.kind ?? null;
    });
    return kind;
  };
  assert.equal(await added("line"), "note");
  assert.equal(await added("columns"), "reference-line");
  assert.equal(await added("scatter"), null);
});

/** Types a text of the sheet where it stands; `end` is the key that ends it. */
async function type(editor, thing, text, end) {
  await editor.click(editor.find(`[data-thing="${thing}"]`));
  const field = editor.find('[data-part="chart-text-editor"]');
  const input = field.matches("textarea, input")
    ? field
    : field.querySelector("textarea, input");
  Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(input),
    "value",
  ).set.call(input, text);
  await editor.pointer(input, "input", 0, 0);
  await editor.key(input, end);
  assert.equal(
    document.querySelector('[data-part="chart-text-editor"]') === null,
    true,
    "typing ended",
  );
}

test("the headline and the description are typed where they stand", async () => {
  await withEditor(SOURCE, WIDTH, async (editor) => {
    await type(editor, "headline", "Orders doubled", "Enter");
    assert.equal(editor.doc().text.headline.text, "Orders doubled");
    await type(editor, "subheader", "Not this", "Escape");
    assert.equal(
      editor.doc().text.subheader.text,
      SOURCE.text.subheader.text,
      "Escape keeps the text",
    );
  });
});

test("a chart of key-figure cards types its headline the same way", async () => {
  const cards = loadChart(CHART_CARD_STARTERS.pace).chart;
  const source = JSON.parse(JSON.stringify(parse(CHART_CARD_STARTERS.pace)));
  source.text = { ...source.text, headline: { text: "On pace" } };
  await withEditor(source, WIDTH, async (editor) => {
    await type(editor, "headline", "Ahead of pace", "Enter");
    assert.equal(editor.doc().text.headline.text, "Ahead of pace");
    assert.equal(editor.doc().parts.length, cards.parts.length);
  });
});

test("after a press on the plot the arrow keys belong to what is selected", async () => {
  await withEditor(SOURCE, WIDTH, async (editor) => {
    const stage = editor.find(STAGE);
    const [x, y] = pointOf(editor, "why");
    await editor.click(stage.querySelector("svg"), x + 30, y - 5);
    assert.ok(document.activeElement === stage, "the stage has the focus");
  });
});

test("a dragged period moves stacked bars; it does not draw them anew", async () => {
  await withEditor(bare("stacked-bars"), WIDTH, async (editor) => {
    const drawn = editor.find(`${STAGE} svg`);
    await editor.key(editor.find('[data-period-end="from"]'), "ArrowRight");
    assert.equal(editor.doc().window.from, "2026-02");
    assert.ok(editor.find(`${STAGE} svg`) === drawn, "the same drawing");
  });
});

test("series names in the description take the colour of their line", async () => {
  const names = (source) =>
    readSheet(chartFrom(source), WIDTH, (sheet) =>
      [...sheet.querySelectorAll('[data-part="chart-series-name"]')].map(
        (node) => [node.textContent, node.getAttribute("style")],
      ),
    );
  const coloured = await names(bare("columns"));
  assert.deepEqual(
    coloured.map(([text]) => text),
    ["North", "South"],
  );
  assert.match(coloured[0][1], /--chart-1/);
  assert.match(coloured[1][1], /--chart-2/);
  // Lines have one colour until one of them is the story.
  assert.deepEqual(await names(SOURCE), []);
  const story = await names({
    ...SOURCE,
    emphasis: { mode: "pick", pick: "north" },
  });
  assert.equal(story.length, 2);
  assert.notEqual(story[0][1], story[1][1], "the story and the rest");
  const one = bare("columns", { encoding: { x: "month", y: "north" } });
  assert.deepEqual(await names(one), [], "one series needs no colour key");
});

test("the bar under the chart sets the period, by drag and by key", async () => {
  await withEditor(bare("columns"), WIDTH, async (editor) => {
    const start = editor.find('[data-period-end="from"]');
    const step = WIDTH / (MONTHS.length - 1);
    await editor.drag(start, [0, 0], [2 * step, 0]);
    assert.equal(editor.doc().window.from, "2026-03");
    assert.equal(editor.doc().window.to ?? null, null);
    await editor.key(editor.find('[data-period-end="to"]'), "ArrowLeft");
    assert.equal(editor.doc().window.to, "2026-07");
    assert.equal(editor.doc().data.rows.length, MONTHS.length);
    await editor.key(editor.find('[data-period-end="from"]'), "Home");
    await editor.key(editor.find('[data-period-end="to"]'), "End");
    assert.equal(editor.doc().window ?? null, null, "all of the data again");
  });
});

test("on a phone a note over the data becomes a number with its text below", async () => {
  const covering = {
    ...SOURCE,
    marks: [
      {
        ...SOURCE.marks[2],
        text: "A new shop opened in the middle of the town",
        textAt: { x: "2026-04", y: 50 },
      },
    ],
  };
  const keys = (width) =>
    readSheet(chartFrom(covering), width, (sheet) =>
      [...sheet.querySelectorAll('[data-part="chart-note-key"] li')].map(
        (item) => item.textContent,
      ),
    );
  const [phone] = await keys(342);
  assert.match(phone ?? "", /A new shop opened/);
  assert.deepEqual(
    await keys(WIDTH),
    [],
    "a wide chart writes it at its place",
  );
});

test("a chart that is only read has none of it", async () => {
  for (const form of ["line", "columns"])
    await readSheet(
      chartFrom(form === "line" ? SOURCE : bare(form)),
      WIDTH,
      (sheet) => {
        for (const part of [
          "chart-plot-stage",
          "chart-handle",
          "chart-period-bar",
          "chart-selection-anchor",
        ])
          assert.equal(
            sheet.querySelector(`[data-part="${part}"]`) === null,
            true,
            `${form}: no ${part}`,
          );
        assert.ok(numbersIn(sheet).length > 0, "its axis is written");
      },
    );
});
