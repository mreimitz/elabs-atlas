/**
 * DG-557 milestone 2: the before-and-after comparison of the chart conversion. The inventory
 * hands each old chart's text to the drawing (inline, block and story, every old type), and the
 * drawing reads it as the document's old chart block does; the page holds the pictures, the
 * reasons and the owner's choices, escapes every text, and loads nothing; the command writes only
 * under `.local/` and stores no chart. The browser drawing itself is `chart-look-draw.mjs`, run
 * by hand (the node page probe in the item's log).
 *
 * Run: node --test scripts/tests/chart-conversion-compare.test.mjs
 */
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  TYPE_FORMS,
  inventoryCharts,
} from "../../server/managed/chart-conversion.mjs";
import { BLOCK_CHART_TYPES } from "../../server/managed/document-references.mjs";
import {
  ACCEPTED_LOOKS,
  comparisonCases,
  comparisonPage,
  compareFolder,
  main,
  parseCompareArgs,
} from "../chart-conversion-compare.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
let blocks;
const oldModel = async (attributes, body) =>
  (blocks ??= (
    await runnerImport(`${root}scripts/tests/helpers/brand-blocks-entry.ts`, {
      server: { fs: { strict: false } },
    })
  ).module).brandBlockModel("chart", attributes, body);

const BLOCK_ID = "11111111-1111-4111-8111-111111111111";
// CSV each old type was drawn from; every other type takes the generic one.
const CSV = {
  scatter: "Spend,Return\n1,2\n3,4\n",
  calendar: "Day,Count\n2026-01-01,3\n2026-01-02,4\n",
  heatmap: "Row,Column,Value\nA,X,1\nA,Y,2\nB,X,3\n",
  candlestick:
    "Day,Open,High,Low,Close\n2026-01-05,1,3,0,2\n2026-01-06,2,4,1,3\n",
  dumbbell: "Team,Before,After\nA,1,3\nB,3,2\n",
  scale: "Segment,From,To\nIncluded,0,100\nExtra,100,300\n",
};
const GENERIC = "Name,Value\nA,1\nB,3\n";
const csvOf = (type) => CSV[type] ?? GENERIC;
const doc = (body) => `---\ntitle: Sales\n---\n${body}`;
const indent = (text) =>
  text
    .split("\n")
    .map((line) => (line ? `  ${line}` : line))
    .join("\n");

/** The same old chart of `type` in each of the three forms, read with drawings. */
function threeForms(type) {
  const csv = csvOf(type);
  const inline = inventoryCharts({
    kind: "doc",
    text: doc(`:::chart{type=${type} title="Chart"}\n${csv}:::\n`),
    documentTitle: "Sales",
    withDrawing: true,
  }).charts[0];
  const block = inventoryCharts({
    kind: "doc",
    text: doc(`::block{ref="blk/${BLOCK_ID}"}\n`),
    documentTitle: "Sales",
    blocks: [
      {
        id: BLOCK_ID,
        title: "Block",
        definition: `type: ${type}\ntitle: Chart\ndata: |\n${indent(csv)}`,
      },
    ],
    withDrawing: true,
  }).charts[0];
  const story = inventoryCharts({
    kind: "story",
    text: `# S\n\n:::chart{type=${type} title="Chart"}\n${csv}:::\n`,
    withDrawing: true,
  }).charts[0];
  return { inline, block, story };
}

test("every old type, in every form, hands the drawing its attributes and its text", async () => {
  for (const type of BLOCK_CHART_TYPES) {
    const forms = threeForms(type);
    for (const [form, chart] of Object.entries(forms)) {
      assert.ok(chart.drawing, `${type} ${form} has a drawing`);
      assert.equal(chart.drawing.attributes.type, type, `${type} ${form}`);
      assert.equal(chart.drawing.attributes.title, "Chart", `${type} ${form}`);
      assert.equal(
        chart.drawing.body.trim(),
        csvOf(type).trim(),
        `${type} ${form}: the body is the chart's CSV`,
      );
      // The old chart block reads it as it reads the chart in a document.
      const model = await oldModel(
        chart.drawing.attributes,
        chart.drawing.body,
      );
      assert.equal(model.kind, "chart", `${type} ${form}`);
      assert.equal(model.type, type, `${type} ${form}`);
      // The conversion is the same with or without the drawing.
      assert.equal(
        Boolean(chart.asset),
        TYPE_FORMS[type] !== null && chart.refusals.length === 0,
      );
    }
    // One chart drawn the same way, whichever form held it.
    const { inline, block, story } = forms;
    const models = await Promise.all(
      [inline, block, story].map((c) =>
        oldModel(c.drawing.attributes, c.drawing.body),
      ),
    );
    assert.deepEqual(models[1].series, models[0].series, `${type} block`);
    assert.deepEqual(models[2].series, models[0].series, `${type} story`);
  }
});

test("without the option nothing changes: no drawing, the same inventory", () => {
  const text = doc(':::chart{type=bar title="Chart"}\nName,Value\nA,1\n:::\n');
  const plain = inventoryCharts({ kind: "doc", text });
  const drawn = inventoryCharts({ kind: "doc", text, withDrawing: true });
  assert.equal("drawing" in plain.charts[0], false);
  const { drawing, ...rest } = drawn.charts[0];
  assert.ok(drawing);
  assert.deepEqual(rest, plain.charts[0]);
  assert.equal(drawn.rewritten, plain.rewritten);
});

const documentOf = (id, title, text, kind = "doc") => ({
  id,
  title,
  kind,
  trashed: false,
  inventory: inventoryCharts({
    kind,
    text,
    documentTitle: title,
    withDrawing: true,
  }),
});

const SAMPLE = [
  documentOf(
    "aaaaaaaa-0000-4000-8000-000000000001",
    "Sales <script>alert(1)</script>",
    doc(
      [
        // Its height only changed the look: left out, already accepted.
        ':::chart{type=bar title="Revenue" height=200}',
        "Region,Value",
        "North,1",
        ":::",
        "",
        // A filled map has no new form yet: drawn old only, with its reason.
        ':::chart{type=choropleth title="Map"}',
        "Region,Value",
        "DE,1",
        ":::",
        "",
        // A grammar error: the old drawing cannot read it either.
        ":::chart{type=bar title=",
        "a,b",
        ":::",
        "",
      ].join("\n"),
    ),
  ),
  documentOf(
    "aaaaaaaa-0000-4000-8000-000000000002",
    "Review",
    '# S\n\n:::chart{type=line title="Trend"}\nMonth,Value\nJan,1\nFeb,2\n:::\n',
    "story",
  ),
];

test("cases: converted charts drawn both ways, refused ones old only, unreadable ones listed", () => {
  const { entries, cases } = comparisonCases(SAMPLE);
  assert.equal(entries.length, 4);
  const [bar, map, broken, line] = entries;
  assert.equal(bar.case, "c1-1");
  assert.equal(bar.targetForm, "columns");
  assert.equal(map.targetForm, null);
  assert.ok(map.refusals.length > 0);
  assert.equal(broken.case, null);
  assert.equal(broken.notDrawn, "unreadable");
  assert.equal(line.case, "c2-1");
  assert.equal(line.form, "story");
  assert.deepEqual(
    cases.map((c) => [c.name, Boolean(c.before), Boolean(c.after)]),
    [
      ["c1-1", true, true],
      ["c1-2", true, false],
      ["c2-1", true, true],
    ],
  );
  const limited = comparisonCases(SAMPLE, { limit: 1 });
  assert.equal(limited.cases.length, 1);
  assert.equal(limited.entries[1].notDrawn, "limit");
});

const PNG = Buffer.from("not really a picture");

test("the page escapes every text, loads nothing and asks only about converted charts", () => {
  const { entries, cases } = comparisonCases(SAMPLE);
  const pictures = new Map(cases.map((c) => [c.name, { light: PNG }]));
  const html = comparisonPage({
    generatedAt: "2026-12-20 10:00",
    totals: {
      documents: 2,
      documentsWithCharts: 2,
      charts: 4,
      convertible: 2,
      notConvertible: 2,
    },
    entries,
    pictures,
    problems: [{ name: "c1-2", problem: "Not drawn: <b>x</b>" }],
  });
  assert.ok(!html.includes("<script>alert(1)"), "a title is escaped");
  assert.match(html, /Sales &lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /Not drawn: &lt;b&gt;x&lt;\/b&gt;/);
  assert.match(
    html,
    /Content-Security-Policy" content="default-src 'none'; img-src data:;/,
  );
  assert.doesNotMatch(html, /(src|href)="(https?:)?\/\//);
  assert.equal(
    html.split(`src="data:image/png;base64,${PNG.toString("base64")}"`).length -
      1,
    3,
  );
  // Answers only for the two charts that convert.
  assert.equal(html.split('value="accepted"').length - 1, 2);
  assert.match(html, /cannot be read as a chart/);
  assert.deepEqual(entries[0].leftOut, ["attribute.height"]);
  assert.equal(html.split(ACCEPTED_LOOKS).length - 1, 1);
});

test("the command line, and a folder only under .local/", () => {
  assert.deepEqual(parseCompareArgs([]), {
    from: null,
    out: null,
    dark: false,
    limit: 400,
  });
  assert.deepEqual(
    parseCompareArgs(["--dark", "--limit", "5", "--from", "x.json"]),
    { from: "x.json", out: null, dark: true, limit: 5 },
  );
  for (const bad of [["--limit", "0"], ["--out"], ["--what"]])
    assert.throws(() => parseCompareArgs(bad), { code: "usage" });
  const at = new Date("2026-12-20T10:05:00Z");
  assert.equal(
    compareFolder(null, at, "/r"),
    "/r/.local/chart-conversion-compare/2026-12-20T10-05",
  );
  for (const outside of ["/tmp/x", "../x", ".local", "docs/x"])
    assert.throws(() => compareFolder(outside, at, "/r"), { code: "usage" });
});

test("the command draws from a saved inventory and writes only its folder", async () => {
  const dir = await mkdtemp(join(tmpdir(), "chart-compare-"));
  try {
    const from = join(dir, "inventory.json");
    await writeFile(from, JSON.stringify({ documents: SAMPLE }));
    const drawn = [];
    const draw = async (cases, options) => {
      drawn.push({ cases, options });
      return {
        pictures: new Map(cases.map((c) => [c.name, { light: PNG }])),
        problems: [],
      };
    };
    const result = await main(
      ["--from", from, "--out", ".local/compare"],
      {},
      { root: dir, draw, now: new Date("2026-12-20T10:00:00Z") },
    );
    assert.equal(result.folder, join(dir, ".local/compare"));
    assert.equal(drawn.length, 1);
    assert.deepEqual(drawn[0].options.schemes, ["light"]);
    assert.equal(drawn[0].cases.length, 3);
    const html = await readFile(join(result.folder, "index.html"), "utf8");
    assert.match(html, /Chart conversion: before and after/);
    const saved = JSON.parse(
      await readFile(join(result.folder, "inventory.json"), "utf8"),
    );
    assert.equal(saved.documents.length, 2);
    // Only its owner reads what it wrote: the charts of real documents.
    assert.equal(
      (await stat(join(result.folder, "index.html"))).mode & 0o077,
      0,
    );
    await assert.rejects(stat(join(result.folder, "vite-cache")));
    // No database is needed for --from; without it the database is required.
    await assert.rejects(
      main(["--out", ".local/other"], {}, { root: dir, draw }),
      { code: "database-config-required" },
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
