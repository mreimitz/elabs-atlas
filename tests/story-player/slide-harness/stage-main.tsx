/**
 * DG-367 test harness: the player's one stage (`src/story-player/stage/scene-stage.ts`) with
 * real slide scenes. Three slides of `tests/fixtures/story-player/stage-scenes.md`, compiled here with the shipped compiler
 * on the corporate starter template, are drawn by the real slide scene adapter, each into its
 * own container and its own shadow root, and changed on the stage. It repeats the RS-32 spike's
 * checks (scripts/spikes/rs32/morph/) inside Atlas: scripts/tests/story-scene-stage-browser.mjs.
 *
 * - `prepare(name)` loads a fresh adapter for scene `a`, `b` or `c`; `start(prepared, step)`
 *   puts it on the stage, drawing it in the stage's `ready` hook (so it is measured at its real
 *   size) and returns once the transition's animations exist. A container the stage removes
 *   disposes its adapter.
 * - `pairing(from, to)` draws two scenes off stage (`#wings`, the stage's size, never seen) and
 *   names what the pairing found.
 * - Scene `img` is a picture scene drawn by the real image scene adapter (its client answers
 *   with one picture; the test serves the bytes), so a slide changes to another scene kind and
 *   back on the same stage.
 * - Scene `diagram` is a diagram scene drawn by the real canvas scene adapter (the pilot
 *   walkthrough diagram, `tests/fixtures/stories/scene-walkthrough.yaml`), so a slide changes to
 *   a diagram and back (motion contract §10).
 * - `resolve(input)` is the player's resolution (`transition-resolve.ts`) and `cases` the RS-32
 *   fixture's 15 cases, so the test plays each result on the stage.
 *
 * Query: `theme=light|dark`.
 */
import { harnessTheme } from "../../harness-theme";
import { createElement, type ReactNode } from "react";
import { ThemeProvider } from "@elabs-ai/components-tokens";
import { TooltipProvider } from "@elabs-ai/components-ui";
import diagramSource from "../../fixtures/stories/scene-walkthrough.yaml?raw";
import {
  CANVAS_SCENE_DOCUMENTS,
  CANVAS_SCENE_IDS,
  canvasSceneManifest,
} from "../../fixtures/story-player/canvas-scenes.mjs";
import {
  appThemes as packThemes,
  schemeAttributes,
} from "../../../src/themes/app-theme";
import { registerIconPacks } from "../../../src/icons/register-packs";
import { setManagedRoutes } from "../../../src/routes/use-hash";
import { managedPath } from "../../../src/state/managed-path";
import { createDiagramAdapter } from "../../../src/story-player/adapters/diagram";
import "@elabs-ai/components-tokens/styles.css";
import "../../../src/index.css";
import scenesText from "../../fixtures/story-player/stage-scenes.md?raw";
import {
  contractFromManifest,
  parseTemplate,
} from "../../../server/managed/story-template.mjs";
import { compilePresentation } from "../../../server/managed/story-compile.mjs";
import { templatePreviewResolve } from "../../../src/managed/template-preview-model";
import type { ReadableScene } from "../../../src/story-player/manifest";
import {
  deckSlides,
  type DeckSlide,
} from "../../../src/story-player/slide/slide-deck";
import { createSlideAdapter } from "../../../src/story-player/slide/slide-adapter";
import { pairScenes } from "../../../src/story-player/stage/scene-elements";
import {
  createSceneStage,
  type StageStep,
} from "../../../src/story-player/stage/scene-stage";
import { packStarterText } from "../../pack-content";
import { createImageAdapter } from "../../../src/story-player/adapters/image";
import type { SceneAdapter } from "../../../src/story-player/adapter";
import { resolveTransition } from "../../../src/story-player/stage/transition-resolve";
import cases from "../../fixtures/stories-rework/motion/transition-resolution.cases.json";

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = harnessTheme(params.get("theme"));

const parsed = parseTemplate(packStarterText("corporate.story-template.yaml"));
if (!parsed.manifest) throw new Error(JSON.stringify(parsed.diagnostics));
const template = parsed.manifest;
const compiled = compilePresentation(
  scenesText,
  contractFromManifest(template),
  null,
);
const deck = deckSlides(compiled.tree, template);
const SCENES = { a: "s-stage-a", b: "s-stage-b", c: "s-stage-c" } as const;
type SceneName = keyof typeof SCENES | "img" | "diagram";
/** The picture the image scene shows; the test answers its address. */
export const PICTURE =
  "/api/v1/assets/stage-picture/content?revisionId=r-stage";
const slides = new Map<string, DeckSlide>(
  deck.flatMap((d) => (d.id ? [[d.id, d] as const] : [])),
);
for (const id of Object.values(SCENES))
  if (!slides.has(id))
    throw new Error(
      `stage harness: no slide ${id} (${JSON.stringify(compiled.diagnostics)})`,
    );
const options = { resolve: templatePreviewResolve };

// The identity contract's four pairing rules (section 5), as the player will use them: the
// rendered slide read into descriptors, inside its shadow root, and paired by the one pairing
// function the compiler shares (`src/spec/story-pairing.mjs`).
const pair = pairScenes;
const roleOf = (el: Element) => {
  const region = el.getAttribute("data-region");
  return region === "title" || region === "subtitle" ? region : null;
};

const host = document.getElementById("stage")!;
const wings = document.getElementById("wings")!;
const stage = createSceneStage(host, { pair });

interface Prepared {
  readonly name: SceneName;
  readonly container: HTMLElement;
  readonly adapter: SceneAdapter;
}
const adapters = new Map<HTMLElement, SceneAdapter>();

async function preparePicture(): Promise<Prepared> {
  const scene = {
    id: "s-stage-picture",
    status: "ok",
    type: "image",
    title: "Stage picture",
    explanation: "A picture scene",
    fallback: "A picture scene",
    documentId: "d-stage",
    revisionId: "r-stage",
    revisionKind: "publication",
    capabilities: ["show"],
  } as unknown as ReadableScene;
  const picture = {
    id: "stage-picture",
    contentType: "image/svg+xml",
    contentUrl: PICTURE,
  };
  const adapter = createImageAdapter(scene, {
    entry: { alt: "A plain test picture" } as never,
    client: {
      revisionImages: async () => [picture],
      publicationImages: async () => [picture],
    } as never,
  });
  await adapter.load(new AbortController().signal);
  const container = document.createElement("section");
  container.dataset.scene = "img";
  adapters.set(container, adapter);
  return { name: "img", container, adapter };
}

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
    },
    createElement(TooltipProvider, null, children),
  );
const diagramScene = (
  canvasSceneManifest() as unknown as { scenes: ReadableScene[] }
).scenes.find((scene) => scene.id === CANVAS_SCENE_IDS.diagram)!;

async function prepareDiagram(): Promise<Prepared> {
  const adapter = createDiagramAdapter(diagramScene, {
    providers,
    load: async () => ({
      source: diagramSource,
      path: managedPath(CANVAS_SCENE_DOCUMENTS.diagram),
    }),
  });
  await adapter.load(new AbortController().signal);
  const container = document.createElement("section");
  container.dataset.scene = "diagram";
  adapters.set(container, adapter);
  return { name: "diagram", container, adapter };
}

async function prepare(name: SceneName): Promise<Prepared> {
  if (name === "img") return preparePicture();
  if (name === "diagram") return prepareDiagram();
  const id = SCENES[name];
  const slide = slides.get(id)!;
  const scene = {
    id,
    status: "ok",
    type: "slide",
    title: id,
    beats: slide.beats,
    explanation: id,
    fallback: id,
    revisionKind: "publication",
  } as unknown as ReadableScene;
  const adapter = createSlideAdapter(scene, {
    mode: "present",
    showRevisionBanner: false,
    load: async () => ({ slide, template, options }),
  });
  await adapter.load();
  const container = document.createElement("section");
  container.dataset.scene = name;
  adapters.set(container, adapter);
  return { name, container, adapter };
}

// The stage removes the container it leaves; the scene in it goes with it.
new MutationObserver((records) => {
  for (const record of records)
    for (const node of record.removedNodes) {
      const adapter = adapters.get(node as HTMLElement);
      if (!adapter || (node as HTMLElement).isConnected) continue;
      adapters.delete(node as HTMLElement);
      adapter.dispose();
    }
}).observe(host, { childList: true });

let last: Promise<void> = Promise.resolve();
/** Starts a change; returns once its animations exist (the stage's `ready` is synchronous). */
function start(prepared: Prepared, step: Omit<StageStep, "ready"> = {}): void {
  last = stage.go(prepared.container, {
    ...step,
    ready: () => prepared.adapter.render(prepared.container),
  });
}

/** Names an element as the pairing reports it. */
const nameOf = (el: Element) =>
  el.getAttribute("data-id") ??
  roleOf(el) ??
  el.getAttribute("data-block") ??
  el.getAttribute("data-embed") ??
  el.tagName;

async function pairing(fromName: SceneName, toName: SceneName) {
  const a = await prepare(fromName);
  const b = await prepare(toName);
  wings.append(a.container, b.container);
  a.adapter.render(a.container);
  b.adapter.render(b.container);
  const found = pair(a.container, b.container);
  const out = {
    pairs: found.pairs.map(
      ([x, y, rule]) => `${nameOf(x)}>${nameOf(y)}:${rule}`,
    ),
    enter: found.enter.map(nameOf),
    leave: found.leave.map(nameOf),
  };
  for (const p of [a, b]) {
    p.adapter.dispose();
    p.container.remove();
    adapters.delete(p.container);
  }
  return out;
}

Object.assign(window, {
  stageHarness: {
    host,
    stage,
    prepare,
    start,
    pairing,
    resolve: resolveTransition,
    cases,
    /** What the compiler said about the scenes (the test prints it). */
    diagnostics: compiled.diagnostics,
    /** The promise of the last change started. */
    settled: () => last,
  },
});

const first = await prepare("a");
start(first);
await last;
document.documentElement.dataset.harness = "ready";
