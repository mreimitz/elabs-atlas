/**
 * DG-536: the hosted page's image files for one board (`BoardImages`). A picture goes into the
 * board's own Media through `uploadOwnedPicture`.
 *
 * Sizes come from the Media listing, read again after each upload. A picture on the board that is
 * not filed there (an older revision's) is in the head's snapshot. A copied board is saved with its
 * source revision counted in, which never changes, so that is read once.
 */
import {
  importOwnedPicture,
  pictureSize,
  uploadOwnedPicture,
} from "../../managed/authoring/images";
import type { ManagedClient } from "../../managed/client";
import { managedClient } from "../../managed/store";
import { registerDocumentUploads } from "../../state/document-uploads";
import { managedPath } from "../../state/managed-path";
import type { BoardImages, StoredImages } from "./board-images";

type Client = Pick<
  ManagedClient,
  | "uploadMediaPicture"
  | "importMediaPicture"
  | "listDocumentMedia"
  | "getDocument"
  | "getRevisionSnapshot"
  | "getPublicationSnapshot"
>;

const NO_SOURCE: StoredImages["source"] = { media: [] };

export function managedBoardImages(
  boardId: string,
  client: () => Client = managedClient,
): BoardImages {
  /** A stored picture never changes, so a size once read stays. */
  const bytes = new Map<string, number>();
  let source: StoredImages["source"] | null = null;
  const note = (assets: readonly { id: string; byteLength: number }[]) => {
    for (const { id, byteLength } of assets) bytes.set(id, byteLength);
  };
  const readSource = async (signal: AbortSignal) => {
    const { lineage } = (await client().getDocument(boardId, signal)).value;
    if (!lineage) return NO_SOURCE;
    const { snapshot } = await client().getPublicationSnapshot(
      lineage.sourcePublicationId,
      signal,
    );
    note(snapshot.assets);
    return { media: snapshot.assets.map(({ id }) => id) };
  };
  return {
    measure: pictureSize,
    guard: (uploads) => registerDocumentUploads(managedPath(boardId), uploads),
    async upload(file, { size, ...options }) {
      const { mediaId } = await uploadOwnedPicture(
        client(),
        { id: boardId, kind: "whiteboard" },
        file,
        { ...options, measure: async () => size },
      );
      return mediaId;
    },
    fromLink: (url, signal) =>
      importOwnedPicture(client(), { id: boardId, kind: "whiteboard" }, url, {
        signal,
      }),
    async stored(media, signal) {
      const listing = await client().listDocumentMedia(boardId, signal);
      note(
        listing.items.map(({ assetId, byteLength }) => ({
          id: assetId,
          byteLength,
        })),
      );
      source ??= await readSource(signal);
      if (media.some((id) => !bytes.has(id)))
        note(
          (
            await client().getRevisionSnapshot(
              boardId,
              listing.revisionId,
              signal,
            )
          ).assets,
        );
      return { bytes, source };
    },
  };
}
