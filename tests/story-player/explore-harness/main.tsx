/**
 * DG-292 Explore harness: mounts Explore with `mountExplore` over the pilot (or the 40-scene
 * stress story) the way the hosted story page's mode slot will. Real DG-290 demo and video
 * adapters draw the demo and video scenes (the demo's site refuses framing; the video has no
 * source); slides, diagrams and illustrations are drawn by a card stand-in over the lifecycle
 * stub, so the browser test can check capture and restore.
 *
 * Query: `theme=dark`, `story=stress`, `long=1`, `account=<id>`, `reduced=1` is the browser's,
 * `picture=1` hands the opening a scene picture (an SVG naming the scene) the way the hosted
 * page hands it the thumbnail service.
 * Hooks: `window.exploreHarness` (`view()`, `idle()`, `revoke()`, `calls(key)`, `capture()`).
 */
import { harnessTheme } from "../../harness-theme";
import "@elabs-ai/components-tokens/styles.css";
import "../../../src/index.css";
import type { SceneAdapter } from "../../../src/story-player/adapter";
import type { ReadableScene } from "../../../src/story-player/manifest";
import { createDemoAdapter } from "../../../src/story-player/adapters/demo";
import { createVideoAdapter } from "../../../src/story-player/adapters/video";
import { setStorageAccount } from "../../../src/managed/account-storage";
import { mountExplore } from "../../../src/story-player/explore/explore";
import type { ExploreStoryInfo } from "../../../src/story-player/explore/explore-model";
import { createStubFactory } from "../stub-adapter";
import {
  pilotEntries,
  pilotInfo,
  pilotManifest,
  revokedPilot,
  stressManifest,
} from "./pilot";

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = harnessTheme(params.get("theme"));
setStorageAccount({ tenantId: "tenant-1", id: params.get("account") ?? "a" });

const stress = params.get("story") === "stress";
const empty = params.get("story") === "empty";
const built = stress
  ? stressManifest(params.get("long") === "1")
  : empty
    ? { manifest: { ...pilotManifest(), routes: [] }, info: pilotInfo }
    : { manifest: pilotManifest(), info: pilotInfo };
const info: ExploreStoryInfo = built.info;
let revoked = false;

const stubs = createStubFactory({
  capabilities: { beats: false, native: false, frame: false, media: false },
});

/** The card stand-in: the stub's lifecycle, plus the scene's title drawn in the stage. */
function card(scene: ReadableScene): SceneAdapter {
  const stub = stubs.adapterFor(scene);
  return {
    ...stub,
    render(container) {
      void stub.render(container);
      container.replaceChildren();
      const box = document.createElement("div");
      box.className =
        "grid size-full place-items-center bg-card p-6 text-center text-card-foreground";
      const kind = document.createElement("p");
      kind.className = "text-meta text-muted-foreground";
      kind.textContent = scene.type;
      const heading = document.createElement("p");
      heading.className = "text-title break-words";
      heading.textContent = scene.title;
      const inner = document.createElement("div");
      inner.append(kind, heading);
      box.append(inner);
      container.append(box);
    },
    accessibleDescription: () => `${scene.type}: ${scene.title}`,
  };
}

const unframeable = async (url: string) => ({
  status: "ready" as const,
  info: {
    url,
    domain: new URL(url).hostname,
    title: "Partner portal",
    description: null,
    image: null,
    siteName: null,
    frameable: false,
  },
});

// Shell open (study 8): from mount to the first frame that shows the opening or the scene.
const mountedAt = performance.now();
let shellMs: number | null = null;
const shown = () => {
  if (
    document.querySelector(
      "[data-slot='explore-opening'], [data-slot='explore-scene']",
    )
  )
    shellMs = performance.now() - mountedAt;
  else requestAnimationFrame(shown);
};
requestAnimationFrame(shown);

const mounted = mountExplore(document.getElementById("explore")!, {
  manifest: built.manifest,
  info,
  studioHref: "/studio/pilot",
  adapterFor(scene, signals) {
    const entry = (stress ? {} : (pilotEntries[scene.id] ?? {})) as never;
    if (scene.type === "demo")
      return createDemoAdapter(scene, {
        entry,
        signals,
        linkInfo: unframeable,
      });
    if (scene.type === "video")
      return createVideoAdapter(scene, { entry, authorNotes: false });
    return card(scene);
  },
  refetchManifest: async () => (revoked ? revokedPilot() : pilotManifest()),
  ...(params.get("picture") === "1"
    ? {
        picture: (key: string, width: number) => (
          <img
            data-harness-picture={key}
            alt=""
            src={`data:image/svg+xml,${encodeURIComponent(
              `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${Math.round((width * 9) / 16)}"><rect width="100%" height="100%" fill="#2f6f4f"/><text x="16" y="40" font-size="24" fill="#fff">${key}</text></svg>`,
            )}`}
          />
        ),
      }
    : {}),
});
const session = mounted.session;

const frames = () =>
  new Promise<void>((done) =>
    requestAnimationFrame(() => requestAnimationFrame(() => done())),
  );

Object.assign(window, {
  exploreHarness: {
    async idle() {
      await session.idle();
      await frames();
    },
    shellMs: () => shellMs,
    view() {
      const snap = session.snapshot();
      const active = document.activeElement as HTMLElement | null;
      return {
        view: snap.view,
        scene: snap.state?.node ?? null,
        route: snap.state?.route ?? null,
        stack: snap.state?.stack.length ?? 0,
        history: snap.state?.history.length ?? 0,
        entry: snap.state?.entry ?? null,
        hash: location.hash,
        map: snap.mapOpen,
        viewer: snap.viewerOpen,
        spoken: snap.spoken,
        visited: [...snap.visited],
        lastStepMs: snap.lastStepMs,
        focused: active
          ? (active.dataset.storyControl ??
            active.dataset.explore ??
            active.dataset.mapGo ??
            active.tagName.toLowerCase())
          : null,
      };
    },
    /** Revokes `s-arch` and runs the recheck the session does at its interval. */
    async revoke() {
      revoked = true;
      await session.applyManifest(revokedPilot());
      await frames();
    },
    setCapture: (key: string, value: unknown) => stubs.setCapture(key, value),
    calls: (key: string) => stubs.callsOf(key),
    manifestHasNotes: () =>
      session.snapshot().manifest.scenes.some((s) => "notes" in s),
  },
});
document.documentElement.dataset.harness = "ready";
