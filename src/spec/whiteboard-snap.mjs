import { MIN_SIZE } from "./whiteboard-geometry.mjs";

export const WHITEBOARD_SNAP_PX = 8;
export const WHITEBOARD_GRID = 8;
export const WHITEBOARD_GAP_TARGET_LIMIT = 50;
export const WHITEBOARD_GUIDE_OVERHANG_PX = 8;

const AXES = { x: ["x", "w", "y", "h"], y: ["y", "h", "x", "w"] };
const SCALE = 100;
const cents = (value) => Math.round(value * SCALE) || 0;
const positiveZero = (value) => (value === 0 ? 0 : value);
const units = (value) => positiveZero(value / SCALE);
const compareIds = (a, b) => (a < b ? -1 : Number(a > b));

function anchors(start, size) {
  return [
    ["start", start],
    ["end", start + size],
    ["centre", start + size / 2],
  ];
}

function gapTargets(box, targets, keys) {
  const [start, size, cross, crossSize] = keys;
  const row = targets.filter(
    ({ box: other }) =>
      other[cross] < box[cross] + box[crossSize] &&
      other[cross] + other[crossSize] > box[cross],
  );
  const distance = ({ box: other }) =>
    Math.max(
      0,
      other[start] - box[start] - box[size],
      box[start] - other[start] - other[size],
    );
  return row
    .sort((a, b) => distance(a) - distance(b) || compareIds(a.id, b.id))
    .slice(0, WHITEBOARD_GAP_TARGET_LIMIT)
    .sort((a, b) => a.box[start] - b.box[start] || compareIds(a.id, b.id));
}

function gapCross(box, targets, [, , cross, size]) {
  const start = Math.max(box[cross], ...targets.map((target) => target[cross]));
  const end = Math.min(
    box[cross] + box[size],
    ...targets.map((target) => target[cross] + target[size]),
  );
  return start < end ? Math.round((start + end) / 2) : null;
}

function findGaps(box, targets, keys, offer) {
  const [start, size] = keys;
  const row = gapTargets(box, targets, keys);
  for (let i = 1; i < row.length; i++) {
    const left = row[i - 1];
    const right = row[i];
    const leftEnd = left.box[start] + left.box[size];
    const rightStart = right.box[start];
    const rightEnd = rightStart + right.box[size];
    const gap = rightStart - leftEnd;
    if (gap < 0 || gapCross(box, [left.box, right.box], keys) === null)
      continue;
    const before = left.box[start] - gap - box[size];
    const after = rightEnd + gap;
    const inner = (gap - box[size]) / 2;
    const between = leftEnd + inner;
    const choices = [
      [
        before,
        gap,
        [
          [before + box[size], left.box[start]],
          [leftEnd, rightStart],
        ],
      ],
      [
        after,
        gap,
        [
          [leftEnd, rightStart],
          [rightEnd, after],
        ],
      ],
    ];
    if (inner >= 0)
      choices.push([
        between,
        inner,
        [
          [leftEnd, between],
          [between + box[size], rightStart],
        ],
      ]);
    for (const [at, spacing, spans] of choices) {
      if (!Number.isInteger(at) || !Number.isInteger(spacing)) continue;
      offer({ at, spacing, spans, left, right });
    }
  }
}

function solveAxis(
  box,
  raw,
  targets,
  reusableGuides,
  axis,
  mode,
  { threshold, grid, minimum },
  crossBox = box,
) {
  if (mode === "none") return null;
  const keys = AXES[axis];
  const [start, size, cross, crossSize] = keys;
  const ownAnchors = anchors(box[start], box[size]).filter(
    ([anchor]) => mode === "move" || anchor === mode,
  );
  const minLength = mode === "move" ? 1 : minimum;
  let winner = null;

  function offer(at, anchor, rank, id, guide) {
    const offset = ownAnchors.find(([name]) => name === anchor)[1] - box[start];
    const proposed =
      mode === "move"
        ? raw[start] + offset
        : mode === "start"
          ? raw[start]
          : raw[start] + raw[size];
    const distance = Math.abs(at - proposed);
    if (distance > threshold + 1e-9 || !Number.isInteger(at)) return;
    const position = mode === "end" ? box[start] : at - offset;
    const length =
      mode === "start"
        ? box[start] + box[size] - position
        : mode === "end"
          ? at - box[start]
          : box[size];
    if (!Number.isInteger(position) || length + 1e-9 < minLength) return;
    const tied = winner && Math.abs(winner.distance - distance) < 1e-9;
    const earlier =
      tied &&
      (rank < winner.rank ||
        (rank === winner.rank && compareIds(id, winner.id) < 0));
    if (!winner || earlier || (!tied && distance < winner.distance))
      winner = {
        position,
        length,
        distance,
        rank,
        id,
        guide: { axis, at: units(at), ...guide },
      };
  }

  for (const target of targets) {
    for (const [targetAnchor, at] of anchors(
      target.box[start],
      target.box[size],
    )) {
      for (const [anchor] of ownAnchors) {
        offer(at, anchor, targetAnchor === "centre" ? 1 : 0, target.id, {
          kind: "line",
          anchor,
          target: { id: target.id, anchor: targetAnchor },
          targetBox: target.box,
        });
      }
    }
  }
  for (const guide of reusableGuides) {
    if (guide.axis !== axis) continue;
    for (const [anchor] of ownAnchors)
      offer(cents(guide.at), anchor, 0, guide.id, {
        kind: "reusable",
        id: guide.id,
        anchor,
      });
  }
  if (mode === "move") {
    findGaps(
      { ...box, [cross]: crossBox[cross], [crossSize]: crossBox[crossSize] },
      targets,
      keys,
      ({ at, spacing, spans, left, right }) =>
        offer(at, "start", 2, left.id, {
          kind: "gap",
          gap: units(spacing),
          spans: spans.map((span) => span.map(units)),
          targets: [left.id, right.id],
          targetBoxes: [left.box, right.box],
        }),
    );
  }

  if (!winner && grid > 0) {
    const anchor = mode === "end" ? "end" : "start";
    const position =
      (mode === "end" ? raw[start] + raw[size] : raw[start]) / grid;
    for (const multiple of [Math.floor(position), Math.ceil(position)])
      offer(multiple * grid, anchor, 3, "", { kind: "grid", anchor });
  }
  return winner;
}

function positionBox(box, x, y) {
  return {
    x: x?.position ?? box.x,
    w: x?.length ?? box.w,
    y: y?.position ?? box.y,
    h: y?.length ?? box.h,
  };
}

function stillOverlaps(guide, box) {
  if (guide?.kind !== "gap") return true;
  return gapCross(box, guide.targetBoxes, AXES[guide.axis]) !== null;
}

function drawGuide(guide, box, zoom) {
  const [, , cross, size] = AXES[guide.axis];
  if (guide.kind === "line") {
    const { targetBox, ...line } = guide;
    const overhang = (WHITEBOARD_GUIDE_OVERHANG_PX / zoom) * SCALE;
    return {
      ...line,
      from: units(
        Math.round(Math.min(box[cross], targetBox[cross]) - overhang),
      ),
      to: units(
        Math.round(
          Math.max(box[cross] + box[size], targetBox[cross] + targetBox[size]) +
            overhang,
        ),
      ),
    };
  }
  if (guide.kind === "gap") {
    const { targetBoxes, ...gap } = guide;
    return {
      ...gap,
      cross: units(gapCross(box, targetBoxes, AXES[guide.axis])),
    };
  }
  return guide;
}

function scaleBox(box, scale) {
  return { x: scale(box.x), y: scale(box.y), w: scale(box.w), h: scale(box.h) };
}

/**
 * Resolve each axis in hundredths of a board unit, so a guide only wins when the
 * exact result can be stored. Pass the proposed box on every frame and commit
 * the returned box directly. Targets exclude the moving selection.
 */
export function snapWhiteboardBox({
  box,
  targets = [],
  reusableGuides = [],
  zoom,
  mode = {},
  bypass = false,
  grid = WHITEBOARD_GRID,
  min = MIN_SIZE,
}) {
  if (bypass) return { box: scaleBox(box, positiveZero), guides: [] };
  const base = scaleBox(box, cents);
  base.w = Math.max(1, base.w);
  base.h = Math.max(1, base.h);
  if (!Number.isFinite(zoom) || zoom <= 0)
    return { box: scaleBox(base, units), guides: [] };
  const raw = scaleBox(box, (value) => value * SCALE);
  const scaledTargets = targets.map((target) => ({
    id: target.id,
    box: scaleBox(target.box, cents),
  }));
  const options = {
    threshold: (WHITEBOARD_SNAP_PX / zoom) * SCALE,
    grid: Number.isFinite(grid) ? cents(grid) : 0,
    minimum: Math.max(
      1,
      (Number.isFinite(min) && min > 0 ? min : MIN_SIZE) * SCALE,
    ),
  };
  const solve = (axis, crossBox) =>
    solveAxis(
      base,
      raw,
      scaledTargets,
      reusableGuides,
      axis,
      mode[axis] ?? "move",
      options,
      crossBox,
    );
  let x = solve("x");
  let y = solve("y");
  let resolved = positionBox(base, x, y);
  // A snap on the other axis can move the subject out of a gap's row or column.
  if (!stillOverlaps(x?.guide, resolved)) x = solve("x", resolved);
  resolved = positionBox(base, x, y);
  if (!stillOverlaps(y?.guide, resolved)) y = solve("y", resolved);
  resolved = positionBox(base, x, y);
  if (!stillOverlaps(x?.guide, resolved)) x = null;
  resolved = positionBox(base, x, y);
  if (!stillOverlaps(y?.guide, resolved)) y = null;
  resolved = positionBox(base, x, y);
  return {
    box: scaleBox(resolved, units),
    guides: [x, y]
      .filter(Boolean)
      .map(({ guide }) => drawGuide(guide, resolved, zoom)),
  };
}
