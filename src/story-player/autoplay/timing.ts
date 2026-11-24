/**
 * DG-371 (RS-32 autoplay contract sections 1 and 2): how long a scene shows when a session plays
 * the story by itself, and how the session asks for it. Pure: no DOM, no timers.
 *
 * - `sceneSeconds`: the scene's `duration`, else the story's `defaults.duration`, else 8 seconds.
 *   A value that is not whole seconds from 1 to 300 is skipped (the server already leaves it out
 *   of the manifest, with warning L-414; this guards an older or hand-made manifest).
 * - `pressMilliseconds`: the scene's time shared equally over its presses (the entry is the
 *   first), never shorter than one second a press.
 * - `autoplayOf(hash)`: `&autoplay` plays once and stops on the last stop, `&autoplay=loop`
 *   starts again at the route's first stop; anything else (`&autoplay=yes`) plays nothing by
 *   itself.
 */
export const AUTOPLAY_PARAM = "autoplay";
export const AUTOPLAY_SECONDS = Object.freeze({
  min: 1,
  max: 300,
  fallback: 8,
});

export interface AutoplayRequest {
  readonly loop: boolean;
}

function validSeconds(value: unknown): number | null {
  return typeof value === "number" &&
    Number.isInteger(value) &&
    value >= AUTOPLAY_SECONDS.min &&
    value <= AUTOPLAY_SECONDS.max
    ? value
    : null;
}

/** The seconds a whole scene shows: its own, the story's default, or 8. */
export function sceneSeconds(
  scene: { readonly duration?: unknown } | null | undefined,
  defaults?: { readonly duration?: unknown } | null,
): number {
  return (
    validSeconds(scene?.duration) ??
    validSeconds(defaults?.duration) ??
    AUTOPLAY_SECONDS.fallback
  );
}

/** One press's share of `seconds`, in whole milliseconds, at least one second. */
export function pressMilliseconds(seconds: number, presses: number): number {
  const count = Math.max(1, Math.floor(presses) || 1);
  return Math.max(1000, Math.round((seconds * 1000) / count));
}

/** The session's autoplay request in a story address, or null when it asks for none. */
export function autoplayOf(hash: string): AutoplayRequest | null {
  const parts = hash.split("&").slice(1);
  for (const part of parts) {
    if (part === AUTOPLAY_PARAM) return { loop: false };
    if (part === `${AUTOPLAY_PARAM}=loop`) return { loop: true };
  }
  return null;
}

export function isAutoplayHash(hash: string): boolean {
  return hash.startsWith("#story/") && autoplayOf(hash) !== null;
}
