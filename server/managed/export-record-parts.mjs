/**
 * The canonical part set of a document export (DG-141): which parts an export
 * rendered, in the order the document's reference resolution lists them
 * (pre-order: an include, then the parts it includes, at depth + 1).
 *
 * DG-145: the `ws/` images of each text (an Image asset, part name `image`)
 * are parts too. At each level the level's embeds come first, in pre-order;
 * then that text's own `images`, in the resolver's order (first use), at the
 * level's depth: the document's own images at depth 0 after every embed, and
 * an include's images after the parts it includes, at the include's depth + 1.
 *
 * Pure and browser-importable: no Node APIs. The browser computes the set
 * from the references response it rendered and sends it with the export
 * record; the server computes it again from its own resolution, as the person,
 * and refuses a record whose set differs. A part the person could read carries
 * the document, revision and publication it rendered; any other part
 * (restricted, cycle, too-deep, over-budget) carries only its status, never an
 * id, so the record says nothing about a part the exporter could not read.
 *
 * Audience: the set is the same for both audiences. A customer record lists
 * every part the resolution gives as the person, including any part the
 * customer rule leaves out of the customer file; which parts the file left
 * out is recomputable from the immutable revisions the record names. The
 * audience is still checked, so a caller cannot pass an unknown one.
 */

export const EXPORT_PART_NAMES = Object.freeze([
  "diagram",
  "story",
  "element",
  "catalog",
  "include",
  "image",
  // DG-261: a ::project part (migration 048 widened export_parts for it).
  "project",
  // DG-258: a ::product part (migration 057 widened export_parts for it).
  "product",
  // DG-554: a ::chart-asset part (migration 134 widened export_parts for it).
  "chart-asset",
  // DG-540: a ::whiteboard part (migration 146 widened export_parts for it).
  "whiteboard",
]);
export const EXPORT_PART_STATUSES = Object.freeze([
  "published",
  "draft",
  "withdrawn",
  "restricted",
  "cycle",
  "too-deep",
  "over-budget",
]);
export const EXPORT_AUDIENCES = Object.freeze(["internal", "customer"]);
/** At most this many parts per record (the reference parser's directive cap). */
export const MAX_EXPORT_PARTS = 2000;
/** Deepest nesting a part may have (the database bound). */
export const MAX_EXPORT_PART_DEPTH = 15;

const RESOLVED = new Set(["published", "draft", "withdrawn"]);
/** An embed is one of the embed directives (DG-261 adds `project`, DG-258 `product`, DG-554 `chart-asset`, DG-540 `whiteboard`); `image` is never an embed. */
const EMBED_NAMES = new Set([
  "diagram",
  "story",
  "element",
  "catalog",
  "include",
  "project",
  "product",
  "chart-asset",
  "whiteboard",
]);
/** A `ws/` image is never a cycle or too deep (DG-145 `ResolvedImage`). */
const IMAGE_STATUSES = new Set([
  "published",
  "draft",
  "withdrawn",
  "restricted",
  "over-budget",
]);
const PART_KEYS = [
  "depth",
  "name",
  "status",
  "documentId",
  "revisionId",
  "publicationId",
];
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function invalid(message) {
  return new TypeError(`Invalid export part set: ${message}.`);
}
function plain(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype ||
      Object.getPrototypeOf(value) === null)
  );
}
function uuid(value, what) {
  if (typeof value !== "string" || !UUID.test(value))
    throw invalid(`${what} is not a UUID`);
  return value.toLowerCase();
}

/** One part, normalized; `ids` holds documentId/revisionId/publicationId or nothing. */
function part(depth, name, status, ids) {
  if (!EXPORT_PART_NAMES.includes(name)) throw invalid("unknown part name");
  if (!EXPORT_PART_STATUSES.includes(status))
    throw invalid("unknown part status");
  if (name === "image" && !IMAGE_STATUSES.has(status))
    throw invalid("an image part cannot have this status");
  if (
    !Number.isSafeInteger(depth) ||
    depth < 0 ||
    depth > MAX_EXPORT_PART_DEPTH
  )
    throw invalid("part depth out of range");
  if (!RESOLVED.has(status))
    return {
      depth,
      name,
      status,
      documentId: null,
      revisionId: null,
      publicationId: null,
    };
  const documentId = uuid(ids?.documentId, "documentId"),
    revisionId = uuid(ids?.revisionId, "revisionId");
  // A draft renders a revision, not a publication; a published or withdrawn
  // part renders exactly one publication.
  const publicationId =
    status === "draft" ? null : uuid(ids?.publicationId, "publicationId");
  return { depth, name, status, documentId, revisionId, publicationId };
}

/**
 * The canonical part list of one export, from a DocumentReferences response:
 * its `embeds` and its `images` (DG-145), and the `embeds` and `images` of
 * every include that nests (see the module comment for the order). An absent
 * `images` lists none, as the browser's parser reads an answer without it.
 * Throws a TypeError for a malformed entry and a RangeError when the set holds
 * more than MAX_EXPORT_PARTS parts.
 *
 * @param {{ embeds: readonly object[], images?: readonly object[] }} references
 * @param {{ audience: "internal" | "customer" }} options
 */
export function exportPartSet(references, { audience } = {}) {
  if (!EXPORT_AUDIENCES.includes(audience)) throw invalid("unknown audience");
  if (!plain(references)) throw invalid("references is not an object");
  if (!Array.isArray(references.embeds)) throw invalid("embeds is not a list");
  const out = [];
  const add = (depth, name, entry) => {
    if (out.length >= MAX_EXPORT_PARTS)
      throw new RangeError("Too many export parts.");
    const resolved = RESOLVED.has(entry.status);
    if (resolved && !plain(entry.target))
      throw invalid("resolved part without a target");
    out.push(part(depth, name, entry.status, resolved ? entry.target : null));
  };
  const imagesOf = (images) => {
    if (images === undefined) return [];
    if (!Array.isArray(images)) throw invalid("images is not a list");
    return images;
  };
  const walk = (entries, images, depth) => {
    for (const entry of entries) {
      if (!plain(entry)) throw invalid("embed is not an object");
      if (!EMBED_NAMES.has(entry.name)) throw invalid("unknown embed name");
      add(depth, entry.name, entry);
      if (entry.embeds !== undefined) {
        if (!Array.isArray(entry.embeds))
          throw invalid("nested embeds is not a list");
        walk(entry.embeds, imagesOf(entry.images), depth + 1);
      } else if (entry.images !== undefined)
        throw invalid("images without nested embeds");
    }
    // DG-145: this text's own `ws/` images follow its embeds, at its depth.
    for (const image of images) {
      if (!plain(image)) throw invalid("image is not an object");
      add(depth, "image", image);
    }
  };
  walk(references.embeds, imagesOf(references.images), 0);
  return out;
}

/**
 * A part list as a client sent it, checked strictly (exact keys, known names
 * and statuses, ids exactly when the status is readable) and normalized.
 * Throws a TypeError when it is malformed.
 *
 * @param {unknown} value
 */
export function exportPartList(value) {
  if (!Array.isArray(value)) throw invalid("parts is not a list");
  if (value.length > MAX_EXPORT_PARTS)
    throw invalid("parts holds too many entries");
  return value.map((item) => {
    if (!plain(item)) throw invalid("part is not an object");
    const keys = Object.keys(item).sort();
    if (
      keys.length !== PART_KEYS.length ||
      ![...PART_KEYS].sort().every((k, i) => k === keys[i])
    )
      throw invalid("part has unexpected keys");
    const normalized = part(item.depth, item.name, item.status, item);
    if (
      !RESOLVED.has(item.status) &&
      (item.documentId !== null ||
        item.revisionId !== null ||
        item.publicationId !== null)
    )
      throw invalid("an unreadable part carries an id");
    if (item.status === "draft" && item.publicationId !== null)
      throw invalid("a draft part carries a publication");
    return normalized;
  });
}

/** True when two normalized part lists are the same set, in the same order. */
export function samePartSet(a, b) {
  if (a.length !== b.length) return false;
  return a.every((x, i) => PART_KEYS.every((key) => x[key] === b[i][key]));
}
