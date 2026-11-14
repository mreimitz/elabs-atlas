/**
 * Rescore 1 (design critic fix 6): the hosted Explore opening's scene pictures. One scene of the
 * story revision the page reads, drawn by the thumbnail service (DG-226 milestone 5,
 * `useSceneThumbnail`: asked only near the viewport, through the page's one queue, the object URL
 * revoked when the picture goes). A skeleton while it is drawn, the picture when it comes, and
 * nothing when the service has none (a 503 without a render service, a 404 for a scene off the
 * default route): the opening's plain card under it stays in view.
 */
import type { Ref } from "react";
import { Skeleton } from "@elabs-ai/components-ui";
import { useSceneThumbnail } from "../../history/use-scene-thumbnail";
import type { ScenePicture } from "../explore/opening";

function HostedScenePicture({
  documentId,
  revisionId,
  scene,
  width,
}: {
  documentId: string;
  revisionId: string;
  scene: string;
  width: number;
}) {
  const { ref, state } = useSceneThumbnail(
    documentId,
    revisionId,
    scene,
    width,
  );
  return (
    <span
      ref={ref as unknown as Ref<HTMLSpanElement>}
      data-slot="explore-scene-picture"
      data-thumbnail={state.status}
      className="absolute inset-0 block"
    >
      {state.status === "ready" ? (
        <img
          src={state.url}
          alt=""
          className="size-full bg-card object-cover"
        />
      ) : state.status === "failed" ? null : (
        <Skeleton className="absolute inset-0 rounded-none" />
      )}
    </span>
  );
}

/** The picture source for one story revision; null without a revision (no picture to ask). */
export function hostedScenePicture(
  documentId: string,
  revisionId: string | undefined,
): ScenePicture | undefined {
  if (!revisionId) return undefined;
  return (scene, width) => (
    <HostedScenePicture
      documentId={documentId}
      revisionId={revisionId}
      scene={scene}
      width={width}
    />
  );
}
