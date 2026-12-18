/**
 * DG-551: links that carry a theme package's files past the model (migration 141).
 *
 * An agent asks for a link over MCP and its script sends or fetches the files with it, so
 * neither the bundle nor its pictures pass through the model. A link:
 * - is for a person's API key only. Its token is 256 random bits, shown once; the server keeps
 *   its hash;
 * - works until the key's own evidence ends (a few minutes), never longer than LINK_MS. The
 *   bundle it brought stays for the key's own next call for LINK_MS;
 * - takes or gives only the files it was made for, each one once;
 * - is worth no more than the key and the person are at the moment it is used: the key is read
 *   again (revoked, expired, suspended person), with the groups stored for it now, and a file
 *   sent needs the Design right the single steps need.
 *
 * A refused link always looks the same (`not-found`), whatever the reason; only a file that the
 * link already carried is named (`conflict`).
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { StoreError } from "./store-errors.mjs";
import { IdentityError } from "./identity-errors.mjs";
import { requireUuid } from "./facts.mjs";
import {
  API_KEY_CREDENTIAL,
  commandAudit,
  createServiceContext,
} from "./service-context.mjs";
import {
  bundleFiles,
  MAX_BUNDLE_FILES,
  parseDesignBundle,
} from "./design-bundle.mjs";
import { heldPictures } from "./design-bundle-services.mjs";
import { BUNDLE_FILE } from "./repositories/design-transfers.mjs";
import {
  checkThemeArtwork,
  THEME_ARTWORK_UPLOAD_ACTION,
  uploadRefusal,
} from "./theme-artwork-services.mjs";
import {
  checkThemeFont,
  THEME_FONT_UPLOAD_ACTION,
} from "./theme-font-services.mjs";
import { sniffFontType } from "../../src/spec/theme-font-rules.mjs";

/** The longest a link works, and how long the bundle it brought is kept. */
export const LINK_MS = 15 * 60 * 1000;
export const TRANSFER_PATH = "/api/v1/design-transfers";
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const HASH = /^[a-f0-9]{64}$/;
/** The parts of an API-key actor a link keeps. Its groups are read again at each use. */
const ACTOR_KEYS = Object.freeze([
  "id",
  "tenantId",
  "objectId",
  "displayName",
  "eligible",
  "complete",
  "eligibilityBasis",
  "verifiedAt",
  "expiresAt",
  "writableUntil",
  "credential",
  "sessionId",
  "sessionVersion",
]);
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const invalidLink = () => new StoreError("not-found");

/** The type a picture's own bytes say; the checks decide whether it is one. */
function mediaTypeOf(bytes) {
  const starts = (text, at = 0) =>
    bytes.subarray(at, at + text.length).equals(Buffer.from(text, "latin1"));
  if (starts("\x89PNG")) return "image/png";
  if (starts("\xff\xd8\xff")) return "image/jpeg";
  if (starts("RIFF") && starts("WEBP", 8)) return "image/webp";
  return "image/svg+xml";
}

/** `bundles` is design-bundle-services.mjs, `content` the content services, of one config. */
export function createDesignTransferServices(config) {
  const c = createServiceContext(config),
    { store, settings } = c,
    tenantId = settings.tenantId,
    { origin, bundles } = config,
    { designSectionsAllowed } = config.content.designDrafts;

  /** Stores a link in `tx` and answers what its holder needs. */
  async function createLink(tx, { actor, direction, files, bundle }) {
    const token = randomBytes(32).toString("base64url");
    const id = randomUUID();
    const now = c.clock();
    const expiresAt = new Date(
      Math.min(now + LINK_MS, actor.expiresAt, actor.writableUntil),
    );
    await tx.designTransfers.create({
      id,
      tenantId,
      tokenHash: sha256(token),
      direction,
      subjectId: actor.id,
      apiKeyId: actor.sessionId,
      actor: Object.fromEntries(
        ACTOR_KEYS.filter((key) => actor[key] !== undefined).map((key) => [
          key,
          actor[key],
        ]),
      ),
      files: [BUNDLE_FILE, ...files],
      bundle,
      now: new Date(now),
      since: new Date(now - LINK_MS),
      expiresAt,
    });
    return {
      id,
      url: `${origin}${TRANSFER_PATH}/${token}`,
      expiresAt: expiresAt.toISOString(),
    };
  }
  /** A link is a key's: a browser session has the ordinary routes. */
  function requireKey(actor) {
    if (actor?.credential !== API_KEY_CREDENTIAL)
      throw new StoreError("not-found");
  }

  /** The link `token` opens and the person behind it as they are now, or `not-found`. */
  async function opened({ token, file, direction }) {
    if (
      typeof token !== "string" ||
      !TOKEN.test(token) ||
      (file !== BUNDLE_FILE && !HASH.test(file))
    )
      throw invalidLink();
    return store.read(async (tx) => {
      if (!tx.designTransfers) throw new StoreError("unavailable");
      const now = new Date(c.clock());
      const link = await tx.designTransfers.find({
        tokenHash: sha256(token),
        now,
      });
      if (!link || link.direction !== direction || link.tenantId !== tenantId)
        throw invalidLink();
      const key = await tx.apiKeys.getValid({
        id: link.apiKeyId,
        version: link.actor.sessionVersion,
        now,
      });
      if (!key || key.subjectId !== link.subjectId || !key.eligibilityGroupIds)
        throw invalidLink();
      const actor = Object.freeze({
        ...link.actor,
        groupIds: key.eligibilityGroupIds,
        identityVersion: key.eligibilityIdentityVersion,
      });
      const state = await c.authenticate(tx, actor);
      if (direction === "import") await allowed(tx, actor, state, file);
      const stored = await tx.designTransfers.file({ id: link.id, file });
      if (!stored) throw invalidLink();
      if (stored.used) throw new StoreError("conflict");
      return { link, actor };
    });
  }
  /** Whoever may start a theme package sends its description; a picture needs the Themes right. */
  const allowed = (tx, actor, state, file) =>
    designSectionsAllowed(tx, actor, state, [
      file === BUNDLE_FILE ? "design-package" : "theme",
    ]);
  /** A key that stopped working makes its links stop working: the same answer as no link. */
  async function asLink(work) {
    try {
      return await work();
    } catch (error) {
      if (error instanceof IdentityError && error.status !== 503)
        throw invalidLink();
      throw error;
    }
  }
  async function useOnce(tx, link, file, content) {
    const now = new Date(c.clock());
    if (+now >= +link.expiresAt) throw invalidLink();
    if (!(await tx.designTransfers.use({ id: link.id, file, content, now })))
      throw new StoreError("conflict");
  }

  async function receiveBundle({ link, actor, bytes }) {
    const text = bytes.toString("utf8");
    // DG-549 (F6): the font files its themes name are announced like their pictures.
    const pictures = bundleFiles(parseDesignBundle(text).designs);
    if (pictures.length > MAX_BUNDLE_FILES)
      throw uploadRefusal(
        422,
        `A bundle holds at most ${MAX_BUNDLE_FILES} pictures and font files.`,
      );
    return store.transaction(async (tx) => {
      const state = await c.authenticate(tx, actor);
      await allowed(tx, actor, state, BUNDLE_FILE);
      const held = await heldPictures(tx, { tenantId, hashes: pictures });
      const missing = pictures.filter((hash) => !held.has(hash));
      await useOnce(tx, link, BUNDLE_FILE, text);
      await tx.designTransfers.announce({ id: link.id, files: missing });
      return { file: BUNDLE_FILE, missing };
    });
  }
  /**
   * DG-549 (F6): a font file over the link, told from a picture by its own first bytes (WOFF2,
   * TrueType, OpenType), checked as an upload is and stored in the theme font store.
   */
  async function receiveFont({ link, actor, file, bytes, requestId }) {
    const audit = commandAudit(actor, THEME_FONT_UPLOAD_ACTION, requestId);
    const font = checkThemeFont({ bytes: new Uint8Array(bytes) });
    return store.transaction(async (tx) => {
      const state = await c.authenticate(tx, actor);
      await allowed(tx, actor, state, file);
      if (!tx.themeFonts) throw new StoreError("unavailable");
      await useOnce(tx, link, file);
      const stored = await tx.themeFonts.put({
        tenantId,
        mediaType: font.mediaType,
        bytes: font.bytes,
        actorId: actor.id,
        requestId,
      });
      if (stored.hash !== file) throw new StoreError("invalid-input");
      if (stored.created)
        await tx.audit.append({
          ...audit,
          resourceId: link.id,
          details: {
            font: `sha256:${file}`,
            mediaType: stored.mediaType,
            byteLength: font.bytes.length,
          },
        });
      return { file, created: stored.created };
    });
  }
  async function receivePicture({ link, actor, file, bytes, requestId }) {
    if (sha256(bytes) !== file)
      throw uploadRefusal(
        422,
        "These bytes do not have the hash the link names. Send the file the bundle lists under this hash, unchanged.",
      );
    if (sniffFontType(new Uint8Array(bytes)))
      return receiveFont({ link, actor, file, bytes, requestId });
    const audit = commandAudit(actor, THEME_ARTWORK_UPLOAD_ACTION, requestId);
    const picture = checkThemeArtwork({
      contentType: mediaTypeOf(bytes),
      bytes,
    });
    return store.transaction(async (tx) => {
      const state = await c.authenticate(tx, actor);
      await allowed(tx, actor, state, file);
      if (!tx.themeArtwork) throw new StoreError("unavailable");
      await useOnce(tx, link, file);
      const stored = await tx.themeArtwork.put({
        tenantId,
        mediaType: picture.mediaType,
        bytes: picture.bytes,
        actorId: actor.id,
        requestId,
      });
      if (stored.hash !== file) throw new StoreError("invalid-input");
      if (stored.created)
        await tx.audit.append({
          ...audit,
          resourceId: link.id,
          details: {
            image: `sha256:${file}`,
            mediaType: stored.mediaType,
            byteLength: picture.bytes.length,
          },
        });
      return { file, created: stored.created };
    });
  }

  return Object.freeze({
    /**
     * `{ actor, files? }` to `{ uploadId, url, expiresAt, missing }`: a link that takes a
     * bundle, then the pictures it names. `files` are hashes the person means to send; `missing`
     * the ones Atlas does not hold, which the link takes at once. Sending the bundle announces
     * its missing pictures too, so `files` is needed only to send pictures without one.
     */
    async uploadLink({ actor, files = [] }) {
      requireKey(actor);
      if (
        !Array.isArray(files) ||
        files.length > MAX_BUNDLE_FILES ||
        files.some((hash) => typeof hash !== "string" || !HASH.test(hash))
      )
        throw new StoreError("invalid-input");
      const hashes = [...new Set(files)];
      return store.transaction(async (tx) => {
        const state = await c.authenticate(tx, actor);
        await allowed(tx, actor, state, BUNDLE_FILE);
        if (hashes.length) await allowed(tx, actor, state, hashes[0]);
        const held = await heldPictures(tx, { tenantId, hashes });
        const missing = hashes.filter((hash) => !held.has(hash));
        const { id, ...link } = await createLink(tx, {
          actor,
          direction: "import",
          files: missing,
        });
        return { uploadId: id, ...link, missing };
      });
    },
    /**
     * The bundle the person sent over their own link `uploadId`: its text. The caller is checked
     * like any other call, so the link itself need not work any more.
     */
    async uploadedBundle({ actor, uploadId }) {
      requireUuid(uploadId);
      requireKey(actor);
      const text = await store.read(async (tx) => {
        await c.authenticate(tx, actor);
        return tx.designTransfers.bundle({
          id: uploadId,
          subjectId: actor.id,
          apiKeyId: actor.sessionId,
          since: new Date(c.clock() - LINK_MS),
        });
      });
      if (text === undefined)
        throw uploadRefusal(
          422,
          "This upload does not exist or is more than 15 minutes old. Ask for a new link and send the bundle again; pictures that arrived are kept.",
        );
      if (text === null)
        throw uploadRefusal(
          422,
          "The bundle has not arrived yet. Send it with PUT to the link's url followed by /bundle, then its missing pictures, then import it.",
        );
      return text;
    },
    /**
     * `{ actor, documentId }` to the bundle's summary (design-bundle-services.mjs exportBundle,
     * without its text) and the link that gives its files: `{ url, expiresAt }`.
     */
    async downloadLink({ actor, documentId }) {
      requireKey(actor);
      const { text, ...summary } = await bundles.exportBundle({
        actor,
        documentId,
      });
      const link = await store.transaction(async (tx) => {
        await c.authenticate(tx, actor);
        return createLink(tx, {
          actor,
          direction: "export",
          files: summary.pictures.map((picture) => picture.hash),
          bundle: text,
        });
      });
      return { ...summary, url: link.url, expiresAt: link.expiresAt };
    },
    /** Whether `token` takes `file` now, decided before its body is read: throws when not. */
    async authorizeReceive({ token, file }) {
      await asLink(() => opened({ token, file, direction: "import" }));
    },
    /** Takes one file over a link: `{ file, missing }` for the bundle, else `{ file, created }`. */
    async receive({ token, file, bytes, requestId }) {
      return asLink(async () => {
        const open = await opened({ token, file, direction: "import" });
        return file === BUNDLE_FILE
          ? receiveBundle({ ...open, bytes })
          : receivePicture({ ...open, file, bytes, requestId });
      });
    },
    /** Gives one file over a link: `{ mediaType, bytes }`. */
    async give({ token, file }) {
      return asLink(async () => {
        const { link, actor } = await opened({
          token,
          file,
          direction: "export",
        });
        return store.transaction(async (tx) => {
          await c.authenticate(tx, actor);
          const wanted = { tenantId, hash: file };
          const given =
            file === BUNDLE_FILE
              ? await tx.designTransfers.file({ id: link.id, file })
              : ((await tx.themeArtwork.get(wanted)) ??
                (await tx.themeArtwork.frozen(wanted)) ??
                // DG-549 (F6): a font file the bundle names, byte for byte.
                (await tx.themeFonts?.get(wanted)) ??
                null);
          if (!given) throw invalidLink();
          await useOnce(tx, link, file);
          return file === BUNDLE_FILE
            ? {
                mediaType: "application/json",
                bytes: Buffer.from(given.content),
              }
            : { mediaType: given.mediaType, bytes: given.bytes };
        });
      });
    },
  });
}
