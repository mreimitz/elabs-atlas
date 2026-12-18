/**
 * DG-560: a chart as one offline page. The file is read as a browser would take it apart, and the
 * page's own script (`src/viewer/chart.tsx`) is run in the test DOM on what the file holds. The
 * bundled template is checked by its build (`scripts/build-viewer.mjs`) and the hosted walk.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/chart-page.test.mjs
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { loadSource } from "./helpers/chart-sheet-mount.mjs";

globalThis.IS_REACT_ACT_ENVIRONMENT = false;

const TEXT = `# INTERNAL: not for readers
chart: 1
title: Orders on time
form: line
data:
  columns:
    - { key: month, label: Month, type: date }
    - { key: share, label: Share, type: number, unit: "%" }
  rows:
    - ["2026-01", 91]
    - ["2026-02", 92]
    - ["2026-03", 93.5] # INTERNAL: corrected by hand
encoding: { x: month, y: [share] }
text:
  headline: { text: "Deliveries recovered </script><img src=x>" }
  source: { text: "Source: order system" }
parts:
  - { id: chart, kind: chart, width: full }
steps:
  - id: first
    title: First step
    narration: The year starts low.
  - id: second
    title: Second step
    narration: March is the best month.
`;
const { chartToExport } = await loadSource(
  "src/managed/charts/chart-export.tsx",
);
const { chartHtml, fetchChartTemplate } = await loadSource(
  "src/viewer/chart-html.ts",
);
const { chartSnapshot, readChartSnapshot } = await loadSource(
  "src/viewer/chart-snapshot.ts",
);
const { LIGHT_THEME, DARK_THEME } = await loadSource("src/themes/app-theme.ts");
const TEMPLATE = {
  code: 'globalThis.page = "</script>";',
  css: "body { color: red }",
};
const snapshotOf = (html) =>
  html.match(
    /<script id="atlas-snapshot" type="application\/json">(.*?)<\/script>/s,
  )[1];

test("the file holds one script its policy names, no address, and the chart without its comments", async () => {
  const html = await chartHtml(
    chartToExport(TEXT),
    DARK_THEME,
    TEMPLATE,
    'Orders "on" <time>',
    { name: "Example & Co", shortName: "" },
  );
  const scripts = [...html.matchAll(/<script>(.*?)<\/script>/gs)];
  assert.equal(scripts.length, 1);
  const hash = createHash("sha256").update(scripts[0][1]).digest("base64");
  const policy = html.match(/Content-Security-Policy" content="([^"]*)"/)[1];
  assert.ok(policy.includes(`script-src &#39;sha256-${hash}&#39;;`));
  for (const rule of ["default-src", "connect-src", "form-action", "base-uri"])
    assert.ok(policy.includes(`${rule} &#39;none&#39;`), rule);
  assert.doesNotMatch(html, /https?:\/\/|<link|<img/);
  assert.doesNotMatch(html, /INTERNAL/);
  assert.ok(html.includes(`data-theme="${DARK_THEME}"`));
  assert.ok(html.includes('data-color-scheme="dark"'));
  assert.ok(html.includes("<title>Orders &quot;on&quot; &lt;time&gt;</title>"));
  assert.ok(html.includes('content="Example &amp; Co"'));
  const { chart, theme } = readChartSnapshot(snapshotOf(html));
  assert.equal(theme, DARK_THEME);
  assert.deepEqual(chart, chartToExport(TEXT));
});

test("a page that could not open is refused, with the reason in words", async () => {
  const good = chartSnapshot(chartToExport(TEXT), LIGHT_THEME);
  readChartSnapshot(JSON.stringify(good));
  for (const source of [null, "", " ".repeat(12_000_001)])
    assert.throws(() => readChartSnapshot(source), /missing or too large/);
  for (const change of [
    { version: 2 },
    { kind: "diagram" },
    { theme: "no-such-theme" },
    { extra: true },
  ])
    assert.throws(
      () => readChartSnapshot(JSON.stringify({ ...good, ...change })),
      /unsupported version/,
    );
  const { form: _, ...formless } = good.chart;
  assert.throws(
    () => readChartSnapshot(JSON.stringify({ ...good, chart: formless })),
    (error) =>
      error.message.length > 10 && !/unsupported version/.test(error.message),
  );
  // The exporter asks the same question before it writes a file.
  await assert.rejects(
    async () =>
      chartHtml(chartToExport(TEXT), "no-such-theme", TEMPLATE, "Orders"),
    /unsupported version/,
  );
});

test("a template that does not come, or is not one, fails the export", async () => {
  const asked = [];
  const answer = (body, ok = true) =>
    fetchChartTemplate(async (url) => {
      asked.push(url);
      return { ok, json: async () => body };
    });
  assert.deepEqual(await answer({ ...TEMPLATE, live: "more" }), TEMPLATE);
  assert.deepEqual(asked, ["/viewer.chart.json"]);
  await assert.rejects(answer(TEMPLATE, false), /could not be built/);
  await assert.rejects(answer({ code: "x" }), /could not be built/);
});

/** The page's body as the file has it, then its script; `read` gets the page's root. */
async function opened(json, query, read) {
  document.body.innerHTML = '<div id="root"></div>';
  const data = document.createElement("script");
  data.id = "atlas-snapshot";
  data.type = "application/json";
  data.textContent = json;
  document.body.append(data);
  document.title = "Orders on time";
  const run = loadSource(`src/viewer/chart.tsx${query}`);
  return read(document.getElementById("root"), run);
}
async function until(find, what) {
  for (let tries = 0; tries < 250; tries += 1) {
    const found = find();
    if (found) return found;
    await new Promise((done) => setTimeout(done, 20));
  }
  assert.fail(`${what} never came`);
}

test("the page shows the chart with its steps and source, and its numbers as a table", async () => {
  const html = await chartHtml(
    chartToExport(TEXT),
    LIGHT_THEME,
    TEMPLATE,
    "Orders on time",
  );
  let asked = 0;
  const { fetch } = globalThis;
  globalThis.fetch = async () => {
    asked += 1;
    throw new Error("offline");
  };
  try {
    await opened(snapshotOf(html), "?good", async (root, run) => {
      await run;
      await until(
        () => root.querySelector('[data-part="chart-plot"] svg path'),
        "the drawing",
      );
      assert.match(root.querySelector("header").textContent, /Orders on time/);
      assert.match(root.textContent, /Deliveries recovered/);
      assert.match(root.textContent, /Source: order system/);
      const press = (selector) =>
        root
          .querySelector(selector)
          .dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
      press('[data-walkthrough="start"]');
      await until(
        () => root.textContent.includes("The year starts low."),
        "the first step",
      );
      press('[data-walkthrough="next"]');
      await until(
        () => root.textContent.includes("March is the best month."),
        "the second step",
      );
      press('[data-chart-view="data"]');
      const table = await until(
        () => root.querySelector('[data-part="chart-data-table"]'),
        "the table",
      );
      assert.match(table.textContent, /93\.5/);
      press('[data-chart-view="chart"]');
      await until(
        () => root.querySelector('[data-part="chart-plot"] svg path'),
        "the drawing again",
      );
    });
    assert.equal(asked, 0, "the page asks nothing of a server");
  } finally {
    globalThis.fetch = fetch;
  }
});

test("a page with a broken chart says so instead of staying empty", async () => {
  await opened('{"version":9}', "?broken", async (root, run) => {
    await assert.rejects(run, /unsupported version/);
    assert.match(
      root.querySelector('[role="alert"]').textContent,
      /unsupported version/,
    );
  });
});

/** DG-566: a filled map of two regions, and a layer of three. */
const MAP_TEXT = `chart: 1
title: Sales by country
form: filled-map
data:
  columns:
    - { key: country, type: text }
    - { key: sales, type: number }
  rows:
    - [DEU, 40]
    - [FRA, 25]
encoding: { x: country, y: [sales] }
parts:
  - { id: chart, kind: chart, width: full }
`;
const square = (id, name, at) => ({
  type: "Feature",
  id,
  properties: { id, name, isoA3: id },
  geometry: {
    type: "Polygon",
    coordinates: [
      [
        [at, 40],
        [at + 5, 40],
        [at + 5, 45],
        [at, 45],
        [at, 40],
      ],
    ],
  },
});
const LAYER = {
  type: "FeatureCollection",
  features: [
    square("DEU", "Germany", 8),
    square("FRA", "France", 0),
    square("ITA", "Italy", 12),
  ],
};

test("a map's page carries the one layer it draws and draws it without a server", async () => {
  const asked = [];
  const html = await chartHtml(
    chartToExport(MAP_TEXT),
    LIGHT_THEME,
    TEMPLATE,
    "Sales by country",
    undefined,
    async (layer) => {
      asked.push(layer);
      return LAYER;
    },
  );
  assert.deepEqual(asked, ["world"]);
  const snapshot = JSON.parse(snapshotOf(html));
  assert.deepEqual(Object.keys(snapshot.borders), ["layer", "collection"]);
  assert.equal(snapshot.borders.layer, "world");
  assert.equal(snapshot.borders.collection.features.length, 3);
  // A page whose borders are not the map's, or not a layer, is refused.
  for (const borders of [
    { layer: "DEU", collection: LAYER },
    { layer: "world", collection: { type: "Feature" } },
    { layer: "world", collection: LAYER, extra: 1 },
  ])
    assert.throws(
      () => readChartSnapshot(JSON.stringify({ ...snapshot, borders })),
      /unsupported version/,
    );
  // A chart that is no map carries none, and asks for none.
  const line = await chartHtml(
    chartToExport(TEXT),
    LIGHT_THEME,
    TEMPLATE,
    "Orders",
    undefined,
    async () => assert.fail("a line chart asks for no borders"),
  );
  assert.equal(JSON.parse(snapshotOf(line)).borders, undefined);

  let requests = 0;
  const { fetch } = globalThis;
  globalThis.fetch = async () => {
    requests += 1;
    throw new Error("offline");
  };
  try {
    await opened(snapshotOf(html), "?map", async (root, run) => {
      await run;
      const map = await until(
        () => root.querySelector('[data-part="chart-map"]'),
        "the map",
      );
      assert.equal(map.dataset.layer, "world");
      await until(() => map.querySelector("svg path"), "the regions");
    });
    assert.equal(requests, 0, "the page asks nothing of a server");
  } finally {
    globalThis.fetch = fetch;
  }
});

test("a map whose borders are not served is written without them and says so", async () => {
  const html = await chartHtml(
    chartToExport(MAP_TEXT),
    LIGHT_THEME,
    TEMPLATE,
    "Sales by country",
    undefined,
    async () => null,
  );
  assert.equal(JSON.parse(snapshotOf(html)).borders, undefined);
  let requests = 0;
  const { fetch } = globalThis;
  globalThis.fetch = async () => {
    requests += 1;
    throw new Error("offline");
  };
  try {
    await opened(snapshotOf(html), "?nomap", async (root, run) => {
      await run;
      const frame = await until(
        () =>
          root.querySelector(
            '[data-part="chart-map-unavailable"][role="note"]',
          ),
        "the frame",
      );
      assert.equal(
        frame.textContent,
        "The borders for this map are not available yet.",
      );
    });
    assert.equal(requests, 0, "the page asks nothing of a server");
  } finally {
    globalThis.fetch = fetch;
  }
});
