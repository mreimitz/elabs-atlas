/**
 * DG-223c, milestone 6: the measured lint stage (RS-18 template contract §8, rules L-201..L-203).
 * Pure DOM: it reads one rendered slide (the renderer's `.pr-slide` element, drawn by `SlideView`
 * or any other host of `renderSlide`) and the template's fixed chrome, and returns diagnostics in
 * the compiler's shape (`compilePresentation`: `{ code, severity, stage, slide, region, element,
 * range, message }`), with `stage: "measured"` and `range: null` (a measurement has no source
 * position). It changes nothing in the DOM.
 *
 * - L-201 error: text overflows a region, a box or a primitive (card, panel, …): its
 *   `scrollHeight` exceeds its `clientHeight` (RS-18 fidelity spike, point 3).
 * - L-202 error: a box overlaps a fixed-chrome zone of the template, or authored content (an
 *   element or a run of text in a region) reaches outside the canvas.
 * - L-203 warn: two boxes overlap and neither sets `z`; a box drawn narrower or lower than
 *   24 px.
 *
 * Geometry is read in canvas pixels (the template's `canvas`, 1920 × 1080 for the corporate
 * template) whatever the stage's scale, and an overlap or an excess counts only beyond
 * `MEASURE_TOLERANCE_PX`, so sub-pixel rounding never reports. The caller renders the slide in
 * its final fonts first (`document.fonts.ready` after loading the template's family); a slide's
 * beats are measured one at a time by the caller, which merges the results (`mergeMeasured`).
 */

/** A fixed-chrome zone of the template, in canvas pixels (`manifest.fixed`). */
export interface ChromeZone {
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface MeasuredDiagnostic {
  code: "L-201" | "L-202" | "L-203";
  severity: "error" | "warn";
  stage: "measured";
  slide: string | null;
  region: string | null;
  element: string | null;
  range: null;
  message: string;
}

/** The smallest box L-203 accepts, in canvas pixels. */
export const MIN_ELEMENT_PX = 24;
/** Overflow, overlap and excess at or below this many canvas pixels are rounding, not issues. */
export const MEASURE_TOLERANCE_PX = 1;

/** The fixed-chrome zones of a template manifest (`fixed: { zone: { x, y, w, h } }`). */
export function chromeZones(manifest: unknown): ChromeZone[] {
  const fixed = (manifest as { fixed?: Record<string, unknown> } | null)?.fixed;
  if (!fixed || typeof fixed !== "object") return [];
  const zones: ChromeZone[] = [];
  for (const [name, def] of Object.entries(fixed)) {
    const { x, y, w, h } = (def ?? {}) as Record<string, unknown>;
    const [left, top, across, down] = [x, y, w, h].map(Number) as [
      number,
      number,
      number,
      number,
    ];
    if (
      [left, top, across, down].every(Number.isFinite) &&
      across > 0 &&
      down > 0
    )
      zones.push({ name, x: left, y: top, w: across, h: down });
  }
  return zones;
}

interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const width = (r: Rect) => r.right - r.left;
const height = (r: Rect) => r.bottom - r.top;

/** The overlap of two rectangles, or null when they share no more than the tolerance. */
function intersection(a: Rect, b: Rect): Rect | null {
  const r = {
    left: Math.max(a.left, b.left),
    top: Math.max(a.top, b.top),
    right: Math.min(a.right, b.right),
    bottom: Math.min(a.bottom, b.bottom),
  };
  return width(r) > MEASURE_TOLERANCE_PX && height(r) > MEASURE_TOLERANCE_PX
    ? r
    : null;
}

const round = (n: number) => Math.round(n);

/**
 * Measures one rendered slide. `slide` is the renderer's `.pr-slide` element; `chrome` the
 * template's fixed zones (`chromeZones(manifest)`); `canvas` its size.
 */
export function measureSlide(
  slide: Element,
  chrome: readonly ChromeZone[],
  canvas: { width: number; height: number },
): MeasuredDiagnostic[] {
  const slideId = slide.getAttribute("data-slide");
  const frame = slide.getBoundingClientRect();
  const layoutWidth = (slide as HTMLElement).offsetWidth || canvas.width;
  const scale = frame.width > 0 ? frame.width / layoutWidth : 1;
  /** A client rectangle in canvas pixels. */
  const toCanvas = (r: DOMRect | Rect): Rect => ({
    left: (r.left - frame.left) / scale,
    top: (r.top - frame.top) / scale,
    right: (r.right - frame.left) / scale,
    bottom: (r.bottom - frame.top) / scale,
  });
  const out: MeasuredDiagnostic[] = [];
  const report = (
    code: MeasuredDiagnostic["code"],
    severity: MeasuredDiagnostic["severity"],
    at: Element,
    message: string,
  ) =>
    out.push({
      code,
      severity,
      stage: "measured",
      slide: slideId,
      region: at.closest("[data-region]")?.getAttribute("data-region") ?? null,
      element: at.closest("[data-id]")?.getAttribute("data-id") ?? null,
      range: null,
      message,
    });
  const rendered = (el: Element) => el.getClientRects().length > 0;
  const regions = Array.from(slide.children).filter((el) =>
    el.hasAttribute("data-region"),
  );
  const boxes = regions.flatMap((r) =>
    Array.from(r.querySelectorAll("[data-box]")),
  );
  const nameOf = (el: Element) => {
    if (el.hasAttribute("data-box"))
      return `Box ${el.getAttribute("data-id") ?? "(no id)"}`;
    const primitive = el.getAttribute("data-primitive");
    if (primitive) return `The ${primitive}`;
    return `Region ${el.getAttribute("data-region")}`;
  };

  // L-201: text overflow in a region, a box or a primitive.
  for (const region of regions)
    for (const el of [
      region,
      ...Array.from(region.querySelectorAll("[data-box], [data-primitive]")),
    ]) {
      if (!rendered(el)) continue;
      const excess = el.scrollHeight - el.clientHeight;
      if (excess > MEASURE_TOLERANCE_PX)
        report(
          "L-201",
          "error",
          el,
          `${nameOf(el)} overflows by ${round(excess)} px (content ${el.scrollHeight} px, room ${el.clientHeight} px).`,
        );
    }

  // L-202: a box over fixed chrome.
  for (const box of boxes) {
    if (!rendered(box)) continue;
    const at = toCanvas(box.getBoundingClientRect());
    for (const zone of chrome) {
      const hit = intersection(at, {
        left: zone.x,
        top: zone.y,
        right: zone.x + zone.w,
        bottom: zone.y + zone.h,
      });
      if (hit)
        report(
          "L-202",
          "error",
          box,
          `${nameOf(box)} overlaps the fixed ${zone.name} (${round(width(hit))} × ${round(height(hit))} px).`,
        );
    }
  }

  // L-202: authored content outside the canvas, elements and runs of text alike (a line that
  // does not wrap runs past its element's own edge). One report per region and element.
  const outside = new Map<string, { at: Element; excess: number }>();
  const beyond = (r: Rect) =>
    Math.max(-r.left, -r.top, r.right - canvas.width, r.bottom - canvas.height);
  const note = (at: Element, r: Rect) => {
    if (width(r) <= 0 && height(r) <= 0) return;
    const excess = beyond(r);
    if (excess <= MEASURE_TOLERANCE_PX) return;
    const key = `${at.closest("[data-region]")?.getAttribute("data-region")}|${at.closest("[data-id]")?.getAttribute("data-id") ?? ""}`;
    const seen = outside.get(key);
    if (!seen || seen.excess < excess) outside.set(key, { at, excess });
  };
  const range = slide.ownerDocument.createRange();
  for (const region of regions) {
    for (const el of [region, ...Array.from(region.querySelectorAll("*"))])
      if (rendered(el)) note(el, toCanvas(el.getBoundingClientRect()));
    const walker = slide.ownerDocument.createTreeWalker(region, 4);
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      if (!text.textContent?.trim() || !text.parentElement) continue;
      range.selectNodeContents(text);
      for (const r of Array.from(range.getClientRects()))
        note(text.parentElement, toCanvas(r));
    }
  }
  range.detach?.();
  for (const { at, excess } of outside.values())
    report(
      "L-202",
      "error",
      at,
      `Content reaches ${round(excess)} px outside the ${canvas.width} × ${canvas.height} canvas.`,
    );

  // L-203: boxes overlapping without `z`, and boxes too small to see.
  const placed = boxes.filter(rendered).map((el) => ({
    el,
    at: toCanvas(el.getBoundingClientRect()),
    z: (el as HTMLElement).style.zIndex !== "",
  }));
  placed.forEach((a, i) => {
    for (const b of placed.slice(i + 1)) {
      if (a.z || b.z) continue;
      const hit = intersection(a.at, b.at);
      if (hit)
        report(
          "L-203",
          "warn",
          a.el,
          `${nameOf(a.el)} and ${nameOf(b.el).toLowerCase()} overlap by ${round(width(hit))} × ${round(height(hit))} px and neither sets z.`,
        );
    }
  });
  for (const { el, at } of placed)
    if (
      width(at) < MIN_ELEMENT_PX - MEASURE_TOLERANCE_PX ||
      height(at) < MIN_ELEMENT_PX - MEASURE_TOLERANCE_PX
    )
      report(
        "L-203",
        "warn",
        el,
        `${nameOf(el)} is ${round(width(at))} × ${round(height(at))} px, smaller than ${MIN_ELEMENT_PX} px.`,
      );
  return out;
}

/** The diagnostics of several measurements (a slide's beats) without repeats. */
export function mergeMeasured(
  runs: readonly (readonly MeasuredDiagnostic[])[],
): MeasuredDiagnostic[] {
  const seen = new Set<string>();
  const out: MeasuredDiagnostic[] = [];
  for (const run of runs)
    for (const d of run) {
      const key = [d.code, d.slide, d.region, d.element, d.message].join("|");
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(d);
    }
  return out;
}
