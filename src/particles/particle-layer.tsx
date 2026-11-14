import { useEffect, useRef } from "react";
// P4: flow does not export its engine's imperative store; no React rerender per camera frame.
import { useStoreApi } from "@xyflow/react";
import { isZoneNode } from "../edges/zone-endpoint";
import { startParticles } from "./engine";
import { cardObstacles } from "./obstacles";
import { useParticlePreference } from "./preference";

/**
 * Above every node (React Flow gives a node `z-index` of its nesting depth, selection adds
 * 1000 only when `elevateNodesOnSelect` is on, and it is off) and below edge labels (1000).
 * Beneath the nodes layer, a zone's fill painted over the beams while its edge line still
 * showed: edges are elevated to their endpoints' depth, a canvas with no z-index was not.
 * Cards are cut out in the engine (`obstacles`), so a beam never crosses a card.
 */
export const PARTICLE_CANVAS_CLASS =
  "pointer-events-none absolute start-0 top-0 z-[999] origin-top-left";

/**
 * Whether the beams run at all: the layer is ready and the person has neither paused the flow
 * animation nor asked for reduced motion. Either stops every beam (no canvas, no clock).
 */
export function particlesRun(
  enabled: boolean,
  { paused, reduced }: { paused: boolean; reduced: boolean },
): boolean {
  return enabled && !paused && !reduced;
}

/** The beam canvas: never in an exported picture, never read aloud, never hit by the pointer. */
export function createParticleCanvas(doc: Document): HTMLCanvasElement {
  const canvas = doc.createElement("canvas");
  canvas.dataset.slot = "flow-particles";
  canvas.dataset.diagramExport = "exclude";
  canvas.setAttribute("aria-hidden", "true");
  canvas.className = PARTICLE_CANVAS_CLASS;
  return canvas;
}

/** HTML sibling of the nodes layer, above zones, cut out around cards. The bounded bitmap never receives input. */
export function ParticleLayer({ enabled }: { enabled: boolean }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const store = useStoreApi();
  const { paused, reduced } = useParticlePreference();
  useEffect(() => {
    const pane = anchor.current?.closest<HTMLElement>(".react-flow");
    const viewport = pane?.querySelector<HTMLElement>(".react-flow__viewport");
    const nodes = viewport?.querySelector<HTMLElement>(".react-flow__nodes");
    // DG-243: paused or reduced, a moving flow's line takes the accent (index.css).
    if (pane && enabled && (paused || reduced)) {
      pane.dataset.flowMotion = "still";
      return () => {
        delete pane.dataset.flowMotion;
      };
    }
    if (
      !particlesRun(enabled, { paused, reduced }) ||
      !pane ||
      !viewport ||
      !nodes
    )
      return;
    const canvas = createParticleCanvas(document);
    viewport.insertBefore(canvas, nodes);
    const dispose = startParticles({
      canvas,
      pane,
      viewport: () => store.getState().transform,
      obstacles: () =>
        cardObstacles(store.getState().nodeLookup.values(), isZoneNode),
    });
    return () => {
      dispose();
      canvas.remove();
    };
  }, [enabled, paused, reduced, store]);
  return <span ref={anchor} hidden data-diagram-export="exclude" />;
}
