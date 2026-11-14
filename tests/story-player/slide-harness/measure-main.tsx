/**
 * DG-223c harness: the measured lint stage (`slide-measure.ts`) over `SlideView`, on a static
 * page served by a throwaway Vite server (scripts/tests/presentation-measured-browser.mjs). The
 * stage is the template's canvas at scale 1 (1920 px wide, in a 1920 × 1080 viewport).
 *
 * `window.measure(text)` compiles a presentation source with the shipped compiler under the
 * corporate template's derived contract, then draws every slide (hidden ones included: the lint
 * covers the whole source) in render mode at each of its beats, in the template's own font, and
 * returns `{ slides, diagnostics }`: the compiler's diagnostics and the measured ones, merged
 * across beats. Artwork, icons and the stepping story embed resolve as in the slide harness.
 */
import "@elabs-ai/components-tokens/styles.css";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import fixtureContract from "../../fixtures/presentation-contract/corporate.mjs";
import { fixtureEmbed } from "../../fixtures/story-player/til-layers-embed.mjs";
import {
  contractFromManifest,
  parseTemplate,
  type TemplateManifest,
} from "../../../server/managed/story-template.mjs";
import {
  compilePresentation,
  type PresentationTreeNode,
} from "../../../server/managed/story-compile.mjs";
import {
  iconFileUrl,
  templatePreviewResolve,
} from "../../../src/managed/template-preview-model";
import {
  deckSlides,
  type DeckSlide,
} from "../../../src/story-player/slide/slide-deck";
import { slideFontFamily } from "../../../src/story-player/slide/slide-fonts";
import {
  chromeZones,
  measureSlide,
  mergeMeasured,
  type MeasuredDiagnostic,
} from "../../../src/story-player/slide/slide-measure";
import {
  canvasOf,
  SlideView,
  type SlideRenderOptions,
} from "../../../src/story-player/slide/slide-view";
import { packStarterText } from "../../pack-content";

const manifestText = packStarterText("corporate.story-template.yaml");

const parsed = parseTemplate(manifestText);
if (!parsed.manifest) throw new Error(JSON.stringify(parsed.diagnostics));
const manifest: TemplateManifest = parsed.manifest;
// The icon inventory comes from the catalog, never the manifest; the hand-written fixture
// contract's names stand in for it, as in the DG-222 template test.
const contract = contractFromManifest(manifest, {
  icons: Object.fromEntries(
    (
      fixtureContract as { icons: { sets: { id: string; icons: string[] }[] } }
    ).icons.sets.map((set) => [set.id, set.icons]),
  ),
});
const canvas = canvasOf(manifest);
const chrome = chromeZones(manifest);

/** The template's family in every weight it names, loaded before any slide is measured. */
async function loadFonts() {
  const family = slideFontFamily(manifest);
  const weights = Object.values(
    (manifest as { fonts?: { weights?: Record<string, number> } }).fonts
      ?.weights ?? { regular: 400 },
  );
  if (family)
    for (const weight of weights) {
      const faces = await document.fonts.load(`${weight} 36px "${family}"`);
      if (!faces.length)
        throw new Error(`font ${family} ${weight} did not load`);
    }
  await document.fonts.ready;
}

async function loadIcons(tree: unknown): Promise<Map<string, string>> {
  const icons = new Map<string, string>();
  const refs = new Set<string>();
  for (const m of JSON.stringify(tree).matchAll(/"icon":"([^"]+)"/g))
    if (m[1]) refs.add(m[1]);
  await Promise.all(
    [...refs].map(async (ref) => {
      const url = iconFileUrl(ref);
      if (!url) return;
      const response = await fetch(url);
      if (response.ok) icons.set(ref, await response.text());
    }),
  );
  return icons;
}

const frames = () =>
  new Promise<void>((done) =>
    requestAnimationFrame(() => requestAnimationFrame(() => done())),
  );

/** Every image of the stage decoded (artwork and inline pictures change no text box, but wait). */
async function imagesSettled(host: Element) {
  const root = host.shadowRoot;
  if (!root) return;
  await Promise.all(
    Array.from(root.querySelectorAll("img")).map((img) =>
      img.decode().catch(() => undefined),
    ),
  );
}

const root = createRoot(document.getElementById("stage")!);

async function compileDeck(text: string) {
  const compiled = compilePresentation(text, contract, null);
  const tree = compiled.tree as { slides?: PresentationTreeNode[] } | null;
  const slides = (tree?.slides ?? []).map((slide) => ({
    ...slide,
    hidden: false,
  }));
  const deck = deckSlides({ slides }, manifest);
  const icons = await loadIcons(tree);
  const options: SlideRenderOptions = {
    resolve: templatePreviewResolve,
    icon: (ref: string) => icons.get(ref) ?? null,
    embed: fixtureEmbed,
  };
  return { compiled, deck, options };
}

/** Draws `slide` at `beat` and returns its `.pr-slide` once fonts, images and layout settle. */
async function draw(
  slide: DeckSlide,
  beat: number,
  options: SlideRenderOptions,
): Promise<Element> {
  flushSync(() =>
    root.render(
      <SlideView
        slide={slide}
        manifest={manifest}
        beat={beat}
        mode="render"
        options={options}
      />,
    ),
  );
  await frames();
  const host = document.querySelector("#stage > section");
  if (!host) throw new Error("the stage drew no slide");
  await imagesSettled(host);
  await document.fonts.ready;
  await frames();
  const element = host.shadowRoot?.querySelector(
    '.sv-layer:not([data-phase="leave"]) .pr-slide',
  );
  if (!element) throw new Error(`slide ${slide.id} drew no .pr-slide`);
  return element;
}

async function measure(text: string) {
  const { compiled, deck, options } = await compileDeck(text);
  const measured: MeasuredDiagnostic[][] = [];
  for (const slide of deck)
    for (let beat = 0; beat < Math.max(1, slide.beats); beat++)
      measured.push(
        measureSlide(await draw(slide, beat, options), chrome, canvas),
      );
  flushSync(() => root.render(null));
  return {
    slides: deck.map((d) => ({ id: d.id, beats: d.beats })),
    diagnostics: [...compiled.diagnostics, ...mergeMeasured(measured)],
  };
}

/** Leaves slide `id` of `text` drawn at `beat`, for a screenshot of what was measured. */
async function show(text: string, id: string, beat = 0) {
  const { deck, options } = await compileDeck(text);
  const slide = deck.find((d) => d.id === id);
  if (!slide) throw new Error(`no slide ${id}`);
  await draw(slide, beat, options);
}

await loadFonts();
Object.assign(window, { measure, show });
document.documentElement.dataset.harness = "ready";
