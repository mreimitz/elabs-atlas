import {
  MIN_SIZE,
  boundsOf,
  expandForMove,
  resizeBox,
  type ResizeHandle,
} from "../../spec/whiteboard-geometry.mjs";
import {
  WHITEBOARD_GUIDE_OVERHANG_PX,
  snapWhiteboardBox,
  type ReusableGuide,
  type SnapAxis,
  type SnapGuide,
  type SnapMode,
  type SnapRequest,
} from "../../spec/whiteboard-snap.mjs";
import type {
  Point,
  Rect,
  WhiteboardBoard,
} from "../../spec/whiteboard-source.mjs";

export interface SnapContext {
  from: Rect | null;
  targets: NonNullable<SnapRequest["targets"]>;
  reusableGuides: readonly ReusableGuide[];
}

const round = (value: number) => Math.round(value * 100) / 100 || 0;
const axes = ["x", "y"] as const;

export function createSnapContext(
  board: WhiteboardBoard,
  moving: readonly string[],
  reusableGuides: readonly ReusableGuide[] = board.guides,
): SnapContext {
  const excluded = new Set([...moving, ...expandForMove(board, moving)]);
  const targets = board.objects.flatMap((object) =>
    "box" in object && !excluded.has(object.id)
      ? [{ id: object.id, box: object.box }]
      : [],
  );
  return { from: boundsOf(board, moving), targets, reusableGuides };
}

export function snapMove(
  context: SnapContext,
  delta: Point,
  zoom: number,
  bypass: boolean,
): {
  delta: Point;
  guides: readonly SnapGuide[];
} {
  const { from, targets, reusableGuides } = context;
  if (!from || bypass || from.w <= 0 || from.h <= 0)
    return { delta, guides: [] };
  const result = snapWhiteboardBox({
    box: { ...from, x: from.x + delta.x, y: from.y + delta.y },
    targets,
    reusableGuides,
    zoom,
  });
  return {
    delta: { x: round(result.box.x - from.x), y: round(result.box.y - from.y) },
    guides: result.guides,
  };
}

function activeEdge(handle: number, signedLength: number): SnapMode {
  if (!handle) return "none";
  return handle * (signedLength < 0 ? -1 : 1) < 0 ? "start" : "end";
}

function edge(box: Rect, axis: SnapAxis, mode: SnapMode): number {
  const length = axis === "x" ? box.w : box.h;
  return round(box[axis] + (mode === "end" ? length : 0));
}

function guideSpan(
  guide: SnapGuide,
  box: Rect,
  targets: SnapContext["targets"],
  zoom: number,
): SnapGuide {
  if (guide.kind !== "line") return guide;
  const target = targets.find(({ id }) => id === guide.target.id)?.box;
  if (!target) return guide;
  const [cross, size] =
    guide.axis === "x" ? (["y", "h"] as const) : (["x", "w"] as const);
  const overhang = WHITEBOARD_GUIDE_OVERHANG_PX / zoom;
  return {
    ...guide,
    from: round(Math.min(box[cross], target[cross]) - overhang),
    to: round(
      Math.max(box[cross] + box[size], target[cross] + target[size]) + overhang,
    ),
  };
}

/** Resolve the box of the active resize grip before the normal preview and source edit paths. */
export function snapResize(
  { from, targets, reusableGuides }: SnapContext,
  handle: ResizeHandle,
  delta: Point,
  aspect: boolean,
  zoom: number,
  bypass = false,
): { box: Rect; guides: readonly SnapGuide[] } | null {
  if (!from) return null;
  const raw = resizeBox(from, handle, delta, { aspect });
  if (bypass || raw.w <= 0 || raw.h <= 0) return { box: raw, guides: [] };
  const hx = handle.includes("e") ? 1 : handle.includes("w") ? -1 : 0;
  const hy = handle.includes("s") ? 1 : handle.includes("n") ? -1 : 0;
  const sw = from.w + hx * delta.x;
  const sh = from.h + hy * delta.y;
  const mode = { x: activeEdge(hx, sw), y: activeEdge(hy, sh) };
  const request = { box: raw, targets, reusableGuides, zoom };
  if (!aspect || from.w <= 0 || from.h <= 0)
    return snapWhiteboardBox({ ...request, mode, min: MIN_SIZE });

  // The chosen side must be long enough for both dimensions before resizeBox applies its clamp.
  const minScale = Math.max(MIN_SIZE / from.w, MIN_SIZE / from.h);
  const solve = (grid?: number) => {
    const candidates = [];
    for (const axis of axes) {
      if (mode[axis] === "none") continue;
      const size = axis === "x" ? "w" : "h";
      const result = snapWhiteboardBox({
        ...request,
        grid,
        min: from[size] * minScale,
        mode: { x: "none", y: "none", [axis]: mode[axis] },
      });
      const guide = result.guides[0];
      if (!guide) continue;
      const scale = result.box[size] / from[size];
      const box = resizeBox(
        from,
        handle,
        {
          x: hx * ((sw < 0 ? -1 : 1) * from.w * scale - from.w),
          y: hy * ((sh < 0 ? -1 : 1) * from.h * scale - from.h),
        },
        { aspect: true },
      );
      if (edge(box, axis, mode[axis]) !== guide.at) continue;
      candidates.push({
        box,
        guide,
        correction: Math.abs(round(guide.at - edge(raw, axis, mode[axis]))),
      });
    }
    // The axes are visited X then Y, so a stable sort picks X at a tie.
    return candidates.sort((a, b) => a.correction - b.correction)[0];
  };
  const chosen = solve(0) ?? solve();
  if (!chosen) return { box: raw, guides: [] };
  return {
    box: chosen.box,
    guides: [guideSpan(chosen.guide, chosen.box, targets, zoom)],
  };
}

export type GeometryField = keyof Rect;

export function parseGeometryValue(
  text: string,
  field: GeometryField,
): number | null {
  const input = text.trim();
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(input)) return null;
  const value = Number(input);
  if (!Number.isFinite(value) || Number(value.toFixed(2)) !== value)
    return null;
  if ((field === "w" || field === "h") && value < MIN_SIZE) return null;
  return value || 0;
}

export function typedResizeBox(
  box: Rect,
  field: "w" | "h",
  value: number,
  aspect: boolean,
): Rect | null {
  const other = field === "w" ? "h" : "w";
  const next = { ...box, [field]: value };
  if (aspect) next[other] = round((box[other] * value) / box[field]);
  return next.w >= MIN_SIZE && next.h >= MIN_SIZE ? next : null;
}

/** A target attracts only while its stored box or guide touches the visible board area. */
export function visibleSnapContext(
  context: SnapContext,
  camera: { x: number; y: number; k: number },
  viewport?: { width: number; height: number },
): SnapContext {
  if (!viewport || viewport.width <= 0 || viewport.height <= 0 || camera.k <= 0)
    return context;
  const left = -camera.x / camera.k;
  const top = -camera.y / camera.k;
  const right = left + viewport.width / camera.k;
  const bottom = top + viewport.height / camera.k;
  return {
    ...context,
    targets: context.targets.filter(
      ({ box }) =>
        box.x <= right &&
        box.x + box.w >= left &&
        box.y <= bottom &&
        box.y + box.h >= top,
    ),
    reusableGuides: context.reusableGuides.filter(({ axis, at }) =>
      axis === "x" ? at >= left && at <= right : at >= top && at <= bottom,
    ),
  };
}

export function snapCreationBox(
  { targets, reusableGuides }: SnapContext,
  box: Rect,
  start: Point,
  end: Point,
  zoom: number,
  bypass: boolean,
): { box: Rect; guides: readonly SnapGuide[] } {
  if (
    bypass ||
    Math.abs(end.x - start.x) < MIN_SIZE ||
    Math.abs(end.y - start.y) < MIN_SIZE
  )
    return { box, guides: [] };
  return snapWhiteboardBox({
    box,
    targets,
    reusableGuides,
    zoom,
    min: MIN_SIZE,
    mode: {
      x: end.x < start.x ? "start" : "end",
      y: end.y < start.y ? "start" : "end",
    },
  });
}
