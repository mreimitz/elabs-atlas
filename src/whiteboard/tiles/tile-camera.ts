/**
 * DG-537: where a board's tiles are on the screen, read from the camera the view and the editor
 * both set on one `<g data-slot="whiteboard-camera">`. No tile renders because the camera moved:
 * the camera's attribute is watched, a tile hears only when its place changes (far, near, small),
 * and the parts that keep their size on screen are moved by their own callback (`move`).
 */
import type { Rect } from "../../spec/whiteboard-source.mjs";
import type { TilePlace } from "./tile-loader";
import type { ViewTransform } from "../view-transform";

/** A tile narrower than this on screen shows its icon and name only. */
export const SMALL_TILE_PX = 120;
/** How often places are worked out while the camera moves. */
const PLACE_MS = 120;
/** How long a size must stay before it counts as chosen. */
const STILL_MS = 150;

/** The camera `transformAttribute` wrote. */
export function cameraOf(attribute: string | null): ViewTransform | null {
  const [x, y, k] = (attribute?.match(/-?\d+(?:\.\d+)?(?:e[-+]?\d+)?/g) ?? [])
    .slice(0, 3)
    .map(Number);
  return x === undefined || y === undefined || !k ? null : { x, y, k };
}

/** Near: within one viewport of what is shown, on every side. */
export function tilePlace(
  box: Rect,
  camera: ViewTransform,
  width: number,
  height: number,
): TilePlace {
  if (width <= 0 || height <= 0) return "far";
  const left = camera.x + box.x * camera.k;
  const top = camera.y + box.y * camera.k;
  const wide = box.w * camera.k;
  const high = box.h * camera.k;
  if (
    left > 2 * width ||
    left + wide < -width ||
    top > 2 * height ||
    top + high < -height
  )
    return "far";
  return wide < SMALL_TILE_PX ? "small" : "near";
}

export interface CameraWatch {
  /** Runs at once, and with every change of the camera. */
  readonly move?: (camera: ViewTransform) => void;
  /** Runs at once and when a moving camera settles for a moment, with the viewport's size. */
  readonly settle?: (
    camera: ViewTransform,
    width: number,
    height: number,
  ) => void;
}

interface Watcher {
  readonly watches: Set<CameraWatch>;
  readonly tell: (watch: CameraWatch) => void;
  /** Whether a pointer is held down anywhere on the page. */
  readonly pressed: () => boolean;
  readonly stop: () => void;
}

const watchers = new WeakMap<Element, Watcher>();

function watcherOf(camera: Element): Watcher {
  const held = watchers.get(camera);
  if (held) return held;
  const watches = new Set<CameraWatch>();
  const viewport = camera.closest("svg") ?? camera;
  let now = cameraOf(camera.getAttribute("transform"));
  let size = viewport.getBoundingClientRect();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const settle = () => {
    timer = null;
    if (!now) return;
    for (const watch of [...watches])
      watch.settle?.(now, size.width, size.height);
  };
  const soon = () => {
    timer ??= setTimeout(settle, PLACE_MS);
  };
  const moved = new MutationObserver(() => {
    now = cameraOf(camera.getAttribute("transform"));
    if (!now) return;
    for (const watch of [...watches]) watch.move?.(now);
    soon();
  });
  moved.observe(camera, { attributes: true, attributeFilter: ["transform"] });
  const resized =
    typeof ResizeObserver === "function"
      ? new ResizeObserver(() => {
          size = viewport.getBoundingClientRect();
          soon();
        })
      : null;
  resized?.observe(viewport);
  const down = new Set<number>();
  const press = (event: PointerEvent) => {
    if (event.isPrimary) down.clear();
    down.add(event.pointerId);
  };
  const release = (event: PointerEvent) => down.delete(event.pointerId);
  const away = () => down.clear();
  // The end of a press can get lost (a pen or finger the system took over, a native drag): a
  // pointer moving with nothing pressed, or a new first finger, says that it is over. A palm beside
  // a pen says so too, wrongly: the pen's next move, still pressed, puts it back.
  const moves = (event: PointerEvent) => {
    if (event.buttons === 0) away();
    else down.add(event.pointerId);
  };
  window.addEventListener("pointerdown", press, true);
  window.addEventListener("pointerup", release, true);
  window.addEventListener("pointercancel", release, true);
  window.addEventListener("pointermove", moves, true);
  window.addEventListener("dragend", away, true);
  window.addEventListener("drop", away, true);
  window.addEventListener("blur", away);
  const watcher: Watcher = {
    watches,
    pressed: () => down.size > 0,
    tell(watch) {
      // The editor may have set the camera in this same commit.
      now = cameraOf(camera.getAttribute("transform")) ?? now;
      if (!now) return;
      watch.move?.(now);
      watch.settle?.(now, size.width, size.height);
    },
    stop() {
      moved.disconnect();
      resized?.disconnect();
      window.removeEventListener("pointerdown", press, true);
      window.removeEventListener("pointerup", release, true);
      window.removeEventListener("pointercancel", release, true);
      window.removeEventListener("pointermove", moves, true);
      window.removeEventListener("dragend", away, true);
      window.removeEventListener("drop", away, true);
      window.removeEventListener("blur", away);
      if (timer !== null) clearTimeout(timer);
      watchers.delete(camera);
    },
  };
  watchers.set(camera, watcher);
  return watcher;
}

/** Watches the camera element until the returned function is called. */
export function watchCamera(camera: Element, watch: CameraWatch): () => void {
  const watcher = watcherOf(camera);
  watcher.watches.add(watch);
  watcher.tell(watch);
  return () => {
    watcher.watches.delete(watch);
    // A tile being resized leaves and comes back in one step: the watcher that knows the pointer is
    // down stays for it, also when the tile is the only one.
    queueMicrotask(() => {
      if (watcher.watches.size === 0 && watchers.get(camera) === watcher)
        watcher.stop();
    });
  };
}

/**
 * Runs `task` once nothing is being dragged or resized: after a moment, and not before the pointer
 * is let go. The returned function calls it off.
 */
export function whenStill(camera: Element, task: () => void): () => void {
  let timer = setTimeout(function check() {
    if (watchers.get(camera)?.pressed()) timer = setTimeout(check, STILL_MS);
    else task();
  }, STILL_MS);
  return () => clearTimeout(timer);
}
