/**
 * DG-145 step 4: what the picture side of an Image asset's page shows. React-free.
 *
 * An Image asset is a YAML descriptor (`asset`, `title`, `alt`, `caption`, `credit`) whose every
 * revision links exactly one image object. The page draws that object, read from the snapshot of
 * the revision (or publication) shown, never from the descriptor: the descriptor's `asset` hash
 * is text anyone may edit, while the link is the server's. A descriptor that does not parse still
 * shows the picture; the editor shows its problems.
 *
 * Picture addresses:
 * - a revision: `/api/v1/assets/{assetId}/content?revisionId={revisionId}`. The snapshot's own
 *   revision-scope `contentUrl` names no revision, and without one the server looks for the
 *   document the picture was first uploaded for (the source Markdown document), so a reader of
 *   the image who cannot read that source would get 404.
 * - a publication: the publication snapshot's own `contentUrl`
 *   (`/api/v1/publications/{publicationId}/assets/{assetId}/content`).
 * - a proposal under review: the submitted snapshot's own `contentUrl`
 *   (`/api/v1/proposals/{proposalId}/assets/{assetId}/content`), which the review's audience may
 *   read even when they cannot read the author's document.
 * A review already holds its submitted and published snapshots: their `assets` come with the
 * source, and the picture needs no request.
 */
import { parseArchYaml } from "../spec/dialect/parse";
import type { DocumentKind } from "./guards";

/**
 * Whether a document's page asks the references route for its pinned parts. An Image asset and a
 * brand template pin nothing, nor do a table, a workbook and a form (the registry's `references: "none"`; the route answers 404 for
 * them, and so does the reader-marks visit, which reads the same parts), so their pages never
 * ask.
 */
export function asksReferences(kind: DocumentKind): boolean {
  return (
    kind !== "image" &&
    kind !== "story-template" &&
    kind !== "table" &&
    kind !== "workbook" &&
    kind !== "form"
  );
}

/** The version of the image the page shows. */
export type PictureSource =
  | { kind: "revision"; documentId: string; revisionId: string }
  | {
      kind: "publication";
      publicationId: string;
      /** The publication snapshot's image objects, when the page already holds it (a review). */
      assets?: readonly LinkedImage[];
    }
  /** A proposal's submitted snapshot in its review; the review holds its image objects. */
  | { kind: "proposal"; proposalId: string; assets: readonly LinkedImage[] };

/** One image object a snapshot links (`assets[]` of a render snapshot). */
export interface LinkedImage {
  id: string;
  contentType: string;
  /** The snapshot's own address for the bytes. */
  contentUrl: string;
}

const ID = /^[A-Za-z0-9-]{1,64}$/;
const TYPES = ["image/png", "image/jpeg", "image/webp", "image/svg+xml"];

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** The `assets` of a render snapshot response; entries that are malformed are left out. */
function assetsOf(snapshot: unknown): LinkedImage[] {
  const list = record(snapshot)?.assets;
  if (!Array.isArray(list)) return [];
  const out: LinkedImage[] = [];
  for (const item of list) {
    const a = record(item);
    if (
      a !== null &&
      typeof a.id === "string" &&
      ID.test(a.id) &&
      typeof a.contentType === "string" &&
      TYPES.includes(a.contentType) &&
      typeof a.contentUrl === "string"
    )
      out.push({
        id: a.id,
        contentType: a.contentType,
        contentUrl: a.contentUrl,
      });
  }
  return out;
}

/** `GET /documents/{id}/revisions/{revisionId}/snapshot`: the image objects it links. */
export function parseRevisionImages(value: unknown): LinkedImage[] {
  return assetsOf(value);
}

/** `GET /publications/{id}/snapshot`: the image objects its snapshot links. */
export function parsePublicationImages(value: unknown): LinkedImage[] {
  return assetsOf(record(value)?.snapshot);
}

/** The image objects that come with the source (a snapshot the page holds), else null: load them. */
export function heldImages(
  source: PictureSource,
): readonly LinkedImage[] | null {
  return source.kind === "revision" ? null : (source.assets ?? null);
}

/** The one image an Image asset links, or null when the snapshot links none or several. */
export function linkedImage(
  assets: readonly LinkedImage[],
): LinkedImage | null {
  return assets.length === 1 ? (assets[0] ?? null) : null;
}

/**
 * Where the browser fetches the picture. Null when the address would not be this version's own
 * (a publication's or proposal's `contentUrl` that names another scope or asset is never
 * followed).
 */
export function pictureAddress(
  source: PictureSource,
  image: LinkedImage,
): string | null {
  if (source.kind === "revision")
    return `/api/v1/assets/${encodeURIComponent(image.id)}/content?revisionId=${encodeURIComponent(source.revisionId)}`;
  const scope =
    source.kind === "publication"
      ? `publications/${encodeURIComponent(source.publicationId)}`
      : `proposals/${encodeURIComponent(source.proposalId)}`;
  const expected = `/api/v1/${scope}/assets/${encodeURIComponent(image.id)}/content`;
  return image.contentUrl === expected ? image.contentUrl : null;
}

/** The descriptor's text fields, as plain text; a field that is missing or not a string is "". */
export interface ImageDescription {
  title: string;
  alt: string;
  caption: string;
  credit: string;
  /** False when the text is not a YAML mapping: the picture is still shown. */
  parsed: boolean;
}

const EMPTY: ImageDescription = {
  title: "",
  alt: "",
  caption: "",
  credit: "",
  parsed: false,
};

export function describeImage(text: string): ImageDescription {
  let raw: unknown;
  try {
    raw = parseArchYaml(text).raw;
  } catch {
    return EMPTY;
  }
  const map = record(raw);
  if (map === null) return EMPTY;
  const field = (key: string): string => {
    const value = map[key];
    return typeof value === "string" ? value : "";
  };
  return {
    title: field("title"),
    alt: field("alt"),
    caption: field("caption"),
    credit: field("credit"),
    parsed: true,
  };
}

/** What the picture side loads: the version's image, found or not. */
export type PictureState =
  | { kind: "loading" }
  | { kind: "ready"; image: LinkedImage | null }
  | { kind: "failed"; message: string };

/** What the picture side draws. */
export type ImagePicturePlan =
  | { kind: "loading" }
  | { kind: "failed"; message: string }
  /** The version links no single image object (nothing to draw). */
  | { kind: "missing" }
  | {
      kind: "picture";
      src: string;
      alt: string;
      title: string;
      caption: string;
      credit: string;
    };

export const IMAGE_PAGE_LABELS = {
  region: "Image",
  loading: "Loading the picture…",
  missing: "This version links no picture.",
  failed: (message: string) => `The picture could not be loaded (${message}).`,
  fallbackAlt: "Image",
  credit: (credit: string) => `Credit: ${credit}`,
} as const;

/** The picture side for the shown descriptor `text` and the version's loaded image. */
export function imagePicturePlan(
  text: string,
  source: PictureSource,
  state: PictureState,
): ImagePicturePlan {
  if (state.kind === "loading") return { kind: "loading" };
  if (state.kind === "failed")
    return { kind: "failed", message: state.message };
  const src = state.image ? pictureAddress(source, state.image) : null;
  if (src === null) return { kind: "missing" };
  const d = describeImage(text);
  return {
    kind: "picture",
    src,
    alt: d.alt || d.title || IMAGE_PAGE_LABELS.fallbackAlt,
    title: d.title,
    caption: d.caption,
    credit: d.credit,
  };
}
