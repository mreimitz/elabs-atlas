import { jitter, rng, seedOf, type Rng } from "../comments/marks/rough";
import type { Point, Rect, ShapeKind } from "../spec/whiteboard-source.mjs";
import { roundedRadius } from "./scene";

type Pair = [number, number];
const MAX_WOBBLE = 2.4;
const coordinate = (value: number) => Math.round(value * 100) / 100;
const svgPoint = ([x, y]: Pair) => `${coordinate(x)} ${coordinate(y)}`;

function arc(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  start: number,
  sweep: number,
  samples: number,
): Pair[] {
  return Array.from({ length: samples + 1 }, (_, index) => {
    const angle = start + (sweep * index) / samples;
    return [cx + Math.cos(angle) * rx, cy + Math.sin(angle) * ry];
  });
}

function steps(vertices: Pair[], closed: boolean): Pair[] {
  return vertices.flatMap((from, index) => {
    const to = vertices[index + 1] ?? (closed ? vertices[0] : undefined);
    if (!to) return [from];
    const dx = to[0] - from[0];
    const dy = to[1] - from[1];
    const count = Math.max(1, Math.min(8, Math.ceil(Math.hypot(dx, dy) / 20)));
    return Array.from({ length: count }, (_, step): Pair => [
      from[0] + (dx * step) / count,
      from[1] + (dy * step) / count,
    ]);
  });
}

function draw(
  points: Pair[],
  random: Rng,
  wobble: number,
  closed: boolean,
): string {
  const unique = points.filter(([x, y], index) => {
    const previous = points[(index + points.length - 1) % points.length]!;
    return (
      (index === 0 && !closed) ||
      Math.hypot(x - previous[0], y - previous[1]) > 1e-7
    );
  });
  const rough = jitter(unique, wobble, random);
  if (!closed) {
    rough[0] = unique[0]!;
    rough[rough.length - 1] = unique.at(-1)!;
  }
  return (
    rough
      .map((point, index) => `${index ? "L" : "M"}${svgPoint(point)}`)
      .join(" ") + (closed ? " Z" : "")
  );
}

function shapeOutline(
  shape: Exclude<ShapeKind, "cylinder">,
  box: Rect,
): Pair[] {
  const { x, y, w, h } = box;
  const midX = x + w / 2;
  const midY = y + h / 2;
  switch (shape) {
    case "ellipse":
      return arc(midX, midY, w / 2, h / 2, 0, Math.PI * 2, 40).slice(0, -1);
    case "triangle":
      return steps(
        [
          [midX, y],
          [x + w, y + h],
          [x, y + h],
        ],
        true,
      );
    case "diamond":
      return steps(
        [
          [midX, y],
          [x + w, midY],
          [midX, y + h],
          [x, midY],
        ],
        true,
      );
    case "rect":
    case "rounded": {
      const radius =
        shape === "rounded" ? roundedRadius(box) : Math.min(8, w / 2, h / 2);
      const quarter = Math.PI / 2;
      const corners = [
        [x + w - radius, y + radius],
        [x + w - radius, y + h - radius],
        [x + radius, y + h - radius],
        [x + radius, y + radius],
      ] as const;
      return steps(
        corners.flatMap(([cx, cy], index) =>
          arc(cx, cy, radius, radius, (index - 1) * quarter, quarter, 5),
        ),
        true,
      );
    }
  }
}

/** Sketch decoration only. Use the canonical shape for hit tests, bounds and bindings. */
export function sketchShapePaths(
  id: string,
  shape: ShapeKind,
  box: Rect,
): { outline: string; detail?: string } {
  if (box.w <= 0 || box.h <= 0) return { outline: "" };
  const random = rng(seedOf(id));
  const wobble = Math.min(MAX_WOBBLE, Math.min(box.w, box.h) / 14);
  if (shape !== "cylinder")
    return { outline: draw(shapeOutline(shape, box), random, wobble, true) };

  // The same top and bottom ellipses as the clean cylinder in scene.ts.
  const { x, y, w, h } = box;
  const rx = w / 2;
  const ry = Math.min(h / 6, w / 4);
  const cx = x + rx;
  const top = y + ry;
  const bottom = y + h - ry;
  const lower = arc(cx, bottom, rx, ry, Math.PI, -Math.PI, 16);
  const upper = arc(cx, top, rx, ry, 0, -Math.PI, 16);
  const rim = arc(cx, top, rx, ry, Math.PI, -Math.PI, 16);
  return {
    outline: draw(steps([...lower, ...upper], true), random, wobble, true),
    detail: draw(rim, random, wobble, false),
  };
}

/** The body of the current straight connector, with exact attachment points for its arrowheads. */
export function sketchConnectorPath(
  id: string,
  from: Point,
  to: Point,
): string {
  const start = `M${from.x} ${from.y}`;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy);
  if (length === 0) return start;
  const random = rng(seedOf(id));
  const wobble = Math.min(MAX_WOBBLE, length / 10);
  const control = (t: number): Pair => {
    const shift = (random() - 0.5) * 2 * wobble;
    return [
      from.x + dx * t - (dy / length) * shift,
      from.y + dy * t + (dx / length) * shift,
    ];
  };
  return `${start} C${svgPoint(control(1 / 3))} ${svgPoint(control(2 / 3))} ${to.x} ${to.y}`;
}
