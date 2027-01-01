/**
 * DG-593: each place that draws a chart reading a table, with a fake rows route: the chart page,
 * a document figure, a slide, a story step, a studio card, a whiteboard tile and the editor's
 * Data view. The loader's own answers are in `chart-rows.test.mjs`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSource } from "./helpers/chart-sheet-mount.mjs";
import { ROWS_NOT_LOADED, TABLE_CHART } from "./helpers/table-chart.mjs";
import {
  chartClient,
  CHART_DOC,
  CHART_PUBLICATION,
  CHART_REVISION,
  PUBLISHED_CHART,
  rowsAnswer,
  DATED_CHART,
  withClosedColumn,
} from "./helpers/chart-rows-answers.mjs";

// The studio's card loads when it is seen: here it is seen at once.
globalThis.IntersectionObserver = class {
  constructor(report) {
    this.report = report;
  }
  observe(target) {
    this.report([{ target, isIntersecting: true }]);
  }
  disconnect() {}
};
window.IntersectionObserver = globalThis.IntersectionObserver;

const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");
const { TooltipProvider } = await import("@elabs-ai/components-ui");
const { configureManaged } = await loadSource("src/managed/store.ts");
const { ManagedApiError } = await loadSource("src/managed/client.ts");
const { CHART_ROWS_LABELS: WORDS } = await loadSource(
  "src/managed/charts/chart-rows.ts",
);
const { default: ChartAssetSheet } = await loadSource(
  "src/managed/charts/chart-asset-sheet.tsx",
);
const { default: ChartFigureSheet } = await loadSource(
  "src/managed/figures/chart-figure-sheet.tsx",
);
const { ChartFigure } = await loadSource(
  "src/managed/figures/chart-figure.tsx",
);
const { FigureDisplayContext, READING_DISPLAY } = await loadSource(
  "src/managed/figures/figure-display.ts",
);
const { drawSlideCharts } = await loadSource(
  "src/managed/figures/slide-charts.tsx",
);
const { replacePartReader } = await loadSource(
  "src/managed/figures/part-content.ts",
);
const { createChartAdapter } = await loadSource(
  "src/story-player/adapters/chart.tsx",
);
const { ChartCardPicture } = await loadSource(
  "src/managed/studio-scene-render.tsx",
);
const { hostedTileContent } = await loadSource(
  "src/whiteboard/tiles/tile-content.ts",
);
const { createTileLoader } = await loadSource(
  "src/whiteboard/tiles/tile-loader.ts",
);
const { default: ChartAssetEditor, CHART_TABLE_ROWS_LABELS } = await loadSource(
  "src/managed/charts/chart-asset-editor.tsx",
);
const { chartEditorBarActions } = await loadSource(
  "src/chart/chart-editor-bar.ts",
);

const version = {
  documentId: CHART_DOC,
  revisionId: CHART_REVISION,
  publicationId: null,
};
const SECRET = /Secret|4,?210|Trash/;

const use = (answer, published) => {
  const client = chartClient(answer, published);
  configureManaged({ client });
  return client;
};
const pause = (time = 40) =>
  act(() => new Promise((done) => setTimeout(done, time)));
async function until(condition, what) {
  const deadline = Date.now() + 30_000;
  while (!condition() && Date.now() < deadline) await pause();
  assert.ok(condition(), what);
}
/** Everything a person or a screen reader could be told. */
const told = (host) => host.innerHTML + host.textContent;
const says = (host, words) => host.textContent.includes(words);

async function mounted(element, run) {
  const host = document.createElement("div");
  document.body.append(host);
  const app = createRoot(host);
  try {
    await act(async () =>
      app.render(
        h(
          ThemeProvider,
          { storageKey: null, motionStorageKey: null },
          h(TooltipProvider, null, element),
        ),
      ),
    );
    await run(host, app);
  } finally {
    await act(async () => app.unmount());
    host.remove();
  }
}
const page = (more = {}) =>
  h(ChartAssetSheet, { text: TABLE_CHART, version, ...more });
const drawnWith = (host, region) => says(host, region);

test("the chart page draws the rows of the table", async () => {
  const client = use();
  await mounted(page(), async (host) => {
    await until(() => drawnWith(host, "North"), "the chart with its rows");
    assert.ok(!says(host, ROWS_NOT_LOADED));
    assert.equal(client.calls.length, 1);
  });
});

test("the chart page says the published version is shown", async () => {
  use({
    status: "published",
    documentId: "pub-doc",
    publicationId: CHART_PUBLICATION,
  });
  await mounted(page(), async (host) => {
    await until(() => drawnWith(host, "Westfold"), "the published chart");
    assert.ok(says(host, WORDS.published));
  });
});

test("a closed table is one sentence with no name and no count", async () => {
  const refused = new ManagedApiError(
    404,
    "not-found",
    "Table Secret: 4,210 rows, in the Trash.",
  );
  for (const answer of [{ status: "unavailable" }, refused]) {
    use(answer);
    await mounted(page(), async (host) => {
      await until(() => says(host, WORDS.unavailable), "the sentence");
      assert.doesNotMatch(told(host), SECRET);
      assert.equal(host.querySelector('[data-part="chart-sheet"]'), null);
      assert.equal(host.querySelector("button"), null);
    });
  }
});

test("a failed read says so and offers to try again", async () => {
  const client = use((n) => (n === 1 ? new Error("offline") : rowsAnswer()));
  await mounted(page(), async (host) => {
    await until(() => says(host, WORDS.failed), "the failure");
    const button = host.querySelector("button");
    assert.equal(button.textContent, WORDS.retry);
    await act(async () => button.click());
    await until(() => drawnWith(host, "North"), "the chart");
    assert.equal(client.calls.length, 2);
  });
});

const focus = () => act(async () => window.dispatchEvent(new Event("focus")));

test("rows are read again on focus, and an older answer never replaces a newer one", async () => {
  let first;
  const client = use((n) =>
    n === 1
      ? new Promise((done) => (first = done))
      : rowsAnswer({ Newland: 5 }),
  );
  await mounted(page(), async (host) => {
    await until(() => client.calls.length === 1, "the first read");
    await focus();
    await until(() => drawnWith(host, "Newland"), "the newer rows");
    await act(async () => first(rowsAnswer({ Oldland: 3 })));
    await pause(200);
    assert.ok(!says(host, "Oldland"));
    assert.equal(client.calls.length, 2);
  });
});

test("a failed second read keeps the chart and says it may be old", async () => {
  use((n) => (n === 1 ? rowsAnswer() : new Error("offline")));
  await mounted(page(), async (host) => {
    await until(() => drawnWith(host, "North"), "the chart");
    await focus();
    await until(() => says(host, WORDS.old), "the note");
    assert.ok(drawnWith(host, "North"));
  });
});

test("a chart with its own rows asks nothing", async () => {
  const client = use();
  await mounted(page({ text: PUBLISHED_CHART }), async (host) => {
    await until(() => drawnWith(host, "Westfold"), "the chart");
    assert.equal(client.calls.length, 0);
  });
});

test("a document figure draws the rows of its pinned version", async () => {
  const client = use();
  const entry = {
    state: "ok",
    reference: `ws/${CHART_DOC}`,
    name: "chart-asset",
    part: { ...version, publicationId: CHART_PUBLICATION },
    attributes: {},
  };
  await mounted(
    h(ChartFigure, {
      entry,
      state: { status: "ready", content: { text: TABLE_CHART } },
      target: { current: null },
    }),
    async (host) => {
      await until(() => drawnWith(host, "North"), "the chart");
      assert.deepEqual(client.calls[0].shown, {
        publicationId: CHART_PUBLICATION,
      });
    },
  );
});

test("a document figure for paper keeps the sentence and asks nothing", async () => {
  const client = use();
  await mounted(
    h(ChartFigureSheet, {
      text: TABLE_CHART,
      paper: true,
      invalid: (note) => h("p", null, note),
    }),
    async (host) => {
      await until(() => says(host, ROWS_NOT_LOADED), "the sentence");
      assert.equal(client.calls.length, 0);
    },
  );
});

test("a slide draws the rows of a placed chart", async () => {
  const client = use();
  replacePartReader({
    peek: () => undefined,
    read: async () => ({ text: TABLE_CHART }),
  });
  const ref = `ws/${CHART_DOC}`;
  const node = { type: "embed", name: "chart-asset", attributes: { ref } };
  const drawn = await drawSlideCharts(
    [{ regions: [{ nodes: [node] }] }],
    [
      {
        name: "chart-asset",
        reference: ref,
        status: "published",
        target: { ...version, kind: "chart", title: "Saved chart" },
      },
    ],
  );
  const host = document.createElement("div");
  document.body.append(host);
  try {
    await act(async () => {
      host.innerHTML = drawn.embed(node);
    });
    await until(() => drawnWith(host, "North"), "the chart on the slide");
    assert.equal(client.calls.length, 1);
  } finally {
    await act(async () => host.remove());
    await pause();
    drawn.release();
  }
});

test("a story scene draws the rows at every step", async () => {
  const client = use();
  const stepped = JSON.stringify({
    ...JSON.parse(TABLE_CHART),
    steps: [
      { id: "step-one", title: "First look", narration: "First look" },
      { id: "step-two", title: "Second look", narration: "Second look" },
    ].map((step) => ({
      ...step,
      state: { marks: [], emphasis: { mode: "off" } },
    })),
  });
  const adapter = createChartAdapter(
    {
      id: "chart",
      status: "ok",
      type: "chart",
      title: "On time",
      capabilities: ["show"],
      ...version,
      beats: 2,
    },
    {
      load: async () => ({ source: stepped, path: "m/c", contentTheme: null }),
      providers: (children) => h(ThemeProvider, null, children),
    },
  );
  const box = document.createElement("section");
  document.body.append(box);
  try {
    await act(() => adapter.load(new AbortController().signal));
    assert.equal(adapter.beats.count(), 2);
    await act(async () => adapter.render(box));
    await until(() => drawnWith(box, "North"), "the chart");
    await act(async () => adapter.beats.next());
    await until(() => says(box, "Second look"), "the second step");
    assert.ok(drawnWith(box, "North"));
    assert.equal(client.calls.length, 1);
  } finally {
    await act(async () => adapter.dispose());
    box.remove();
  }
});

test("a studio card draws the rows of its chart, with nothing to press", async () => {
  use();
  replacePartReader({
    peek: () => undefined,
    read: async () => ({ text: TABLE_CHART }),
  });
  await mounted(h(ChartCardPicture, { part: version }), async (host) => {
    await until(() => drawnWith(host, "North"), "the chart on the card");
    assert.ok(host.querySelector('[data-thumbnail="chart"]'));
    assert.equal(host.querySelector("button"), null);
  });
});

const source = {
  asset: CHART_DOC,
  kind: "chart",
  title: "Orders",
  revisionId: CHART_REVISION,
  publicationId: null,
  snapshot: null,
};
const revisions = new Map([[TABLE_CHART, source.revisionId]]);
async function tile(answer, yaml = TABLE_CHART) {
  const client = chartClient(answer);
  const drawn = [];
  // A revision's text never changes, so another text is another revision.
  if (!revisions.has(yaml)) revisions.set(yaml, `other-${revisions.size}`);
  const revisionId = revisions.get(yaml);
  const result = await hostedTileContent(
    { ...source, revisionId },
    null,
    {
      signal: new AbortController().signal,
      theme: "light",
      request: (task) => task(),
      fetchPicture: async () => assert.fail("no picture is fetched"),
      hold: async (blob) => ({ url: `blob:${blob}`, width: 4, height: 3 }),
      show: () => {},
    },
    {
      client: { ...client, getRevision: async () => ({ yaml }) },
      drawing: async () => ({
        chart: async (what) => {
          drawn.push(what);
          return "drawn";
        },
      }),
    },
  );
  return { result, drawn };
}

test("a whiteboard tile draws the rows and is read again", async () => {
  const { result, drawn } = await tile(rowsAnswer());
  assert.equal(result.body.kind, "picture");
  assert.equal(result.live, true);
  assert.deepEqual(drawn[0].data.rows, [
    ["North", 61],
    ["South", 87],
  ]);
});

test("a whiteboard tile says when it draws the published version", async () => {
  const { result, drawn } = await tile({
    status: "published",
    documentId: "pub-doc",
    publicationId: CHART_PUBLICATION,
  });
  assert.equal(result.note, WORDS.published);
  assert.deepEqual(drawn[0].data.rows, [["Westfold", 40]]);
});

test("a whiteboard tile says that rows or values are left out", async () => {
  const answer = rowsAnswer({ "2026-01": "many", "2026-02": 87 });
  const { result } = await tile(answer, DATED_CHART);
  assert.equal(result.body.kind, "picture");
  assert.equal(result.note, WORDS.leftOut);
  const whole = await tile(rowsAnswer());
  assert.equal(whole.result.note, undefined);
});

test("a whiteboard tile says that a column is left out whole", async () => {
  const closed = withClosedColumn();
  const { result } = await tile(closed.answer, closed.text);
  assert.equal(result.body.kind, "picture");
  assert.equal(result.note, WORDS.leftOut);
});

test("a whiteboard tile of a closed table holds the sentence only", async () => {
  const { result, drawn } = await tile({ status: "unavailable" });
  assert.deepEqual(result.body, { kind: "excerpt", text: WORDS.unavailable });
  assert.equal(result.live, true);
  assert.equal(result.retryable, false);
  assert.equal(drawn.length, 0);
});

test("a tile is loaded again after each read of its chart, and keeps its picture when that fails", async () => {
  let loads = 0;
  const settle = () => new Promise((done) => setTimeout(done, 20));
  const loader = createTileLoader({
    read: async () => ({
      asset: "a",
      title: "A",
      kind: "chart",
      revisionId: "r1",
      publicationId: null,
    }),
    refused: () => false,
    content: async (_source, _part, tools) => {
      loads += 1;
      if (loads === 1)
        return {
          body: {
            kind: "picture",
            picture: await tools.hold({ name: "p", theme: tools.theme }),
          },
          live: true,
        };
      return {
        body: { kind: "excerpt", text: WORDS.failed },
        live: true,
        retryable: true,
      };
    },
    boardImage: () => "",
    fetchBlob: async () => null,
    states: async () => [],
    createUrl: () => "blob:p",
    revokeUrl: () => {},
    measure: async () => ({ width: 4, height: 3 }),
    later: (task) => task(),
    now: () => Date.now(),
  });
  const placed = {
    type: "placement",
    asset: "a",
    part: null,
    resolution: "live",
  };
  loader.near("p1", placed, "near");
  await settle();
  assert.equal(loader.view(placed).body.kind, "picture");
  loader.refresh();
  await settle();
  assert.equal(loads, 2);
  assert.equal(loader.view(placed).body.kind, "picture");
  assert.equal(loader.view(placed).note, WORDS.old);
  loader.reset();
});

/** The editor in its Data view, over `text`, with `saved` stored. */
async function grid(text, saved, run) {
  await mounted(
    h(ChartAssetEditor, { path: "m/chart", text, saved, version }),
    async (host) => {
      await pause(200);
      await act(async () => chartEditorBarActions.setView("data"));
      await run(host);
    },
  );
}
const edited = (change) => {
  const doc = JSON.parse(TABLE_CHART);
  change(doc);
  return JSON.stringify(doc);
};

test("the editor's Data view shows the rows, who sees them and the table", async () => {
  use();
  await grid(TABLE_CHART, TABLE_CHART, async (host) => {
    await until(() => host.querySelector("table td"), "the grid");
    assert.ok(says(host, "North"));
    assert.ok(says(host, CHART_TABLE_ROWS_LABELS.names));
    const link = [...host.querySelectorAll("a")].find(
      (a) => a.textContent === CHART_TABLE_ROWS_LABELS.open,
    );
    assert.match(link.getAttribute("href"), /11111111-1111/);
    assert.equal(host.querySelector("table input"), null);
  });
});

test("the Data view offers no table to a person who sees no rows", async () => {
  use({ status: "unavailable" });
  await grid(TABLE_CHART, TABLE_CHART, async (host) => {
    await until(() => says(host, WORDS.unavailable), "the sentence");
    assert.ok(!says(host, CHART_TABLE_ROWS_LABELS.open));
    assert.equal(host.querySelector("table"), null);
  });
});

test("a draft with a new title keeps the rows; new columns ask for a save", async () => {
  const client = use();
  await grid(
    edited((doc) => (doc.title = "Another title")),
    TABLE_CHART,
    async (host) => {
      await until(() => host.querySelector("table td"), "the grid");
      assert.equal(client.calls.length, 1);
    },
  );
  use();
  await grid(
    edited((doc) => (doc.data.table.view = "byregion")),
    TABLE_CHART,
    async (host) => {
      await until(() => says(host, WORDS.save), "save first");
      assert.equal(host.querySelector("table"), null);
    },
  );
});

const gappy = () =>
  rowsAnswer(
    { "2026-01": "many", "2026-02": 87, soon: 3 },
    { leavesForReaders: ["share"] },
  );
const LEFT = "1 row of the table cannot be placed and is not drawn.";
const UNUSED = "1 cell holds something this chart cannot use.";
const NAMED = [
  "share: 1 cell the chart cannot use.",
  "region: 1 row without a usable date.",
];
const warned = (host) =>
  host.querySelector('[data-slot="chart-rows-warning"]')?.textContent;

test("the chart page says what the drawing leaves out, and by column", async () => {
  use(gappy());
  await mounted(page({ text: DATED_CHART }), async (host) => {
    await until(() => says(host, LEFT), "the line");
    for (const line of [UNUSED, ...NAMED]) assert.ok(says(host, line), line);
    assert.ok(warned(host));
  });
});

test("the editor's Data view says the gaps and the warnings", async () => {
  use(gappy());
  await grid(DATED_CHART, DATED_CHART, async (host) => {
    await until(() => says(host, LEFT), "the line");
    for (const line of [UNUSED, ...NAMED]) assert.ok(says(host, line), line);
    assert.ok(warned(host));
  });
});

test("a studio card says nothing about gaps", async () => {
  use(gappy());
  replacePartReader({
    peek: () => undefined,
    read: async () => ({ text: DATED_CHART }),
  });
  await mounted(h(ChartCardPicture, { part: version }), async (host) => {
    await until(() => host.querySelector('[data-slot="chart-rows"]'), "chart");
    assert.ok(!says(host, LEFT));
    assert.ok(!says(host, UNUSED));
  });
});

const figureEntry = {
  state: "ok",
  reference: `ws/${CHART_DOC}`,
  name: "chart-asset",
  part: version,
  attributes: {},
};
const figure = (more = {}) =>
  h(ChartFigure, {
    entry: figureEntry,
    state: { status: "ready", content: { text: TABLE_CHART } },
    target: { current: null },
    ...more,
  });

test("a document figure that failed offers to try again", async () => {
  const client = use((n) => (n === 1 ? new Error("offline") : rowsAnswer()));
  await mounted(figure(), async (host) => {
    await until(() => says(host, WORDS.failed), "the failure");
    const button = [...host.querySelectorAll("button")].find(
      (b) => b.textContent === WORDS.retry,
    );
    assert.ok(button);
    await act(async () => button.click());
    await until(() => drawnWith(host, "North"), "the chart");
    assert.equal(client.calls.length, 2);
  });
});

test("a figure on paper, or of a converted chart, reads no rows", async () => {
  const client = use();
  for (const element of [
    h(
      FigureDisplayContext.Provider,
      { value: { ...READING_DISPLAY, paper: true } },
      figure(),
    ),
    figure({ converted: true }),
  ])
    await mounted(element, async (host) => {
      await until(() => says(host, ROWS_NOT_LOADED), "the sentence");
      assert.equal(client.calls.length, 0);
    });
});

const LINE = `${WORDS.leftOut}.`;
const linesOf = (host) =>
  [...host.querySelectorAll('[data-slot="chart-rows-gaps"]')].map(
    (line) => line.textContent,
  );
const placed = (text) =>
  figure({ state: { status: "ready", content: { text } } });

test("a placed chart says once that a column is left out whole", async () => {
  const closed = withClosedColumn();
  use(closed.answer);
  await mounted(placed(closed.text), async (host) => {
    await until(() => drawnWith(host, "North"), "the chart");
    assert.deepEqual(linesOf(host), [LINE]);
  });
});

test("beside gap lines a placed chart adds only what they do not say", async () => {
  const closed = withClosedColumn(DATED_CHART, gappy());
  use(closed.answer);
  await mounted(placed(closed.text), async (host) => {
    await until(() => says(host, LEFT), "the line");
    assert.deepEqual(linesOf(host), [LEFT, UNUSED, WORDS.alsoLeftOut]);
  });
});

test("a placed chart readers will not get a column of has no line", async () => {
  use(rowsAnswer(undefined, { leavesForReaders: ["share"] }));
  await mounted(placed(TABLE_CHART), async (host) => {
    await until(() => drawnWith(host, "North"), "the chart");
    assert.deepEqual(linesOf(host), []);
  });
});

test("the chart page and the Data view name the column and add no line", async () => {
  const closed = withClosedColumn();
  const checked = async (host) => {
    await until(() => warned(host), "the warning");
    assert.match(warned(host), /extra is left out/);
    assert.deepEqual(linesOf(host), []);
  };
  use(closed.answer);
  await mounted(page({ text: closed.text }), checked);
  use(closed.answer);
  await grid(closed.text, closed.text, checked);
});

test("a slide and a story scene reach the line of a column left out whole", async () => {
  const closed = withClosedColumn();
  const ref = `ws/${CHART_DOC}`;
  use(closed.answer);
  replacePartReader({
    peek: () => undefined,
    read: async () => ({ text: closed.text }),
  });
  const node = { type: "embed", name: "chart-asset", attributes: { ref } };
  const drawn = await drawSlideCharts(
    [{ regions: [{ nodes: [node] }] }],
    [
      {
        name: "chart-asset",
        reference: ref,
        status: "published",
        target: { ...version, kind: "chart", title: "Saved chart" },
      },
    ],
  );
  const slide = document.createElement("div");
  document.body.append(slide);
  try {
    await act(async () => {
      slide.innerHTML = drawn.embed(node);
    });
    await until(() => drawnWith(slide, "North"), "the chart on the slide");
    assert.deepEqual(linesOf(slide), [LINE]);
  } finally {
    await act(async () => slide.remove());
    await pause();
    drawn.release();
  }

  const adapter = createChartAdapter(
    {
      id: "chart",
      status: "ok",
      type: "chart",
      title: "On time",
      capabilities: ["show"],
      ...version,
      beats: 1,
    },
    {
      load: async () => ({
        source: closed.text,
        path: "m/c",
        contentTheme: null,
      }),
      providers: (children) => h(ThemeProvider, null, children),
    },
  );
  const scene = document.createElement("section");
  document.body.append(scene);
  try {
    await act(() => adapter.load(new AbortController().signal));
    await act(async () => adapter.render(scene));
    await until(() => drawnWith(scene, "North"), "the chart in the story");
    assert.deepEqual(linesOf(scene), [LINE]);
  } finally {
    await act(async () => adapter.dispose());
    scene.remove();
  }
});
