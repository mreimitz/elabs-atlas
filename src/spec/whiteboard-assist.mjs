export const WHITEBOARD_ASSIST_ERROR_RATIO = 0.06;
/** A smaller mark, in board units across, is a dot or a tick and stays as drawn. */
export const WHITEBOARD_ASSIST_MIN_SIZE = 8;

const CLOSE_RATIO = 0.12;
const TRACE_SAMPLE_RATIO = 0.035;
const ELLIPSE_SEGMENTS = 48;
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
function round(value) {
  const scaled = value * 100;
  return Number.isFinite(scaled) ? Math.round(scaled) / 100 || 0 : value;
}
const point = ([x, y]) => ({ x: round(x), y: round(y) });

function bounds(points) {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const [x, y] of points) {
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x);
    bottom = Math.max(bottom, y);
  }
  return { x: left, y: top, w: right - left, h: bottom - top };
}

function storedBox(box) {
  // Round the edges once. Dimensions then describe those same edges at source precision.
  const x = round(box.x);
  const y = round(box.y);
  return {
    x,
    y,
    w: round(round(box.x + box.w) - x),
    h: round(round(box.y + box.h) - y),
  };
}

function pathLength(points) {
  let length = 0;
  for (let i = 1; i < points.length; i++)
    length += distance(points[i - 1], points[i]);
  return length;
}

function segmentDistanceSq([x, y], [ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const px = x - ax;
  const py = y - ay;
  const squared = dx * dx + dy * dy;
  const t =
    squared === 0 ? 0 : Math.min(1, Math.max(0, (px * dx + py * dy) / squared));
  return (px - t * dx) ** 2 + (py - t * dy) ** 2;
}

/** Maximum point-to-trace error, with a cutoff once a fit is already disqualified. */
function pathError(points, trace, limit) {
  let worst = 0;
  for (const sample of points) {
    let nearest = Infinity;
    for (let i = 1; i < trace.length; i++)
      nearest = Math.min(
        nearest,
        segmentDistanceSq(sample, trace[i - 1], trace[i]),
      );
    if (nearest >= limit) return Infinity;
    worst = Math.max(worst, nearest);
  }
  return worst;
}

function straight(points, start, end, toleranceSq) {
  const length = distance(start, end);
  return (
    pathLength(points) <= length * 1.25 &&
    pathError(points, [start, end], toleranceSq) < toleranceSq
  );
}

function firstShaftTurn(points) {
  const [x, y] = points[0];
  let reach = 0;
  let forward = points[0];
  for (const sample of points) {
    const length = distance(sample, points[0]);
    if (length > reach) {
      reach = length;
      forward = sample;
    }
  }

  // Use the full trace for direction only. The earliest substantial retreat
  // marks the shaft end even if the pen revisits its tip farther forward.
  const dx = forward[0] - x;
  const dy = forward[1] - y;
  const retreat = 0.04 * reach ** 2;
  let peak = 0;
  let tipIndex = 0;
  for (let i = 1; i < points.length; i++) {
    const [px, py] = points[i];
    const ahead = (px - x) * dx + (py - y) * dy;
    if (peak - ahead > retreat) return tipIndex;
    if (ahead > peak) {
      peak = ahead;
      tipIndex = i;
    }
  }
  return 0;
}

function arrowFit(points, toleranceSq) {
  const start = points[0];
  const tipIndex = firstShaftTurn(points);
  if (tipIndex === 0) return null;
  const tip = points[tipIndex];
  const length = distance(start, tip);
  if (!straight(points.slice(0, tipIndex + 1), start, tip, toleranceSq))
    return null;

  const ux = (tip[0] - start[0]) / length;
  const uy = (tip[1] - start[1]) / length;
  const headPoints = points.slice(tipIndex + 1);
  const projection = ([x, y]) => ({
    back: (tip[0] - x) * ux + (tip[1] - y) * uy,
    side: (y - tip[1]) * ux - (x - tip[0]) * uy,
  });
  let left = tip;
  let right = tip;
  for (const sample of headPoints) {
    const { side } = projection(sample);
    if (side < projection(left).side) left = sample;
    if (side > projection(right).side) right = sample;
  }
  for (const wing of [left, right]) {
    const { back, side } = projection(wing);
    if (
      back < length * 0.04 ||
      back > length * 0.38 ||
      Math.abs(side) < length * 0.055 ||
      Math.abs(side) > length * 0.3
    )
      return null;
  }

  const headTrace = [left, tip, right];
  const maxHeadLength =
    pathLength(headTrace) + Math.max(distance(left, tip), distance(right, tip));
  if (
    pathLength([tip, ...headPoints]) > maxHeadLength * 1.2 ||
    pathError(headPoints, headTrace, toleranceSq) >= toleranceSq
  )
    return null;
  return {
    type: "arrow",
    from: point(start),
    to: point(tip),
    head: [point(left), point(right)],
    box: storedBox(bounds([start, tip, left, right])),
  };
}

function templates({ x, y, w, h }) {
  const midX = x + w / 2;
  const midY = y + h / 2;
  return [
    [
      "rectangle",
      [
        [x, y],
        [x + w, y],
        [x + w, y + h],
        [x, y + h],
      ],
    ],
    [
      "ellipse",
      Array.from({ length: ELLIPSE_SEGMENTS }, (_, i) => {
        const angle = (i * 2 * Math.PI) / ELLIPSE_SEGMENTS;
        return [
          midX + (Math.cos(angle) * w) / 2,
          midY + (Math.sin(angle) * h) / 2,
        ];
      }),
    ],
    [
      "triangle",
      [
        [midX, y],
        [x + w, y + h],
        [x, y + h],
      ],
    ],
    [
      "diamond",
      [
        [midX, y],
        [x + w, midY],
        [midX, y + h],
        [x, midY],
      ],
    ],
  ];
}

function sampleTrace(trace, interval) {
  const samples = [];
  for (let i = 1; i < trace.length; i++) {
    const a = trace[i - 1];
    const b = trace[i];
    const count = Math.max(1, Math.ceil(distance(a, b) / interval));
    for (let j = 0; j < count; j++)
      samples.push([
        a[0] + ((b[0] - a[0]) * j) / count,
        a[1] + ((b[1] - a[1]) * j) / count,
      ]);
  }
  return samples;
}

function closedFit(points, box, diagonal, toleranceSq) {
  if (
    points.length < 4 ||
    Math.min(box.w, box.h) <= diagonal * 0.1 ||
    distance(points[0], points.at(-1)) > diagonal * CLOSE_RATIO
  )
    return null;
  const drawnLength = pathLength(points);
  let fit = null;
  let limit = toleranceSq;
  for (const [type, vertices] of templates(box)) {
    const trace = [...vertices, vertices[0]];
    const length = pathLength(trace);
    if (drawnLength < length * 0.85 || drawnLength > length * 1.35) continue;
    const forward = pathError(points, trace, limit);
    if (forward >= limit) continue;
    // Check coverage in both directions so a fragment near a boundary cannot
    // stand in for the whole shape. Sampling is independent of pointer rate.
    const covered = pathError(
      sampleTrace(trace, diagonal * TRACE_SAMPLE_RATIO),
      points,
      limit,
    );
    const error = Math.max(forward, covered);
    if (error < limit) {
      limit = error;
      fit = type;
    }
  }
  return fit ? { type: fit, box: storedBox(box) } : null;
}

/** Fit the stroke in its existing coordinate space. Null means the raw trace should be kept. */
export function fitWhiteboardStroke(points) {
  if (points.length < 2) return null;
  const box = bounds(points);
  const diagonal = Math.hypot(box.w, box.h);
  if (!Number.isFinite(diagonal) || diagonal < WHITEBOARD_ASSIST_MIN_SIZE)
    return null;
  const toleranceSq = (diagonal * WHITEBOARD_ASSIST_ERROR_RATIO) ** 2;
  const arrow = arrowFit(points, toleranceSq);
  if (arrow) return arrow;
  const start = points[0];
  const end = points.at(-1);
  if (straight(points, start, end, toleranceSq))
    return {
      type: "line",
      from: point(start),
      to: point(end),
      box: storedBox(bounds([start, end])),
    };
  return closedFit(points, box, diagonal, toleranceSq);
}
