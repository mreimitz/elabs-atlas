import { useEffect, useId, useRef } from "react";
// P4: flow does not export its engine's imperative store; no React rerender per camera frame.
import {
  Background,
  BackgroundVariant,
  useStoreApi,
  type ReactFlowState,
} from "@xyflow/react";
import { haloRects, type HaloPlan } from "./dot-halo";
import { organicMaskUrl, organicPlan } from "./organic-halo";

/**
 * The canvas paper (owner, 2026-10-04): a dot grid that stays visible around the drawing and
 * fades out beyond its outermost boxes and zones, the fade wandering around them (owner
 * 2026-10-18, `organic-halo.ts`). Render it as a `CanvasShell` child with the
 * shell's own `background={false}`. The mask is redrawn only when a top-level box moves or
 * resizes; panning and zooming only move it. Like the shell's grid it sits outside the
 * renderer, so no export or thumbnail carries it.
 */
export function DotGround() {
  const anchor = useRef<HTMLSpanElement>(null);
  // Every React Flow instance names its pattern `pattern-1`; the lenses mount two at once, and
  // `url(#pattern-1)` resolved to the first, so a lens drew its dots from the other, hidden one.
  const id = `dot-ground-${useId().replace(/[^\w-]/g, "")}`;
  const store = useStoreApi();
  useEffect(() => {
    const svg = anchor.current
      ?.closest(".react-flow")
      ?.querySelector<SVGSVGElement>(".react-flow__background.dot-ground");
    if (!svg) return;
    let plan: HaloPlan | null = null;
    let rects = haloRects([]);
    let outline = "";
    let frame = 0;
    const place = ([x, y, zoom]: ReactFlowState["transform"]) => {
      if (!plan) return;
      svg.style.maskPosition = `${x + plan.x * zoom}px ${y + plan.y * zoom}px`;
      svg.style.maskSize = `${plan.width * plan.unit * zoom}px ${plan.height * plan.unit * zoom}px`;
    };
    const paint = () => {
      frame = 0;
      // Owner 2026-10-18: the fade wanders around the drawing (`organic-halo.ts`) rather than
      // tracing its outline, as the pages desk's paper does.
      plan = organicPlan(rects);
      if (!plan) {
        svg.style.visibility = "";
        return;
      }
      const mask = organicMaskUrl(rects, plan);
      if (!mask) return;
      svg.style.maskImage = `url(${mask})`;
      place(store.getState().transform);
      svg.style.visibility = "visible";
    };
    const sync = (state: ReactFlowState) => {
      const next = haloRects(state.nodeLookup.values());
      const key = next
        .map((r) => `${r.x},${r.y},${r.width},${r.height}`)
        .join(";");
      if (key !== outline) {
        outline = key;
        rects = next;
        frame ||= requestAnimationFrame(paint);
      }
      place(state.transform);
    };
    sync(store.getState());
    const unsubscribe = store.subscribe(sync);
    return () => {
      unsubscribe();
      cancelAnimationFrame(frame);
    };
  }, [store]);
  return (
    <>
      <Background
        id={id}
        className="dot-ground"
        variant={BackgroundVariant.Dots}
        // Owner, 2026-10-04: a little denser than the shell's 20. DG-285 (RS-24): the dot
        // is smaller and its ink lighter (index.css), the owner's pitch kept.
        gap={16}
        size={1.25}
        color="var(--dot-ground-ink)"
      />
      <span ref={anchor} hidden data-diagram-export="exclude" />
    </>
  );
}
