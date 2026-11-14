/**
 * DG-94 P4a refine 2 — the one place that knows what a drawable edge route, route label and
 * default mark look like, for every diagram kind. The layout morph (`layout-motion.ts`), the
 * chrome fit (`fit-padding.ts`), the process story camera (`process-story.ts`) and the process
 * edge views read routes through it, so a new label shape is taught once. React-free.
 *
 * Route labels come in three shapes:
 * - a plain rect `{ x, y, width, height }`: the box ELK placed an architecture label in;
 * - a measured text block with its rect in `box`: a process branch label (`{ lines, box, … }`)
 *   or an ERD relation label (`{ text, box, … }`);
 * - a marketecture arrow label `{ text, x, y, maxWidth, rect }`: an anchor point and the rect
 *   the geometry check uses, centred on it.
 */
export type Rect = { x: number; y: number; width: number; height: number };
export type Point = { x: number; y: number };

const finite = (value: unknown): value is number => Number.isFinite(value);

/** Whether `value` is a rect with four finite numbers. */
export function isFiniteRect(value: unknown): value is Rect {
  if (typeof value !== "object" || value === null) return false;
  const r = value as Partial<Rect>;
  return finite(r.x) && finite(r.y) && finite(r.width) && finite(r.height);
}

/** Whether `value` is a point with two finite numbers. */
export function isFinitePoint(value: unknown): value is Point {
  if (typeof value !== "object" || value === null) return false;
  const p = value as Partial<Point>;
  return finite(p.x) && finite(p.y);
}

/**
 * A route's points when they can be read: at least `min` (two to draw a line), every one finite;
 * else undefined.
 */
export function routePoints(route: unknown, min = 2): Point[] | undefined {
  const points = (route as { points?: unknown } | null | undefined)?.points;
  return Array.isArray(points) &&
    points.length >= min &&
    points.every(isFinitePoint)
    ? points
    : undefined;
}

/** The flow-coordinate box of a route label of any shape (see the file header), or undefined. */
export function routeLabelBox(label: unknown): Rect | undefined {
  if (isFiniteRect(label)) return label;
  if (typeof label !== "object" || label === null) return undefined;
  const { box, rect } = label as { box?: unknown; rect?: unknown };
  if (isFiniteRect(box)) return box;
  if (isFiniteRect(rect)) return rect;
  return undefined;
}

/**
 * `label` with its box set to `box`, in the label's own shape: a plain rect becomes `box`; a
 * text block gets `box`; a marketecture label gets `rect`, and its anchor moves with the rect's
 * centre. Every other field (the text, its font) is kept. A label without a box is returned as
 * it is.
 */
export function withLabelBox(label: unknown, box: Rect): unknown {
  if (isFiniteRect(label)) return { ...box };
  if (typeof label !== "object" || label === null) return label;
  const shaped = label as Record<string, unknown>;
  if (isFiniteRect(shaped.box)) return { ...shaped, box };
  const rect = shaped.rect;
  if (!isFiniteRect(rect)) return label;
  const dx = box.x + box.width / 2 - (rect.x + rect.width / 2);
  const dy = box.y + box.height / 2 - (rect.y + rect.height / 2);
  return {
    ...shaped,
    rect: box,
    ...(finite(shaped.x) ? { x: shaped.x + dx } : {}),
    ...(finite(shaped.y) ? { y: shaped.y + dy } : {}),
  };
}

/** A measured text label (`{ lines, box, … }`, a process branch label) when it can be drawn. */
export function drawableTextLabel<
  T extends { lines: readonly string[]; box: Rect },
>(label: unknown): T | undefined {
  if (typeof label !== "object" || label === null) return undefined;
  const { lines, box } = label as { lines?: unknown; box?: unknown };
  return Array.isArray(lines) && lines.length > 0 && isFiniteRect(box)
    ? (label as T)
    : undefined;
}

/** A default-flow mark (`{ at, angle }`) when it can be drawn: a finite point and angle. */
export function drawableMark(
  mark: unknown,
): { at: Point; angle: number } | undefined {
  if (typeof mark !== "object" || mark === null) return undefined;
  const { at, angle } = mark as { at?: unknown; angle?: unknown };
  return isFinitePoint(at) && finite(angle)
    ? (mark as { at: Point; angle: number })
    : undefined;
}
