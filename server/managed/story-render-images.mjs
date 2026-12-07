import { logSafely } from "./http.mjs";
import { RenderJobError } from "./render-jobs.mjs";
import { THUMBNAIL_CACHE_TTL_MS } from "./story-exports.mjs";
import { createStoryRenderImageSeal } from "./token-seal.mjs";

/**
 * DG-227 story (verb render) images (owner decision 2026-11-07, "short-lived link"): each render's
 * `imageUrl` is a private link that shows that slide's picture for a few minutes, to the
 * person who asked only. Nothing new is drawn for it and no image travels inside an MCP reply.
 *
 * - `render({ actor, storyId, width, slides, step })` → `[imageUrl | null]` in `slides` order:
 *   story-exports.mjs `renderImages`, the PNG route render of the story's head
 *   (`revision-live`) through the same kept renders and shared PNG job as thumbnails, linked
 *   apart from them for 5 minutes from this call (DG-465), then one link per slide the render
 *   drew as a slide. A render too large to keep, or
 *   whose placed charts or diagrams changed while drawing (DG-575), gives no links (null).
 * - `serve({ actor, storyId, token })` → `{ png, width, height }` for
 *   `GET /api/v1/stories/{documentId}/render-image?token=` (routes/story-exports.mjs).
 *
 * A link's token is sealed claims (token-seal.mjs `createStoryRenderImageSeal`: the deployment's
 * ATLAS_CURSOR_KEYS keyring, its own HKDF info, AAD bound to the tenant and the asking person's
 * object ID), so its text names nothing in plain text. The claims bind the purpose
 * `story-render-image`, the person (principal ID), the story, the drawn revision, the slide, the
 * step, the width and the expiry: at most `STORY_RENDER_IMAGE_TTL_MS` after minting (the
 * linked render's lifetime, counted from the same call), and never after that render is
 * dropped. A link serves any number of loads, one after another or at once, while it lives. The link is bound to the person,
 * not to the credential: a link minted for an MCP call (personal API key) opens in that same
 * person's signed-in browser session, the only credential the /api routes accept.
 *
 * `serve` refuses, with one `not-found` whatever the reason (the reason goes only to the
 * `story-render-image-refused` log entry), a token that does not open for this person and
 * tenant (tampered, another person's, another kind of seal or a public cursor), another purpose
 * or version, an expired one, one for another story than the path's, a story the person may no
 * longer read at that revision (verb read's own read, `reads.getDocument` and
 * `reads.getRevision`, again at request time, then the manifest as the person), a head that has
 * moved on (checked before the head's plan is read), and a render no longer linked or whose plan
 * cannot be read again (422, 429). It never renders. The person may come with a browser session
 * or a personal API key (routes/story-exports.mjs); both carry the same principal and object ID.
 */

export const STORY_RENDER_IMAGE_PURPOSE = "story-render-image";
export const STORY_RENDER_IMAGE_VERSION = 1;
/** A link's longest life: the linked route render's own lifetime (5 minutes). */
export const STORY_RENDER_IMAGE_TTL_MS = THUMBNAIL_CACHE_TTL_MS;
/** The longest token accepted; a sealed link is about 400 characters. */
export const STORY_RENDER_IMAGE_TOKEN_MAX = 2048;
/** The story's views a link may name (story (verb render) draws the head). */
const VIEW = "revision-live";
const STEPS = Object.freeze(["last"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SCENE_KEY = /^[a-z][a-z0-9-]{0,63}(?:\/[a-z][a-z0-9-]{0,63}){0,8}$/;
const CLAIM_KEYS = Object.freeze(
  ["v", "p", "sub", "s", "r", "k", "t", "w", "exp"].sort(),
);

/** The origin-relative path of one link. */
export const storyRenderImagePath = (storyId, token) =>
  `/api/v1/stories/${storyId}/render-image?token=${token}`;

const notFound = () => new RenderJobError("not-found", 404);

/** A store refusal's code; the read services refuse with their StoreError subclass. */
const storeCode = (error) =>
  error?.name === "StoreError" || error?.name === "ManagedReadError"
    ? error.code
    : undefined;

export function createStoryRenderImages({
  keys,
  tenantId,
  exports,
  reads,
  origin,
  logger,
  clock = Date.now,
} = {}) {
  if (typeof tenantId !== "string" || !UUID.test(tenantId.toLowerCase()))
    throw new Error("Story render images require the tenant.");
  if (
    typeof exports?.renderImages !== "function" ||
    typeof exports?.keptImage !== "function"
  )
    throw new Error("Story render images require the story export service.");
  if (
    typeof reads?.getDocument !== "function" ||
    typeof reads?.getRevision !== "function"
  )
    throw new Error("Story render images require the read adapter.");
  const seal = createStoryRenderImageSeal(keys);
  const base = typeof origin === "string" && origin ? origin : "";
  const log = (entry) => logSafely(logger ?? (() => {}), entry);

  /** The uniform refusal; `reason` reaches the log only. */
  function refuse(reason) {
    log({ event: "story-render-image-refused", reason });
    return notFound();
  }

  function person(actor) {
    return {
      tenantId,
      objectId: typeof actor?.objectId === "string" ? actor.objectId : "",
    };
  }

  /** The claims of `token` for `actor`, or the reason they are refused. */
  function opened(actor, token) {
    if (
      typeof token !== "string" ||
      token.length < 1 ||
      token.length > STORY_RENDER_IMAGE_TOKEN_MAX
    )
      return { reason: "malformed" };
    const text = seal.open({ ...person(actor), sealed: token });
    if (text === null) return { reason: "unopened" };
    let claims;
    try {
      claims = JSON.parse(text);
    } catch {
      return { reason: "invalid-claims" };
    }
    if (
      claims === null ||
      typeof claims !== "object" ||
      Array.isArray(claims) ||
      Object.keys(claims).sort().join() !== CLAIM_KEYS.join()
    )
      return { reason: "invalid-claims" };
    if (claims.p !== STORY_RENDER_IMAGE_PURPOSE) return { reason: "purpose" };
    if (claims.v !== STORY_RENDER_IMAGE_VERSION) return { reason: "version" };
    if (
      typeof claims.s !== "string" ||
      !UUID.test(claims.s) ||
      typeof claims.r !== "string" ||
      !UUID.test(claims.r) ||
      typeof claims.k !== "string" ||
      !SCENE_KEY.test(claims.k) ||
      !STEPS.includes(claims.t) ||
      !Number.isSafeInteger(claims.w) ||
      !Number.isSafeInteger(claims.exp)
    )
      return { reason: "invalid-claims" };
    if (typeof actor?.id !== "string" || claims.sub !== actor.id)
      return { reason: "other-person" };
    if (clock() >= claims.exp) return { reason: "expired" };
    return { claims };
  }

  return Object.freeze({
    async render({ actor, storyId, width, slides, step = "last" } = {}) {
      if (!Array.isArray(slides) || !slides.length) return [];
      if (!STEPS.includes(step))
        throw new RenderJobError("invalid-request", 400);
      const drawn = await exports.renderImages({
        actor,
        storyId,
        view: VIEW,
        width,
      });
      const revisionId = String(drawn.manifest?.revisionId ?? "").toLowerCase();
      if (
        !drawn.pages ||
        !UUID.test(revisionId) ||
        typeof actor?.id !== "string" ||
        typeof actor?.objectId !== "string"
      )
        return slides.map(() => null);
      const story = String(drawn.manifest.story).toLowerCase();
      const exp = Math.min(
        clock() + STORY_RENDER_IMAGE_TTL_MS,
        drawn.expiresAt,
      );
      return slides.map((slideId) => {
        const page = drawn.pages.find(
          (item) => item.scene === slideId && item.kind === "slide",
        );
        if (!page || !SCENE_KEY.test(slideId)) return null;
        const token = seal.seal({
          ...person(actor),
          claims: JSON.stringify({
            v: STORY_RENDER_IMAGE_VERSION,
            p: STORY_RENDER_IMAGE_PURPOSE,
            sub: actor.id,
            s: story,
            r: revisionId,
            k: slideId,
            t: step,
            w: width,
            exp,
          }),
        });
        return `${base}${storyRenderImagePath(story, token)}`;
      });
    },

    async serve({ actor, storyId, token } = {}) {
      const { claims, reason } = opened(actor, token);
      if (!claims) throw refuse(reason);
      if (typeof storyId !== "string" || storyId.toLowerCase() !== claims.s)
        throw refuse("other-story");
      // verb read's own read, as the person, at the sealed revision.
      try {
        const found = await reads.getDocument({ actor, documentId: claims.s });
        if (found?.value?.kind !== "story") throw refuse("not-a-story");
        // A head that moved on is refused before its new plan is read, so an
        // invalid or oversized new head is the same 404, never its own error.
        if (String(found.value.headRevisionId ?? "").toLowerCase() !== claims.r)
          throw refuse("moved-head");
        await reads.getRevision({
          actor,
          documentId: claims.s,
          revisionId: claims.r,
        });
      } catch (error) {
        if (error instanceof RenderJobError) throw error;
        if (["not-found", "invalid-input"].includes(storeCode(error)))
          throw refuse("read-refused");
        throw error;
      }
      try {
        return await exports.keptImage({
          actor,
          storyId: claims.s,
          revisionId: claims.r,
          slideId: claims.k,
          view: VIEW,
          width: claims.w,
        });
      } catch (error) {
        if (error instanceof RenderJobError && error.code === "not-found")
          throw refuse("not-kept");
        // The head's plan could not be read again (invalid, too many pages)
        // or its manifest read was limited: a link answers nothing else.
        if (
          error instanceof RenderJobError &&
          (error.status === 422 || error.status === 429)
        )
          throw refuse("not-kept");
        throw error;
      }
    },
  });
}
