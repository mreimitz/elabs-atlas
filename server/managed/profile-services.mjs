/**
 * Personal profile services: a person's display name and profile picture (migration 013).
 *
 * The name is the identity provider's `directoryName` unless the person set their own. That is
 * allowed only where the provider lets people choose (`nameEditable`: the development
 * provider, i.e. the local Docker stack); under Entra the name is the directory's, nobody can
 * pose as a colleague, and a stored override is never read. The picture is editable everywhere:
 * PNG, JPEG or WebP, at most 512 KB, recognized by its leading bytes, never by what the client
 * claims. Reads need a current session; writes run in their own transaction.
 *
 * With delegated directory access (`directoryPhoto`), a person's own company photo fills an
 * empty picture when they load their profile: never over a picture they set, checked again at
 * most every 12 hours per sign-in session and process (5 minutes after a failed read), validated
 * like an upload. A fresh sign-in, which brings the token the read needs, checks at once.
 * Removing the picture therefore brings the company photo back at a later check.
 */
import { createServiceContext } from "./service-context.mjs";
import { StoreError } from "./store-errors.mjs";
import { MAX_AVATAR_BYTES, MAX_NAME_LENGTH } from "./repositories/profiles.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff]);

/** The image type of a buffer by its leading bytes, or null when it is none of the three. */
export function sniffAvatarType(bytes) {
  if (!Buffer.isBuffer(bytes)) return null;
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(PNG)) return "image/png";
  if (bytes.length >= 3 && bytes.subarray(0, 3).equals(JPEG))
    return "image/jpeg";
  if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString("latin1") === "RIFF" &&
    bytes.subarray(8, 12).toString("latin1") === "WEBP"
  )
    return "image/webp";
  return null;
}

const hasControlOrMarkup = (text) =>
  [...text].some((ch) => {
    const code = ch.codePointAt(0);
    return code < 0x20 || code === 0x7f || ch === "<" || ch === ">";
  });

/** A display name as stored: trimmed, 1-128 characters, plain text (no control characters or markup). */
export function normalizeDisplayName(value) {
  if (typeof value !== "string") throw new StoreError("invalid-input");
  const name = value.trim();
  if (!name || name.length > MAX_NAME_LENGTH || hasControlOrMarkup(name))
    throw new StoreError("invalid-input");
  return name;
}

/** The picture URL for a person; `revision` busts caches when it changes. */
export const avatarUrl = (subjectId, revision) =>
  `/api/avatars/${subjectId}?v=${revision}`;

const PHOTO_RECHECK_MS = 12 * 60 * 60 * 1000;
export const PHOTO_RETRY_MS = 5 * 60 * 1000;
const MAX_PHOTO_CHECKS = 10000;

/** `createProfileServices({ store, tenantId, clock?, nameEditable, directoryPhoto? })`. */
export function createProfileServices(config) {
  const { nameEditable, directoryPhoto, ...serviceConfig } = config;
  const editable = nameEditable === true;
  const clock = config.clock ?? Date.now;
  // Person and session to the earliest next photo check, oldest first.
  const photoChecks = new Map();
  const c = createServiceContext(serviceConfig),
    { store, settings } = c,
    tenantId = settings.tenantId;

  const shape = (actor, found) => ({
    displayName: (editable && found.displayName) || found.directoryName,
    directoryName: found.directoryName,
    nameEditable: editable,
    avatarUrl: found.hasAvatar
      ? avatarUrl(actor.id, found.avatarRevision)
      : null,
  });
  const load = async (tx, actor) => {
    const found = await tx.profiles.get({ tenantId, subjectId: actor.id });
    if (!found) throw new StoreError("authentication-required");
    return shape(actor, found);
  };

  const readProfile = (actor) =>
    store.read(async (tx) => {
      await c.authenticate(tx, actor);
      return load(tx, actor);
    });
  // True when the company photo now fills the person's empty picture. Every
  // failure only leaves the picture empty.
  async function fillFromDirectory(actor) {
    if (typeof directoryPhoto !== "function" || typeof actor?.id !== "string")
      return false;
    const now = clock();
    const key = `${actor.id} ${actor.sessionId ?? ""}`;
    if ((photoChecks.get(key) ?? 0) > now) return false;
    photoChecks.delete(key);
    while (photoChecks.size >= MAX_PHOTO_CHECKS)
      photoChecks.delete(photoChecks.keys().next().value);
    photoChecks.set(key, now + PHOTO_RETRY_MS);
    let photo;
    try {
      photo = await directoryPhoto(actor.objectId, MAX_AVATAR_BYTES);
    } catch {
      photo = null;
    }
    if (!photo) return false;
    photoChecks.set(key, now + PHOTO_RECHECK_MS);
    const bytes = photo.bytes;
    const mediaType = sniffAvatarType(bytes);
    if (!mediaType || bytes.length > MAX_AVATAR_BYTES) return false;
    try {
      return await store.transaction(async (tx) => {
        await c.authenticate(tx, actor);
        const found = await tx.profiles.get({ tenantId, subjectId: actor.id });
        if (!found || found.hasAvatar) return false;
        await tx.profiles.setAvatar({
          tenantId,
          subjectId: actor.id,
          mediaType,
          bytes,
        });
        return true;
      });
    } catch {
      return false;
    }
  }

  return Object.freeze({
    nameEditable: editable,
    /** GET /api/me/profile; an empty picture may be filled from the directory first. */
    read: async ({ actor }) => {
      const profile = await readProfile(actor);
      if (profile.avatarUrl !== null || !(await fillFromDirectory(actor)))
        return profile;
      return readProfile(actor);
    },
    /** The name the session shows, or null to keep the directory name. */
    sessionName: ({ actor }) =>
      editable
        ? store.read(async (tx) => {
            await c.authenticate(tx, actor);
            return (
              (await tx.profiles.get({ tenantId, subjectId: actor.id }))
                ?.displayName ?? null
            );
          })
        : Promise.resolve(null),
    /** PUT /api/me/profile: refused (`forbidden`) where the directory owns the name. */
    setName: ({ actor, displayName }) =>
      store.transaction(async (tx) => {
        await c.authenticate(tx, actor);
        if (!editable) throw new StoreError("forbidden");
        await tx.profiles.setName({
          tenantId,
          subjectId: actor.id,
          displayName: normalizeDisplayName(displayName),
        });
        return load(tx, actor);
      }),
    /** PUT /api/me/avatar: `bytes` is the decoded image. */
    setAvatar: ({ actor, bytes }) =>
      store.transaction(async (tx) => {
        await c.authenticate(tx, actor);
        if (!Buffer.isBuffer(bytes) || bytes.length > MAX_AVATAR_BYTES)
          throw new StoreError("content-too-large");
        const mediaType = sniffAvatarType(bytes);
        if (!mediaType) throw new StoreError("invalid-input");
        await tx.profiles.setAvatar({
          tenantId,
          subjectId: actor.id,
          mediaType,
          bytes,
        });
        return load(tx, actor);
      }),
    /** DELETE /api/me/avatar. */
    clearAvatar: ({ actor }) =>
      store.transaction(async (tx) => {
        await c.authenticate(tx, actor);
        await tx.profiles.clearAvatar({ tenantId, subjectId: actor.id });
        return load(tx, actor);
      }),
    /** GET /api/avatars/<id>: `{ mediaType, bytes, revision }` or null; any signed-in person. */
    readAvatar: ({ actor, subjectId }) =>
      store.read(async (tx) => {
        await c.authenticate(tx, actor);
        if (typeof subjectId !== "string" || !UUID.test(subjectId)) return null;
        return tx.profiles.getAvatar({ tenantId, subjectId });
      }),
  });
}
