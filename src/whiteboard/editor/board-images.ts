/**
 * DG-536: what the editor needs to put image files on a board, as one small seam (the editor's
 * `images` prop). Without it the board takes no files: no drop, no paste, no menu entry. The
 * hosted page's answers are in `managed-board-images.ts`; a test passes its own.
 */
import type {
  ImportedPicture,
  PictureSize,
} from "../../managed/authoring/images";
import type { DocumentUploads } from "../../state/document-uploads";

/** What a save of the board counts against `BOARD_IMAGES_MAX_BYTES`, as far as it is stored. */
export interface StoredImages {
  /** The bytes of the board's stored pictures, by media ID. */
  readonly bytes: ReadonlyMap<string, number>;
  /** The pictures of a copied board's source, which are counted with its own. */
  readonly source: { readonly media: readonly string[] };
}

export interface BoardImages {
  /** The picture's natural size, read from the file; null when it has none. */
  measure(file: File): Promise<PictureSize | null>;
  /**
   * Stores the picture with the board and answers its media ID. Sent again, the same file answers
   * the same ID. Rejects with `PictureUploadError`.
   */
  upload(
    file: File,
    options: {
      size: PictureSize | null;
      signal: AbortSignal;
      onProgress: (sent: number, total: number) => void;
    },
  ): Promise<string>;
  /**
   * Stores the picture behind a public link with the board. Rejects with `PictureUploadError`.
   * Absent: the menu offers no link.
   */
  fromLink?(url: string, signal: AbortSignal): Promise<ImportedPicture>;
  /** The stored sizes of at least `media`, where the server knows them. */
  stored(media: readonly string[], signal: AbortSignal): Promise<StoredImages>;
  /** Tells the page's unsaved-changes guards about the files, until the answer is called. */
  guard?(uploads: DocumentUploads): () => void;
}
