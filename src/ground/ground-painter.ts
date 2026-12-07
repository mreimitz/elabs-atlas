/**
 * The paper's painter, framework free (DG-534): it keeps a `DotPaper` svg's steady dots
 * (`dot-levels.ts`) and its halo mask (`organic-halo.ts`) in step with a camera and a set of
 * boxes by setting attributes and styles directly, so a camera frame costs no React render.
 * React Flow surfaces drive it from the flow store (`dot-ground.tsx`); any other surface with
 * its own `{x, y, k}` camera and boxes calls `camera` and `boxes` itself.
 */
import type { HaloPlan, HaloRect } from "./dot-halo";
import { DOT_GAP, DOT_SIZE, dotTiles } from "./dot-levels";
import { organicMaskUrl, organicPlan } from "./organic-halo";

/** An empty whiteboard's paper: a 480 x 320 unit area around the board origin, under its hint. */
export const EMPTY_BOARD_AREA: HaloRect = {
  x: -240,
  y: -160,
  width: 480,
  height: 320,
};

/** Least time between two halo paints on a whiteboard while objects move, in ms (G4). */
export const BOARD_REPAINT_MS = 100;

/**
 * A whiteboard's finest halo mask pixel, in flow units: twice the diagrams' 4, so a board of
 * hundreds of objects repaints in a quarter of the pixels. The halo's shape is the same; the
 * dots, at least 8 units apart, sample it.
 */
export const BOARD_MASK_UNIT = 8;

/** The timers the painter uses; a test passes its own. */
export interface PaintClock {
  now(): number;
  frame(run: () => void): number;
  cancelFrame(id: number): void;
  later(run: () => void, ms: number): number;
  cancelLater(id: number): void;
}

const BROWSER_CLOCK: PaintClock = {
  now: () => performance.now(),
  frame: (run) => requestAnimationFrame(run),
  cancelFrame: (id) => cancelAnimationFrame(id),
  later: (run, ms) => window.setTimeout(run, ms),
  cancelLater: (id) => window.clearTimeout(id),
};

export interface GroundOptions {
  /** The area the paper surrounds when there are no boxes; none: the paper hides. */
  empty?: HaloRect | null;
  /**
   * Least time between two mask paints while the boxes keep changing, in ms; the last change
   * is always painted. 0: at most one paint a frame.
   */
  every?: number;
  /** The finest mask pixel in flow units; none: the diagrams' 4. */
  unit?: number;
  /** The mask image for boxes on a plan; a test passes its own. */
  mask?: (rects: readonly HaloRect[], plan: HaloPlan) => string | null;
  /** Resolves once an image URL is decoded and ready to paint; a test passes its own. */
  decode?: (url: string) => Promise<unknown>;
  clock?: PaintClock;
}

/** Decode the image off the paint path; where the browser cannot, paint at once. */
function decodeImage(url: string): Promise<unknown> {
  if (typeof Image === "undefined") return Promise.resolve();
  const image = new Image();
  image.src = url;
  return typeof image.decode === "function"
    ? image.decode()
    : Promise.resolve();
}

export interface GroundPainter {
  /** Where the flow origin is on screen (`x`, `y`) and the zoom. */
  camera(x: number, y: number, zoom: number): void;
  /** The boxes the halo surrounds, in flow units; the mask repaints only when they changed. */
  boxes(rects: readonly HaloRect[]): void;
  dispose(): void;
}

/**
 * Drive a `DotPaper` svg: its `data-gap` and `data-size` name the grid and the dot (16 and
 * 1.25 by default).
 */
export function paintGround(
  svg: SVGSVGElement,
  {
    empty = null,
    every = 0,
    unit,
    mask = organicMaskUrl,
    decode = decodeImage,
    clock = BROWSER_CLOCK,
  }: GroundOptions = {},
): GroundPainter {
  const grid = Number(svg.dataset.gap) || DOT_GAP;
  const radius = (Number(svg.dataset.size) || DOT_SIZE) / 2;
  const patterns = [0, 1].map((level) =>
    svg.querySelector<SVGPatternElement>(`[data-dot-level="${level}"]`),
  );
  const layers = [0, 1].map((level) =>
    svg.querySelector<SVGRectElement>(`[data-dot-layer="${level}"]`),
  );
  let view: [number, number, number] = [0, 0, 1];
  let plan: HaloPlan | null = null;
  let rects: readonly HaloRect[] = [];
  let key: string | null = null;
  let frame = 0;
  let timer = 0;
  let last = -Infinity;
  // Counts paints, so a decode a newer paint overtook is dropped.
  let generation = 0;

  const place = () => {
    if (!plan) return;
    const [x, y, zoom] = view;
    svg.style.maskPosition = `${x + plan.x * zoom}px ${y + plan.y * zoom}px`;
    svg.style.maskSize = `${plan.width * plan.unit * zoom}px ${plan.height * plan.unit * zoom}px`;
  };

  const dots = () => {
    const tiles = dotTiles(view[0], view[1], view[2], grid);
    for (let level = 0; level < 2; level++) {
      const pattern = patterns[level];
      const layer = layers[level];
      const tile = tiles[level];
      if (!pattern || !layer) continue;
      if (!tile) {
        layer.setAttribute("opacity", "0");
        continue;
      }
      pattern.setAttribute("x", String(tile.x));
      pattern.setAttribute("y", String(tile.y));
      pattern.setAttribute("width", String(tile.size));
      pattern.setAttribute("height", String(tile.size));
      const circles = pattern.querySelectorAll("circle");
      tile.dots.forEach(([cx, cy], index) => {
        const circle = circles[index];
        if (!circle) return;
        circle.setAttribute("cx", String(cx));
        circle.setAttribute("cy", String(cy));
        circle.setAttribute("r", String(radius));
      });
      layer.setAttribute("opacity", String(tile.opacity));
    }
  };

  const paint = () => {
    frame = 0;
    last = clock.now();
    const current = ++generation;
    const hugged = rects.length > 0 ? rects : empty ? [empty] : [];
    const next = organicPlan(hugged, unit ? { unit } : {});
    if (!next) {
      plan = null;
      svg.style.visibility = "";
      return;
    }
    const image = mask(hugged, next);
    if (!image) return;
    // The old mask stays, at its own place, until the new one is decoded: swapping to an image
    // the browser has not decoded yet flashed the dots unmasked while objects moved. Then the
    // image, its plan and its place change in one step.
    const show = () => {
      if (current !== generation) return;
      plan = next;
      svg.style.maskImage = `url(${image})`;
      place();
      svg.style.visibility = "visible";
    };
    decode(image).then(show, show);
  };

  const request = () => {
    if (frame || timer) return;
    const wait = last + every - clock.now();
    if (wait <= 0) {
      frame = clock.frame(paint);
      return;
    }
    timer = clock.later(() => {
      timer = 0;
      frame = clock.frame(paint);
    }, wait);
  };

  dots();
  return {
    camera(x, y, zoom) {
      view = [x, y, zoom];
      place();
      dots();
    },
    boxes(next) {
      const nextKey = next
        .map(
          (r) =>
            `${r.x},${r.y},${r.width},${r.height}${r.clear ? ",clear" : ""}`,
        )
        .join(";");
      if (nextKey === key) return;
      key = nextKey;
      rects = next;
      request();
    },
    dispose() {
      generation++;
      if (frame) clock.cancelFrame(frame);
      if (timer) clock.cancelLater(timer);
      frame = 0;
      timer = 0;
    },
  };
}
