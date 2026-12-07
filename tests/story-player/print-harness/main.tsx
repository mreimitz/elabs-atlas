/**
 * DG-226 test harness: the story's print page (`StoryPrint`) on a static page served by a
 * throwaway Vite server (scripts/tests/story-print-browser.mjs, port 5306). The fixture story's
 * default route holds pilot slides (pack/<id>/checks/fixtures/presentation-contract/pilot-tree.json on the
 * corporate starter template, one with fragments), native scenes that print their static
 * fallback (one with a picture, one whose picture cannot load), a restricted scene, a linked
 * section with a nested one, and a withdrawn section. A hidden slide and a second named route
 * sit beside it and must not print.
 *
 * Query: `theme=light|dark` (the app's theme; the sheets stay light), `render=1` (the render
 * service's load), `long=1` (long titles and many scenes), `fail=1` (one slide cannot be read),
 * `deny=1` / `deny=404` (the reader lost access to a slide of the story itself: its read is
 * refused with a 403 / 404 `ManagedApiError`), `deny=linked` (the reader lost access to the
 * shared section `in-plat`'s story: its slides' reads are refused with a 403), `overflow=1` (one
 * more slide whose text overflows its region), `kinds=1` (DG-290 criterion 9: a story of only
 * native scenes, two of every adapter kind, one with an authored fallback and one without, drawn
 * by the app's own adapters through the print route's `printSources`; the scenes' reads go to
 * `/api/v1/...`, which the browser test answers). Scenes carry their source story's `documentId`:
 * the story's own `manifest.story`, a shared section's own document inside it.
 * The page's `window.print` is replaced by a counter (`window.harness.printed`).
 */
import { harnessTheme } from "../../harness-theme";
import "@elabs-ai/components-tokens/styles.css";
import "../../../src/index.css";
import { createRoot } from "react-dom/client";
import { fixtureEmbed } from "../../fixtures/story-player/til-layers-embed.mjs";
import {
  parseTemplate,
  type TemplateManifest,
} from "../../../server/managed/story-template.mjs";
import type { PresentationTreeNode } from "../../../server/managed/story-compile.mjs";
import {
  iconFileUrl,
  templatePreviewResolve,
} from "../../../src/managed/template-preview-model";
import type {
  AdapterScene,
  SceneAdapter,
} from "../../../src/story-player/adapter";
import type { StoryManifest } from "../../../src/story-player/manifest";
import { ManagedApiError } from "../../../src/managed/client";
import { deckSlides } from "../../../src/story-player/slide/slide-deck";
import type { SlideRenderOptions } from "../../../src/story-player/slide/slide-view";
import { StoryPrint } from "../../../src/story-player/print/story-print";
import { printSources } from "../../../src/story-player/print/print-route";
import type { SceneSources } from "../../../src/story-player/page/scene-sources";
import type {
  SceneEntryState,
  StaticFallback,
} from "../../../src/story-player/adapter";
import { packStarterText, packCheckData } from "../../pack-content";
import { CHART_STARTERS } from "../../../src/spec/chart-starters.mjs";
import { pack } from "virtual:atlas-pack";

const manifestText = packStarterText("corporate.story-template.yaml");

const params = new URLSearchParams(location.search);
const long = params.get("long") === "1";
const render = params.get("render") === "1";
const fail = params.get("fail") === "1";
const deny = params.get("deny");
/** The refused read's status for a slide of the story itself (`deny=1`: 403). */
const denyOwn = deny === "1" ? 403 : deny === "404" ? 404 : null;
const denyLinked = deny === "linked";
const overflow = params.get("overflow") === "1";
const kinds = params.get("kinds") === "1";
document.documentElement.dataset.theme = harnessTheme(params.get("theme"));

const parsed = parseTemplate(manifestText);
if (!parsed.manifest) throw new Error(JSON.stringify(parsed.diagnostics));
const template: TemplateManifest = parsed.manifest;
// The pilot slides are the organization's own sample; `kinds=1` prints native scenes only, so it
// runs under a pack that ships none (the neutral one) with an empty deck.
const tree = kinds
  ? ({ slides: [] } as unknown as PresentationTreeNode)
  : packCheckData<{ tree: PresentationTreeNode }>(
      "presentation-contract/pilot-tree.json",
    ).tree;
const deck = deckSlides(tree, template);

/** The legal slide with its text twelve times over: more than its content region holds. */
const overflowing = (() => {
  if (!overflow) return undefined;
  const legal = (tree.slides as PresentationTreeNode[]).find(
    (s) => s.id === "s-legal",
  );
  const copy = JSON.parse(JSON.stringify(legal)) as PresentationTreeNode & {
    regions: { name: string; nodes: { html?: string }[] }[];
  };
  copy.id = "s-overflow";
  const content = copy.regions.find((r) => r.name === "content")!.nodes[0]!;
  content.html = Array.from({ length: 12 }, () => content.html).join("\n");
  return deckSlides({ slides: [copy] } as never, template)[0]!;
})();

const LONG =
  " — with a deliberately long title that runs past one line on every sheet, to see it wrap rather than clip or push the sheet taller";
const title = (text: string) => (long ? `${text}${LONG}` : text);

const STORY = "11111111-1111-4111-8111-111111111111";

const readable = (
  id: string,
  type: string,
  name: string,
  extra: Record<string, unknown> = {},
) => ({
  id,
  status: "ok",
  type,
  title: title(name),
  capabilities: ["show"],
  documentId: STORY,
  revisionId: "rev-1",
  ...extra,
});

/** The pilot slide a scene shows: keys end in the slide's id; `s-more-N` reuse pilot slides. */
const deckSlideOf = (key: string) => {
  if (key === "s-overflow") return overflowing;
  const more = /^s-more-(\d+)$/.exec(key);
  if (more) return deck[Number(more[1]) % deck.length];
  return deck.find((d) => d.id === key.slice(key.lastIndexOf("/") + 1));
};
const beatsOf = (key: string) => deckSlideOf(key)?.beats ?? 1;
const slide = (
  key: string,
  name: string,
  extra: Record<string, unknown> = {},
) => readable(key, "slide", name, { beats: beatsOf(key), ...extra });

/** Native scenes' static fallbacks, by key. */
const fallbacks: Record<string, { text: string; imageUrl?: string } | null> = {
  "s-arch": {
    text: "The platform in four layers: sources, the semantic model, the engine and the apps people open every day.",
    imageUrl: `/pack/${pack.id}/brand/favicon.svg`,
  },
  "in-plat/in-inner/s-demo": {
    text: "A live demo of the governed catalog; this handout shows its poster text.",
    imageUrl: "/no-such-poster.png",
  },
  "s-excerpt": null,
};

const extraScenes = long
  ? Array.from({ length: 8 }, (_, i) => `s-more-${i + 1}`)
  : [];
const manifest = {
  story: STORY,
  title: title("Print harness story"),
  revisionId: "rev-1",
  resolvedAt: "2026-11-06T00:00:00.000Z",
  scenes: [
    slide("s-cover", "Cover"),
    slide("s-value", "What Atlas is for"),
    readable("s-arch", "diagram", "The platform", {
      documentId: "doc-diagram",
    }),
    { id: "s-secret", status: "restricted", fallback: "Ask the owner." },
    // The linked story's slides carry its own fallbacks, which a restricted page must not print.
    slide("in-plat/s-layer", "The layer model", {
      documentId: "doc-plat",
      fallback: "Layer notes from the platform story.",
    }),
    readable("in-plat/in-inner/s-demo", "demo", "Catalog demo", {
      documentId: "doc-inner",
    }),
    slide("in-plat/s-yours", "Yours to change", {
      documentId: "doc-plat",
      fallback: "Change notes from the platform story.",
    }),
    readable("s-excerpt", "document-excerpt", "From the whitepaper"),
    slide("s-appendix", "Hidden appendix"),
    { ...slide("s-legal", "Legal"), fallback: "Legal terms on request." },
    ...(overflow ? [slide("s-overflow", "Too much text")] : []),
    ...extraScenes.map((key, i) =>
      i % 2 === 0
        ? slide(key, `More ${i + 1}`)
        : readable(key, "image", `Picture ${i + 1}`),
    ),
    slide("s-end", "Thank you"),
  ],
  sections: [
    {
      id: "in-plat",
      status: "ok",
      title: title("Platform"),
      parent: null,
      scenes: ["in-plat/s-layer", "in-plat/in-inner", "in-plat/s-yours"],
      details: [],
      complete: null,
      documentId: "doc-plat",
      revisionId: "rev-p",
    },
    {
      id: "in-plat/in-inner",
      status: "ok",
      title: title("Inner"),
      parent: "in-plat",
      scenes: ["in-plat/in-inner/s-demo"],
      details: [],
      complete: null,
      documentId: "doc-inner",
      revisionId: "rev-i",
    },
    { id: "in-gone", status: "withdrawn", fallback: "" },
  ],
  routes: [
    {
      id: "rt-short",
      title: "Short",
      default: false,
      stops: ["s-appendix", "s-cover"],
    },
    {
      id: "default",
      title: "",
      default: true,
      stops: [
        "s-cover",
        "s-value",
        "s-arch",
        "s-secret",
        "in-plat",
        "in-gone",
        "s-excerpt",
        "s-legal",
        ...(overflow ? ["s-overflow"] : []),
        ...extraScenes,
        "s-end",
      ],
    },
  ],
  connections: [],
  diagnostics: [],
} as unknown as StoryManifest;

/**
 * `kinds=1`: two scenes of every native adapter kind. The `-told` scene has an authored fallback,
 * the `-bare` one has none (only a reader explanation, or for the image its `alt`). Ids are the
 * browser test's (KIND_IDS there): documents `2222222N-…`, revisions `3333333N-…`, the image
 * publication `44444444-…`, image objects `5555555N-…`.
 */
const KIND_DOC = (n: number) => `2222222${n}-2222-4222-8222-222222222222`;
const KIND_REV = (n: number) => `3333333${n}-3333-4333-8333-333333333333`;
const KIND_PUBLICATION = "44444444-4444-4444-8444-444444444444";
const KIND_OBJECT = (n: number) => `5555555${n}-5555-4555-8555-555555555555`;
const kindScenes: {
  readonly scene: Record<string, unknown>;
  readonly entry: SceneEntryState;
}[] = [
  {
    scene: {
      id: "k-diagram-told",
      type: "diagram",
      title: "Platform diagram",
      fallback: "The platform in four layers, from the sources to the apps.",
    },
    entry: { ref: `ws/${KIND_DOC(1)}`, lens: "technical" },
  },
  {
    scene: {
      id: "k-diagram-bare",
      type: "diagram",
      // Marked too: its composed fallback sentence repeats the title, printed without the marks.
      title: "Data ==flow==",
      explanation: "How data moves from the sources to the apps.",
    },
    entry: { ref: `ws/${KIND_DOC(2)}`, lens: "technical" },
  },
  {
    scene: {
      id: "k-illustration-told",
      type: "illustration",
      title: "Engine illustration",
      fallback: "The engine at rest: the model, the cache and the query path.",
    },
    entry: { ref: `ws/${KIND_DOC(3)}` },
  },
  {
    scene: {
      id: "k-illustration-bare",
      type: "illustration",
      title: "Engine at work",
      explanation: "A query passing through the engine.",
    },
    entry: { ref: `ws/${KIND_DOC(4)}` },
  },
  {
    scene: {
      id: "k-excerpt-told",
      type: "document-excerpt",
      title: "Security section",
      fallback: "The security section of the whitepaper, in short.",
    },
    entry: { ref: `ws/${KIND_DOC(5)}#section:Security` },
  },
  {
    scene: {
      id: "k-excerpt-bare",
      type: "document-excerpt",
      title: "Governance section",
      explanation: "Who approves a change, and how.",
    },
    entry: { ref: `ws/${KIND_DOC(6)}#section:Governance` },
  },
  {
    scene: {
      id: "k-image-told",
      type: "image",
      title: "Network overview",
      fallback: "The network overview: boxes for the sites, arrows for links.",
      publicationId: KIND_PUBLICATION,
    },
    entry: { ref: `ws/${KIND_DOC(7)}`, alt: "Boxes and arrows" },
  },
  {
    scene: { id: "k-image-bare", type: "image", title: "Lineage" },
    entry: {
      ref: `ws/${KIND_DOC(8)}`,
      alt: "Lineage from the source table to the chart",
    },
  },
  {
    scene: {
      id: "k-demo-told",
      type: "demo",
      title: "Sales app demo",
      fallback: "The sales app's start page, with its three charts.",
    },
    entry: {
      ref: "https://demo.example.test/app",
      poster: `/api/v1/assets/${KIND_OBJECT(9)}/content`,
    },
  },
  {
    scene: {
      id: "k-demo-bare",
      type: "demo",
      title: "Catalog demo",
      explanation: "The governed catalog, live.",
    },
    entry: { ref: "https://catalog.example.test/" },
  },
  {
    scene: {
      id: "k-video-told",
      type: "video",
      // A highlight mark, as a slide title may carry one: printed without the marks.
      title: "Product ==video==",
      fallback: "A two-minute tour of the product, transcript on request.",
    },
    entry: { src: "https://media.example.test/tour.mp4" },
  },
  {
    scene: {
      id: "k-video-bare",
      type: "video",
      title: "Customer video",
      explanation: "A customer explains their first month.",
    },
    entry: { src: "https://media.example.test/customer.mp4" },
  },
  {
    scene: {
      id: "k-chart-told",
      type: "chart",
      title: "Delivery chart",
      fallback: "Deliveries stayed under the target in two of the six months.",
    },
    entry: { ref: `ws/${KIND_DOC(13)}` },
  },
  {
    scene: {
      id: "k-chart-bare",
      type: "chart",
      title: "Deliveries step by step",
      explanation: "How deliveries moved against the target.",
      beats: 3,
    },
    entry: { ref: `ws/${KIND_DOC(14)}` },
  },
];
const kindsManifest = {
  story: STORY,
  title: "Every scene kind",
  revisionId: "rev-1",
  resolvedAt: "2026-11-06T00:00:00.000Z",
  scenes: kindScenes.map(({ scene }, i) => ({
    status: "ok",
    capabilities: ["show"],
    documentId: KIND_DOC(i + 1),
    revisionId: KIND_REV(i + 1),
    ...scene,
  })),
  sections: [],
  routes: [
    {
      id: "default",
      title: "",
      default: true,
      stops: kindScenes.map(({ scene }) => scene.id as string),
    },
  ],
  connections: [],
  diagnostics: [],
} as unknown as StoryManifest;
const kindEntries = new Map(
  kindScenes.map(({ scene, entry }) => [scene.id as string, entry]),
);
/** What one adapter gave the print page: its type, `staticFallback()` and description. */
interface KindReturn {
  type: string;
  fallback?: StaticFallback | null;
  /** The adapter's description, read beside its fallback whether or not the page asks. */
  description?: string;
  /** The print page itself asked for the description. */
  askedDescription?: boolean;
  disposed?: boolean;
}
const kindReturns: Record<string, KindReturn> = {};
/** The print route's own sources (the app's adapter registry) over the harness's entries. */
function kindSources() {
  const sources = printSources({
    prepare: async () => {},
    entry: (scene) => kindEntries.get(scene.id) ?? {},
    // One chart the reader can read; any other canvas they cannot: the print page still has the
    // adapter's fallback.
    canvas: async (scene) => {
      if (scene.id === "k-chart-bare")
        return {
          source: CHART_STARTERS["chart-only"],
          path: `managed/${scene.documentId}`,
          contentTheme: null,
        };
      throw new ManagedApiError(404, "not-found", "Not found");
    },
    slide: async () => {
      throw new Error("no slides in this story");
    },
  } as SceneSources);
  return {
    ...sources,
    adapterFor(scene: AdapterScene): SceneAdapter {
      const adapter = sources.adapterFor(scene);
      const seen: KindReturn = { type: scene.type };
      kindReturns[scene.id] = seen;
      return new Proxy(adapter, {
        get(target, key, receiver) {
          const value = Reflect.get(target, key, receiver);
          if (key === "staticFallback")
            return () => {
              seen.fallback = target.staticFallback();
              seen.description = target.accessibleDescription();
              return seen.fallback;
            };
          if (key === "accessibleDescription")
            return () => {
              seen.askedDescription = true;
              return target.accessibleDescription();
            };
          if (key === "dispose")
            return () => {
              seen.disposed = true;
              target.dispose();
            };
          return value;
        },
      });
    },
  };
}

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

/** A native scene's adapter as the print page uses it: load, fallback, description, dispose. */
function stubAdapter(scene: AdapterScene): SceneAdapter {
  const fallback = scene.id.startsWith("s-more-")
    ? {
        text: `The picture of ${scene.title}.`,
        imageUrl: `/pack/${pack.id}/brand/favicon.svg`,
      }
    : (fallbacks[scene.id] ?? null);
  harness.adapters.push(scene.id);
  return {
    capabilities: { beats: false, keysStayLocal: false, focus: false },
    load: async () => {
      harness.loaded.push(scene.id);
    },
    render: () => {},
    focus: () => {},
    pause: () => {},
    dispose: () => {
      harness.disposed.push(scene.id);
    },
    staticFallback: () => fallback,
    accessibleDescription: () => `${scene.title}, described for readers.`,
  } as unknown as SceneAdapter;
}

const harness = {
  printed: 0,
  slides: [] as string[],
  adapters: [] as string[],
  loaded: [] as string[],
  disposed: [] as string[],
  manifest: kinds ? kindsManifest : manifest,
  kinds: kindReturns,
};
(window as unknown as { harness: typeof harness }).harness = harness;
window.print = () => {
  harness.printed += 1;
};

const icons = await loadIcons();
const options: SlideRenderOptions = {
  resolve: templatePreviewResolve,
  icon: (ref: string) => icons.get(ref) ?? null,
  embed: fixtureEmbed,
};

createRoot(document.getElementById("root")!).render(
  <StoryPrint
    manifest={kinds ? kindsManifest : manifest}
    render={render}
    sources={
      kinds
        ? kindSources()
        : {
            async slide(scene) {
              harness.slides.push(scene.id);
              if (fail && scene.id === "s-legal")
                throw new Error("slide unreadable");
              if (denyOwn && scene.id === "s-legal")
                throw new ManagedApiError(
                  denyOwn,
                  denyOwn === 404 ? "not-found" : "forbidden",
                  "Not allowed",
                );
              if (denyLinked && scene.documentId === "doc-plat")
                throw new ManagedApiError(403, "forbidden", "Not allowed");
              const found = deckSlideOf(scene.id);
              if (!found) throw new Error(`no pilot slide ${scene.id}`);
              return { slide: found, template, options };
            },
            adapterFor: stubAdapter,
          }
    }
  />,
);
