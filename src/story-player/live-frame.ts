/**
 * The live frame of a canvas scene (owner report 2026-11-15): the presenter's window and the
 * audience window differ in size, so the presenter sends the area it shows in drawing units, and
 * the audience fits that area whole into its own box, centred. The audience then shows at least
 * everything the presenter sees, and the presenter's pointer lands on the same part of the drawing.
 */
import type { SceneFrame } from "./adapter";

export interface Viewport {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

export interface Box {
  readonly width: number;
  readonly height: number;
}

/** A frame with finite numbers and a positive size. */
export function isSceneFrame(value: unknown): value is SceneFrame {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const frame = value as Record<string, unknown>;
  return (
    Object.keys(frame).every((key) =>
      ["x", "y", "width", "height"].includes(key),
    ) &&
    [frame.x, frame.y, frame.width, frame.height].every(
      (n) => typeof n === "number" && Number.isFinite(n),
    ) &&
    (frame.width as number) > 0 &&
    (frame.height as number) > 0
  );
}

/** The area a viewport shows in a box of `box`'s size; null for an empty box or zoom. */
export function frameOfViewport(
  viewport: Viewport,
  box: Box,
): SceneFrame | null {
  if (!(box.width > 0 && box.height > 0 && viewport.zoom > 0)) return null;
  return {
    x: -viewport.x / viewport.zoom,
    y: -viewport.y / viewport.zoom,
    width: box.width / viewport.zoom,
    height: box.height / viewport.zoom,
  };
}

/** The viewport that shows `frame` whole in a box of `box`'s size, centred. */
export function viewportForFrame(frame: SceneFrame, box: Box): Viewport | null {
  if (!(box.width > 0 && box.height > 0) || !isSceneFrame(frame)) return null;
  const zoom = Math.min(box.width / frame.width, box.height / frame.height);
  return {
    x: box.width / 2 - (frame.x + frame.width / 2) * zoom,
    y: box.height / 2 - (frame.y + frame.height / 2) * zoom,
    zoom,
  };
}

/**
 * Where the presenter's frame sits inside a rectangle that shows it fitted and centred: the
 * rectangle the audience's pointer marker is placed against.
 */
export function fittedRect(
  rect: { left: number; top: number; width: number; height: number },
  aspect: number,
): { left: number; top: number; width: number; height: number } {
  if (!(aspect > 0) || !(rect.width > 0 && rect.height > 0)) return rect;
  const width = Math.min(rect.width, rect.height * aspect);
  const height = width / aspect;
  return {
    left: rect.left + (rect.width - width) / 2,
    top: rect.top + (rect.height - height) / 2,
    width,
    height,
  };
}

/** Two frames that differ by less than a hundredth of a drawing unit are the same. */
export function sameFrame(a: SceneFrame | null, b: SceneFrame | null): boolean {
  if (a === null || b === null) return a === b;
  return (
    Math.abs(a.x - b.x) < 0.01 &&
    Math.abs(a.y - b.y) < 0.01 &&
    Math.abs(a.width - b.width) < 0.01 &&
    Math.abs(a.height - b.height) < 0.01
  );
}
