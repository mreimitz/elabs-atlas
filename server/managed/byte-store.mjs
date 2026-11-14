import { randomUUID } from "node:crypto";
import { StoreError } from "./store-errors.mjs";

/** DG-151: the bytes of one read of a streamed image (`chunks`). */
export const IMAGE_CHUNK_BYTES = 1024 * 1024;

/**
 * DG-139 step 5 (owner decision 2026-10-15): where image bytes live. The
 * interface is `{ put(tx, objectKey, bytes), get(objectKey), chunks(objectKey, byteLength) }`:
 *
 * - `put` writes the exact bytes of one validated image inside the caller's
 *   write transaction `tx`, the one that inserts its asset_objects row, so the
 *   row and its bytes commit or roll back together.
 * - `get` returns the stored bytes (a Buffer) of an object key the caller has
 *   already authorized; a missing key is `not-found`. It is never a URL.
 * - `chunks` (DG-151) yields the same bytes in order, `IMAGE_CHUNK_BYTES` per
 *   short read, so a reader holds one chunk in memory, never the image. The
 *   rows are immutable, so the reads need no shared snapshot; a stored length
 *   other than `byteLength` is `unavailable` before anything is yielded.
 *
 * The database adapter below is the only one: bytes are rows of asset_bytes
 * (migration 028). Another adapter (object storage) would keep this
 * interface; none exists, and no configuration selects one.
 */
export function createDatabaseByteStore({ store }) {
  if (typeof store?.read !== "function")
    throw new Error("The database byte store needs the managed store.");
  return Object.freeze({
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
  });
}

/** A new object key: server-made, unique, never derived from a file name. */
export const newObjectKey = () => `image/${randomUUID()}`;
