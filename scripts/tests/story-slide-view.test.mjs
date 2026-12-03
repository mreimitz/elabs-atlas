/**
 * DG-223a, the slide scene over the shipped static renderer, in Node and a DOM (jsdom):
 *
 * - milestone 1: the pilot (15 slides, 6 hidden) presents 9 slides, hidden ones excluded,
 *   numbered per `uncounted`; `SlideStage` draws each with the renderer's own markup;
 * - milestone 2: every step form the compiler accepts (open `n-`, closed `a-b`, `only`, list)
 *   and fragments step correctly; the pilot's slide 3 story steps hidden / current / shown;
 * - milestone 5: fonts are self-hosted and the render option draws no controls, no progress
 *   bar and no motion; the player CSS names no colour and no company and lives in `engine`.
 *
 * The browser half (screenshots, transitions, reduced motion, resource list) is
 * scripts/tests/story-slide-browser.mjs. Run: node --test scripts/tests/story-slide-view.test.mjs
 */
import { readdirSync } from "node:fs";
import { join } from "node:path";
import {
  NEUTRAL_PACK,
  loadOrganizationPack,
} from "../../server/organization-pack.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";
import { compilePresentation } from "../../server/managed/story-compile.mjs";
import { contractFromManifest } from "../../server/managed/story-template.mjs";
import { sampleDesign } from "./helpers/presentation-brand.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));

/**
 * Every organization pack's names (docs/organization-pack.md: the neutral pack names none) as one
 * pattern, so this file names no organization; with no organization pack there is none to name.
 */
const organizationNames = readdirSync(join(root, "pack"))
  .filter((id) => id !== NEUTRAL_PACK)
  .flatMap((id) => {
    try {
      const { organization } = loadOrganizationPack({
        root,
        env: { ATLAS_PACK: id },
      }).manifest;
      return [organization.name, organization.shortName];
    } catch {
      return [];
    }
  })
  .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
const ORGANIZATION = (bounded) =>
  organizationNames.length
    ? new RegExp(
        bounded
          ? `\\b(?:${organizationNames.join("|")})\\b`
          : organizationNames.join("|"),
        "i",
      )
    : /(?!)/;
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
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// Vite's module runner cannot transform a stylesheet; the font stylesheet's own faces are
// checked from the file below, so in Node a `.css` import loads as an empty module.
const noCss = {
  name: "story-slide-no-css",
  enforce: "pre",
  resolveId: (id) => (id.endsWith(".css") ? "\0story-slide-css" : null),
  load: (id) => (id === "\0story-slide-css" ? "export default '';" : null),
};
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
      plugins: [noCss],
    })
  ).module;
const steps = await load("src/story-player/slide/slide-steps.ts");
const deckModule = await load("src/story-player/slide/slide-deck.ts");
const stepper = await load("src/story-player/slide/slide-stepper.ts");
const motion = await load("src/story-player/slide/slide-motion.ts");
const fonts = await load("src/story-player/slide/slide-fonts.ts");
const view = await load("src/story-player/slide/slide-view.tsx");
const { createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { act } = await import("react");

const manifest = await sampleDesign();
const probeSource = await readFile(
  `${root}tests/fixtures/story-player/slide-probe.md`,
  "utf8",
);
const probe = compilePresentation(
  probeSource,
  contractFromManifest(manifest),
  null,
);
/** A detached element holding `html`, for the stepper. */
const fragment = (html) => {
  const el = document.createElement("div");
  el.innerHTML = html;
  return el;
};
const stateOf = (el, id) =>
  el.querySelector(`[data-id="${id}"]`)?.getAttribute("data-sv-state");

test("a stepping story embed whose story's steps are unknown adds no beats", () => {
  const slide = {
    id: "s-x",
    type: "slide",
    regions: [
      {
        nodes: [
          { type: "embed", name: "story", attributes: { mode: "stepping" } },
        ],
      },
    ],
    // The compiler's removed step count must not be read as the story's steps.
    steps: 4,
  };
  assert.equal(steps.slideBeats(slide), 1);
  assert.equal(steps.slideBeats(slide, { storySteps: () => 3 }), 4);
});

test("every step form of the compiler's grammar parses as it steps", () => {
  assert.deepEqual(steps.parseStepSpec("2-"), { kind: "open", from: 2 });
  assert.deepEqual(steps.parseStepSpec("1-3"), {
    kind: "range",
    from: 1,
    to: 3,
  });
  assert.deepEqual(steps.parseStepSpec("2"), { kind: "range", from: 2, to: 2 });
  assert.deepEqual(steps.parseStepSpec("3,1"), {
    kind: "list",
    values: [1, 3],
  });
  for (const refused of [
    "0",
    "0-",
    "3-1",
    "1-2-3",
    "a",
    "",
    "1,",
    ",1",
    "1000",
  ])
    assert.equal(steps.parseStepSpec(refused), null, refused);
  const at = (value) =>
    [0, 1, 2, 3, 4].map((beat) =>
      steps.visibleAt(steps.parseStepSpec(value), beat),
    );
  assert.deepEqual(at("1-"), [false, true, true, true, true]);
  assert.deepEqual(at("1-2"), [false, true, true, false, false]);
  assert.deepEqual(at("2"), [false, false, true, false, false]);
  assert.deepEqual(at("1,3"), [false, true, false, true, false]);
});

test("the probe deck compiles clean, its auto-animate pair sharing an id across slides", () => {
  // DG-287 phase 2 (lead ruling 2026-11-06): an id shared across slides for auto-animate is
  // accepted, so the matched {#id} compiles clean; a duplicate inside one slide stays L-010.
  assert.deepEqual(
    probe.diagnostics.map((d) => [d.code, d.slide, d.element]),
    [],
  );
  const deck = deckModule.deckSlides(probe.tree, manifest);
  const byId = Object.fromEntries(deck.map((d) => [d.id, d]));
  assert.equal(byId["s-fade"].transition, "fade");
  assert.equal(byId["s-slide"].transition, "slide");
  assert.equal(byId["s-zoom"].transition, "zoom");
  assert.equal(byId["s-probe"].transition, "none");
  assert.equal(byId["s-move-b"].autoAnimate, true);
  assert.equal(byId["s-probe"].beats, 4);
  assert.equal(byId["s-fragments"].beats, 5);
  assert.equal(byId["s-animate"].beats, 4);
  // A transition outside the template's list draws as none.
  const narrowed = { ...manifest, motion: { transitions: ["none", "fade"] } };
  const narrow = deckModule.deckSlides(probe.tree, narrowed);
  assert.equal(narrow.find((d) => d.id === "s-zoom").transition, "none");
});

test("the stepper steps the four forms on the renderer's markup", () => {
  const deck = deckModule.deckSlides(probe.tree, manifest);
  const slide = deck.find((d) => d.id === "s-probe");
  const el = fragment(view.slideMarkup(slide, manifest));
  const expected = [
    // beat: c-p1 (1-), c-p2 (1-2), c-p3 (only 2), c-p4 (1,3)
    ["hidden", "hidden", "gone", "hidden"],
    ["shown", "shown", "gone", "shown"],
    ["shown", "shown", "shown", "hidden"],
    ["shown", "hidden", "gone", "shown"],
  ];
  expected.forEach((row, beat) => {
    stepper.applySlideStep(el, beat, beat === 0 ? undefined : beat - 1);
    assert.deepEqual(
      ["c-p1", "c-p2", "c-p3", "c-p4"].map((id) => stateOf(el, id)),
      row,
      `beat ${beat}`,
    );
  });
  // Entering marks only on a forward move.
  stepper.applySlideStep(el, 1, 0);
  assert.ok(el.querySelector('[data-id="c-p1"]').hasAttribute("data-sv-enter"));
  stepper.applySlideStep(el, 1, 2);
  assert.ok(
    !el.querySelector('[data-id="c-p1"]').hasAttribute("data-sv-enter"),
  );
});

test("fragments and incremental items enter one per beat in document order", () => {
  const deck = deckModule.deckSlides(probe.tree, manifest);
  const slide = deck.find((d) => d.id === "s-fragments");
  const el = fragment(view.slideMarkup(slide, manifest));
  const items = () =>
    Array.from(el.querySelectorAll("li")).map(
      (li) => li.getAttribute("data-sv-state") ?? "always",
    );
  const seen = [];
  for (let beat = 0; beat < slide.beats; beat++) {
    stepper.applySlideStep(el, beat);
    seen.push(items());
  }
  assert.deepEqual(seen, [
    ["always", "hidden", "hidden", "hidden", "hidden"],
    ["always", "shown", "hidden", "hidden", "hidden"],
    ["always", "shown", "shown", "hidden", "hidden"],
    ["always", "shown", "shown", "shown", "hidden"],
    ["always", "shown", "shown", "shown", "shown"],
  ]);
});

/** Renders a React element into a fresh container; returns it and an unmount. */
async function mount(element) {
  const container = document.createElement("div");
  document.body.append(container);
  const reactRoot = createRoot(container);
  await act(async () => reactRoot.render(element));
  await act(async () => {});
  return {
    container,
    shadow: () => container.querySelector("section")?.shadowRoot ?? null,
    rerender: (next) => act(async () => reactRoot.render(next)),
    unmount: async () => {
      await act(async () => reactRoot.unmount());
      container.remove();
    },
  };
}

test("author links in the live slide stay clickable but leave the Tab order (DG-223b)", async () => {
  const deck = deckModule.deckSlides(probe.tree, manifest);
  const index = deck.findIndex((d) => d.id === "s-link");
  assert.ok(index >= 0, "the probe has a slide with an author link");
  // The renderer's own markup keeps the link as written.
  const raw = fragment(view.slideMarkup(deck[index], manifest));
  assert.equal(
    raw.querySelector("a[href]").getAttribute("href"),
    "https://example.com/contract",
  );
  for (const mode of ["present", "render"]) {
    const m = await mount(
      h(view.SlideStage, { deck, manifest, index, beat: 0, mode }),
    );
    const links = Array.from(m.shadow().querySelectorAll("a[href]"));
    assert.equal(links.length, 1, mode);
    assert.deepEqual(
      links.map((a) => [a.getAttribute("href"), a.getAttribute("tabindex")]),
      [["https://example.com/contract", "-1"]],
      mode,
    );
    await m.unmount();
  }
  // Moving between slides keeps every drawn link out of the Tab order.
  const m = await mount(
    h(view.SlideStage, { deck, manifest, index: index - 1, beat: 0 }),
  );
  await m.rerender(h(view.SlideStage, { deck, manifest, index, beat: 0 }));
  assert.deepEqual(
    Array.from(m.shadow().querySelectorAll("a[href]")).map((a) =>
      a.getAttribute("tabindex"),
    ),
    ["-1"],
  );
  await m.unmount();
});

test("the player CSS sits in the engine layer and names no colour and no company", () => {
  const css = motion.slidePlayerCss();
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|oklch\(/i);
  assert.doesNotMatch(css, ORGANIZATION(false));
  for (const name of ["fade", "slide", "zoom"])
    assert.match(css, new RegExp(`data-transition="${name}"`));
  for (const name of ["appear", "slide-up", "grow"])
    assert.match(css, new RegExp(`data-animate="${name}"`));
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  const sheet = view.slideStageStylesheet(manifest);
  // The slide sits in a shadow root: the role tokens must be declared on its host, not `:root`.
  assert.doesNotMatch(sheet, /:root\b/);
  const tokens = sheet.slice(sheet.indexOf("@layer tokens {"));
  assert.match(tokens, /^@layer tokens \{\s*:host \{\s*--pr-surface:/);
  const engine = sheet.indexOf("@layer engine {");
  assert.ok(engine >= 0, "an engine layer");
  const at = sheet.indexOf(".sv-stage {");
  assert.ok(
    at > engine && at < sheet.indexOf("@layer tokens {"),
    "player CSS in engine",
  );
  // DG-520: a search's marks reach the shadow tree, which the page's `::highlight()` rules miss.
  assert.match(sheet, /::highlight\(atlas-find\) \{[^}]*var\(--highlight\)/);
  assert.match(
    sheet,
    /::highlight\(atlas-find-current\) \{[^}]*var\(--highlight-active\)/,
  );
});

test("the slide player's sources bind no key, add no reveal.js and name no company or colour", async () => {
  const dir = `${root}src/story-player/slide/`;
  for (const file of await readdir(dir)) {
    const text = await readFile(dir + file, "utf8");
    const code = text.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
    assert.doesNotMatch(code, /reveal\.js|@revealjs|from "reveal/i, file);
    assert.doesNotMatch(code, /keydown|keyup|keypress|onKey/i, file);
    assert.doesNotMatch(code, ORGANIZATION(false), file);
    assert.doesNotMatch(code, /#[0-9a-f]{6}\b|rgba?\(/i, file);
  }
  const pkg = JSON.parse(await readFile(`${root}package.json`, "utf8"));
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  assert.equal(deps["reveal.js"], undefined);
  assert.equal(deps["@revealjs/react"], undefined);
});

test("the template's font is one Atlas serves from its own origin", async () => {
  assert.equal(fonts.slideFontFamily(manifest), "Inter");
  assert.equal(fonts.slideFontIsSelfHosted(manifest), true);
  assert.equal(
    fonts.slideFontIsSelfHosted({
      ...manifest,
      fonts: { family: "Inter v3" },
    }),
    true,
  );
  assert.equal(
    fonts.slideFontIsSelfHosted({
      ...manifest,
      fonts: { family: "Elsewhere Sans" },
    }),
    false,
  );
  // The token package's faces point at its own files, never a font service.
  const tokens = await readFile(
    `${root}node_modules/@elabs-ai/components-tokens/dist/themes.css`,
    "utf8",
  );
  const faces = [...tokens.matchAll(/@font-face\s*{([^}]*)}/g)].map(
    (m) => m[1],
  );
  const inter = faces.filter((f) => /font-family:\s*"Inter"/.test(f));
  assert.ok(inter.length > 0);
  for (const face of inter) {
    const urls = [...face.matchAll(/url\("?([^")]+)"?\)/g)].map((m) => m[1]);
    assert.ok(urls.length > 0);
    for (const url of urls)
      assert.match(url, /^\.\/fonts\/inter\/[\w-]+\.woff2$/);
  }
});
