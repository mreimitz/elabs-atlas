/** The pen-up limit for new strokes. The source validator still accepts older, longer strokes. */
export const WHITEBOARD_INK_POINT_LIMIT = 2000;

// Match the existing reader's nominal brush widths for stored strokes.
const BRUSH_SCALE = { pen: 1, marker: 2, highlighter: 4 };
const brushScale = (brush) =>
  Object.hasOwn(BRUSH_SCALE, brush) ? BRUSH_SCALE[brush] : BRUSH_SCALE.pen;

/** How far a stroke's ink reaches from its points at full pressure, in board units. */
export const inkReach = ({ brush = "pen", width = 2 }) =>
  ((Number.isFinite(width) && width > 0 ? width : 2) / 2) * brushScale(brush);

const MIN_PRESSURE_SCALE = 0.25;
const PRESSURE_ERROR_WEIGHT = 8;
const POINT_ERROR = 0.35;
function quantize(value, scale) {
  const scaled = value * scale;
  return Number.isFinite(scaled) ? Math.round(scaled) / scale || 0 : value;
}
const round = (value) => quantize(value, 100);
const clamp = (value) => Math.max(0, Math.min(1, value));
const squareDistance = (dx, dy) => dx * dx + dy * dy;
const finiteSample = (x, y, p) =>
  Number.isFinite(x) &&
  Number.isFinite(y) &&
  (p === undefined || Number.isFinite(p));

function projection(x, y, dx, dy) {
  const lengthSquared = squareDistance(dx, dy);
  return lengthSquared === 0 ? 0 : clamp((x * dx + y * dy) / lengthSquared);
}

function furthestSample(points, from, to) {
  const [ax, ay, ap = 1] = points[from];
  const [bx, by, bp = 1] = points[to];
  const dx = bx - ax;
  const dy = by - ay;
  let error = POINT_ERROR ** 2;
  let split = -1;
  for (let i = from + 1; i < to; i++) {
    const [x, y, pressure = 1] = points[i];
    const t =
      dx === 0 && dy === 0
        ? (i - from) / (to - from)
        : projection(x - ax, y - ay, dx, dy);
    const spatialError = squareDistance(x - ax - t * dx, y - ay - t * dy);
    const pressureError =
      (pressure - (ap + t * (bp - ap))) * PRESSURE_ERROR_WEIGHT;
    const combined = spatialError + pressureError ** 2;
    if (combined > error) {
      error = combined;
      split = i;
    }
  }
  return split === -1 ? null : { from, to, split, error };
}

function higher(a, b) {
  return a.error > b.error || (a.error === b.error && a.split < b.split);
}

function enqueue(queue, range) {
  if (!range) return;
  let index = queue.length;
  queue.push(range);
  while (index > 0) {
    const parent = Math.floor((index - 1) / 2);
    if (!higher(range, queue[parent])) break;
    queue[index] = queue[parent];
    index = parent;
  }
  queue[index] = range;
}

function dequeue(queue) {
  const first = queue[0];
  const last = queue.pop();
  if (queue.length === 0) return first;
  let index = 0;
  while (index * 2 + 1 < queue.length) {
    let child = index * 2 + 1;
    if (child + 1 < queue.length && higher(queue[child + 1], queue[child]))
      child++;
    if (!higher(queue[child], last)) break;
    queue[index] = queue[child];
    index = child;
  }
  queue[index] = last;
  return first;
}

/**
 * Simplify coordinate tuples with best-first Douglas–Peucker. The queue lets
 * the greatest remaining geometric or pressure error claim the point budget,
 * wherever it occurs along the stroke. Coordinates stay relative to the caller's origin.
 */
export function simplifyInkPoints(samples) {
  const points = [];
  for (const [x, y, pressure] of samples) {
    if (!finiteSample(x, y, pressure)) continue;
    const point = [round(x), round(y)];
    if (pressure !== undefined) point.push(round(clamp(pressure)));
    const previous = points.at(-1);
    if (
      !previous ||
      point.some((value, index) => previous[index] !== value) ||
      point.length !== previous.length
    )
      points.push(point);
  }
  if (points.length < 3) return points;

  const last = points.length - 1;
  const indices = [0, last];
  const queue = [];
  enqueue(queue, furthestSample(points, 0, last));
  while (queue.length > 0 && indices.length < WHITEBOARD_INK_POINT_LIMIT) {
    const { from, to, split } = dequeue(queue);
    indices.push(split);
    enqueue(queue, furthestSample(points, from, split));
    enqueue(queue, furthestSample(points, split, to));
  }
  return indices.sort((a, b) => a - b).map((index) => points[index]);
}

function strokeSamples(points, brush, width) {
  const nominalRadius = inkReach({ brush, width });
  const samples = [];
  for (const [x, y, pressure] of points) {
    if (!finiteSample(x, y, pressure)) continue;
    const p = clamp(pressure ?? 1);
    const r =
      nominalRadius * (MIN_PRESSURE_SCALE + (1 - MIN_PRESSURE_SCALE) * p);
    const previous = samples.at(-1);
    if (previous && x === previous.x && y === previous.y)
      previous.r = Math.max(previous.r, r);
    else samples.push({ x, y, r });
  }
  return samples.map((sample, index) => {
    const previous = samples[index - 1];
    const next = samples[index + 1];
    if (!previous || !next) return sample;
    // Round corners slightly while keeping the stored endpoints and pressure
    // samples. The shift stays within half the radius, so samples far apart (an
    // older board, an assistant's few points) keep the shape they were stored with.
    const dx = (previous.x + next.x) / 8 - sample.x / 4;
    const dy = (previous.y + next.y) / 8 - sample.y / 4;
    const shift = Math.hypot(dx, dy);
    const scale = shift > sample.r / 2 ? sample.r / 2 / shift : 1;
    return {
      x: sample.x + dx * scale,
      y: sample.y + dy * scale,
      r: sample.r,
    };
  });
}

/** The external tangents joining two pressure discs, in consistent winding order. */
function tangentQuad(a, b) {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  if (!Number.isFinite(length) || length <= Math.abs(a.r - b.r)) return null;
  const ux = (b.x - a.x) / length;
  const uy = (b.y - a.y) / length;
  const slope = (a.r - b.r) / length;
  const normal = Math.sqrt(Math.max(0, 1 - slope * slope));
  const left = { x: slope * ux - normal * uy, y: slope * uy + normal * ux };
  const right = { x: slope * ux + normal * uy, y: slope * uy - normal * ux };
  const tangent = (point, direction) => ({
    x: point.x + direction.x * point.r,
    y: point.y + direction.y * point.r,
  });
  return [
    tangent(a, left),
    tangent(b, left),
    tangent(b, right),
    tangent(a, right),
  ];
}

const svg = (value) => quantize(value, 1000);
const svgPoint = ({ x, y }) => `${svg(x)} ${svg(y)}`;

function circlePath({ x, y, r }) {
  if (![x + r, x - r, y + r, y - r, r].every(Number.isFinite)) return "";
  const right = svgPoint({ x: x + r, y });
  const left = svgPoint({ x: x - r, y });
  const diameterArc = `A${svg(r)} ${svg(r)} 0 1 0`;
  return `M${right} ${diameterArc} ${left} ${diameterArc} ${right} Z`;
}

/**
 * A single fill path using the default nonzero winding rule. Each tapered
 * joining polygon winds the same way as the pressure discs. Draw in local
 * coordinates and translate by the ink object's stored origin.
 */
export function inkOutline(points, brush = "pen", width = 2) {
  const samples = strokeSamples(points, brush, width);
  const path = [];
  for (const [index, current] of samples.entries()) {
    const disc = circlePath(current);
    if (disc) path.push(disc);
    const next = samples[index + 1];
    const quad = next && tangentQuad(current, next);
    if (quad?.every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y)))
      path.push(`M${quad.map(svgPoint).join(" L")} Z`);
  }
  return path.join(" ");
}

function pointSegmentDistanceSq(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const px = p.x - a.x;
  const py = p.y - a.y;
  const t = projection(px, py, dx, dy);
  return squareDistance(px - t * dx, py - t * dy);
}

function sameSide(a, b, p) {
  return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
}

function segmentDistanceSq(a, b, c, d) {
  if (
    sameSide(a, b, c) * sameSide(a, b, d) < 0 &&
    sameSide(c, d, a) * sameSide(c, d, b) < 0
  )
    return 0;
  return Math.min(
    pointSegmentDistanceSq(a, c, d),
    pointSegmentDistanceSq(b, c, d),
    pointSegmentDistanceSq(c, a, b),
    pointSegmentDistanceSq(d, a, b),
  );
}

function touchesQuad(a, b, quad, radiusSquared) {
  const inside = quad.every(
    (point, i) => sameSide(point, quad[(i + 1) % quad.length], a) <= 0,
  );
  if (inside) return true;
  return quad.some(
    (point, i) =>
      segmentDistanceSq(a, b, point, quad[(i + 1) % quad.length]) <=
      radiusSquared,
  );
}

function pathHits(samples, eraser, radius, origin) {
  if (samples.length === 0) return false;
  let left = Infinity;
  let right = -Infinity;
  let top = Infinity;
  let bottom = -Infinity;
  for (const { x, y, r } of samples) {
    left = Math.min(left, x - r);
    right = Math.max(right, x + r);
    top = Math.min(top, y - r);
    bottom = Math.max(bottom, y + r);
  }
  const segments = eraser.flatMap(([from, to]) => {
    const a = { x: from.x - origin.x, y: from.y - origin.y };
    const b = { x: to.x - origin.x, y: to.y - origin.y };
    if (
      Math.max(a.x, b.x) + radius < left ||
      Math.min(a.x, b.x) - radius > right ||
      Math.max(a.y, b.y) + radius < top ||
      Math.min(a.y, b.y) - radius > bottom
    )
      return [];
    return [[a, b]];
  });
  if (segments.length === 0) return false;
  return samples.some((sample, index) => {
    const next = samples[index + 1];
    const quad = next && tangentQuad(sample, next);
    return segments.some(
      ([a, b]) =>
        pointSegmentDistanceSq(sample, a, b) <= (sample.r + radius) ** 2 ||
        (quad && touchesQuad(a, b, quad, radius ** 2)),
    );
  });
}

/** IDs touched by a swept eraser path in board units. The caller supplies eligible strokes. */
export function eraseWhiteboardStrokes(strokes, path, radius) {
  if (path.length === 0 || !Number.isFinite(radius) || radius < 0) return [];
  const segments =
    path.length === 1
      ? [[path[0], path[0]]]
      : path.slice(1).map((point, index) => [path[index], point]);
  return strokes
    .filter(({ at, points, brush = "pen", width = 2 }) =>
      pathHits(strokeSamples(points, brush, width), segments, radius, at),
    )
    .map(({ id }) => id);
}
