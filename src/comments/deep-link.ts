/**
 * DG-207 — a link to one comment thread: the asset's own hash plus `&comment=<threadId>`
 * (`#m/doc/<id>&comment=<threadId>`). Opening it opens the asset, the Comments panel and the
 * thread, and focuses its anchor (`diagram-comments.tsx` reads it once per page). The route
 * parser ignores the extra part, so the asset opens as it always does; the part is dropped from
 * the address once the thread is open, so a later Back or reload does not open it again.
 *
 * Pure string work, no DOM: the caller passes `location.hash` and writes the result.
 */

export const COMMENT_PARAM = "comment";

/** A thread id as the server gives it: a UUID. Anything else is not a comment link. */
const THREAD_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const parts = (hash: string) =>
  hash
    .replace(/^#/, "")
    .split("&")
    .filter((part) => part !== "");

/** The thread a hash names, or `null`. */
export function commentFromHash(hash: string): string | null {
  const part = parts(hash).find((p) => p.startsWith(`${COMMENT_PARAM}=`));
  if (!part) return null;
  const id = decodeURIComponent(part.slice(COMMENT_PARAM.length + 1));
  return THREAD_ID.test(id) ? id.toLowerCase() : null;
}

/** `hash` with its comment part removed (the rest kept in order). */
export function withoutComment(hash: string): string {
  const kept = parts(hash).filter((p) => !p.startsWith(`${COMMENT_PARAM}=`));
  return kept.length === 0 ? "" : `#${kept.join("&")}`;
}

/** `assetHash` (the asset's own route, `toHash(…)`) opening `threadId`. */
export function withComment(assetHash: string, threadId: string): string {
  const base = withoutComment(assetHash);
  return `${base === "" ? "#" : base}&${COMMENT_PARAM}=${encodeURIComponent(threadId)}`;
}

/** The full URL of a thread, for Copy link: `origin + pathname + hash`. */
export function commentUrl(
  location: Pick<Location, "origin" | "pathname">,
  assetHash: string,
  threadId: string,
): string {
  return `${location.origin}${location.pathname}${withComment(assetHash, threadId)}`;
}
