import type {
  FlowDirection,
  FlowFrequency,
} from "../edges/data-flow-edge-data";
import {
  inViewport,
  pointAt,
  samplePath,
  type SampledPath,
} from "./path-sampler";
import {
  BEAM_COLOR,
  BEAM_STRIDE,
  MAX_BEAMS_PER_TRACK,
  MAX_PARTICLE_EDGES,
  beamOffset,
  beamPeriod,
  beamPlan,
  type BeamTrack,
  type FlowMotionStyle,
} from "./profiles";
import { hitsObstacle, type Obstacle } from "./obstacles";

/** Gradient steps along one beam: transparent at the tail, the full accent at the head. */
export const BEAM_SEGMENTS = 6;
/** Beam stroke in flow px, a little wider than the flow's own thin line. */
export const BEAM_WIDTH = 2.5;
interface Track {
  id: string;
  element: SVGPathElement;
  path: SampledPath;
  beam: BeamTrack;
}
interface Stats {
  frames: number;
  draws: number;
  visibleEdges: number;
  cachedEdges: number;
  samples: number;
  timings: Float32Array;
  cursor: number;
}
const diagnostics = new WeakMap<HTMLCanvasElement, Stats>();
/** Bounded diagnostics for the app's real-browser performance gate; no document content. */
export function readParticleStats(canvas: HTMLCanvasElement) {
  const s = diagnostics.get(canvas);
  return s
    ? {
        frames: s.frames,
        draws: s.draws,
        visibleEdges: s.visibleEdges,
        cachedEdges: s.cachedEdges,
        samples: s.samples,
        timings: [...s.timings.slice(0, Math.min(s.frames, s.timings.length))],
      }
    : null;
}
export interface ParticleEngineOptions {
  canvas: HTMLCanvasElement;
  pane: HTMLElement;
  viewport: () => readonly [number, number, number];
  /**
   * Node cards in flow coordinates. The canvas sits ABOVE the nodes layer, so a particle is
   * not drawn where it would land on a card. Re-read on geometry changes and twice a second.
   */
  obstacles?: () => readonly Obstacle[];
}
/**
 * One capped clock and cached geometry. There are no React updates or per-frame allocations.
 * DG-243: each moving flow (`data-motion` on its path, written by `DataFlowEdge`) draws short
 * gradient beams along its own line in the theme accent; a flow without it is never sampled.
 */
export function startParticles({
  canvas,
  pane,
  viewport,
  obstacles,
}: ParticleEngineOptions): () => void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return () => {};
  const stats: Stats = {
    frames: 0,
    draws: 0,
    visibleEdges: 0,
    cachedEdges: 0,
    samples: 0,
    timings: new Float32Array(600),
    cursor: 0,
  };
  diagnostics.set(canvas, stats);
  let tracks: Track[] = [],
    dirty = true,
    colorDirty = true,
    color = "";
  let width = 0,
    height = 0,
    dpr = 1,
    raf = 0,
    disposed = false,
    elapsed = 0,
    last = 0;
  const point = new Float32Array(3);
  const plan = new Float32Array(MAX_BEAMS_PER_TRACK * BEAM_STRIDE);
  let cards: readonly Obstacle[] = [],
    cardsAt = -Infinity;
  const refresh = () => {
    const previous = new Map(tracks.map((track) => [track.element, track]));
    tracks = [];
    const paths = pane.querySelectorAll<SVGPathElement>(
      'path[data-slot="data-flow-edge"][data-motion]',
    );
    for (const element of paths) {
      if (tracks.length >= MAX_PARTICLE_EDGES) break;
      const animation = element.dataset.motion as FlowMotionStyle | undefined;
      if (animation !== "pulse" && animation !== "continuous") continue;
      const edge = element.closest<SVGGElement>(".react-flow__edge");
      if (!edge || !element.isConnected) continue;
      const old = previous.get(element);
      const geometry =
        old?.path.d === element.getAttribute("d")
          ? old.path
          : samplePath(element);
      if (!geometry) continue;
      if (geometry !== old?.path) stats.samples++;
      const frequency = (element.dataset.frequency ??
        "medium") as FlowFrequency;
      const id = edge.dataset.id ?? "";
      tracks.push({
        id,
        element,
        path: geometry,
        beam: {
          animation,
          frequency,
          direction: (element.dataset.direction ?? "forward") as FlowDirection,
          length: geometry.length,
          offset: beamOffset(id, beamPeriod(animation, frequency)),
        },
      });
    }
    stats.cachedEdges = tracks.length;
    dirty = false;
  };
  /** The accent resolved through the canvas itself, so a theme switch repaints in its colour. */
  const resolveColor = () => {
    canvas.style.color = BEAM_COLOR;
    color = getComputedStyle(canvas).color || "currentColor";
    colorDirty = false;
  };
  const resize = () => {
    const box = pane.getBoundingClientRect();
    width = box.width;
    height = box.height;
    dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
  };
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(pane);
  resize();
  const geometryObserver = new MutationObserver(() => {
    dirty = true;
  });
  geometryObserver.observe(pane, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["d", "data-motion", "data-frequency", "data-direction"],
  });
  const themeObserver = new MutationObserver(() => {
    colorDirty = true;
  });
  themeObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme", "style", "class"],
  });
  /** One beam: BEAM_SEGMENTS strokes along the sampled route, alpha rising towards the head. */
  const drawBeam = (path: SampledPath, at: number): boolean => {
    const tail = plan[at]!,
      head = plan[at + 1]!,
      alpha = plan[at + 2]!;
    const span = head - tail;
    let drawn = false;
    for (let i = 0; i < BEAM_SEGMENTS; i++) {
      const a = clamp01(tail + (span * i) / BEAM_SEGMENTS);
      const b = clamp01(tail + (span * (i + 1)) / BEAM_SEGMENTS);
      // The part of the beam still before the start or past the end is not on the line.
      if (Math.abs(b - a) < 1e-6) continue;
      if (cards.length > 0) {
        pointAt(path, (a + b) / 2, point);
        if (hitsObstacle(cards, point[0]!, point[1]!, BEAM_WIDTH)) continue;
      }
      ctx.globalAlpha = alpha * ((i + 1) / BEAM_SEGMENTS) ** 1.6;
      ctx.beginPath();
      trace(ctx, path, a, b, point);
      ctx.stroke();
      drawn = true;
    }
    return drawn;
  };
  const draw = (now: number) => {
    if (disposed || document.hidden) return;
    raf = requestAnimationFrame(draw);
    if (last && now - last < 1000 / 60 - 0.5) return;
    const started = performance.now();
    elapsed += last ? Math.min(64, now - last) : 0;
    last = now;
    if (dirty) {
      refresh();
      cardsAt = -Infinity;
    }
    if (colorDirty) resolveColor();
    if (obstacles && now - cardsAt > 500) {
      cards = obstacles();
      cardsAt = now;
    }
    const [x, y, zoom] = viewport();
    // The HTML canvas sits inside the transformed viewport, above the node renderer (z-index, see particle-layer). Cancel
    // that CSS transform, then project cached flow coordinates onto a bounded screen buffer.
    canvas.style.transform = `translate(${-x / zoom}px, ${-y / zoom}px) scale(${1 / zoom})`;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(dpr * zoom, 0, 0, dpr * zoom, dpr * x, dpr * y);
    ctx.strokeStyle = color;
    ctx.lineWidth = BEAM_WIDTH;
    ctx.lineCap = "butt";
    ctx.lineJoin = "round";
    let drawn = 0,
      visible = 0;
    for (const track of tracks) {
      if (!inViewport(track.path, x, y, zoom, width, height)) continue;
      visible++;
      const count = beamPlan(track.beam, elapsed, plan);
      for (let i = 0; i < count; i++)
        if (drawBeam(track.path, i * BEAM_STRIDE)) drawn++;
    }
    ctx.globalAlpha = 1;
    stats.frames++;
    stats.draws = drawn;
    stats.visibleEdges = visible;
    stats.timings[stats.cursor++ % stats.timings.length] =
      performance.now() - started;
  };
  const visibility = () => {
    cancelAnimationFrame(raf);
    last = 0;
    if (document.hidden) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    } else raf = requestAnimationFrame(draw);
  };
  document.addEventListener("visibilitychange", visibility);
  if (!document.hidden) raf = requestAnimationFrame(draw);
  return () => {
    disposed = true;
    cancelAnimationFrame(raf);
    resizeObserver.disconnect();
    geometryObserver.disconnect();
    themeObserver.disconnect();
    document.removeEventListener("visibilitychange", visibility);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  };
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

/**
 * Lines from fraction `a` to `b` (either order) through every sampled point between them, so a
 * beam follows the route's rounded corners. `scratch` is caller-owned.
 */
function trace(
  ctx: CanvasRenderingContext2D,
  path: SampledPath,
  a: number,
  b: number,
  scratch: Float32Array,
): void {
  const last = path.points.length / 2 - 1;
  pointAt(path, a, scratch);
  ctx.moveTo(scratch[0]!, scratch[1]!);
  if (a < b) {
    for (let i = Math.floor(a * last) + 1; i < b * last; i++)
      ctx.lineTo(path.points[i * 2]!, path.points[i * 2 + 1]!);
  } else {
    for (let i = Math.ceil(a * last) - 1; i > b * last; i--)
      ctx.lineTo(path.points[i * 2]!, path.points[i * 2 + 1]!);
  }
  pointAt(path, b, scratch);
  ctx.lineTo(scratch[0]!, scratch[1]!);
}
