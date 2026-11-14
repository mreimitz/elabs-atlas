/**
 * DG-223b test harness: the slide scene adapter hosted by the real DG-289 navigation controller
 * and scene runtime, over the slide-only pilot manifest (tests/fixtures/story-player/slide-scene.mjs),
 * on a page served by the throwaway Vite server of scripts/tests/story-slide-browser.mjs. It loads
 * the app's stylesheet (`src/index.css`), so the banner draws as it does in Atlas.
 *
 * The page stands in for the story chrome (DG-290), and only for its keyboard: one document
 * listener maps keys with the controller's own `operationForKey` (the stage owns focus, or the
 * map while it is open) and runs the operation through `navigate`. It draws no control. The map
 * is a flag here (`data-map`), its UI is DG-292's.
 *
 * Query: `theme=light|dark`, `draft=1` (every scene a draft), `mode=present|render`.
 */
// The design tokens first, so the app stylesheet's themes win over their `:root` defaults (the
// design system's own import of the tokens would otherwise land after `src/index.css`).
import { harnessTheme } from "../../harness-theme";
import "@elabs-ai/components-tokens/styles.css";
import "../../../src/index.css";
const pilot = packCheckData("presentation-contract/pilot-tree.json");
import { fixtureEmbed } from "../../fixtures/story-player/til-layers-embed.mjs";
import { pilotSlideManifest } from "../../fixtures/story-player/slide-scene.mjs";
import { parseTemplate } from "../../../server/managed/story-template.mjs";
import type { PresentationTreeNode } from "../../../server/managed/story-compile.mjs";
import {
  iconFileUrl,
  templatePreviewResolve,
} from "../../../src/managed/template-preview-model";
import {
  createSceneRuntime,
  navigate,
  type SceneRuntime,
} from "../../../src/story-player/adapter";
import type { StoryManifest } from "../../../src/story-player/manifest";
import {
  createNavigator,
  operationForKey,
  type Capture,
  type NavState,
} from "../../../src/story-player/navigation";
import { deckSlides } from "../../../src/story-player/slide/slide-deck";
import { slideTitle } from "../../../src/story-player/slide/slide-view";
import {
  createSlideAdapter,
  type SlideSceneAdapter,
} from "../../../src/story-player/slide/slide-adapter";
import type { SlideStageMode } from "../../../src/story-player/slide/slide-view";
import { packStarterText, packCheckData } from "../../pack-content";

const manifestText = packStarterText("corporate.story-template.yaml");

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = harnessTheme(params.get("theme"));
const mode: SlideStageMode =
  params.get("mode") === "render" ? "render" : "present";

const parsed = parseTemplate(manifestText);
if (!parsed.manifest) throw new Error(JSON.stringify(parsed.diagnostics));
const template = parsed.manifest;
const tree = (pilot as { tree: PresentationTreeNode }).tree;
const deck = deckSlides(tree, template);
const byId = new Map(deck.map((d) => [d.id, d]));

/** Every icon the pilot names, read once from its catalog file. */
async function loadIcons(): Promise<Map<string, string>> {
  const refs = new Set<string>();
  for (const m of JSON.stringify(tree).matchAll(/"icon":"([^"]+)"/g))
    if (m[1]) refs.add(m[1]);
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
const options = {
  resolve: templatePreviewResolve,
  icon: (ref: string) => icons.get(ref) ?? null,
  embed: fixtureEmbed,
};

const manifest = pilotSlideManifest(
  deck.map((d) => ({ id: d.id, title: slideTitle(d.slide), beats: d.beats })),
  { draft: params.get("draft") === "1" ? true : [] },
) as StoryManifest;

const story = document.getElementById("story")!;
story.setAttribute("aria-label", manifest.title);
const containers = new Map<string, HTMLElement>();
const container = (key: string) => {
  let el = containers.get(key);
  if (!el) {
    el = document.createElement("section");
    el.dataset.scene = key;
    el.hidden = true;
    story.append(el);
    containers.set(key, el);
  }
  return el;
};

const loadErrors: string[] = [];
const runtime: SceneRuntime = createSceneRuntime({
  manifest,
  container,
  onAdapterError: (key) => loadErrors.push(key),
  adapterFor: (scene) =>
    createSlideAdapter(scene, {
      mode,
      async load(entry) {
        const slide = byId.get(entry.id);
        if (!slide) throw new Error(`no slide ${entry.id}`);
        return { slide, template, options };
      },
    }),
});
const nav = createNavigator(manifest);
let state: NavState = nav.start()!;
let mapOpen = false;
const keys: string[] = [];

/**
 * Shows only one scene's container. The runtime focuses the scene inside `enter`, and a hidden
 * element takes no focus, so the chrome reveals the scene it is about to enter first: the
 * operation is pure, so its preview names the scene `navigate` will enter. Contract point for
 * DG-290: its chrome must do the same (or the runtime gains a reveal hook before `focus`).
 */
const reveal = (node: string) => {
  container(node);
  for (const [key, el] of containers) el.hidden = key !== node;
};
const showActive = () => {
  reveal(runtime.active() ?? state.node);
  document.documentElement.dataset.scene = state.node;
  document.documentElement.dataset.beat = String(state.beat);
  document.documentElement.dataset.map = mapOpen ? "open" : "closed";
};

const errors: string[] = [];
let queue = Promise.resolve();
const step = (operation: (capture: Capture) => NavState) => {
  queue = queue.then(async () => {
    try {
      reveal(operation(undefined).node);
      state = await navigate(runtime, nav, state, operation);
    } catch (error) {
      errors.push(String(error));
    }
    showActive();
  });
  return queue;
};

reveal(state.node);
await runtime.enter(state, nav.adjacent(state));
showActive();

document.addEventListener("keydown", (event) => {
  const op = operationForKey(event, mapOpen ? "map" : "stage");
  keys.push(`${event.key}:${op ?? "none"}`);
  if (!op) return;
  event.preventDefault();
  switch (op) {
    case "continue":
      void step((c) => nav.next(state, { capture: c }));
      break;
    case "explore":
      void step((c) => nav.explore(state, null, { capture: c }));
      break;
    case "return":
      void step((c) => nav.return(state, { capture: c }));
      break;
    case "back":
      void step(() => nav.back(state));
      break;
    case "map":
      mapOpen = true;
      showActive();
      break;
    case "close-map":
      mapOpen = false;
      showActive();
      runtime.adapterOf(state.node)?.focus();
      break;
    default:
      break;
  }
});

const frames = () =>
  new Promise<void>((done) =>
    requestAnimationFrame(() => requestAnimationFrame(() => done())),
  );

Object.assign(window, {
  storyHarness: {
    /** Resolves once every queued operation has run and the stage has drawn. */
    async idle() {
      await queue;
      await frames();
    },
    /** The controller's state, the drawn slide and the focused element. */
    view() {
      const key = runtime.active();
      const adapter = key
        ? (runtime.adapterOf(key) as SlideSceneAdapter | null)
        : null;
      const host = key
        ? container(key).querySelector('[aria-roledescription="slide"]')
        : null;
      return {
        scene: state.node,
        beat: state.beat,
        stack: state.stack.length,
        map: mapOpen,
        adapterBeat: adapter?.beat() ?? null,
        drawn: host?.getAttribute("data-slide-id") ?? null,
        drawnBeat: Number(host?.getAttribute("data-beat")),
        focused: document.activeElement === host,
        keys: [...keys],
        errors: [...errors],
        loadErrors: [...loadErrors],
      };
    },
    /** Runs the controller's Continue until `scene` is at `beat` (setup, not a key). */
    async goTo(scene: string, beat: number) {
      await step((c) => nav.jump(state, scene, { capture: c }));
      while (state.beat < beat)
        await step((c) => nav.next(state, { capture: c }));
      await frames();
    },
  },
});
document.documentElement.dataset.harness = "ready";
