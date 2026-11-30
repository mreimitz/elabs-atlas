/**
 * RS-15 / DG-170, DG-324, DG-471: the ten illustration tokens as CSS custom properties, set on the
 * drawing's own root so they never leak to the page. On screen they are the `illustration` roles
 * of the drawing's theme for the page's scheme, so a light/dark switch recolours the drawing with
 * the page; no theme means the corporate theme (`src/themes/content-root.mjs`), the
 * owner-approved palette of 2026-10-18. In print they come from the document design's palette
 * (`print-tokens.ts`), and an `atlas-brand/1` asset keeps its profile's palette; in both, a role
 * where the theme departs from the corporate theme wins.
 */
import type { CSSProperties } from "react";
import { BRAND_PROFILE, brandScreenTokens } from "../authoring/profiles-v1.mjs";
import { SIDE_CSS, THEMES } from "../kit/file-palette.mjs";
import { LINE_PROFILE, LINE_TONES } from "../kit/tokens.mjs";
import {
  drawingLinePalette,
  drawingPalette,
} from "../../themes/drawing-palette.mjs";
import {
  illustrationDelta,
  illustrationRoles,
  type ContentThemeInput,
} from "../../themes/content-root.mjs";
import { contrastRatio } from "../../spec/colour-contrast.mjs";
import {
  darkensLineAccent,
  linePrintAccent,
  printTokens,
} from "./print-tokens";
import {
  ILLUSTRATION_TOKEN_NAMES,
  type IllustrationTokenName,
  type SvgElement,
} from "./sanitise";

export type IllustrationTokens = Record<IllustrationTokenName, string>;

/** The accent choices `::image{accent=}` allows. */
export const ACCENT_CHOICES = ["green", "teal", "navy"] as const;
export type AccentChoice = (typeof ACCENT_CHOICES)[number];

const NAVY = "var(--atlas-brand-navy, var(--atlas-brand-diagram-ground))";

const BARE_VARIABLE = /^var\((--[a-z0-9-]+)\)$/;

/** The eleven token values for the screen, for a light or a dark theme. */
export function resolveIllustrationTokens(
  dark: boolean,
  profile?: string,
  theme?: ContentThemeInput | null,
): IllustrationTokens {
  const scheme = dark ? "dark" : "light";
  if (profile === BRAND_PROFILE)
    return {
      ...brandScreenTokens(dark),
      ...illustrationDelta(scheme, theme),
    } as IllustrationTokens;
  const roles = illustrationRoles(scheme, theme);
  // DG-358: the colour behind a variable is the theme's own, as its files carry it.
  const backup: Record<string, string> = {
    ...drawingPalette({ theme, scheme }),
    ...drawingLinePalette({ theme, scheme }),
  };
  const tokens = {} as IllustrationTokens;
  for (const name of ILLUSTRATION_TOKEN_NAMES) {
    // DG-471: the hero's side tone is no theme role: it is computed from `--accent` on the root.
    if (name === "accent-side") {
      tokens[name] = SIDE_CSS;
      continue;
    }
    // A role that names an application variable keeps the standard's colour behind it.
    const variable = roles[name].match(BARE_VARIABLE)?.[1];
    tokens[name] = variable ? `var(${variable}, ${backup[name]})` : roles[name];
  }
  return tokens;
}

/** The eleven token values for a printed document design (`plain`, `whitepaper`, ...). */
export function resolvePrintTokens(
  designId: string,
  profile?: string,
  theme?: ContentThemeInput | null,
): IllustrationTokens {
  // An `atlas-brand/1` asset keeps its profile's seven colours (it never names a line tone or the
  // hero's side tone, DG-471); every other asset takes the design's palette, whose side tone is
  // computed from the accent, and a line figure its own darker accent in the plain design. A theme
  // that sets its own illustration roles wins; see `ownLineAccent` for its accent under a line
  // figure in the plain design.
  const palette =
    profile === BRAND_PROFILE
      ? (drawingPalette({ profile: BRAND_PROFILE }) as IllustrationTokens)
      : printTokens(designId, profile);
  const delta = illustrationDelta("light", theme);
  if (!Object.keys(delta).length) return palette;
  const merged = { ...palette, ...delta };
  return delta.accent !== undefined && darkensLineAccent(designId, profile)
    ? { ...merged, accent: ownLineAccent(delta.accent) }
    : merged;
}

/**
 * The plain print paper, and the contrast a line figure's hero line needs on it (DG-471). Print
 * shares the light file palette, whose paper is white; read from there, so no colour literal
 * lives in the inline code (DG-324).
 */
const PLAIN_PRINT_PAPER: string = THEMES.light.paper;
const LINE_ACCENT_MIN_CONTRAST = 4.5;
const HEX_COLOUR = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/**
 * A theme's own illustration accent under a line figure in the plain print design (owner decision
 * 2026-11-29, milestone 5 stop: the hero line meets 4.5 against the paper): a `#hex` accent below
 * 4.5:1 on the plain print paper is made darker by `linePrintAccent`; one that already meets it
 * keeps the theme's value, so its side tone stays apart from it. A non-literal accent (a `var()`,
 * a colour function, a name) is left as it is: its contrast is not known here. A translucent
 * `#hex` (four or eight digits) is measured composited on the paper, as WCAG asks, and is darkened
 * by the same rule.
 */
export function ownLineAccent(accent: string): string {
  const own = accent.trim();
  if (!HEX_COLOUR.test(own)) return own;
  const ratio = contrastRatio(own, PLAIN_PRINT_PAPER);
  return ratio !== null && ratio < LINE_ACCENT_MIN_CONTRAST
    ? linePrintAccent(own)
    : own;
}

const LINE_TONE_VARIABLE = new RegExp(
  `var\\(--(?:${LINE_TONES.join("|")})[,)]`,
);

/**
 * The profile a sanitised drawing paints under: its root's `data-illustration-profile`
 * (`atlas-brand/1` is the only one a file carries), else `atlas-line/1` when any element paints
 * with a line tone or the hero's side tone. Those tones belong to the line profile alone (the
 * audit refuses them in any other figure, DG-471), and a line figure's file names its profile only
 * in its sidecar, so the tones are how its drawing says it. Else none.
 */
export function drawingProfile(tree: SvgElement | null): string | undefined {
  if (!tree) return undefined;
  const own = tree.attrs["data-illustration-profile"];
  if (own !== undefined) return own;
  const toned = (element: SvgElement): boolean =>
    Object.values(element.attrs).some((value) =>
      LINE_TONE_VARIABLE.test(value),
    ) ||
    element.children.some((child) => typeof child !== "string" && toned(child));
  return toned(tree) ? LINE_PROFILE : undefined;
}

/** `--accent` for an authored accent choice; null for none or an unknown word. */
export function accentOverride(
  accent: string | undefined,
  tokens: IllustrationTokens,
): string | null {
  if (accent === "green") return tokens.accent;
  if (accent === "teal") return tokens["accent-2"];
  if (accent === "navy") return NAVY;
  return null;
}

/** The inline style that carries the tokens (and the accent override) on the svg root. */
export function tokenStyle(
  tokens: IllustrationTokens,
  accent?: string,
): CSSProperties {
  const out: Record<string, string> = {};
  // A token the map leaves out (an `atlas-brand/1` asset's side tone) sets no property.
  for (const name of ILLUSTRATION_TOKEN_NAMES)
    if (tokens[name] !== undefined) out[`--${name}`] = tokens[name];
  const override = accentOverride(accent, tokens);
  if (override) out["--accent"] = override;
  return out as CSSProperties;
}
