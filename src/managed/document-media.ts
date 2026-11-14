/**
 * DG-157: the document Media folder as the browser sees it. React-free.
 *
 * Contract (RS-13 concept section 4): `GET /api/v1/documents/{id}/media` answers a
 * `MediaListing`; the folder and item routes answer a `MediaFolder` or `MediaItem`, each with its
 * own ETag (also in the body as `etag`). Parsers are strict like the other managed parsers: a
 * missing, extra or wrongly typed member throws `ManagedResponseError`, which the client reports
 * as an unexpected response.
 */
import { documentAssetUrl } from "./document-assets";
import {
  ManagedResponseError,
  parseSubjectDisplay,
  type SubjectDisplay,
} from "./guards";
import { CANONICAL_UUID } from "./uuid";

export const MEDIA_NAME_MIN = 1;
export const MEDIA_NAME_MAX = 100;

export interface MediaFolder {
  id: string;
  /** `null` is the Media top level's direct child. */
  parentId: string | null;
  name: string;
  createdAt: string;
  etag: string;
}

export interface MediaItem {
  id: string;
  /** `null` is the Media top level. */
  folderId: string | null;
  name: string;
  kind: "picture";
  assetId: string;
  contentType: string;
  byteLength: number;
  contentHash: string;
  createdAt: string;
  /** Who uploaded the picture. */
  createdBy: SubjectDisplay;
  /** The document's head revision links this picture, so it cannot be deleted. */
  linkedInHead: boolean;
  etag: string;
}

export interface MediaLimits {
  maxPictureBytes: number;
  maxItems: number;
  maxFolders: number;
  maxDepth: number;
}

export interface MediaListing {
  documentId: string;
  /**
   * The revision every item's `linkedInHead` was decided on: the head for a writer, the published
   * revision for anyone else. A linked picture is shown through it (`mediaPictureUrl`).
   */
  revisionId: string;
  canWrite: boolean;
  limits: MediaLimits;
  folders: MediaFolder[];
  items: MediaItem[];
}

const ETAG = /^"[A-Za-z0-9_-]+"$/;
const DATE_TIME =
  /^\d{4}-\d{2}-\d{2}[Tt]\d{2}:\d{2}:\d{2}(\.\d+)?([Zz]|[+-]\d{2}:\d{2})$/;

type Obj = Record<string, unknown>;

function fail(where: string): never {
  throw new ManagedResponseError(where);
}

function exact(value: unknown, where: string, keys: readonly string[]): Obj {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    fail(where);
  const record = value as Obj;
  for (const key of Object.keys(record))
    if (!keys.includes(key)) fail(`${where}.${key}`);
  for (const key of keys) if (!(key in record)) fail(`${where}.${key}`);
  return record;
}

function text(value: unknown, where: string, min: number, max: number) {
  if (typeof value !== "string") fail(where);
  const length = [...value].length;
  if (length < min || length > max) fail(where);
  return value;
}

function uuid(value: unknown, where: string): string {
  const v = text(value, where, 1, 64);
  if (!CANONICAL_UUID.test(v)) fail(where);
  return v;
}

function nullableUuid(value: unknown, where: string): string | null {
  return value === null ? null : uuid(value, where);
}

function etag(value: unknown, where: string): string {
  const v = text(value, where, 3, 256);
  if (!ETAG.test(v)) fail(where);
  return v;
}

function dateTime(value: unknown, where: string): string {
  const v = text(value, where, 1, 64);
  if (!DATE_TIME.test(v) || Number.isNaN(Date.parse(v))) fail(where);
  return v;
}

function count(value: unknown, where: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0)
    fail(where);
  return value;
}

function mediaName(value: unknown, where: string): string {
  return text(value, where, MEDIA_NAME_MIN, MEDIA_NAME_MAX);
}

export function parseMediaFolder(
  value: unknown,
  where = "MediaFolder",
): MediaFolder {
  const v = exact(value, where, [
    "id",
    "parentId",
    "name",
    "createdAt",
    "etag",
  ]);
  return {
    id: uuid(v.id, `${where}.id`),
    parentId: nullableUuid(v.parentId, `${where}.parentId`),
    name: mediaName(v.name, `${where}.name`),
    createdAt: dateTime(v.createdAt, `${where}.createdAt`),
    etag: etag(v.etag, `${where}.etag`),
  };
}

export function parseMediaItem(value: unknown, where = "MediaItem"): MediaItem {
  const v = exact(value, where, [
    "id",
    "folderId",
    "name",
    "kind",
    "assetId",
    "contentType",
    "byteLength",
    "contentHash",
    "createdAt",
    "createdBy",
    "linkedInHead",
    "etag",
  ]);
  if (v.kind !== "picture") fail(`${where}.kind`);
  if (typeof v.linkedInHead !== "boolean") fail(`${where}.linkedInHead`);
  return {
    id: uuid(v.id, `${where}.id`),
    folderId: nullableUuid(v.folderId, `${where}.folderId`),
    name: mediaName(v.name, `${where}.name`),
    kind: "picture",
    assetId: uuid(v.assetId, `${where}.assetId`),
    contentType: text(v.contentType, `${where}.contentType`, 1, 255),
    byteLength: count(v.byteLength, `${where}.byteLength`),
    contentHash: text(v.contentHash, `${where}.contentHash`, 1, 256),
    createdAt: dateTime(v.createdAt, `${where}.createdAt`),
    createdBy: parseSubjectDisplay(v.createdBy, `${where}.createdBy`),
    linkedInHead: v.linkedInHead,
    etag: etag(v.etag, `${where}.etag`),
  };
}

function parseLimits(value: unknown, where: string): MediaLimits {
  const v = exact(value, where, [
    "maxPictureBytes",
    "maxItems",
    "maxFolders",
    "maxDepth",
  ]);
  return {
    maxPictureBytes: count(v.maxPictureBytes, `${where}.maxPictureBytes`),
    maxItems: count(v.maxItems, `${where}.maxItems`),
    maxFolders: count(v.maxFolders, `${where}.maxFolders`),
    maxDepth: count(v.maxDepth, `${where}.maxDepth`),
  };
}

export function parseMediaListing(
  value: unknown,
  where = "MediaListing",
): MediaListing {
  const v = exact(value, where, [
    "documentId",
    "revisionId",
    "canWrite",
    "limits",
    "folders",
    "items",
  ]);
  if (typeof v.canWrite !== "boolean") fail(`${where}.canWrite`);
  if (!Array.isArray(v.folders) || v.folders.length > 1000)
    fail(`${where}.folders`);
  if (!Array.isArray(v.items) || v.items.length > 10000) fail(`${where}.items`);
  return {
    documentId: uuid(v.documentId, `${where}.documentId`),
    revisionId: uuid(v.revisionId, `${where}.revisionId`),
    canWrite: v.canWrite,
    limits: parseLimits(v.limits, `${where}.limits`),
    folders: v.folders.map((f, i) =>
      parseMediaFolder(f, `${where}.folders[${i}]`),
    ),
    items: v.items.map((m, i) => parseMediaItem(m, `${where}.items[${i}]`)),
  };
}

/**
 * The content URL a Media picture is shown with. A picture the listing's revision links goes
 * through that revision, which serves exactly its readers, so a reader of the published revision
 * sees every picture it is shown, also one uploaded for another document. A picture no revision
 * links yet is asked without a revision: only a writer of the document gets it.
 */
export function mediaPictureUrl(
  listing: Pick<MediaListing, "revisionId">,
  item: Pick<MediaItem, "assetId" | "linkedInHead">,
): string {
  return item.linkedInHead
    ? documentAssetUrl(item.assetId, listing.revisionId)
    : documentAssetUrl(item.assetId);
}

// ── Names ───────────────────────────────────────────────────────────────────────────────

/** The name a person typed, trimmed. */
export function trimMediaName(name: string): string {
  return name.trim();
}

/** A name the server accepts: trimmed, 1 to 100 characters (code points). */
export function isValidMediaName(name: string): boolean {
  if (name !== name.trim()) return false;
  const length = [...name].length;
  return length >= MEDIA_NAME_MIN && length <= MEDIA_NAME_MAX;
}

/** A plain sentence for a name that is not valid, or null when it is. Checks the trimmed text. */
export function mediaNameProblem(name: string): string | null {
  const length = [...trimMediaName(name)].length;
  if (length < MEDIA_NAME_MIN) return "Enter a name.";
  if (length > MEDIA_NAME_MAX)
    return `Use at most ${MEDIA_NAME_MAX} characters.`;
  return null;
}

const byName = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name, undefined, { sensitivity: "accent" }) ||
  (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

// ── Tree ────────────────────────────────────────────────────────────────────────────────

export interface MediaTreeNode {
  folder: MediaFolder;
  folders: MediaTreeNode[];
  items: MediaItem[];
}

export interface MediaTree {
  /** Top level: folders with `parentId null` and items with `folderId null`. */
  folders: MediaTreeNode[];
  items: MediaItem[];
}

/**
 * The nested folders with their pictures, every level sorted by name ignoring case. A folder whose
 * parent is missing from the listing, or that sits in a cycle, is not reachable and is left out
 * rather than drawn at the wrong place; the same holds for an item in an unknown folder.
 */
export function buildMediaTree(listing: {
  folders: readonly MediaFolder[];
  items: readonly MediaItem[];
}): MediaTree {
  const nodes = new Map<string, MediaTreeNode>();
  for (const folder of listing.folders)
    nodes.set(folder.id, { folder, folders: [], items: [] });
  const top: MediaTree = { folders: [], items: [] };
  for (const node of nodes.values()) {
    const { parentId } = node.folder;
    if (parentId === null) top.folders.push(node);
    else nodes.get(parentId)?.folders.push(node);
  }
  for (const item of listing.items) {
    if (item.folderId === null) top.items.push(item);
    else nodes.get(item.folderId)?.items.push(item);
  }
  const sort = (level: { folders: MediaTreeNode[]; items: MediaItem[] }) => {
    level.folders.sort((a, b) => byName(a.folder, b.folder));
    level.items.sort(byName);
    level.folders.forEach(sort);
  };
  sort(top);
  return top;
}
