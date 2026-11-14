/**
 * DG-250: the metrics and faq blocks (RS-20 contract §1). The grammar checks a metrics block's
 * CSV (`value,label,note`, at most 8 records; each problem's kind is its code) and warns about a
 * faq without a question; a heading inside a faq is a question that keeps its id. The metrics
 * model reads the tiles; the view is brand-ui `MetricCard`s in a `MetricGrid` on screen in the
 * card tone and plain tiles in the rule tone and on paper. The page preview groups a faq's
 * questions with their answers, opens the one the page's section address names, and draws every
 * answer as a list in the list style and on paper. The flattened Markdown keeps both blocks.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { parseDocumentBody } from "../../server/managed/document-references.mjs";
import { flattenDocument } from "../../server/managed/document-flatten.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;
// One module graph, so the contexts the test provides are the ones the views read.
let graph;
const entry = () =>
  (graph ??= load("scripts/tests/helpers/metrics-faq-entry.ts"));

const diagnostics = (text) =>
  parseDocumentBody(text).diagnostics.map((d) => [
    d.code,
    d.severity,
    text.slice(d.range[0], d.range[1]),
  ]);

const METRICS = [
  ":::metrics{columns=3 tone=rule}",
  "value,label,note",
  "150,users,Staff at all levels",
  "90%,forecast accuracy,Attendance per site",
  "Third,most popular application,After browser and e-mail",
  ":::",
].join("\n");

const FAQ = [
  ":::faq",
  "### Which data sources? {#q-ds}",
  "",
  "Thirty internal and twenty external.",
  "",
  "### Who uses it?",
  "",
  "Staff at every level.",
  ":::",
].join("\n");

test("valid metrics and faq blocks give no diagnostics; a faq's headings are questions with their ids", () => {
  const text = `# Title {#top}\n\n${METRICS}\n\n${FAQ}\n`;
  assert.deepEqual(diagnostics(text), []);
  assert.deepEqual(
    parseDocumentBody(text).headings.map((heading) => [
      heading.id,
      heading.inFaq === true,
    ]),
    [
      ["top", false],
      ["q-ds", true],
      [null, true],
    ],
  );
});

test("the grammar reports a metrics block's attributes and CSV with the problem as the code", () => {
  const nine = Array.from({ length: 9 }, (_, i) => `${i},L${i}`).join("\n");
  const cases = [
    [
      ":::metrics{columns=5}\nvalue,label\n1,a\n:::",
      [["not-in-enum", "error", "5"]],
    ],
    [
      ":::metrics{tone=navy}\nvalue,label\n1,a\n:::",
      [["not-in-enum", "error", "navy"]],
    ],
    [":::metrics\n:::", [["empty", "error", ":::metrics"]]],
    [
      ":::metrics\nvalue,label,note\n:::",
      [["no-data", "error", "value,label,note"]],
    ],
    [
      ":::metrics\nvalue,,note\n1,a,b\n:::",
      [["empty-name", "error", "value,,note"]],
    ],
    [":::metrics\nvalue,label\n1\n:::", [["ragged", "error", "1"]]],
    [`:::metrics\nvalue,label\n${nine}\n:::`, [["ragged", "error", "8,L8"]]],
  ];
  for (const [text, expected] of cases)
    assert.deepEqual(diagnostics(text), expected, text);
  // The data table keeps its own code for the same problem (owner decision 2026-10-27).
  assert.deepEqual(diagnostics(":::datatable\nA,B\n1\n:::"), [
    ["wrong-type", "error", "1"],
  ]);
});

test("a faq with no heading is a warning; style and columns are checked", () => {
  assert.deepEqual(diagnostics(":::faq\nJust text.\n:::"), [
    ["wrong-type", "warning", ":::faq"],
  ]);
  assert.deepEqual(
    diagnostics(":::faq{style=grid columns=3}\n### Q\nA.\n:::"),
    [
      ["not-in-enum", "error", "grid"],
      ["not-in-enum", "error", "3"],
    ],
  );
});

test("the metrics model reads tiles by the header's names, else by position", async () => {
  const { brandBlockModel } = await entry();
  const named = brandBlockModel(
    "metrics",
    {},
    "note,value,label\nAll levels,150,users\n,90%,accuracy",
  );
  assert.deepEqual(named.tiles, [
    { value: "150", label: "users", note: "All levels" },
    { value: "90%", label: "accuracy", note: "" },
  ]);
  assert.equal(named.columns, 2, "two tiles, two columns");
  assert.equal(named.tone, "card");
  assert.equal(named.problem, null);
  const positional = brandBlockModel(
    "metrics",
    { columns: "4", tone: "rule" },
    "a,b,c\n1,one,first\n2,two,second\n3,three,third",
  );
  assert.deepEqual(positional.tiles[2], {
    value: "3",
    label: "three",
    note: "third",
  });
  assert.equal(positional.columns, 4);
  assert.equal(positional.tone, "rule");
  const many = brandBlockModel(
    "metrics",
    {},
    `value,label\n${Array.from({ length: 10 }, (_, i) => `${i},L${i}`).join("\n")}`,
  );
  assert.equal(many.tiles.length, 8, "at most 8 tiles");
  assert.equal(many.columns, 4);
  assert.ok(brandBlockModel("metrics", {}, "value,label").problem);
  assert.ok(brandBlockModel("metrics", {}, "").problem);
});

test("metrics draw brand MetricCards in the card tone, plain tiles in the rule tone and on paper", async () => {
  const { MetricsBlock, brandBlockModel, FigureDisplayContext } = await entry();
  const body = "value,label,note\n150,users,All levels\n90%,accuracy,Per site";
  const card = renderToStaticMarkup(
    h(MetricsBlock, { model: brandBlockModel("metrics", {}, body) }),
  );
  assert.match(card, /data-slot="atlas-metrics" data-tone="card"/);
  assert.equal((card.match(/data-slot="card"/g) ?? []).length, 2);
  assert.match(card, /tabular-nums[^>]*>150</);
  assert.match(card, /atlas-metric-card/);
  assert.doesNotMatch(card, /data-slot="atlas-metric"/);
  const rule = renderToStaticMarkup(
    h(MetricsBlock, {
      model: brandBlockModel("metrics", { tone: "rule" }, body),
    }),
  );
  assert.match(rule, /data-tone="rule"/);
  assert.equal((rule.match(/data-slot="atlas-metric"/g) ?? []).length, 2);
  assert.match(
    rule,
    /<dt[^>]*>users<\/dt><dd[^>]*atlas-metric__value[^>]*>150<\/dd>/,
  );
  assert.doesNotMatch(rule, /data-slot="card"/);
  const paper = renderToStaticMarkup(
    h(
      FigureDisplayContext.Provider,
      { value: { audience: "internal", eager: true, paper: true } },
      h(MetricsBlock, { model: brandBlockModel("metrics", {}, body) }),
    ),
  );
  assert.match(paper, /data-paper=""/);
  assert.equal((paper.match(/data-slot="atlas-metric"/g) ?? []).length, 2);
  assert.doesNotMatch(paper, /data-slot="card"/);
});

const preview = async (text, { section = null, paper = false } = {}) => {
  const {
    DocumentationMarkdown,
    bodyExtensionsOf,
    OpenSectionContext,
    FigureDisplayContext,
  } = await entry();
  const page = h(DocumentationMarkdown, {
    text,
    extensions: bodyExtensionsOf(text, null, { images: null }),
  });
  return renderToStaticMarkup(
    h(
      FigureDisplayContext.Provider,
      { value: { audience: "internal", eager: true, paper } },
      h(OpenSectionContext.Provider, { value: section }, page),
    ),
  );
};

const openItems = (markup) =>
  [
    ...markup.matchAll(
      /data-slot="atlas-faq-item"[^>]*data-state="open"|data-state="open"[^>]*data-slot="atlas-faq-item"/g,
    ),
  ].length;

test("the preview draws a faq as an accordion of its questions, the answers closed", async () => {
  const markup = await preview(`${METRICS}\n\n${FAQ}\n`);
  assert.match(markup, /data-slot="atlas-metrics" data-tone="rule"/);
  assert.match(markup, /data-slot="atlas-faq" data-style="accordion"/);
  assert.equal((markup.match(/data-slot="atlas-faq-item"/g) ?? []).length, 2);
  assert.match(
    markup,
    /<button[^>]*data-heading-line="9"[^>]*>Which data sources\?/,
  );
  assert.doesNotMatch(markup, /\{#q-ds\}/, "the id is not drawn");
  assert.equal(openItems(markup), 0);
});

test("a page opened at a question's id opens that answer", async () => {
  const markup = await preview(`${FAQ}\n`, { section: "q-ds" });
  assert.equal(openItems(markup), 1);
  assert.match(markup, /Thirty internal and twenty external/);
  assert.equal(openItems(await preview(`${FAQ}\n`, { section: "other" })), 0);
});

test("the list style and paper show every question with its answer, in two columns when asked", async () => {
  const list = FAQ.replace(":::faq", ":::faq{style=list columns=2}");
  const markup = await preview(`${list}\n`);
  assert.match(
    markup,
    /data-slot="atlas-faq" data-style="list" data-columns="2"/,
  );
  assert.match(
    markup,
    /<h5[^>]*data-heading-line="2"[^>]*><span aria-hidden="true"[^>]*>Q<\/span><span>Which data sources\?/,
  );
  assert.match(markup, /Thirty internal and twenty external/);
  assert.match(markup, /Staff at every level/);
  const paper = await preview(`${FAQ}\n`, { paper: true });
  assert.match(paper, /data-style="list" data-columns="1" data-paper=""/);
  assert.match(paper, /Staff at every level/);
  assert.doesNotMatch(paper, /<button/);
});

test("a faq with no question is shown as plain text, as its warning says", async () => {
  // Screenshot, 1440px: an empty faq drew a lone rule and an empty accordion.
  const markup = await preview(":::faq\nJust a sentence.\n:::\n");
  assert.match(markup, /data-slot="atlas-faq" data-style="plain"/);
  assert.match(markup, /<p[^>]*>Just a sentence\.<\/p>/);
  assert.doesNotMatch(markup, /border-t|data-orientation/);
});

test("the flattened Markdown keeps a metrics and a faq block byte for byte", async () => {
  const text = `# Title {#top}\n\n${METRICS}\n\n${FAQ}\n`;
  const { markdown } = await flattenDocument({
    text,
    references: {
      documentId: "00000000-0000-4000-8000-000000000002",
      embeds: [],
    },
  });
  assert.equal(markdown, text);
});
