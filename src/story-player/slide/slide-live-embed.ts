/**
 * DG-224: the live mode of a diagram embed (P16): the drawn diagram inside its region, panned by
 * dragging and zoomed by the wheel or a pinch, as the figure lightbox's viewer does
 * (`figure-zoom.ts`, its pure zoom model, shared). A double click toggles between the fit and
 * the picture's natural size. The picture is laid out at its zoomed size (never scaled as a
 * bitmap), so the diagram stays sharp.
 *
 * - Only pointer and wheel input inside the embed's own viewport: no key is bound (the story
 *   controller owns every key, DG-289), and Tab never reaches the slide (`SlideStage`).
 * - The slide's canvas is scaled to its stage (`--sv-scale`), so pointer positions are read in
 *   canvas pixels: screen offset divided by the viewport's on-screen scale.
 * - A live embed opens fitted, which is also what a render, a thumbnail and print show (the
 *   stage attaches nothing in `mode="render"`, and print resets to the fit).
 *
 * DOM only, React-free; `attachLiveEmbeds` returns the detach function.
 */
import {
  FIT,
  clampPlacement,
  fittedSize,
  pinched,
  toggledZoom,
  wheelFactor,
  zoomAbout,
  type Size,
  type ZoomState,
} from "../../managed/figures/figure-zoom";
import { LIVE_EMBED_SELECTOR } from "./slide-embeds";

interface QueryRoot {
  querySelectorAll(selector: string): ArrayLike<Element>;
}

/** Lays the picture out for `state` in a view of `view` canvas pixels. */
function place(
  picture: HTMLElement,
  state: ZoomState,
  view: Size,
  natural: Size,
) {
  const fitted = fittedSize(view, natural);
  picture.style.width = `${fitted.width * state.zoom}px`;
  picture.style.height = `${fitted.height * state.zoom}px`;
  picture.style.transform = `translate(${state.x}px, ${state.y}px)`;
}

/** Makes one live embed's viewport pannable and zoomable; returns its detach function. */
export function attachLiveEmbed(viewport: HTMLElement): () => void {
  const picture = viewport.querySelector<HTMLImageElement>(
    '[data-part="picture"]',
  );
  if (!picture) return () => undefined;
  const natural: Size = {
    width: Number(picture.getAttribute("width")) || 1,
    height: Number(picture.getAttribute("height")) || 1,
  };
  const view = (): Size => ({
    width: viewport.clientWidth || 1,
    height: viewport.clientHeight || 1,
  });
  let state: ZoomState = clampPlacement(FIT, view(), natural);
  const set = (next: ZoomState) => {
    state = clampPlacement(next, view(), natural);
    viewport.setAttribute("data-zoom", state.zoom.toFixed(3));
    place(picture, state, view(), natural);
  };
  set(FIT);

  /** A pointer's position in canvas pixels inside the viewport. */
  const at = (event: { clientX: number; clientY: number }) => {
    const rect = viewport.getBoundingClientRect();
    const scale = rect.width / (viewport.clientWidth || 1) || 1;
    return {
      x: (event.clientX - rect.left) / scale,
      y: (event.clientY - rect.top) / scale,
    };
  };

  const pointers = new Map<number, { x: number; y: number }>();
  let gesture: {
    origin: ZoomState;
    from: { x: number; y: number };
    distance: number;
  } | null = null;
  const centre = () => {
    const all = [...pointers.values()];
    const x = all.reduce((sum, p) => sum + p.x, 0) / all.length;
    const y = all.reduce((sum, p) => sum + p.y, 0) / all.length;
    const [a, b] = all;
    const distance = a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
    return { x, y, distance };
  };
  const begin = () => {
    const c = centre();
    gesture = { origin: state, from: { x: c.x, y: c.y }, distance: c.distance };
  };

  const down = (event: PointerEvent) => {
    if (event.button !== 0 && event.pointerType === "mouse") return;
    viewport.setPointerCapture?.(event.pointerId);
    pointers.set(event.pointerId, at(event));
    viewport.setAttribute("data-dragging", "");
    begin();
    event.preventDefault();
  };
  const move = (event: PointerEvent) => {
    if (!pointers.has(event.pointerId) || !gesture) return;
    pointers.set(event.pointerId, at(event));
    const c = centre();
    const scale =
      gesture.distance > 0 && c.distance > 0
        ? c.distance / gesture.distance
        : 1;
    set(pinched(gesture.origin, scale, gesture.from, c, view(), natural));
  };
  const up = (event: PointerEvent) => {
    if (!pointers.delete(event.pointerId)) return;
    if (pointers.size) begin();
    else {
      gesture = null;
      viewport.removeAttribute("data-dragging");
    }
  };
  const wheel = (event: WheelEvent) => {
    event.preventDefault();
    const p = at(event);
    set(
      zoomAbout(
        state,
        state.zoom * wheelFactor(event),
        p.x,
        p.y,
        view(),
        natural,
      ),
    );
  };
  const double = (event: MouseEvent) => {
    const p = at(event);
    set(
      zoomAbout(
        state,
        toggledZoom(state, view(), natural),
        p.x,
        p.y,
        view(),
        natural,
      ),
    );
  };
  const resize =
    typeof ResizeObserver === "function"
      ? new ResizeObserver(() => set(state))
      : null;
  resize?.observe(viewport);
  const print = () => set(FIT);
  const win = viewport.ownerDocument.defaultView;

  viewport.addEventListener("pointerdown", down);
  viewport.addEventListener("pointermove", move);
  viewport.addEventListener("pointerup", up);
  viewport.addEventListener("pointercancel", up);
  viewport.addEventListener("wheel", wheel, { passive: false });
  viewport.addEventListener("dblclick", double);
  win?.addEventListener("beforeprint", print);
  return () => {
    viewport.removeEventListener("pointerdown", down);
    viewport.removeEventListener("pointermove", move);
    viewport.removeEventListener("pointerup", up);
    viewport.removeEventListener("pointercancel", up);
    viewport.removeEventListener("wheel", wheel);
    viewport.removeEventListener("dblclick", double);
    win?.removeEventListener("beforeprint", print);
    resize?.disconnect();
  };
}

/**
 * Mounts the real canvas over one live embed's viewport (`managed/figures/live-canvas-mount.tsx`) and returns its
 * unmount function, or null to keep the picture's own pan and zoom.
 */
export type LiveEmbedMount = (viewport: HTMLElement) => (() => void) | null;

/**
 * Attaches every live embed of a rendered slide; returns the function that detaches them. With
 * `mount`, an embed whose canvas it mounts pans and zooms in that canvas instead of the picture.
 */
export function attachLiveEmbeds(
  root: QueryRoot,
  mount?: LiveEmbedMount,
): () => void {
  const detach = Array.from(
    root.querySelectorAll(`${LIVE_EMBED_SELECTOR} [data-part="viewport"]`),
  ).map(
    (viewport) =>
      mount?.(viewport as HTMLElement) ??
      attachLiveEmbed(viewport as HTMLElement),
  );
  return () => {
    for (const off of detach) off();
  };
}
