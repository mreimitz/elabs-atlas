// DG-464: three slide layout gaps of the owner's deck report (2026-11-29), on the generic
// deck-rebuild fixture design and tests/fixtures/story/slide-layout-fit.story.md:
// 1. `u-col u-stretch` hands its children an equal share of the height, as a `u-grid-*` does;
// 2. `u-middle` on a panel (a flex column) centres its content along the column, while a panel
//    set out as a row or a grid keeps centring across it;
// 3. `::diagram{ref=… fit=region}` is drawn for its region: no marketecture sheet frame, no
//    sheet ratio, no canvas colour, in the scheme of the slide's ground; any other value of
//    `fit` is an error, and a diagram without `fit` is drawn as before.
// Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/story-slide-layout-fit.test.mjs
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { installDom } from "./helpers/story-studio-dom.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import {
  contractFromManifest,
  parseTemplate,
} from "../../server/managed/story-template.mjs";
import {
  presentationStylesheet,
  renderSlide,
} from "../../server/managed/story-render.mjs";
import { compilePresentation } from "../../server/managed/story-compile.mjs";

installDom();
const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFile(`${root}${path}`, "utf8");
const { manifest: design } = parseTemplate(
  await read("tests/fixtures/design/deck-rebuild.story-template.yaml"),
);
const contract = contractFromManifest(design, {});
const storyText = await read("tests/fixtures/story/slide-layout-fit.story.md");
const result = compilePresentation(storyText, contract, null);
const slides = result.tree?.slides ?? [];
const slideById = (id) => slides.find((slide) => slide.id === id);
const css = presentationStylesheet(design);

/** The last rule body with this exact selector (the one that wins), or null. */
function ruleOf(text, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const matches = [
    ...text.matchAll(
      new RegExp(`(?:^|\\n)\\s*${escaped} \\{ ([^}]*) \\}`, "g"),
    ),
  ];
  return matches.length ? matches[matches.length - 1][1] : null;
}
/** Every rule selector of the stylesheet that matches `element` (one rule per line). */
const matching = (element) =>
  [...css.matchAll(/^ {2}([^{@\n][^{\n]*?) \{ [^}\n]* \}$/gm)]
    .map((match) => match[1])
    .filter((selector) => {
      try {
        return element.matches(selector);
      } catch {
        return false;
      }
    });
/** An element of `html`, found by `selector`, in a detached host. */
const element = (html, selector) => {
  const host = document.createElement("div");
  host.innerHTML = html;
  return host.querySelector(selector);
};

/** The embed nodes of a compiled slide, in order. */
function embeds(slide) {
  const found = [];
  const walk = (node) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) return node.forEach(walk);
    if (node.type === "embed") found.push(node);
    for (const value of Object.values(node))
      if (value && typeof value === "object") walk(value);
  };
  walk(slide);
  return found;
}

test("the fixture story compiles against the fixture design without diagnostics", () => {
  assert.deepEqual(
    result.diagnostics.map((d) => [d.severity, d.code, d.message]),
    [],
  );
  assert.deepEqual(
    slides.map((slide) => slide.id),
    ["s-stretch", "s-middle", "s-fit", "s-fit-light", "s-plain"],
  );
});

test("1: u-col u-stretch shares the column's height between its children, as a grid does", () => {
  assert.equal(ruleOf(css, ".u-col.u-stretch > *"), "flex: 1 1 0;");
  // Each child of a stretched column takes that rule; a stretched row's children do not.
  const column =
    '<div class="u-col u-stretch u-fill"><div class="pr-tile">A</div></div>';
  assert.ok(
    matching(element(column, ".pr-tile")).includes(".u-col.u-stretch > *"),
  );
  const row =
    '<div class="u-row u-stretch u-fill"><div class="pr-tile">A</div></div>';
  assert.ok(
    !matching(element(row, ".pr-tile")).includes(".u-col.u-stretch > *"),
  );
  // The fixture slide draws its three rows through those classes.
  const html = renderSlide(slideById("s-stretch"), design);
  assert.match(html, /class="u-col u-stretch u-fill u-gap-2 t-caption u-bold"/);
  // The rules u-stretch had keep their text.
  assert.equal(
    ruleOf(css, ".u-stretch"),
    "align-self: stretch; align-items: stretch;",
  );
  assert.equal(ruleOf(css, ".u-stretch > *"), "align-self: stretch;");
});

test("2: u-middle on a panel centres along its column; a panel set out as a row or a grid centres across it", () => {
  const across = ".u-row, .u-grid-2, .u-grid-3, .u-grid-4, .u-grid-5";
  for (const panel of Object.keys(design.vocabulary.panels))
    assert.equal(
      ruleOf(css, `.pr-${panel}.u-middle:not(${across})`),
      "justify-content: center; align-items: stretch;",
      panel,
    );
  const rule = `.pr-tile.u-middle:not(${across})`;
  // A panel tile with u-middle alone takes the column rule, exactly what `u-col u-middle` gives.
  const tile = element(
    '<div class="pr-tile pr-fill-steel u-fill u-middle u-center">A</div>',
    "div",
  );
  assert.ok(matching(tile).includes(rule));
  assert.equal(
    ruleOf(css, ".u-col.u-middle"),
    "justify-content: center; align-items: stretch;",
  );
  // The row workaround and a grid panel keep `u-middle`'s centring across (align-items only).
  for (const html of [
    '<div class="pr-tile pr-fill-leaf u-fill u-row u-middle"><div class="u-fill u-center">A</div></div>',
    '<div class="pr-tile u-grid-2 u-middle"><div>A</div><div>B</div></div>',
  ]) {
    const set = matching(element(html, "div"));
    assert.ok(!set.includes(rule), html);
    assert.ok(set.includes(".u-middle"), html);
  }
  assert.equal(ruleOf(css, ".u-middle"), "align-items: center;");
  // The fixture slide draws all three tiles.
  const html = renderSlide(slideById("s-middle"), design);
  assert.match(html, /class="pr-tile pr-fill-steel u-fill u-middle u-center/);
  assert.match(html, /class="pr-tile pr-fill-leaf u-fill u-row u-middle/);
});

test("3: ::diagram fit=region is drawn for its region on the slide's ground; without fit as before", async () => {
  // The compiler takes `region` only, and tells the drawing the scheme of the slide's ground.
  const [dark] = embeds(slideById("s-fit"));
  const [light] = embeds(slideById("s-fit-light"));
  const [plain] = embeds(slideById("s-plain"));
  assert.deepEqual(dark.attributes, {
    ref: "ws/sample-platform",
    fit: "region",
  });
  assert.equal(dark.ground, "dark");
  assert.equal(light.ground, "light");
  assert.equal("ground" in plain, false);
  const odd = compilePresentation(
    storyText.replace(
      "::diagram{ref=ws/sample-platform}",
      "::diagram{ref=ws/sample-platform fit=cover}",
    ),
    contract,
    null,
  );
  assert.deepEqual(
    odd.diagnostics.map((d) => [d.severity, d.code, d.message]),
    [["error", "L-006", '::diagram fit: "cover" is not one of region.']],
  );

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
  const { drawSlideEmbeds, SLIDE_FIGURE_LOOK } = await load(
    "src/story-player/slide/slide-embed-figures.ts",
  );
  const { figureKey, FigureUnsupportedError } = await load(
    "src/managed/figures/figure-renderer.ts",
  );

  // The player, print, thumbnail and published story all draw a deck's embeds here.
  const calls = [];
  const renderer = {
    async story() {
      return { steps: [] };
    },
    async render(request) {
      calls.push(request);
      // A marketecture has no visual lens: the drawing falls back to technical.
      if (request.lens === "visual") throw new FigureUnsupportedError("lens");
      return { url: `blob:${calls.length}`, width: 1600, height: 500 };
    },
    hold: () => () => {},
    clear() {},
  };
  const part = { documentId: "d", revisionId: "r", publicationId: null };
  const drawn = await drawSlideEmbeds(
    [slideById("s-fit"), slideById("s-fit-light"), slideById("s-plain")],
    { renderer, part: () => part, theme: "light" },
  );
  const technical = calls.filter((call) => call.lens === "technical");
  assert.equal(technical.length, 3);
  const [fitDark, fitLight, asBefore] = technical;
  const bare = {
    background: false,
    dots: false,
    titleCard: false,
    legend: false,
  };
  assert.deepEqual(
    [fitDark.fit, fitDark.theme, fitDark.look],
    ["region", "dark", bare],
  );
  assert.deepEqual(
    [fitLight.fit, fitLight.theme, fitLight.look],
    ["region", "light", bare],
  );
  assert.equal("fit" in asBefore, false);
  assert.equal(asBefore.theme, "light");
  assert.deepEqual(asBefore.look, SLIDE_FIGURE_LOOK);
  // A fitted figure is filed apart; every other figure keeps its key.
  assert.equal(
    figureKey({ part, lens: "technical" }, "light"),
    "r:r|technical||internal|light|light",
  );
  assert.equal(
    figureKey({ part, lens: "technical", fit: "region" }, "light"),
    "r:r|technical||internal|light|light|f:region",
  );
  // The markup says the figure is fitted; the plain one is unchanged.
  const fitted = drawn.embed(dark);
  assert.match(
    fitted,
    /^<figure data-embed="diagram" data-embed-mode="figure" data-embed-fit="region" data-ref="ws\/sample-platform"/,
  );
  assert.doesNotMatch(drawn.embed(plain), /data-embed-fit/);

  // What the off-screen drawing does with `fit: "region"`: a marketecture without its sheet
  // frame, and no sheet ratio around the picture.
  const { compileText } = await load("src/state/compile-text.ts");
  const { regionFit } = await load("src/managed/figures/offscreen-figure.tsx");
  const { MK_SHEET_ID } = await load(
    "src/nodes/marketecture/marketecture-data.ts",
  );
  const compiled = compileText(
    await read("tests/fixtures/story/sample-platform.marketecture.yaml"),
  );
  assert.ok(compiled.ok && compiled.marketecture);
  const sheet = (graph) => graph.nodes.some((node) => node.id === MK_SHEET_ID);
  assert.ok(
    sheet(compiled.graph),
    "the compile lays a marketecture out on its sheet",
  );
  const region = regionFit(compiled, "region");
  assert.equal(sheet(region.compiled.graph), false);
  assert.deepEqual(region.options, { sheetRatio: false });
  const unchanged = regionFit(compiled, undefined);
  assert.equal(unchanged.compiled, compiled);
  assert.deepEqual(unchanged.options, {});
});
