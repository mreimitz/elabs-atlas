/**
 * DG-324 test harness (scripts/tests/themed-diagram-browser.mjs): the same drawing as a story's
 * scene and standing alone. A theme comes from the real resolver over the real data: the shipped
 * corporate theme, the fixture theme `event` that extends it, and a story design `deck` on `event`,
 * passed through JSON as `/api/v1/story-contract` passes it.
 *
 * - `mode=story`: the shipped scene adapters in the real scene runtime, handed the resolved theme
 *   their loader returns in Atlas (`scene-sources.ts`);
 * - `mode=slide`: a story on `event` as the story editor draws it, the real `SlideStage` with the
 *   real `BoxLayer` in its overlay, a box selected, and the real live diagram embed in the slide;
 * - `mode=standalone`: the shipped pane as a diagram's own route mounts it, under the tenant default.
 *
 * Query: `subject=diagram|illustration`, `theme=light|dark`, `mode`. `themeHarness.figure(themed)`
 * draws the off-screen picture of the subject, `themeHarness.rgb(css)` reads a colour as bytes.
 */
import "../../harness-theme";
import "@elabs-ai/components-tokens/styles.css";
import "../../../src/index.css";
import { createElement, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { parse } from "yaml";
import { ThemeProvider } from "@elabs-ai/components-tokens";
import { TooltipProvider } from "@elabs-ai/components-ui";
import eventText from "../../fixtures/design/event.theme.yaml?raw";
const marketecture = packCheckText("design/theme-marketecture.yaml");
import illustration from "../../fixtures/story-player/scene-illustration.yaml?raw";
import boxSlide from "../../fixtures/story-player/box-slide.md?raw";
import {
  CANVAS_SCENE_DOCUMENTS,
  CANVAS_SCENE_IDS,
  canvasSceneManifest,
} from "../../fixtures/story-player/canvas-scenes.mjs";
import { CORPORATE_THEME } from "../../../src/themes/corporate/corporate-theme.mjs";
import {
  createDesignIndex,
  resolveTheme,
} from "../../../src/spec/theme-resolution.mjs";
import { ContentThemeScope } from "../../../src/themes/content-theme-context";
import {
  appThemes as packThemes,
  schemeAttributes,
} from "../../../src/themes/app-theme";
import { registerIconPacks } from "../../../src/icons/register-packs";
import { setManagedRoutes } from "../../../src/routes/use-hash";
import { managedPath } from "../../../src/state/managed-path";
import { diagramActions } from "../../../src/state/diagram-store";
import { CanvasPane } from "../../../src/panes/canvas-pane";
import { createSceneRuntime } from "../../../src/story-player/adapter";
import type { StoryManifest } from "../../../src/story-player/manifest";
import { createNavigator } from "../../../src/story-player/navigation";
import { createDiagramAdapter } from "../../../src/story-player/adapters/diagram";
import {
  contractFromManifest,
  parseTemplate,
  type TemplateManifest,
} from "../../../server/managed/story-template.mjs";
import {
  compilePresentation,
  type PresentationTreeNode,
} from "../../../server/managed/story-compile.mjs";
import { templatePreviewResolve } from "../../../src/managed/template-preview-model";
import { deckSlides } from "../../../src/story-player/slide/slide-deck";
import { SlideStage } from "../../../src/story-player/slide/slide-view";
import { BoxLayer } from "../../../src/story-editor/box-layer";
import type { SlideSelection } from "../../../src/story-editor/types";
import { mountLiveCanvas } from "../../../src/managed/figures/live-canvas-mount";
import { createIllustrationAdapter } from "../../../src/story-player/adapters/illustration";
import { drawFigure } from "../../../src/managed/figures/offscreen-figure";
import { packStarterText, packCheckText } from "../../pack-content";

const manifestText = packStarterText("corporate.story-template.yaml");

const params = new URLSearchParams(location.search);
const scheme = params.get("theme") === "dark" ? "dark" : "light";
const subject =
  params.get("subject") === "illustration" ? "illustration" : "diagram";
const themeName = schemeAttributes(scheme)["data-theme"];
for (const [name, value] of Object.entries(schemeAttributes(scheme)))
  document.documentElement.setAttribute(name, value);
setManagedRoutes(true);
registerIconPacks();

const entry = (
  manifest: unknown,
  publicationId: string,
  createdAt: string,
) => ({
  publicationId,
  createdAt,
  manifest,
});
const index = createDesignIndex({
  themes: [
    entry(CORPORATE_THEME, "pub-corporate", "2026-11-08T00:00:00Z"),
    entry(parse(eventText), "pub-event", "2026-11-08T00:00:01Z"),
  ],
  storyDesigns: [
    entry(
      { template: "deck", version: "1.0.0", theme: "event" },
      "pub-deck",
      "2026-11-08T00:00:02Z",
    ),
  ],
});
const defaults = { defaultTheme: "corporate" };
const host = resolveTheme(
  { kind: "story", data: { template: "deck" } },
  index,
  defaults,
);
/** Through JSON, as the contract route delivers it. */
const hostTheme = JSON.parse(
  JSON.stringify(
    resolveTheme(
      // The drawing names the corporate theme, so only the host can be what paints it.
      { kind: subject, data: { theme: "corporate" }, embedded: true },
      index,
      { ...defaults, host },
    ).effective,
  ),
);
/** The story's own theme, what its slides are handed. */
const storyTheme = JSON.parse(JSON.stringify(host.effective));
const ownTheme = JSON.parse(
  JSON.stringify(
    resolveTheme({ kind: subject, data: {} }, index, defaults).effective,
  ),
);

const source = subject === "illustration" ? illustration : marketecture;
const documentId = CANVAS_SCENE_DOCUMENTS[subject];

const providers = (children: ReactNode) =>
  createElement(
    ThemeProvider,
    {
      themes: packThemes,
      defaultTheme: themeName,
      storageKey: null,
      motionStorageKey: null,
    },
    createElement(TooltipProvider, null, children),
  );

async function mountStory() {
  const base = canvasSceneManifest() as unknown as StoryManifest;
  const sceneId = CANVAS_SCENE_IDS[subject];
  const manifest = {
    ...base,
    scenes: base.scenes.map((scene) =>
      scene.id === CANVAS_SCENE_IDS.diagram
        ? { ...scene, beats: 1, beatIds: ["st-only"] }
        : scene,
    ),
  } as StoryManifest;
  const nav = createNavigator(manifest);
  const stage = document.getElementById("stage")!;
  const sections = new Map<string, HTMLElement>();
  const container = (key: string) => {
    let section = sections.get(key);
    if (!section) {
      section = document.createElement("section");
      section.dataset.scene = key;
      section.hidden = key !== sceneId;
      stage.append(section);
      sections.set(key, section);
    }
    return section;
  };
  const options = {
    providers,
    load: async () => ({
      source,
      path: managedPath(documentId),
      contentTheme: hostTheme,
    }),
  };
  const runtime = createSceneRuntime({
    manifest,
    container,
    adapterFor: (scene) =>
      scene.type === "illustration"
        ? createIllustrationAdapter(scene, options)
        : createDiagramAdapter(scene, options),
  });
  const start = nav.start()!;
  const state = nav.enterDeepLink(
    nav.hashFor({ ...start, node: sceneId, beat: 0 }),
  )!;
  await runtime.enter(state, []);
}

/** The slide the fixture names, its box selected, and a live diagram embed in the slide. */
function EditedSlide() {
  const parsed = parseTemplate(manifestText);
  if (!parsed.manifest) throw new Error(JSON.stringify(parsed.diagnostics));
  const manifest: TemplateManifest = parsed.manifest;
  const slideId = "s-layer";
  const compiled = compilePresentation(
    boxSlide,
    contractFromManifest(manifest),
    null,
  );
  const deck = deckSlides(compiled.tree as PresentationTreeNode, manifest);
  const [canvas, setCanvas] = useState<HTMLElement | null>(null);
  const [scale, setScale] = useState(1);
  const [selection, setSelection] = useState<SlideSelection | null>({
    slideId,
    kind: "box",
    nodeId: "b-left",
  });
  return createElement(SlideStage, {
    deck,
    manifest,
    index: Math.max(
      0,
      deck.findIndex((slide) => slide.id === slideId),
    ),
    beat: 0,
    mode: "render",
    contentTheme: storyTheme,
    options: { resolve: templatePreviewResolve, icon: () => null },
    onCanvas: (next: HTMLElement | null, nextScale: number) => {
      setCanvas(next);
      setScale(nextScale);
    },
    overlay: createElement(BoxLayer, {
      source: boxSlide,
      onSourceEdit: () => {},
      canvas,
      scale,
      slideId,
      manifest,
      selection,
      onSelectionChange: setSelection,
      editable: true,
    }),
  });
}

function mountSlide() {
  createRoot(document.getElementById("stage")!).render(
    providers(createElement(EditedSlide)),
  );
}

function mountStandalone() {
  diagramActions.load(source, managedPath(documentId));
  createRoot(document.getElementById("stage")!).render(
    providers(
      createElement(ContentThemeScope, {
        theme: ownTheme,
        children: createElement(CanvasPane),
      }),
    ),
  );
}

const mode = params.get("mode");
if (mode === "story") await mountStory();
else if (mode === "slide") mountSlide();
else mountStandalone();

const pixel = document.createElement("canvas").getContext("2d", {
  willReadFrequently: true,
})!;
const probe = document.createElement("div");
probe.style.display = "none";
document.body.append(probe);

Object.assign(window, {
  themeHarness: {
    /** A CSS colour (`oklch`, `color-mix`, any) as `[r, g, b]` bytes, read off a canvas. */
    rgb(css: string) {
      pixel.clearRect(0, 0, 1, 1);
      probe.style.color = css;
      pixel.fillStyle = getComputedStyle(probe).color;
      pixel.fillRect(0, 0, 1, 1);
      return Array.from(pixel.getImageData(0, 0, 1, 1).data.slice(0, 3));
    },
    /** Mounts the real live diagram embed in a box of its own inside the slide's canvas. */
    liveEmbed(canvas: HTMLElement) {
      const viewport = document.createElement("div");
      Object.assign(viewport.style, {
        position: "absolute",
        left: "0",
        top: "0",
        width: "480px",
        height: "270px",
      });
      canvas.append(viewport);
      mountLiveCanvas(
        viewport,
        {
          source: { yaml: source, files: new Map(), catalog: new Map() },
          lens: "technical",
        },
        scheme,
      );
    },
    /** The off-screen picture (documents, PDF, slides): under the host's theme, or the default's. */
    async figure(themed: boolean) {
      const drawn = await drawFigure(
        { yaml: source, files: new Map(), catalog: new Map() },
        {
          part: { documentId, revisionId: "rev-1", publicationId: null },
          lens: "technical",
          theme: scheme,
          ...(themed ? { contentTheme: hostTheme } : {}),
        },
        new AbortController().signal,
      );
      return drawn.svg;
    },
  },
});
document.documentElement.dataset.harness = "ready";
