import { randomUUID } from "node:crypto";
import { StoreError } from "./store-errors.mjs";

/** DG-151: the bytes of one read of a streamed image (`chunks`). */
export const IMAGE_CHUNK_BYTES = 1024 * 1024;

/**
 * DG-139 step 5 (owner decision 2026-10-15), DG-403 (contract E3): the
 * storage port, where uploaded image bytes live. Every adapter has:
 *
 * - `put(tx, objectKey, bytes)` writes the exact bytes of one validated
 *   image for the caller's write transaction `tx`, the one that inserts its
 *   asset_objects row. The row commits in `tx`; an adapter outside the
 *   database writes the bytes before the row commits and treats an object
 *   no row references as garbage (`sweep`).
 * - `get(objectKey)` returns the stored bytes (a Buffer) of an object key
 *   the caller has already authorized; a missing key is `not-found`. It is
 *   never a URL handed to a browser.
 * - `chunks(objectKey, byteLength)` (DG-151) yields the same bytes in
 *   order, `IMAGE_CHUNK_BYTES` per short read, so a reader holds one chunk
 *   in memory, never the image. A stored length other than `byteLength` is
 *   `unavailable` before anything is yielded.
 * - `delete(objectKey)`, called after the referencing row is gone, and
 *   `sweep({ olderThan })`, which removes objects no row references and
 *   resolves `{ removed }` (a daily job).
 * - `ready()` resolves true only when the store can be reached. For the
 *   `database` adapter the store's readiness probe already covers it, so
 *   nothing calls it today; an adapter other than `database` must add its
 *   `ready()` to the readiness probes (readiness.mjs).
 *
 * No adapter returns or logs a storage URL or credential; errors carry a
 * code only. `createByteStore` picks the adapter from
 * `config.services.storage` (`ATLAS_STORAGE`, config.mjs). Only `database`
 * exists (owner decision 2026-11-21): `s3` and `filesystem` are not built.
 */
export function createByteStore({ config, store } = {}) {
  const adapter = config?.adapter ?? "database";
  if (adapter !== "database") throw new Error("Invalid storage adapter.");
  return createDatabaseByteStore({ store });
}

/**
 * The `database` adapter: bytes are rows of asset_bytes (migration 028),
 * inserted in the transaction that inserts their asset_objects row and
 * referencing it, so a rolled-back write leaves nothing and one database
 * export backs up every image. The rows are immutable and live as long as
 * their asset_objects row (which is immutable too), so `delete` and `sweep`
 * have nothing to remove: no asset_bytes row exists without its row.
 */
export function createDatabaseByteStore({ store }) {
  if (typeof store?.read !== "function")
    throw new Error("The database byte store needs the managed store.");
  return Object.freeze({
    adapter: "database",
    async put(tx, objectKey, bytes) {
      await tx.assetBytes.put(objectKey, bytes);
    },
    get(objectKey) {
      return store.read((tx) => tx.assetBytes.get(objectKey));
    },
    async *chunks(objectKey, byteLength, chunkBytes = IMAGE_CHUNK_BYTES) {
      for (let offset = 0; offset < byteLength; offset += chunkBytes) {
        const { bytes, total } = await store.read((tx) =>
          tx.assetBytes.chunk(
            objectKey,
            offset,
            Math.min(chunkBytes, byteLength - offset),
          ),
        );
        if (total !== byteLength || !bytes?.length)
          throw new StoreError("unavailable");
        yield bytes;
      }
    },
    async delete(objectKey) {
      if (typeof objectKey !== "string" || !objectKey.length)
        throw new StoreError("invalid-input");
    },
    async sweep({ olderThan } = {}) {
      if (!Number.isFinite(olderThan)) throw new StoreError("invalid-input");
      return { removed: 0 };
    },
    async ready() {
      try {
        return (await store.ready?.()) === true;
      } catch {
        return false;
      }
    },
  });
}

/** A new object key: server-made, unique, never derived from a file name. */
export const newObjectKey = () => `image/${randomUUID()}`;
