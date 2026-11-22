/**
 * DG-364 player chrome harness: the reader (`mountExplore`) over the pilot story with the
 * player's entry points wired as the hosted story page wires them: a Draft badge, Play with
 * (presenter view, rehearse) and Edit (E). Each entry point records what it was asked for in
 * `playerHarness.calls()` instead of leaving the page.
 *
 * Used by scripts/tests/story-player-chrome-browser.mjs.
 */
import { harnessTheme } from "../../harness-theme";
import "@elabs-ai/components-tokens/styles.css";
import "../../../src/index.css";
import type { SceneAdapter } from "../../../src/story-player/adapter";
import type { ReadableScene } from "../../../src/story-player/manifest";
import { setStorageAccount } from "../../../src/managed/account-storage";
import { mountExplore } from "../../../src/story-player/explore/explore";
import { createStubFactory } from "../stub-adapter";
import { pilotInfo, pilotManifest } from "../explore-harness/pilot";

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = harnessTheme(params.get("theme"));
setStorageAccount({ tenantId: "tenant-1", id: "a" });

const stubs = createStubFactory({
  capabilities: { beats: false, native: false, frame: false, media: false },
});

/** A card with the scene's title, as the explore harness draws one. */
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
      const heading = document.createElement("p");
      heading.className = "text-title break-words";
      heading.textContent = scene.title;
      box.append(heading);
      container.append(box);
    },
    accessibleDescription: () => `${scene.type}: ${scene.title}`,
  };
}

const calls: string[] = [];
const mounted = mountExplore(document.getElementById("explore")!, {
  manifest: pilotManifest(),
  info: pilotInfo,
  studioHref: "/studio/pilot",
  adapterFor: (scene) => card(scene),
  draft: params.get("draft") !== "0",
  onPlayWith: (mode, routeId) => calls.push(`play:${mode}:${routeId ?? ""}`),
  onEditScene: (key) => calls.push(`edit:${key}`),
});

const frames = () =>
  new Promise<void>((done) =>
    requestAnimationFrame(() => requestAnimationFrame(() => done())),
  );

Object.assign(window, {
  playerHarness: {
    async idle() {
      await mounted.session.idle();
      await frames();
    },
    calls: () => [...calls],
    view: () => mounted.session.snapshot().view,
  },
});
document.documentElement.dataset.harness = "ready";
