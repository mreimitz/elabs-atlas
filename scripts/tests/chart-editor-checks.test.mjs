/**
 * DG-561 (milestone 2): the checks while a chart is edited, on the mounted editor. They run again
 * a moment after a change, with the theme's colours of the previewed scheme; the entry in the bar
 * carries the count; the list names what was found, the most severe first; choosing a result
 * puts the focus on its fix, for every kind of route; Escape closes the list before the shell may
 * end editing.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/chart-editor-checks.test.mjs
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkChart } from "../../src/chart/chart-checks.mjs";
import { DESIGN_OPTIONS } from "../../src/chart/chart-design-options.mjs";
import { CHART_CARD_STARTERS } from "../../src/spec/chart-card-starters.mjs";
import { loadChart } from "../../src/spec/chart-source.mjs";
import { normalMap } from "../../src/spec/chart-map.mjs";
import { installDom } from "./helpers/story-studio-dom.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { ROWS_NOT_LOADED, TABLE_CHART } from "./helpers/table-chart.mjs";

installDom();
Element.prototype.scrollIntoView ??= function scrollIntoView() {};
const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root, {
  ssr: { noExternal: [/components-charts/, /@visx/] },
  plugins: [
    {
      name: "no-css",
      enforce: "pre",
      resolveId: (id) => (id.endsWith(".css") ? "\0empty-css" : null),
      load: (id) => (id === "\0empty-css" ? "export default ''" : null),
    },
  ],
});
after(() => server.close());
const load = (file) => server.ssrLoadModule(`${root}${file}`);
const { ChartEditor } = await load("src/chart/chart-editor.tsx");
const { ChartChecksControl } = await load("src/chart/chart-checks-button.tsx");
const { ChartEditorMenuItems } = await load("src/chart/chart-bar-controls.tsx");
const { CHART_CHECK_DELAY } = await load("src/chart/chart-editor-checks.tsx");
const { provideMapBoundaries } = await load("src/geography/map-boundaries.mjs");
const { chartEditorBarActions, chartEditorBarStore } = await load(
  "src/chart/chart-editor-bar.ts",
);
const { popTopLayer } = await load("src/shell/layer-stack.ts");
const { act, createElement: h, Fragment } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");
const {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  TooltipProvider,
} = await import("@elabs-ai/components-ui");

// The theme's chart colours: far apart in light, the first two nearly the same in dark.
const theme = document.createElement("style");
theme.textContent = `
  [data-part="chart-palette"] { --chart-1: #1f5fbf; --chart-2: #e8890c; --chart-3: #111111; }
  [data-part="chart-palette"][data-color-scheme="dark"] { --chart-1: #3366aa; --chart-2: #3467ab; }
`;
document.head.append(theme);

const COLUMNS = [
  { key: "k", label: "Name", type: "text" },
  { key: "v", label: "Value", type: "number" },
];
/** A chart's text; JSON is YAML. */
const chartText = ({ text = {}, ...rest } = {}) =>
  JSON.stringify(
    {
      chart: 1,
      title: "Sample",
      form: "bars",
      data: {
        columns: COLUMNS,
        rows: [
          ["Alpha", 3],
          ["Beta", 5],
        ],
      },
      encoding: { x: "k", y: "v" },
      text: {
        headline: { text: "Beta leads" },
        source: { text: "Source: sample data." },
        ...text,
      },
      parts: [{ id: "chart", kind: "chart", width: "full" }],
      ...rest,
    },
    null,
    1,
  );
const rows = (names) => names.map((name, at) => [name, at + 1]);
const NAMES = ["North", "East", "South", "West", "Hill", "Lake", "Bay", "Port"];
/** One series per name, over two months. */
const seriesText = (names, extra = {}) =>
  chartText({
    data: {
      columns: [
        { key: "month", label: "Month", type: "date" },
        { key: "region", label: "Region", type: "text" },
        { key: "v", label: "Value", type: "number" },
      ],
      rows: names.flatMap((name, at) => [
        ["2026-01", name, at + 1],
        ["2026-02", name, at + 2],
      ]),
    },
    encoding: { x: "month", y: "v", series: "region" },
    ...extra,
  });

const wait = (ms) => act(() => new Promise((done) => setTimeout(done, ms)));
/** Until the checks have read the last change. */
const settled = () => wait(CHART_CHECK_DELAY + 40);

/** Mounts the editor (as the chart page does, or on its own) and runs `steps` on it. */
async function edit(
  source,
  steps,
  { hosted = true, entry = ChartChecksControl } = {},
) {
  const host = document.createElement("div");
  document.body.append(host);
  const mounted = createRoot(host);
  let saved = source;
  const onChange = (text) => {
    saved = text;
  };
  const find = (selector) => {
    const node = host.querySelector(selector);
    assert.ok(node, `${selector} is drawn`);
    return node;
  };
  const page = {
    host,
    find,
    has: (selector) => host.querySelector(selector) !== null,
    click: (selector) => act(async () => find(selector).click()),
    type: (field, text) =>
      act(async () => {
        const proto = Object.getPrototypeOf(field);
        Object.getOwnPropertyDescriptor(proto, "value").set.call(field, text);
        field.dispatchEvent(new window.Event("input", { bubbles: true }));
      }),
    entry: () => find('button[data-slot="chart-checks"]'),
    listed: () =>
      [...host.querySelectorAll("[data-check]")].map((item) =>
        item.getAttribute("data-check"),
      ),
    saved: () => loadChart(saved).chart,
    text: () => saved,
  };
  const draw = (text) => {
    const editor = hosted
      ? h(
          Fragment,
          null,
          h(entry),
          h(ChartEditor, { host: "m/chart", source: text, onChange }),
        )
      : h(ChartEditor, {
          source: text,
          onChange,
          onDone() {},
          place: [{ label: "Sample" }],
          saveState: "saved",
        });
    return act(async () =>
      mounted.render(h(ThemeProvider, null, h(TooltipProvider, null, editor))),
    );
  };
  page.draw = draw;
  try {
    await draw(source);
    await steps(page);
  } finally {
    await act(async () => mounted.unmount());
    host.remove();
  }
}
const open = (page) => page.click('button[data-slot="chart-checks"]');

test("the entry counts what is found, the list names it, and both follow the chart as it changes", async () => {
  const source = chartText({
    form: "pie",
    data: {
      columns: COLUMNS,
      rows: [
        ["Northern coastal depot", -1],
        ["Beta", 2],
      ],
    },
    text: { headline: { text: "" }, source: { text: "" } },
  });
  await edit(source, async (page) => {
    assert.equal(page.entry().getAttribute("aria-label"), "Checks: 4 to fix");
    assert.equal(page.entry().textContent, "4");
    assert.equal(page.entry().getAttribute("aria-expanded"), "false");
    await open(page);
    assert.equal(page.entry().getAttribute("aria-expanded"), "true");
    const { results } = checkChart(loadChart(source).chart);
    assert.deepEqual(
      page.listed(),
      results.map((item) => item.id),
    );
    assert.deepEqual(
      [...page.host.querySelectorAll("[data-check-severity]")].map((group) => [
        group.getAttribute("data-check-severity"),
        group.querySelectorAll("[data-check]").length,
      ]),
      [
        ["blocking", 1],
        ["warning", 2],
        ["hint", 1],
      ],
    );
    for (const item of results)
      assert.ok(
        page
          .find(`[data-check="${item.id}"]`)
          .textContent.includes(item.message),
        "the sentence of the check itself",
      );
    assert.equal(
      document.activeElement,
      page.find("[data-check]"),
      "the keyboard starts on the first result",
    );

    // Follow one, write the description, and the count goes down by itself.
    await page.click('[data-check="screen-reader-description"]');
    assert.ok(!page.has('[data-part="chart-checks"]'), "the list closes");
    const field = document.activeElement;
    assert.ok(field.closest('[data-section="Screen readers"]'));
    await page.type(field, "Beta is the larger one.");
    assert.equal(
      page.entry().getAttribute("data-count"),
      "4",
      "typing is not held up: the checks wait for a pause",
    );
    await settled();
    assert.equal(page.entry().getAttribute("data-count"), "3");
    assert.equal(page.saved().text.description.text, "Beta is the larger one.");
    await act(async () => chartEditorBarActions.undo());
    await settled();
    assert.equal(page.text(), source, "undo gives the text back as it was");
    assert.equal(page.entry().getAttribute("data-count"), "4");
  });
});

test("nothing found is said plainly, on a drawn chart and on cards", async () => {
  for (const source of [chartText(), Object.values(CHART_CARD_STARTERS)[0]])
    await edit(source, async (page) => {
      assert.equal(
        page.entry().getAttribute("aria-label"),
        "Checks: nothing to fix",
      );
      assert.equal(page.entry().textContent, "", "no badge with a zero");
      await open(page);
      assert.equal(
        page.find("[data-checks-clear]").textContent,
        "Nothing to fix. This chart passes every check.",
      );
      assert.ok(!page.has("[data-checks-not-run]"));
    });
});

test("the colours are the theme's, in the scheme being previewed", async () => {
  await edit(seriesText(["North", "South"]), async (page) => {
    assert.equal(page.entry().getAttribute("data-count"), "0");
    await page.click("[data-preview-scheme-switch]");
    await settled();
    assert.equal(page.entry().getAttribute("data-count"), "1");
    await open(page);
    assert.deepEqual(page.listed(), ["colours-distinct"]);
    await page.click("[data-preview-scheme-switch]");
    await settled();
    assert.equal(page.entry().getAttribute("data-count"), "0");
  });
});

test("another theme on the page is read without a change of the chart", async () => {
  const text = theme.textContent;
  try {
    await edit(seriesText(["North", "South"]), async (page) => {
      assert.equal(page.entry().getAttribute("data-count"), "0");
      theme.textContent = text.replace("#e8890c", "#2060c0");
      await act(async () =>
        document.documentElement.setAttribute("data-theme", "another"),
      );
      await settled();
      assert.equal(page.entry().getAttribute("data-count"), "1");
    });
  } finally {
    theme.textContent = text;
    document.documentElement.removeAttribute("data-theme");
  }
});

test("a theme whose colours cannot be read says the colours were not checked", async () => {
  const text = theme.textContent;
  theme.textContent = "";
  try {
    await edit(seriesText(["North", "South"]), async (page) => {
      await open(page);
      assert.equal(
        page.find("[data-checks-clear]").textContent,
        "Nothing to fix in the checks that ran.",
      );
      page.find("[data-checks-not-run]");
    });
  } finally {
    theme.textContent = text;
  }
});

/** Every shape a route has: the chart, the check, and where the focus ends. */
const ROUTES = [
  {
    name: "a frame text without words: its field",
    source: chartText({ text: { source: { text: "" } } }),
    check: "source-missing",
    selection: "source",
    at: '[data-setting="Source line"] textarea',
  },
  {
    name: "a frame text that is switched off: its switch",
    source: chartText({
      text: { source: { text: "Source: sample.", show: false } },
    }),
    check: "source-missing",
    selection: "source",
    at: '[data-setting="Source line"] [role="switch"]',
  },
  {
    name: "a series",
    source: chartText({
      data: {
        columns: [
          COLUMNS[0],
          { key: "old", label: "Old", type: "number" },
          { key: "new", label: "New", type: "number" },
        ],
        rows: [
          ["Alpha", 3, 4],
          ["Beta", 5, 6],
        ],
      },
      encoding: { x: "k", y: ["old", "new"] },
    }),
    dark: true,
    check: "colours-distinct",
    selection: "series",
    title: /^New · Series$/,
    at: "[data-setting] input",
  },
  {
    name: "a chart part: the series it draws",
    source: seriesText(NAMES, {
      form: "line",
      emphasis: { mode: "off" },
      panels: { by: "region", order: "data", sharedScale: true },
      parts: [
        { id: "chart", kind: "chart", width: "full" },
        { id: "small", kind: "chart", width: "third" },
      ],
    }),
    check: "too-many-series",
    selection: "part",
    at: "[data-part-series]",
  },
  {
    name: "the form",
    source: chartText({
      form: "line",
      data: { columns: COLUMNS, rows: rows(["North", "East", "South"]) },
    }),
    check: "line-unordered-categories",
    selection: "chart",
    at: '[data-section="Form"] [data-change-form]',
  },
  {
    name: "the panels",
    source: seriesText(NAMES, { form: "line", emphasis: { mode: "off" } }),
    check: "too-many-series",
    selection: "chart",
    at: '[data-section="Panels"] [data-panels-by]',
  },
  {
    name: "the description for screen readers",
    source: chartText({ text: { headline: { text: "" } } }),
    check: "screen-reader-description",
    selection: "chart",
    at: '[data-section="Screen readers"] textarea',
  },
  {
    name: "a drawing option",
    source: chartText({
      data: {
        columns: [
          COLUMNS[0],
          { key: "g", label: "Group", type: "text" },
          COLUMNS[1],
        ],
        rows: [
          ["Alpha", "Old", 3],
          ["Beta", "New", 4],
        ],
      },
      design: { colorBy: { key: "g", scale: "categorical" } },
    }),
    dark: true,
    check: "colours-distinct",
    selection: "chart",
    at: '[data-design="colour-by"]',
  },
  {
    name: "a drawing option behind More",
    source: chartText({
      form: "pie",
      data: { columns: COLUMNS, rows: rows(NAMES) },
    }),
    check: "pie-too-many-slices",
    selection: "chart",
    at: '[data-section="Drawing"] input',
  },
  {
    name: "a switch behind More",
    source: chartText({
      form: "waterfall",
      design: { zoomToDifferences: true },
    }),
    check: "bars-from-zero",
    selection: "chart",
    at: '[data-section="Drawing"] [role="switch"]',
  },
  {
    name: "a data column",
    source: seriesText(["North", "Northern coastal distribution"]),
    check: "phone-long-labels",
    view: "data",
    at: '[data-cell="c1"]',
  },
  {
    name: "the rows of a scale",
    source: chartText({
      form: "scale",
      data: {
        columns: COLUMNS,
        rows: [
          ["Low", 3],
          ["High", null],
        ],
      },
    }),
    check: "scale-rows",
    view: "data",
    at: '[data-cell="c1"]',
  },
  {
    name: "the column that names the series",
    source: seriesText(["North", "South"]),
    dark: true,
    check: "colours-distinct",
    view: "data",
    at: '[data-cell="c1"]',
  },
];
const optionLabel = (id) =>
  DESIGN_OPTIONS.find((option) => option.id === id).label;
const DESIGN_LABELS = {
  "pie-too-many-slices": optionLabel("slices-kept"),
  "bars-from-zero": optionLabel("waterfall-zoom"),
};
for (const route of ROUTES)
  test(`choosing a result goes to its fix: ${route.name}`, async () => {
    await edit(route.source, async (page) => {
      if (route.dark) {
        await page.click("[data-preview-scheme-switch]");
        await settled();
      }
      // A search left in the inspector hides no fix, and a fix is reached from any view.
      await page.type(page.find("[data-setting-search]"), "zzz");
      await act(async () => chartEditorBarActions.setView("data"));
      await open(page);
      await page.click(`[data-check="${route.check}"]`);
      const view = route.view ?? "chart";
      assert.equal(
        page.find('[data-part="chart-editor"]').getAttribute("data-view"),
        view,
      );
      assert.equal(chartEditorBarStore.get().checksOpen, false);
      if (view === "chart")
        assert.equal(
          page
            .find('[data-part="chart-inspector"]')
            .getAttribute("data-selection"),
          route.selection,
        );
      if (route.title)
        assert.match(
          page.find('[data-slot="inspector-panel"] h3').textContent,
          route.title,
        );
      const focused = document.activeElement;
      assert.ok(
        focused.matches(route.at),
        `the focus is on ${route.at}, not on ${focused.outerHTML.slice(0, 160)}`,
      );
      const setting = DESIGN_LABELS[route.check];
      if (setting)
        assert.equal(
          focused.closest("[data-setting]").getAttribute("data-setting"),
          setting,
        );
    });
  });

test("Escape closes the list first and gives the focus back; selecting something closes it too", async () => {
  const source = chartText({ text: { source: { text: "" } } });
  const escape = () => ({
    key: "Escape",
    defaultPrevented: false,
    preventDefault() {},
  });
  await edit(source, async (page) => {
    await page.click('[data-thing="headline"]');
    await open(page);
    let taken = false;
    await act(async () => {
      taken = popTopLayer(escape());
    });
    assert.equal(taken, true, "the list takes Escape before the shell");
    assert.ok(!page.has('[data-part="chart-checks"]'));
    assert.equal(document.activeElement, page.entry());
    assert.equal(
      popTopLayer(escape()),
      false,
      "opening the list cleared the selection: no layer is left",
    );
    await open(page);
    await page.click('[data-thing="headline"]');
    assert.ok(!page.has('[data-part="chart-checks"]'));
    assert.equal(page.entry().getAttribute("aria-expanded"), "false");
  });
  // On its own the editor hears the key itself.
  await edit(
    source,
    async (page) => {
      await open(page);
      page.find('[data-part="chart-checks"]');
      await act(async () =>
        document.activeElement.dispatchEvent(
          new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
        ),
      );
      assert.ok(!page.has('[data-part="chart-checks"]'));
      assert.equal(document.activeElement, page.entry());
    },
    { hosted: false },
  );
});

test("a compact bar has the entry in its options menu, named with the count", async () => {
  const menu = () =>
    h(
      DropdownMenu,
      { defaultOpen: true, modal: false },
      h(DropdownMenuTrigger, { "data-slot": "document-file-menu" }, "More"),
      h(DropdownMenuContent, null, h(ChartEditorMenuItems)),
    );
  await edit(
    chartText({ text: { source: { text: "" } } }),
    async (page) => {
      const item = document.querySelector(
        '[role="menuitem"][data-slot="chart-checks"]',
      );
      assert.equal(item.textContent, "Checks: 1 to fix");
      await act(async () => item.click());
      assert.deepEqual(page.listed(), ["source-missing"]);
    },
    { entry: menu },
  );
});

test("a source that is no longer a chart is not checked, and the entry says why", async () => {
  await edit(chartText({ text: { source: { text: "" } } }), async (page) => {
    assert.equal(page.entry().getAttribute("data-count"), "1");
    await page.draw("chart: 1\nform: nothing\n");
    await settled();
    assert.equal(
      page.entry().getAttribute("aria-label"),
      "Checks: the source has a problem",
    );
    assert.equal(page.entry().getAttribute("aria-disabled"), "true");
    await open(page);
    assert.ok(!page.has('[data-part="chart-checks"]'));
  });
});

/** DG-566: a filled map, with a layer of two regions provided, so no request is made. */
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

test("a map's rows that name no region are listed, and Rename writes the suggested ones", async () => {
  provideMapBoundaries("world", {
    type: "FeatureCollection",
    features: [square("DEU", "Germany", 8), square("FRA", "France", 0)],
  });
  const source = chartText({
    form: "filled-map",
    data: {
      columns: COLUMNS,
      rows: [
        ["Germany", 3],
        ["Frence", 5],
        ["Atlantis", 2],
      ],
    },
  });
  await edit(source, async (page) => {
    await settled();
    await open(page);
    assert.ok(page.listed().includes("map-rows-unmatched"));
    assert.match(
      page.find('[data-check="map-rows-unmatched"]').textContent,
      /2 rows name no region of this map.*“Frence” \(perhaps “France”\), “Atlantis”/,
    );
    await page.click('[data-check-fix="map-rows-unmatched"]');
    assert.deepEqual(
      page.saved().data.rows.map(([place]) => place),
      ["Germany", "France", "Atlantis"],
      "only the row with a suggestion is renamed",
    );
    assert.ok(page.has('[data-part="chart-checks"]'), "the list stays open");
    await settled();
    assert.match(
      page.find('[data-check="map-rows-unmatched"]').textContent,
      /One row names no region of this map.*“Atlantis”\./,
    );
    assert.ok(
      !page.has('[data-check-fix="map-rows-unmatched"]'),
      "nothing is left to rename",
    );
    await act(async () => chartEditorBarActions.undo());
    assert.equal(page.text(), source, "one undo gives the names back");
  });
  provideMapBoundaries("world", null);
});

test("the inspector's Map section sets the borders and the scale; a bad layer is refused in words", async () => {
  const source = chartText({
    form: "filled-map",
    data: {
      columns: COLUMNS,
      rows: [
        ["DEU", 3],
        ["FRA", 5],
      ],
    },
  });
  await edit(source, async (page) => {
    const savedMap = () => normalMap(page.saved().map ?? undefined);
    const section = page.find(
      '[data-part="chart-inspector"] [data-section="Map"]',
    );
    const field = (name) =>
      section.querySelector(`[data-setting="${name}"] input`);
    await page.type(field("Borders"), "Germany");
    assert.equal(savedMap().layer, "world", "a name is no layer");
    assert.match(
      section.querySelector('[data-setting="Borders"]').textContent,
      /is no map layer/,
    );
    await page.type(field("Borders"), "DEU");
    assert.equal(savedMap().layer, "DEU");
    await page.type(field("Steps"), "3");
    assert.equal(savedMap().steps, 3);
    await page.type(field("Bounds"), "10, 20");
    assert.deepEqual(savedMap().breaks, [10, 20]);
    assert.equal(field("Steps"), null, "own bounds set the steps");
    await act(async () =>
      section
        .querySelector('[data-setting="Scale"] [data-value="continuous"]')
        .click(),
    );
    assert.equal(savedMap().scale, "continuous");
    assert.equal(savedMap().breaks, null);
    assert.equal(field("Bounds"), null, "a smooth scale has no bounds");
  });
});

test("a chart that reads a table opens with the sentence about its rows, in every view", async () => {
  await edit(TABLE_CHART, async (page) => {
    const note = () => page.find('[data-part="chart-rows-not-loaded"]');
    assert.equal(note().textContent, ROWS_NOT_LOADED);
    assert.ok(!page.has('[data-part="chart-sheet"]'));
    assert.ok(!page.has('[data-part="chart-source-notice"]'));

    await act(async () => chartEditorBarActions.setView("data"));
    assert.equal(
      note().textContent,
      `${ROWS_NOT_LOADED} The numbers are in the table.`,
    );

    await act(async () => chartEditorBarActions.setView("source"));
    assert.ok(page.host.textContent.includes(ROWS_NOT_LOADED));
    assert.ok(!page.has('[data-part="chart-source-problems"]'));
    assert.equal(page.text(), TABLE_CHART);
  });
});
