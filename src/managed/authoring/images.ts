/**
 * DG-139 step 6: attaching an image to the document from the source editor, as pure logic. The
 * paste decision (one image file is ours, several are refused, anything else stays the editor's),
 * and the upload-then-insert flow over a small host: the host marks where the image goes, places
 * the Markdown there once, or lets the mark go. `authoring-aids.tsx` supplies a Monaco host,
 * the managed client and the toast; the tests supply fakes. Nothing here reads file content.
 */
import {
  explainedConflict,
  isManagedApiError,
  managedCodeMessage,
  managedErrorMessage,
} from "../client";
import {
  altTextOf,
  imageMarkdown,
  isAssetContentType,
  type StagedAsset,
} from "../document-assets";
import type { Tagged, UploadMediaPictureInput } from "../client";
import type { MediaItem } from "../document-media";

/** The sentences the editor shows for images (existing toast, no new surface). */
export const IMAGE_LABELS = {
  failed: "The image was not attached",
  several: "Paste one image at a time.",
  type: "Choose a PNG, JPEG, WebP or SVG image.",
  unavailable: "Save the document once, then add the image.",
} as const;

/**
 * The server's plain sentence for a refused upload, else the generic managed one. The document
 * moving on during the upload reads the same whether the server noticed it by the ETag (412) or
 * by the head revision (409).
 */
export function imageFailureMessage(error: unknown): string {
  if (isManagedApiError(error) && error.code === "precondition-failed")
    return managedCodeMessage("conflict");
  return explainedConflict(error) ?? managedErrorMessage(error);
}

interface FileLike {
  name: string;
  type: string;
}

export type PasteDecision<F extends FileLike> =
  { kind: "ignore" } | { kind: "one"; file: F } | { kind: "several" };

/**
 * What a paste's files mean. Exactly one file, an allowed image: Atlas attaches it and the
 * default paste is prevented. Two or more allowed images: refused with a message (the default
 * paste is prevented too, so the editor never receives file bytes). Non-empty plain text on the
 * clipboard always keeps the default paste. Everything else, text and
 * other files included, is left to the editor.
 */
export function decidePaste<F extends FileLike>(
  files: ArrayLike<F> | null | undefined,
  text?: string | null,
): PasteDecision<F> {
  // Cells copied from Excel or Word carry a picture and their text: the text paste wins.
  if (text && text.trim() !== "") return { kind: "ignore" };
  const all = files ? Array.from(files) : [];
  const images = all.filter((file) => isAssetContentType(file.type));
  if (images.length >= 2) return { kind: "several" };
  const [only] = images;
  if (images.length === 1 && all.length === 1 && only)
    return { kind: "one", file: only };
  return { kind: "ignore" };
}

/** Where an image goes: marked before the upload, placed after it, or let go. */
export interface InsertHost<Mark> {
  /** Remember the spot now; `null` when there is no editor to mark. */
  mark(): Mark | null;
  /** Insert `text` at the mark once and release it; false when it could not be placed. */
  place(mark: Mark, text: string): boolean;
  release(mark: Mark): void;
}

/** What `uploadForDocument` needs of the managed client. */
interface UploadClient {
  getDocument(
    id: string,
  ): Promise<{ value: { headRevisionId: string }; etag: string }>;
  uploadAsset(
    documentId: string,
    input: { file: Blob; contentType: string; expectedRevisionId: string },
    etag: string,
  ): Promise<StagedAsset>;
}

/**
 * Upload under the document's current ETag and its current head revision, both from one read:
 * an autosave since the editor last looked cannot make the revision stale against the ETag.
 */
export async function uploadForDocument(
  client: UploadClient,
  documentId: string,
  file: Blob & { type: string },
): Promise<StagedAsset> {
  const { value, etag } = await client.getDocument(documentId);
  return client.uploadAsset(
    documentId,
    { file, contentType: file.type, expectedRevisionId: value.headRevisionId },
    etag,
  );
}

interface PasteTarget {
  addEventListener(
    type: "paste",
    listener: (e: ClipboardEvent) => void,
    capture: boolean,
  ): void;
  removeEventListener(
    type: "paste",
    listener: (e: ClipboardEvent) => void,
    capture: boolean,
  ): void;
}

/**
 * The paste hook: a capture listener on the window, because Monaco's own paste handling listens
 * in the capture phase on the editor's container and stops the event. It acts only on a paste
 * whose target is inside the editor, while the editor is writable, and then stops the event so
 * Monaco does not also paste. Returns the function that removes it.
 */
export function listenForImagePaste(options: {
  target: PasteTarget;
  inside: (node: unknown) => boolean;
  writable: () => boolean;
  attach: (file: File) => void;
  refuse: () => void;
}): () => void {
  const onPaste = (event: ClipboardEvent) => {
    if (!options.writable() || !options.inside(event.target)) return;
    const decision = decidePaste<File>(
      event.clipboardData?.files,
      event.clipboardData?.getData("text/plain"),
    );
    if (decision.kind === "ignore") return;
    event.preventDefault();
    event.stopPropagation();
    if (decision.kind === "several") options.refuse();
    else options.attach(decision.file);
  };
  options.target.addEventListener("paste", onPaste, true);
  return () => options.target.removeEventListener("paste", onPaste, true);
}

export type AttachOutcome = "inserted" | "failed" | "dropped";

/** What attaching needs of the editing session (`ManagedEditing`). */
export interface AttachEditing {
  holdSaves(): () => void;
  idle(): Promise<void>;
}

/**
 * Upload `file`, then insert `![alt](asset:<id>)` where the mark is. A failed upload leaves the
 * text as it was and reports the error; so does a document or editor that changed meanwhile
 * (`stillCurrent`), which inserts nothing.
 *
 * The server refuses an upload whose document moved on between the upload's read of it and the
 * upload's end, and any save moves it on. So every save holds from the mark until the image is
 * placed or let go, an explicit one too (DG-151: it waits), and the upload starts only once a
 * save already in flight has settled; the release then saves the held edits, the image's
 * Markdown included, once.
 */
export async function attachImage<Mark, F extends FileLike>(options: {
  file: F;
  host: InsertHost<Mark>;
  editing: AttachEditing;
  upload: (file: F) => Promise<{ id: string }>;
  stillCurrent: () => boolean;
  fail: (error: unknown) => void;
}): Promise<AttachOutcome> {
  const { file, host, editing } = options;
  const mark = host.mark();
  if (mark === null) return "dropped";
  const release = editing.holdSaves();
  try {
    let staged: { id: string };
    try {
      await editing.idle();
      staged = await options.upload(file);
    } catch (error) {
      host.release(mark);
      options.fail(error);
      return "failed";
    }
    if (!options.stillCurrent()) {
      host.release(mark);
      return "dropped";
    }
    return host.place(mark, imageMarkdown(staged.id, altTextOf(file.name)))
      ? "inserted"
      : "dropped";
  } finally {
    release();
  }
}

// ── DG-157: pictures now live in the document's Media folder ───────────────────────────

/** The name a pasted picture is filed under, at the Media top level. */
export const PASTED_PICTURE_NAME = "Pasted picture";

/** The notice shown from the paste until the link is placed. */
export const PASTE_NOTICE = "Adding picture\u2026";

/** What `uploadPastedPicture` needs of the managed client. */
interface MediaUploadClient {
  uploadMediaPicture(
    documentId: string,
    input: UploadMediaPictureInput,
  ): Promise<Tagged<MediaItem>>;
}

/**
 * File a pasted picture at the Media top level (no folder) as "Pasted picture". `write` wraps the
 * Media write so the listing refreshes (`mediaActions.write`). Resolves to the asset id.
 */
export async function uploadPastedPicture(
  client: MediaUploadClient,
  documentId: string,
  file: Blob & { type: string },
  write: <T>(run: () => Promise<T>) => Promise<T> = (run) => run(),
  name: string = PASTED_PICTURE_NAME,
): Promise<{ id: string }> {
  const { value } = await write(() =>
    client.uploadMediaPicture(documentId, {
      file,
      name,
      contentType: file.type,
    }),
  );
  return { id: value.assetId };
}

/** The toast surface the paste notice uses (`toast` from the design system fits). */
export interface PasteNotices {
  loading(message: string, options: { id: string }): unknown;
  dismiss(id: string): unknown;
  error(
    message: string,
    options: { id: string; description?: string },
  ): unknown;
}

/**
 * `attachImage` with the paste notice: "Adding picture\u2026" from the paste until the link is
 * placed, then dismissed; a failure replaces the same toast in place with the error.
 */
export async function attachPastedPicture<Mark, F extends FileLike>(options: {
  file: F;
  host: InsertHost<Mark>;
  editing: AttachEditing;
  upload: (file: F) => Promise<{ id: string }>;
  stillCurrent: () => boolean;
  notices: PasteNotices;
  noticeId: string;
}): Promise<AttachOutcome> {
  const { notices, noticeId: id } = options;
  notices.loading(PASTE_NOTICE, { id });
  const outcome = await attachImage({
    file: options.file,
    host: options.host,
    editing: options.editing,
    upload: options.upload,
    stillCurrent: options.stillCurrent,
    fail: (error) =>
      notices.error(IMAGE_LABELS.failed, {
        id,
        description: imageFailureMessage(error),
      }),
  });
  if (outcome !== "failed") notices.dismiss(id);
  return outcome;
}

/** A Media picture as far as inserting it needs. */
export interface InsertablePicture {
  name: string;
  assetId: string;
}

/**
 * The Markdown for ticked Media pictures, in the order given: one `![alt](asset:<id>)` each,
 * separated by blank lines. The alt text follows the attach rule (`altTextOf`); a picture's name
 * is already without an extension, so a final dot is appended to keep "Figure 1.2" whole.
 */
export function insertMarkdownFor(
  pictures: readonly InsertablePicture[],
): string {
  return pictures
    .map((picture) =>
      imageMarkdown(
        picture.assetId,
        altTextOf(picture.name.trim() === "" ? "" : `${picture.name}.`),
      ),
    )
    .join("\n\n");
}
