/**
 * DG-370 slide links harness: the reader (`mountExplore`) over a small story whose agenda slide
 * links to a scene from a box (`link="#s-detail"`) and from words (`[the detail](#s-detail)`),
 * drawn by the real slide adapter on the active pack's corporate design. The manifest is built
 * the way the hosted resolver builds it: the authored route and detour, plus one derived go-to
 * per distinct slide link (`sceneLinksOf`, `link:<from>:<to>`, `derived: "link"`).
 *
 * Used by scripts/tests/story-links-browser.mjs. Query: `theme=dark`.
 * Hooks: `window.linksHarness` (`idle()`, `state()`, `connections()`).
 */
import { harnessTheme } from "../../harness-theme";
import "@elabs-ai/components-tokens/styles.css";
import "../../../src/index.css";
import storyText from "./links-story.md?raw";
import {
  contractFromManifest,
  parseTemplate,
} from "../../../server/managed/story-template.mjs";
import {
  compilePresentation,
  type PresentationTreeNode,
} from "../../../server/managed/story-compile.mjs";
import { parsePresentation } from "../../../server/managed/story-source.mjs";
import { sceneLinksOf } from "../../../server/managed/story-links.mjs";
import { templatePreviewResolve } from "../../../src/managed/template-preview-model";
import { setStorageAccount } from "../../../src/managed/account-storage";
import type { StoryManifest } from "../../../src/story-player/manifest";
import { mountExplore } from "../../../src/story-player/explore/explore";
import { deckSlides } from "../../../src/story-player/slide/slide-deck";
import { slideTitle } from "../../../src/story-player/slide/slide-view";
import { createSlideAdapter } from "../../../src/story-player/slide/slide-adapter";
import { packStoryDesignText } from "../../pack-content";

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = harnessTheme(params.get("theme"));
setStorageAccount({ tenantId: "tenant-1", id: "links" });

const parsed = parseTemplate(packStoryDesignText());
if (!parsed.manifest) throw new Error(JSON.stringify(parsed.diagnostics));
const template = parsed.manifest;
const contract = contractFromManifest(template);
const tree = compilePresentation(storyText, contract, null)
  .tree as PresentationTreeNode;
const deck = deckSlides(tree, template);
const byId = new Map(deck.map((d) => [d.id, d]));

// What the resolver derives (server/managed/story-resolution.mjs `linkConnections`): one go-to
// per distinct pair, none to itself.
const pairs = new Set<string>();
const derived = sceneLinksOf(parsePresentation(storyText).slides)
  .filter((link) => link.slide !== link.scene)
  .filter((link) => {
    const pair = `${link.slide}\n${link.scene}`;
    if (pairs.has(pair)) return false;
    pairs.add(pair);
    return true;
  })
  .map((link) => ({
    id: `link:${link.slide}:${link.scene}`,
    from: link.slide,
    to: link.scene,
    meaning: "goto",
    label: "",
    via: null,
    derived: "link",
  }));

const manifest = {
  story: "links",
  title: "Slide links",
  revisionId: "links-r1",
  resolvedAt: "2026-11-22T00:00:00.000Z",
  scenes: deck.map((d) => ({
    id: d.id,
    status: "ok",
    type: "slide",
    title: slideTitle(d.slide) ?? d.id,
    documentId: "links",
    revisionId: "links-r1",
    revisionKind: "draft",
    capabilities: ["show"],
    beats: d.beats,
  })),
  sections: [],
  routes: [
    {
      id: "rt-main",
      title: "Main story",
      default: true,
      stops: ["s-open", "s-next", "s-detail"],
    },
  ],
  connections: [
    {
      id: "cn-aside",
      from: "s-open",
      to: "s-aside",
      meaning: "explore",
      label: "An aside",
      via: null,
    },
    ...derived,
  ],
  diagnostics: [],
} as unknown as StoryManifest;

const mounted = mountExplore(document.getElementById("explore")!, {
  manifest,
  info: {
    promise: "A short story whose agenda links to its detail.",
    routes: {},
  },
  studioHref: "/studio/links",
  draft: false,
  adapterFor: (scene) =>
    createSlideAdapter(scene, {
      mode: "present",
      async load(entry) {
        const slide = byId.get(entry.id);
        if (!slide) throw new Error(`no slide ${entry.id}`);
        return {
          slide,
          template,
          options: { resolve: templatePreviewResolve },
        };
      },
    }),
});

const frames = () =>
  new Promise<void>((done) =>
    requestAnimationFrame(() => requestAnimationFrame(() => done())),
  );

Object.assign(window, {
  linksHarness: {
    async idle() {
      await mounted.session.idle();
      await frames();
    },
    state: () => {
      const s = mounted.session.snapshot().state;
      return s
        ? {
            node: s.node,
            beat: s.beat,
            stack: s.stack.map((f) => ({
              origin: f.origin,
              beat: f.beat,
              via: f.via,
            })),
          }
        : null;
    },
    view: () => mounted.session.snapshot().view,
    connections: () => manifest.connections,
    beats: () => deck.map((d) => [d.id, d.beats]),
  },
});
document.documentElement.dataset.harness = "ready";
