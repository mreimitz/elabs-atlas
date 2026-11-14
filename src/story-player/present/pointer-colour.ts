/** Slide-local highlighter colour. No screenshot/pixel reads: photographs, gradients and SVG
 * paints remain unknown; the marker's two-tone outline keeps its boundary visible over them. */
import {
  contrastRatio,
  parseColour,
  type SrgbColour,
} from "../../spec/colour-contrast.mjs";
import { CORPORATE_THEME } from "../../themes/corporate/corporate-theme.mjs";
import { SHIPPED_BASE } from "../../spec/theme-resolution.mjs";

const CLEAR: SrgbColour = { r: 0, g: 0, b: 0, alpha: 0 };
const read = (value: string) =>
  value.trim() === "transparent" ? CLEAR : parseColour(value);
const hex = (colour: SrgbColour) =>
  `#${[colour.r, colour.g, colour.b]
    .map((channel) =>
      Math.round(channel * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
const opaque = (value: string | undefined) => {
  const colour = value ? read(value) : null;
  return colour && colour.alpha >= 0.99 ? hex(colour) : null;
};

function over(top: SrgbColour, bottom: SrgbColour): SrgbColour {
  const alpha = top.alpha + bottom.alpha * (1 - top.alpha);
  if (!alpha) return CLEAR;
  const mix = (a: number, b: number) =>
    (a * top.alpha + b * bottom.alpha * (1 - top.alpha)) / alpha;
  return {
    r: mix(top.r, bottom.r),
    g: mix(top.g, bottom.g),
    b: mix(top.b, bottom.b),
    alpha,
  };
}

/** Inner element first, then ancestors: opacity applies to each element's whole painted group. */
export function compositePointerBackground(
  layers: readonly { colour: string; opacity?: number }[],
  fallback: string,
): string | null {
  let painted = CLEAR;
  for (const layer of layers) {
    painted = over(painted, read(layer.colour) ?? CLEAR);
    const opacity = layer.opacity;
    if (opacity !== undefined && Number.isFinite(opacity))
      painted = {
        ...painted,
        alpha: painted.alpha * Math.min(1, Math.max(0, opacity)),
      };
  }
  painted = over(painted, read(fallback) ?? CLEAR);
  return painted.alpha >= 0.99 ? hex(painted) : null;
}

function hue(colour: SrgbColour) {
  const { r, g, b } = colour;
  const max = Math.max(r, g, b),
    min = Math.min(r, g, b);
  const span = max - min;
  const h =
    span === 0
      ? 0
      : max === r
        ? (g - b) / span
        : max === g
          ? (b - r) / span + 2
          : (r - g) / span + 4;
  return { degrees: (h * 60 + 360) % 360, chroma: span };
}

/** Prefer the content accent, including green on navy. Switch only when it blends with the
 * sampled paint; text contrast alone would unnecessarily replace that familiar accent. */
export function choosePointerColour({
  accent,
  alternates = [],
  background,
}: {
  accent?: string;
  alternates?: readonly string[];
  background?: string | null;
}): string {
  const corporate = CORPORATE_THEME.slide.accent;
  const primary =
    opaque(accent) ??
    opaque(typeof corporate === "string" ? corporate : corporate?.light)!;
  const surface = background ? opaque(background) : null;
  if (!surface) return primary;
  const a = read(primary)!,
    b = read(surface)!;
  const ah = hue(a),
    bh = hue(b);
  const diff = Math.abs(ah.degrees - bh.degrees);
  const similarHue =
    ah.chroma > 0.15 && bh.chroma > 0.15 && Math.min(diff, 360 - diff) < 38;
  const distance = Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b);
  if (!similarHue && distance >= 0.3) return primary;
  const choices = alternates
    .map(opaque)
    .filter((value): value is string => Boolean(value));
  // Neutral fallback is needed only when a broken/partial theme supplies no distinguishable ink.
  for (const token of ["--chart-ink-on-dark", "--chart-ink-on-light"]) {
    const ink = opaque(SHIPPED_BASE.tokens.light[token]);
    if (ink) choices.push(ink);
  }
  const suitable = choices.filter(
    (value) => (contrastRatio(value, surface) ?? 0) >= 3,
  );
  return (
    suitable[0] ??
    choices.reduce(
      (best, value) =>
        (contrastRatio(value, surface) ?? 0) >
        (contrastRatio(best, surface) ?? 0)
          ? value
          : best,
      primary,
    )
  );
}

/** `slide` is the fitted slide host, not the surrounding application stage. */
export function pointerColourAt(
  slide: HTMLElement,
  clientX: number,
  clientY: number,
): string {
  const root = slide.shadowRoot ?? slide;
  const content =
    root.querySelector<HTMLElement>(
      '.sv-layer:not([data-phase="leave"]) .pr-slide',
    ) ??
    root.querySelector<HTMLElement>(".pr-slide") ??
    root.querySelector<HTMLElement>("[data-atlas-theme]") ??
    slide;
  const styleOf = (element: Element) =>
    slide.ownerDocument.defaultView!.getComputedStyle(element);
  const theme = styleOf(content);
  const token = (role: string) =>
    theme.getPropertyValue(`--atlas-brand-slide-${role}`).trim() ||
    theme.getPropertyValue(`--pr-${role}`).trim();
  // ShadowRoot hit-testing reaches the actual slide paint instead of the outer shadow host.
  const hitRoot = root instanceof ShadowRoot ? root : slide.ownerDocument;
  const hits = hitRoot.elementsFromPoint?.(clientX, clientY) ?? [];
  let hit =
    hits.find(
      (element) =>
        (root === element || root.contains(element)) &&
        !element.closest('[data-slot="story-pointer"], [data-phase="leave"]'),
    ) ?? content;
  // Included figures can own another open shadow root. Only inspect descendants of this slide.
  while (hit.shadowRoot) {
    const inner: Element | undefined = hit.shadowRoot
      .elementsFromPoint?.(clientX, clientY)
      .find((element) => hit.shadowRoot!.contains(element));
    if (!inner || inner === hit) break;
    hit = inner;
  }
  // The slide host can fade over the design's painted stage. Include that backdrop while
  // keeping palette lookup inside the slide and never walking into the application shell.
  const backdrop =
    slide.closest('[data-slot="slide-scene-stage"]') ??
    slide.closest("[data-story-stage]") ??
    slide;
  const layers: { colour: string; opacity: number }[] = [];
  let element: Element | null = hit;
  while (element) {
    const style = styleOf(element);
    layers.push({
      colour: style.backgroundColor,
      opacity: Number.parseFloat(style.opacity),
    });
    if (element === backdrop) break;
    const parent: Element | null = element.parentElement;
    const tree: Node = element.getRootNode();
    element = parent ?? (tree instanceof ShadowRoot ? tree.host : null);
  }
  return choosePointerColour({
    accent: token("accent"),
    alternates: [
      token("ink-inverse"),
      token("ink-strong"),
      token("contrast"),
      token("highlight"),
      token("accent-2"),
      token("ink"),
    ],
    background: compositePointerBackground(layers, token("surface")),
  });
}
