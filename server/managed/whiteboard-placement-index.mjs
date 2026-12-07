import {
  ID_PATTERN,
  parseWhiteboard,
} from "../../src/spec/whiteboard-source.mjs";

/** The longest part the reference index stores: a story scene's key of nine segments of 64. */
const PART_MAX = 600;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Whether `asset` can name an Atlas document (the dialect takes any non-empty string). */
export const isDocumentId = (asset) =>
  typeof asset === "string" && UUID.test(asset);

/**
 * DG-537: what a whiteboard's revision stores for the reference index
 * (`revisions.whiteboard_placements`, migration 135): each placement as
 * `{id, asset, part}`, in board order. Pure.
 *
 * The index follows the board and never refuses one: a placement whose asset is
 * not a document ID is left out (it can name no document), and a part the
 * index cannot hold (longer than PART_MAX characters, or text PostgreSQL's
 * jsonb refuses) is stored as null, the whole document.
 */
export function placementIndex(text) {
  const { value } = parseWhiteboard(text);
  const objects = Array.isArray(value?.objects) ? value.objects : [];
  const seen = new Set();
  const list = [];
  for (const o of objects) {
    if (
      o?.type !== "placement" ||
      typeof o.id !== "string" ||
      !ID_PATTERN.test(o.id) ||
      seen.has(o.id) ||
      !isDocumentId(o.asset)
    )
      continue;
    seen.add(o.id);
    const part =
      typeof o.part === "string" &&
      o.part.length > 0 &&
      o.part.length <= PART_MAX &&
      !o.part.includes("\u0000") &&
      o.part.isWellFormed()
        ? o.part
        : null;
    list.push({ id: o.id, asset: o.asset.toLowerCase(), part });
  }
  return list;
}
