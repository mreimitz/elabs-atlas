import { LIVE_DEFAULT_NAME, LIVE_KEY_HINT } from "../live/hint.mjs"; // DG-474
/**
 * DG-183: plays the motion an inline illustration declares, and stops every motion (its own SMIL
 * animation and stylesheet included) under reduced motion and in print, so the drawing shows its
 * rest state: the drawing as authored, without its animation.
 *
 * - `data-motion="draw"`: the stroke draws on at load, staggered by document order. The element's
 *   shapes (the element itself when it is a shape) get `pathLength="1"` when they have none, so
 *   one dash of length 1 covers the whole stroke; a shape with an authored dash pattern, or one
 *   that also flows, is measured instead (`getTotalLength`), and is left still when it cannot be.
 * - `data-motion="flow"`: endless marching dashes along the stroke (its authored dash pattern, else
 *   6 4).
 * - `data-motion="pulse"`: the element's opacity pulses (a light).
 * Up to three may be combined (`draw flow`: draws on, then flows).
 *
 * The runtime only writes state; `illustration-motion.css` draws it, and only while the root has
 * `data-motion-ready` and lacks `data-motion-off`, on screen without reduced motion. Reduced
 * motion (the media query, live, or the `reducedMotion` option) and printing (`beforeprint` /
 * `afterprint`, and the `print` media query) set `data-motion-off` on the root, which also turns
 * off the drawing's own scoped stylesheet (`serializeFigureStyle`), and take the SMIL animation
 * elements out of the tree (put back where they were when motion is allowed again), so nothing
 * holds an animated value. `dispose` restores everything it changed.
 */
export interface IllustrationMotionOptions {
  /** Force the reduced-motion state; otherwise the media query decides. */
  reducedMotion?: boolean;
}
export interface IllustrationMotionHandle {
  dispose(): void;
}

const SVG_NS = "http://www.w3.org/2000/svg";
const MOTIONS = ["draw", "flow", "pulse"] as const;
type Motion = (typeof MOTIONS)[number];
/** The SMIL elements taken out while motion is off (an `mpath` goes with its `animateMotion`). */
const SMIL = ["animate", "animateTransform", "animateMotion"] as const;
const SHAPES = new Set([
  "path",
  "line",
  "polyline",
  "polygon",
  "rect",
  "circle",
  "ellipse",
]);
/** The root state attributes (the stylesheet reads them). */
export const MOTION_READY = "data-motion-ready";
export const MOTION_OFF = "data-motion-off";
/** On each element that plays: the motions it plays, in the order draw, flow, pulse. */
export const MOTION_PLAY = "data-motion-play";
/** The longest the draw-on stagger runs before the last element starts. */
const STAGGER_SPAN_MS = 1800;
const STAGGER_STEP_MS = 150;
const FLOW_DASH = "6 4";

const motionsOf = (el: Element): Motion[] =>
  (el.getAttribute("data-motion") ?? "")
    .split(/\s+/)
    .filter((word): word is Motion =>
      (MOTIONS as readonly string[]).includes(word),
    );

const shapesOf = (el: Element): Element[] =>
  el.namespaceURI === SVG_NS && SHAPES.has(el.localName)
    ? [el]
    : Array.from(el.getElementsByTagNameNS(SVG_NS, "*")).filter((child) =>
        SHAPES.has(child.localName),
      );

/** The authored dash pattern (attribute or inline style), or null. */
function authoredDash(el: Element): string | null {
  const style = (el as SVGElement).style?.getPropertyValue?.(
    "stroke-dasharray",
  );
  const value = (style || el.getAttribute("stroke-dasharray") || "").trim();
  return value && value !== "none" ? value : null;
}

/** The stroke's length in user units, or null when it cannot be measured here. */
function measured(el: Element): number | null {
  const geometry = el as Partial<SVGGeometryElement>;
  if (typeof geometry.getTotalLength !== "function") return null;
  try {
    const length = geometry.getTotalLength();
    return Number.isFinite(length) && length > 0 ? length : null;
  } catch {
    return null;
  }
}

/** Numbers of a dash list (`6 4`, `6,4`), doubled when odd (as SVG repeats it), or null. */
function dashNumbers(value: string): number[] | null {
  const numbers = value
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(Number.parseFloat);
  if (!numbers.length || numbers.some((n) => !Number.isFinite(n) || n < 0))
    return null;
  const list = numbers.length % 2 ? [...numbers, ...numbers] : numbers;
  return list.reduce((sum, n) => sum + n, 0) > 0 ? list : null;
}

const mediaQuery = (
  win: Window | null,
  query: string,
): MediaQueryList | null =>
  win && typeof win.matchMedia === "function" ? win.matchMedia(query) : null;

/**
 * The rest state of every inline illustration inside `root`, for a copy that becomes a picture
 * (the export and a document's figure clone the live canvas, which restarts every animation, so
 * a draw-on would be caught with its strokes hidden). Each illustration root gets
 * `data-motion-off`, and its SMIL animation elements and stylesheet are removed. Only for a copy:
 * nothing here is restored.
 * DG-474: a live figure shows its still in the copy (`stillLiveFigures`).
 */
export function stillIllustrations(root: ParentNode): void {
  stillLiveFigures(root);
  for (const svg of root.querySelectorAll("svg[data-atlas-illustration]")) {
    svg.setAttribute(MOTION_OFF, "");
    for (const el of svg.querySelectorAll([...SMIL, "set", "style"].join(",")))
      el.remove();
  }
}

/**
 * DG-474: each live figure (`[data-live]`, its container, `root` itself included) in a copy of
 * the page shows its still: the engine's canvases (a copied canvas is blank) and the runtime's
 * status line are removed, and the still the runtime hid under its first frame is shown again.
 * The container loses what the runtime wrote on it (focus stop, group role, keyboard hint name,
 * `data-live`), and the still is no longer hidden from assistive technology: it takes the
 * figure's name back as a picture. For any copy of a live canvas (a picture, a story's still
 * frame, a measurement cover); only for a copy: nothing here is restored.
 */
export function stillLiveFigures(root: ParentNode): void {
  const plates = [...root.querySelectorAll("[data-live]")];
  if ((root as Element).matches?.("[data-live]")) plates.push(root as Element);
  for (const plate of plates) {
    for (const el of plate.querySelectorAll(
      "canvas, [data-live-figure-status]",
    ))
      el.remove();
    const name = plate
      .getAttribute("aria-label")
      ?.replace(LIVE_KEY_HINT, "")
      .trim();
    const named = name && name !== `${LIVE_DEFAULT_NAME}.` ? name : null;
    for (const attr of ["tabindex", "role", "aria-label", "data-live"])
      plate.removeAttribute(attr);
    for (const svg of plate.querySelectorAll<SVGSVGElement>(
      "svg[data-atlas-illustration]",
    )) {
      svg.style.removeProperty("opacity");
      svg.removeAttribute("inert");
      if (named && !svg.hasAttribute("aria-label")) {
        svg.removeAttribute("aria-hidden");
        svg.setAttribute("role", "img");
        svg.setAttribute("aria-label", named);
      }
    }
  }
}

export function attachIllustrationMotion(
  svg: SVGSVGElement,
  options: IllustrationMotionOptions = {},
): IllustrationMotionHandle {
  const restore: (() => void)[] = [];
  const setAttr = (el: Element, name: string, value: string) => {
    const before = el.getAttribute(name);
    el.setAttribute(name, value);
    restore.push(() =>
      before === null
        ? el.removeAttribute(name)
        : el.setAttribute(name, before),
    );
  };
  const setVar = (el: Element, name: string, value: string) => {
    const style = (el as SVGElement).style;
    if (!style?.setProperty) return;
    const hadStyle = el.hasAttribute("style");
    style.setProperty(name, value);
    restore.push(() => {
      style.removeProperty(name);
      // Leave no empty `style=""` the drawing never had.
      if (!hadStyle && !el.getAttribute("style")?.trim())
        el.removeAttribute("style");
    });
  };

  // ---------------------------------------------------------------- targets
  const declared = [
    ...(svg.hasAttribute("data-motion") ? [svg] : []),
    ...Array.from(svg.querySelectorAll("[data-motion]")),
  ];
  const plays = new Map<Element, Set<Motion>>();
  const delays = new Map<Element, number>();
  const add = (el: Element, motion: Motion) => {
    const set = plays.get(el) ?? new Set<Motion>();
    set.add(motion);
    plays.set(el, set);
  };
  const drawn = declared.filter((el) => motionsOf(el).includes("draw"));
  const step =
    drawn.length > 1
      ? Math.min(STAGGER_STEP_MS, STAGGER_SPAN_MS / (drawn.length - 1))
      : 0;
  for (const el of declared) {
    const motions = motionsOf(el);
    if (motions.includes("pulse")) add(el, "pulse");
    for (const motion of ["draw", "flow"] as const) {
      if (!motions.includes(motion)) continue;
      for (const shape of shapesOf(el)) {
        add(shape, motion);
        if (motion === "draw")
          delays.set(shape, Math.round(drawn.indexOf(el) * step));
      }
    }
  }

  for (const [el, motions] of plays) {
    if (motions.has("draw")) {
      const authored = el.getAttribute("pathLength");
      let length: number | null = null;
      if (authored !== null) length = Number.parseFloat(authored);
      else if (!motions.has("flow") && authoredDash(el) === null) {
        setAttr(el, "pathLength", "1");
        length = 1;
      } else length = measured(el);
      if (length !== null && Number.isFinite(length) && length > 0) {
        setVar(el, "--atlas-motion-length", String(length));
        setVar(el, "--atlas-motion-delay", `${delays.get(el) ?? 0}ms`);
      } else motions.delete("draw");
    }
    if (motions.has("flow")) {
      const dash = dashNumbers(authoredDash(el) ?? FLOW_DASH) ?? [6, 4];
      // A `pathLength` rescales dashes; the march keeps user units where it can be measured.
      const own = Number.parseFloat(el.getAttribute("pathLength") ?? "");
      const total = Number.isFinite(own) && own > 0 ? measured(el) : null;
      const scale = total ? own / total : 1;
      const scaled = dash.map((n) => Number((n * scale).toPrecision(6)));
      setVar(el, "--atlas-flow-dash", scaled.join(" "));
      setVar(
        el,
        "--atlas-flow-period",
        String(Number(scaled.reduce((s, n) => s + n, 0).toPrecision(6))),
      );
    }
    const play = MOTIONS.filter((m) => motions.has(m)).join(" ");
    if (play) setAttr(el, MOTION_PLAY, play);
  }
  setAttr(svg, MOTION_READY, "");

  // ---------------------------------------------------------------- on and off
  /** SMIL elements taken out, in removal order, with where they were. */
  let detached: { el: Element; parent: Node; next: Node | null }[] = [];
  const detach = () => {
    if (detached.length) return;
    const found = SMIL.flatMap((tag) =>
      Array.from(svg.getElementsByTagNameNS(SVG_NS, tag)),
    );
    // Document order, so putting them back in reverse restores every sibling position.
    found.sort((a, b) =>
      a.compareDocumentPosition(b) & 4 /* FOLLOWING */ ? -1 : 1,
    );
    for (const el of found) {
      const parent = el.parentNode;
      if (!parent) continue;
      detached.push({ el, parent, next: el.nextSibling });
      parent.removeChild(el);
    }
  };
  const reattach = () => {
    for (const { el, parent, next } of detached.reverse())
      parent.insertBefore(el, next && next.parentNode === parent ? next : null);
    detached = [];
  };

  const offBefore = svg.hasAttribute(MOTION_OFF);
  const win = svg.ownerDocument.defaultView;
  const reduceQuery = mediaQuery(win, "(prefers-reduced-motion: reduce)");
  const printQuery = mediaQuery(win, "print");
  let printing = false;
  const apply = () => {
    const off =
      options.reducedMotion === true ||
      reduceQuery?.matches === true ||
      printQuery?.matches === true ||
      printing;
    if (off) {
      svg.setAttribute(MOTION_OFF, "");
      detach();
    } else {
      if (!offBefore) svg.removeAttribute(MOTION_OFF);
      reattach();
    }
  };
  const listeners: (() => void)[] = [];
  const onMedia = () => apply();
  for (const query of [reduceQuery, printQuery]) {
    if (!query) continue;
    if (typeof query.addEventListener === "function") {
      query.addEventListener("change", onMedia);
      listeners.push(() => query.removeEventListener("change", onMedia));
    } else if (typeof query.addListener === "function") {
      query.addListener(onMedia);
      listeners.push(() => query.removeListener(onMedia));
    }
  }
  if (win) {
    const before = () => {
      printing = true;
      apply();
    };
    const after = () => {
      printing = false;
      apply();
    };
    win.addEventListener("beforeprint", before);
    win.addEventListener("afterprint", after);
    listeners.push(() => {
      win.removeEventListener("beforeprint", before);
      win.removeEventListener("afterprint", after);
    });
  }
  apply();

  return {
    dispose() {
      listeners.splice(0).forEach((fn) => fn());
      reattach();
      if (!offBefore) svg.removeAttribute(MOTION_OFF);
      restore
        .splice(0)
        .reverse()
        .forEach((fn) => fn());
    },
  };
}
