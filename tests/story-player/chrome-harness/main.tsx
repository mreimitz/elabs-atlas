/**
 * DG-289b test harness: the story control strip (src/story-player/chrome/control-strip.tsx), the
 * chrome's keys (chrome/story-keys.ts), the scene entrance (chrome/scene-transition.ts) and the
 * tab-only state (state-storage.ts) around the real navigation controller and scene runtime, with
 * the recording stub adapter (tests/story-player/stub-adapter.ts) on the stage. Served by the
 * throwaway Vite server of scripts/tests/story-chrome-browser.mjs. No hosted story page exists yet
 * (DG-291 builds it), so this page stands in for it, as the DG-223b slide harness does.
 *
 * The stub's `render` is wrapped to draw the scene's title, its explanation and a text field; the
 * demo scene is a frame scene (an iframe). The manifest is the concept §5 story
 * (tests/fixtures/stories/nav/concept.manifest.json) with three beats on "Business value".
 *
 * Query: `theme=light|dark`, `account=<name>` (the signed-in subject), `long=1` (long titles).
 */
import { harnessTheme } from "../../harness-theme";
import "@elabs-ai/components-tokens/styles.css";
import "../../../src/index.css";
import { StrictMode, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import concept from "../../fixtures/stories/nav/concept.manifest.json";
import {
  clearAccountStorage,
  setStorageAccount,
} from "../../../src/managed/account-storage";
import {
  createSceneRuntime,
  navigate,
  type SceneAdapter,
} from "../../../src/story-player/adapter";
import { ControlStrip } from "../../../src/story-player/chrome/control-strip";
import { playSceneEntrance } from "../../../src/story-player/chrome/scene-transition";
import { storyKeyOperation } from "../../../src/story-player/chrome/story-keys";
import type {
  ReadableScene,
  StoryManifest,
} from "../../../src/story-player/manifest";
import {
  createNavigator,
  type Capture,
  type ExploreChoice,
  type NavState,
  type Operation,
} from "../../../src/story-player/navigation";
import {
  persistStoryState,
  restoreStorySession,
} from "../../../src/story-player/state-storage";
import { createStubFactory } from "../stub-adapter";

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = harnessTheme(params.get("theme"));
setStorageAccount({ tenantId: "tenant-1", id: params.get("account") ?? "a" });

const LONG: Record<string, string> = {
  "s-overview":
    "Platform overview for the regional operations leadership team and their partners",
  "s-arch":
    "Architecture of the governed analytics platform across every regional data centre",
  "s-security":
    "Security detail: identity, encryption at rest and in transit, and audit retention",
};
const manifest = structuredClone(concept) as unknown as StoryManifest;
for (const scene of manifest.scenes as ReadableScene[]) {
  if (scene.id === "s-value")
    Object.assign(scene, { beats: 3, beatIds: ["b0", "b1", "b2"] });
  if (params.get("long") === "1" && LONG[scene.id])
    Object.assign(scene, { title: LONG[scene.id] });
}

const nav = createNavigator(manifest);
const FRAME_SCENE = "s-demo";
const stub = createStubFactory();
// DG-289: as on the product's page, only the mount root is in the HTML. Markup there is styled
// before the stylesheet arrives (it is injected by script) and changes when it does, so the strip's
// header and the stage are made here, after it.
const player = document.getElementById("player") as HTMLElement;
const stripRoot = document.createElement("header");
stripRoot.id = "strip";
const stage = document.createElement("main");
stage.id = "stage";
stage.className = "relative min-h-0 flex-1";
player.append(stripRoot, stage);
const containers = new Map<string, HTMLElement>();
const container = (key: string) => {
  let el = containers.get(key);
  if (!el) {
    el = document.createElement("section");
    el.dataset.storyStage = "";
    el.dataset.scene = key;
    el.tabIndex = -1;
    el.hidden = true;
    el.className =
      "absolute inset-0 flex flex-col gap-3 p-6 outline-none focus-visible:ring-2 focus-visible:ring-ring";
    stage.append(el);
    containers.set(key, el);
  }
  return el;
};

/** The stub adapter, drawing a visible scene; the demo is a frame scene. */
const adapterFor = (scene: ReadableScene): SceneAdapter => {
  const base = stub.adapterFor(scene);
  const frame = scene.id === FRAME_SCENE;
  const el = container(scene.id);
  return {
    ...base,
    capabilities: frame
      ? { ...base.capabilities, frame: true, beats: false, capture: false }
      : base.capabilities,
    render(c) {
      base.render(c);
      const h = document.createElement("h2");
      h.className = "text-title font-semibold";
      h.textContent = scene.title;
      const p = document.createElement("p");
      p.className = "text-body text-muted-foreground";
      p.textContent = scene.explanation ?? "";
      const field = document.createElement("input");
      field.type = "text";
      field.setAttribute("aria-label", "Scene note");
      field.className = "w-64 rounded border border-border bg-background px-2";
      c.append(h, p, field);
      if (frame) {
        const iframe = document.createElement("iframe");
        iframe.title = "Demo";
        iframe.srcdoc =
          '<!doctype html><body><button id="inside">Inside the demo</button></body>';
        iframe.className = "h-40 w-96 border border-border";
        c.append(iframe);
      }
    },
    focus() {
      base.focus();
      el.focus();
    },
  };
};

const runtime = createSceneRuntime({
  manifest,
  adapterFor,
  container,
  onAdapterError: (key) => console.error(`adapter failed: ${key}`),
});

const restored = restoreStorySession(nav, location.hash);
let state: NavState = restored.state ?? (nav.start() as NavState);
let mapOpen = false;
let exploreOpen = false;
let overviews = 0;
let entrance = -1;
let version = 0;
const listeners = new Set<() => void>();
const changed = () => {
  version++;
  listeners.forEach((l) => l());
};

const showActive = () => {
  for (const [key, el] of containers) el.hidden = key !== state.node;
};

let queue: Promise<void> = Promise.resolve();
const step = (operation: (capture: Capture) => NavState) => {
  queue = queue.then(async () => {
    const from = state.node;
    state = await navigate(runtime, nav, state, operation);
    showActive();
    if (state.node !== from) {
      const animation = playSceneEntrance(container(state.node));
      entrance = animation
        ? Number(animation.effect?.getTiming().duration ?? 0)
        : 0;
    }
    persistStoryState(nav, state);
    exploreOpen = false;
    changed();
  });
  return queue;
};

const focusStrip = () =>
  (
    document.querySelector(
      '[data-story-control="continue"]',
    ) as HTMLElement | null
  )?.focus();

function run(operation: Operation, choice?: ExploreChoice) {
  switch (operation.op) {
    case "continue":
      return step((c) => nav.next(state, { capture: c }));
    case "explore":
      return step((c) =>
        nav.explore(state, choice?.edgeId ?? null, { capture: c }),
      );
    case "return":
      return step((c) => nav.return(state, { capture: c }));
    case "back":
      return step(() => nav.back(state));
    case "goto":
      return step((c) =>
        nav.goTo(state, operation.edgeId ?? "", { capture: c }),
      );
    case "continue-main":
      return step((c) => nav.continueMain(state, { capture: c }));
    case "section-entry":
      return step((c) => nav.sectionEntry(state, { capture: c }));
    case "start-main-route":
      return step(() => nav.start() as NavState);
    case "overview":
      overviews++;
      changed();
      return queue;
  }
}

const find = (op: Operation["op"]) =>
  nav.available(state).find((o) => o.op === op);

function toggleMap(open = !mapOpen) {
  mapOpen = open;
  changed();
}

document.addEventListener("keydown", (event) => {
  const adapter = runtime.adapterOf(state.node);
  const op = storyKeyOperation(event, {
    mapOpen,
    stageKeysLocal: Boolean(
      adapter?.capabilities.native || adapter?.capabilities.frame,
    ),
  });
  if (!op) return;
  event.preventDefault();
  switch (op) {
    case "continue":
    case "return":
    case "back": {
      const operation = find(op);
      if (operation) void run(operation);
      break;
    }
    case "explore": {
      const operation = find("explore");
      if (!operation) break;
      if ((operation.choices?.length ?? 0) > 1) {
        exploreOpen = true;
        changed();
      } else void run(operation, operation.choices?.[0]);
      break;
    }
    case "overview":
      overviews++;
      changed();
      break;
    case "map":
      toggleMap(true);
      break;
    case "close-map":
      toggleMap(false);
      break;
    case "leave-frame":
      focusStrip();
      break;
  }
});

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

function Strip() {
  useSyncExternalStore(subscribe, () => version);
  const adapter = runtime.adapterOf(state.node);
  return (
    <ControlStrip
      operations={nav.available(state)}
      sceneTitle={nav.title(state.node)}
      progress={nav.progress(state)}
      frameExit={Boolean(adapter?.capabilities.frame)}
      mapOpen={mapOpen}
      notice={state.notice?.message ?? null}
      exploreOpen={exploreOpen}
      onExploreOpenChange={(open) => {
        exploreOpen = open;
        changed();
      }}
      onOperation={(operation, choice) => void run(operation, choice)}
      onMap={() => toggleMap()}
      onLeaveFrame={focusStrip}
    />
  );
}

createRoot(stripRoot).render(
  <StrictMode>
    <Strip />
  </StrictMode>,
);

await runtime.enter(state, nav.adjacent(state));
showActive();
persistStoryState(nav, state);
changed();

const frames = () =>
  new Promise<void>((done) =>
    requestAnimationFrame(() => requestAnimationFrame(() => done())),
  );

Object.assign(window, {
  storyHarness: {
    async idle() {
      await queue;
      await frames();
    },
    view() {
      const active = document.activeElement;
      return {
        scene: state.node,
        beat: state.beat,
        stack: state.stack.length,
        history: state.history.length,
        entry: state.entry,
        hash: location.hash,
        map: mapOpen,
        exploreOpen,
        overviews,
        notice: state.notice?.message ?? null,
        entrance,
        restore: state.restore ?? null,
        focused:
          active instanceof HTMLElement
            ? (active.dataset.storyControl ??
              active.dataset.scene ??
              active.tagName.toLowerCase())
            : null,
        lifecycle: stub.log.map((c) => `${c.key}:${c.call}`),
      };
    },
    /** What sign-out does to this browser's stored state (`clearAccountStorage`). */
    signOut() {
      setStorageAccount(null);
      clearAccountStorage();
    },
    sessionKeys: () => Object.keys(sessionStorage),
    /** Setup only: a capture the stub hands the controller when the scene is left. */
    setCapture: (key: string, value: unknown) => stub.setCapture(key, value),
  },
});
document.documentElement.dataset.harness = "ready";
