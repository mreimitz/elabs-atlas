/**
 * DG-534: where the camera was on each board this session, so switching between the board view and
 * its editor (Edit and Done) keeps the place a person panned or zoomed to. Both canvases read and
 * write it by the same key (the document path); nothing is stored beyond the page's memory.
 */
import type { ViewTransform } from "./view-transform";

/** Boards remembered at most; the least recently moved one is forgotten first. */
const LIMIT = 32;
const cameras = new Map<string, ViewTransform>();

export function rememberCamera(key: string, camera: ViewTransform): void {
  cameras.delete(key);
  cameras.set(key, camera);
  if (cameras.size > LIMIT) {
    const oldest = cameras.keys().next().value;
    if (oldest !== undefined) cameras.delete(oldest);
  }
}

/** The camera last shown for `key`; null when none (or no key). */
export function recallCamera(key: string | undefined): ViewTransform | null {
  return key === undefined ? null : (cameras.get(key) ?? null);
}
