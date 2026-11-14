/**
 * DG-96 T4 — what a tree canvas draws for a sibling reorder (`use-tree-reorder.ts`): the insertion
 * bar where a dragged card would land, in drawing coordinates above every card (the marketecture
 * bar's look: `bg-primary`, 4 px, rounded; turned along the radius in a radial tree), and the one
 * polite live region that says where a card went ("Analytics moved to position 2 of 5, after Data
 * integration."). The bar is decorative and left out of an export; nothing is drawn on a read-only
 * canvas, where no drag starts.
 */
// P4: viewport portal is the supported React Flow projection seam, not re-exported by flow.
import { ViewportPortal } from "@xyflow/react";
import { useDiagram } from "../state/diagram-store";
import { guideFor, treeDocKey, useTreeReorderState } from "./use-tree-reorder";

export function TreeReorderGuide() {
  // Only the bar drawn for this document: a gesture cut short never leaves one on the next.
  const doc = useDiagram(treeDocKey);
  const guide = useTreeReorderState((s) => guideFor(s, doc));
  if (!guide) return null;
  return (
    <ViewportPortal>
      <div
        aria-hidden="true"
        data-slot="tree-reorder-guide"
        data-diagram-export="exclude"
        className="pointer-events-none absolute rounded-full bg-primary shadow-sm"
        style={{
          left: guide.x,
          top: guide.y,
          width: guide.width,
          height: guide.height,
          transform: guide.rotate ? `rotate(${guide.rotate}deg)` : undefined,
          transformOrigin: "center",
          zIndex: 1100,
        }}
      />
    </ViewportPortal>
  );
}

export function TreeReorderStatus() {
  const text = useTreeReorderState((s) => s.text);
  const key = useTreeReorderState((s) => s.key);
  // A new node per announcement (`key`): the same words twice in a row are announced twice.
  return (
    <div
      data-slot="tree-reorder-status"
      role="status"
      aria-live="polite"
      className="sr-only"
    >
      <span key={key}>{text}</span>
    </div>
  );
}
