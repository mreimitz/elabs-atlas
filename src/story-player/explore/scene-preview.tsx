/**
 * The story page's scene pictures (DG-360, DG-361): a scene's type face and a lazily drawn
 * thumbnail. An off-screen preview never starts a thumbnail request; a restricted scene shows a
 * lock and "Content unavailable", never its title or picture; no live media ever plays here.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ChartLine,
  FileText,
  Image as ImageIcon,
  Lock,
  MonitorPlay,
  Presentation,
  Shapes,
  Video,
  Workflow,
} from "lucide-react";
import type { SceneKey, SceneType } from "../manifest";
import { EXPLORE_LABELS, type EntrancePreview } from "./explore-model";

export const TYPE_FACES: Record<
  SceneType,
  { icon: typeof Presentation; name: string }
> = {
  slide: { icon: Presentation, name: "Slide" },
  diagram: { icon: Workflow, name: "Diagram" },
  illustration: { icon: Shapes, name: "Illustration" },
  chart: { icon: ChartLine, name: "Chart" },
  whiteboard: { icon: Shapes, name: "Whiteboard" },
  "document-excerpt": { icon: FileText, name: "Document excerpt" },
  image: { icon: ImageIcon, name: "Image" },
  demo: { icon: MonitorPlay, name: "Web demo" },
  video: { icon: Video, name: "Video" },
};

/** The host supplies permission-aware scene thumbnails, never live media playback. */
export type ScenePicture = (key: SceneKey, width: number) => ReactNode;

/** An off-screen preview never starts a thumbnail request. A failed picture leaves its label. */
export function ScenePreview({
  scene,
  picture,
  width = 400,
  className,
}: {
  scene: EntrancePreview;
  picture?: ScenePicture;
  width?: number;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(
    () => typeof IntersectionObserver === "undefined",
  );
  useEffect(() => {
    if (visible || !ref.current || typeof IntersectionObserver === "undefined")
      return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "200px" },
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [visible]);
  const face = scene.type ? TYPE_FACES[scene.type] : null;
  const Icon = scene.title === null ? Lock : (face?.icon ?? Presentation);
  return (
    <span
      ref={ref}
      data-slot="explore-scene-preview"
      aria-hidden="true"
      className={
        className ??
        "relative flex aspect-video w-full min-w-0 items-center justify-center overflow-hidden border-b border-border bg-muted"
      }
    >
      <span className="flex min-w-0 flex-col items-center gap-3 px-5 text-center text-muted-foreground">
        <Icon className="size-6" />
        <span className="line-clamp-3 text-body font-medium break-words">
          {scene.title ?? EXPLORE_LABELS.restricted}
        </span>
      </span>
      {visible && scene.title !== null && picture ? (
        <span className="pointer-events-none absolute inset-0 overflow-hidden">
          {picture(scene.key, width)}
        </span>
      ) : null}
    </span>
  );
}
