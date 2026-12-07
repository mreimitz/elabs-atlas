/**
 * DG-575: the print page draws what is placed on a slide. The route hands the slide reader the
 * player's own drawer in light, asks for the references in the view it prints, says ready only
 * once a placed chart is drawn inside the slide's shadow root, and lets every figure go.
 */
import assert from "node:assert/strict";
import { after, afterEach, test } from "node:test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { installDom } from "./helpers/story-studio-dom.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { sampleDesignFile } from "./helpers/presentation-brand.mjs";
import contract from "../../tests/fixtures/presentation-contract/corporate.mjs";
import { CHART_STARTERS } from "../../src/spec/chart-starters.mjs";

installDom();
// jsdom decodes no pictures.
window.HTMLImageElement.prototype.decode = async () => undefined;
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
const { StoryPrintRoute } = await load(
  "src/story-player/print/print-route.tsx",
);
const { StoryPrint, drawingPending } = await load(
  "src/story-player/print/story-print.tsx",
);
const { configureManaged, managedClient } = await load("src/managed/store.ts");
const { replaceFigureRenderer } = await load(
  "src/managed/figures/render-figure.tsx",
);
const { replacePartReader } = await load("src/managed/figures/part-content.ts");
const { drawHostedSlideEmbeds } = await load(
  "src/managed/hosted-slide-embeds.ts",
);
const { createHostedSceneSources } = await load(
  "src/story-player/page/scene-sources.ts",
);
const { ManagedApiError } = await load("src/managed/client.ts");
const { FigureDrawError } = await load(
  "src/managed/figures/figure-renderer.ts",
);
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");
const { TooltipProvider } = await import("@elabs-ai/components-ui");
const templateText = await readFile(sampleDesignFile(), "utf8");

const STORY = "11111111-1111-4111-8111-111111111111";
const source = `---
kind: customer-pitch
template: corporate
title: Printed parts
---

--- {#s-chart layout=title-content}
# Chart
::chart-asset{ref=ws/chart}

--- {#s-diagram layout=title-content}
# Diagram
::diagram{ref=ws/diagram mode=figure lens=visual}
`;
const target = (kind, id) => ({
  kind,
  documentId: id,
  revisionId: `${id}-live`,
  publicationId: null,
  title: `The ${id}`,
});
const references = {
  documentId: STORY,
  revisionId: "story-head",
  publicationId: null,
  view: "live",
  embeds: [
    {
      reference: "ws/chart",
      name: "chart-asset",
      status: "draft",
      target: target("chart", "chart"),
    },
    {
      reference: "ws/diagram",
      name: "diagram",
      status: "draft",
      target: target("diagram", "diagram"),
    },
  ],
  changedSinceApproval: 0,
};
const scene = (id) => ({
  id,
  status: "ok",
  type: "slide",
  title: id,
  capabilities: ["show"],
  documentId: STORY,
  revisionId: "story-head",
  revisionKind: "draft",
  beats: 1,
});
const manifest = {
  story: STORY,
  title: "Printed parts",
  revisionId: "story-head",
  resolvedAt: "2026-12-07T00:00:00.000Z",
  scenes: [scene("s-chart"), scene("s-diagram")],
  sections: [],
  routes: [
    {
      id: "default",
      title: "",
      default: true,
      stops: ["s-chart", "s-diagram"],
    },
  ],
  connections: [],
  diagnostics: [],
};

/**
 * The hosted reads of the story above; `chartText` is what the chart's own read answers. `fail`
 * rejects one of them: `references`, `chart` or `diagram`. `story` replaces the story's text.
 */
function hosted({
  chartText = CHART_STARTERS["chart-only"],
  fail = {},
  story = source,
} = {}) {
  const seen = { figures: [], references: [], charts: [], held: 0 };
  replaceFigureRenderer({
    story: async () => ({ steps: [] }),
    async render(request) {
      seen.figures.push(request);
      if (fail.diagram) throw fail.diagram;
      return { url: "blob:diagram", width: 600, height: 400 };
    },
    hold() {
      seen.held++;
      return () => seen.held--;
    },
    clear() {},
  });
  replacePartReader({
    async read(part) {
      seen.charts.push(part);
      if (fail.chart) throw fail.chart;
      return {
        text: chartText,
        diagram: null,
        documentation: null,
        element: () => null,
      };
    },
    peek: () => undefined,
  });
  configureManaged({
    client: {
      getRevision: async () => ({ yaml: story }),
      getPublicationSnapshot: async () => ({
        snapshot: { root: { yaml: templateText } },
      }),
      documentReferences: async (documentId, revisionId, view) => {
        seen.references.push([documentId, revisionId, view]);
        if (fail.references) throw fail.references;
        return references;
      },
    },
  });
  globalThis.fetch = async (url) =>
    new Response(
      JSON.stringify(
        String(url).includes("/manifest")
          ? manifest
          : {
              template: "corporate",
              version: "1",
              documentId: "design",
              publicationId: "template-publication",
              contract,
            },
      ),
    );
  return seen;
}

const mounted = new Set();
async function mount(element) {
  const host = document.createElement("div");
  document.body.append(host);
  const view = createRoot(host);
  const leave = async () => {
    if (!mounted.delete(leave)) return;
    await act(async () => view.unmount());
    host.remove();
  };
  mounted.add(leave);
  await act(async () =>
    view.render(
      h(
        ThemeProvider,
        { storageKey: null, motionStorageKey: null },
        h(TooltipProvider, null, element),
      ),
    ),
  );
  return { host, leave };
}
afterEach(async () => {
  for (const leave of [...mounted]) await leave();
});
const state = () => document.documentElement.dataset.renderState;
async function until(check, what) {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await act(async () => new Promise((resolve) => setTimeout(resolve, 25)));
  }
  assert.fail(`never: ${what}`);
}
const page = (host, index) =>
  host.querySelector(`[data-render-page="${index}"]`);
const slideHost = (sheet) =>
  sheet.querySelector('[aria-roledescription="slide"]');

test("the printed story draws the chart and the diagram placed on its slides, in light", async () => {
  const seen = hosted();
  document.documentElement.classList.add("dark");
  document.documentElement.dataset.theme = "dark";
  try {
    const { host, leave } = await mount(
      h(StoryPrintRoute, {
        route: {
          kind: "story",
          id: STORY,
          print: true,
          render: true,
          draft: true,
        },
      }),
    );
    let drawnWhenReady = null;
    await until(() => {
      if (state() === "ready")
        drawnWhenReady ??= Boolean(
          host.querySelector(
            '[data-slot="slide-chart"] [data-part="chart-sheet"]',
          ),
        );
      return state() === "ready" || state() === "failed";
    }, "the page settles");
    assert.equal(
      state(),
      "ready",
      document.documentElement.dataset.renderError,
    );
    assert.equal(drawnWhenReady, true, "ready only with the chart drawn");
    assert.deepEqual(
      seen.references,
      [[STORY, "story-head", "live"]],
      "the references are read once, in the player's live view",
    );
    const box = page(host, 0).querySelector('[data-slot="slide-chart"]');
    assert.equal(box.dataset.colorScheme, "light");
    assert.match(box.textContent, /2 of 6 regions/);
    assert.equal(seen.charts[0].revisionId, "chart-live");
    assert.ok(
      slideHost(page(host, 1)).shadowRoot.querySelector(
        'img[src="blob:diagram"]',
      ),
      "the diagram's picture is on its slide",
    );
    assert.deepEqual(
      seen.figures.map((figure) => [figure.part.revisionId, figure.theme]),
      [["diagram-live", "light"]],
    );
    assert.equal(seen.held, 1);
    await leave();
    assert.equal(seen.held, 0, "the sheets' figures are let go with the page");
  } finally {
    document.documentElement.classList.remove("dark");
    delete document.documentElement.dataset.theme;
  }
});

test("on screen the same slides follow the app's theme", async () => {
  const seen = hosted();
  const sources = createHostedSceneSources({
    client: managedClient(),
    drawEmbeds: drawHostedSlideEmbeds,
    view: "revision-live",
  });
  const loaded = await sources.slide(manifest.scenes[1]);
  assert.equal(seen.figures.length, 1);
  assert.equal(seen.figures[0].theme, undefined);
  loaded.release();
  assert.equal(seen.held, 0);
});

test("a drawing still to come is seen in the page and inside a slide", () => {
  const sheet = document.createElement("div");
  const slide = document.createElement("section");
  const shadow = slide.attachShadow({ mode: "open" });
  sheet.append(slide);
  assert.equal(drawingPending(sheet), false);
  for (const parent of [sheet, shadow])
    for (const [name, value] of [
      ["data-part", "chart-sheet-loading"],
      ["data-render-pending", ""],
    ]) {
      const part = document.createElement("div");
      part.setAttribute(name, value);
      parent.append(part);
      assert.equal(drawingPending(sheet), true, name);
      part.remove();
      assert.equal(drawingPending(sheet), false);
    }
});

test("a slide that arrives after the page left is let go at once", async () => {
  let arrive;
  let released = 0;
  const { leave } = await mount(
    h(StoryPrint, {
      manifest: { ...manifest, scenes: [scene("s-chart")] },
      scene: "s-chart",
      render: true,
      sources: {
        slide: () => new Promise((resolve) => (arrive = resolve)),
        adapterFor: () => assert.fail("no native scene"),
      },
    }),
  );
  await leave();
  arrive({ slide: { beats: 1 }, template: {}, release: () => released++ });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(released, 1);
});

test("the page is not ready while something placed on a slide is still drawing", async () => {
  hosted();
  const hostedSources = createHostedSceneSources({
    client: managedClient(),
    view: "revision-live",
  });
  const { host } = await mount(
    h(StoryPrint, {
      manifest,
      scene: "s-chart",
      render: true,
      sources: {
        async slide(at, signal) {
          const loaded = await hostedSources.slide(at, signal);
          return {
            ...loaded,
            options: {
              ...loaded.options,
              embed: () => '<div id="late" data-render-pending></div>',
            },
          };
        },
        adapterFor: () => assert.fail("no native scene"),
      },
    }),
  );
  const late = () =>
    page(host, 0) &&
    slideHost(page(host, 0))?.shadowRoot?.querySelector("#late");
  await until(late, "the slide is on the page");
  for (let i = 0; i < 12; i++)
    await act(async () => new Promise((resolve) => setTimeout(resolve, 25)));
  assert.equal(state(), "loading", "a capture now would lose the drawing");
  late().removeAttribute("data-render-pending");
  await until(() => state() === "ready", "ready once it is drawn");
});

const refused = (status) =>
  new ManagedApiError(status, "service-unavailable", "no answer");
const printed = () =>
  mount(
    h(StoryPrintRoute, {
      route: {
        kind: "story",
        id: STORY,
        print: true,
        render: true,
        draft: true,
      },
    }),
  );
const settled = () =>
  until(() => state() === "ready" || state() === "failed", "the page settles");

for (const [what, fail] of [
  ["the references", { references: refused(503) }],
  ["a placed chart", { chart: refused(503) }],
  ["a placed diagram", { diagram: refused(503) }],
  // The references called it readable, so access changed while the page was drawing.
  ["a chart refused since", { chart: refused(404) }],
  ["a diagram refused since", { diagram: refused(403) }],
])
  test(`a failed read fails the printed page: ${what}`, async () => {
    const seen = hosted({ fail });
    const { host, leave } = await printed();
    await settled();
    assert.equal(state(), "failed", "never a file with the part left out");
    assert.match(
      host.textContent,
      /could not be drawn/,
      "it names the slide, not a story that is gone",
    );
    await leave();
    assert.equal(seen.held, 0);
  });

test("references the person may not read print as placeholders", async () => {
  const seen = hosted({ fail: { references: refused(404) } });
  await printed();
  await settled();
  assert.equal(state(), "ready", document.documentElement.dataset.renderError);
  assert.equal(seen.charts.length + seen.figures.length, 0);
});

test("a part that was read and cannot be drawn keeps its placeholder on paper", async () => {
  hosted({ fail: { diagram: new FigureDrawError("no layout") } });
  await printed();
  await settled();
  assert.equal(state(), "ready", document.documentElement.dataset.renderError);
});

test("on screen a failed read keeps the slide, with placeholders", async () => {
  for (const fail of [
    { references: refused(503) },
    { chart: refused(503), diagram: refused(503) },
  ]) {
    hosted({ fail });
    const sources = createHostedSceneSources({
      client: managedClient(),
      drawEmbeds: drawHostedSlideEmbeds,
      view: "revision-live",
    });
    await sources.prepare(manifest);
    for (const at of manifest.scenes) (await sources.slide(at)).release?.();
  }
});

test("a printed story that places nothing asks for no references", async () => {
  const seen = hosted({
    story: source.replace(/^::.*$/gm, "Only words."),
  });
  await printed();
  await settled();
  assert.equal(state(), "ready", document.documentElement.dataset.renderError);
  assert.deepEqual(seen.references, []);
});
