/**
 * DG-162: the hero, chart and data table blocks. The grammar checks their attributes and their
 * raw body (CSV for a chart and a data table, picture, lead and links for a hero); the models
 * read the same body; the chart is one deterministic SVG drawn with the brand chart tokens; the
 * data table is the brand-ui table on screen and a plain table with every row on paper; and the
 * page preview (the published view and the print view draw through the same extensions) draws
 * each block, nested in a column grid too, with the exact SVG the model gives.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;

const grammar = () => import("../../server/managed/document-references.mjs");
// One module graph, so the paper display context the test provides is the one the views read.
let graph;
const entry = () =>
  (graph ??= load("scripts/tests/helpers/brand-blocks-entry.ts"));
const blocks = entry;
const svg = entry;
const views = entry;

const diagnosticsOf = async (text) =>
  (await grammar()).parseDocumentBody(text).diagnostics;

const CHART = [
  ':::chart{type="bar" title="Revenue by region" caption="In k EUR"}',
  "Region,2024,2025",
  "North,120,140",
  "South,90,110",
  "West,60,85",
  ":::",
].join("\n");

const TABLE = [
  ':::datatable{caption="Regions" rows="2"}',
  "Region,Owner,Revenue",
  "North,Ana,140",
  "South,Ben,110",
  'West,"Cleo, Jr.",85',
  ":::",
].join("\n");

const HERO = [
  ':::hero{title="Atlas" subtitle="Architecture as data"}',
  "![The platform](asset:0d2e8a1c-7c3b-4d1a-9b6e-1a2b3c4d5e6f)",
  "",
  "One workspace for diagrams,",
  "documents and stories.",
  "",
  "- [Read more](https://example.com/atlas)",
  "- [Script](javascript:void)",
  ":::",
].join("\n");

test("valid hero, chart and data table blocks give no diagnostics", async () => {
  const text = `# Title {#s-1}\n\n${HERO}\n\n${CHART}\n\n${TABLE}\n`.replace(
    "\n- [Script](javascript:void)",
    "",
  );
  assert.deepEqual(await diagnosticsOf(text), []);
});

test("the grammar reports attribute problems of each block", async () => {
  const cases = [
    [":::chart{type=bars}\nA,B\nx,1\n:::", "not-in-enum"],
    [":::chart\nA,B\nx,1\n:::", "missing-prop"],
    [":::chart{type=bar colour=red}\nA,B\nx,1\n:::", "unknown-prop"],
    [":::datatable{rows=0}\nA\nx\n:::", "out-of-range"],
    [":::datatable{rows=many}\nA\nx\n:::", "wrong-type"],
    [":::datatable{sortable=yes}\nA\nx\n:::", "not-in-enum"],
    // DG-249: only a standalone hero (not first in the body, not under a heading) needs a title.
    ["Text.\n\n:::hero{subtitle=x}\nLead.\n:::", "missing-prop"],
  ];
  for (const [text, code] of cases) {
    const found = await diagnosticsOf(text);
    assert.ok(
      found.some((d) => d.code === code && d.severity === "error"),
      `${code} for ${JSON.stringify(text)}: ${JSON.stringify(found)}`,
    );
  }
  // A leaf line cannot carry a body: the blocks are containers only.
  const leaf = await diagnosticsOf("::chart{type=bar}");
  assert.ok(
    leaf.some((d) => d.severity === "error"),
    JSON.stringify(leaf),
  );
});

test("the grammar reports an empty, ragged or non-numeric CSV body", async () => {
  const empty = ":::datatable\n:::";
  const [first] = await diagnosticsOf(empty);
  assert.equal(first.code, "wrong-type");
  assert.match(first.message, /needs CSV data/);
  assert.deepEqual(first.range, [0, ":::datatable".length]);

  const ragged = ":::datatable\nA,B\n1,2\n3\n:::";
  const raggedFound = await diagnosticsOf(ragged);
  assert.equal(raggedFound.length, 1);
  assert.equal(raggedFound[0].code, "wrong-type");
  assert.equal(
    ragged.slice(...raggedFound[0].range),
    "3",
    "the ragged record is marked",
  );

  const words = ":::chart{type=line}\nMonth,Sales\nJan,10\nFeb,ten\n:::";
  const wordsFound = await diagnosticsOf(words);
  assert.equal(wordsFound.length, 1);
  assert.match(wordsFound[0].message, /is a number/);
  assert.equal(
    words.slice(...wordsFound[0].range),
    "Feb,ten",
    "the record is marked",
  );

  const noSeries = ":::chart{type=bar}\nRegion\nNorth\n:::";
  assert.ok(
    (await diagnosticsOf(noSeries)).some((d) =>
      /label column and at least one number column/.test(d.message),
    ),
  );
  const negativePie = ":::chart{type=pie}\nPart,Share\nA,3\nB,-1\n:::";
  assert.ok(
    (await diagnosticsOf(negativePie)).some((d) => d.code === "out-of-range"),
  );
  const quoted = ':::datatable\nA,B\n"x, y","He said ""hi"""\n:::';
  assert.deepEqual(await diagnosticsOf(quoted), []);
  const broken = ':::datatable\nA,B\n"x" y,1\n:::';
  assert.equal((await diagnosticsOf(broken))[0]?.code, "wrong-type");
});

test("a block's body is data: a directive or fence line in it is reported, the block still closes", async () => {
  const text = [
    ":::chart{type=bar}",
    "A,B",
    "::image{src=asset:x}",
    "x,1",
    ":::",
    "",
    "# After {#s-a}",
  ].join("\n");
  const g = await grammar();
  const parsed = g.parseDocumentBody(text);
  assert.ok(
    parsed.diagnostics.some((d) => /body is data/.test(d.message)),
    JSON.stringify(parsed.diagnostics),
  );
  assert.equal(parsed.directives.length, 1, "the body line is no directive");
  assert.equal(parsed.directives[0].range[1], text.indexOf(":::\n") + 3);
  assert.equal(parsed.headings[0]?.id, "s-a");
});

test("a hero's body: one picture of an asset or document, safe links, lead paragraphs", async () => {
  const found = await diagnosticsOf(HERO);
  assert.equal(found.length, 1, JSON.stringify(found));
  assert.equal(found[0].severity, "warning");
  assert.equal(HERO.slice(...found[0].range), "- [Script](javascript:void)");
  const bad = await diagnosticsOf(
    ':::hero{title="T"}\n![x](https://example.com/a.png)\n:::',
  );
  assert.equal(bad[0]?.code, "bad-ref");
  const { brandBlockModel } = await blocks();
  const g = await grammar();
  const d = g.parseDocumentBody(HERO).directives[0];
  const model = brandBlockModel(
    "hero",
    d.attributes,
    HERO.slice(...d.bodyRange),
  );
  assert.equal(model.title, "Atlas");
  assert.equal(model.subtitle, "Architecture as data");
  assert.deepEqual(model.picture, {
    alt: "The platform",
    src: "asset:0d2e8a1c-7c3b-4d1a-9b6e-1a2b3c4d5e6f",
  });
  assert.deepEqual(model.lead, [
    "One workspace for diagrams, documents and stories.",
  ]);
  assert.deepEqual(
    model.links.map((l) => [l.label, l.safe]),
    [
      ["Read more", true],
      ["Script", false],
    ],
  );
});

test("the chart and table models read the CSV the grammar checks", async () => {
  const { brandBlockModel, brandBlocksOf, BRAND_BLOCK_PROBLEMS } =
    await blocks();
  const chart = brandBlockModel(
    "chart",
    { type: "line", title: "A &amp; B" },
    "Month,Sales,Cost\nJan,10,4\nFeb,,5\nMar,12,x\nBad\n",
  );
  assert.equal(chart.title, "A & B");
  assert.equal(chart.label, "Month");
  assert.deepEqual(chart.categories, ["Jan", "Feb", "Mar"]);
  assert.deepEqual(chart.series, [
    { name: "Sales", values: [10, null, 12] },
    { name: "Cost", values: [4, 5, null] },
  ]);
  assert.equal(chart.problem, null);
  assert.equal(
    brandBlockModel("chart", { type: "bars" }, "A,B\nx,1").problem,
    BRAND_BLOCK_PROBLEMS.chartType,
  );
  assert.equal(
    brandBlockModel("chart", { type: "bar" }, "A,B\nx,y").problem,
    BRAND_BLOCK_PROBLEMS.noValues,
  );
  assert.equal(
    brandBlockModel("chart", { type: "bar" }, "").problem,
    BRAND_BLOCK_PROBLEMS.noData,
  );

  const table = brandBlockModel(
    "datatable",
    { caption: "Regions", sortable: "false" },
    "Region,Revenue,Note\nNorth,140\nSouth,-3.5,late,extra\n",
  );
  assert.equal(table.pageSize, 10, "the default page size");
  assert.equal(table.sortable, false);
  assert.deepEqual(table.rows, [
    ["North", "140", ""],
    ["South", "-3.5", "late"],
  ]);
  assert.deepEqual(table.numeric, [false, true, false]);
  assert.equal(
    brandBlockModel("datatable", { rows: "25" }, "A\nx").pageSize,
    25,
  );

  // The page's map is keyed by each block's first colon.
  const text = `---\ntitle: T\n---\n\n${CHART}\n\n${TABLE}\n`;
  const all = brandBlocksOf(text);
  assert.deepEqual(
    [...all.entries()].map(([at, m]) => [at, m.kind]),
    [
      [text.indexOf(":::chart"), "chart"],
      [text.indexOf(":::datatable"), "datatable"],
    ],
  );
});

test("every starter block is valid and opens with content", async () => {
  const { BRAND_BLOCK_NAMES, brandBlockSource } = await blocks();
  for (const name of BRAND_BLOCK_NAMES) {
    const source = brandBlockSource(name);
    assert.ok(source.startsWith(`:::${name}{`), source);
    assert.ok(source.endsWith("\n:::"), source);
    assert.deepEqual(await diagnosticsOf(source), [], source);
  }
});

const chartOf = async (type, body) =>
  (await blocks()).brandBlockModel("chart", { type, title: "T" }, body);

const draw = async (model) => {
  const { ChartSvg } = await svg();
  return renderToStaticMarkup(h(ChartSvg, { model }));
};

const SALES = "Region,2024,2025\nNorth,120,140\nSouth,90,110\nWest,60,85";

test("each chart type draws one deterministic SVG with the brand chart tokens", async () => {
  const bodies = {
    bar: SALES,
    line: "Month,Sales\nJan,10\nFeb,\nMar,12\nApr,14",
    area: SALES,
    pie: "Part,Share\nA,3\nB,1\nC,0",
    donut: "Part,Share\nA,3\nB,1",
    scatter: "Weight,Height,Other\n1,2,3\n2.5,4,1\n4,8,2",
    kpi: SALES,
  };
  for (const [type, body] of Object.entries(bodies)) {
    const model = await chartOf(type, body);
    assert.equal(model.problem, null, type);
    const first = await draw(model);
    const second = await draw(await chartOf(type, body));
    assert.equal(first, second, `${type}: the same model draws the same bytes`);
    assert.match(first, /^<svg [^>]*role="img"/, type);
    assert.match(first, /viewBox="0 0 640 /, type);
    // A key figure tile uses the surface, grid and text tokens, every other chart a series colour.
    assert.match(
      first,
      type === "kpi" ? /var\(--chart-background\)/ : /var\(--chart-1\)/,
      type,
    );
    assert.doesNotMatch(
      first,
      /<animate|transition|\sid="|#[0-9a-fA-F]{3,6}\b/,
      type,
    );
    assert.doesNotMatch(first, /NaN|Infinity|undefined/, type);
    // Coordinates are rounded to two decimals at most.
    assert.doesNotMatch(first, /\d\.\d{3,}/, type);
  }
});

test("chart drawings carry the data: bars, gaps, slices, points and key figures", async () => {
  const bar = await draw(await chartOf("bar", SALES));
  const bars = bar.match(/<rect [^>]*style="fill:var\(--chart-[12]\)"/g) ?? [];
  // 3 records x 2 series, plus the 2 legend swatches.
  assert.equal(bars.length, 8);
  assert.match(bar, /data-part="legend"/);
  assert.match(
    bar,
    /<desc>Region by 2024, 2025: North 120, 140; South 90, 110; West 60, 85\.<\/desc>/,
  );

  const line = await draw(
    await chartOf("line", "Month,Sales\nJan,10\nFeb,\nMar,12\nApr,14"),
  );
  const paths = line.match(/<path [^>]*fill="none"/g) ?? [];
  assert.equal(paths.length, 2, "a missing value breaks the line");
  assert.doesNotMatch(line, /data-part="legend"/, "one series needs no legend");

  const pie = await draw(await chartOf("pie", "Part,Share\nA,3\nB,1\nC,0"));
  assert.equal(
    (pie.match(/<path /g) ?? []).length,
    2,
    "a zero slice is left out",
  );
  assert.match(pie, /A 3 \(75%\)/);
  const whole = await draw(await chartOf("donut", "Part,Share\nA,5"));
  assert.match(whole, /fill-rule="evenodd"/, "one slice is a full ring");

  const scatter = await draw(
    await chartOf("scatter", "Weight,Height,Other\n1,2,3\n2.5,4,1\n4,8,2"),
  );
  assert.equal((scatter.match(/<circle /g) ?? []).length, 6);

  const kpi = await draw(await chartOf("kpi", SALES));
  assert.match(kpi, />140</);
  assert.match(kpi, /\+16\.7% vs 2024/);
  assert.match(kpi, /var\(--success-text\)/);
  const down = await draw(await chartOf("kpi", "M,Q1,Q2\nCost,200,150"));
  assert.match(down, /-25% vs Q1/);
  assert.match(down, /var\(--destructive\)/);

  const { formatValue, formatAxisNumber, niceTicks } = await svg();
  assert.equal(formatValue(1234567.891), "1,234,567.89");
  assert.equal(formatAxisNumber(25000), "25k");
  assert.equal(formatAxisNumber(-3200000), "-3.2M");
  assert.deepEqual(niceTicks(0, 140), [0, 50, 100, 150]);
  assert.deepEqual(niceTicks(0.1, 0.3), [0.1, 0.15, 0.2, 0.25, 0.3]);
});

test("the chart block draws its title, the SVG and its caption, or says why it cannot", async () => {
  const { ChartBlock } = await views();
  const model = await chartOf("bar", SALES);
  const markup = renderToStaticMarkup(
    h(ChartBlock, { model: { ...model, caption: "In k EUR" } }),
  );
  assert.match(markup, /^<figure data-slot="atlas-chart" data-type="bar"/);
  assert.ok(
    markup.includes(await draw(model)),
    "the block draws the model's SVG",
  );
  assert.match(markup, /<figcaption[^>]*><span>In k EUR<\/span><\/figcaption>/);
  // DG-176: the head's dek and source lines frame the drawing.
  const framed = renderToStaticMarkup(
    h(ChartBlock, {
      model: await chartOf(
        "bar",
        `dek: Two years side by side\nsource: Finance\n---\n${SALES}`,
      ),
    }),
  );
  assert.match(framed, /data-part="dek"[^>]*>Two years side by side</);
  assert.match(framed, /data-part="source"[^>]*>Source: Finance</);
  const broken = renderToStaticMarkup(
    h(ChartBlock, { model: await chartOf("bars", SALES) }),
  );
  assert.match(broken, /role="note"[^>]*>Choose a chart type/);
  assert.doesNotMatch(broken, /<svg/);
});

test("the data table pages on screen and prints every row on paper", async () => {
  const { DataTableBlock } = await views();
  const { FigureDisplayContext } = await entry();
  const { brandBlockModel } = await blocks();
  const body = [
    "Region,Revenue",
    ...Array.from({ length: 12 }, (_, i) => `R${i + 1},${i * 10}`),
  ].join("\n");
  const model = brandBlockModel(
    "datatable",
    { caption: "Regions", rows: "5" },
    body,
  );
  const screen = renderToStaticMarkup(h(DataTableBlock, { model }));
  assert.match(screen, /data-slot="atlas-datatable"/);
  assert.ok(screen.includes(">R5<"), "the first page is drawn");
  assert.ok(!screen.includes(">R6<"), "the second page is not");
  assert.match(
    screen,
    /<button/,
    "the pager and the sort headers are controls",
  );

  const paper = renderToStaticMarkup(
    h(
      FigureDisplayContext.Provider,
      { value: { audience: "internal", eager: true, paper: true } },
      h(DataTableBlock, { model }),
    ),
  );
  assert.match(paper, /data-slot="atlas-datatable" data-paper=""/);
  assert.equal(
    (paper.match(/<tr>/g) ?? []).length,
    13,
    "the header and all 12 rows",
  );
  assert.doesNotMatch(paper, /<button/);
  assert.match(paper, /<caption[^>]*>Regions<\/caption>/);
  assert.match(
    paper,
    /<th scope="col" class="[^"]*text-right/,
    "a number column aligns at the end",
  );
});

test("the page preview draws every block, nested in a column grid too, with the model's SVG", async () => {
  const { DocumentationMarkdown } = await load(
    "src/documentation/documentation-markdown.tsx",
  );
  const { bodyExtensionsOf } = await load(
    "src/managed/use-document-references.ts",
  );
  const text = [
    "# Title {#s-1}",
    "",
    HERO,
    "",
    ":::columns",
    ":::column",
    CHART,
    ":::",
    ":::column",
    TABLE,
    ":::",
    ":::",
    "",
    "Closing paragraph.",
    "",
  ].join("\n");
  assert.deepEqual(
    (await diagnosticsOf(text)).map((d) => d.severity),
    ["warning"],
    "only the hero's unsafe link",
  );
  const markup = renderToStaticMarkup(
    h(DocumentationMarkdown, {
      text,
      extensions: bodyExtensionsOf(text, null, { images: null }),
    }),
  );
  assert.match(markup, /data-slot="atlas-hero"/);
  assert.match(markup, />Atlas<\/p>/);
  assert.match(markup, /href="https:\/\/example.com\/atlas"/);
  assert.doesNotMatch(
    markup,
    /javascript:/,
    "an unsafe link is only its label",
  );
  assert.match(
    markup,
    /data-part="picture"[^>]*>.*The platform/,
    "the unresolved picture shows its text",
  );
  assert.match(markup, /data-slot="atlas-columns"/);
  assert.match(markup, /data-slot="atlas-chart"/);
  assert.match(markup, /data-slot="atlas-datatable"/);
  const { brandBlocksOf } = await blocks();
  const chart = brandBlocksOf(text).get(text.indexOf(":::chart"));
  assert.ok(
    markup.includes(await draw(chart)),
    "the preview draws the model's SVG",
  );
  // The CSV is drawn, never shown as text, and nothing after the grid is swallowed.
  assert.doesNotMatch(markup, /Region,2024,2025|North,120,140/);
  assert.doesNotMatch(markup, />:::</);
  assert.match(markup, /Closing paragraph\./);
});

test("a chart head past a YAML write bound reads as unreadable, as the server reads it", async () => {
  // DG-444: the brand-block reader holds the head to the write bounds before it parses.
  const { parseChartHead } =
    await import("../../server/managed/chart-head.mjs");
  const { boundedYaml } =
    await import("../../server/managed/document-inspection.mjs");
  const heads = {
    tags: "dek: !!set { x }\n",
    keyComparisons:
      Array.from({ length: 5001 }, (_, i) => `k${i}: 1`).join("\n") + "\n",
  };
  for (const [bound, head] of Object.entries(heads)) {
    const model = await chartOf("bar", `${head}---\n${SALES}`);
    const server = parseChartHead(head, { readYaml: boundedYaml });
    assert.deepEqual(
      model.headProblems,
      ["The chart's design is not readable YAML."],
      bound,
    );
    assert.deepEqual(
      model.headProblems,
      server.problems.map((p) => p.message),
      bound,
    );
  }
});

test("a percent area needs at least one numeric cell, and zero counts as numeric", async () => {
  const { brandBlockModel, BRAND_BLOCK_PROBLEMS } = await blocks();
  const model = (rows) =>
    brandBlockModel(
      "chart",
      { type: "area" },
      `direction: { stacking: percent }\n---\nMonth,North,South\n${rows}`,
    );
  assert.equal(model("Jan,,\nFeb,,").problem, BRAND_BLOCK_PROBLEMS.noValues);
  assert.equal(model("Jan,,\nFeb,0,").problem, null);
});
