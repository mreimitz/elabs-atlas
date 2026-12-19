/**
 * DG-544 G5 and G6: the shape of the whiteboard launch journey's board, one description that the
 * browser walk (`whiteboard-journey-walk.mjs`) and the MCP suite
 * (`scripts/integration/managed-mcp-whiteboard-journey.test.mjs`) both assert, so the two ways
 * through the journey are held to the same board.
 *
 * The journey's board: one sticky note, one grid layout whose cells hold four placements (a
 * diagram, a document, an image and a source only some readers may read), one frame around the
 * layout, and three walkthrough steps: the frame, the sticky note, and a drawn area.
 *
 * `journeyShape` reduces a board (`loadWhiteboard(text).board`) to what both ways must agree on:
 * no IDs, no boxes, nothing either way chooses on its own.
 */

/** The title the journey gives its frame, in the browser and over MCP. */
export const JOURNEY_FRAME_TITLE = "Launch frame";

/** The roles of the four placed sources, sorted. */
export const JOURNEY_ROLES = Object.freeze([
  "diagram",
  "document",
  "image",
  "restricted",
]);

/** The shape both ways through the journey store. */
export const JOURNEY_SHAPE = Object.freeze({
  counts: { frame: 1, layout: 1, placement: 4, sticky: 1 },
  placements: JOURNEY_ROLES.map((role) => [role, "live", null]),
  layout: { preset: "grid", cells: 6, filled: 4 },
  frame: { title: JOURNEY_FRAME_TITLE, holds: [...JOURNEY_ROLES] },
  steps: [
    { view: "frame", target: "frame" },
    { view: "objects", target: ["sticky"] },
    { view: "rect", target: null },
  ],
});

const sorted = (list) => [...list].sort();

/**
 * The journey shape of `board`. `roles` maps each placed source's document ID to its role
 * (`diagram`, `document`, `image` or `restricted`); a placement of another source is `unknown`.
 */
export function journeyShape(board, roles) {
  const objects = board?.objects ?? [];
  const byId = new Map(objects.map((object) => [object.id, object]));
  const counts = {};
  for (const { type } of objects) counts[type] = (counts[type] ?? 0) + 1;
  const roleOf = (object) =>
    object?.type === "placement"
      ? (roles[String(object.asset).toLowerCase()] ?? "unknown")
      : null;
  const placements = objects
    .filter((object) => object.type === "placement")
    .map((object) => [roleOf(object), object.resolution, object.part ?? null])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  const layout = objects.find((object) => object.type === "layout");
  const frame = objects.find((object) => object.type === "frame");
  /** The roles of the placements an object holds, through frame, group and layout cells. */
  const holds = (object, seen = new Set()) => {
    if (!object || seen.has(object.id)) return [];
    seen.add(object.id);
    const role = roleOf(object);
    if (role) return [role];
    const inside = [
      ...(object.members ?? []),
      ...(object.cells ?? []).flatMap((cell) => cell.members ?? []),
    ];
    return inside.flatMap((id) => holds(byId.get(id), seen));
  };
  const stepOf = ({ view = {} }) => {
    const [key] = Object.keys(view).filter((name) => name !== "was");
    const value = view[key];
    if (key === "frame")
      return { view: key, target: value === frame?.id ? "frame" : value };
    if (key === "objects")
      return {
        view: key,
        target: value.map((id) => byId.get(id)?.type ?? "missing"),
      };
    if (key === "rect") return { view: key, target: null };
    return { view: key ?? null, target: value ?? null };
  };
  return {
    counts,
    placements,
    layout: layout
      ? {
          preset: layout.layout,
          cells: layout.cells?.length ?? 0,
          filled: (layout.cells ?? []).filter(
            (cell) => (cell.members ?? []).length > 0,
          ).length,
        }
      : null,
    frame: frame
      ? { title: frame.title ?? null, holds: sorted(holds(frame)) }
      : null,
    steps: (board?.steps ?? []).map(stepOf),
  };
}
