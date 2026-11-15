/** Static neighbouring scenes: previewing never changes navigation or mounts playable media. */
import { useEffect, useRef, useState } from "react";
import { Skeleton } from "@elabs-ai/components-ui";
import {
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

const GLYPHS = {
  slide: Presentation,
  image: Image,
  video: Film,
  diagram: Workflow,
  illustration: Shapes,
  "document-excerpt": FileText,
  demo: Globe,
};

export function StaticScene({
  scene,
  adapterFor,
}: {
  scene: ReadableScene;
  adapterFor: PreviewAdapterFor;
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
        // A still preview shows the whole slide, never a sequence of entrance animations.
        adapter.beats?.goTo(Math.max(0, adapter.beats.count() - 1));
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
  }, [scene, adapterFor]);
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

export function PresenterPreview({
  direction,
  scene,
  adapterFor,
  picture,
}: {
  direction: "previous" | "next";
  scene: ManifestScene | undefined;
  adapterFor?: PreviewAdapterFor;
  picture?: ScenePicture;
}) {
  const title = scene
    ? isPlaceholder(scene)
      ? "Content unavailable"
      : plainSlideText(scene.title)
    : direction === "previous"
      ? "No previous scene"
      : "End of story";
  const readable = scene && !isPlaceholder(scene) ? scene : null;
  const Glyph = readable ? GLYPHS[readable.type] : scene ? Lock : Presentation;
  const renders =
    readable &&
    adapterFor &&
    (readable.type === "slide" || readable.type === "image");
  return (
    <section
      data-slot={`present-preview-${direction}`}
      data-scene={scene?.id}
      className="flex h-full min-h-0 min-w-0 flex-col"
    >
      <h2 className="mb-2 shrink-0 text-caption font-semibold text-muted-foreground">
        {direction === "previous" ? "Previous scene" : "Next scene"}
      </h2>
      <div className="relative min-h-0 flex-1 overflow-hidden rounded-md border border-border bg-muted">
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-3 text-center text-muted-foreground">
          <Glyph aria-hidden="true" className="size-6" />
          <span className="line-clamp-2 text-caption">{title}</span>
        </div>
        {renders ? (
          <StaticScene
            key={readable.id}
            scene={readable}
            adapterFor={adapterFor}
          />
        ) : readable && picture ? (
          <div className="absolute inset-0 [&_img]:object-contain">
            {picture(readable.id, 360)}
          </div>
        ) : null}
      </div>
      {scene ? (
        <p
          className="mt-2 shrink-0 truncate text-caption font-medium"
          title={title}
        >
          {title}
        </p>
      ) : null}
    </section>
  );
}
