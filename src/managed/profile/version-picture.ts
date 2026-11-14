/**
 * DG-338 (pages in one hop): an Image asset's picture at a version a page's resolve named, read
 * in one request and remembered per version. A product or project page's sections
 * (`asset-read.ts`, `useAssetPicture`) and its logo (`ProfileGlyph` with `iconVersion`) read
 * through this one memory, so a picture the page shows twice is asked for once.
 *
 * It sits below both: `asset-read.ts` re-exports it and `profile-picture.tsx` imports it, so
 * neither imports the other.
 */
import {
  linkedImage,
  pictureAddress,
  type PictureSource,
} from "../image-asset-page";
import { managedClient } from "../store";
import { cardLimiter } from "../use-managed-compiled";

/** The version a section reads: a publication, or a document's head revision. */
export type AssetVersion =
  { publicationId: string } | { documentId: string; revisionId: string };

/** The picture source of an Image asset at `at`. */
export function pictureSourceAt(at: AssetVersion): PictureSource {
  return "publicationId" in at
    ? { kind: "publication", publicationId: at.publicationId }
    : {
        kind: "revision",
        documentId: at.documentId,
        revisionId: at.revisionId,
      };
}

const LIMIT = 256;
const pictures = new Map<string, Promise<string | null>>();

/** The memory's key for `at`: one per version. */
export function pictureKey(at: AssetVersion): string {
  return "publicationId" in at
    ? `p:${at.publicationId}`
    : `r:${at.documentId}:${at.revisionId}`;
}

/** One request: the image objects of that version, as the picture's address. */
async function loadPicture(at: AssetVersion): Promise<string | null> {
  const client = managedClient();
  const assets =
    "publicationId" in at
      ? await client.publicationImages(at.publicationId)
      : await client.revisionImages(at.documentId, at.revisionId);
  const image = linkedImage(assets);
  return image ? pictureAddress(pictureSourceAt(at), image) : null;
}

/**
 * The address of an Image asset's picture at `at`, remembered per version (a version never
 * changes, so a remembered answer never goes stale); `null` when it has no single image.
 * Rejects when the read fails, so a section can tell failure from "no picture".
 */
export function assetPicture(at: AssetVersion): Promise<string | null> {
  const key = pictureKey(at);
  const hit = pictures.get(key);
  if (hit) return hit;
  if (pictures.size >= LIMIT) {
    const oldest = pictures.keys().next().value;
    if (oldest !== undefined) pictures.delete(oldest);
  }
  const loading = cardLimiter
    .run(() => loadPicture(at), new AbortController().signal)
    .catch((error: unknown) => {
      pictures.delete(key);
      throw error;
    });
  pictures.set(key, loading);
  return loading;
}

/** Forget the remembered picture at `at` (Retry after a failure). */
export function forgetAssetPicture(at: AssetVersion): void {
  pictures.delete(pictureKey(at));
}

/** Tests: forget every remembered picture. */
export function clearAssetPictures(): void {
  pictures.clear();
}
