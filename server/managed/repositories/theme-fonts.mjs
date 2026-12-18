import { createHash } from "node:crypto";
import { StoreError } from "../store-errors.mjs";
import {
  FONT_HEADER_BYTES,
  MAX_THEME_FONT_BYTES,
  themeFontFormat,
} from "../../../src/spec/theme-font-rules.mjs";

/**
 * Theme fonts (migration 147, DG-549): the bytes of the font files a theme's `typefaces` name as
 * `sha256:<hash>`, one immutable row per tenant and content hash. The services decide who may
 * upload and read, and check the file; this module stores and reads bytes.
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

export function themeFontRepositories(tx) {
  return {
    themeFonts: Object.freeze({
      /**
       * Stores `bytes` under their SHA-256 for the tenant; identical bytes already stored insert
       * nothing. `{ hash, mediaType, created }`, `created` false when the file was already there.
       */
      async put({ tenantId, mediaType, bytes, actorId, requestId }) {
        tx.write();
        uuid(tenantId);
        uuid(actorId);
        if (!themeFontFormat(mediaType)) bad();
        if (
          !(bytes instanceof Uint8Array) ||
          bytes.length < 1 ||
          bytes.length > MAX_THEME_FONT_BYTES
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
          "INSERT INTO theme_fonts(tenant_id,content_hash,media_type,font_bytes,uploaded_by,request_id) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT (tenant_id,content_hash) DO NOTHING RETURNING content_hash",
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
        const stored = (
          await tx.query(
            "SELECT media_type FROM theme_fonts WHERE tenant_id=$1 AND content_hash=$2",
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
      /** The stored font `{ mediaType, bytes, hash }` of the tenant, or null. */
      async get({ tenantId, hash: contentHash }) {
        uuid(tenantId);
        hash(contentHash);
        const found = (
          await tx.query(
            "SELECT media_type,font_bytes FROM theme_fonts WHERE tenant_id=$1 AND content_hash=$2",
            [tenantId, contentHash],
          )
        ).rows[0];
        return found
          ? {
              mediaType: found.media_type,
              bytes: Buffer.from(found.font_bytes),
              hash: contentHash,
            }
          : null;
      },
      /**
       * The fonts of `hashes` the tenant holds, as a Map of hash to `{ mediaType, byteLength,
       * head }`, `head` the file's first FONT_HEADER_BYTES (for the structural check without
       * reading the body). A hash it holds no font for is absent.
       */
      async known({ tenantId, hashes }) {
        uuid(tenantId);
        if (!Array.isArray(hashes) || hashes.length > MAX_KNOWN) bad();
        const wanted = [...new Set(hashes.map(hash))];
        if (!wanted.length) return new Map();
        const rows = (
          await tx.query(
            "SELECT content_hash AS hash, media_type, octet_length(font_bytes) AS size, substring(font_bytes FROM 1 FOR $3) AS head FROM theme_fonts WHERE tenant_id=$1 AND content_hash=ANY($2::text[])",
            [tenantId, wanted, FONT_HEADER_BYTES],
          )
        ).rows;
        return new Map(
          rows.map((row) => [
            row.hash,
            {
              mediaType: row.media_type,
              byteLength: Number(row.size),
              head: new Uint8Array(Buffer.from(row.head)),
            },
          ]),
        );
      },
    }),
  };
}
