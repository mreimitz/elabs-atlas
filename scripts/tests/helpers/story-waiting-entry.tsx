/** Two-window waiting-screen regression over the real shared slide renderer. */
import "@elabs-ai/components-tokens/styles.css";
import "../../../src/index.css";
import { createRoot } from "react-dom/client";
import { TooltipProvider } from "@elabs-ai/components-ui";
// The `corporate` story design of the pack whose starters ship one (the neutral pack ships none).
const templateText = Object.values(
  import.meta.glob<string>(
    "../../../pack/*/workspace/templates/corporate.story-template.yaml",
    { query: "?raw", import: "default", eager: true },
  ),
)[0];
if (templateText === undefined)
  throw new Error("No pack ships a corporate story design");
import { pilotSlideManifest } from "../../../tests/fixtures/story-player/slide-scene.mjs";
import { parseTemplate } from "../../../server/managed/story-template.mjs";
import { deckSlides } from "../../../src/story-player/slide/slide-deck";
import { createSlideAdapter } from "../../../src/story-player/slide/slide-adapter";
import { createPresenterSession } from "../../../src/story-player/present/presenter-session";
import { PresenterView } from "../../../src/story-player/present/presenter-view";
import { mountAudienceWindow } from "../../../src/story-player/present/audience-window";
import { setStorageAccount } from "../../../src/managed/account-storage";
import { schemeAttributes } from "../../../src/themes/app-theme";
import type {
  ReadableScene,
  StoryManifest,
} from "../../../src/story-player/manifest";

// The pilot deck's tree is a fixture of the pack that ships it (the neutral pack ships none).
interface PilotSlide {
  regions: { nodes: { segments?: { text: string }[] }[] }[];
}
const pilot = Object.values(
  import.meta.glob<{ tree: { slides: PilotSlide[] } }>(
    "../../../pack/*/checks/fixtures/presentation-contract/pilot-tree.json",
    { import: "default", eager: true },
  ),
)[0];
if (pilot === undefined) throw new Error("No pack ships the pilot deck tree");
const params = new URLSearchParams(location.search);
const sessionId = params.get("session");
if (!sessionId)
  throw new Error("Waiting harness requires an explicit presentation session");
for (const [name, value] of Object.entries(
  schemeAttributes(params.get("theme") === "dark" ? "dark" : "light"),
))
  document.documentElement.setAttribute(name, value);
setStorageAccount({ tenantId: "waiting-test", id: "waiting-test" });
const { manifest: template } = parseTemplate(templateText);
if (!template) throw new Error("No template");
const deck = deckSlides(structuredClone(pilot.tree), template);
const manifest = {
  ...pilotSlideManifest(
    deck.map((slide) => ({ id: slide.id, beats: slide.beats })),
  ),
  waitingScreen: {
    origin: params.has("override") ? "story" : "default",
    template: {
      name: "corporate",
      version: "1.0.0",
      publicationId: "waiting-pinned",
      pinned: true,
    },
  },
} as StoryManifest;
const adapterFor = (scene: ReadableScene) =>
  createSlideAdapter(scene, {
    showRevisionBanner: false,
    load: async () => ({
      template,
      slide: deck.find((slide) => slide.id === scene.id)!,
    }),
  });
let refused = false;
let release: (() => void) | undefined;
let released = 0;
let loaded = 0;
const readWaitingScreen = async (source: StoryManifest) => {
  loaded++;
  if (params.has("hold"))
    await new Promise<void>((resolve) => {
      release = resolve;
    });
  if (refused || params.has("fail"))
    throw new Error("Waiting source unavailable");
  const tree = structuredClone(pilot.tree);
  const first = tree.slides[0];
  if (!first) return null;
  const title = first.regions[0]?.nodes[0];
  if (title && "segments" in title)
    title.segments = [
      {
        text:
          source.waitingScreen?.origin === "story"
            ? "Story-specific waiting screen"
            : "Shared waiting screen",
      },
    ];
  return {
    template,
    slide: { ...deckSlides(tree, template)[0]!, number: null },
    options: {
      resolve: () =>
        params.has("missing-artwork")
          ? "/__missing-wait-art.svg"
          : "/__wait-art.svg",
    },
    release: () => {
      released++;
    },
  };
};
const root = document.getElementById("root")!;
if (params.get("view") === "presenter") {
  const session = createPresenterSession({
    sessionId,
    manifest,
    adapterFor,
    persist: false,
  });
  createRoot(root).render(
    <TooltipProvider>
      <PresenterView session={session} />
    </TooltipProvider>,
  );
  await session.start();
  Object.assign(window, {
    waitingHarness: {
      toggle: () => session.toggleBlank(),
      next: () => session.continue(),
      show: (key: string) => session.show(key),
      snapshot: session.snapshot,
      idle: session.idle,
    },
  });
} else {
  const view = mountAudienceWindow(root, {
    storyId: manifest.story,
    sessionId,
    manifest,
    adapterFor,
    readWaitingScreen,
    refetch: async () => manifest,
  });
  Object.assign(window, {
    waitingHarness: {
      snapshot: view.follower.snapshot,
      idle: view.follower.idle,
      refuse: () => {
        refused = true;
      },
      release: () => {
        release?.();
      },
      counts: () => ({ loaded, released }),
    },
  });
}
document.documentElement.dataset.waitingReady = "";
