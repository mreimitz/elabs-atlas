/**
 * DG-569: pictures drawn away from the content's own React tree still resolve a `design/<slug>`
 * through the design of the content they stand in, then the tenant default theme, then the
 * release: a diagram or illustration embedded in a document or a slide (drawn off screen and kept
 * in memory), a live embed's canvas, a canvas scene of a story, and the picture the Web reader
 * puts in its opening hero. What the figure memory keeps is keyed by what decides the picture, so
 * two documents with different designs never show each other's drawing of one diagram.
 *
 * Theme A is the tenant default; themes B and C are designs' own. The canvases run for real in
 * jsdom: what is read is the picture address they ask for.
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/design-own-theme-embeds.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";
import {
  CONTENT_THEME,
  effectiveThemeOf,
} from "../../src/themes/content-root.mjs";
import {
  createDesignIndex,
  resolveTheme,
} from "../../src/spec/theme-resolution.mjs";
import { CORPORATE_THEME } from "../../src/themes/corporate/corporate-theme.mjs";
import { canvasSceneManifest } from "../../tests/fixtures/story-player/canvas-scenes.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
for (const name of Object.getOwnPropertyNames(window))
  if (/^[A-Z]/.test(name) && !(name in globalThis))
    globalThis[name] = window[name];
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);
globalThis.ResizeObserver ??= window.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
const media = () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
});
globalThis.matchMedia ??= media;
window.matchMedia ??= media;

const { createElement: h, useRef } = await import("react");
const { createRoot } = await import("react-dom/client");
const { renderToStaticMarkup } = await import("react-dom/server");
// Vite's module runner cannot transform a stylesheet: a `.css` import loads as an empty module.
const noCss = {
  name: "own-theme-embeds-no-css",
  enforce: "pre",
  resolveId: (id) => (id.endsWith(".css") ? "\0own-theme-embeds-css" : null),
  load: (id) => (id === "\0own-theme-embeds-css" ? "export default '';" : null),
};
const M = (
  await runnerImport(
    `${root}scripts/tests/helpers/design-own-theme-embeds-entry.ts`,
    { root, configFile: false, logLevel: "error", plugins: [noCss] },
  )
).module;

const A = "a".repeat(64);
const B = "b".repeat(64);
const C = "c".repeat(64);
const artOf = (hash) =>
  Object.freeze({
    "streak-light": { image: `sha256:${hash}`, format: "svg", label: "Streak" },
    "streak-on-dark": { image: `sha256:${hash}`, format: "svg", label: "Dark" },
  });
const THEME_B = artOf(B);
const THEME_C = artOf(C);
/** A story's resolved theme: the default colours, so only the pictures tell two designs apart. */
const themed = (artwork) => ({ ...effectiveThemeOf(CONTENT_THEME), artwork });
const DIAGRAM = `diagram: "2"
kind: illustration
projection: flat
title: Design art
description: One tile drawn from a design picture.
elements:
  - { id: mark, type: tile, label: Mark, art: design/streak-light, at: [32, 32] }
`;
const SOURCE = { yaml: DIAGRAM, files: new Map(), catalog: undefined };
const PART = { documentId: "d", revisionId: "r1", publicationId: "p1" };

/**
 * Every `streak-light` address asked for, in order. Each is answered 404, which the SVG memory
 * does not keep, so every drawing asks for itself.
 */
const asked = [];
const realFetch = globalThis.fetch;
before(async () => {
  const picture = (slug) => ({
    slug,
    revision: A,
    mediaType: "image/svg+xml",
    changedAt: null,
    canUndo: false,
  });
  globalThis.fetch = async (url) => {
    const href = String(url);
    if (href.endsWith("/api/auth/csrf")) return Response.json({ token: "t" });
    if (/\/api\/catalog\/design$/.test(href))
      return Response.json({
        pieces: [picture("streak-light"), picture("streak-on-dark")],
        layouts: {},
        added: [],
        retired: [],
        editable: false,
      });
    if (href.includes("streak-light")) asked.push(href);
    return new Response("", { status: 404 });
  };
  M.setCatalogSession(true);
  await M.designOverrides.refresh();
  assert.ok(M.designOverrides.state.pieces.has("streak-light"));
});
after(() => {
  globalThis.fetch = realFetch;
  M.setCatalogSession(false);
  M.replaceFigureRenderer(null);
  // Stops jsdom's animation frames, which would keep the process alive.
  window.close();
});

const tick = (ms = 20) => new Promise((done) => setTimeout(done, ms));
async function until(read, what) {
  for (let i = 0; i < 400; i += 1) {
    const value = read();
    if (value) return value;
    await tick();
  }
  assert.fail(`${what} (asked: ${asked.join(", ") || "nothing"})`);
}

/** The hash letter in the first picture address asked for since `from`. */
const hashSince = (from) => /([abc])\1{63}/.exec(asked[from] ?? "")?.[1];

/**
 * The off-screen drawing, run for real until its canvas asks for the tile's picture (jsdom has no
 * layout to finish one); the "picture" is the hash letter of the address asked for.
 */
async function draw(source, request, signal) {
  const from = asked.length;
  const stop = new AbortController();
  signal.addEventListener("abort", () => stop.abort());
  const drawing = M.drawFigure(source, request, stop.signal).catch(() => null);
  await until(() => asked.length > from, "the drawing asks for its picture");
  stop.abort();
  await drawing;
  return { svg: hashSince(from), width: 10, height: 10 };
}

/** A figure memory over the real drawing; `drawn` lists what each drawing showed. */
function rendererOf() {
  const drawn = [];
  const renderer = M.createFigureRenderer({
    load: async () => SOURCE,
    draw: async (...args) => {
      const picture = await draw(...args);
      drawn.push(picture.svg);
      return picture;
    },
    theme: () => "light",
    createUrl: (svg) => `figure:${svg}`,
    revokeUrl: () => {},
  });
  return { renderer, drawn };
}

function Figure() {
  const target = useRef(document.body);
  const state = M.useFigure(
    { part: PART, lens: "technical", theme: "light" },
    target,
  );
  return h(
    "output",
    null,
    state.status === "ready" ? state.figure.url : state.status,
  );
}

/** Opens a document that draws with `artwork` and embeds the diagram; returns what it shows. */
async function openDocument(artwork) {
  const host = document.createElement("div");
  document.body.append(host);
  const page = createRoot(host);
  page.render(
    h(
      M.FigureDisplayContext.Provider,
      { value: { audience: "internal", eager: true } },
      h(M.ContentArtworkContext.Provider, { value: artwork }, h(Figure)),
    ),
  );
  const shown = await until(
    () =>
      host.textContent.startsWith("figure:") &&
      host.textContent.slice("figure:".length),
    "the embedded diagram is drawn",
  );
  page.unmount();
  host.remove();
  return shown;
}

test("two documents with different designs embed one diagram: each shows its own design's picture", async () => {
  const { renderer, drawn } = rendererOf();
  M.replaceFigureRenderer(renderer);
  assert.equal(await openDocument(THEME_B), "b");
  assert.equal(await openDocument(THEME_C), "c", "never theme B's kept figure");
  assert.equal(await openDocument(null), "a", "the default theme's document");
  // Back again: the figures kept in memory, each the right one, and nothing drawn twice.
  assert.equal(await openDocument(THEME_B), "b");
  assert.equal(await openDocument(THEME_C), "c");
  assert.deepEqual(drawn, ["b", "c", "a"]);
});

test("a document on the default theme keeps one figure before and after its design is read", async () => {
  const { renderer, drawn } = rendererOf();
  M.replaceFigureRenderer(renderer);
  assert.equal(await openDocument(null), "a");
  assert.equal(await openDocument(artOf(A)), "a");
  assert.deepEqual(drawn, ["a"], "the same pictures are not drawn twice");
});

/** A compiled slide with one diagram embed in its region. */
const slide = (mode) => ({
  type: "slide",
  attributes: {},
  regions: [
    {
      nodes: [
        {
          type: "embed",
          name: "diagram",
          attributes: { ref: "ws/d", mode, lens: "technical" },
        },
      ],
    },
  ],
});

test("a slide's embedded diagram draws the story design's picture, kept apart per design", async () => {
  const { renderer, drawn } = rendererOf();
  for (const artwork of [THEME_B, THEME_C, THEME_B]) {
    const figures = await M.drawSlideEmbeds([slide("figure")], {
      renderer,
      part: () => PART,
      contentTheme: themed(artwork),
    });
    figures.release();
  }
  assert.deepEqual(drawn, ["b", "c"]);
});

test("a slide's live diagram draws the story design's picture", async () => {
  const { renderer } = rendererOf();
  const figures = await M.drawSlideEmbeds([slide("live")], {
    renderer,
    part: () => PART,
    source: async () => SOURCE,
    contentTheme: themed(THEME_B),
  });
  const viewport = document.createElement("div");
  const figure = document.createElement("figure");
  figure.setAttribute("data-embed-live", "");
  figure.setAttribute("data-ref", "ws/d");
  figure.setAttribute("data-lens", "technical");
  figure.append(viewport);
  document.body.append(figure);
  const live = figures.liveSource(viewport);
  assert.ok(live, "the live embed has a source");
  const from = asked.length;
  const unmount = M.mountLiveCanvas(viewport, live, "light");
  assert.ok(unmount);
  await until(() => asked.length > from, "the live canvas asks for a picture");
  assert.equal(hashSince(from), "b");
  unmount();
  figure.remove();
  figures.release();
});

test("DG-324: a slide's live diagram draws under the story's theme", async () => {
  // A theme departing from the default (its hero navy), resolved as the server resolves a chain.
  const NAVY = {
    theme: "navy-hero",
    version: "1.0.0",
    extends: "corporate",
    label: "Navy hero",
    diagram: { hero: { light: "#0B1F4D", dark: "#0B1F4D" } },
  };
  const theme = resolveTheme(
    { kind: "diagram", data: { theme: "navy-hero" } },
    createDesignIndex({
      themes: [
        {
          publicationId: "pub-corporate",
          createdAt: "2026-11-08T00:00:00Z",
          manifest: CORPORATE_THEME,
        },
        {
          publicationId: "pub-navy",
          createdAt: "2026-11-08T00:00:01Z",
          manifest: NAVY,
        },
      ],
    }),
  ).effective;
  const { renderer } = rendererOf();
  const figures = await M.drawSlideEmbeds([slide("live")], {
    renderer,
    part: () => PART,
    source: async () => SOURCE,
    contentTheme: theme,
  });
  const viewport = document.createElement("div");
  const figure = document.createElement("figure");
  figure.setAttribute("data-embed-live", "");
  figure.setAttribute("data-ref", "ws/d");
  figure.setAttribute("data-lens", "technical");
  figure.append(viewport);
  document.body.append(figure);
  const live = figures.liveSource(viewport);
  assert.ok(live, "the live embed has a source");
  assert.equal(
    live.contentTheme,
    theme,
    "the source carries the story's theme",
  );
  const unmount = M.mountLiveCanvas(viewport, live, "dark");
  assert.ok(unmount);
  const scope = await until(
    () =>
      figure.querySelector(
        '[data-slot="slide-live-canvas"] [data-slot="content-theme"]',
      ),
    "the live canvas draws under the story's theme",
  );
  assert.equal(scope.getAttribute("data-atlas-theme"), "navy-hero");
  assert.equal(
    scope.style.getPropertyValue("--atlas-brand-diagram-hero").toLowerCase(),
    "#0b1f4d",
  );
  // The canvas sits inside the scope, so it reads the theme's values and its context.
  assert.ok(scope.querySelector(".bg-canvas"), "the canvas is in the scope");
  unmount();
  figure.remove();
  figures.release();
});

test("a story's diagram scene draws the story design's picture", async () => {
  const adapter = M.createDiagramAdapter(
    { ...canvasSceneManifest().scenes.find((s) => s.type === "diagram") },
    {
      load: async () => ({
        source: DIAGRAM,
        path: "atlas:managed:d",
        contentTheme: themed(THEME_B),
      }),
      providers: (children) =>
        h(
          M.ThemeProvider,
          { storageKey: null, motionStorageKey: null },
          h(M.TooltipProvider, null, children),
        ),
    },
  );
  const host = document.createElement("div");
  document.body.append(host);
  await adapter.load(new AbortController().signal);
  const from = asked.length;
  adapter.render(host);
  await until(() => asked.length > from, "the scene asks for its picture");
  assert.equal(hashSince(from), "b");
  adapter.dispose();
  host.remove();
});

test("a printed diagram scene draws the story design's picture", async () => {
  const { renderer, drawn } = rendererOf();
  M.replaceFigureRenderer(renderer);
  const scene = canvasSceneManifest().scenes.find((s) => s.type === "diagram");
  const shown = [];
  for (const artwork of [THEME_B, THEME_C, null]) {
    const print = M.printSources({
      entry: () => ({ lens: "technical" }),
      canvas: async () => ({
        source: DIAGRAM,
        path: "atlas:managed:d",
        contentTheme: artwork && themed(artwork),
      }),
    });
    const figure = await print.figure(scene, new AbortController().signal);
    shown.push(figure.imageUrl);
    figure.release();
  }
  assert.deepEqual(shown, ["figure:b", "figure:c", "figure:a"]);
  assert.deepEqual(drawn, ["b", "c", "a"]);
});

const WHITEPAPER = readFileSync(
  `${root}scripts/tests/fixtures/web-document-contract/05-tracks-whitepaper.md`,
  "utf8",
);
/** The stored design pictures the Web view of `text` draws with `layout`, as `slug:letter`. */
function heroPictures(text, layout) {
  const markup = renderToStaticMarkup(
    h(M.DocumentationMarkdown, {
      text,
      variant: "document",
      extensions: [...M.bodyExtensionsOf(text, null, { images: null }), layout],
    }),
  );
  return [
    ...markup.matchAll(/<img [^>]*design-art\/([a-z-]+)\/([a-f0-9])/g),
  ].map(([, slug, letter]) => `${slug}:${letter}`);
}

test("the Web hero and masthead draw the document design's picture, and none it retires", () => {
  const layouts = {
    hero: (text, own) => M.webLayoutExtension(text, null, own),
    masthead: (text, own) =>
      M.readerWebLayoutExtension(text, null, null, null, own),
  };
  for (const [name, layout] of Object.entries(layouts)) {
    const shown = (own, text = WHITEPAPER) =>
      heroPictures(text, layout(text, own));
    // Control: without a design of its own, the default theme's picture, as before.
    assert.deepEqual(shown(null), ["streak-on-dark:a"], name);
    assert.deepEqual(shown(THEME_B), ["streak-on-dark:b"], name);
    assert.deepEqual(shown({ "streak-on-dark": null }), [], `${name}: retired`);
    // A piece only the document's own theme adds.
    const added = WHITEPAPER.replace("design/streak-on-dark", "design/b-mark");
    assert.deepEqual(shown(null, added), [], `${name}: unknown by default`);
    assert.deepEqual(
      shown({ "b-mark": { image: `sha256:${B}`, format: "svg" } }, added),
      ["b-mark:b"],
      `${name}: added`,
    );
  }
});
