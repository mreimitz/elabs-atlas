/**
 * DG-289 test harness: the hosted story page itself (`src/story-player/page/story-page.tsx`:
 * the session core, control strip, keys, scene entrance, tab-only state and the mode slot) with
 * the recording stub adapter (tests/story-player/stub-adapter.ts) on the stage instead of the
 * hosted registry. It exposes the same `window.storyHarness` as the DG-289b chrome harness, so
 * scripts/tests/story-chrome-browser.mjs runs its criteria 8, 9 and 11 against the page
 * (`ATLAS_STORY_HARNESS=page`).
 *
 * The stub's `render` draws the scene's title, its explanation and a text field; the demo scene
 * is a frame scene (an iframe). The manifest is the concept §5 story
 * (tests/fixtures/stories/nav/concept.manifest.json) with three beats on "Business value". The
 * Explore slot draws a hidden probe of the scene it was given, so the slot's context is checked.
 *
 * Query: `theme=light|dark`, `account=<name>` (the signed-in subject), `long=1` (long titles).
 */
import { harnessTheme } from "../../harness-theme";
import "@elabs-ai/components-tokens/styles.css";
import "../../../src/index.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import concept from "../../fixtures/stories/nav/concept.manifest.json";
import {
  clearAccountStorage,
  setStorageAccount,
} from "../../../src/managed/account-storage";
import type { SceneAdapter } from "../../../src/story-player/adapter";
import type {
  ReadableScene,
  StoryManifest,
} from "../../../src/story-player/manifest";
import { StoryPage } from "../../../src/story-player/page/story-page";
import type { StorySession } from "../../../src/story-player/page/story-session";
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

const FRAME_SCENE = "s-demo";
const stub = createStubFactory();

/** The stub adapter, drawing a visible scene; the demo is a frame scene. */
const adapterFor = (scene: ReadableScene): SceneAdapter => {
  const base = stub.adapterFor(scene);
  const frame = scene.id === FRAME_SCENE;
  let host: HTMLElement | null = null;
  return {
    ...base,
    capabilities: frame
      ? { ...base.capabilities, frame: true, beats: false, capture: false }
      : base.capabilities,
    render(c) {
      base.render(c);
      host = c;
      c.classList.add("gap-3", "p-6");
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
      host?.focus();
    },
  };
};

let session: StorySession | null = null;
let slotScene: string | null = null;
const sessionReady = new Promise<StorySession>((done) => {
  createRoot(document.getElementById("root") as HTMLElement).render(
    <StrictMode>
      <StoryPage
        manifest={manifest}
        mode="explore"
        adapters={() => adapterFor}
        hash={location.hash}
        onAdapterError={(key) => console.error(`adapter failed: ${key}`)}
        onSession={(s) => {
          session = s;
          done(s);
        }}
        slots={{
          explore: (context) => {
            slotScene = context.state?.node ?? null;
            return <span hidden data-slot-probe={slotScene ?? ""} />;
          },
        }}
      />
    </StrictMode>,
  );
});

const frames = () =>
  new Promise<void>((done) =>
    requestAnimationFrame(() => requestAnimationFrame(() => done())),
  );

/** The page's session (StrictMode mounts twice: always the live one). */
const live = () => session as StorySession;
const opened = async () => {
  await sessionReady;
  for (;;) {
    if (live().snapshot().state) return;
    await frames();
  }
};
await opened();

Object.assign(window, {
  storyHarness: {
    async idle() {
      await opened();
      await live().idle();
      await frames();
    },
    view() {
      const snap = live().snapshot();
      const state = snap.state!;
      const active = document.activeElement;
      return {
        scene: state.node,
        beat: state.beat,
        stack: state.stack.length,
        history: state.history.length,
        entry: state.entry,
        hash: location.hash,
        map: snap.mapOpen,
        exploreOpen: snap.exploreOpen,
        overviews: snap.overviews,
        notice: state.notice?.message ?? null,
        entrance: snap.entrance,
        restore: state.restore ?? null,
        slot: slotScene,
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
