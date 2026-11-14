/**
 * DG-139 step 6: attached images of a Markdown document, as pure data. The `StagedAsset` answer
 * of `uploadAsset` with its strict guard, the three content-route builders, the `asset:<uuid>`
 * destination the document text uses, and the alt text made from a file name. Nothing here reads
 * React, Monaco or the network; the client, the authoring aids and the preview use it.
 */
import { CANONICAL_UUID, isCanonicalUuid } from "./uuid";
import { dateTime, fail, integer, oneOf, shape, string, uuid } from "./guards";

/** The four image types the server stores (contract `StagedAsset.contentType`). */
export const ASSET_CONTENT_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/svg+xml",
] as const;
export type AssetContentType = (typeof ASSET_CONTENT_TYPES)[number];

/** The `accept` list of the hidden file input. */
export const ASSET_ACCEPT = ASSET_CONTENT_TYPES.join(",");

export function isAssetContentType(value: unknown): value is AssetContentType {
  return (
    typeof value === "string" &&
    (ASSET_CONTENT_TYPES as readonly string[]).includes(value)
  );
}

/** `components.schemas.StagedAsset`. */
export interface StagedAsset {
  id: string;
  documentId: string;
  expectedRevisionId: string;
  contentType: AssetContentType;
  byteLength: number;
  contentHash: string;
  createdAt: string;
  expiresAt: string;
  status: "validated";
}

const STAGED_KEYS = [
  "id",
  "documentId",
  "expectedRevisionId",
  "contentType",
  "byteLength",
  "contentHash",
  "createdAt",
  "expiresAt",
  "status",
] as const;

export function parseStagedAsset(
  value: unknown,
  where = "StagedAsset",
): StagedAsset {
  const v = shape(value, where, STAGED_KEYS);
  if (v.status !== "validated") fail(`${where}.status`);
  return {
    id: uuid(v.id, `${where}.id`, 36),
    documentId: uuid(v.documentId, `${where}.documentId`, 36),
    expectedRevisionId: uuid(
      v.expectedRevisionId,
      `${where}.expectedRevisionId`,
      36,
    ),
    contentType: oneOf(
      v.contentType,
      `${where}.contentType`,
      ASSET_CONTENT_TYPES,
    ),
    byteLength: integer(v.byteLength, `${where}.byteLength`, 1, 16_777_216),
    contentHash: string(v.contentHash, `${where}.contentHash`, {
      min: 71,
      max: 71,
      pattern: /^sha256:[a-f0-9]{64}$/,
    }),
    createdAt: dateTime(v.createdAt, `${where}.createdAt`, 64),
    expiresAt: dateTime(v.expiresAt, `${where}.expiresAt`, 64),
    status: "validated",
  };
}

// ── The destination a document's text uses ──────────────────────────────────────────────

const ASSET_URL = new RegExp(`^asset:(${CANONICAL_UUID.source.slice(1, -1)})$`);

/** The asset id of an image destination that is exactly `asset:<lower-case uuid>`, else null. */
export function assetIdOfUrl(url: unknown): string | null {
  if (typeof url !== "string") return null;
  const match = ASSET_URL.exec(url);
  return match ? (match[1] ?? null) : null;
}

const WS_URL = new RegExp(`^ws/(${CANONICAL_UUID.source.slice(1, -1)})$`);

/** DG-145: the Image asset id of an image destination that is exactly `ws/<lower-case uuid>`. */
export function imageAssetIdOfUrl(url: unknown): string | null {
  if (typeof url !== "string") return null;
  const match = WS_URL.exec(url);
  return match ? (match[1] ?? null) : null;
}

/** The Markdown the editor inserts for an uploaded image. */
export function imageMarkdown(assetId: string, alt: string): string {
  return `![${alt}](asset:${assetId})`;
}

// ── Content routes (same origin; the server authorizes every fetch) ─────────────────────

const V1 = "/api/v1";

function segmentId(value: string): string {
  if (!isCanonicalUuid(value)) throw new Error("Invalid identifier.");
  return value;
}

function segment(value: string): string {
  if (!isCanonicalUuid(value)) throw new Error("Invalid identifier.");
  return encodeURIComponent(value);
}

/** An image of a document's saved or staged text, for those who may read the document. */
export function documentAssetUrl(assetId: string, revisionId?: string): string {
  const query =
    revisionId === undefined
      ? ""
      : `?revisionId=${encodeURIComponent(segmentId(revisionId))}`;
  return `${V1}/assets/${segment(assetId)}/content${query}`;
}

/** An image of a publication, for the publication's audience. */
export function publicationAssetUrl(
  publicationId: string,
  assetId: string,
): string {
  return `${V1}/publications/${segment(publicationId)}/assets/${segment(assetId)}/content`;
}

/** An image of a proposal's submitted revision, for the proposal's audience. */
export function proposalAssetUrl(proposalId: string, assetId: string): string {
  return `${V1}/proposals/${segment(proposalId)}/assets/${segment(assetId)}/content`;
}

/** What a rendered document body shows, which decides the content route of its images. */
export type AssetSource =
  | { kind: "document"; revisionId?: string }
  | { kind: "publication"; publicationId: string }
  | { kind: "proposal"; proposalId: string };

export function assetUrlFor(source: AssetSource, assetId: string): string {
  switch (source.kind) {
    case "publication":
      return publicationAssetUrl(source.publicationId, assetId);
    case "proposal":
      return proposalAssetUrl(source.proposalId, assetId);
    default:
      return documentAssetUrl(assetId, source.revisionId);
  }
}

// ── Alt text ────────────────────────────────────────────────────────────────────────────

const ALT_MAX = 80;

/**
 * The alt text for a file: its name without the extension, with `[`, `]`, `(`, `)`, `\` and
 * control characters removed, at most 80 characters; "image" when nothing is left.
 */
export function altTextOf(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  const stem = dot > 0 ? fileName.slice(0, dot) : fileName;
  const cleaned = [...stem]
    // eslint-disable-next-line no-control-regex -- control characters are removed on purpose.
    .filter((c) => !/[[\]()\\\u0000-\u001f\u007f-\u009f]/.test(c))
    .slice(0, ALT_MAX)
    .join("")
    .trim();
  return cleaned || "image";
}
