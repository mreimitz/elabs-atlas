/**
 * DG-291 Present harness: what the presenter page and the audience page share. The manifest is
 * the concept §5 story (tests/fixtures/stories/nav/concept.manifest.json) with a scene mix that
 * exercises Present: "Business value" has three beats, "Architecture" is a diagram-like scene
 * with a camera and steps (captured on leave, restored on Return, the DG-290 canvas capture
 * shape), "Evidence" is a video-like scene, and "Demo" refuses to load (its authored fallback
 * shows, as a demo that cannot frame). A Go-to connection leads from "Business value" to "How a
 * query runs".
 *
 * The adapters are test stand-ins that draw the scene's title and explanation, never its notes.
 * The "server" is the harness's localStorage key `present-harness:revoked` (scene ids whose
 * access was removed): both pages' `refetch` read it, as the manifest route would answer.
 *
 * Query: `theme=light|dark`, `long=1` (long titles), `many=1` (40 more scenes for the search),
 * `unfinished=1` (the first scene says what it is missing, as the manifest's `unfinished` does).
 */
import { harnessTheme } from "../../harness-theme";
import "@elabs-ai/components-tokens/styles.css";
import "../../../src/index.css";
import concept from "../../fixtures/stories/nav/concept.manifest.json";
import type {
  SceneAdapter,
  SceneSignals,
  StaticFallback,
} from "../../../src/story-player/adapter";
import { NO_CAPABILITIES } from "../../../src/story-player/adapter";
import type {
  ManifestScene,
  ReadableScene,
  StoryManifest,
} from "../../../src/story-player/manifest";

export const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = harnessTheme(params.get("theme"));

const LONG: Record<string, string> = {
  "s-overview":
    "Platform overview for the regional operations leadership team and their partners",
  "s-value":
    "Business value across every regional data centre, measured against last year's baseline",
};
export const NOTES_LONG =
  "Open with the customer's own question, then name their numbers: revenue per region, time to decision, the cost of the reports they keep by hand. ".repeat(
    6,
  );

export function harnessManifest(): StoryManifest {
  const m = structuredClone(concept) as unknown as {
    -readonly [K in keyof StoryManifest]: StoryManifest[K];
  };
  const scenes = m.scenes as unknown as Record<string, unknown>[];
  for (const scene of scenes) {
    if (scene.id === "s-value")
      Object.assign(scene, { beats: 3, beatIds: ["b0", "b1", "b2"] });
    if (scene.id === "s-arch")
      Object.assign(scene, { type: "diagram", beats: 2 });
    if (scene.id === "s-evidence") Object.assign(scene, { type: "video" });
    if (scene.id === "s-demo")
      Object.assign(scene, {
        type: "demo",
        fallback: "The demo site is shown as a picture here.",
      });
    if (scene.id === "s-next") delete scene.notes;
    if (params.get("unfinished") === "1" && scene.id === "s-open")
      Object.assign(scene, { unfinished: "The content area is empty." });
    if (params.get("long") === "1" && LONG[scene.id as string])
      Object.assign(scene, { title: LONG[scene.id as string] });
    if (params.get("long") === "1" && scene.id === "s-open")
      Object.assign(scene, { notes: NOTES_LONG });
  }
  if (params.get("many") === "1")
    for (let i = 1; i <= 40; i++)
      scenes.push({
        id: `s-extra-${i}`,
        status: "ok",
        type: "slide",
        title: `Appendix scene ${i}: regional detail and the numbers behind it`,
        capabilities: ["show"],
        documentId: "concept",
        revisionId: "concept-r1",
      });
  m.connections = [
    ...m.connections,
    {
      id: "cn-goto-query",
      from: "s-value",
      to: "s-query",
      meaning: "goto",
      label: "Go to: How a query runs",
      via: null,
    },
  ];
  if (params.get("long") === "1")
    m.title =
      "From data to decisions: the governed analytics platform for the regional operations team";
  return m as StoryManifest;
}

export const PLANNED = { "s-open": 1, "s-overview": 2, "s-value": 3 };
export const DETOUR_MINUTES = { "cn-arch": 4, "cn-engine": 2 };

const REVOKED_KEY = "present-harness:revoked";
export function revoked(): string[] {
  try {
    return JSON.parse(localStorage.getItem(REVOKED_KEY) ?? "[]") as string[];
  } catch {
    return [];
  }
}

/** The "manifest route": the session's manifest with every revoked scene as a placeholder. */
export async function refetch(): Promise<StoryManifest> {
  const m = harnessManifest();
  const gone = new Set(revoked());
  return {
    ...m,
    scenes: m.scenes.map((s): ManifestScene =>
      gone.has(s.id) ? { id: s.id, status: "restricted", fallback: "" } : s,
    ),
  };
}

export interface StandIn extends SceneAdapter {
  readonly sceneId: string;
  state(): {
    beat: number;
    camera: { x: number; y: number; zoom: number } | null;
    playing: boolean;
    position: number;
  };
  pan(camera: { x: number; y: number; zoom: number }): void;
  play(): void;
}

export const standIns = new Map<string, StandIn>();

/** A drawn stand-in adapter for each scene type of the harness. */
export function adapterFor(
  scene: ReadableScene,
  _signals: SceneSignals,
): SceneAdapter {
  const canvas = scene.type === "diagram";
  const video = scene.type === "video";
  const demo = scene.type === "demo";
  const count = Math.max(1, scene.beats ?? 1);
  let beat = 0;
  let camera: { x: number; y: number; zoom: number } | null = canvas
    ? { x: 0, y: 0, zoom: 1 }
    : null;
  let playing = false;
  let position = 0;
  let root: HTMLElement | null = null;
  const draw = () => {
    if (!root) return;
    root.dataset.beat = String(beat);
    if (camera) root.dataset.camera = `${camera.x},${camera.y},${camera.zoom}`;
    if (video) root.dataset.playing = playing ? "true" : "false";
    const b = root.querySelector("[data-slot=stand-in-beat]");
    if (b) b.textContent = count > 1 ? `Reveal ${beat + 1} of ${count}` : "";
  };
  const adapter: StandIn = {
    sceneId: scene.id,
    capabilities: {
      ...NO_CAPABILITIES,
      beats: count > 1,
      capture: canvas || video || count > 1,
      media: video,
    },
    async load() {
      if (demo) throw new Error("refused to frame");
    },
    render(container) {
      root = container.ownerDocument.createElement("div");
      root.dataset.slot = "stand-in";
      root.dataset.sceneType = scene.type;
      root.className =
        "flex size-full flex-col justify-center gap-3 p-8 text-foreground";
      const h = container.ownerDocument.createElement("h2");
      h.className = "text-title font-semibold break-words";
      h.textContent = scene.title;
      const p = container.ownerDocument.createElement("p");
      p.className = "text-body text-muted-foreground";
      p.textContent = scene.explanation ?? "";
      const b = container.ownerDocument.createElement("p");
      b.dataset.slot = "stand-in-beat";
      b.className = "text-caption text-muted-foreground";
      root.append(h, p, b);
      if (video) {
        const v = container.ownerDocument.createElement("div");
        v.dataset.storyMedia = "";
        v.className =
          "grid h-24 w-40 place-items-center rounded-md border border-border text-caption";
        v.textContent = "Video";
        root.append(v);
      }
      container.replaceChildren(root);
      draw();
    },
    focus() {},
    beats:
      count > 1
        ? {
            count: () => count,
            goTo(n) {
              beat = Math.max(0, Math.min(count - 1, n));
              draw();
            },
            next() {
              adapter.beats?.goTo(beat + 1);
            },
            previous() {
              adapter.beats?.goTo(beat - 1);
            },
          }
        : undefined,
    pause() {
      if (playing) position += 1;
      playing = false;
      draw();
    },
    dispose() {
      standIns.delete(scene.id);
      root = null;
    },
    capture() {
      if (canvas)
        return { kind: "canvas", scene: scene.id, beat, viewport: camera };
      if (video) return { kind: "video", position };
      return { kind: "slide", beat };
    },
    restore(value) {
      const c = value as {
        kind?: string;
        beat?: number;
        viewport?: typeof camera;
        position?: number;
      };
      if (c.kind === "canvas") {
        beat = c.beat ?? beat;
        camera = c.viewport ?? camera;
      }
      if (c.kind === "video") position = c.position ?? position;
      draw();
    },
    staticFallback(): StaticFallback | null {
      return scene.fallback ? { text: scene.fallback } : null;
    },
    accessibleDescription: () => scene.explanation ?? scene.title,
    state: () => ({ beat, camera, playing, position }),
    pan(next) {
      camera = next;
      draw();
    },
    play() {
      playing = true;
      draw();
    },
  };
  standIns.set(scene.id, adapter);
  return adapter;
}
