/** Browser regression harness: real slide adapter, presenter and audience channel. */
import "@elabs-ai/components-tokens/styles.css";
import "../../../src/index.css";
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
import { mountAudienceWindow } from "../../../src/story-player/present/audience-window";
import { setStorageAccount } from "../../../src/managed/account-storage";
import { schemeAttributes } from "../../../src/themes/app-theme";
import { STAGE_TRANSITIONS } from "../../../src/spec/story-stage.mjs";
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
for (const [name, value] of Object.entries(
  schemeAttributes(params.get("theme") === "dark" ? "dark" : "light"),
))
  document.documentElement.setAttribute(name, value);
setStorageAccount({ tenantId: "stage-test", id: "stage-test" });
const { manifest: template } = parseTemplate(templateText);
if (!template) throw new Error("No template");
if (params.has("custom"))
  Object.assign(template.tokens as object, {
    "surface-dark-deep": "#123456",
    accent: "#456789",
  });
const background = params.get("background");
const transition =
  STAGE_TRANSITIONS.find((value) => value === params.get("transition")) ??
  "fade";
if (background || params.has("transition")) {
  template.stage = {
    transition,
    background:
      background === "gradient"
        ? {
            kind: "gradient",
            from: "surface-dark-deep",
            to: "accent",
            angle: 135,
          }
        : background === "image" || background === "missing-image"
          ? {
              kind: "image",
              artwork: "stage-test",
              colour: "surface-dark-deep",
            }
          : { kind: "colour", colour: "surface-dark-deep" },
  };
}
Object.assign(template.artwork as object, {
  "stage-test": { ref: "design/stage-test" },
});
const tree = structuredClone(pilot.tree);
for (const slide of tree.slides)
  delete (slide as { transition?: string }).transition;
const deck = deckSlides(tree, template);
const manifest = pilotSlideManifest(
  deck.map((slide) => ({ id: slide.id, beats: slide.beats })),
) as StoryManifest;
if (params.has("reordered"))
  Object.assign(manifest, { scenes: [...manifest.scenes].reverse() });
const slideFor = (scene: ReadableScene) => {
  const slide = deck.find((entry) => entry.id === scene.id)!;
  if (scene.id === "s-missing" && params.get("override") === "none") {
    slide.slide.transition = "none";
    slide.transition = "none";
  }
  return createSlideAdapter(scene, {
    mode: params.get("render") === "1" ? "render" : "present",
    showRevisionBanner: false,
    load: async () => ({
      template,
      slide,
      options: {
        resolve: (ref: string) =>
          ref === "design/stage-test"
            ? background === "missing-image"
              ? "/__stage-missing.svg"
              : "/__stage-image.svg"
            : null,
      },
    }),
  });
};
const root = document.getElementById("root")!;
const revoked: string[] = [];
const refetch = async (): Promise<StoryManifest> => ({
  ...manifest,
  scenes: manifest.scenes.map((scene) =>
    revoked.includes(scene.id)
      ? { id: scene.id, status: "restricted", fallback: "" }
      : scene,
  ),
});
if (params.get("view") === "presenter") {
  const session = createPresenterSession({
    manifest,
    sessionId: "11111111-1111-4111-8111-111111111111",
    adapterFor: slideFor,
    refetch,
    hash: "",
    persist: false,
  });
  root.style.cssText = "height:100dvh;position:relative";
  root.append(session.stage);
  await session.start();
  Object.assign(window, {
    stageHarness: {
      next: () => session.continue(),
      back: () => session.back(),
      jump: (id: string) => session.show(id),
      blank: () => session.toggleBlank(),
      end: () => session.end(),
      snapshot: () => session.snapshot(),
      revoke: (id: string) => {
        revoked.push(id);
      },
    },
  });
} else {
  const { follower } = mountAudienceWindow(root, {
    storyId: manifest.story,
    manifest,
    sessionId: "11111111-1111-4111-8111-111111111111",
    adapterFor: slideFor,
    refetch,
  });
  Object.assign(window, {
    stageHarness: {
      snapshot: () => follower.snapshot(),
      revoke: (id: string) => {
        revoked.push(id);
      },
    },
  });
}
document.documentElement.dataset.stageReady = "";
