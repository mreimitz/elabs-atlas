/**
 * DG-367 test harness: every scene kind on the player's one stage, through the real story page
 * (`src/story-player/page/story-page.tsx`: the session, its scene runtime and its player stage,
 * exactly as the hosted story page steps). One route crosses all seven kinds:
 *
 *   slide a → diagram → illustration → document excerpt → image → demo → video → slide c
 *
 * - Slides are two scenes of `tests/fixtures/story-player/stage-scenes.md`, compiled here with
 *   the shipped compiler on the corporate starter template and drawn by the real slide adapter.
 * - The diagram and the illustration are the canvas fixtures (`canvas-scenes.mjs`) drawn by the
 *   real canvas scene adapters.
 * - The excerpt, the image, the demo and the video are the media fixtures (`media-scenes.mjs`)
 *   drawn by the real media adapters; the hosted reads are in memory. The test answers the
 *   picture's bytes, the demo site (`https://demo.atlas.test`) and the video file
 *   (`https://video.atlas.test`); link-info is answered here (frameable).
 * - The image scene's manifest entry names `transition: zoom` (a native scene's own transition);
 *   every other step resolves to the story default (fade).
 *
 * `window.kindsHarness`: `session()`, `next()` and `back()` (one step, resolved when the step's
 * transition has started), `stage` (the stage host), `order` (the route).
 *
 * Query: `theme=light|dark`, `render=1` (the page draws for capture: render mode), `motion=reduced`
 * (Atlas's own reduced-motion setting, `data-motion-pref`).
 */
import { harnessTheme } from "../../harness-theme";
import { createElement, StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { ThemeProvider } from "@elabs-ai/components-tokens";
import { TooltipProvider } from "@elabs-ai/components-ui";
import "@elabs-ai/components-tokens/styles.css";
import "../../../src/index.css";
import diagramSource from "../../fixtures/stories/scene-walkthrough.yaml?raw";
import illustrationSource from "../../fixtures/story-player/scene-illustration.yaml?raw";
import scenesText from "../../fixtures/story-player/stage-scenes.md?raw";
import {
  CANVAS_SCENE_DOCUMENTS,
  CANVAS_SCENE_IDS,
  canvasSceneManifest,
} from "../../fixtures/story-player/canvas-scenes.mjs";
import {
  EXCERPT_TEXT,
  EXCERPT_TITLE,
  IDS,
  mediaScenes,
} from "../../fixtures/story-player/media-scenes.mjs";
import {
  appThemes as packThemes,
  schemeAttributes,
} from "../../../src/themes/app-theme";
import { registerIconPacks } from "../../../src/icons/register-packs";
import { setManagedRoutes } from "../../../src/routes/use-hash";
import { managedPath } from "../../../src/state/managed-path";
import {
  contractFromManifest,
  parseTemplate,
} from "../../../server/managed/story-template.mjs";
import { compilePresentation } from "../../../server/managed/story-compile.mjs";
import { templatePreviewResolve } from "../../../src/managed/template-preview-model";
import type {
  SceneAdapter,
  SceneEntryState,
  SceneSignals,
} from "../../../src/story-player/adapter";
import type {
  ReadableScene,
  StoryManifest,
} from "../../../src/story-player/manifest";
import { deckSlides } from "../../../src/story-player/slide/slide-deck";
import { createSlideAdapter } from "../../../src/story-player/slide/slide-adapter";
import { createDiagramAdapter } from "../../../src/story-player/adapters/diagram";
import { createIllustrationAdapter } from "../../../src/story-player/adapters/illustration";
import {
  createDocumentExcerptAdapter,
  type ExcerptSceneClient,
} from "../../../src/story-player/adapters/document-excerpt";
import { createImageAdapter } from "../../../src/story-player/adapters/image";
import { createDemoAdapter } from "../../../src/story-player/adapters/demo";
import { createVideoAdapter } from "../../../src/story-player/adapters/video";
import { StoryPage } from "../../../src/story-player/page/story-page";
import type { StorySession } from "../../../src/story-player/page/story-session";
import { packStarterText } from "../../pack-content";

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = harnessTheme(params.get("theme"));
/**
 * Atlas's own motion setting, as the app's theme provider holds it. Every provider here (the
 * page's and each canvas scene's own root) carries it: a provider writes its preference to the
 * document root when it mounts, so a scene root left at "system" would drop the person's
 * setting the moment a diagram is drawn.
 */
const motionPreference =
  params.get("motion") === "reduced"
    ? ("reduced" as const)
    : ("system" as const);
const renderMode = params.get("render") === "1";

export const DEMO_SITE = "https://demo.atlas.test";
export const VIDEO_SITE = "https://video.atlas.test";

// ── Slides ────────────────────────────────────────────────────────────────────────────────
const parsed = parseTemplate(packStarterText("corporate.story-template.yaml"));
if (!parsed.manifest) throw new Error(JSON.stringify(parsed.diagnostics));
const template = parsed.manifest;
const compiled = compilePresentation(
  scenesText,
  contractFromManifest(template),
  null,
);
const slides = new Map(
  deckSlides(compiled.tree, template).flatMap((d) =>
    d.id ? [[d.id, d] as const] : [],
  ),
);
const slideScene = (id: string) => ({
  id,
  status: "ok",
  type: "slide",
  title: id,
  beats: slides.get(id)?.beats ?? 1,
  explanation: id,
  fallback: id,
  capabilities: ["show"],
  documentId: IDS.storyDocument,
  revisionId: IDS.storyRevision,
  revisionKind: "publication",
});

// ── The other kinds ───────────────────────────────────────────────────────────────────────
const canvas = (canvasSceneManifest() as unknown as { scenes: ReadableScene[] })
  .scenes;
const media = mediaScenes({ demo: DEMO_SITE, video: VIDEO_SITE });
const mediaScene = (id: string) =>
  media.scenes.find((scene: { id: string }) => scene.id === id)!;
const ORDER = [
  "s-stage-a",
  CANVAS_SCENE_IDS.diagram,
  CANVAS_SCENE_IDS.illustration,
  "excerpt",
  "picture",
  "demo",
  "video",
  "s-stage-c",
] as const;
const KIND: Record<string, string> = {
  "s-stage-a": "slide",
  [CANVAS_SCENE_IDS.diagram]: "diagram",
  [CANVAS_SCENE_IDS.illustration]: "illustration",
  excerpt: "document-excerpt",
  picture: "image",
  demo: "demo",
  video: "video",
  "s-stage-c": "slide",
};
const manifest = {
  story: "stage-kinds",
  title: "Every scene kind on one stage",
  revisionId: "stage-kinds-r1",
  resolvedAt: "2026-11-21T00:00:00.000Z",
  defaults: { transition: "fade" },
  scenes: [
    slideScene("s-stage-a"),
    canvas.find((s) => s.id === CANVAS_SCENE_IDS.diagram)!,
    canvas.find((s) => s.id === CANVAS_SCENE_IDS.illustration)!,
    mediaScene("excerpt"),
    // A native scene's own transition (the envelope entry's `transition:`).
    { ...mediaScene("picture"), transition: "zoom" },
    mediaScene("demo"),
    // No caption track: the video is read without CORS from the test's route.
    mediaScene("video"),
    slideScene("s-stage-c"),
  ],
  sections: [],
  routes: [{ id: "rt-main", title: "Main", default: true, stops: ORDER }],
  connections: [],
  diagnostics: [],
} as unknown as StoryManifest;
const entries: Record<string, SceneEntryState> = {
  ...media.entries,
  video: { src: `${VIDEO_SITE}/clip.webm` },
};

setManagedRoutes(true);
registerIconPacks();
const providers = (children: ReactNode) =>
  createElement(
    ThemeProvider,
    {
      themes: packThemes,
      defaultTheme: schemeAttributes(
        params.get("theme") === "dark" ? "dark" : "light",
      )["data-theme"],
      storageKey: null,
      motionStorageKey: null,
      defaultMotionPreference: motionPreference,
    },
    createElement(TooltipProvider, null, children),
  );

const imageAsset = {
  id: IDS.imageAsset,
  contentType: "image/png",
  contentUrl: `/api/v1/assets/${IDS.imageAsset}/content`,
};
const imageClient = {
  revisionImages: async () => [imageAsset],
  publicationImages: async () => [imageAsset],
};
const refused = async (): Promise<never> => {
  throw new Error("not in the harness");
};
const excerptClient = {
  getDocument: async (id: string) => ({
    value: {
      id,
      kind: "doc",
      title: EXCERPT_TITLE,
      headRevisionId: IDS.excerptRevision,
    },
    etag: "",
  }),
  getPublishedDocument: refused,
  getPublicationSnapshot: refused,
  getRevision: async () => ({ yaml: EXCERPT_TEXT }),
} as unknown as ExcerptSceneClient;

const adapters =
  (signals: SceneSignals) =>
  (scene: ReadableScene): SceneAdapter => {
    const entry = entries[scene.id] ?? {};
    switch (scene.type) {
      case "slide": {
        const slide = slides.get(scene.id);
        if (!slide) throw new Error(`no slide ${scene.id}`);
        return createSlideAdapter(scene, {
          mode: renderMode ? "render" : "present",
          showRevisionBanner: false,
          load: async () => ({
            slide,
            template,
            options: { resolve: templatePreviewResolve },
          }),
        });
      }
      case "diagram":
      case "illustration": {
        const options = {
          providers,
          signals: { beat: (beat: number) => signals.beat?.(beat) },
          load: async () =>
            scene.type === "diagram"
              ? {
                  source: diagramSource,
                  path: managedPath(CANVAS_SCENE_DOCUMENTS.diagram),
                }
              : {
                  source: illustrationSource,
                  path: managedPath(CANVAS_SCENE_DOCUMENTS.illustration),
                },
        };
        return scene.type === "diagram"
          ? createDiagramAdapter(scene, options)
          : createIllustrationAdapter(scene, options);
      }
      case "document-excerpt":
        return createDocumentExcerptAdapter(scene, {
          entry,
          client: excerptClient,
        });
      case "image":
        return createImageAdapter(scene, { entry, client: imageClient });
      case "demo":
        return createDemoAdapter(scene, {
          entry,
          signals: { continue: () => signals.continue() },
          linkInfo: async (url: string) => ({
            status: "ready",
            info: {
              url,
              domain: new URL(url).hostname,
              title: null,
              description: null,
              image: null,
              siteName: null,
              frameable: true,
            },
          }),
        });
      case "video":
        return createVideoAdapter(scene, { entry });
      default:
        throw new Error(`no adapter for ${scene.type}`);
    }
  };

let session: StorySession | null = null;
const opened = new Promise<StorySession>((done) => {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      {providers(
        <StoryPage
          manifest={manifest}
          mode="explore"
          adapters={adapters}
          hash={`#story/${manifest.story}/${ORDER[0]}`}
          renderMode={renderMode}
          onSession={(created) => {
            session = created;
            done(created);
          }}
        />,
      )}
    </StrictMode>,
  );
});

/** Runs the strip's operation `op`; resolves once the step played (its transition has started). */
async function operate(op: "continue" | "back"): Promise<string | null> {
  const s = session!;
  const snap = s.snapshot();
  const operation = snap.state
    ? snap.nav.available(snap.state).find((o) => o.op === op)
    : undefined;
  if (!operation) throw new Error(`no ${op} from ${snap.state?.node}`);
  await s.run(operation);
  return s.snapshot().state?.node ?? null;
}

/** Continue until the scene shown changes (a diagram or a slide steps its beats first). */
async function next(): Promise<string | null> {
  const from = session!.snapshot().state?.node;
  for (let n = 0; n < 12; n += 1) {
    const at = await operate("continue");
    if (at !== from) return at;
  }
  return from ?? null;
}

const stage = () =>
  document.querySelector<HTMLElement>('[data-slot="story-stage"]');

Object.assign(window, {
  kindsHarness: {
    session: () => session,
    next,
    back: () => operate("back"),
    stage,
    order: ORDER,
    kind: KIND,
    renderMode,
  },
});

const ready = await opened;
await ready.idle();
// The first scene is drawn (its loading surface is gone) once the session is idle.
for (let n = 0; n < 200 && ready.snapshot().state?.node !== ORDER[0]; n += 1)
  await new Promise((resolve) => setTimeout(resolve, 25));
document.documentElement.dataset.harness = "ready";
