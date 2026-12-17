import { parseImageUpload, CatalogError } from "../catalog-core.mjs";
import { validateImageUpload } from "./asset-validation.mjs";
import { parseDesignYaml, MAX_THEME_LENGTH } from "./theme.mjs";
import { requireUuid } from "./facts.mjs";
import { referenceDiagnostic } from "./document-pins.mjs";
import { commandAudit, createServiceContext } from "./service-context.mjs";
import { StoreError } from "./store-errors.mjs";
import {
  DEFAULT_THEME_ARTWORK_KIND,
  MAX_THEME_ARTWORK_BYTES,
  SMALL_THEME_ARTWORK_BYTES,
  THEME_ARTWORK_KINDS,
  themeArtworkFormat,
  themeArtworkLimit,
} from "../../src/spec/theme-artwork-rules.mjs";

/**
 * DG-328 (RS-27 concept §3.3): the pictures a theme's artwork pieces name. A theme names a
 * picture as `image: sha256:<hash>`; the bytes live in the tenant's theme artwork store
 * (migration 094), one immutable row per content hash.
 *
 * - Upload (`POST /api/v1/documents/{documentId}/theme-artwork`): whoever may edit the theme
 *   draft, the `document.write` decision on that theme document (its owner while it is a
 *   Personal draft; a Themes section owner or an administrator inside Design, the design area
 *   policy of DG-320). Anyone else, an unknown document and a document of another kind are 404.
 *   The picture is checked before the transaction: an SVG with the catalog image rules (DG-178
 *   `parseImageUpload`: inert, at most 512 KiB; a PNG that small too), any other PNG, JPEG or
 *   WebP with the document image checks (asset-validation.mjs, at most 8 MiB, DG-551). Identical bytes are stored once;
 *   uploading them again answers the same hash with `created: false` and no audit.
 * - Read (`GET /api/v1/theme-artwork?image=sha256:<hash>`): any signed-in person of the tenant.
 *   Everyone signed in reads the Design tree (DG-320), so a picture a published theme names is
 *   theirs to see; the hash is a content address nobody guesses. A picture named only by an
 *   unpublished draft is readable by anyone who learns its hash (stated in the contract).
 *   DG-569: it answers every picture the save check accepts, so a frozen DG-178 picture the fold
 *   named in a theme too, when its bytes have that hash.
 * - Save check (`themeArtworkDiagnostics`): a theme's text may name only pictures the tenant
 *   holds (this store, or a frozen DG-178 picture the fold named). Any other hash is an error
 *   diagnostic, so a shared theme refuses the save and a private draft saves invalid, which
 *   is never published (a publication needs a valid revision, migration 001). So is a picture
 *   too large for its piece's kind (DG-551, src/spec/theme-artwork-rules.mjs): the store takes
 *   8 MiB and does not know which piece will name the bytes, the theme does.
 */
export const THEME_ARTWORK_UPLOAD_ACTION = "theme-artwork.upload";
const IMAGE = /^sha256:([a-f0-9]{64})$/;
/** The most hashes one `themeArtwork.known` call takes (repositories/theme-artwork.mjs). */
const KNOWN_BATCH = 256;
const DATA_URL =
  /^data:(image\/(?:svg\+xml|png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/;

export function uploadRefusal(status, message) {
  const error = new StoreError("invalid-upload");
  error.upload = {
    status,
    code:
      status === 400
        ? "invalid-request"
        : status === 413
          ? "request-too-large"
          : "validation-failed",
    message,
  };
  return error;
}

/** The picture `bytes` declared as `mediaType`, checked; an upload refusal otherwise. */
function checkedPicture(mediaType, bytes) {
  // A small PNG keeps the DG-178 check, so every picture stored before DG-551 can be sent again
  // (an exported theme on another server) and answers the same hash.
  if (
    mediaType === "image/svg+xml" ||
    (mediaType === "image/png" && bytes.length <= SMALL_THEME_ARTWORK_BYTES)
  ) {
    try {
      const data = `data:${mediaType};base64,${Buffer.from(bytes).toString("base64")}`;
      return parseImageUpload({ name: "artwork", data });
    } catch (error) {
      if (!(error instanceof CatalogError)) throw error;
      // The shape is ours, so a 400 here is the picture's content.
      throw uploadRefusal(error.status === 413 ? 413 : 422, error.message);
    }
  }
  const checked = validateImageUpload({
    bytes,
    declaredType: mediaType,
    maxBytes: MAX_THEME_ARTWORK_BYTES,
  });
  if (!checked.ok) throw uploadRefusal(checked.status, checked.message);
  return { mediaType: checked.contentType, bytes };
}

/**
 * The picture of an upload, checked. `body` is `{ data }` (a base64 data URL: the JSON route and
 * the MCP verbs) or `{ contentType, bytes }` (the multipart route, DG-551). 400 for another
 * shape, 413 over the size limit (an SVG 512 KiB, else 8 MiB), 422 for a picture the checks
 * refuse (an SVG with scripts, events or outside references; a damaged image).
 */
export function checkThemeArtwork(body) {
  if (body?.bytes instanceof Uint8Array)
    return checkedPicture(body.contentType, body.bytes);
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.keys(body).some((key) => key !== "data") ||
    typeof body.data !== "string" ||
    !DATA_URL.test(body.data)
  )
    throw uploadRefusal(
      400,
      "Send the picture as { data } holding an SVG, PNG, JPEG or WebP data URL.",
    );
  const [, mediaType, base64] = DATA_URL.exec(body.data);
  return checkedPicture(mediaType, Buffer.from(base64, "base64"));
}

/** The pictures a theme value names: `{ slug, hash, kind }` per well-formed `image`. */
export function namedImages(value) {
  const artwork = value?.artwork;
  if (!artwork || typeof artwork !== "object" || Array.isArray(artwork))
    return [];
  const out = [];
  for (const [slug, piece] of Object.entries(artwork)) {
    const match =
      piece && typeof piece === "object" && typeof piece.image === "string"
        ? IMAGE.exec(piece.image)
        : null;
    if (match)
      out.push({
        slug,
        hash: match[1],
        // Another value is the schema's error; its size is judged as the default kind's.
        kind: THEME_ARTWORK_KINDS.includes(piece.kind)
          ? piece.kind
          : DEFAULT_THEME_ARTWORK_KIND,
      });
  }
  return out;
}

const namedIn = (text) =>
  namedImages(
    parseDesignYaml(text, {
      code: "theme-yaml",
      what: "theme",
      limit: MAX_THEME_LENGTH,
    }).value,
  );
/** DG-572: the distinct bare hashes of the pictures a theme's `text` names. */
export const themeArtworkHashes = (text) => [
  ...new Set(namedIn(text).map((piece) => piece.hash)),
];

/**
 * The save diagnostics of a theme's `text`: one error per artwork piece naming a picture the
 * tenant does not hold (`unknown-art`) or one too large for its kind (`art-too-large`). Text that
 * does not parse, or names no well-formed hash, has none here (the theme's own validation reports
 * it). `available` holds `[hash, { mediaType, byteLength }]` of the pictures the caller stores
 * with the theme (a restore, DG-572): they count as held, and their size is judged the same way.
 */
export async function themeArtworkDiagnostics(
  tx,
  { tenantId, text, available = [] },
) {
  const named = namedIn(text);
  if (!named.length) return [];
  if (!tx.themeArtwork) throw new StoreError("unavailable");
  // Distinct hashes, asked in batches the store accepts: a theme over the piece limit gets
  // its unknown-art errors beside the schema's limit error, never a refused request. The text
  // limit bounds the batches (256 KiB holds fewer than 3,000 pieces).
  const hashes = [...new Set(named.map((piece) => piece.hash))];
  const known = new Map(available);
  for (let at = 0; at < hashes.length; at += KNOWN_BATCH) {
    const held = await tx.themeArtwork.known({
      tenantId,
      hashes: hashes.slice(at, at + KNOWN_BATCH),
    });
    for (const [hash, picture] of held) known.set(hash, picture);
  }
  return named.flatMap((piece) => {
    const picture = known.get(piece.hash);
    if (!picture)
      return [
        referenceDiagnostic(
          "unknown-art",
          "error",
          `artwork.${piece.slug} names a picture that is not stored in Atlas (sha256:${piece.hash}). Upload the picture to this theme, then save.`,
        ),
      ];
    const format = themeArtworkFormat(picture.mediaType);
    const limit = themeArtworkLimit(format, piece.kind);
    if (picture.byteLength <= limit) return [];
    const size = `${(picture.byteLength / (1024 * 1024)).toFixed(1)} MB`;
    return [
      referenceDiagnostic(
        "art-too-large",
        "error",
        `artwork.${piece.slug} is ${size}, but a piece of kind ${piece.kind} holds at most ${limit === SMALL_THEME_ARTWORK_BYTES ? "512 KB" : "8 MB"}. Set kind: background or kind: photo, or use a smaller picture.`,
      ),
    ];
  });
}

export function createThemeArtworkServices(config) {
  const c = createServiceContext(config),
    { store, settings } = c,
    tenantId = settings.tenantId;

  /** Whoever may write this theme: the `document.write` decision, then the theme kind (404). */
  async function writableTheme(tx, actor, documentId) {
    const state = await c.authenticate(tx, actor);
    const resource = { kind: "document", id: documentId };
    const facts = await c.load(tx, actor, state, "document.write", resource);
    c.decide(facts, actor, state.now, "document.write", resource);
    if (facts.documents?.[documentId]?.kind !== "theme")
      throw new StoreError("not-found");
    if (!tx.themeArtwork) throw new StoreError("unavailable");
  }

  return Object.freeze({
    /**
     * DG-551: the same decision as `upload`, before a multipart body is read, so nobody else's
     * 8 MiB is taken in. `upload` decides again in its own transaction.
     */
    async authorizeUpload({ actor, documentId }) {
      requireUuid(documentId);
      await store.read((tx) => writableTheme(tx, actor, documentId));
    },
    /**
     * `{ actor, documentId, body, requestId }` → `{ image, format, mediaType, byteLength,
     * created }`. The picture is checked first, then in one transaction: the session, the
     * `document.write` decision on the document (404 otherwise), the theme kind (404 for
     * another kind), the bytes and, when they were new, the audit row.
     */
    async upload({ actor, documentId, body, requestId }) {
      requireUuid(documentId);
      const audit = commandAudit(actor, THEME_ARTWORK_UPLOAD_ACTION, requestId);
      const picture = checkThemeArtwork(body);
      return store.transaction(async (tx) => {
        await writableTheme(tx, actor, documentId);
        const stored = await tx.themeArtwork.put({
          tenantId,
          mediaType: picture.mediaType,
          bytes: picture.bytes,
          actorId: actor.id,
          requestId,
        });
        if (stored.created)
          await tx.audit.append({
            ...audit,
            resourceId: documentId,
            details: {
              image: `sha256:${stored.hash}`,
              mediaType: stored.mediaType,
              byteLength: picture.bytes.length,
            },
          });
        return {
          image: `sha256:${stored.hash}`,
          format: themeArtworkFormat(stored.mediaType),
          mediaType: stored.mediaType,
          byteLength: picture.bytes.length,
          created: stored.created,
        };
      });
    },
    /** `{ actor, image }` (`sha256:<hash>`) → `{ mediaType, bytes, hash }`, or null. */
    read({ actor, image }) {
      const match = typeof image === "string" ? IMAGE.exec(image) : null;
      if (!match) throw new StoreError("invalid-input");
      return store.read(async (tx) => {
        await c.authenticate(tx, actor);
        if (!tx.themeArtwork) throw new StoreError("unavailable");
        const wanted = { tenantId, hash: match[1] };
        return (
          (await tx.themeArtwork.get(wanted)) ?? tx.themeArtwork.frozen(wanted)
        );
      });
    },
  });
}
