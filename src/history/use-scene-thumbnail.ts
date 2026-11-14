/**
 * DG-226 milestone 5: one scene's picture state for a tile or a map card; asks the thumbnail
 * service (through the page's one queue) only once the element is near the viewport.
 */
import { useEffect, useRef, useState } from "react";
import { usePreviewVisible } from "../home/use-preview-visible";
import {
  createThumbnailSlot,
  thumbnailQueue,
  type ThumbnailState,
} from "./story-thumbnails";

/** One scene's picture state; asks only once the tile is near the viewport. */
export function useSceneThumbnail(
  documentId: string,
  revisionId: string,
  scene: string,
  width: number,
) {
  const { ref, visible } = usePreviewVisible();
  const [state, setState] = useState<ThumbnailState>({ status: "idle" });
  const slot = useRef<ReturnType<typeof createThumbnailSlot> | null>(null);
  useEffect(() => {
    setState({ status: "idle" });
    const next = createThumbnailSlot(
      thumbnailQueue(),
      { documentId, revisionId, scene, width },
      setState,
    );
    slot.current = next;
    return () => {
      next.dispose();
      if (slot.current === next) slot.current = null;
    };
  }, [documentId, revisionId, scene, width]);
  useEffect(() => {
    if (visible) slot.current?.show();
  }, [visible, documentId, revisionId, scene, width]);
  return { ref, state };
}
