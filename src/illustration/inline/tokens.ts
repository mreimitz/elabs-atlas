/**
 * RS-15 / DG-170, DG-324: the seven illustration tokens as CSS custom properties, set on the
 * drawing's own root so they never leak to the page. On screen they are the `illustration` roles
 * of the drawing's theme for the page's scheme, so a light/dark switch recolours the drawing with
 * the page; no theme means the corporate theme (`src/themes/content-root.mjs`), the
 * owner-approved palette of 2026-10-18. In print they come from the document design's palette
 * (`print-tokens.ts`), and an `atlas-brand/1` asset keeps its profile's palette; in both, a role
 * where the theme departs from the corporate theme wins.
 */
import type { CSSProperties } from "react";
import { BRAND_PROFILE, brandScreenTokens } from "../authoring/profiles-v1.mjs";
import { drawingPalette } from "../../themes/drawing-palette.mjs";
import {
  illustrationDelta,
  illustrationRoles,
  type ContentThemeInput,
} from "../../themes/content-root.mjs";
import { printTokens } from "./print-tokens";
import {
  ILLUSTRATION_TOKEN_NAMES,
  type IllustrationTokenName,
} from "./sanitise";

export type IllustrationTokens = Record<IllustrationTokenName, string>;

/** The accent choices `::image{accent=}` allows. */
export const ACCENT_CHOICES = ["green", "teal", "navy"] as const;
export type AccentChoice = (typeof ACCENT_CHOICES)[number];

const NAVY = "var(--atlas-brand-navy, var(--atlas-brand-diagram-ground))";

const BARE_VARIABLE = /^var\((--[a-z0-9-]+)\)$/;

/** The seven token values for the screen, for a light or a dark theme. */
export function resolveIllustrationTokens(
  dark: boolean,
  profile?: string,
  theme?: ContentThemeInput | null,
): IllustrationTokens {
  const scheme = dark ? "dark" : "light";
  if (profile === BRAND_PROFILE)
    return { ...brandScreenTokens(dark), ...illustrationDelta(scheme, theme) };
  const roles = illustrationRoles(scheme, theme);
  // DG-358: the colour behind a variable is the theme's own, as its files carry it.
  const backup = drawingPalette({ theme, scheme });
  const tokens = {} as IllustrationTokens;
  for (const name of ILLUSTRATION_TOKEN_NAMES) {
    // A role that names an application variable keeps the standard's colour behind it.
    const variable = roles[name].match(BARE_VARIABLE)?.[1];
    tokens[name] = variable ? `var(${variable}, ${backup[name]})` : roles[name];
  }
  return tokens;
}

/** The seven token values for a printed document design (`plain`, `whitepaper`, ...). */
export function resolvePrintTokens(
  designId: string,
  profile?: string,
  theme?: ContentThemeInput | null,
): IllustrationTokens {
  const palette =
    profile === BRAND_PROFILE
      ? drawingPalette({ profile: BRAND_PROFILE })
      : printTokens(designId);
  const delta = illustrationDelta("light", theme);
  return Object.keys(delta).length ? { ...palette, ...delta } : palette;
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
  for (const name of ILLUSTRATION_TOKEN_NAMES) out[`--${name}`] = tokens[name];
  const override = accentOverride(accent, tokens);
  if (override) out["--accent"] = override;
  return out as CSSProperties;
}
