/**
 * DG-290b test harness: the four media scene adapters hosted by the real DG-289 navigation
 * controller and scene runtime over tests/fixtures/story-player/media-scenes.mjs, on a page served
 * by the throwaway Vite server of scripts/tests/story-media-browser.mjs (which applies the hosted
 * server's real response headers, CSP included). It loads the app's stylesheet, so the scenes
 * draw as they do in Atlas.
 *
 * The page stands in for the story chrome: a bar outside the stage with Previous, Next and
 * Return (so Escape is never the only way out of a frame or a player), the stage that reveals a
 * scene's container before the runtime enters it, the shared loading surface while a scene
 * loads, and the runtime's default placeholder card for every placeholder entry. "Leave demo"
 * is the adapter's `signals.continue()`, which this chrome runs as Next. The hosted client is replaced by in-memory
 * reads of the fixture (the image's bytes still come over its real route, which the test serves).
 *
 * Query: `theme=light|dark`, `holdExcerpt=1` (the excerpt's read never answers),
 * `demo=<https origin>`, `video=<https origin>`, `timeout=<ms>`, `start=<scene id>`,
 * `author=1` (the viewer may edit the story: author notes show), `plainVideo=1` (the video comes
 * from a path that sends no CORS headers, so its captions cannot be read).
 */
import { harnessTheme } from "../../harness-theme";
import "@elabs-ai/components-tokens/styles.css";
import "../../../src/index.css";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { Button, Text } from "@elabs-ai/components-ui";
import {
  EXCERPT_TEXT,
  EXCERPT_TITLE,
  IDS,
  mediaManifest,
} from "../../fixtures/story-player/media-scenes.mjs";
import {
  createSceneRuntime,
  type SceneAdapter,
  type SceneEntryState,
} from "../../../src/story-player/adapter";
import type {
  ReadableScene,
  StoryManifest,
} from "../../../src/story-player/manifest";
import {
  createNavigator,
  type Capture,
  type NavState,
} from "../../../src/story-player/navigation";
import { renderSceneLoading } from "../../../src/story-player/adapters/scene-stage";
import { createImageAdapter } from "../../../src/story-player/adapters/image";
import {
  createDocumentExcerptAdapter,
  type ExcerptSceneClient,
} from "../../../src/story-player/adapters/document-excerpt";
import { createDemoAdapter } from "../../../src/story-player/adapters/demo";
import { createVideoAdapter } from "../../../src/story-player/adapters/video";
import {
  DocumentSectionBody,
  loadDocumentSection,
} from "../../../src/managed/document-section-link";
import { docsSectionLink } from "../../../src/spec/dialect/docs-link";

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = harnessTheme(params.get("theme"));
const timeout = Number(params.get("timeout")) || undefined;

const built = mediaManifest({
  demo: params.get("demo") ?? undefined,
  video: params.get("video") ?? undefined,
});
const manifest = built.manifest as unknown as StoryManifest;
const entries: Record<string, SceneEntryState> = built.entries;
if (params.get("plainVideo") === "1" && entries.video?.src)
  entries.video = {
    ...entries.video,
    src: entries.video.src.replace("/clip.webm", "/plain.webm"),
  };
const nav = createNavigator(manifest);

// ── In-memory hosted reads ────────────────────────────────────────────────────────────────

const imageAsset = {
  id: IDS.imageAsset,
  contentType: "image/png",
  contentUrl: `/api/v1/assets/${IDS.imageAsset}/content`,
};
const imageClient = {
  revisionImages: async () => [imageAsset],
  publicationImages: async () => [imageAsset],
};
const refused = async (): Promise<never> => {
  throw new Error("not in the harness");
};
const excerptClient = {
  getDocument: async (id: string) => ({
    value: {
      id,
      kind: "doc",
      title: EXCERPT_TITLE,
      headRevisionId: IDS.excerptRevision,
    },
    etag: "",
  }),
  getPublishedDocument: refused,
  getPublicationSnapshot: refused,
  // `holdExcerpt=1` never answers the read: the excerpt's loading state.
  getRevision: async () =>
    params.get("holdExcerpt") === "1"
      ? new Promise<never>(() => undefined)
      : { yaml: EXCERPT_TEXT },
} as unknown as ExcerptSceneClient;

// ── The chrome stand-in ───────────────────────────────────────────────────────────────────

const stage = document.getElementById("stage")!;
const containers = new Map<string, HTMLElement>();
function container(key: string): HTMLElement {
  let el = containers.get(key);
  if (!el) {
    el = document.createElement("section");
    el.dataset.container = key;
    el.hidden = true;
    stage.append(el);
    containers.set(key, el);
  }
  return el;
}
const reveal = (key: string) => {
  container(key);
  for (const [k, el] of containers) el.hidden = k !== key;
};

let state: NavState = nav.start()!;
if (params.get("start")) state = nav.jump(state, params.get("start")!);

function adapterFor(scene: ReadableScene): SceneAdapter {
  const entry = entries[scene.id] ?? {};
  switch (scene.type) {
    case "image":
      return createImageAdapter(scene, { entry, client: imageClient });
    case "document-excerpt":
      return createDocumentExcerptAdapter(scene, {
        entry,
        client: excerptClient,
      });
    case "demo":
      return createDemoAdapter(scene, {
        entry,
        frameTimeoutMs: timeout,
        signals: {
          continue: () => void step((c) => nav.next(state, { capture: c })),
        },
      });
    case "video":
      return createVideoAdapter(scene, {
        entry,
        authorNotes: params.get("author") === "1",
      });
    default:
      throw new Error(`no adapter for ${scene.type}`);
  }
}

const runtime = createSceneRuntime({
  manifest,
  container,
  adapterFor,
});

const chrome = createRoot(document.getElementById("chrome")!);
function drawChrome() {
  flushSync(() =>
    chrome.render(
      <div className="flex items-center gap-2 border-b bg-card px-3 py-2 text-foreground">
        <Text
          as="span"
          className="min-w-0 flex-1 truncate"
          data-slot="chrome-title"
        >
          {nav.title(state.node)}
        </Text>
        <Button
          data-slot="chrome-previous"
          variant="outline"
          size="sm"
          onClick={() => void step(() => nav.back(state))}
        >
          Previous
        </Button>
        <Button
          data-slot="chrome-return"
          variant="outline"
          size="sm"
          onClick={() => void step((c) => nav.return(state, { capture: c }))}
        >
          Return
        </Button>
        <Button
          data-slot="chrome-next"
          size="sm"
          onClick={() => void step((c) => nav.next(state, { capture: c }))}
        >
          Next
        </Button>
      </div>,
    ),
  );
}

/** One step: leave (pause, capture), reveal the next container, draw loading, enter. */
async function step(operation: (capture: Capture) => NavState) {
  const preview = operation(undefined);
  if (preview.node === state.node) {
    if (preview.beat !== state.beat) runtime.setBeat(preview.beat);
    state = preview;
    return;
  }
  const capture = runtime.leave();
  await show(operation(capture));
}

async function show(next: NavState) {
  state = next;
  drawChrome();
  reveal(next.node);
  const scene = manifest.scenes.find((s) => s.id === next.node);
  const stop =
    scene && "type" in scene && !runtime.adapterOf(next.node)
      ? renderSceneLoading(container(next.node), scene)
      : null;
  await runtime.enter(next, nav.adjacent(next));
  stop?.();
}

/** DG-147's own dialog body for the excerpt's section, drawn off stage, for the comparison. */
async function dialogExcerpt(): Promise<string> {
  const link = docsSectionLink(entries.excerpt?.ref);
  if (!link) throw new Error("no section");
  const section = await loadDocumentSection(excerptClient, link);
  const host = document.getElementById("dialog")!;
  const root = createRoot(host);
  flushSync(() => root.render(<DocumentSectionBody state={section} />));
  await new Promise((resolve) => setTimeout(resolve, 50));
  const html = host.innerHTML;
  root.unmount();
  return html;
}

declare global {
  interface Window {
    mediaHarness: unknown;
  }
}
window.mediaHarness = {
  state: () => ({ node: state.node, beat: state.beat }),
  jump: (key: string) => step((c) => nav.jump(state, key, { capture: c })),
  next: () => step((c) => nav.next(state, { capture: c })),
  previous: () => step(() => nav.back(state)),
  explore: (edge: string) =>
    step((c) => nav.explore(state, edge, { capture: c })),
  back: () => step((c) => nav.return(state, { capture: c })),
  view: (key: string) =>
    (runtime.adapterOf(key) as { view?: () => string } | null)?.view?.() ??
    null,
  mounted: () => runtime.mounted(),
  dialogExcerpt,
};

await show(state);
document.documentElement.dataset.harness = "ready";
