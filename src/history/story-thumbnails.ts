/**
 * DG-226 milestone 5 (history and compare): the client of the thumbnail service
 * (`GET /api/v1/stories/{documentId}/thumbnail?scene=&width=&revision=`, getStoryThumbnail).
 * React free, so tests drive it with a fake fetch and object URLs.
 *
 * - Each picture is a render job on the server, so a page asks at most `limit` (2) at once; the
 *   rest wait their turn in the order they were asked.
 * - Nothing is kept: every request is `cache: "no-store"` (the route answers no-store too) and a
 *   picture lives as an object URL only while its tile is shown; disposing a slot revokes it.
 * - Lazy: a slot asks nothing until `show()` (its tile came near the viewport).
 * - A failure (a 503 without a render service, a 404, a network error, an answer that is no
 *   image) is `failed` with its HTTP status (0 for the network); the tile then draws its sketch.
 *   A restricted scene is no failure: the service answers its placeholder picture as a PNG.
 */

export interface ThumbnailRequest {
  documentId: string;
  /** The story revision drawn (the head draft is its own revision id). */
  revisionId: string;
  /** The scene's runtime key on that revision's default route. */
  scene: string;
  /** 320 to 960 px; the server snaps it up to its next drawn width. */
  width: number;
}

export type ThumbnailState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; url: string }
  | { status: "failed"; code: number };

export const THUMBNAIL_LIMIT = 2;

/**
 * The route's address for one request. Without a revision it names the story's current
 * publication, the only version a person who may not author the story can ask for.
 */
export function thumbnailPath(
  request: Omit<ThumbnailRequest, "revisionId"> & { revisionId?: string },
): string {
  const query = new URLSearchParams({
    scene: request.scene,
    width: String(Math.min(960, Math.max(320, Math.round(request.width)))),
  });
  if (request.revisionId !== undefined)
    query.set("revision", request.revisionId.toLowerCase());
  return `/api/v1/stories/${encodeURIComponent(request.documentId)}/thumbnail?${query}`;
}

export interface ThumbnailQueueOptions {
  fetch?: typeof fetch;
  createObjectURL?: (blob: Blob) => string;
  revokeObjectURL?: (url: string) => void;
  limit?: number;
}

export interface ThumbnailQueue {
  /**
   * The picture of `request` as an object URL the caller owns (and revokes), or the failure.
   * An aborted request settles as `null` and keeps no URL.
   */
  load(
    request: ThumbnailRequest,
    signal: AbortSignal,
  ): Promise<{ url: string } | { code: number } | null>;
  revoke(url: string): void;
  /** For tests: requests running and waiting now. */
  running(): number;
  waiting(): number;
}

export function createThumbnailQueue(
  options: ThumbnailQueueOptions = {},
): ThumbnailQueue {
  const fetcher = options.fetch ?? ((...args) => globalThis.fetch(...args));
  const create =
    options.createObjectURL ?? ((blob: Blob) => URL.createObjectURL(blob));
  const revoke =
    options.revokeObjectURL ?? ((url: string) => URL.revokeObjectURL(url));
  const limit = Math.max(1, options.limit ?? THUMBNAIL_LIMIT);
  let active = 0;
  const queue: Array<() => void> = [];

  const next = () => {
    while (active < limit && queue.length > 0) queue.shift()!();
  };

  async function run(
    request: ThumbnailRequest,
    signal: AbortSignal,
  ): Promise<{ url: string } | { code: number } | null> {
    try {
      const response = await fetcher(thumbnailPath(request), {
        cache: "no-store",
        credentials: "same-origin",
        headers: { Accept: "image/png" },
        signal,
      });
      if (!response.ok)
        return signal.aborted ? null : { code: response.status };
      const blob = await response.blob();
      if (signal.aborted) return null;
      if (!blob.type.startsWith("image/")) return { code: response.status };
      return { url: create(blob) };
    } catch {
      return signal.aborted ? null : { code: 0 };
    }
  }

  return {
    load(request, signal) {
      return new Promise((resolve) => {
        if (signal.aborted) return resolve(null);
        let started = false;
        const start = () => {
          started = true;
          signal.removeEventListener("abort", drop);
          if (signal.aborted) {
            resolve(null);
            return;
          }
          active += 1;
          void run(request, signal).then((result) => {
            active -= 1;
            resolve(result);
            next();
          });
        };
        // Aborted while waiting: leave the line without asking the server.
        const drop = () => {
          if (started) return;
          const at = queue.indexOf(start);
          if (at >= 0) queue.splice(at, 1);
          resolve(null);
        };
        signal.addEventListener("abort", drop, { once: true });
        queue.push(start);
        next();
      });
    },
    revoke,
    running: () => active,
    waiting: () => queue.length,
  };
}

let shared: ThumbnailQueue | null = null;

/** The page's one queue (one limit for every tile on the page). */
export function thumbnailQueue(): ThumbnailQueue {
  shared ??= createThumbnailQueue();
  return shared;
}

/**
 * One tile's picture: idle until `show()`, then loading, then ready or failed (`onChange` hears
 * each). `dispose()` stops a request in flight or waiting and revokes the picture's URL.
 */
export function createThumbnailSlot(
  queue: ThumbnailQueue,
  request: ThumbnailRequest,
  onChange: (state: ThumbnailState) => void,
): { show(): void; dispose(): void } {
  const controller = new AbortController();
  let asked = false;
  let url: string | null = null;
  return {
    show() {
      if (asked || controller.signal.aborted) return;
      asked = true;
      onChange({ status: "loading" });
      void queue.load(request, controller.signal).then((result) => {
        if (!result) return;
        if ("url" in result) {
          if (controller.signal.aborted) {
            queue.revoke(result.url);
            return;
          }
          url = result.url;
          onChange({ status: "ready", url: result.url });
        } else if (!controller.signal.aborted)
          onChange({ status: "failed", code: result.code });
      });
    },
    dispose() {
      controller.abort();
      if (url) queue.revoke(url);
      url = null;
    },
  };
}
