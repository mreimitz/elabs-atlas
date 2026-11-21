/** Ephemeral pointing on the fitted slide, independent of React/navigation subscriptions. */
import type { PointerPoint } from "./channel";
import type { PresenterSession } from "./presenter-session";
import { pointerColourAt } from "./pointer-colour";
import { fittedRect } from "../live-frame";
import { SHOWN_SCENE } from "../stage/player-stage";

export const POINTER_HEARTBEAT_MS = 200;

const CANVAS_SCENE = '[data-slot="canvas-scene"]';

/**
 * The surface the pointer is placed on: the shown scene's fitted slide, or its diagram or
 * illustration canvas (owner report 2026-11-15: right-click pointing did nothing on a diagram),
 * never the scene still leaving during a transition (DG-367).
 */
export function currentSlide(stage: HTMLElement): HTMLElement | null {
  return stage.querySelector(
    `${SHOWN_SCENE} [aria-roledescription="slide"], ${SHOWN_SCENE} ${CANVAS_SCENE}`,
  );
}

export function normalizedPoint(
  rect: Pick<DOMRect, "left" | "top" | "width" | "height">,
  x: number,
  y: number,
): { x: number; y: number } | null {
  if (
    rect.width <= 0 ||
    rect.height <= 0 ||
    x < rect.left ||
    y < rect.top ||
    x > rect.left + rect.width ||
    y > rect.top + rect.height
  )
    return null;
  return { x: (x - rect.left) / rect.width, y: (y - rect.top) / rect.height };
}

/**
 * A clipped, noninteractive layer. Movement only changes this element's styles. On a canvas
 * scene, `liveAspect` (the audience window) gives the shape of the area the presenter shows; the
 * point is placed against that area fitted into the canvas, as the audience's camera fits it.
 */
export function mountPointerMarker(
  stage: HTMLElement,
  liveAspect?: () => number | null,
) {
  const doc = stage.ownerDocument;
  const layer = doc.createElement("div");
  layer.setAttribute("aria-hidden", "true");
  Object.assign(layer.style, {
    position: "absolute",
    pointerEvents: "none",
    overflow: "hidden",
    zIndex: "10",
  });
  const marker = doc.createElement("div");
  marker.dataset.slot = "story-pointer";
  marker.dataset.active = "false";
  marker.hidden = true;
  Object.assign(marker.style, {
    position: "absolute",
    pointerEvents: "none",
    borderRadius: "50%",
    transform: "translate(-50%, -50%)",
    boxSizing: "border-box",
    border: "1px solid var(--background)",
    boxShadow: "0 0 0 1px var(--foreground)",
  });
  const fill = doc.createElement("div");
  Object.assign(fill.style, {
    position: "absolute",
    inset: "0",
    borderRadius: "50%",
    opacity: "0.32",
    background: "currentColor",
  });
  marker.append(fill);
  layer.append(marker);
  stage.append(layer);
  let point: PointerPoint | null = null;
  const draw = () => {
    const slide = currentSlide(stage);
    const box = slide?.getBoundingClientRect();
    const aspect = slide?.matches(CANVAS_SCENE) ? liveAspect?.() : null;
    const rect = box && aspect ? fittedRect(box, aspect) : box;
    const visible = Boolean(point && rect && rect.width > 0 && rect.height > 0);
    marker.hidden = !visible;
    marker.dataset.active = String(visible);
    if (!point || !rect || !visible) return;
    const host = stage.getBoundingClientRect();
    Object.assign(layer.style, {
      left: `${rect.left - host.left}px`,
      top: `${rect.top - host.top}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
    });
    const diameter = Math.min(64, Math.max(16, rect.width * 0.03));
    Object.assign(marker.style, {
      left: `${point.x * rect.width}px`,
      top: `${point.y * rect.height}px`,
      width: `${diameter}px`,
      height: `${diameter}px`,
      color: point.color,
    });
    marker.dataset.x = String(point.x);
    marker.dataset.y = String(point.y);
  };
  const observer =
    typeof ResizeObserver === "undefined" ? null : new ResizeObserver(draw);
  observer?.observe(stage);
  doc.defaultView?.addEventListener("resize", draw);
  return {
    show(next: PointerPoint | null) {
      point = next;
      draw();
    },
    dispose() {
      observer?.disconnect();
      doc.defaultView?.removeEventListener("resize", draw);
      layer.remove();
    },
  };
}

/** Own one right-button gesture. Capture never reaches the presenter controls or embedded apps. */
export function mountPresenterPointer(session: PresenterSession) {
  const stage = session.stage;
  const doc = stage.ownerDocument;
  const win = doc.defaultView;
  if (!win) return () => {};
  const marker = mountPointerMarker(stage);
  let pointerId: number | null = null;
  let activeSlide: HTMLElement | null = null;
  let clientX = 0;
  let clientY = 0;
  let raf = 0;
  let heartbeat = 0;
  let resetting = false;
  const send = () => {
    if (pointerId === null || !activeSlide) return;
    const position = normalizedPoint(
      activeSlide.getBoundingClientRect(),
      clientX,
      clientY,
    );
    const point = position
      ? { ...position, color: pointerColourAt(activeSlide, clientX, clientY) }
      : null;
    if (currentSlide(stage) !== activeSlide || !session.pointer(point)) {
      cancel();
      return;
    }
    marker.show(point);
  };
  const cancel = () => {
    if (resetting) return;
    resetting = true;
    const captured = pointerId;
    pointerId = null;
    activeSlide = null;
    win.cancelAnimationFrame(raf);
    raf = 0;
    win.clearInterval(heartbeat);
    heartbeat = 0;
    marker.show(null);
    session.pointer(null);
    if (captured !== null && stage.hasPointerCapture?.(captured))
      stage.releasePointerCapture(captured);
    resetting = false;
  };
  const update = (event: PointerEvent) => {
    if (!activeSlide) return;
    clientX = event.clientX;
    clientY = event.clientY;
    if (!raf)
      raf = win.requestAnimationFrame(() => {
        raf = 0;
        send();
      });
  };
  const insideSlide = (event: MouseEvent) => {
    const slide = currentSlide(stage);
    return slide &&
      event.composedPath().includes(slide) &&
      normalizedPoint(
        slide.getBoundingClientRect(),
        event.clientX,
        event.clientY,
      )
      ? slide
      : null;
  };
  const down = (event: PointerEvent) => {
    if (event.button !== 2 || pointerId !== null) return;
    const slide = insideSlide(event);
    if (!slide) return;
    const snap = session.snapshot();
    if (
      snap.blank ||
      snap.ended ||
      snap.unavailable ||
      snap.displaced ||
      snap.busy
    )
      return;
    event.preventDefault();
    pointerId = event.pointerId;
    activeSlide = slide;
    stage.setPointerCapture?.(event.pointerId);
    update(event);
    heartbeat = win.setInterval(send, POINTER_HEARTBEAT_MS);
  };
  const move = (event: PointerEvent) => {
    if (event.pointerId !== pointerId) return;
    if (!(event.buttons & 2)) {
      cancel();
      return;
    }
    update(event);
  };
  const up = (event: PointerEvent) => {
    if (event.pointerId === pointerId && !(event.buttons & 2)) cancel();
  };
  const interrupted = (event: PointerEvent) => {
    if (event.pointerId === pointerId) cancel();
  };
  const menu = (event: MouseEvent) => {
    const slide = currentSlide(stage);
    if (
      pointerId !== null ||
      (slide &&
        normalizedPoint(
          slide.getBoundingClientRect(),
          event.clientX,
          event.clientY,
        ))
    )
      event.preventDefault();
  };
  const visibility = () => {
    if (doc.visibilityState === "hidden") cancel();
  };
  const unsubscribe = session.onPointerReset(cancel);
  stage.addEventListener("pointerdown", down, true);
  stage.addEventListener("pointermove", move, true);
  stage.addEventListener("lostpointercapture", interrupted);
  stage.addEventListener("contextmenu", menu, true);
  win.addEventListener("pointerup", up, true);
  win.addEventListener("pointercancel", interrupted, true);
  win.addEventListener("blur", cancel);
  win.addEventListener("pagehide", cancel);
  win.addEventListener("unload", cancel);
  doc.addEventListener("visibilitychange", visibility);
  return () => {
    cancel();
    unsubscribe();
    marker.dispose();
    stage.removeEventListener("pointerdown", down, true);
    stage.removeEventListener("pointermove", move, true);
    stage.removeEventListener("lostpointercapture", interrupted);
    stage.removeEventListener("contextmenu", menu, true);
    win.removeEventListener("pointerup", up, true);
    win.removeEventListener("pointercancel", interrupted, true);
    win.removeEventListener("blur", cancel);
    win.removeEventListener("pagehide", cancel);
    win.removeEventListener("unload", cancel);
    doc.removeEventListener("visibilitychange", visibility);
  };
}
