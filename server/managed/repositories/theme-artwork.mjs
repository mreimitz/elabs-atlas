import { createHash } from "node:crypto";
import { StoreError } from "../store-errors.mjs";
import {
  MAX_THEME_ARTWORK_BYTES,
  SMALL_THEME_ARTWORK_BYTES,
  themeArtworkFormat,
} from "../../../src/spec/theme-artwork-rules.mjs";

/**
 * Theme artwork (migration 094, DG-328; JPEG, WebP and larger pictures since 140, DG-551): the bytes of the pictures a theme names as
 * `sha256:<hash>`, one immutable row per tenant and content hash. The services decide who may
 * upload and read and check the picture; this module stores and reads
 * bytes. `known` also counts the tenant's frozen DG-178 pictures (migrations 035 and 050, read
 * only since 082), because the fold names those in the default theme by the same hash.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHA256 = /^[a-f0-9]{64}$/;
/** The most hashes one `known` call checks. */
const MAX_KNOWN = 256;

const bad = () => {
  throw new StoreError("invalid-input");
};
const uuid = (value) =>
  typeof value === "string" && UUID.test(value) ? value : bad();
const hash = (value) =>
  typeof value === "string" && SHA256.test(value) ? value : bad();

export function themeArtworkRepositories(tx) {
  return {
    themeArtwork: Object.freeze({
      /**
       * Stores `bytes` under their SHA-256 for the tenant; identical bytes already stored insert
       * nothing. `{ hash, created }`, `created` false when the picture was already there.
       */
      async put({ tenantId, mediaType, bytes, actorId, requestId }) {
        tx.write();
        uuid(tenantId);
        uuid(actorId);
        const format = themeArtworkFormat(mediaType);
        if (!format) bad();
        if (
          !(bytes instanceof Uint8Array) ||
          bytes.length < 1 ||
          bytes.length >
            (format === "svg"
              ? SMALL_THEME_ARTWORK_BYTES
              : MAX_THEME_ARTWORK_BYTES)
        )
          bad();
        if (
          typeof requestId !== "string" ||
          requestId.length < 1 ||
          requestId.length > 200
        )
          bad();
        const contentHash = createHash("sha256").update(bytes).digest("hex");
        const inserted = await tx.query(
          "INSERT INTO theme_artwork(tenant_id,content_hash,media_type,image_bytes,uploaded_by,request_id) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT (tenant_id,content_hash) DO NOTHING RETURNING content_hash",
          [
            tenantId,
            contentHash,
            mediaType,
            Buffer.from(bytes),
            actorId,
            requestId,
          ],
        );
        if (inserted.rows.length)
          return { hash: contentHash, mediaType, created: true };
        // The same bytes were stored before; their media type is the one first stored.
        const stored = (
          await tx.query(
            "SELECT media_type FROM theme_artwork WHERE tenant_id=$1 AND content_hash=$2",
            [tenantId, contentHash],
          )
        ).rows[0];
        if (!stored) throw new StoreError("conflict");
        return {
          hash: contentHash,
          mediaType: stored.media_type,
          created: false,
        };
      },
      /** The stored picture `{ mediaType, bytes, hash }` of the tenant, or null. */
      async get({ tenantId, hash: contentHash }) {
        uuid(tenantId);
        hash(contentHash);
        const found = (
          await tx.query(
            "SELECT media_type,image_bytes FROM theme_artwork WHERE tenant_id=$1 AND content_hash=$2",
            [tenantId, contentHash],
          )
        ).rows[0];
        return found
          ? {
              mediaType: found.media_type,
              bytes: Buffer.from(found.image_bytes),
              hash: contentHash,
            }
          : null;
      },
      /**
       * DG-569: the tenant's frozen DG-178 picture whose bytes have this hash, under any slug,
       * or null: the fold names it in the default theme and copies no bytes. The database checks
       * only the shape of a frozen `revision`, so the query hashes the bytes itself.
       */
      async frozen({ tenantId, hash: contentHash }) {
        uuid(tenantId);
        hash(contentHash);
        const found = (
          await tx.query(
            "SELECT media_type,image_bytes FROM (SELECT media_type,image_bytes FROM hosted_design_art WHERE tenant_id=$1 AND revision=$2 UNION ALL SELECT media_type,image_bytes FROM hosted_design_pieces WHERE tenant_id=$1 AND revision=$2) held WHERE encode(sha256(image_bytes),'hex')=$2 LIMIT 1",
            [tenantId, contentHash],
          )
        ).rows[0];
        return found
          ? {
              mediaType: found.media_type,
              bytes: Buffer.from(found.image_bytes),
              hash: contentHash,
            }
          : null;
      },
      /**
       * The pictures of `hashes` the tenant holds, as a Map of hash to `{ mediaType, byteLength }`:
       * stored theme artwork, or a frozen DG-178 picture (a folded theme names those by the same
       * hash). A hash it holds no picture for is absent.
       */
      async known({ tenantId, hashes }) {
        uuid(tenantId);
        if (!Array.isArray(hashes) || hashes.length > MAX_KNOWN) bad();
        const wanted = [...new Set(hashes.map(hash))];
        if (!wanted.length) return new Map();
        const rows = (
          await tx.query(
            "SELECT content_hash AS hash, media_type, octet_length(image_bytes) AS size FROM theme_artwork WHERE tenant_id=$1 AND content_hash=ANY($2::text[]) UNION SELECT revision, media_type, octet_length(image_bytes) FROM hosted_design_art WHERE tenant_id=$1 AND revision=ANY($2::text[]) UNION SELECT revision, media_type, octet_length(image_bytes) FROM hosted_design_pieces WHERE tenant_id=$1 AND revision=ANY($2::text[])",
            [tenantId, wanted],
          )
        ).rows;
        return new Map(
          rows.map((row) => [
            row.hash,
            { mediaType: row.media_type, byteLength: Number(row.size) },
          ]),
        );
      },
    }),
  };
}
