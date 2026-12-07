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

/**
 * DG-574: `text` with every placement of a document `map` names (document ID
 * to document ID, an object or a Map) naming the other one instead, and how
 * many were written. Nothing else in the text changes, not a comment or a
 * quote. The same shape as the content engine's `rewriteWsRefs`, which does
 * this for the `ws/` references of the other kinds. Pure.
 */
export function rewritePlacements(text, map) {
  const to = new Map(
    [...(map instanceof Map ? map : Object.entries(map))].map(([from, id]) => [
      from.toLowerCase(),
      id.toLowerCase(),
    ]),
  );
  const { value, document } = parseWhiteboard(text);
  const found = [];
  if (Array.isArray(value?.objects))
    value.objects.forEach((o, index) => {
      if (o?.type !== "placement" || !isDocumentId(o.asset)) return;
      const id = to.get(o.asset.toLowerCase());
      const range = document.getIn(["objects", index, "asset"], true)?.range;
      if (id === undefined || !range) return;
      // Inside quotes the ID starts after them; written with escapes it is not found.
      const at = text.slice(range[0], range[1]).indexOf(o.asset);
      if (at >= 0) found.push([range[0] + at, id]);
    });
  let written = "",
    from = 0;
  for (const [at, id] of found.sort((a, b) => a[0] - b[0])) {
    written += text.slice(from, at) + id;
    from = at + id.length;
  }
  return { text: written + text.slice(from), count: found.length };
}
