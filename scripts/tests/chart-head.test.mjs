/**
 * DG-176: the chart block's design head — the YAML above the `---` line of a `:::chart` body.
 * The grammar splits the body, the server checks the head (and the client with its own YAML
 * reader), the editor writes it back; a CSV-only body (every block written before DG-176)
 * stays valid and reads as the default head.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;

const grammar = () => import("../../server/managed/document-references.mjs");
const server = () => import("../../server/managed/chart-head.mjs");
const yaml = () => import("../../server/managed/safe-yaml.mjs");
const inspection = () => import("../../server/managed/document-inspection.mjs");
let graph;
const client = () =>
  (graph ??= load("src/document-editor/blocks/chart-head.ts"));
const frontMatter = () => load("src/managed/document-front-matter.ts");

const CSV = "Quarter,Revenue,Cost\nQ1,42,30\nQ2,48,31\nQ3,51,35\nQ4,67,40";
const HEAD = [
  "direction:",
  "  orientation: horizontal",
  "series:",
  "  - key: Revenue",
  "    color: 3",
  "    labels: outside",
  "legend:",
  "  show: false",
  "reference:",
  "  - value: 50",
  "    label: Target",
  "notes:",
  "  - at: { category: Q4, series: Revenue }",
  "    text: Record quarter",
  "hero: Q4",
  "source: Finance",
].join("\n");

test("splitChartBody: a CSV-only body has no head; a --- line splits head and CSV", async () => {
  const { splitChartBody, CHART_HEAD_SEPARATOR } = await grammar();
  assert.equal(CHART_HEAD_SEPARATOR, "---");
  const plain = splitChartBody(CSV);
  assert.equal(plain.head, null);
  assert.equal(plain.csv, CSV);
  assert.equal(plain.csvOffset, 0);
  const body = `${HEAD}\n---\n${CSV}`;
  const split = splitChartBody(body);
  assert.equal(split.head, HEAD);
  assert.equal(split.csv, CSV);
  assert.equal(body.slice(split.csvOffset), CSV);
  assert.equal(body.slice(...split.headRange), HEAD);
  // Only an unindented `---` ends the head: an indented one inside a block scalar is YAML.
  const scalar = splitChartBody(
    "method: |\n  one\n  ---\n  two\n---\nX,Y\n1,2",
  );
  assert.equal(scalar.head, "method: |\n  one\n  ---\n  two");
  assert.equal(scalar.csv, "X,Y\n1,2");
  assert.equal(splitChartBody("a: 1\r\n---\r\nX,Y").csv, "X,Y");
  // A --- inside the CSV, after the first split, is data.
  const twice = splitChartBody(`a: 1\n---\nX,Y\n---,2`);
  assert.equal(twice.csv, "X,Y\n---,2");
});

test("parseChartHead: the server checks the head's shape with its own YAML reader", async () => {
  const { parseChartHead } = await server();
  const { safeYaml } = await yaml();
  const readYaml = safeYaml;
  const ok = parseChartHead(HEAD, { readYaml });
  assert.deepEqual(ok.problems, []);
  assert.equal(ok.head.hero, "Q4");
  const bad = parseChartHead(
    [
      "direction: { orientation: sideways }",
      "series: [{ key: Revenue, color: 13 }]",
      "legend: { position: left }",
      "reference: { value: fifty }",
      "notes: [{ text: no point }]",
      "kind: guess",
      "bogus: 1",
    ].join("\n"),
    { readYaml },
  );
  assert.deepEqual(bad.problems.map((p) => `${p.severity}:${p.code}`).sort(), [
    "warning:not-in-enum",
    "warning:not-in-enum",
    "warning:not-in-enum",
    "warning:not-in-enum",
    "warning:unknown-prop",
    "warning:wrong-type",
    "warning:wrong-type",
  ]);
  assert.equal(
    parseChartHead('legend: { show: "false" }', { readYaml }).problems[0].code,
    "wrong-type",
    "legend.show must be a boolean",
  );
  assert.equal(
    parseChartHead("- a list", { readYaml }).problems[0].code,
    "wrong-type",
  );
  assert.equal(
    parseChartHead("a: [", { readYaml }).problems[0].code,
    "yaml-syntax",
  );
  assert.throws(() => parseChartHead(HEAD, {}), /readYaml/);
});

test("the client reads the head with its mirrored YAML reader to the same problems", async () => {
  const { parseChartHead } = await server();
  const { safeYaml } = await yaml();
  const { readYamlValue } = await frontMatter();
  const text =
    "direction: { stacking: percent }\nseries: 3\nlegend: { position: left }";
  const a = parseChartHead(text, { readYaml: safeYaml });
  const b = parseChartHead(text, { readYaml: readYamlValue });
  assert.deepEqual(a.problems, b.problems);
  assert.deepEqual(a.head, b.head);
});

test("the inspection places head problems on the head's lines and CSV problems on the CSV", async () => {
  const { inspectDocument } = await inspection();
  const text = [
    "# Doc",
    "",
    ':::chart{type="bar" title="T"}',
    "direction: { orientation: sideways }",
    "---",
    "Q,V",
    "Q1,1",
    "Q2,x",
    ":::",
    "",
  ].join("\n");
  const { diagnostics } = await inspectDocument(text);
  const head = diagnostics.find((d) => d.code === "not-in-enum");
  assert.ok(head, "the head's enum problem is reported");
  assert.equal(
    text.slice(...head.range),
    "direction: { orientation: sideways }",
  );
  const number = diagnostics.find(
    (d) => d.code === "wrong-type" && d.severity === "error",
  );
  assert.ok(number, "the CSV number problem is reported");
  assert.equal(text.slice(...number.range), "Q2,x");
});

test("readChartHead fills defaults and drops bad values; writeChartHead writes only what differs", async () => {
  const { readChartHead, writeChartHead, writeChartBody, DEFAULT_CHART_HEAD } =
    await client();
  const { parseChartHead } = await server();
  const { readYamlValue } = await frontMatter();
  const empty = readChartHead(null);
  assert.deepEqual(empty, { ...DEFAULT_CHART_HEAD, axes: { x: {}, y: {} } });
  assert.equal(writeChartHead(empty), "");
  assert.equal(
    writeChartBody(empty, CSV),
    CSV,
    "an unstyled chart stays CSV-only",
  );

  const parsed = parseChartHead(HEAD, { readYaml: readYamlValue });
  const head = readChartHead(parsed.head);
  assert.equal(head.direction.orientation, "horizontal");
  assert.equal(head.direction.stacking, "none");
  assert.deepEqual(head.series, [
    { key: "Revenue", color: 3, labels: "outside" },
  ]);
  assert.equal(head.legend.show, false);
  assert.deepEqual(head.reference, [{ value: 50, label: "Target" }]);
  assert.deepEqual(head.notes, [
    { at: { category: "Q4", series: "Revenue" }, text: "Record quarter" },
  ]);
  assert.equal(head.hero, "Q4");
  assert.equal(head.source, "Finance");

  // Round trip: write, read back, same head.
  const written = writeChartHead(head);
  const again = readChartHead(
    parseChartHead(written, { readYaml: readYamlValue }).head,
  );
  assert.deepEqual(again, head);
  assert.doesNotMatch(
    written,
    /stacking|layout|position: top/,
    "defaults are not written",
  );
  const body = writeChartBody(head, CSV);
  assert.match(body, /\n---\nQuarter,Revenue,Cost\n/);

  // Bad values are dropped, not kept.
  const loose = readChartHead({
    direction: { orientation: "sideways" },
    series: [{ key: "Revenue", color: 99 }, "nope"],
    legend: { position: "left" },
    axes: { y: { ticks: 40 } },
    reference: { value: "x" },
    notes: [{ text: "no point" }],
    hero: 7,
  });
  assert.equal(loose.direction.orientation, "vertical");
  assert.deepEqual(loose.series, [{ key: "Revenue" }]);
  assert.equal(loose.legend.position, "top");
  assert.equal(loose.axes.y.ticks, undefined);
  assert.deepEqual(loose.reference, []);
  assert.deepEqual(loose.notes, []);
  assert.equal(loose.hero, "7", "a numeric category reads as its text");

  // A year written bare (`hero: 2025`) names the category "2025"; so does a note's.
  const years = readChartHead({
    hero: 2025,
    notes: [{ at: { category: 2024 }, text: "Dip" }],
  });
  assert.equal(years.hero, "2025");
  assert.deepEqual(years.notes, [{ at: { category: "2024" }, text: "Dip" }]);
  assert.deepEqual(
    parseChartHead("notes: [{ at: { category: 2024 }, text: Dip }]", {
      readYaml: readYamlValue,
    }).problems,
    [],
    "the server accepts a numeric note category too",
  );

  // Settings the grammar does not know survive a save, after the known ones.
  const unknown = readChartHead(
    parseChartHead("source: Finance\nfutureKey: { a: 1 }", {
      readYaml: readYamlValue,
    }).head,
  );
  assert.deepEqual(unknown.extra, { futureKey: { a: 1 } });
  assert.equal(
    writeChartHead(unknown),
    "source: Finance\nfutureKey:\n  a: 1\n",
  );
});

test("legend.layout: a row by default at every width, a list on request; only a list is written", async () => {
  const { parseChartHead, CHART_LEGEND_LAYOUTS } = await server();
  const { safeYaml } = await yaml();
  const { readYamlValue } = await frontMatter();
  const { readChartHead, writeChartHead, chartSpecOf, chartLegendOf } =
    await client();
  assert.deepEqual([...CHART_LEGEND_LAYOUTS], ["row", "list"]);
  for (const readYaml of [safeYaml, readYamlValue]) {
    for (const layout of CHART_LEGEND_LAYOUTS)
      assert.deepEqual(
        parseChartHead(`legend: { layout: ${layout} }`, { readYaml }).problems,
        [],
        `legend.layout ${layout} is accepted`,
      );
    for (const layout of ["stack", "split", "grid", "1"]) {
      const { problems } = parseChartHead(`legend: { layout: ${layout} }`, {
        readYaml,
      });
      assert.deepEqual(
        problems.map((p) => `${p.severity}:${p.code}`),
        ["warning:not-in-enum"],
        `legend.layout ${layout} is not in the list`,
      );
      assert.match(problems[0].message, /legend\.layout is one of row, list/);
    }
  }

  // Every chart written before the setting reads as a row above the chart.
  const legacy = readChartHead(null);
  assert.deepEqual(legacy.legend, {
    show: true,
    position: "top",
    layout: "row",
  });
  assert.equal(
    readChartHead({ legend: { layout: "stack" } }).legend.layout,
    "row",
  );

  // The default is never written; a list is, and reads back the same.
  assert.equal(writeChartHead(legacy), "");
  const list = readChartHead(
    parseChartHead("legend: { layout: list }", { readYaml: readYamlValue })
      .head,
  );
  assert.equal(list.legend.layout, "list");
  assert.equal(writeChartHead(list), "legend:\n  layout: list\n");
  const bottomList = readChartHead({
    legend: { position: "bottom", layout: "list" },
  });
  const written = writeChartHead(bottomList);
  assert.equal(written, "legend:\n  position: bottom\n  layout: list\n");
  assert.deepEqual(
    readChartHead(parseChartHead(written, { readYaml: readYamlValue }).head),
    bottomList,
  );
  const backToRow = readChartHead({ legend: { layout: "list" } });
  backToRow.legend.layout = "row";
  assert.equal(writeChartHead(backToRow), "", "a row is the default again");

  // brand-ui is given one arrangement for every width (its own default stacks a narrow chart).
  assert.deepEqual(chartLegendOf(legacy), { position: "top", layout: "row" });
  assert.deepEqual(chartLegendOf(bottomList), {
    position: "bottom",
    layout: "stack",
  });
  assert.equal(
    chartLegendOf(readChartHead({ legend: { show: false } })),
    false,
  );
  assert.deepEqual(
    chartLegendOf(legacy, "dual-axis"),
    { position: "top" },
    "a dual-axis row keeps brand-ui's split legend",
  );
  const input = {
    title: "T",
    header: ["Quarter", "2024", "2025"],
    rows: [
      ["Q1", "1", "2"],
      ["Q2", "3", "4"],
    ],
  };
  for (const type of ["bar", "line", "pie", "radar"])
    assert.deepEqual(
      chartSpecOf({ ...input, type, head: legacy }).legend,
      { position: "top", layout: "row" },
      `${type}: the spec carries the row`,
    );
  assert.deepEqual(chartSpecOf({ ...input, type: "line", head: list }).legend, {
    position: "top",
    layout: "stack",
  });
});

test("chartSpecOf turns the CSV and the head into a brand-ui ChartSpec", async () => {
  const { readChartHead, chartSpecOf } = await client();
  const { parseChartHead } = await server();
  const { readYamlValue } = await frontMatter();
  const head = readChartHead(
    parseChartHead(HEAD, { readYaml: readYamlValue }).head,
  );
  const header = ["Quarter", "Revenue", "Cost"];
  const rows = [
    ["Q1", "42", "30"],
    ["Q2", "48", "31"],
    ["Q3", "51", "35"],
    ["Q4", "67", "40"],
  ];
  const spec = chartSpecOf({ type: "bar", title: "T", header, rows, head });
  assert.equal(spec.type, "bar");
  assert.equal(spec.x, "Quarter");
  assert.deepEqual(spec.data[3], { Quarter: "Q4", Revenue: 67, Cost: 40 });
  assert.deepEqual(spec.series, [
    { key: "Revenue", color: "var(--chart-3)" },
    { key: "Cost" },
  ]);
  assert.equal(spec.orientation, "horizontal");
  assert.equal(spec.legend, false);
  assert.equal(
    spec.source,
    undefined,
    "the figure draws the source line, not the chart",
  );
  assert.equal(
    spec.title,
    undefined,
    "the figure draws the title, not the chart",
  );
  assert.equal(spec.description, "T", "the title is the drawing's description");
  // A reference line is a line annotation on the value axis: x on a horizontal chart.
  assert.deepEqual(spec.annotations[0], {
    kind: "line",
    x: 50,
    label: "Target",
    style: "dashed",
    ink: "foreground",
  });
  // A note is a text annotation at its point, with a connector.
  const note = spec.annotations[1];
  assert.equal(note.kind, "text");
  assert.equal(note.text, "Record quarter");
  assert.deepEqual(note.connector.to, { x: 67, y: "Q4" });
  assert.equal(note.connector.arrow, true);
  // A bar labelled past its end: the note starts a step further out (14% of the largest
  // value), its arrow still at the bar, so the note and the value label never overlap.
  const noted = (labels) =>
    chartSpecOf({
      type: "bar",
      title: "",
      header,
      rows,
      head: readChartHead({
        series: [{ key: "Revenue", labels }],
        notes: [{ at: { category: "Q4" }, text: "Record quarter" }],
      }),
    }).annotations[0];
  const lifted = noted("outside");
  assert.equal(lifted.x, "Q4");
  assert.ok(Math.abs(lifted.y - 67 * 1.14) < 1e-9);
  assert.deepEqual(lifted.connector.to, { x: "Q4", y: 67 });
  assert.equal(noted("inside").y, 67, "a label inside the bar leaves room");

  const upright = chartSpecOf({
    type: "line",
    title: "",
    header,
    rows,
    head: readChartHead({ reference: [{ value: 50 }] }),
  });
  assert.equal(upright.annotations[0].y, 50);
  // A scatter's note names its x as text; the data holds it as a number.
  const dotted = chartSpecOf({
    type: "scatter",
    title: "",
    header: ["Spend", "Leads"],
    rows: [
      ["10", "4"],
      ["20", "7"],
    ],
    head: readChartHead({ notes: [{ at: { category: "20" }, text: "Peak" }] }),
  });
  assert.equal(dotted.annotations.length, 1);
  assert.deepEqual(dotted.annotations[0].connector.to, { x: 20, y: 7 });
  assert.equal(upright.description, undefined);
  assert.equal(
    chartSpecOf({ type: "kpi", title: "", header, rows, head }),
    null,
  );
  assert.equal(
    chartSpecOf({
      type: "donut",
      title: "",
      header,
      rows,
      head: readChartHead(null),
    }).donut,
    true,
  );
  assert.equal(
    chartSpecOf({ type: "bar", title: "", header, rows: [], head }),
    null,
  );
  const stacked = chartSpecOf({
    type: "bar",
    title: "",
    header,
    rows,
    head: readChartHead({ direction: { stacking: "percent" } }),
  });
  assert.equal(stacked.stacked, "percent");
});

test("the chart model carries the head and the CSV apart; a legacy body reads as before", async () => {
  const { brandBlockModel } = await load(
    "src/document-editor/blocks/brand-blocks.ts",
  );
  const legacy = brandBlockModel("chart", { type: "bar" }, CSV);
  assert.equal(legacy.problem, null);
  assert.equal(legacy.csv, CSV);
  assert.equal(legacy.head.direction.orientation, "vertical");
  assert.deepEqual(legacy.headProblems, []);
  assert.equal(legacy.series.length, 2);
  const styled = brandBlockModel(
    "chart",
    { type: "bar" },
    `${HEAD}\n---\n${CSV}`,
  );
  assert.equal(styled.problem, null);
  assert.equal(styled.head.hero, "Q4");
  assert.deepEqual(styled.header, ["Quarter", "Revenue", "Cost"]);
  assert.equal(styled.rows.length, 4);
  assert.equal(styled.categories.length, 4, "the drawing reads only the CSV");
  const broken = brandBlockModel(
    "chart",
    { type: "bar" },
    `kind: guess\n---\n${CSV}`,
  );
  assert.equal(
    broken.problem,
    null,
    "a head problem does not stop the drawing",
  );
  assert.equal(broken.headProblems.length, 1);
});

test("a scale chart: segments from the rows, the head's markers, bracket, stop, break and ticks, a percent-stack spec", async () => {
  const {
    readChartHead,
    chartSpecOf,
    scaleSegmentsOf,
    scaleDisplay,
    scaleToneColor,
  } = await client();
  const { parseChartHead } = await server();
  const { readYamlValue } = await frontMatter();
  const yaml = [
    "markers: [{ at: 80 }, { at: 90, callout: Second }, { at: 100 }]",
    "bracket: { from: 80, to: 100, label: Notifications }",
    "stop: { at: 1000, label: 10x }",
    "break: { after: 100 }",
    "ticks: [{ at: 0, label: '0' }, { at: 1000, label: 10x purchased }]",
    "unit: '%'",
    "nonsense: [{ at: x }]",
  ].join("\n");
  const parsed = parseChartHead(yaml, { readYaml: readYamlValue });
  assert.deepEqual(
    parsed.problems.map((p) => p.code),
    ["unknown-prop"],
    "the scale keys are known",
  );
  const bad = parseChartHead(
    "markers: [{ label: no at }]\nstop: 7\nbreak: { after: soon }",
    {
      readYaml: readYamlValue,
    },
  );
  assert.deepEqual(
    bad.problems.map((p) => p.code),
    ["wrong-type", "wrong-type", "wrong-type"],
  );
  const head = readChartHead(parsed.head);
  assert.deepEqual(head.markers, [
    { at: 80 },
    { at: 90, callout: "Second" },
    { at: 100 },
  ]);
  assert.deepEqual(head.bracket, { from: 80, to: 100, label: "Notifications" });
  assert.deepEqual(head.stop, { at: 1000, label: "10x" });
  assert.deepEqual(head.break, { after: 100 });
  assert.deepEqual(head.ticks, [
    { at: 0, label: "0" },
    { at: 1000, label: "10x purchased" },
  ]);
  assert.equal(head.unit, "%");

  const header = ["Segment", "From", "To", "Tone"];
  const rows = [
    ["Overage", "100", "1000", "warning"],
    ["Purchased", "0", "100", "positive"],
    ["Broken", "x", "5", "neutral"],
    ["Odd", "0", "10", "purple"],
  ];
  const segments = scaleSegmentsOf(header, rows);
  assert.deepEqual(
    segments.map((s) => [s.label, s.from, s.to, s.tone]),
    [
      ["Purchased", 0, 100, "positive"],
      ["Odd", 0, 10, "neutral"],
      ["Overage", 100, 1000, "warning"],
    ],
    "sorted by from; a row without numbers left out; an unknown tone is neutral",
  );
  assert.equal(scaleToneColor("positive"), "var(--success)");
  assert.equal(scaleToneColor("3"), "var(--chart-3)");
  // The break compresses what lies beyond it to 60 % of what lies before it.
  const display = scaleDisplay(head, 1000);
  assert.equal(display(50), 50);
  assert.equal(display(100), 100);
  assert.equal(display(1000), 160);
  assert.equal(scaleDisplay(readChartHead(null), 1000)(1000), 1000);

  const spec = chartSpecOf({
    type: "scale",
    title: "T",
    header,
    rows: rows.slice(0, 2),
    head,
  });
  assert.equal(spec.type, "bar");
  assert.equal(spec.orientation, "horizontal");
  assert.equal(spec.stacked, "percent");
  assert.equal(spec.legend, false);
  // Series keys carry the source row's index (Purchased is row 1, Overage row 0).
  assert.deepEqual(spec.data, [{ scale: "", s1: 100, s0: 60 }]);
  assert.deepEqual(spec.series, [
    { key: "s1", label: "Purchased", color: "var(--success)" },
    { key: "s0", label: "Overage", color: "var(--warning)" },
  ]);
  // Gaps get transparent spacers so the stack and the overlay share one basis.
  const gapped = chartSpecOf({
    type: "scale",
    title: "",
    header,
    rows: [
      ["A", "10", "20", "neutral"],
      ["B", "30", "40", "neutral"],
    ],
    head: readChartHead(null),
  });
  assert.deepEqual(gapped.data, [
    { scale: "", g0: 10, s0: 10, g1: 10, s1: 10 },
  ]);
  assert.equal(gapped.series[0].color, "transparent");
  assert.equal(gapped.series[2].color, "transparent");
  // A stop beyond the last segment: a trailing spacer, so the stack spans the overlay's axis.
  const stopped = chartSpecOf({
    type: "scale",
    title: "",
    header,
    rows: [["A", "0", "50", "neutral"]],
    head: readChartHead({ stop: { at: 80 } }),
  });
  assert.deepEqual(stopped.data, [{ scale: "", s0: 50, gEnd: 30 }]);
  assert.deepEqual(stopped.series[1], { key: "gEnd", color: "transparent" });
  assert.equal(
    chartSpecOf({ type: "scale", title: "", header, rows: [], head }),
    null,
  );
});

test("percent areas use independent shares, leave gaps and keep the original amounts", async () => {
  const { chartSpecOf, percentAreaOf, readChartHead } = await client();
  const head = readChartHead({ direction: { stacking: "percent" } });
  const rows = [
    ["Jan", "20", "60"],
    ["Feb", "0", "0"],
    ["Mar", "", "20"],
    ["Apr", "", ""],
    ["May", "3", "1"],
  ];
  const input = {
    type: "area",
    header: ["Month", "North", "South"],
    rows,
    head,
  };
  const spec = chartSpecOf(input);
  assert.deepEqual(spec.axes.y.domain, [0, 1]);
  const drawing = percentAreaOf(spec);
  assert.deepEqual(
    drawing.data.map(({ edge0, edge1, edge2 }) => [edge0, edge1, edge2]),
    [
      [0, 0.25, 1],
      [undefined, undefined, undefined],
      [0, 0, 1],
      [undefined, undefined, undefined],
      [0, 0.75, 1],
    ],
  );
  assert.equal(drawing.data[0].source.North, 20);
  assert.equal(drawing.data[0].source.South, 60);
  assert.equal(drawing.data[2].source.North, "");
  assert.equal(
    percentAreaOf(chartSpecOf({ ...input, rows: [["Jan", "-1", "1"]] })),
    null,
  );
  assert.equal(chartSpecOf({ ...input, type: "bar" }).stacked, "percent");
});

test("document validation lets a percent area leave cells blank", async () => {
  const { parseDocumentBody } = await grammar();
  const document = (type, stacking, value) =>
    [
      "# Shares",
      "",
      `:::chart{type="${type}"}`,
      `direction: { stacking: ${stacking} }`,
      "---",
      "Month,North,South",
      `Jan,2,${value}`,
      ":::",
      "",
    ].join("\n");
  const errors = (type, stacking, value) =>
    parseDocumentBody(document(type, stacking, value)).diagnostics.filter(
      (d) => d.severity === "error",
    );
  assert.deepEqual(errors("area", "percent", ""), []);
  assert.equal(errors("area", "percent", "unknown").length, 1);
  assert.equal(errors("area", "stacked", "").length, 1);
  assert.equal(errors("bar", "percent", "").length, 1);
});
