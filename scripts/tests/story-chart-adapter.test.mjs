/**
 * DG-558: the chart scene (`src/story-player/adapters/chart.tsx`), mounted alone and through the
 * real scene runtime and navigation controller. One beat per step of the chart, the scene's reset
 * and its capture, the static fallback and description, what an unreadable chart does, and the
 * Story PDF's sheet with every step.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/story-chart-adapter.test.mjs
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { CHART_STARTERS } from "../../src/spec/chart-starters.mjs";
import { chartClient } from "./helpers/chart-rows-answers.mjs";
import { installDom } from "./helpers/story-studio-dom.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { ROWS_NOT_LOADED, TABLE_CHART } from "./helpers/table-chart.mjs";
import { ROWS_NOT_EXPORTED } from "../../src/chart/chart-unloaded.ts";

installDom();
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
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");
const { createChartAdapter } = await load(
  "src/story-player/adapters/chart.tsx",
);
const { createSceneRuntime, navigate, SCENE_CAPABILITIES } = await load(
  "src/story-player/adapter.ts",
);
const { createNavigator } = await load("src/story-player/navigation.ts");
const { largestLayout, stepColumns } = await load(
  "src/managed/figures/chart-step-figure.tsx",
);
const { printChart } = await load("src/story-player/print/print-chart.tsx");
const { configureManaged } = await load("src/managed/store.ts");
const { CHART_ROWS_LABELS } = await load("src/managed/charts/chart-rows.ts");

const STEPPED = CHART_STARTERS["chart-only"];
const STILL = STEPPED.replace(/^steps:\n[\s\S]*$/m, "");
const STEPS = ["step-overview", "step-target", "step-lowest"];

const scene = (id, more = {}) => ({
  id,
  status: "ok",
  type: "chart",
  title: "On time",
  capabilities: ["show"],
  documentId: "11111111-1111-4111-8111-111111111111",
  revisionId: "22222222-2222-4222-8222-222222222222",
  beats: 3,
  ...more,
});
const adapterOf = (source, of = scene("chart")) =>
  createChartAdapter(of, {
    load: async () => ({ source, path: "managed/chart", contentTheme: null }),
    providers: (children) => h(ThemeProvider, null, children),
  });
const stage = () => {
  const box = document.createElement("section");
  document.body.append(box);
  return box;
};
const stepOf = (box) =>
  box
    .querySelector('[data-part="chart-step-figure"]')
    ?.getAttribute("data-chart-step") ?? null;
const textOf = (box) =>
  box.querySelector('[data-part="chart-step-text"]')?.textContent ?? null;

/** An adapter loaded and mounted in its own box, disposed after `check`. */
async function mounted(source, check, of) {
  const adapter = adapterOf(source, of);
  const box = stage();
  await act(() => adapter.load(new AbortController().signal));
  await act(async () => adapter.render(box));
  try {
    await check(adapter, box);
  } finally {
    await act(async () => adapter.dispose());
    box.remove();
  }
}

test("one beat per step: the scene opens on the first and shows each step's own text", async () => {
  await mounted(STEPPED, async (adapter, box) => {
    assert.equal(adapter.capabilities, SCENE_CAPABILITIES.chart);
    assert.equal(adapter.beats.count(), 3);
    assert.equal(stepOf(box), STEPS[0]);
    assert.match(textOf(box), /^Six regions, one year/);

    await act(async () => adapter.beats.next());
    assert.equal(stepOf(box), STEPS[1]);
    assert.match(textOf(box), /^The target/);
    await act(async () => adapter.beats.goTo(2));
    assert.equal(stepOf(box), STEPS[2]);
    await act(async () => adapter.beats.next());
    assert.equal(stepOf(box), STEPS[2], "nothing is after the last step");
    await act(async () => adapter.beats.previous());
    assert.equal(stepOf(box), STEPS[1]);
  });
});

test("a chart without steps stands there whole, with one beat and no step text", async () => {
  await mounted(STILL, async (adapter, box) => {
    assert.equal(adapter.beats.count(), 1);
    assert.ok(box.querySelector('[data-part="chart-sheet"]'));
    assert.equal(stepOf(box), null);
    assert.equal(textOf(box), null);
  });
});

test("a scene left and entered again opens on its first step unless told otherwise", async () => {
  await mounted(STEPPED, async (adapter, box) => {
    await act(async () => adapter.beats.goTo(2));
    const capture = adapter.capture();
    assert.deepEqual(capture, { kind: "chart", scene: "chart", beat: 2 });

    adapter.pause();
    await act(async () => adapter.focus());
    assert.equal(stepOf(box), STEPS[0], "entered again");

    adapter.pause();
    await act(async () => adapter.restore(capture));
    await act(async () => adapter.focus());
    assert.equal(stepOf(box), STEPS[2], "returned to where it was left");

    await act(async () =>
      adapter.restore({ ...capture, scene: "other", beat: 0 }),
    );
    assert.equal(stepOf(box), STEPS[2], "another scene's capture is not ours");
  });
});

test("the fallback and the description say the chart and its steps in words", async () => {
  const adapter = adapterOf(STEPPED);
  await adapter.load(new AbortController().signal);
  assert.match(adapter.accessibleDescription(), /On time/);
  const { text } = adapter.staticFallback();
  assert.match(text, /On time\./);
  assert.match(
    text,
    /Steps: Six regions, one year; The target; The one going the wrong way\./,
  );
  const authored = adapterOf(
    STEPPED,
    scene("chart", { fallback: "In short." }),
  );
  await authored.load(new AbortController().signal);
  assert.equal(authored.staticFallback().text, "In short.");
});

test("a scene of a chart that reads a table loads its rows on the stage, which says what stands in the way", async () => {
  const client = chartClient({ status: "unavailable" });
  configureManaged({ client });
  await mounted(TABLE_CHART, async (adapter, box) => {
    assert.equal(adapter.beats.count(), 1);
    const deadline = Date.now() + 30_000;
    while (
      !box.textContent.includes(CHART_ROWS_LABELS.unavailable) &&
      Date.now() < deadline
    )
      await act(() => new Promise((done) => setTimeout(done, 20)));
    assert.ok(box.textContent.includes(CHART_ROWS_LABELS.unavailable));
    assert.equal(client.calls.length, 1);
    assert.equal(box.querySelector('[data-part="chart-sheet"]'), null);
    assert.ok(!box.textContent.includes(ROWS_NOT_LOADED));
    assert.ok(adapter.accessibleDescription().includes("Deliveries recovered"));
    assert.ok(adapter.staticFallback().text.includes("Deliveries recovered"));
    assert.ok(adapter.staticFallback().text.includes(ROWS_NOT_LOADED));
  });
});

test("a scene of a table chart that is only loaded, as for print, says its rows are not loaded", async () => {
  const adapter = adapterOf(TABLE_CHART);
  await adapter.load(new AbortController().signal);
  assert.ok(adapter.staticFallback().text.includes(ROWS_NOT_LOADED));
  assert.ok(!adapter.accessibleDescription().includes(ROWS_NOT_LOADED));
  adapter.dispose();
});

test("DG-593: after the author's fallback a table chart that is not drawn says its rows are missing", async () => {
  const authored = scene("chart", { fallback: "In short." });
  const adapter = adapterOf(TABLE_CHART, authored);
  await adapter.load(new AbortController().signal);
  assert.equal(adapter.staticFallback().text, `In short. ${ROWS_NOT_EXPORTED}`);
  adapter.dispose();
});

test("DG-593: beside a drawn table chart the author's fallback stands alone", async () => {
  configureManaged({ client: chartClient() });
  await mounted(
    TABLE_CHART,
    async (adapter, box) => {
      const deadline = Date.now() + 30_000;
      while (
        !box.querySelector('[data-part="chart-sheet"]') &&
        Date.now() < deadline
      )
        await act(() => new Promise((done) => setTimeout(done, 20)));
      assert.ok(box.querySelector('[data-part="chart-sheet"]'));
      assert.equal(adapter.staticFallback().text, "In short.");
    },
    scene("chart", { fallback: "In short." }),
  );
});

test("a text that holds no chart fails to load; a scene that may not be shown is the placeholder", async () => {
  await assert.rejects(
    adapterOf("schemaVersion: 1\nnodes: []\n").load(
      new AbortController().signal,
    ),
    /no chart/,
  );
  const box = stage();
  const hidden = adapterOf(STEPPED, scene("chart", { capabilities: [] }));
  await hidden.load(new AbortController().signal);
  await act(async () => hidden.render(box));
  assert.match(box.textContent, /unavailable|Nothing to show/i);
  assert.doesNotMatch(box.textContent, /On time|regions/);
  await act(async () => hidden.dispose());
  box.remove();
});

test("in a story: Continue walks the steps, then leaves; Back comes in on the last step", async () => {
  const manifest = {
    story: "33333333-3333-4333-8333-333333333333",
    title: "Story",
    revisionId: "rev",
    resolvedAt: "2026-12-07T00:00:00.000Z",
    scenes: [scene("first"), scene("second", { beats: 1 })],
    sections: [],
    routes: [
      { id: "default", title: "", default: true, stops: ["first", "second"] },
    ],
    connections: [],
    diagnostics: [],
  };
  const boxes = new Map();
  const container = (id) => {
    if (!boxes.has(id)) boxes.set(id, stage());
    return boxes.get(id);
  };
  const runtime = createSceneRuntime({
    manifest,
    container,
    cacheSize: 2,
    adapterFor: (of) => adapterOf(of.id === "first" ? STEPPED : STILL, of),
  });
  const nav = createNavigator(manifest);
  let state = nav.start();
  await act(() => runtime.enter(state, nav.adjacent(state)));
  const go = async (how) => {
    state = await act(() =>
      navigate(runtime, nav, state, (capture) => nav[how](state, { capture })),
    );
  };
  assert.equal(stepOf(container("first")), STEPS[0]);
  for (const step of STEPS.slice(1)) {
    await go("next");
    assert.equal(state.node, "first");
    assert.equal(stepOf(container("first")), step);
  }
  await go("next");
  assert.equal(state.node, "second");
  await go("back");
  assert.equal(state.node, "first");
  assert.equal(stepOf(container("first")), STEPS[2]);
  await act(async () => runtime.dispose());
  for (const box of boxes.values()) box.remove();
});

test("the chart takes the layout that covers the most of its box", () => {
  // Heights of the 960, 620 and 390 px wide layouts: panels in three, two and two columns.
  const heights = [600, 800, 760];
  assert.equal(largestLayout(840, 460, heights), "full", "a stage");
  assert.equal(largestLayout(600, 720, heights), "column", "an upright box");
  assert.equal(largestLayout(360, 700, heights), "phone", "a phone");
  assert.equal(largestLayout(176, 100, heights), "full", "a small card");
});

test("the PDF's sheet holds every step, numbered; one chart when there are no steps", async () => {
  const drawn = async (source, check) => {
    const box = stage();
    const view = createRoot(box);
    const sheet = await printChart({ source, path: "x", contentTheme: null });
    await act(async () => view.render(sheet));
    await act(() => new Promise((done) => setTimeout(done, 0)));
    check(box);
    await act(async () => view.unmount());
    box.remove();
  };
  await drawn(STEPPED, (box) => {
    const figures = [
      ...box.querySelectorAll(
        '[data-part="chart-steps-sheet"] > li [data-part="chart-step-figure"]',
      ),
    ];
    assert.deepEqual(
      figures.map((figure) => figure.getAttribute("data-chart-step")),
      STEPS,
    );
    assert.deepEqual(
      figures.map((figure) => textOf(figure)?.slice(0, 1)),
      ["1", "2", "3"],
    );
    assert.equal(box.querySelector('[data-part$="-loading"]'), null);
  });
  await drawn(STILL, (box) => {
    assert.equal(box.querySelector('[data-part="chart-steps-sheet"]'), null);
    assert.equal(
      box.querySelectorAll('[data-part="chart-step-figure"]').length,
      1,
    );
  });
  assert.equal(
    await printChart({ source: "nodes: []", path: "x", contentTheme: null }),
    null,
  );
  // The columns draw each step as large as a 2:1 sheet allows.
  assert.deepEqual([0, 1, 2, 3, 6].map(stepColumns), [1, 1, 2, 3, 3]);
});
