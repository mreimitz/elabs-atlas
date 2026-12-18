/** Still scenes (the "Next press" frame, studio cards): previewing never changes navigation or mounts playable media. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Skeleton } from "@elabs-ai/components-ui";
import {
  ChartLine,
  Presentation,
  Image,
  Film,
  Workflow,
  FileText,
  Globe,
  Shapes,
  Lock,
} from "lucide-react";
import { plainSlideText } from "../../../server/managed/story-slide-name.mjs";
import type { SceneAdapter } from "../adapter";
import {
  isPlaceholder,
  type ManifestScene,
  type ReadableScene,
} from "../manifest";
import type { ScenePicture } from "../explore/opening";

export type PreviewAdapterFor = (scene: ReadableScene) => SceneAdapter;

/**
 * A scene drawn in the browser at a build, as the stage shows it (a diagram or illustration by
 * the figure renderer, without the sheet's title block and legend); null when it cannot be drawn
 * so.
 */
export type LivePicture = (
  entry: ReadableScene,
  beat: number,
) => ReactNode | null;

const GLYPHS = {
  slide: Presentation,
  image: Image,
  video: Film,
  diagram: Workflow,
  illustration: Shapes,
  chart: ChartLine,
  whiteboard: Shapes,
  "document-excerpt": FileText,
  demo: Globe,
};

export function StaticScene({
  scene,
  adapterFor,
  beat,
}: {
  scene: ReadableScene;
  adapterFor: PreviewAdapterFor;
  /** DG-412: the build to show (0-based); the whole slide (its last build) when not given. */
  beat?: number;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">(
    "loading",
  );
  useEffect(() => {
    const abort = new AbortController();
    const adapter = adapterFor(scene);
    const container = document.createElement("div");
    container.className = "size-full";
    host.current?.append(container);
    setStatus("loading");
    void (async () => {
      try {
        await adapter.load(abort.signal);
        if (abort.signal.aborted) return;
        await adapter.render(container);
        if (abort.signal.aborted) return;
        // A still preview shows one build, never a sequence of entrance animations: the whole
        // slide unless a build is asked for (the presenter's "Next press").
        const last = Math.max(0, (adapter.beats?.count() ?? 1) - 1);
        adapter.beats?.goTo(beat === undefined ? last : Math.min(beat, last));
        adapter.pause();
        setStatus("ready");
      } catch {
        if (!abort.signal.aborted) setStatus("failed");
      }
    })();
    return () => {
      abort.abort();
      // After this commit: a slide adapter unmounts its own React root, and unmounting a root
      // while React renders (a preview swapped or a map card zoomed away) logs a race warning.
      setTimeout(() => {
        adapter.dispose();
        container.remove();
      }, 0);
    };
  }, [scene, adapterFor, beat]);
  return (
    <div className="absolute inset-0" data-preview-state={status}>
      <div
        ref={host}
        inert
        aria-hidden="true"
        className="size-full overflow-hidden"
      />
      {status === "loading" ? (
        <Skeleton className="absolute inset-0 rounded-none" />
      ) : null}
      {status === "failed" ? (
        <span className="absolute inset-0 grid place-items-center bg-muted p-3 text-caption text-muted-foreground">
          Preview unavailable
        </span>
      ) : null}
    </div>
  );
}

/**
 * DG-412 (RS-32 v2 target-24 to target-26): the frame of the presenter's "Next press", the place
 * the next press shows, at its build. A 16:9 frame with one hairline; a slide, an image or a chart is
 * drawn still (`StaticScene` at that build), a diagram or illustration by the figure renderer as the
 * stage shows it, at that build's step (`livePicture`, so a server without a thumbnail service
 * still shows it: the scene a detour returns to is often one; never the scene adapter, since
 * the stage holds the one live canvas), a demo as its poster card (DG-449: the still preview
 * adapter draws title, site and an Atlas poster, never a frame), any other scene by its picture
 * or its glyph and title. A picture that cannot be drawn leaves the glyph and title in view: the
 * picture's layer has no fill of its own (DG-449: it hid them, an empty grey box).
 */
export function NextPressFrame({
  scene,
  beat,
  adapterFor,
  picture,
  livePicture,
}: {
  scene: ManifestScene | undefined;
  beat: number;
  adapterFor?: PreviewAdapterFor;
  picture?: ScenePicture;
  livePicture?: LivePicture;
}) {
  const readable = scene && !isPlaceholder(scene) ? scene : null;
  const title = readable
    ? plainSlideText(readable.title)
    : scene
      ? "Content unavailable"
      : "";
  const Glyph = readable ? GLYPHS[readable.type] : Lock;
  const renders =
    readable &&
    adapterFor &&
    (readable.type === "slide" ||
      readable.type === "image" ||
      readable.type === "chart" ||
      readable.type === "demo");
  const live =
    readable && !renders ? (livePicture?.(readable, beat) ?? null) : null;
  const still =
    live ?? (readable && picture ? picture(readable.id, 420) : null);
  return (
    <div
      data-slot="present-preview-next"
      data-scene={scene?.id}
      data-beat={beat}
      className="relative aspect-video w-full max-w-[420px] overflow-hidden rounded-md border border-border bg-muted"
    >
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-3 text-center text-muted-foreground">
        <Glyph aria-hidden="true" className="size-6" />
        <span className="line-clamp-2 text-caption">{title}</span>
      </div>
      {renders ? (
        <StaticScene
          key={`${readable.id}:${beat}`}
          scene={readable}
          adapterFor={adapterFor}
          beat={beat}
        />
      ) : still ? (
        <div className="absolute inset-0 [&_img]:object-contain">{still}</div>
      ) : null}
    </div>
  );
}
