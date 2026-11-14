/**
 * DG-290a test harness: the diagram and illustration scene adapters hosted by the real DG-289
 * navigation controller and scene runtime, over tests/fixtures/story-player/canvas-scenes.mjs,
 * on a page served by the throwaway Vite server of scripts/tests/story-canvas-browser.mjs. It
 * loads the app's stylesheet, so the pane draws as it does in Atlas.
 *
 * The page stands in for the story chrome: a control strip (Back, Return, Explore, Continue)
 * with the beat caption (step title, text and the callout texts by letter; a counter on a
 * phone), one keyboard listener that maps keys with the controller's `operationForKey` (focus
 * inside the drawing is the canvas, a local owner: the canvas keeps its keys), and the URL hash
 * from `nav.hashFor` (a `#story/` hash typed into the address bar is a deep link). The
 * controller owns Next, Previous and Return; beats move the walkthrough through the adapter. A
 * beat chosen inside the drawing (a story marker) reaches the chrome through the adapter's
 * `signals.beat`. A scene that may not be shown is the runtime's default placeholder card.
 *
 * Query: `theme=light|dark`; `route=placeholder-after-diagram` puts the restricted placeholder
 * between the diagram and the illustration (the fixture's `placeholderAfterDiagram`); `hold=1` keeps every scene in its loading state until
 * `storyHarness.release()`; `compat=pane|present` instead mounts the shipped pane with the
 * scene prop off (the diagram's own route, its story bar, `&step`, DG-18 present mode).
 */
// The design tokens first, so the app stylesheet's themes win over their `:root` defaults.
import "../../harness-theme";
import "@elabs-ai/components-tokens/styles.css";
import "../../../src/index.css";
import { createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { ThemeProvider } from "@elabs-ai/components-tokens";
import { Button, TooltipProvider } from "@elabs-ai/components-ui";
import diagramSource from "../../fixtures/stories/scene-walkthrough.yaml?raw";
import illustrationSource from "../../fixtures/story-player/scene-illustration.yaml?raw";
import {
  CANVAS_SCENE_DOCUMENTS,
  CANVAS_SCENE_SOURCES,
  canvasSceneManifest,
} from "../../fixtures/story-player/canvas-scenes.mjs";
import {
  appThemes as packThemes,
  schemeAttributes,
} from "../../../src/themes/app-theme";
import { registerIconPacks } from "../../../src/icons/register-packs";
import { setManagedRoutes } from "../../../src/routes/use-hash";
import { managedPath } from "../../../src/state/managed-path";
import { diagramActions } from "../../../src/state/diagram-store";
import { storyActions, storyStore } from "../../../src/story/story-store";
import { lensStore } from "../../../src/shell/lens-store";
import { StoryMarkdown } from "../../../src/story/story-markdown";
import { CanvasPane } from "../../../src/panes/canvas-pane";
import {
  createSceneRuntime,
  navigate,
  type AdapterScene,
  type SceneRuntime,
} from "../../../src/story-player/adapter";
import type {
  ReadableScene,
  StoryManifest,
} from "../../../src/story-player/manifest";
import {
  createNavigator,
  operationForKey,
  type Capture,
  type NavState,
} from "../../../src/story-player/navigation";
import {
  isCanvasSceneAdapter,
  type CanvasSceneAdapter,
} from "../../../src/story-player/adapters/canvas-scene";
import { createDiagramAdapter } from "../../../src/story-player/adapters/diagram";
import { createIllustrationAdapter } from "../../../src/story-player/adapters/illustration";

const params = new URLSearchParams(location.search);
const scheme = params.get("theme") === "dark" ? "dark" : "light";
const themeName = schemeAttributes(scheme)["data-theme"];
for (const [name, value] of Object.entries(schemeAttributes(scheme)))
  document.documentElement.setAttribute(name, value);
setManagedRoutes(true);
registerIconPacks();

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

const SOURCES = {
  diagram: {
    source: diagramSource,
    path: managedPath(CANVAS_SCENE_DOCUMENTS.diagram),
  },
  illustration: {
    source: illustrationSource,
    path: managedPath(CANVAS_SCENE_DOCUMENTS.illustration),
  },
};

const frames = () =>
  new Promise<void>((done) =>
    requestAnimationFrame(() => requestAnimationFrame(() => done())),
  );

const compat = params.get("compat");
if (compat) mountCompat(compat === "present");
else await mountStory();
document.documentElement.dataset.harness = "ready";

/** The scene prop off: the shipped pane exactly as the diagram's own route mounts it. */
function mountCompat(presenting: boolean) {
  const doc =
    params.get("doc") === "illustration"
      ? SOURCES.illustration
      : SOURCES.diagram;
  diagramActions.load(doc.source, doc.path);
  const stage = document.getElementById("stage")!;
  createRoot(stage).render(
    providers(
      createElement(CanvasPane, presenting ? { presenting: true } : {}),
    ),
  );
  Object.assign(window, {
    storyHarness: {
      idle: frames,
      compat: () => ({
        index: storyStore.get().index,
        steps: storyStore.get().story.steps.length,
        hash: location.hash,
        storyBar: Boolean(document.querySelector('[data-slot="story-bar"]')),
        presentation: Boolean(
          document.querySelector('[data-slot="presentation-controls"]'),
        ),
        scene: Boolean(document.querySelector("[data-story-scene]")),
        lens: { ...lensStore.get() },
      }),
      go: (index: number) => storyActions.go(index),
      /** What the frame check reads: the step's lit nodes and parts. */
      view: () => {
        const { index, story } = storyStore.get();
        const step = index === null ? undefined : story.steps[index];
        return {
          walkIndex: index,
          lit: step?.nodeIds ?? [],
          litParts: step?.parts ?? {},
        };
      },
    },
  });
}

async function mountStory() {
  const manifest = canvasSceneManifest({
    placeholderAfterDiagram:
      params.get("route") === "placeholder-after-diagram",
  }) as unknown as StoryManifest;
  let releaseHold: () => void = () => {};
  const hold =
    params.get("hold") === "1"
      ? new Promise<void>((done) => (releaseHold = done))
      : undefined;

  const stage = document.getElementById("stage")!;
  stage.setAttribute("aria-label", manifest.title);
  const containers = new Map<string, HTMLElement>();
  const container = (key: string) => {
    let el = containers.get(key);
    if (!el) {
      el = document.createElement("section");
      el.dataset.scene = key;
      el.hidden = true;
      stage.append(el);
      containers.set(key, el);
    }
    return el;
  };

  /** The scene tells the chrome of a beat chosen inside the pane (a story marker): DG-291's call. */
  const sceneBeat = (key: string, beat: number) => {
    if (busy || runtime.active() !== key || state.node !== key) return;
    if (beat === state.beat) return;
    state = { ...state, beat };
    document.documentElement.dataset.beat = String(state.beat);
    writeHash();
  };
  const optionsFor = (scene: ReadableScene) => ({
    providers,
    ...(hold ? { ready: hold } : {}),
    signals: { beat: (beat: number) => sceneBeat(scene.id, beat) },
    async load(scene: AdapterScene) {
      const which =
        CANVAS_SCENE_SOURCES[scene.id as keyof typeof CANVAS_SCENE_SOURCES];
      if (!which) throw new Error(`no drawing for ${scene.id}`);
      return SOURCES[which as keyof typeof SOURCES];
    },
  });
  const loadErrors: string[] = [];
  const runtime: SceneRuntime = createSceneRuntime({
    manifest,
    container,
    onAdapterError: (key) => loadErrors.push(key),
    adapterFor: (scene) =>
      scene.type === "illustration"
        ? createIllustrationAdapter(scene, optionsFor(scene))
        : createDiagramAdapter(scene, optionsFor(scene)),
  });
  const nav = createNavigator(manifest);
  const linked = location.hash.startsWith("#story/")
    ? nav.enterDeepLink(location.hash)
    : null;
  let state: NavState = linked ?? nav.start()!;
  const keys: string[] = [];
  const errors: string[] = [];
  const hashes: string[] = [];
  let written = "";

  const canvasAdapter = (): CanvasSceneAdapter | null => {
    const key = runtime.active();
    const adapter = key ? runtime.adapterOf(key) : null;
    return isCanvasSceneAdapter(adapter) ? adapter : null;
  };

  const chrome = createRoot(document.getElementById("chrome")!);
  let unsubscribe: (() => void) | null = null;
  let subscribed: CanvasSceneAdapter | null = null;

  const writeHash = () => {
    written = nav.hashFor(state);
    if (location.hash !== written) history.replaceState(null, "", written);
  };

  let busy = 0;
  /** The scene changed what it shows (its caption): draw the chrome again. */
  const followScene = () => drawChrome();

  const drawChrome = () => {
    const adapter = canvasAdapter();
    if (adapter !== subscribed) {
      unsubscribe?.();
      subscribed = adapter;
      unsubscribe = adapter?.subscribe(() => followScene()) ?? null;
    }
    const caption = adapter?.caption() ?? null;
    const ops = new Set<string>(nav.available(state).map((o) => o.op));
    const button = (label: string, op: string, run: () => void) =>
      createElement(
        Button,
        {
          key: op,
          variant: op === "continue" ? "default" : "outline",
          size: "sm",
          disabled: !ops.has(op),
          "data-op": op,
          onClick: run,
        },
        label,
      );
    // Not flushed: a scene notifies from inside the pane's own effects.
    chrome.render(
      providers(
        createElement(
          "nav",
          {
            "aria-label": "Story controls",
            "data-slot": "harness-controls",
            className:
              "flex flex-wrap items-start gap-3 border-t border-border bg-background px-4 py-3 text-foreground",
          },
          createElement(
            "div",
            {
              "data-slot": "harness-caption",
              "aria-live": "polite",
              className: "min-w-0 flex-1",
            },
            caption
              ? [
                  createElement(
                    "p",
                    {
                      key: "counter",
                      "data-slot": "harness-counter",
                      className: "text-meta text-muted-foreground",
                    },
                    caption.label,
                  ),
                  createElement(
                    "div",
                    {
                      key: "detail",
                      "data-slot": "harness-caption-detail",
                    },
                    createElement(
                      "p",
                      {
                        "data-slot": "harness-step-title",
                        className: "font-medium text-balance",
                      },
                      caption.title,
                    ),
                    caption.text
                      ? createElement(StoryMarkdown, {
                          text: caption.text,
                          className: "text-body",
                        })
                      : null,
                    caption.callouts.length
                      ? createElement(
                          "ol",
                          {
                            "data-slot": "harness-callouts",
                            className: "mt-1 text-body",
                          },
                          caption.callouts.map((c) =>
                            createElement(
                              "li",
                              { key: c.letter, "data-letter": c.letter },
                              createElement(
                                "span",
                                { className: "font-medium" },
                                `${c.letter} `,
                              ),
                              c.text,
                            ),
                          ),
                        )
                      : null,
                  ),
                ]
              : createElement(
                  "p",
                  { className: "text-meta text-muted-foreground" },
                  nav.title(state.node),
                ),
          ),
          createElement(
            "div",
            { className: "flex shrink-0 gap-2" },
            button("Back", "back", () => void step(() => nav.back(state))),
            button(
              "Return",
              "return",
              () => void step((c) => nav.return(state, { capture: c })),
            ),
            button(
              "Explore",
              "explore",
              () => void step((c) => nav.explore(state, null, { capture: c })),
            ),
            button(
              "Continue",
              "continue",
              () => void step((c) => nav.next(state, { capture: c })),
            ),
          ),
        ),
      ),
    );
  };

  /**
   * Shows only one scene's container. The runtime focuses the scene inside `enter`, and a hidden
   * element takes no focus, so the chrome reveals the scene it is about to enter first.
   */
  const reveal = (node: string) => {
    container(node);
    for (const [key, el] of containers) el.hidden = key !== node;
  };
  const showActive = () => {
    reveal(runtime.active() ?? state.node);
    document.documentElement.dataset.scene = state.node;
    document.documentElement.dataset.beat = String(state.beat);
    writeHash();
    drawChrome();
  };

  let queue = Promise.resolve();
  const run = (job: () => Promise<void>) => {
    queue = queue.then(async () => {
      busy++;
      try {
        await job();
      } catch (error) {
        errors.push(String(error));
      } finally {
        busy--;
      }
      showActive();
    });
    return queue;
  };
  const step = (operation: (capture: Capture) => NavState) =>
    run(async () => {
      reveal(operation(undefined).node);
      state = await navigate(runtime, nav, state, operation);
    });

  /** A `#story/` hash the chrome did not write: a deep link (no capture, so no camera). */
  addEventListener("hashchange", () => {
    hashes.push(location.hash);
    if (location.hash === written || !location.hash.startsWith("#story/"))
      return;
    const hash = location.hash;
    void run(async () => {
      const target = nav.enterDeepLink(hash);
      if (!target) return;
      runtime.leave();
      reveal(target.node);
      state = target;
      await runtime.enter(state, nav.adjacent(state));
    });
  });

  reveal(state.node);
  await runtime.enter(state, nav.adjacent(state));
  showActive();

  /** Focus inside the drawing belongs to the canvas, a local owner. */
  const owner = () =>
    document.activeElement?.closest(".react-flow") ? "canvas" : "stage";
  document.addEventListener("keydown", (event) => {
    const op = operationForKey(event, owner());
    keys.push(`${event.key}:${op ?? "none"}`);
    if (!op) return;
    event.preventDefault();
    if (op === "continue") void step((c) => nav.next(state, { capture: c }));
    else if (op === "explore")
      void step((c) => nav.explore(state, null, { capture: c }));
    else if (op === "return")
      void step((c) => nav.return(state, { capture: c }));
    else if (op === "back") void step(() => nav.back(state));
  });

  Object.assign(window, {
    storyHarness: {
      /** Resolves once every queued operation has run and the stage has drawn. */
      async idle() {
        await queue;
        await frames();
      },
      release() {
        releaseHold();
      },
      /** The controller's state, the drawn scene, its beat, camera and walkthrough. */
      view() {
        const key = runtime.active();
        const adapter = canvasAdapter();
        const capture = adapter?.capture() as
          | { viewport: { x: number; y: number; zoom: number } | null }
          | undefined;
        const host = key
          ? container(key).querySelector<HTMLElement>(
              '[data-slot="canvas-scene"]',
            )
          : null;
        const walk = storyStore.get();
        return {
          scene: state.node,
          beat: state.beat,
          stack: state.stack.length,
          active: key,
          mounted: runtime.mounted(),
          adapterBeat: adapter?.beat() ?? null,
          beatIds: adapter?.beatIds() ?? [],
          caption: adapter?.caption() ?? null,
          sceneState: adapter?.state() ?? null,
          viewport: capture?.viewport ?? null,
          walkIndex: walk.index,
          /** The nodes the current step lights (the camera frames them). */
          lit:
            walk.index === null
              ? []
              : (walk.story.steps[walk.index]?.nodeIds ?? []),
          /** The step's `<element>.<part>` targets (an illustration step frames these parts). */
          litParts:
            walk.index === null
              ? {}
              : (walk.story.steps[walk.index]?.parts ?? {}),
          walkCamera: walk.camera,
          walkPath: walk.path,
          focused: Boolean(host && document.activeElement === host),
          focusOwner: owner(),
          hash: location.hash,
          hashes: [...hashes],
          keys: [...keys],
          errors: [...errors],
          loadErrors: [...loadErrors],
          lens: { ...lensStore.get() },
        };
      },
      /** Runs the controller from the start of `scene` to `beat` (setup, not a key). */
      async goTo(scene: string, beat: number) {
        await step((c) => nav.jump(state, scene, { capture: c }));
        while (state.beat < beat)
          await step((c) => nav.next(state, { capture: c }));
        await frames();
      },
    },
  });
}
