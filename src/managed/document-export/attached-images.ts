/**
 * DG-141 step 4: the attached images of an exported document (DG-139 step 6,
 * migration 028): a Markdown image whose destination is exactly
 * `asset:<lower-case uuid>` (`assetIdOfUrl`, the same test the reading page
 * draws by), found in the exported text with the reading page's own Markdown
 * parser (`parseMarkdown`), so text that only looks like an image (escaped,
 * in code) is left alone. DG-155: an Image asset picture (`ws/<id>`) is found
 * the same way (`workspaceImages`).
 *
 * - Where an image is fetched from (`imageSources`): an image of the root's
 *   own text from what the page shows (the caller's `AssetSource`: the
 *   publication's route, else the document's); an image of an included
 *   document's text from the document route without a revision, so the
 *   server answers for the person from that document's own revisions
 *   (DG-142's reading page names the included part's exact revision or
 *   publication, but the flattening plan does not carry those ids).
 * - `fetchAssetImage`, the default fetcher: a same-origin GET of the content
 *   route (`assetUrlFor`), the server authorizing the person, no redirect
 *   followed and the body capped as it is read; anything but a 200 of one of
 *   the four types the server stores (`ASSET_CONTENT_TYPES`) whose bytes
 *   start as that type does is no image (null).
 */
import { parseMarkdown } from "@elabs-ai/components-editor/markdown/parse";
import type { FlattenPlan } from "../../../server/managed/document-flatten.mjs";
import {
  ASSET_CONTENT_TYPES,
  assetIdOfUrl,
  assetUrlFor,
  imageAssetIdOfUrl,
  type AssetContentType,
  type AssetSource,
} from "../document-assets";

/** The most bytes the server stores for one image. */
export const IMAGE_MAX_BYTES = 16_777_216;

export const IMAGE_EXTENSIONS: Readonly<Record<AssetContentType, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/svg+xml": "svg",
};

export interface FetchedImage {
  contentType: AssetContentType;
  bytes: Uint8Array;
}

export interface ImageRequest {
  assetId: string;
  source: AssetSource;
}

/** The image's bytes as the person may read them, or null. */
export type ImageFetcher = (
  request: ImageRequest,
  signal?: AbortSignal,
) => Promise<FetchedImage | null>;

/** One attached image in a Markdown text: its id, alt text and `[start, end)`. */
export interface ImageUse {
  assetId: string;
  alt: string;
  span: [number, number];
}

interface MdNode {
  type: string;
  url?: string;
  alt?: string | null;
  children?: MdNode[];
  position?: { start: { offset?: number }; end: { offset?: number } };
}

/** Every `asset:` image of `text`, in order. */
export function attachedImages(text: string): ImageUse[] {
  return imagesOf(text, assetIdOfUrl);
}

/**
 * DG-155: every Image asset picture of `text` (a destination exactly `ws/<lower-case uuid>`,
 * `imageAssetIdOfUrl`, the test the reading page draws by), in order; `assetId` is then the
 * Image asset's document id.
 */
export function workspaceImages(text: string): ImageUse[] {
  return imagesOf(text, imageAssetIdOfUrl);
}

function imagesOf(
  text: string,
  idOf: (url: unknown) => string | null,
): ImageUse[] {
  const out: ImageUse[] = [];
  const walk = (node: MdNode) => {
    if (node.type === "image") {
      const assetId = idOf(node.url);
      const start = node.position?.start.offset;
      const end = node.position?.end.offset;
      if (
        assetId !== null &&
        typeof start === "number" &&
        typeof end === "number"
      )
        out.push({ assetId, alt: node.alt ?? "", span: [start, end] });
    }
    for (const child of node.children ?? []) walk(child);
  };
  walk(parseMarkdown(text) as unknown as MdNode);
  return out.sort((a, b) => a.span[0] - b.span[0]);
}

const sourceKey = (source: AssetSource) =>
  source.kind === "publication"
    ? `p:${source.publicationId}`
    : source.kind === "proposal"
      ? `q:${source.proposalId}`
      : `d:${source.revisionId ?? ""}`;

/**
 * Where each asset id of `plan`'s text is fetched from, in the order to try:
 * `root` for an image of the root's own text, the document route for one
 * inside an included stretch (`plan.sources`).
 */
export function imageSources(
  plan: FlattenPlan,
  root: AssetSource | null,
): Map<string, AssetSource[]> {
  const own: AssetSource = root ?? { kind: "document" };
  const included: AssetSource = { kind: "document" };
  const spans = plan.sources ?? [];
  const out = new Map<string, AssetSource[]>();
  for (const use of attachedImages(plan.text)) {
    const inside = spans.some(
      ({ span }) => use.span[0] >= span[0] && use.span[1] <= span[1],
    );
    const list = out.get(use.assetId) ?? [];
    const next = inside ? included : own;
    if (!list.some((source) => sourceKey(source) === sourceKey(next)))
      list.push(next);
    out.set(use.assetId, list);
  }
  for (const list of out.values())
    list.sort((a, b) => Number(a !== own) - Number(b !== own));
  return out;
}

const startsWith = (bytes: Uint8Array, prefix: readonly number[], at = 0) =>
  prefix.every((byte, i) => bytes[at + i] === byte);

/** Whether `bytes` start as `type` does (an SVG: its first non-blank byte is `<`). */
export function looksLike(type: AssetContentType, bytes: Uint8Array): boolean {
  switch (type) {
    case "image/png":
      return startsWith(
        bytes,
        [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
      );
    case "image/jpeg":
      return startsWith(bytes, [0xff, 0xd8, 0xff]);
    case "image/webp":
      return (
        startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) &&
        startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)
      );
    case "image/svg+xml": {
      let at = startsWith(bytes, [0xef, 0xbb, 0xbf]) ? 3 : 0;
      while (at < bytes.length && [0x20, 0x09, 0x0a, 0x0d].includes(bytes[at]!))
        at++;
      return bytes[at] === 0x3c;
    }
  }
}

/** A fetched image the export may write, else null. */
export function checkedImage(image: unknown): FetchedImage | null {
  if (typeof image !== "object" || image === null) return null;
  const { contentType, bytes } = image as Partial<FetchedImage>;
  if (
    !(ASSET_CONTENT_TYPES as readonly unknown[]).includes(contentType) ||
    !(bytes instanceof Uint8Array) ||
    bytes.length === 0 ||
    bytes.length > IMAGE_MAX_BYTES ||
    !looksLike(contentType!, bytes)
  )
    return null;
  return { contentType: contentType!, bytes };
}

/**
 * `body` read to its end, or null once it passes `max` bytes (the rest is
 * never read: the stream is cancelled). Rejects when the stream fails.
 */
export async function readCapped(
  body: ReadableStream<Uint8Array>,
  max: number,
): Promise<Uint8Array | null> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return bytes;
}

/** A `content-length` the server declared, or null when it is missing or not a number. */
function declaredLength(response: Response): number | null {
  const value = response.headers.get("content-length")?.trim() ?? "";
  return /^[0-9]+$/.test(value) ? Number(value) : null;
}

/**
 * The default fetcher: the content route, same origin, as the person.
 * A redirect is refused (the route never redirects; following one would
 * leave the route the server authorized). The body is read with a running
 * `IMAGE_MAX_BYTES` cap, whatever `content-length` says or whether it is
 * sent at all. Anything that fails, the request or the body part way,
 * makes that one image null (its "unavailable" note), unless `signal`
 * aborted the export: then it rejects.
 */
export const fetchAssetImage: ImageFetcher = async (request, signal) => {
  const failed = (error: unknown): null => {
    if (signal?.aborted) throw error;
    return null;
  };
  let response: Response;
  try {
    response = await fetch(assetUrlFor(request.source, request.assetId), {
      credentials: "same-origin",
      redirect: "error",
      ...(signal ? { signal } : {}),
    });
  } catch (error) {
    return failed(error);
  }
  const contentType = (response.headers.get("content-type") ?? "")
    .split(";")[0]!
    .trim()
    .toLowerCase();
  const declared = declaredLength(response);
  if (
    response.status !== 200 ||
    !response.body ||
    !(ASSET_CONTENT_TYPES as readonly string[]).includes(contentType) ||
    (declared !== null && declared > IMAGE_MAX_BYTES)
  ) {
    await response.body?.cancel().catch(() => undefined);
    return null;
  }
  let bytes: Uint8Array | null;
  try {
    bytes = await readCapped(response.body, IMAGE_MAX_BYTES);
  } catch (error) {
    return failed(error);
  }
  return bytes ? checkedImage({ contentType, bytes }) : null;
};
