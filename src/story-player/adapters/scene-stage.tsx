/**
 * DG-290: the stage pieces every native scene adapter shares, whatever it draws (canvas or
 * media): the stage box and the one loading surface. The chrome draws `renderSceneLoading` into
 * a scene's container while the runtime runs the adapter's `load`; an adapter that is still
 * waiting after `render` (a canvas laying out its drawing, a picture whose bytes are on their
 * way) draws the same `SceneLoading` over its stage. Strings are in `SCENE_STAGE_LABELS`;
 * styling uses the app's tokens through the published UI package.
 */
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { StatePanel } from "@elabs-ai/components-ui";
import type { SceneContainer } from "../adapter";
import type { ReadableScene } from "../manifest";

/**
 * How long a scene's loading surface waits before it shows (DG-289): a load that finishes
 * sooner shows no loading surface at all.
 */
export const SCENE_LOADING_DELAY_MS = 200;

export const SCENE_STAGE_LABELS = {
  loading: "Loading scene…",
} as const;

/** A text alternative for the scene: the reader explanation, else the title, plus `detail`. */
export function describeScene(scene: ReadableScene, detail?: string): string {
  const head = scene.explanation?.trim() || scene.title;
  const extra = detail?.trim();
  if (!extra || extra === head) return head;
  // One full stop between the two, whether or not the first already ends with one.
  return `${head.replace(/[.!?]$/, "")}${/[.!?]$/.test(head) ? head.slice(-1) : "."} ${extra}`;
}

/** The stage box a scene draws in: fills its container, never scrolls the page. */
export function StageSurface({
  scene,
  kind,
  state,
  description,
  children,
}: {
  scene: ReadableScene;
  kind: string;
  state: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <div
      role="group"
      aria-roledescription="scene"
      aria-label={scene.title}
      aria-description={description}
      data-slot="scene-stage"
      data-scene={scene.id}
      data-scene-type={kind}
      data-state={state}
      tabIndex={-1}
      className="relative flex size-full min-h-0 flex-col overflow-hidden bg-background text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      {children}
    </div>
  );
}

/** The loading surface: stage-sized, neutral, with the scene title and its description. */
export function SceneLoading({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <div
      data-slot="scene-loading"
      className="grid size-full min-h-0 place-items-center p-6"
    >
      <StatePanel
        kind="loading"
        title={title}
        // A scene with no explanation describes itself by its title; never print it twice.
        description={
          description.trim() === title.trim() ? undefined : description
        }
        loadingLabel={SCENE_STAGE_LABELS.loading}
        className="w-full max-w-lg"
      />
    </div>
  );
}

/**
 * The loading surface drawn straight into a scene's container, for any scene type, while the
 * runtime runs the adapter's `load` (the runtime has no loading hook; `render` replaces it).
 * Returns the call that removes it.
 */
export function renderSceneLoading(
  container: SceneContainer,
  scene: ReadableScene,
  options: { readonly delayMs?: number } = {},
): () => void {
  container.replaceChildren();
  const host = container.ownerDocument.createElement("div");
  host.setAttribute("data-slot", "scene-loading-root");
  host.style.height = "100%";
  // DG-289: the surface stays invisible (and out of the accessibility tree) for a moment, so a
  // scene that loads at once never flashes its title and the loading panel before its content.
  const delay = options.delayMs ?? SCENE_LOADING_DELAY_MS;
  const view = container.ownerDocument.defaultView;
  let timer: ReturnType<typeof setTimeout> | null = null;
  if (delay > 0 && view) {
    host.style.visibility = "hidden";
    timer = view.setTimeout(() => {
      timer = null;
      host.style.visibility = "";
    }, delay);
  }
  container.append(host);
  const root = createRoot(host);
  const description = describeScene(scene);
  flushSync(() =>
    root.render(
      <StageSurface
        scene={scene}
        kind={scene.type}
        state="loading"
        description={description}
      >
        <SceneLoading title={scene.title} description={description} />
      </StageSurface>,
    ),
  );
  return () => {
    if (timer !== null) view?.clearTimeout(timer);
    root.unmount();
    host.remove();
  };
}
