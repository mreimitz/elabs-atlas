/**
 * DG-139 step 6: attaching an image to the document from the source editor, as pure logic. The
 * paste decision (one image file is ours, several are refused, anything else stays the editor's),
 * and the upload-then-insert flow over a small host: the host marks where the image goes, places
 * the Markdown there once, or lets the mark go. `authoring-aids.tsx` supplies a Monaco host,
 * the managed client and the toast; the tests supply fakes. Nothing here reads file content.
 */
import { ownsMedia } from "../asset-kinds";
import type { DocumentKind } from "../guards";
import {
  explainedConflict,
  isAbort,
  isManagedApiError,
  managedCodeMessage,
  managedErrorMessage,
} from "../client";
import {
  altTextOf,
  documentAssetUrl,
  imageMarkdown,
  isAssetContentType,
  type StagedAsset,
} from "../document-assets";
import type {
  ManagedClient,
  Tagged,
  UploadMediaPictureInput,
  UploadOptions,
} from "../client";
import { MEDIA_NAME_MAX, type MediaItem } from "../document-media";

/** The sentences the editor shows for images (existing toast, no new surface). */
export const IMAGE_LABELS = {
  failed: "The image was not attached",
  several: "Paste one image at a time.",
  type: "Choose a PNG, JPEG, WebP or SVG image.",
  tooLarge: "This image is larger than 16.7 MB. Choose a smaller one.",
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
    options?: UploadOptions,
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

export const DEFAULT_PICTURE_NAME = "Picture";

/**
 * The name a file is filed under: its file name without the extension, trimmed and cut to 100
 * characters; "Picture" when nothing is left.
 */
export function defaultMediaName(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  const stem = dot > 0 ? fileName.slice(0, dot) : fileName;
  // Bidi embedding, override and isolate controls are dropped (a file name could otherwise show
  // reversed); other format characters such as zero-width joiners stay. Control characters (a
  // tab, a newline) become spaces; runs of whitespace collapse.
  const clean = stem
    .replace(/[\u202A-\u202E\u2066-\u2069]/gu, "")
    .replace(/\p{Cc}/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  const cut = [...clean].slice(0, MEDIA_NAME_MAX).join("").trim();
  return cut || DEFAULT_PICTURE_NAME;
}

// ── DG-536: one picture for an asset that owns pictures (a whiteboard) ──────────────────

/**
 * The largest picture an asset can hold (`maxClosureBytes`, server/managed/facts.mjs, the limit of
 * one upload).
 */
export const PICTURE_MAX_BYTES = 12_000_000;

/**
 * The most bytes a whiteboard's distinct pictures may have together; its text is not counted with
 * them (`ownedMediaBytes`, server/managed/asset-kinds.mjs).
 */
export const BOARD_IMAGES_MAX_BYTES = 60_000_000;

/** The sentences for a picture refused before or by the upload. */
export const PICTURE_LABELS = {
  type: "This file type is not supported. Use PNG, JPEG, WebP or SVG.",
  tooLarge: "The image is larger than 12 MB.",
} as const;

/**
 * Why a picture was not uploaded: the person may not add it (signed out, or no right to change
 * the owner), the file is too large, it is no picture Atlas takes, no answer arrived, or the
 * server could not take it.
 */
export type PictureFailureReason =
  "not-allowed" | "too-large" | "wrong-type" | "network" | "server";

/** A failed upload; `message` is the sentence to show, `retryable` whether "Try again" can help. */
export class PictureUploadError extends Error {
  constructor(
    readonly reason: PictureFailureReason,
    readonly retryable: boolean,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "PictureUploadError";
  }
}

/** A failed upload request as its typed reason. */
export function pictureUploadError(error: unknown): PictureUploadError {
  const fail = (
    reason: PictureFailureReason,
    retryable: boolean,
    message = imageFailureMessage(error),
  ) => new PictureUploadError(reason, retryable, message, { cause: error });
  if (!isManagedApiError(error)) return fail("server", true);
  if (error.code === "network") return fail("network", true);
  // Signing in again makes the same upload possible; a missing right does not come back by trying.
  if (error.status === 401) return fail("not-allowed", true);
  if (error.code === "csrf-invalid") return fail("server", true);
  if (error.status === 403 || error.status === 404)
    return fail("not-allowed", false);
  if (error.status === 413)
    return fail("too-large", false, PICTURE_LABELS.tooLarge);
  if (error.status === 400 || error.status === 422)
    return fail("wrong-type", false);
  return fail("server", error.code !== "media-full");
}

export interface PictureSize {
  width: number;
  height: number;
}

/** The natural size of the picture at `url`; `null` without one, or once `signal` stopped it. */
function naturalSize(
  url: string,
  signal?: AbortSignal,
): Promise<PictureSize | null> {
  return new Promise((resolve) => {
    const picture = new Image();
    const stop = () => resolve(null);
    picture.onload = () => {
      signal?.removeEventListener("abort", stop);
      const { naturalWidth: width, naturalHeight: height } = picture;
      resolve(width > 0 && height > 0 ? { width, height } : null);
    };
    picture.onerror = () => {
      signal?.removeEventListener("abort", stop);
      resolve(null);
    };
    signal?.addEventListener("abort", stop, { once: true });
    picture.src = url;
  });
}

/**
 * The picture's natural size in pixels, read by the browser from the file itself; `null` when it
 * cannot draw it or the picture has no size of its own (an SVG without one).
 */
export async function pictureSize(file: Blob): Promise<PictureSize | null> {
  const url = URL.createObjectURL(file);
  try {
    return await naturalSize(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export interface UploadedPicture {
  /** The stored picture's id: what a whiteboard's image object names as `media`. */
  mediaId: string;
  size: PictureSize | null;
}

/**
 * Upload one dropped, pasted or chosen picture into the Media of `owner`. A `File` is filed under
 * its file name, a bare `Blob` as "Pasted picture".
 *
 * Trying again is calling this again with the same `file`: for a whiteboard the server knows a
 * picture by its bytes, so a repeat after a lost answer resolves to the picture already stored
 * and stores nothing more. The same holds for a picture dropped twice on purpose: two objects,
 * one `mediaId`. (A document files another picture on every call.)
 *
 * Rejects with `PictureUploadError`, or with the `AbortError` when `signal` stopped it
 * (`isAbort`); an upload stopped late may still have been stored, unused, in the Media.
 */
export async function uploadOwnedPicture(
  client: MediaUploadClient,
  owner: { id: string; kind: DocumentKind },
  file: Blob,
  {
    measure = pictureSize,
    ...options
  }: UploadOptions & {
    /** Reads the natural size (tests supply their own). */
    measure?: (file: Blob) => Promise<PictureSize | null>;
  } = {},
): Promise<UploadedPicture> {
  if (!ownsMedia(owner.kind))
    throw new TypeError(`A ${owner.kind} owns no pictures.`);
  options.signal?.throwIfAborted();
  if (!isAssetContentType(file.type))
    throw new PictureUploadError("wrong-type", false, PICTURE_LABELS.type);
  if (file.size > PICTURE_MAX_BYTES)
    throw new PictureUploadError("too-large", false, PICTURE_LABELS.tooLarge);
  const name =
    "name" in file && typeof file.name === "string"
      ? defaultMediaName(file.name)
      : PASTED_PICTURE_NAME;
  const size = await measure(file).catch(() => null);
  // Reading a large picture takes a moment: stopped meanwhile, nothing is sent.
  options.signal?.throwIfAborted();
  try {
    const { value } = await client.uploadMediaPicture(
      owner.id,
      { file, name, contentType: file.type },
      options,
    );
    return { mediaId: value.assetId, size };
  } catch (error) {
    if (isAbort(error)) throw error;
    throw pictureUploadError(error);
  }
}

/** The sentences for a picture a link did not give. */
const LINK_LABELS = {
  notPublic: "This link is not a public image link.",
  unreachable: "The image could not be fetched. Try again.",
  tooMany: "Too many imports. Wait a minute and try again.",
} as const;

/** The longest link the server takes (`MAX_LINK_URL_LENGTH`). */
const LINK_MAX = 2048;

/** A refused import as its typed reason: what differs from an upload is what the link gave. */
function linkImportError(error: unknown): PictureUploadError {
  const fail = (
    reason: PictureFailureReason,
    retryable: boolean,
    message: string,
  ) => new PictureUploadError(reason, retryable, message, { cause: error });
  switch (isManagedApiError(error) ? error.code : null) {
    case "link-not-public":
    case "invalid-request":
      return fail("wrong-type", false, LINK_LABELS.notPublic);
    case "link-unreachable":
      return fail("server", true, LINK_LABELS.unreachable);
    case "validation-failed":
      return fail("wrong-type", false, PICTURE_LABELS.type);
    case "capacity-exceeded":
      return fail("server", true, LINK_LABELS.tooMany);
    default:
      return pictureUploadError(error);
  }
}

/** The file name a link ends in; empty when it names none. */
function linkFileName(url: string): string {
  try {
    return decodeURIComponent(
      new URL(url).pathname.split("/").filter(Boolean).at(-1) ?? "",
    );
  } catch {
    return "";
  }
}

export interface ImportedPicture extends UploadedPicture {
  byteLength: number;
  /** The alt text made from the file name in the link. */
  alt: string;
}

/**
 * DG-536: the server downloads the picture behind a public link into the Media of `owner`, filed
 * under the file name in the link. Nothing here asks the link's own address; the size is read from
 * the stored copy. Sent again, the same picture resolves to the one already stored.
 *
 * Rejects with `PictureUploadError`, or with the `AbortError` when `signal` stopped it.
 */
export async function importOwnedPicture(
  client: Pick<ManagedClient, "importMediaPicture">,
  owner: { id: string; kind: DocumentKind },
  url: string,
  {
    signal,
    measure = (mediaId, stopped) =>
      naturalSize(documentAssetUrl(mediaId), stopped),
  }: {
    signal?: AbortSignal;
    /** Reads the stored picture's natural size (tests supply their own). */
    measure?: (
      mediaId: string,
      signal?: AbortSignal,
    ) => Promise<PictureSize | null>;
  } = {},
): Promise<ImportedPicture> {
  if (!ownsMedia(owner.kind))
    throw new TypeError(`A ${owner.kind} owns no pictures.`);
  signal?.throwIfAborted();
  if (url === "" || url.length > LINK_MAX)
    throw new PictureUploadError("wrong-type", false, LINK_LABELS.notPublic);
  const fileName = linkFileName(url);
  try {
    const { value } = await client.importMediaPicture(
      owner.id,
      { url, name: defaultMediaName(fileName) },
      signal,
    );
    const size = await measure(value.assetId, signal).catch(() => null);
    signal?.throwIfAborted();
    return {
      mediaId: value.assetId,
      size,
      byteLength: value.byteLength,
      alt: altTextOf(fileName),
    };
  } catch (error) {
    if (isAbort(error)) throw error;
    throw linkImportError(error);
  }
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
