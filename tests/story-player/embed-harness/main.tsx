/**
 * DG-224b test harness: diagrams on slides, drawn through the real figure pipeline
 * (`createFigureRenderer` with `drawFigure`, the document figures' off-screen layout) from
 * fixture diagrams, on a static page served by a throwaway Vite server
 * (scripts/tests/story-embeds-browser.mjs). Decks, all the pilot on the corporate template:
 *
 * - `pilot`: as written (s-missing steps through its story, mode=stepping);
 * - `expand`: s-missing's story with mode=expand (the compiler adds 3 slides);
 * - `paths`: s-paths shown (not hidden), its diagram as a figure; `live`: the same in live mode,
 *   drawn by the real canvas (`liveCanvasMount`, pan and zoom by pointer);
 * - `scenes`: s-paths placing scenes of another story (`::scene`, the fixture
 *   `minimal-mixed.md` as `ws/fixture-mixed`): a diagram scene (its figure), a demo scene (its
 *   tile, a long title), a scene the reader may not see and a story the reader cannot read (the
 *   renderer's placeholder). The server's story part scenes are emulated from the fixture.
 *
 * The wizard pane is the picker's "How it appears" field (`SlideAppearanceField`) over the
 * same renderer, with the directive it would insert. `window.harness.go(deck, index, beat)`
 * moves the stage; the page binds no key.
 */
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
const pilotText = packCheckText("presentations/pilot-ai-analysis.md");
import tilYaml from "../../fixtures/story-player/til-layers.yaml?raw";
import pathsYaml from "../../fixtures/stories/scene-walkthrough.yaml?raw";
import mixedText from "../../fixtures/stories/minimal-mixed.md?raw";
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
  templateIconInventory,
  templatePreviewResolve,
} from "../../../src/managed/template-preview-model";
import {
  createFigureRenderer,
  type FigurePart,
} from "../../../src/managed/figures/figure-renderer";
import {
  drawFigure,
  storyOfSource,
} from "../../../src/managed/figures/offscreen-figure";
import { replaceFigureRenderer } from "../../../src/managed/figures/render-figure";
import {
  deckSlides,
  type DeckSlide,
} from "../../../src/story-player/slide/slide-deck";
import { drawSlideEmbeds } from "../../../src/story-player/slide/slide-embed-figures";
import { SlideStage } from "../../../src/story-player/slide/slide-view";
import { liveCanvasMount } from "../../../src/managed/figures/live-canvas-mount";
import { storyOutline } from "../../../src/managed/reference-picker/story-forms";
import type { StoryPartScene } from "../../../src/managed/document-embeds";
import {
  directiveFor,
  directiveLine,
  type EmbedForm,
} from "../../../src/managed/reference-picker/model";
import { SlideAppearanceField } from "../../../src/managed/reference-picker/slide-appearance";
import { parsePresentation } from "../../../server/managed/story-source.mjs";
import "../../../src/index.css";
import "@elabs-ai/components-tokens/themes/dark.css";
import { packStarterText, packCheckText } from "../../pack-content";

const manifestText = packStarterText("corporate.story-template.yaml");

const params = new URLSearchParams(location.search);
const theme = params.get("theme") === "dark" ? "dark" : "light";
document.documentElement.dataset.theme = theme;
if (theme === "dark") document.documentElement.classList.add("dark");

const parsed = parseTemplate(manifestText);
if (!parsed.manifest) throw new Error(JSON.stringify(parsed.diagnostics));
const manifest: TemplateManifest = parsed.manifest;
// The catalog's icons of the template's own sets, as the hosted preview compiles (L-105).
const contract = contractFromManifest(manifest, {
  icons: templateIconInventory(manifest),
});

const parts: Record<string, FigurePart & { yaml: string; title: string }> = {
  "ws/fixture-til-layers": {
    documentId: "til",
    // Distinct revisions: the figure cache keys a drawing by revision, as real ids are.
    revisionId: "r-til",
    publicationId: null,
    yaml: tilYaml,
    title: "TIL layers",
  },
  "ws/fixture-two-paths": {
    documentId: "paths",
    revisionId: "r-paths",
    publicationId: null,
    yaml: pathsYaml,
    title: "Two paths into the engine",
  },
};
const byId = new Map(Object.values(parts).map((p) => [p.documentId, p]));
const renderer = createFigureRenderer({
  load: async (part) => ({
    yaml: byId.get(part.documentId)?.yaml ?? "",
    files: new Map(),
    catalog: new Map(),
  }),
  draw: (source, request, signal) => drawFigure(source, request, signal),
  story: (source, audience) => storyOfSource(source, audience),
  theme: () => theme,
  createUrl: (svg) =>
    URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" })),
  revokeUrl: (url) => URL.revokeObjectURL(url),
});
replaceFigureRenderer(renderer);

// The compiler's resolver, from the fixture diagrams' own stories.
const stepsOf = async (ref: string) => {
  const part = parts[ref];
  return part ? (await renderer.story(part)).steps.length : 0;
};
const counts = new Map<string, number>();
for (const ref of Object.keys(parts)) counts.set(ref, await stepsOf(ref));
const resolver = {
  self: "ws/self",
  resolve: (ref: string) =>
    // DG-224: the platform story a `::slide` names is a published story with its slides.
    ref === "ws/fixture-mixed"
      ? {
          kind: "story",
          status: "published",
          stories: [],
          slides: parsePresentation(mixedText).slides.map((s) => ({
            id: s.attributes.id,
            embeds: [],
          })),
        }
      : {
          kind: "diagram",
          status: "published",
          stories: [{ name: "How it works", steps: counts.get(ref) ?? 0 }],
          slides: [],
        },
};

const shownPaths = pilotText.replace(
  "{#s-paths layout=title-content hidden=true}",
  "{#s-paths layout=title-content}",
);
const sources = {
  pilot: pilotText,
  expand: pilotText.replace("step=all mode=stepping", "step=all mode=expand"),
  paths: shownPaths,
  live: shownPaths.replace(
    "lens=visual mode=figure}",
    "lens=visual mode=live}",
  ),
  scenes:
    shownPaths.replace(
      "::diagram{#e-paths ref=ws/fixture-two-paths lens=visual mode=figure}",
      '::scene{#e-arch ref=ws/fixture-mixed scene=sc-arch caption="The architecture, from the platform story"}',
    ) +
    [
      // A longer title than the tile holds, to stress its clamp.
      "\n--- {#s-paths-demo layout=title-content}\n# The demo scene of the platform story\n::scene{#e-demo ref=ws/fixture-mixed scene=sc-demo}\n",
      "\n--- {#s-paths-detail layout=title-content}\n# A scene this reader may not see\n::scene{#e-detail ref=ws/fixture-mixed scene=sc-detail}\n",
      "\n--- {#s-paths-closed layout=title-content}\n# A story this reader cannot read\n::scene{#e-closed ref=ws/fixture-closed scene=sc-arch}\n",
      // DG-224: slide 2 of the platform story, drawn as its scene (s-end, a slide tile).
      "\n--- {#s-paths-slide layout=title-content}\n# A slide of the platform story\n::slide{#e-slide ref=ws/fixture-mixed n=2}\n",
    ].join(""),
};
type DeckName = keyof typeof sources;
const compiled = Object.fromEntries(
  Object.entries(sources).map(([name, text]) => [
    name,
    compilePresentation(text, contract, resolver),
  ]),
) as Record<DeckName, ReturnType<typeof compilePresentation>>;
const trees = Object.fromEntries(
  Object.entries(compiled).map(([name, r]) => [
    name,
    r.tree as PresentationTreeNode,
  ]),
) as Record<DeckName, PresentationTreeNode>;
const decks = Object.fromEntries(
  Object.entries(trees).map(([name, tree]) => [
    name,
    deckSlides(tree, manifest),
  ]),
) as Record<DeckName, DeckSlide[]>;

const wanted = (["s-missing", "s-paths"] as const).flatMap((id) =>
  Object.values(trees).flatMap((tree) =>
    (tree.slides as PresentationTreeNode[]).filter((s) =>
      String(s.id).startsWith(id),
    ),
  ),
);
// The server's story part scenes of ws/fixture-mixed for this reader: sc-detail's image is not
// readable (a placeholder), ws/fixture-closed is a story the reader cannot read (null).
const mixed = storyOutline(mixedText);
const sceneParts: Record<string, string> = { "sc-arch": "til" };
const longDemo =
  "The live app, with every sheet the sales team opens on a Monday morning before the forecast call";
const sceneOf = async (
  ref: string,
  id: string,
): Promise<StoryPartScene | null> => {
  if (ref !== "ws/fixture-mixed") return null;
  const scene = mixed.scenes.find((s) => s.id === id);
  if (!scene) return { id, status: "missing", fallback: "" };
  if (scene.type === "image")
    return {
      id,
      status: "restricted",
      fallback:
        "Ask the data team for this view; they share where every figure on the forecast comes from, on request, usually within a day.",
    };
  const part = byId.get(sceneParts[id] ?? "");
  return {
    id,
    status: "ok",
    type: scene.type,
    title: scene.type === "demo" ? longDemo : scene.title,
    documentId: part?.documentId ?? id,
    revisionId: part?.revisionId ?? `r-${id}`,
  };
};
const embeds = await drawSlideEmbeds(wanted, {
  renderer,
  part: (ref) => parts[ref] ?? null,
  title: (ref) => parts[ref]?.title ?? ref,
  source: async (part) => ({
    yaml: byId.get(part.documentId)?.yaml ?? "",
    files: new Map(),
    catalog: new Map(),
  }),
  scene: sceneOf,
  // DG-224: the server's story part scene of slide n, as story-parts.mjs finds it.
  slide: async (ref: string, n: string) => {
    if (ref !== "ws/fixture-mixed") return null;
    const id =
      parsePresentation(mixedText).slides[Number(n) - 1]?.attributes?.id;
    return typeof id === "string"
      ? sceneOf(ref, id)
      : { id: "", status: "missing", fallback: "" };
  },
});
const live = liveCanvasMount(embeds.liveSource, theme);

async function loadIcons(): Promise<Map<string, string>> {
  const refs = new Set<string>();
  for (const m of JSON.stringify(trees.pilot).matchAll(/"icon":"([^"]+)"/g))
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
const icons = await loadIcons();

interface View {
  deck: DeckName;
  index: number;
  beat: number;
}
let setView: (view: View) => void = () => {};
function Stage({ initial }: { initial: View }) {
  const [view, set] = useState(initial);
  setView = set;
  return (
    <SlideStage
      deck={decks[view.deck]}
      manifest={manifest}
      index={view.index}
      beat={view.beat}
      mode="present"
      options={{
        resolve: templatePreviewResolve,
        icon: (ref: string) => icons.get(ref) ?? null,
        embed: embeds.embed,
      }}
      live={live}
    />
  );
}

let directive = "";
function Wizard() {
  const part = parts["ws/fixture-til-layers"];
  const pick = {
    source: "ws" as const,
    documentId: "fixture-til-layers",
    title: part.title,
    kind: "diagram" as const,
  };
  const [form, setForm] = useState<EmbedForm>({
    form: "slide",
    mode: "figure",
    lens: "visual",
  });
  directive = directiveLine(directiveFor(pick, form));
  return (
    <div
      className="m-6 flex max-w-xl flex-col gap-3 rounded-lg border border-border bg-background p-4"
      data-slot="wizard"
    >
      {form.form === "slide" ? (
        <SlideAppearanceField form={form} onForm={setForm} part={part} />
      ) : null}
      <code className="text-caption" data-slot="directive">
        {directive}
      </code>
    </div>
  );
}

const frames = () =>
  new Promise<void>((done) =>
    requestAnimationFrame(() => requestAnimationFrame(() => done())),
  );

createRoot(document.getElementById("stage")!).render(
  <Stage initial={{ deck: "pilot", index: 0, beat: 0 }} />,
);
createRoot(document.getElementById("wizard")!).render(<Wizard />);
await frames();

Object.assign(window, {
  harness: {
    decks: Object.fromEntries(
      Object.entries(decks).map(([name, deck]) => [
        name,
        deck.map((d) => ({ id: d.id, beats: d.beats })),
      ]),
    ),
    slides: Object.fromEntries(
      Object.entries(compiled).map(([name, r]) => [
        name,
        r.slides.map((s: { id: string | null }) => s.id),
      ]),
    ),
    errors: Object.fromEntries(
      Object.entries(compiled).map(([name, r]) => [
        name,
        r.diagnostics
          .filter((d: { severity: string }) => d.severity === "error")
          .map((d: { code: string }) => d.code),
      ]),
    ),
    counts: Object.fromEntries(counts),
    directive: () => directive,
    async go(deck: DeckName, index: number, beat = 0) {
      flushSync(() => setView({ deck, index, beat }));
      await frames();
    },
  },
});
document.documentElement.dataset.harness = "ready";
