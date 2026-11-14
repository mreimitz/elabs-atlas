/**
 * DG-223a test harness: the slide scene alone, on a static page served by a throwaway Vite
 * server (scripts/tests/story-slide-browser.mjs, port 5295). It shows the pilot tree
 * (pack/<id>/checks/fixtures/presentation-contract/pilot-tree.json) and the probe deck
 * (tests/fixtures/story-player/slide-probe.md, compiled here with the shipped compiler) on the
 * corporate starter template. A test moves it with `window.harness.go(deck, index, beat, mode)`;
 * the page binds no key and draws no control, as the scene itself does not.
 *
 * Artwork resolves through the design catalog and icons from the catalog's own files, as the
 * template preview does; the pilot's stepping story is the stand-in of til-layers-embed.mjs.
 */
import "@elabs-ai/components-tokens/styles.css";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import probeText from "../../fixtures/story-player/slide-probe.md?raw";
const pilot = packCheckData("presentation-contract/pilot-tree.json");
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
import {
  SlideStage,
  type SlideStageMode,
} from "../../../src/story-player/slide/slide-view";
// The page around the slide follows light or dark (after the token sheet the slide view
// imports, which declares the light values on `:root`); the slide surface is the template's own.
import "@elabs-ai/components-tokens/themes/dark.css";
import { packStarterText, packCheckData } from "../../pack-content";

const manifestText = packStarterText("corporate.story-template.yaml");

type DeckName = "pilot" | "probe";
interface View {
  deck: DeckName;
  index: number;
  beat: number;
  mode: SlideStageMode;
}

const parsed = parseTemplate(manifestText);
if (!parsed.manifest) throw new Error(JSON.stringify(parsed.diagnostics));
const manifest: TemplateManifest = parsed.manifest;
const probe = compilePresentation(
  probeText,
  contractFromManifest(manifest),
  null,
);
const trees: Record<DeckName, PresentationTreeNode> = {
  pilot: (pilot as { tree: PresentationTreeNode }).tree,
  probe: probe.tree as PresentationTreeNode,
};
const decks: Record<DeckName, DeckSlide[]> = {
  pilot: deckSlides(trees.pilot, manifest),
  probe: deckSlides(trees.probe, manifest),
};

/** Every icon either deck names, read once from its catalog file before the first slide. */
async function loadIcons(): Promise<Map<string, string>> {
  const refs = new Set<string>();
  for (const tree of Object.values(trees))
    for (const m of JSON.stringify(tree).matchAll(/"icon":"([^"]+)"/g))
      refs.add(m[1]);
  const icons = new Map<string, string>();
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

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme =
  params.get("theme") === "dark" ? "dark" : "light";

let setView: (view: View) => void = () => {};

function Harness({
  icons,
  initial,
}: {
  icons: Map<string, string>;
  initial: View;
}) {
  const [view, set] = useState(initial);
  setView = set;
  return (
    <SlideStage
      deck={decks[view.deck]}
      manifest={manifest}
      index={view.index}
      beat={view.beat}
      mode={view.mode}
      options={{
        resolve: templatePreviewResolve,
        icon: (ref: string) => icons.get(ref) ?? null,
        embed: fixtureEmbed,
      }}
    />
  );
}

const frames = () =>
  new Promise<void>((done) =>
    requestAnimationFrame(() => requestAnimationFrame(() => done())),
  );

const icons = await loadIcons();
const initial: View = { deck: "pilot", index: 0, beat: 0, mode: "present" };
createRoot(document.getElementById("stage")!).render(
  <Harness icons={icons} initial={initial} />,
);
await frames();

Object.assign(window, {
  harness: {
    decks: Object.fromEntries(
      Object.entries(decks).map(([name, deck]) => [
        name,
        deck.map((d) => ({
          id: d.id,
          number: d.number,
          beats: d.beats,
          transition: d.transition,
          autoAnimate: d.autoAnimate,
        })),
      ]),
    ),
    tokens: manifest.tokens ?? {},
    diagnostics: probe.diagnostics.map((d: { code: string }) => d.code),
    /** Shows `deck`'s slide `index` at `beat`; resolves once the stage has drawn it. */
    async go(
      deck: DeckName,
      index: number,
      beat = 0,
      mode: SlideStageMode = "present",
    ) {
      flushSync(() => setView({ deck, index, beat, mode }));
      await frames();
    },
  },
});
document.documentElement.dataset.harness = "ready";
