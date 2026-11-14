/**
 * DG-237: the six archetypes. Each function takes plain inputs and returns the rendered
 * `{ svg, meta }`; the geometry comes from the inputs only (no clock, no random, no state), so
 * two builds from the same inputs are byte-identical. The contracts (inputs, formulas, budget)
 * are in references/archetype-*.md; the numbers below are the formulas written down.
 */
import { CLOCK, MOTION_LIMITS } from "./tokens.mjs";
import { flat, iso } from "./camera.mjs";
import { card, connector, label, leader, group, stack } from "./primitives.mjs";
import { render } from "./scene.mjs";

export { CLOCK };

const snap = (v) => Math.round(v / 8) * 8;
const CARD = Object.freeze({ w: 128, h: 48 });

function need(name, list, min, max) {
  if (!Array.isArray(list) || list.length < min || list.length > max)
    throw new Error(`${name} takes ${min} to ${max} entries`);
}

/** Part ids grouped into motion steps of `perStep` (the contract's 2 at most). */
export function sequence(ids, perStep = 1) {
  if (perStep < 1 || perStep > MOTION_LIMITS.perStep)
    throw new Error(`at most ${MOTION_LIMITS.perStep} items per step`);
  const steps = [];
  for (let i = 0; i < ids.length; i += perStep)
    steps.push(ids.slice(i, i + perStep));
  if (steps.length > MOTION_LIMITS.steps)
    throw new Error(`at most ${MOTION_LIMITS.steps} steps`);
  return steps;
}

const meta = (name, title) => ({
  title,
  family: "archetype",
  source: `fixtures/${name}.mjs`,
});

/** The point where the line from a rectangle's centre toward `toward` leaves the rectangle. */
function edge(rect, toward) {
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  const dx = toward[0] - cx;
  const dy = toward[1] - cy;
  const t = Math.min(
    dx ? rect.w / 2 / Math.abs(dx) : Infinity,
    dy ? rect.h / 2 / Math.abs(dy) : Infinity,
  );
  return [cx + dx * t, cy + dy * t];
}
const centre = (r) => [r.x + r.w / 2, r.y + r.h / 2];

/**
 * Fan-out: one source on the left, 2 to 6 targets in a column on the right.
 * Formulas: pitch 72; column x 256; source y = snap((n - 1) * pitch / 2); elbow x 192.
 * `motion: "reveal"` draws the connectors one per step.
 */
export function fanOut({
  title,
  source,
  targets,
  focus = null,
  motion = "none",
  name = "fan-out",
}) {
  need("targets", targets, 2, 6);
  const cam = flat();
  const pitch = 72;
  const sy = snap(((targets.length - 1) * pitch) / 2);
  const parts = [
    card(cam, {
      id: "source",
      at: [0, sy],
      size: [CARD.w, CARD.h],
      title: source,
      emphasis: true,
    }),
  ];
  const ids = [];
  targets.forEach((text, i) => {
    const ty = i * pitch;
    parts.push(
      card(cam, {
        id: `target-${i + 1}`,
        at: [256, ty],
        size: [CARD.w, CARD.h],
        title: text,
        emphasis: focus === i,
      }),
      connector(cam, {
        id: `flow-${i + 1}`,
        from: [CARD.w, sy + 24],
        via: [[192, ty + 24]],
        to: [256, ty + 24],
        order: "xy",
        emphasis: focus === i,
        motion: motion === "reveal" ? "draw" : undefined,
      }),
    );
    ids.push(`flow-${i + 1}`);
  });
  return render(parts, {
    camera: cam,
    ...meta(name, title),
    motion:
      motion === "reveal"
        ? { mode: "reveal", steps: sequence(ids, 1) }
        : undefined,
  });
}

/**
 * Hub and spokes: a hub with 3 to 8 spokes on an ellipse.
 * Formulas: angle_i = -90 deg + 360 deg * i / n; spoke centre = hub centre + (224 cos, 144 sin),
 * snapped to the 8 px grid; each line runs from the hub edge to the spoke edge along the line
 * between the two centres. `motion: "reveal"` draws the lines two per step.
 */
export function hubAndSpokes({
  title,
  hub,
  spokes,
  focus = null,
  motion = "none",
  name = "hub-and-spokes",
}) {
  need("spokes", spokes, 3, 8);
  const cam = flat();
  const rx = 224;
  const ry = 144;
  const hubRect = { x: rx + 128 - 64, y: ry + 160 - 24, w: CARD.w, h: CARD.h };
  const parts = [
    card(cam, {
      id: "hub",
      at: [hubRect.x, hubRect.y],
      size: [CARD.w, CARD.h],
      title: hub,
      emphasis: true,
    }),
  ];
  const ids = [];
  spokes.forEach((text, i) => {
    const a = (-90 + (360 * i) / spokes.length) * (Math.PI / 180);
    const c = [
      centre(hubRect)[0] + rx * Math.cos(a),
      centre(hubRect)[1] + ry * Math.sin(a),
    ];
    const r = {
      x: snap(c[0] - CARD.w / 2),
      y: snap(c[1] - CARD.h / 2),
      w: CARD.w,
      h: CARD.h,
    };
    parts.push(
      card(cam, {
        id: `spoke-${i + 1}`,
        at: [r.x, r.y],
        size: [CARD.w, CARD.h],
        title: text,
        emphasis: focus === i,
      }),
      connector(cam, {
        id: `link-${i + 1}`,
        from: edge(hubRect, centre(r)),
        to: edge(r, centre(hubRect)),
        straight: true,
        emphasis: focus === i,
        motion: motion === "reveal" ? "draw" : undefined,
      }),
    );
    ids.push(`link-${i + 1}`);
  });
  return render(parts, {
    camera: cam,
    ...meta(name, title),
    motion:
      motion === "reveal"
        ? { mode: "reveal", steps: sequence(ids, 2) }
        : undefined,
  });
}

/**
 * Cycle ring: 3 to 6 stages on an ellipse, each linked by an arrow to the next (clockwise from
 * the top) and the last back to the first, around a centre label.
 * Formulas: angle_i = -90 deg + 360 deg * i / n; stage centre = ring centre + (192 cos, 128 sin),
 * snapped to the 8 px grid; each arrow runs from one card edge to the next along the line
 * between the two centres. `motion: "step"` records one stage per step (the story's steps).
 */
export function cycleRing({
  title,
  centre: middle,
  stages,
  focus = null,
  motion = "none",
  name = "cycle-ring",
}) {
  need("stages", stages, 3, 6);
  const cam = flat();
  const rx = 192;
  const ry = 128;
  const mid = [rx + 64, ry + 24 + 8];
  const rects = stages.map((_, i) => {
    const a = (-90 + (360 * i) / stages.length) * (Math.PI / 180);
    return {
      x: snap(mid[0] + rx * Math.cos(a) - CARD.w / 2),
      y: snap(mid[1] + ry * Math.sin(a) - CARD.h / 2),
      w: CARD.w,
      h: CARD.h,
    };
  });
  const parts = [
    label(cam, {
      id: "centre",
      at: [mid[0], mid[1] + 4],
      text: middle,
      anchor: "middle",
      subject: true,
    }),
  ];
  stages.forEach((text, i) => {
    const next = rects[(i + 1) % stages.length];
    parts.push(
      card(cam, {
        id: `stage-${i + 1}`,
        at: [rects[i].x, rects[i].y],
        size: [CARD.w, CARD.h],
        title: `${i + 1}  ${text}`,
        emphasis: focus === i,
      }),
      connector(cam, {
        id: `next-${i + 1}`,
        from: edge(rects[i], centre(next)),
        to: edge(next, centre(rects[i])),
        straight: true,
      }),
    );
  });
  return render(parts, {
    camera: cam,
    ...meta(name, title),
    motion:
      motion === "step"
        ? {
            mode: "step",
            steps: sequence(
              stages.map((_, i) => `stage-${i + 1}`),
              1,
            ),
          }
        : undefined,
  });
}

/**
 * Stacked cards: 2 to 5 cards in a staircase, the last (front) card emphasised.
 * Formulas: card 192 x 56; card i at (32 i, 72 i); 16 px between cards.
 */
export function stackedCards({ title, cards, name = "stacked-cards" }) {
  need("cards", cards, 2, 5);
  const cam = flat();
  const parts = cards.map((text, i) =>
    card(cam, {
      id: `card-${i + 1}`,
      at: [32 * i, 72 * i],
      size: [192, 56],
      title: text,
      emphasis: i === cards.length - 1,
    }),
  );
  return render(parts, { camera: cam, ...meta(name, title) });
}

/**
 * Exploded stack: 2 to 6 layers (bottom first) pulled apart along z, with leader labels.
 * Formulas: slab 4 x 4 cells, gap 1 level, step 1.5 levels, leader from the right edge at
 * (4, 0.25, 1.5 i + 0.25). Detail 1 names the layers, 2 adds the note (one line, 200 px wide), 3
 * also textures the top layer.
 */
export function explodedStack({
  title,
  layers,
  detail = 1,
  focus = null,
  name = "exploded-stack",
}) {
  need("layers", layers, 2, 6);
  if (![1, 2, 3].includes(detail)) throw new Error("detail is 1, 2 or 3");
  const cam = iso();
  const pile = stack(cam, {
    id: "pile",
    at: [0, 0, 0],
    size: [4, 4],
    gap: 1,
    layers: layers.map((_, i) => ({
      id: `layer-${i + 1}`,
      emphasis: focus === i,
      texture: detail === 3 && i === layers.length - 1,
    })),
  });
  const leaders = layers.map((l, i) =>
    leader(cam, {
      id: `label-${i + 1}`,
      from: [4, 0.25, 1.5 * i + 0.25],
      offset: [40, 0],
      text: detail >= 2 && l.note ? `${l.name}: ${l.note}` : l.name,
      width: detail >= 2 ? 200 : undefined,
      for: `layer-${i + 1}`,
    }),
  );
  return render([pile, ...leaders], { camera: cam, ...meta(name, title) });
}

/**
 * Layered platform: 2 to 5 bands (top first), each a name and 1 to 4 items.
 * Formulas: band 528 x 72 at y = 88 i; name on the band; items 96 x 40 at x = 112 + 104 k,
 * y = band y + 16.
 */
export function layeredPlatform({
  title,
  layers,
  focus = null,
  name = "layered-platform",
}) {
  need("layers", layers, 2, 5);
  const cam = flat();
  const parts = layers.map((layer, i) => {
    need(`layers[${i}].items`, layer.items, 1, 4);
    const y = 88 * i;
    return group(cam, {
      id: `band-${i + 1}`,
      parts: [
        card(cam, {
          id: `band-${i + 1}-base`,
          at: [0, y],
          size: [528, 72],
          title: layer.name,
          emphasis: focus === i,
        }),
        ...layer.items.map((text, k) =>
          card(cam, {
            id: `band-${i + 1}-item-${k + 1}`,
            at: [112 + 104 * k, y + 16],
            size: [96, 40],
            title: text,
          }),
        ),
      ],
    });
  });
  return render(parts, { camera: cam, ...meta(name, title) });
}
