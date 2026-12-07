/** Regression: the hosted reader and player draw authorized diagram embeds and release them. */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { installDom } from "./helpers/story-studio-dom.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { sampleDesignFile } from "./helpers/presentation-brand.mjs";
import contract from "../../tests/fixtures/presentation-contract/corporate.mjs";

installDom();
const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root, {
  // DG-554: the charts package is ESM without file extensions: Vite resolves it, not Node.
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
const { default: StorySlides } = await load("src/managed/story-slides.tsx");
const { configureManaged } = await load("src/managed/store.ts");
const { replaceFigureRenderer } = await load(
  "src/managed/figures/render-figure.tsx",
);
const { drawHostedSlideEmbeds, drawResolvedSlideEmbeds } = await load(
  "src/managed/hosted-slide-embeds.ts",
);
const { createHostedSceneSources } = await load(
  "src/story-player/page/scene-sources.ts",
);
const { createSlideAdapter } = await load(
  "src/story-player/slide/slide-adapter.ts",
);
const { drawSlideEmbeds } = await load(
  "src/story-player/slide/slide-embed-figures.ts",
);
const { compilePresentation } =
  await import("../../server/managed/story-compile.mjs");
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");
const { TooltipProvider } = await import("@elabs-ai/components-ui");
const templateText = await readFile(sampleDesignFile(), "utf8");
const source = `---
kind: customer-pitch
template: corporate
title: Hosted diagrams
---

--- {#s-steps layout=title-content}
# Steps
::story{ref=ws/diagram mode=stepping step=all lens=visual}

--- {#s-figure layout=title-content}
# Figure
::diagram{ref=ws/diagram mode=figure lens=visual}
`;
const part = {
  kind: "diagram",
  documentId: "diagram",
  revisionId: "fixed-diagram",
  publicationId: null,
  title: "Authorized diagram",
};
const refs = {
  documentId: "story",
  revisionId: "fixed-story",
  publicationId: null,
  view: "pinned",
  embeds: [
    { reference: "ws/diagram", name: "story", status: "draft", target: part },
  ],
  changedSinceApproval: 0,
};
const owner = {
  documentId: "story",
  revisionId: "fixed-story",
  type: "slide",
  id: "s-steps",
  title: "Steps",
  revisionKind: "draft",
  beats: 1,
};
const compiled = compilePresentation(source, contract);
const tree = compiled.tree.slides;

function fixture() {
  let held = 0;
  const calls = [];
  const renderer = {
    async story() {
      return { steps: [{}, {}, {}] };
    },
    async render(request) {
      calls.push(request);
      return {
        url: `blob:diagram-${request.step ?? "whole"}`,
        width: 600,
        height: 400,
      };
    },
    hold() {
      held++;
      return () => held--;
    },
    clear() {},
  };
  replaceFigureRenderer(renderer);
  const reads = [];
  configureManaged({
    client: {
      getRevision: async () => ({ yaml: source }),
      getPublicationSnapshot: async () => ({
        snapshot: { root: { yaml: templateText } },
      }),
      documentReferences: async (...args) => {
        reads.push(args);
        return refs;
      },
      publicationReferences: async (...args) => {
        reads.push(args);
        return refs;
      },
    },
  });
  const response = () =>
    new Response(
      JSON.stringify({
        template: "corporate",
        version: "1",
        documentId: "design",
        publicationId: "template-publication",
        contract,
      }),
    );
  globalThis.fetch = async () => response();
  return { calls, reads, renderer, response, held: () => held };
}
const shadowOf = (host) =>
  host.querySelector('[aria-roledescription="slide"]')?.shadowRoot;
async function settle() {
  for (let i = 0; i < 5; i++) await act(async () => {});
}

test("hosted reader draws resolved figures, final stepping beat, and releases on slide navigation/unmount", async () => {
  const f = fixture();
  const host = document.createElement("div");
  document.body.append(host);
  const mounted = createRoot(host);
  await act(async () =>
    mounted.render(
      h(
        ThemeProvider,
        { storageKey: null, motionStorageKey: null },
        h(
          TooltipProvider,
          null,
          h(StorySlides, {
            path: "atlas:managed:reader-embed",
            text: source,
            onSourceEdit() {
              assert.fail("navigation must not edit");
            },
            editable: false,
            phone: false,
            saved: null,
            references: refs,
            labels: { loading: "Loading", withoutTemplate: "No template" },
          }),
        ),
      ),
    ),
  );
  await settle();
  const shadow = shadowOf(host);
  assert.ok(
    shadow?.querySelector('img[src="blob:diagram-whole"]'),
    "reader has the real figure",
  );
  assert.equal(
    shadow
      .querySelector('[data-sv-story="current"]')
      ?.getAttribute("data-story-step"),
    "3",
    "reader shows the last resolved beat",
  );
  assert.equal(f.held(), 4);
  await act(async () =>
    host.querySelector('[data-slot="story-slide-next"]').click(),
  );
  await settle();
  assert.ok(shadowOf(host).querySelector('[data-embed-mode="figure"] img'));
  assert.equal(f.held(), 1, "old slide figures released on navigation");
  await act(async () => mounted.unmount());
  host.remove();
  assert.equal(f.held(), 0, "last slide figures released on unmount");
});

test("hosted player resolves the pinned scene, draws and advances three steps, and releases on disposal", async () => {
  const f = fixture();
  const client = (await load("src/managed/store.ts")).managedClient();
  const sources = createHostedSceneSources({
    client,
    fetch: async () => f.response(),
    drawEmbeds: drawHostedSlideEmbeds,
    view: "revision-pinned",
  });
  const adapter = createSlideAdapter(owner, {
    load: sources.slide,
    mode: "render",
  });
  await adapter.load(new AbortController().signal);
  assert.equal(adapter.beats.count(), 4, "opening plus three story steps");
  assert.deepEqual(f.reads[0].slice(0, 3), ["story", "fixed-story", "pinned"]);
  const host = document.createElement("div");
  document.body.append(host);
  await act(async () => adapter.render(host));
  assert.ok(shadowOf(host).querySelector('img[src="blob:diagram-whole"]'));
  for (let n = 1; n <= 3; n++) {
    await act(async () => adapter.beats.next());
    assert.equal(
      shadowOf(host)
        .querySelector('[data-sv-story="current"]')
        ?.getAttribute("data-story-step"),
      String(n),
    );
  }
  await act(async () => adapter.dispose());
  host.remove();
  assert.equal(f.held(), 0);
});

test("restricted references draw nothing; content theme and exact source reach the figure pipeline", async () => {
  const f = fixture();
  const theme = { id: "test-content-theme" };
  const denied = await drawResolvedSlideEmbeds(
    tree,
    { ...refs, embeds: [{ ...refs.embeds[0], status: "restricted" }] },
    undefined,
    theme,
    f.renderer,
  );
  assert.equal(
    f.calls.length,
    0,
    "even a malformed restricted target is not drawn",
  );
  denied.release();
  const allowed = await drawResolvedSlideEmbeds(
    tree,
    refs,
    undefined,
    theme,
    f.renderer,
  );
  assert.equal(f.calls[0].part.revisionId, "fixed-diagram");
  assert.equal(f.calls[0].contentTheme, theme);
  allowed.release();
  assert.equal(f.held(), 0);
});

test("an aborted draw releases the figures already completed", async () => {
  const f = fixture();
  const abort = new AbortController();
  let draws = 0;
  f.renderer.render = async () => {
    if (++draws === 2) {
      abort.abort();
      throw abort.signal.reason;
    }
    return { url: "blob:first", width: 1, height: 1 };
  };
  await assert.rejects(
    drawSlideEmbeds(tree, {
      renderer: f.renderer,
      part: () => part,
      signal: abort.signal,
    }),
  );
  assert.equal(f.held(), 0);
});

test("disposing while a slide load completes releases its late figures", async () => {
  let complete;
  let released = 0;
  const adapter = createSlideAdapter(owner, {
    load: () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  });
  const loading = adapter.load();
  adapter.dispose();
  complete({ slide: { beats: 4 }, release: () => released++ });
  await assert.rejects(loading, /load aborted/);
  assert.equal(released, 1);
});

test("live sessions follow current diagrams once at opening; pinned sessions keep saved pins, including shared owners", async () => {
  for (const [view, publicationId, expectedView] of [
    ["revision-live", undefined, "live"],
    ["revision-pinned", undefined, "pinned"],
    ["publication-live", "story-publication", "live"],
    ["publication-approved", "story-publication", "approved"],
    ["revision-live", "shared-section-publication", "live"],
    ["revision-pinned", "shared-section-publication", "approved"],
  ]) {
    const f = fixture();
    const client = (await load("src/managed/store.ts")).managedClient();
    let latest = "current-at-session-open";
    const seen = [];
    const resolved = (selected) => ({
      ...refs,
      embeds: [
        {
          ...refs.embeds[0],
          target: {
            ...part,
            revisionId: selected === "live" ? latest : "saved-pin",
          },
        },
      ],
    });
    client.documentReferences = async (
      documentId,
      revisionId,
      selected,
      signal,
    ) => {
      seen.push({ documentId, revisionId, selected, signal });
      return resolved(selected);
    };
    client.publicationReferences = async (id, selected, signal) => {
      seen.push({ publicationId: id, selected, signal });
      return resolved(selected);
    };
    client.getPublicationSnapshot = async (id) => ({
      publication: { documentId: "story" },
      snapshot: {
        root: { yaml: id === "template-publication" ? templateText : source },
      },
    });
    const first = {
      ...owner,
      status: "ok",
      ...(publicationId ? { publicationId } : {}),
    };
    const second = { ...first, id: "s-figure" };
    const sources = createHostedSceneSources({
      client,
      view,
      fetch: async () => f.response(),
      drawEmbeds: drawHostedSlideEmbeds,
    });
    const session = new AbortController();
    await sources.prepare(
      { scenes: [first, second], sections: [] },
      session.signal,
    );
    assert.equal(
      seen.length,
      1,
      "one identity read per owning revision before any scene draws",
    );
    assert.equal(seen[0].selected, expectedView, view);
    assert.equal(
      seen[0].signal,
      session.signal,
      "network read is canceled with its session",
    );
    assert.equal(f.calls.length, 0, "prepare does not draw diagrams");
    latest = "changed-after-opening";
    const a = await sources.slide(first);
    const b = await sources.slide(second);
    const expectedRevision =
      expectedView === "live" ? "current-at-session-open" : "saved-pin";
    assert.ok(f.calls.length > 0);
    assert.ok(
      f.calls.every((call) => call.part.revisionId === expectedRevision),
      `${view} holds its initial identities on both slides`,
    );
    assert.equal(
      seen.length,
      1,
      "next slide never re-resolves current references",
    );
    a.release();
    b.release();
    assert.equal(f.held(), 0);
  }
});

test("a failed reference read leaves readable slides usable and cancellation still ends prepare", async () => {
  const f = fixture();
  const client = (await load("src/managed/store.ts")).managedClient();
  let reads = 0;
  client.documentReferences = async () => {
    reads++;
    throw new Error("reference read unavailable");
  };
  const scene = { ...owner, status: "ok" };
  const sources = createHostedSceneSources({
    client,
    view: "revision-live",
    fetch: async () => f.response(),
    drawEmbeds: drawHostedSlideEmbeds,
  });
  await sources.prepare({ scenes: [scene], sections: [] });
  const slide = await sources.slide(scene);
  assert.equal(slide.slide.id, "s-steps");
  assert.equal(f.calls.length, 0, "failed references produce neutral embeds");
  assert.equal(
    reads,
    1,
    "failure does not repeatedly resolve changing identities",
  );
  slide.release();
  const abort = new AbortController();
  client.documentReferences = async () => new Promise(() => {});
  const canceled = createHostedSceneSources({
    client,
    view: "revision-live",
    drawEmbeds: drawHostedSlideEmbeds,
  });
  const preparing = canceled.prepare(
    { scenes: [scene], sections: [] },
    abort.signal,
  );
  abort.abort(new Error("session closed"));
  await assert.rejects(preparing, /session closed/);
});

test("DG-224: a hosted slide's ::scene draws the scene its references resolved; a refused story keeps the placeholder", async () => {
  const f = fixture();
  const sceneSource = `---
kind: customer-pitch
template: corporate
title: Hosted scenes
---

--- {#s-arch layout=title-content}
# A diagram scene of another story
::scene{ref=ws/platform scene=sc-arch}

--- {#s-demo layout=title-content}
# A demo scene
::scene{ref=ws/platform scene=sc-demo}

--- {#s-closed layout=title-content}
# A story this reader cannot read
::scene{ref=ws/closed scene=sc-arch}
`;
  const slides = compilePresentation(sceneSource, contract).tree.slides;
  const scene = (id, type, title) => ({
    id,
    status: "ok",
    type,
    title,
    documentId: "platform-diagram",
    revisionId: "fixed-platform-diagram",
    revisionKind: "publication",
  });
  const references = {
    ...refs,
    embeds: [
      {
        directive: 0,
        reference: "ws/platform",
        name: "scene",
        status: "published",
        scenes: [scene("sc-arch", "diagram", "Architecture")],
      },
      {
        directive: 1,
        reference: "ws/platform",
        name: "scene",
        status: "published",
        scenes: [scene("sc-demo", "demo", "The demo")],
      },
      {
        directive: 2,
        reference: "ws/closed",
        name: "scene",
        status: "restricted",
      },
    ],
  };
  const drawn = await drawHostedSlideEmbeds(slides, undefined, null, {
    documentId: "story",
    revisionId: "fixed-story",
    view: "revision-live",
    references,
  });
  const markup = slides
    .flatMap((slide) => slide.regions.flatMap((r) => r.nodes))
    .filter((node) => node.type === "embed")
    .map((node) => drawn.embed(node));
  assert.match(markup[0] ?? "", /data-scene-type="diagram"/);
  assert.equal(f.calls[0].part.revisionId, "fixed-platform-diagram");
  assert.match(markup[1] ?? "", /data-scene-type="demo"[\s\S]*The demo/);
  assert.match(markup[2] ?? "", /data-scene-status="restricted"/);
  assert.doesNotMatch(markup[2] ?? "", /Architecture/);
  drawn.release();
  assert.equal(f.held(), 0);
});

test("DG-224: a hosted slide's ::slide draws the scene of slide n its references resolved; a refused story keeps the placeholder", async () => {
  const f = fixture();
  const slideSource = `---
kind: customer-pitch
template: corporate
title: Hosted slides
---

--- {#s-two layout=title-content}
# Slide two of another story
::slide{ref=ws/platform n=2}

--- {#s-one layout=title-content}
# Slide one, no n
::slide{ref=ws/platform}

--- {#s-closed layout=title-content}
# A story this reader cannot read
::slide{ref=ws/closed n=2}
`;
  const slides = compilePresentation(slideSource, contract).tree.slides;
  const scene = (id, title) => ({
    id,
    status: "ok",
    type: "slide",
    title,
    documentId: "platform",
    revisionId: "fixed-platform",
    revisionKind: "publication",
  });
  const references = {
    ...refs,
    embeds: [
      {
        directive: 0,
        reference: "ws/platform",
        name: "slide",
        n: "2",
        status: "published",
        scenes: [scene("s-plan", "The plan")],
      },
      {
        directive: 1,
        reference: "ws/platform",
        name: "slide",
        n: "1",
        status: "published",
        scenes: [scene("s-open", "Welcome")],
      },
      {
        directive: 2,
        reference: "ws/closed",
        name: "slide",
        n: "2",
        status: "restricted",
      },
    ],
  };
  const drawn = await drawHostedSlideEmbeds(slides, undefined, null, {
    documentId: "story",
    revisionId: "fixed-story",
    view: "revision-live",
    references,
  });
  const markup = slides
    .flatMap((slide) => slide.regions.flatMap((r) => r.nodes))
    .filter((node) => node.type === "embed")
    .map((node) => drawn.embed(node));
  assert.match(
    markup[0] ?? "",
    /data-embed="slide"[^>]*data-n="2"[^>]*data-scene-type="slide"[\s\S]*The plan/,
  );
  assert.match(markup[1] ?? "", /data-n="1"[\s\S]*Welcome/);
  assert.doesNotMatch(markup[1] ?? "", /The plan/);
  assert.match(
    markup[2] ?? "",
    /data-embed="slide"[^>]*data-scene-status="restricted"/,
  );
  assert.doesNotMatch(markup[2] ?? "", /The plan|Welcome/);
  // A slide scene is a tile: nothing is drawn through the figure renderer.
  assert.equal(f.calls.length, 0);
  drawn.release();
  assert.equal(f.held(), 0);
});

// DG-554: a saved chart on a slide (`::chart-asset`) is drawn by the chart figures at the
// revision the story pinned; a chart the reader may not see is the restricted placeholder.
test("a placed chart is read at its pin and drawn; a restricted one is the placeholder", async () => {
  const f = fixture();
  const { replacePartReader } = await load(
    "src/managed/figures/part-content.ts",
  );
  const { CHART_STARTERS } = await import("../../src/spec/chart-starters.mjs");
  const { DOCUMENT_EMBED_LABELS } = await load(
    "src/managed/figures/embed-placeholder.tsx",
  );
  const chartText = CHART_STARTERS["chart-only"];
  const read = [];
  const previous = replacePartReader({
    async read(part) {
      read.push(part);
      return {
        text: chartText,
        diagram: null,
        documentation: null,
        element: () => null,
      };
    },
    peek: () => undefined,
  });
  try {
    const slides = compilePresentation(
      `---
kind: customer-pitch
template: corporate
title: Hosted charts
---

--- {#s-chart layout=title-content}
# Chart
::chart-asset{ref=ws/chart title="Delivery" caption="Source: ops"}

--- {#s-hidden layout=title-content}
# Hidden
::chart-asset{ref=ws/secret}
`,
      contract,
    ).tree.slides;
    const chart = {
      kind: "chart",
      documentId: "chart",
      revisionId: "pinned-chart",
      publicationId: "chart-publication",
      title: "Secret-free title",
    };
    const references = {
      ...refs,
      embeds: [
        {
          reference: "ws/chart",
          name: "chart-asset",
          status: "published",
          target: chart,
        },
        {
          reference: "ws/secret",
          name: "chart-asset",
          status: "restricted",
          target: null,
        },
      ],
    };
    const drawn = await drawResolvedSlideEmbeds(slides, references);
    assert.deepEqual(
      read.map((part) => [
        part.documentId,
        part.revisionId,
        part.publicationId,
      ]),
      [["chart", "pinned-chart", "chart-publication"]],
      "only the readable chart is read, at its pin",
    );
    const markup = slides
      .flatMap((slide) => slide.regions.flatMap((r) => r.nodes))
      .filter((node) => node.type === "embed")
      .map((node) => drawn.embed(node) ?? "");
    assert.match(
      markup[0],
      /data-embed="chart-asset"[^>]*data-ref="ws\/chart"/,
    );
    assert.match(markup[0], /<slide-chart-sheet data-chart="chart-\d+">/);
    assert.match(markup[0], /Delivery/);
    assert.match(markup[0], /<figcaption[^>]*>Source: ops<\/figcaption>/);
    assert.doesNotMatch(markup[1], /slide-chart-sheet/);
    assert.match(markup[1], /data-chart-status="restricted"/);
    assert.ok(markup[1].includes(DOCUMENT_EMBED_LABELS.restricted));
    // No diagram renderer work for a chart.
    assert.equal(f.calls.length, 0);

    // The element draws the registered chart's sheet in a light-DOM box.
    const key = /data-chart="(chart-\d+)"/.exec(markup[0])[1];
    const host = document.createElement("div");
    document.body.append(host);
    const element = document.createElement("slide-chart-sheet");
    element.dataset.chart = key;
    host.append(element);
    assert.equal(element.hasAttribute("data-render-pending"), true);
    for (let i = 0; i < 40 && element.hasAttribute("data-render-pending"); i++)
      await act(async () => new Promise((resolve) => setTimeout(resolve, 25)));
    const box = host.querySelector('[data-slot="slide-chart"]');
    assert.ok(box, "the sheet's box is in the light DOM");
    assert.ok(
      box.querySelector('[data-part="chart-sheet"]'),
      "the chart page's sheet is drawn",
    );
    assert.match(box.textContent, /2 of 6 regions/);
    assert.equal(element.hasAttribute("data-render-pending"), false);
    host.remove();
    drawn.release();
  } finally {
    replacePartReader(previous);
  }
});

// DG-575: a diagram the reader may not see gets the card a chart gets, with nothing of the diagram.
// The renderer's own placeholder never said why, and without a caption it showed the raw reference.
test("a placed diagram the reader may not see is the neutral card, alone or beside a readable one", async () => {
  const f = fixture();
  const { DOCUMENT_EMBED_LABELS } = await load(
    "src/managed/figures/embed-placeholder.tsx",
  );
  const slides = compilePresentation(
    `---
kind: customer-pitch
template: corporate
title: Withheld diagrams
---

--- {#s-diagram layout=title-content}
# Diagram
::diagram{ref=ws/secret caption="How orders travel"}

--- {#s-live layout=title-content}
# Live
::story{ref=ws/secret mode=live}

--- {#s-open layout=title-content}
# Open
::diagram{ref=ws/diagram}

--- {#s-unsaved layout=title-content}
# Unsaved
::diagram{ref=ws/unsaved}
`,
    contract,
  ).tree.slides;
  const nodes = slides
    .flatMap((slide) => slide.regions.flatMap((r) => r.nodes))
    .filter((node) => node.type === "embed");
  const secret = {
    reference: "ws/secret",
    name: "diagram",
    status: "restricted",
    target: { ...part, title: "Secret title" },
  };
  for (const embeds of [[secret], [secret, refs.embeds[0]]]) {
    const drawn = await drawResolvedSlideEmbeds(
      slides,
      { ...refs, embeds },
      undefined,
      null,
      f.renderer,
    );
    const [figure, live, open, unsaved] = nodes.map((node) =>
      drawn.embed(node),
    );
    for (const markup of [figure, live]) {
      assert.match(markup ?? "", /class="story-placeholder"/);
      assert.ok(markup.includes(DOCUMENT_EMBED_LABELS.restricted));
      assert.doesNotMatch(markup, /Secret title|<img|data-embed-mode="live"/);
    }
    assert.match(figure, /<figcaption[^>]*>How orders travel<\/figcaption>/);
    assert.equal(/<img/.test(open ?? ""), embeds.length === 2);
    assert.equal(unsaved, null, "a reference not resolved yet is not refused");
    drawn.release();
  }
  assert.equal(f.held(), 0);
});

// DG-562: `heading=false` on a slide's ::chart-asset draws the chart without its headline and
// subheader on that slide only; the same chart placed without it keeps them.
test("a placed chart with heading=false is drawn without its headline and subheader", async () => {
  const { replacePartReader } = await load(
    "src/managed/figures/part-content.ts",
  );
  const { CHART_STARTERS } = await import("../../src/spec/chart-starters.mjs");
  const previous = replacePartReader({
    async read() {
      return {
        text: CHART_STARTERS["chart-only"],
        diagram: null,
        documentation: null,
        element: () => null,
      };
    },
    peek: () => undefined,
  });
  const drawnSheet = async (key, heading) => {
    const host = document.createElement("div");
    document.body.append(host);
    const element = document.createElement("slide-chart-sheet");
    element.dataset.chart = key;
    if (heading !== undefined) element.dataset.heading = heading;
    host.append(element);
    for (let i = 0; i < 40 && element.hasAttribute("data-render-pending"); i++)
      await act(async () => new Promise((resolve) => setTimeout(resolve, 25)));
    const sheet = host.querySelector('[data-part="chart-sheet"]');
    assert.ok(sheet, "the chart page's sheet is drawn");
    const parts = {
      headline: Boolean(sheet.querySelector('[data-part="chart-headline"]')),
      subheader: Boolean(sheet.querySelector('[data-part="chart-subheader"]')),
      source: Boolean(sheet.querySelector('[data-part="chart-source"]')),
    };
    host.remove();
    return parts;
  };
  try {
    const slides = compilePresentation(
      `---
kind: customer-pitch
template: corporate
title: Hosted charts
---

--- {#s-bare layout=title-content}
# Bare
::chart-asset{ref=ws/chart heading=false}

--- {#s-full layout=title-content}
# Full
::chart-asset{ref=ws/chart}
`,
      contract,
    ).tree.slides;
    const references = {
      ...refs,
      embeds: [
        {
          reference: "ws/chart",
          name: "chart-asset",
          status: "published",
          target: {
            kind: "chart",
            documentId: "chart",
            revisionId: "pinned-chart",
            publicationId: "chart-publication",
            title: "Delivery",
          },
        },
      ],
    };
    const drawn = await drawResolvedSlideEmbeds(slides, references);
    const markup = slides
      .flatMap((slide) => slide.regions.flatMap((r) => r.nodes))
      .filter((node) => node.type === "embed")
      .map((node) => drawn.embed(node) ?? "");
    assert.match(
      markup[0],
      /<slide-chart-sheet data-chart="chart-\d+" data-heading="false">/,
    );
    assert.match(markup[1], /<slide-chart-sheet data-chart="chart-\d+">/);
    const key = /data-chart="(chart-\d+)"/.exec(markup[0])[1];
    assert.deepEqual(await drawnSheet(key, "false"), {
      headline: false,
      subheader: false,
      source: true,
    });
    assert.deepEqual(await drawnSheet(key), {
      headline: true,
      subheader: true,
      source: true,
    });
    drawn.release();
  } finally {
    replacePartReader(previous);
  }
});

test("a placed chart stored past three rows of parts is still drawn for readers (DG-562)", async () => {
  const { replacePartReader } = await load(
    "src/managed/figures/part-content.ts",
  );
  const { CHART_STARTERS } = await import("../../src/spec/chart-starters.mjs");
  const { loadChart } = await import("../../src/spec/chart-source.mjs");
  // Four full-width parts: four rows, one more than a save accepts.
  const text = CHART_STARTERS["chart-only"].replace(
    "parts:\n  - { id: chart, kind: chart, width: full }\n",
    `parts:
  - { id: chart, kind: chart, width: full }
  - { id: one, kind: text, width: full, text: Row two }
  - { id: two, kind: text, width: full, text: Row three }
  - { id: three, kind: text, width: full, text: Row four }
`,
  );
  assert.equal(loadChart(text).diagnostics[0]?.limit, "partRows");
  const previous = replacePartReader({
    async read() {
      return { text, diagram: null, documentation: null, element: () => null };
    },
    peek: () => undefined,
  });
  try {
    const slides = compilePresentation(
      `---
kind: customer-pitch
template: corporate
title: Hosted charts
---

--- {#s-rows layout=title-content}
# Rows
::chart-asset{ref=ws/chart}
`,
      contract,
    ).tree.slides;
    const drawn = await drawResolvedSlideEmbeds(slides, {
      ...refs,
      embeds: [
        {
          reference: "ws/chart",
          name: "chart-asset",
          status: "published",
          target: {
            kind: "chart",
            documentId: "chart",
            revisionId: "pinned-chart",
            publicationId: "chart-publication",
            title: "Delivery",
          },
        },
      ],
    });
    const markup = slides
      .flatMap((slide) => slide.regions.flatMap((r) => r.nodes))
      .filter((node) => node.type === "embed")
      .map((node) => drawn.embed(node) ?? "");
    const key = /data-chart="(chart-\d+)"/.exec(markup[0])[1];
    const host = document.createElement("div");
    document.body.append(host);
    const element = document.createElement("slide-chart-sheet");
    element.dataset.chart = key;
    host.append(element);
    for (let i = 0; i < 40 && element.hasAttribute("data-render-pending"); i++)
      await act(async () => new Promise((resolve) => setTimeout(resolve, 25)));
    const sheet = host.querySelector('[data-part="chart-sheet"]');
    assert.ok(sheet, "the chart is drawn, not refused as invalid");
    assert.match(sheet.textContent, /Row four/);
    host.remove();
    drawn.release();
  } finally {
    replacePartReader(previous);
  }
});

test("the texts around a placed part keep the ink of the slide's own surface", async () => {
  const { slideEmbedCss } = await load(
    "src/story-player/slide/slide-embeds.ts",
  );
  // The sample design says it itself: its muted grey may not stand on the dark surface, which most
  // slides have. Only a surface's own ink is readable on every surface.
  const fixed = slideEmbedCss().match(/[{;]\s*color:[^;}]+/g) ?? [];
  assert.deepEqual(fixed, []);
});
