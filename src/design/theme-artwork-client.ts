/**
 * DG-328 (RS-27 concept §3.3): what the theme editor does to a theme draft's artwork.
 *
 * A picture goes to the tenant's theme artwork store first (`POST
 * /api/v1/documents/{documentId}/theme-artwork`, browser session, CSRF header), which answers the
 * `image` (`sha256:<hash>`) a piece names it by. The piece is then written into the draft's text
 * as one span splice (`artwork-splice.mjs`) handed to the page's `apply`, so autosave, If-Match
 * and the page's conflict banners apply. Every failure leaves the draft's text as it was and says
 * why in words. The published theme does not change until the draft is approved.
 *
 * React free: the editor passes the draft's text and `apply`; tests pass fakes.
 */
import { parse } from "yaml";
import { noteAuthRefusal } from "../managed/session-end";
import {
  addArtworkPiece,
  artworkSlug,
  readArtworkPiece,
  replaceArtworkImage,
  retireArtworkPiece,
  unretireArtworkPiece,
  type ArtworkFormat,
  type ArtworkKind,
  type ArtworkPiece as StoredPiece,
} from "../spec/artwork-splice.mjs";
import {
  DEFAULT_THEME_ARTWORK_KIND,
  MAX_THEME_ARTWORK_BYTES,
  SMALL_THEME_ARTWORK_BYTES,
  THEME_ARTWORK_KINDS,
  THEME_ARTWORK_MEDIA_TYPES,
  themeArtworkFormat,
  themeArtworkLimit,
} from "../../server/managed/theme-artwork-rules.mjs";

/** The kinds a piece may have, in the words the dialog and the cards use. */
export const ARTWORK_KIND_WORDS: Readonly<Record<ArtworkKind, string>> = {
  logo: "Logo",
  icon: "Icon",
  element: "Element",
  background: "Background",
  photo: "Photo",
};

/** The kind a stored piece has: an unnamed or unknown one is an element, as the server reads it. */
export function artworkKindOf(
  piece: { kind?: unknown } | null | undefined,
): ArtworkKind {
  return (
    THEME_ARTWORK_KINDS.find((kind) => kind === piece?.kind) ??
    DEFAULT_THEME_ARTWORK_KIND
  );
}

/** A refused upload: the HTTP status and the sentence to show. */
export class ThemeArtworkError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ThemeArtworkError";
  }
}

export interface UploadedArtwork {
  image: string;
  format: ArtworkFormat;
}

export type UploadArtwork = (
  documentId: string,
  file: File,
) => Promise<UploadedArtwork>;

/** The format of a chosen file, or null when it is no SVG, PNG, JPEG or WebP. */
export function artworkFormatOf(
  file: Pick<File, "name" | "type">,
): ArtworkFormat | null {
  if (/\.svg$/i.test(file.name) || file.type === "image/svg+xml") return "svg";
  if (/\.png$/i.test(file.name) || file.type === "image/png") return "png";
  if (/\.jpe?g$/i.test(file.name)) return "jpeg";
  if (/\.webp$/i.test(file.name)) return "webp";
  return themeArtworkFormat(file.type);
}

/**
 * The kind a file most likely is, before the person says: a JPEG, a WebP or a PNG too large for
 * an element is a background, anything else an element.
 */
export function likelyArtworkKind(
  file: Pick<File, "name" | "type" | "size"> | null | undefined,
): ArtworkKind {
  const format = file ? artworkFormatOf(file) : null;
  if (!file || !format || format === "svg") return DEFAULT_THEME_ARTWORK_KIND;
  return format !== "png" || file.size > SMALL_THEME_ARTWORK_BYTES
    ? "background"
    : DEFAULT_THEME_ARTWORK_KIND;
}

/** Why a chosen file is refused before it is sent, in words; null when it is fine. */
export function artworkFileRefusal(
  file: Pick<File, "name" | "type" | "size"> | null | undefined,
  kind: ArtworkKind = DEFAULT_THEME_ARTWORK_KIND,
): string | null {
  if (!file) return "Choose a picture file.";
  const format = artworkFormatOf(file);
  if (!format) return "Only SVG, PNG, JPEG and WebP files can be artwork.";
  if (file.size <= themeArtworkLimit(format, kind)) return null;
  if (format === "svg") return "An SVG is at most 512 KB.";
  if (file.size > MAX_THEME_ARTWORK_BYTES)
    return "The file is larger than 8 MB.";
  return `The file is larger than 512 KB, the most for ${
    kind === "logo" ? "a" : "an"
  } ${ARTWORK_KIND_WORDS[kind].toLowerCase()}. A background or a photo may have 8 MB.`;
}

/** What the store said, in plain words (the server's own sentence for a refused picture). */
function refusalWords(
  status: number,
  body: { error?: unknown } | null,
): string {
  const said =
    typeof body?.error === "string" && body.error.trim().length <= 300
      ? body.error.trim()
      : null;
  // The server's sentence stands as a sentence of its own after ours.
  const own = said
    ? `${said.charAt(0).toUpperCase()}${said.slice(1)}${/[.!?]$/.test(said) ? "" : "."}`
    : null;
  if (status === 413)
    return "The picture is too large. An SVG may have 512 KB, another picture 8 MB.";
  if (status === 422)
    return own
      ? `Atlas cannot use this picture. ${own}`
      : "Atlas cannot use this picture. An SVG may hold no scripts or outside references.";
  if (status === 400) return "Atlas could not read this file as a picture.";
  if (status === 404)
    return "You cannot change this draft, so the picture was not stored.";
  if (status === 401) return "Your session ended. Sign in again, then retry.";
  if (status === 429 || status === 503)
    return "Atlas is busy right now. Try again in a moment.";
  return "Atlas could not store the picture. Try again in a moment.";
}

/**
 * Stores one picture for the theme draft `documentId` and answers its `image` and format. The
 * body is the contract's multipart form (`contentType`, `file`), so a large background is not
 * sent as base64; the browser session and CSRF token apply.
 */
export async function uploadThemeArtwork(
  documentId: string,
  file: File,
  fetcher: typeof fetch = (...args) => globalThis.fetch(...args),
): Promise<UploadedArtwork> {
  const format = artworkFormatOf(file);
  // The caller checked the size against the piece's kind; here only the store's own limit counts.
  const refusal = artworkFileRefusal(file, "background");
  if (!format || refusal) throw new ThemeArtworkError(400, refusal ?? "");
  const send = async (path: string, init: RequestInit) => {
    try {
      return await fetcher(path, {
        ...init,
        cache: "no-store",
        credentials: "same-origin",
      });
    } catch {
      throw new ThemeArtworkError(
        0,
        "Atlas could not reach the server. Check your connection and try again.",
      );
    }
  };
  const failure = async (response: Response) => {
    const body = (await response.json().catch(() => null)) as {
      error?: unknown;
      code?: unknown;
    } | null;
    // A 401 means the session ended: the page's one sign-in handling takes it from here.
    noteAuthRefusal(
      response.status,
      typeof body?.code === "string"
        ? body.code
        : response.status === 401
          ? "authentication-required"
          : null,
    );
    return new ThemeArtworkError(
      response.status,
      refusalWords(response.status, body),
    );
  };
  const attempt = async (): Promise<Response> => {
    const csrf = await send("/api/auth/csrf", {
      headers: { Accept: "application/json" },
    });
    if (!csrf.ok) return csrf;
    const token = (
      (await csrf.json().catch(() => null)) as {
        token?: unknown;
      } | null
    )?.token;
    if (typeof token !== "string") return csrf;
    const form = new FormData();
    form.append("contentType", THEME_ARTWORK_MEDIA_TYPES[format]);
    form.append("file", file, "artwork");
    return send(
      `/api/v1/documents/${encodeURIComponent(documentId)}/theme-artwork`,
      {
        method: "POST",
        headers: {
          Accept: "application/json",
          "X-CSRF-Token": token,
        },
        body: form,
      },
    );
  };
  let response = await attempt();
  if (response.status === 403) {
    // A stale token: the managed client fetches a fresh one and retries once.
    const again = response.clone();
    const code = (
      (await again.json().catch(() => null)) as {
        code?: unknown;
      } | null
    )?.code;
    if (code === "csrf-invalid") response = await attempt();
  }
  if (!response.ok) throw await failure(response);
  const stored = (await response.json().catch(() => null)) as {
    image?: unknown;
  } | null;
  if (
    typeof stored?.image !== "string" ||
    !/^sha256:[a-f0-9]{64}$/.test(stored.image)
  )
    throw new ThemeArtworkError(
      503,
      "Atlas answered with something this page cannot read. Try again.",
    );
  return { image: stored.image, format };
}

/** Where a stored picture is read from, for an `<img>`. */
export function themeArtworkSrc(image: string): string {
  return `/api/v1/theme-artwork?image=${encodeURIComponent(image)}`;
}

// ── The pieces a draft's text holds ────────────────────────────────────────

export interface DraftArtworkPiece {
  slug: string;
  label: string;
  /** Absent for a retired piece. */
  image?: string;
  retired: boolean;
  /** The stored mapping, for Undo after a retirement. */
  stored: StoredPiece | null;
}

/** A slug as words, for a piece whose text names no label: "harbour-wave" is "Harbour wave". */
export function humaniseSlug(slug: string): string {
  const words = slug.replace(/[-_]+/g, " ").trim();
  return words ? `${words.charAt(0).toUpperCase()}${words.slice(1)}` : slug;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** The pieces `artwork:` of a draft's text holds, in text order; null when it does not parse. */
export function artworkPiecesOf(text: string): DraftArtworkPiece[] | null {
  let theme: unknown;
  try {
    theme = parse(text);
  } catch {
    return null;
  }
  if (!isRecord(theme)) return null;
  const artwork = theme.artwork;
  if (!isRecord(artwork)) return [];
  return Object.entries(artwork).map(([slug, value]) => {
    const piece = isRecord(value) ? value : null;
    const label =
      typeof piece?.label === "string" && piece.label.trim()
        ? piece.label
        : humaniseSlug(slug);
    return {
      slug,
      label,
      retired: value === null,
      ...(typeof piece?.image === "string" ? { image: piece.image } : {}),
      stored: piece ? (piece as unknown as StoredPiece) : null,
    };
  });
}

/**
 * True when the text parses but its `artwork:` is not a mapping of pieces (a list, a word): the
 * Form cannot add to it, so it is Source's to fix. An absent or empty `artwork:` is fine.
 */
export function artworkIsSourceOnly(text: string): boolean {
  let theme: unknown;
  try {
    theme = parse(text);
  } catch {
    return false;
  }
  if (!isRecord(theme)) return false;
  const artwork = theme.artwork;
  return artwork !== undefined && artwork !== null && !isRecord(artwork);
}

// ── Operations ─────────────────────────────────────────────────────────────

/**
 * What a draft's retired pieces were, kept until the page reloads: once the text holds `null`
 * the piece's mapping lives nowhere else, so Undo needs this memory. One map per draft, outside
 * any component, so it outlives a tab switch or a trip to Source that unmounts the section.
 */
const retiredMemory = new Map<string, Map<string, StoredPiece | null>>();
export function retiredMemoryOf(
  documentId: string | undefined,
): Map<string, StoredPiece | null> {
  // No document id: nothing to key by, so no memory is shared between unnamed drafts.
  if (!documentId) return new Map();
  const key = documentId;
  let memory = retiredMemory.get(key);
  if (!memory) retiredMemory.set(key, (memory = new Map()));
  return memory;
}

/** What the editor hands over: the draft as the page holds it. */
export interface ArtworkTarget {
  /** The draft's text right now (read again after an upload, which takes a moment). */
  text: () => string;
  /** Writes a new text into the draft (the page's autosave takes it from there). */
  apply: (text: string) => void;
  /** The draft's document id; absent while the page has not read its document. */
  documentId?: string;
}

export type ArtworkFailure =
  | "cancelled"
  | "file"
  | "name"
  | "no-document"
  | "upload"
  | "changed"
  | "source-only"
  | "invalid"
  | "taken";

export type ArtworkOutcome =
  | { ok: true; slug: string }
  | { ok: false; kind: ArtworkFailure; message: string; status?: number };

const fail = (
  kind: ArtworkFailure,
  message: string,
  status?: number,
): ArtworkOutcome => ({
  ok: false,
  kind,
  message,
  ...(status !== undefined ? { status } : {}),
});

const SPLICE_WORDS: Record<
  "changed" | "source-only" | "invalid" | "taken",
  string
> = {
  changed:
    "This piece changed while you were working, so nothing was written. Look at it as it is now and try again.",
  "source-only":
    "The Form cannot change the artwork of this draft, because of how it is written in the text. Nothing was changed. Change it in Source.",
  invalid:
    "The draft’s text has a mistake, so the Form cannot write into it. Nothing was changed. Fix it in Source, then come back.",
  taken: "Another piece already has this name.",
};

function finish(
  target: ArtworkTarget,
  before: string,
  result:
    | { ok: true; text: string; slug?: string }
    | { ok: false; reason: keyof typeof SPLICE_WORDS },
  slug: string,
): ArtworkOutcome {
  if (!result.ok) return fail(result.reason, SPLICE_WORDS[result.reason]);
  if (result.text !== before) target.apply(result.text);
  return { ok: true, slug };
}

async function store(
  target: ArtworkTarget,
  file: File | null,
  kind: ArtworkKind | undefined,
  upload: UploadArtwork,
): Promise<UploadedArtwork | ArtworkOutcome> {
  const refusal = artworkFileRefusal(file, kind);
  if (refusal || !file) return fail("file", refusal ?? "Choose a file.");
  if (!target.documentId)
    return fail(
      "no-document",
      "This draft has not finished opening. Try again in a moment.",
    );
  try {
    return await upload(target.documentId, file);
  } catch (error) {
    if (error instanceof ThemeArtworkError)
      return fail("upload", error.message, error.status);
    return fail(
      "upload",
      "Atlas could not store the picture. Try again in a moment.",
    );
  }
}

const stored = (
  value: UploadedArtwork | ArtworkOutcome,
): value is UploadedArtwork => "image" in value;

/**
 * Adds a piece: uploads the picture once, then writes one new `artwork.<slug>` block with the
 * returned `image`. A name that is taken is refused before anything is uploaded.
 */
export async function addArtwork(
  target: ArtworkTarget,
  op: {
    name: string;
    file: File | null;
    /** What the piece is for; an element (the default) is not written into the text. */
    kind?: ArtworkKind;
    inUse?: readonly string[];
    /** True once the person cancelled: the picture may be stored, the draft is not written. */
    cancelled?: () => boolean;
  },
  upload: UploadArtwork = uploadThemeArtwork,
): Promise<ArtworkOutcome> {
  // Before anything is stored: a picture the text cannot take would be stored for nothing.
  if (artworkIsSourceOnly(target.text()))
    return fail("source-only", SPLICE_WORDS["source-only"]);
  const slug = artworkSlug(op.name);
  if (!slug) return fail("name", "Give the piece a name.");
  if (op.name.trim().length > 80)
    return fail("name", "Use a name of at most 80 characters.");
  const here = readArtworkPiece(target.text(), slug);
  if ((op.inUse ?? []).includes(slug) || (here.ok && here.value !== undefined))
    return fail("taken", SPLICE_WORDS.taken);
  const uploaded = await store(target, op.file, op.kind, upload);
  if (!stored(uploaded)) return uploaded;
  if (op.cancelled?.()) return fail("cancelled", "Cancelled.");
  const before = target.text();
  const result = addArtworkPiece(before, {
    name: op.name,
    image: uploaded.image,
    format: uploaded.format,
    ...(op.kind && op.kind !== DEFAULT_THEME_ARTWORK_KIND
      ? { kind: op.kind }
      : {}),
    read: null,
    inUse: op.inUse,
  });
  return finish(target, before, result, slug);
}

/**
 * Swaps the picture of an existing piece. Its kind changes only when the caller names another
 * one (a larger picture can need it); nothing else of the piece changes.
 */
export async function replaceArtwork(
  target: ArtworkTarget,
  op: {
    slug: string;
    file: File | null;
    kind?: ArtworkKind;
    cancelled?: () => boolean;
  },
  upload: UploadArtwork = uploadThemeArtwork,
): Promise<ArtworkOutcome> {
  // What the person saw, read before the upload: a text that moves meanwhile answers `changed`.
  const seen = readArtworkPiece(target.text(), op.slug);
  if (!seen.ok) return fail("invalid", SPLICE_WORDS.invalid);
  const had = artworkKindOf(seen.value as { kind?: unknown } | null);
  const kind = op.kind ?? had;
  const uploaded = await store(target, op.file, kind, upload);
  if (!stored(uploaded)) return uploaded;
  if (op.cancelled?.()) return fail("cancelled", "Cancelled.");
  const before = target.text();
  return finish(
    target,
    before,
    replaceArtworkImage(before, {
      slug: op.slug,
      image: uploaded.image,
      format: uploaded.format,
      ...(kind === had ? {} : { kind }),
      read: seen.value,
    }),
    op.slug,
  );
}

/** Retires a piece (`artwork.<slug>: null`, the splice's contract). */
export function retireArtwork(
  target: ArtworkTarget,
  slug: string,
): ArtworkOutcome {
  const before = target.text();
  const seen = readArtworkPiece(before, slug);
  if (!seen.ok) return fail("invalid", SPLICE_WORDS.invalid);
  return finish(
    target,
    before,
    retireArtworkPiece(before, { slug, read: seen.value }),
    slug,
  );
}

/** Takes a retirement back; with the piece as it was, it returns in place of the `null`. */
export function undoRetireArtwork(
  target: ArtworkTarget,
  slug: string,
  piece?: StoredPiece | null,
): ArtworkOutcome {
  const before = target.text();
  return finish(
    target,
    before,
    unretireArtworkPiece(before, {
      slug,
      read: null,
      ...(piece ? { piece } : {}),
    }),
    slug,
  );
}
