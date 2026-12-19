import { createHash } from "node:crypto";
import { logSafely } from "./http.mjs";
import { RenderJobError } from "./render-jobs.mjs";
import {
  LINKED_RENDERS_PER_PERSON,
  THUMBNAIL_CACHE_TTL_MS,
} from "./story-exports.mjs";

/**
 * A picture of one saved document for the assistant of the person who asked, drawn by the render
 * service and answered as a short-lived private link: the shared body of a chart's picture
 * (chart-render-images.mjs, DG-560) and a diagram's (diagram-render-images.mjs, DG-343). No image
 * travels inside an MCP reply.
 *
 * - `render({ actor, documentId, revisionId | publicationId, width, theme })` →
 *   `{ imageUrl, width, height }`. The caller has read that version as the person; the job's
 *   grant reads exactly it (`draw`). The PNG is kept in memory under the person, the document, the
 *   version and the look, so asking again within 5 minutes draws nothing. `imageUrl` is null when
 *   the PNG is too large to keep.
 * - `serve({ actor, documentId, token })` → `{ png, width, height }` for the kind's
 *   `GET .../render-image?token=` (routes/story-exports.mjs).
 *
 * A token is sealed claims under the kind's own seal (token-seal.mjs), bound to the tenant and
 * the person's object ID: the purpose, the principal, the document, the version, the look and the
 * expiry, which is the kept PNG's own. It carries no credential. `serve` never draws. It reads the
 * version again as the person who opens it, with that person's rights at that moment: a revision
 * through the document and revision reads, a publication only while it is the document's current
 * one. Every refusal is the same `not-found`; its reason goes only to the kind's refusal log
 * entry.
 */
/** A link's and its kept PNG's life. */
export const RENDER_IMAGE_LINK_TTL_MS = THUMBNAIL_CACHE_TTL_MS;
/** The longest token accepted; a sealed link is about 400 characters. */
export const RENDER_IMAGE_LINK_TOKEN_MAX = 2048;
/** Kept PNGs of everyone, and their bytes together; one person keeps at most 8. */
export const RENDER_IMAGE_LINKS_KEPT = 64;
export const RENDER_IMAGE_LINKS_BYTES = 32 * 1024 * 1024;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CLAIM_KEYS = ["v", "p", "sub", "d", "r", "pub", "k", "exp"].sort().join();

/** A store refusal's code; the read services refuse with their StoreError subclass. */
const storeCode = (error) =>
  error?.name === "StoreError" || error?.name === "ManagedReadError"
    ? error.code
    : undefined;

/**
 * One kind's picture links. `kind` names it: `{ label, documentKind, purpose, version, seal,
 * pathOf(documentId, token), refusedEvent }`; `draw(args)` runs the kind's render job.
 */
export function createRenderImageLinks(
  kind,
  {
    tenantId,
    origin,
    draw,
    reads,
    proposals,
    logger,
    clock = Date.now,
    keptEntries = RENDER_IMAGE_LINKS_KEPT,
    keptBytes = RENDER_IMAGE_LINKS_BYTES,
  },
) {
  if (typeof tenantId !== "string" || !UUID.test(tenantId.toLowerCase()))
    throw new Error(`${kind.label} render images require the tenant.`);
  if (typeof draw !== "function")
    throw new Error(`${kind.label} render images require the export service.`);
  if (
    typeof reads?.getDocument !== "function" ||
    typeof reads?.getRevision !== "function"
  )
    throw new Error(`${kind.label} render images require the read adapter.`);
  const { seal } = kind;
  const base = typeof origin === "string" && origin ? origin : "";
  const log = (entry) => logSafely(logger ?? (() => {}), entry);

  /** key → { png, width, height, person, expiresAt }, oldest first. */
  const kept = new Map();
  let bytes = 0;
  /** key → Promise of a PNG, while its job runs. */
  const running = new Map();

  function drop(key) {
    const entry = kept.get(key);
    if (!entry) return;
    kept.delete(key);
    bytes -= entry.png.length;
  }
  function lookup(key) {
    const entry = kept.get(key);
    if (entry && entry.expiresAt <= clock()) drop(key);
    return kept.get(key);
  }
  /** Keeps `picture` for the link's life; undefined when it is too large. */
  function keep(key, person, picture) {
    drop(key);
    if (picture.png.length > keptBytes) return undefined;
    const now = clock();
    const entry = {
      ...picture,
      person,
      expiresAt: now + RENDER_IMAGE_LINK_TTL_MS,
    };
    kept.set(key, entry);
    bytes += picture.png.length;
    let own = 0;
    for (const [other, item] of [...kept].reverse())
      if (
        item.expiresAt <= now ||
        (item.person === person && ++own > LINKED_RENDERS_PER_PERSON)
      )
        drop(other);
    while (kept.size > keptEntries || bytes > keptBytes)
      drop(kept.keys().next().value);
    return entry;
  }

  /** The uniform refusal; `reason` reaches the log only. */
  function refuse(reason) {
    log({ event: kind.refusedEvent, reason });
    return new RenderJobError("not-found", 404);
  }
  const person = (actor) => ({
    tenantId,
    objectId: typeof actor?.objectId === "string" ? actor.objectId : "",
  });

  /** The claims of `token` for `actor`, or the reason they are refused. */
  function opened(actor, token) {
    if (
      typeof token !== "string" ||
      token.length < 1 ||
      token.length > RENDER_IMAGE_LINK_TOKEN_MAX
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
      Object.keys(claims).sort().join() !== CLAIM_KEYS
    )
      return { reason: "invalid-claims" };
    if (claims.p !== kind.purpose) return { reason: "purpose" };
    if (claims.v !== kind.version) return { reason: "version" };
    if (
      !UUID.test(claims.d) ||
      (claims.r === null) === (claims.pub === null) ||
      !UUID.test(claims.r ?? claims.pub) ||
      typeof claims.k !== "string" ||
      !Number.isSafeInteger(claims.exp)
    )
      return { reason: "invalid-claims" };
    if (typeof actor?.id !== "string" || claims.sub !== actor.id)
      return { reason: "other-person" };
    if (clock() >= claims.exp) return { reason: "expired" };
    return { claims };
  }

  /** The version of `claims` read again as the person; throws the refusal. */
  async function readAgain(actor, { d: documentId, r: revisionId, pub }) {
    const wrongKind = `not-a-${kind.documentKind}`;
    try {
      if (revisionId !== null) {
        const found = await reads.getDocument({ actor, documentId });
        if (found?.value?.kind !== kind.documentKind) throw refuse(wrongKind);
        await reads.getRevision({ actor, documentId, revisionId });
        return;
      }
      if (typeof proposals?.getPublishedDocument !== "function")
        throw refuse("read-refused");
      const published = await proposals.getPublishedDocument({
        actor,
        documentId,
      });
      if (published?.document?.kind !== kind.documentKind)
        throw refuse(wrongKind);
      if (String(published.publication?.id).toLowerCase() !== pub)
        throw refuse("other-publication");
    } catch (error) {
      if (["not-found", "invalid-input"].includes(storeCode(error)))
        throw refuse("read-refused");
      throw error;
    }
  }

  return Object.freeze({
    async render({
      actor,
      documentId,
      revisionId,
      publicationId,
      width,
      theme,
    } = {}) {
      if (typeof actor?.id !== "string" || typeof actor.objectId !== "string")
        throw new RenderJobError("invalid-request", 400);
      const version = {
        documentId: String(documentId).toLowerCase(),
        revisionId: revisionId?.toLowerCase(),
        publicationId: publicationId?.toLowerCase(),
      };
      const key = createHash("sha256")
        .update(
          JSON.stringify([
            actor.id,
            actor.objectId,
            version.documentId,
            version.revisionId ?? null,
            version.publicationId ?? null,
            width,
            theme,
          ]),
        )
        .digest("hex");
      let picture = lookup(key);
      if (!picture) {
        let pending = running.get(key);
        if (!pending) {
          pending = draw({ actor, ...version, width, theme }).finally(() =>
            running.delete(key),
          );
          running.set(key, pending);
        }
        picture = await pending;
      }
      // Kept anew on every call: the link just made lives its whole time.
      const entry = keep(key, actor.id, {
        png: picture.png,
        width: picture.width,
        height: picture.height,
      });
      const size = { width: picture.width, height: picture.height };
      if (!entry) return { imageUrl: null, ...size };
      const token = seal.seal({
        ...person(actor),
        claims: JSON.stringify({
          v: kind.version,
          p: kind.purpose,
          sub: actor.id,
          d: version.documentId,
          r: version.revisionId ?? null,
          pub: version.publicationId ?? null,
          k: key,
          exp: entry.expiresAt,
        }),
      });
      return {
        imageUrl: `${base}${kind.pathOf(version.documentId, token)}`,
        ...size,
      };
    },

    async serve({ actor, documentId, token } = {}) {
      const { claims, reason } = opened(actor, token);
      if (!claims) throw refuse(reason);
      if (
        typeof documentId !== "string" ||
        documentId.toLowerCase() !== claims.d
      )
        throw refuse(`other-${kind.documentKind}`);
      await readAgain(actor, claims);
      const entry = lookup(claims.k);
      if (!entry) throw refuse("not-kept");
      return { png: entry.png, width: entry.width, height: entry.height };
    },
  });
}
