/**
 * DG-475 milestone 3: a slide embeds a figure by reference (`::diagram{ref=<illustration>}`),
 * never copying it or changing its source.
 *
 * - The compiler takes `figurestyle` and `figurehero` on a diagram embed with the document
 *   grammar's words, and on no other embed.
 * - The still: a live embed's picture, a figure embed's picture and the picture a print or a
 *   render draws (no live source) are one drawing of one request, the settled whole figure.
 * - The display reaches the still, the embed's cache key, and the live canvas's inputs.
 * - A live embed's canvas is disposed when the slide leaves the stage and mounted again on entry.
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/slide-figure-embed.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { installDom } from "./helpers/story-studio-dom.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { sampleDesign } from "./helpers/presentation-brand.mjs";
import contract from "../../tests/fixtures/presentation-contract/corporate.mjs";
import { compilePresentation } from "../../server/managed/story-compile.mjs";

installDom();
const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root, {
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
const { drawSlideEmbeds } = await load(
  "src/story-player/slide/slide-embed-figures.ts",
);
const { embedKey } = await load(
  "src/story-player/slide/slide-embed-figures.ts",
);
const { createSlideAdapter } = await load(
  "src/story-player/slide/slide-adapter.ts",
);
const { deckSlides } = await load("src/story-player/slide/slide-deck.ts");
const { act } = await import("react");
const sample = await sampleDesign();

const CRATE = readFileSync(
  `${root}src/illustration/figure/models/line-crate.figure.yaml`,
  "utf8",
);
const slideSource = (embeds) => `---
kind: customer-pitch
template: corporate
title: Figures
customer: Example
---

--- {#s-fig layout=title-content}
# Figure
${embeds}
`;
const compile = (embeds) => compilePresentation(slideSource(embeds), contract);
const errors = (embeds) =>
  compile(embeds).diagnostics.filter((d) => d.severity === "error");
const embedOf = (embeds) => {
  const found = [];
  const walk = (node) => {
    if (!node || typeof node !== "object") return;
    if (node.type === "embed") found.push(node);
    for (const value of Object.values(node))
      if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value === "object") walk(value);
  };
  walk(compile(embeds).tree.slides[0]);
  return found;
};

test("compile: a diagram embed takes figurestyle and figurehero, with documents' words only", () => {
  const ok = `::diagram{ref=ws/crate mode=live figurestyle=pencil figurehero=dark-line}`;
  assert.deepEqual(errors(ok), []);
  const [node] = embedOf(ok);
  assert.equal(node.attributes.figurestyle, "pencil");
  assert.equal(node.attributes.figurehero, "dark-line");
  const style = errors(`::diagram{ref=ws/crate figurestyle=neon}`);
  assert.equal(style.length, 1);
  assert.equal(style[0].code, "L-006");
  assert.match(style[0].message, /figurestyle/);
  assert.equal(
    errors(`::diagram{ref=ws/crate figurehero=solid-accent}`).length,
    1,
  );
  // only a diagram draws a figure model
  const other = errors(`::image{ref=ws/crate figurestyle=dots}`);
  assert.equal(other.length, 1);
  assert.match(other[0].message, /no attribute figurestyle/);
});

const part = { documentId: "crate", revisionId: "r1", publicationId: null };
function recorder(label = "p") {
  const calls = [];
  const renderer = {
    async story() {
      return { steps: [] };
    },
    async render(request) {
      calls.push(request);
      // One picture per request: the address is the drawing's whole identity.
      const display = request.display
        ? `${request.display.style ?? ""}/${request.display.hero ?? ""}`
        : "";
      return {
        url: `blob:${label}:${request.lens}:${request.step ?? "whole"}:${display}`,
        width: 600,
        height: 400,
      };
    },
    hold: () => () => {},
    clear() {},
  };
  return { renderer, calls };
}
const SOURCE = { yaml: CRATE, files: new Map(), catalog: undefined };
const slideOf = (embeds) => compile(embeds).tree.slides[0];
const imgSrc = (markup) => /<img[^>]*src="([^"]+)"/.exec(markup ?? "")?.[1];

test("the still: a live embed, a figure embed and a print draw one picture of one request", async () => {
  const live = `::diagram{ref=ws/crate mode=live lens=technical figurestyle=accent}`;
  const still = `::diagram{ref=ws/crate mode=figure lens=technical figurestyle=accent}`;
  const [liveNode] = embedOf(live);
  const [stillNode] = embedOf(still);

  const present = recorder();
  const drawn = await drawSlideEmbeds([slideOf(live)], {
    renderer: present.renderer,
    part: () => part,
    source: async () => SOURCE,
  });
  // Print and renders read no live source, so no live canvas can exist for them.
  const printed = recorder();
  const paper = await drawSlideEmbeds([slideOf(live)], {
    renderer: printed.renderer,
    part: () => part,
    strict: true,
  });
  const figure = recorder();
  const fig = await drawSlideEmbeds([slideOf(still)], {
    renderer: figure.renderer,
    part: () => part,
  });

  assert.equal(present.calls.length, 1, "one drawing, no step frames");
  assert.equal(present.calls[0].step, undefined, "the settled whole figure");
  assert.deepEqual(present.calls[0], printed.calls[0]);
  assert.deepEqual(present.calls[0], figure.calls[0]);
  const a = imgSrc(drawn.embed(liveNode));
  assert.equal(a, imgSrc(paper.embed(liveNode)));
  assert.equal(a, imgSrc(fig.embed(stillNode)));
  assert.match(a, /accent/);
  assert.ok(drawn.embed(liveNode).includes('data-embed-live="true"'));
  assert.equal(paper.embed(liveNode).includes("data-live-canvas"), false);
  // Print has no live source for the viewport to find.
  const viewport = document.createElement("div");
  const probe = document.createElement("figure");
  probe.setAttribute("data-embed-live", "");
  probe.setAttribute("data-ref", "ws/crate");
  probe.setAttribute("data-lens", "technical");
  probe.setAttribute("data-figurestyle", "accent");
  probe.append(viewport);
  assert.equal(paper.liveSource(viewport), null);
  const found = drawn.liveSource(viewport);
  assert.deepEqual(found.display, { style: "accent" });
  assert.equal(found.source, SOURCE);
  for (const f of [drawn, paper, fig]) f.release();
});

test("a slide embeds an illustration by reference: the request names the part, nothing is copied", async () => {
  const one = `::diagram{ref=ws/crate lens=technical}`;
  const { renderer, calls } = recorder();
  const drawn = await drawSlideEmbeds([slideOf(one)], {
    renderer,
    part: (ref) => (ref === "ws/crate" ? part : null),
  });
  assert.deepEqual(calls[0].part, part);
  assert.equal(calls[0].display, undefined, "no display of the slide's own");
  assert.match(imgSrc(drawn.embed(embedOf(one)[0])), /^blob:/);
  drawn.release();
});

test("figurestyle and figurehero reach the still, its key and the live source", async () => {
  const plain = `::diagram{ref=ws/crate mode=live lens=technical}`;
  const dots = `::diagram{ref=ws/crate mode=live lens=technical figurestyle=dots}`;
  const [plainNode] = embedOf(plain);
  const [dotsNode] = embedOf(dots);
  assert.notEqual(embedKey(plainNode), embedKey(dotsNode));
  const { renderer, calls } = recorder();
  const drawn = await drawSlideEmbeds([slideOf(plain), slideOf(dots)], {
    renderer,
    part: () => part,
    source: async () => SOURCE,
  });
  assert.deepEqual(
    calls.map((c) => c.display),
    [undefined, { style: "dots" }],
  );
  const viewportFor = (attrs) => {
    const viewport = document.createElement("div");
    const figure = document.createElement("figure");
    figure.setAttribute("data-embed-live", "");
    figure.setAttribute("data-ref", "ws/crate");
    figure.setAttribute("data-lens", "technical");
    for (const [k, v] of Object.entries(attrs)) figure.setAttribute(k, v);
    figure.append(viewport);
    return viewport;
  };
  assert.equal(drawn.liveSource(viewportFor({})).display, undefined);
  assert.deepEqual(
    drawn.liveSource(viewportFor({ "data-figurestyle": "dots" })).display,
    { style: "dots" },
  );
  assert.match(drawn.embed(dotsNode), /data-figurestyle="dots"/);
  assert.doesNotMatch(drawn.embed(plainNode), /data-figurestyle/);
  drawn.release();
});

test("the live canvas compiles the figure in the embed's display", async () => {
  const { inputsOf } = await load("src/managed/figures/live-canvas-mount.tsx");
  const own = inputsOf({ source: SOURCE, lens: "technical" }).compiled;
  const accent = inputsOf({
    source: SOURCE,
    lens: "technical",
    display: { style: "accent" },
  }).compiled;
  assert.notEqual(
    JSON.stringify(accent.spec),
    JSON.stringify(own.spec),
    "the display is in the compiled diagram",
  );
});

test("a slide that leaves the stage disposes its live canvas and mounts it again on entry", async () => {
  const embeds = `::diagram{ref=ws/crate mode=live lens=technical}`;
  const node = slideOf(embeds);
  const { renderer } = recorder();
  const figures = await drawSlideEmbeds([node], {
    renderer,
    part: () => part,
    source: async () => SOURCE,
  });
  let mounted = 0;
  let disposed = 0;
  const live = () => {
    mounted++;
    return () => {
      disposed++;
    };
  };
  const [slide] = deckSlides({ slides: [node] }, sample);
  const adapter = createSlideAdapter(
    {
      id: "s-fig",
      status: "ok",
      type: "slide",
      title: "Figure",
      documentId: "story",
      revisionId: "rev",
      revisionKind: "draft",
      capabilities: ["show"],
      beats: 1,
    },
    {
      mode: "present",
      showRevisionBanner: false,
      load: async () => ({
        slide,
        template: sample,
        options: { embed: figures.embed },
        live,
      }),
    },
  );
  await adapter.load();
  const container = document.createElement("section");
  document.body.append(container);
  await act(async () => adapter.render(container));
  assert.equal(mounted, 1, "the live canvas mounts on the stage");
  assert.equal(disposed, 0);
  await act(async () => adapter.pause());
  assert.equal(disposed, 1, "leaving the stage disposes it");
  assert.equal(mounted, 1, "and mounts nothing in its place");
  const shadow = container.querySelector(
    '[aria-roledescription="slide"]',
  )?.shadowRoot;
  assert.ok(shadow.querySelector('[data-embed-mode="live"] img'), "the still");
  await act(async () => adapter.focus());
  assert.equal(mounted, 2, "entered again, it mounts again");
  await act(async () => adapter.dispose());
  assert.equal(disposed, 2);
  container.remove();
  figures.release();
});
