import { StoreError } from "../store-errors.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const AVATAR_TYPES = Object.freeze([
  "image/png",
  "image/jpeg",
  "image/webp",
]);
export const MAX_AVATAR_BYTES = 512 * 1024;
export const MAX_NAME_LENGTH = 128;

const bad = () => {
  throw new StoreError("invalid-input");
};
const uuid = (value) =>
  typeof value === "string" && UUID.test(value) ? value : bad();

/**
 * Personal profiles (migration 013): an optional display name override and profile picture per
 * person. Validation here mirrors the table's checks so a bad value is refused before the
 * database sees it; the services decide who may change what.
 */
export function profileRepositories(tx) {
  return {
    profiles: {
      /**
       * `{ directoryName, displayName|null, hasAvatar, avatarRevision }` for a person (the
       * directory name is the subject's own; the rest is empty when no profile row exists), or
       * null when the person is not in this tenant.
       */
      async get({ tenantId, subjectId }) {
        uuid(tenantId);
        uuid(subjectId);
        const found = (
          await tx.query(
            "SELECT s.display_name AS directory_name,p.display_name,p.avatar_media_type IS NOT NULL AS has_avatar,p.avatar_revision FROM subjects s LEFT JOIN subject_profiles p ON p.tenant_id=s.tenant_id AND p.subject_id=s.id WHERE s.tenant_id=$1 AND s.id=$2",
            [tenantId, subjectId],
          )
        ).rows[0];
        if (!found) return null;
        return {
          directoryName: found.directory_name,
          displayName: found.display_name ?? null,
          hasAvatar: found.has_avatar ?? false,
          avatarRevision: String(found.avatar_revision ?? 0),
        };
      },
      /** `{ mediaType, bytes, revision }`, or null when the person has no picture. */
      async getAvatar({ tenantId, subjectId }) {
        uuid(tenantId);
        uuid(subjectId);
        const found = (
          await tx.query(
            "SELECT avatar_media_type,avatar_bytes,avatar_revision FROM subject_profiles WHERE tenant_id=$1 AND subject_id=$2 AND avatar_bytes IS NOT NULL",
            [tenantId, subjectId],
          )
        ).rows[0];
        return found
          ? {
              mediaType: found.avatar_media_type,
              bytes: found.avatar_bytes,
              revision: String(found.avatar_revision),
            }
          : null;
      },
      /** Sets (or, with null, clears) the display name override. */
      async setName({ tenantId, subjectId, displayName }) {
        uuid(tenantId);
        uuid(subjectId);
        if (
          displayName !== null &&
          (typeof displayName !== "string" ||
            displayName !== displayName.trim() ||
            displayName.length < 1 ||
            displayName.length > MAX_NAME_LENGTH ||
            displayName.includes("\0"))
        )
          bad();
        await tx.query(
          "INSERT INTO subject_profiles(tenant_id,subject_id,display_name) VALUES($1,$2,$3) ON CONFLICT(tenant_id,subject_id) DO UPDATE SET display_name=EXCLUDED.display_name,updated_at=clock_timestamp()",
          [tenantId, subjectId, displayName],
        );
      },
      /** Stores a picture and returns its new revision. */
      async setAvatar({ tenantId, subjectId, mediaType, bytes }) {
        uuid(tenantId);
        uuid(subjectId);
        if (
          !AVATAR_TYPES.includes(mediaType) ||
          !Buffer.isBuffer(bytes) ||
          bytes.length < 1 ||
          bytes.length > MAX_AVATAR_BYTES
        )
          bad();
        const row = (
          await tx.query(
            "INSERT INTO subject_profiles(tenant_id,subject_id,avatar_media_type,avatar_bytes,avatar_revision) VALUES($1,$2,$3,$4,1) ON CONFLICT(tenant_id,subject_id) DO UPDATE SET avatar_media_type=EXCLUDED.avatar_media_type,avatar_bytes=EXCLUDED.avatar_bytes,avatar_revision=subject_profiles.avatar_revision+1,updated_at=clock_timestamp() RETURNING avatar_revision",
            [tenantId, subjectId, mediaType, bytes],
          )
        ).rows[0];
        return String(row.avatar_revision);
      },
      /** Removes the picture (the revision still advances so caches drop it). */
      async clearAvatar({ tenantId, subjectId }) {
        uuid(tenantId);
        uuid(subjectId);
        await tx.query(
          "UPDATE subject_profiles SET avatar_media_type=NULL,avatar_bytes=NULL,avatar_revision=avatar_revision+1,updated_at=clock_timestamp() WHERE tenant_id=$1 AND subject_id=$2 AND avatar_bytes IS NOT NULL",
          [tenantId, subjectId],
        );
      },
    },
  };
}
