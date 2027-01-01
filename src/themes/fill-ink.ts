/**
 * DG-415 (RS-36 contract A1) — the ink that reads on a theme fill. A filled box writes its text and
 * icon strokes in `brand.ink-inverse` or `brand.ink-strong`, whichever has the higher WCAG contrast
 * against the fill's resolved colour in the content root's theme and scheme. Computed from the
 * resolved theme values, never from a table of fills, so a theme that moves a fill moves its ink.
 * DG-610: a custom colour is measured itself; a half-transparent one as laid on the ground given.
 * React-free (the hook is `useFillInk`, content-theme-context.tsx).
 */
import { canonicalColour, parseCustomColour } from "../spec/brand-rules.mjs";
import { contrastRatio, parseColour } from "../spec/colour-contrast.mjs";
import baseTokens from "./base-theme-data.mjs";

export type FillInk = "ink-inverse" | "ink-strong";

/** The custom property each ink paints with. */
export const FILL_INK_PROPERTY: Readonly<Record<FillInk, string>> = {
  "ink-inverse": "--atlas-brand-brand-ink-inverse",
  "ink-strong": "--atlas-brand-brand-ink-strong",
};

type Scheme = "light" | "dark";
type Tokens = Readonly<Record<string, string>>;

const schemeTokens = (scheme: Scheme): Tokens => {
  const schemes = (
    baseTokens as { schemes?: Record<string, { tokens?: Tokens }> }
  ).schemes;
  return schemes?.[scheme]?.tokens ?? {};
};

const VAR = /^var\(\s*(--[A-Za-z0-9_-]+)\s*(?:,\s*(.+))?\)$/;

/**
 * `value` with every whole-value `var(--name, fallback)` replaced by what it names: first the
 * content root's own properties, then the shipped base tokens of `scheme`. Undefined when a name
 * resolves to nothing, or the chain is longer than eight steps.
 */
export function resolveColourValue(
  value: string | undefined,
  properties: Readonly<Record<string, string>>,
  scheme: Scheme,
): string | undefined {
  let text = value?.trim();
  const base = schemeTokens(scheme);
  for (let step = 0; text && step < 8; step += 1) {
    const m = VAR.exec(text);
    if (!m) return text;
    const name = m[1] as string;
    text = (properties[name] ?? base[name] ?? m[2])?.trim();
  }
  return undefined;
}

/** The custom colour `colour` as seen on `ground`; itself when opaque or `ground` is unread. */
function laidOn(colour: string, ground: string | undefined): string {
  const top = parseCustomColour(colour);
  const under = ground ? parseColour(ground) : null;
  if (!top || top.alpha === 255 || !under) return colour;
  const share = top.alpha / 255;
  const mix = (over: number, below: number) =>
    over * share + below * 255 * (1 - share);
  return canonicalColour({
    red: mix(top.red, under.r),
    green: mix(top.green, under.g),
    blue: mix(top.blue, under.b),
    alpha: 255,
  });
}

/**
 * The ink of a box filled with `fill`: a custom property (`--atlas-brand-<group>-<role>`) in
 * `properties` (a content root's resolved properties for `scheme`), or a custom colour in its
 * canonical `#rrggbb(aa)` form, laid on `ground` (a CSS colour) when half-transparent. When a colour cannot be
 * measured (a `color-mix`, a missing value) the inverse ink is used: the theme's fills are its
 * strong colours, which the inverse ink is made for.
 */
export function fillInk(
  fill: string,
  properties: Readonly<Record<string, string>>,
  scheme: Scheme,
  ground?: string,
): FillInk {
  const surface = fill.startsWith("#")
    ? laidOn(fill, ground)
    : resolveColourValue(properties[fill], properties, scheme);
  const of = (ink: FillInk) => {
    const colour = resolveColourValue(
      properties[FILL_INK_PROPERTY[ink]],
      properties,
      scheme,
    );
    return surface && colour ? contrastRatio(colour, surface) : null;
  };
  const inverse = of("ink-inverse");
  const strong = of("ink-strong");
  if (inverse === null && strong === null) return "ink-inverse";
  if (inverse === null) return "ink-strong";
  if (strong === null) return "ink-inverse";
  return strong > inverse ? "ink-strong" : "ink-inverse";
}
