/**
 * RS-15 / DG-170: the illustration palette for print, per document design. Print has no light/dark
 * theme: a drawing takes the design's own palette so it matches the page it sits on. No value is
 * invented: every one is an existing app theme variable (the same ones the whitepaper design maps
 * its `--wp-*` palette from, `designs/whitepaper.tsx`), and the whitepaper names its own `--wp-*`
 * variable first.
 */
import { SIDE_CSS } from "../kit/file-palette.mjs";
import { LINE_PROFILE } from "../kit/tokens.mjs";
import type { IllustrationTokens } from "./tokens";

/**
 * DG-471 (owner decision 2026-11-29, milestone 5 stop): in the plain design a line figure
 * (`atlas-line/1`) prints its accent one fixed step darker than the theme's accent: the accent
 * mixed with black in OKLab, `LINE_PRINT_ACCENT_MIX` of it, the same form as the hero's side tone
 * (`SIDE_CSS`). That keeps the accent's hue and brings the hero line to at least 4.5:1 on the
 * paper in every registered theme (a pale primary, such as the corporate lime, measured 1.36). The
 * side tone follows it, since it is computed from `--accent`. Only this print mode changes: the
 * whitepaper design, the screen and every other profile keep their colours.
 */
export const LINE_PRINT_ACCENT_MIX = 0.6;
/** The line print accent made from `accent`, the theme's resolved accent. */
export function linePrintAccent(accent: string): string {
  return `color-mix(in oklab, ${accent} ${LINE_PRINT_ACCENT_MIX * 100}%, black)`;
}
/** The line print accent of a theme that sets no illustration accent of its own. */
export const LINE_PRINT_ACCENT_CSS = linePrintAccent("var(--primary)");

/** The plain design sets no variables of its own: the app theme's. */
const PLAIN: IllustrationTokens = {
  ink: "var(--foreground)",
  "ink-faint": "var(--muted-foreground)",
  paper: "var(--background)",
  wash: "var(--surface-muted)",
  shade: "var(--border)",
  accent: "var(--primary)",
  "accent-2": "var(--chart-1)",
  // DG-471: the line tones take the screen tokens their theme roles default to.
  "ink-edge": "var(--muted-foreground)",
  "ink-mid": "var(--border-strong)",
  "ink-mark": "var(--rule-strong)",
  // The hero's side tone, computed from the accent in use (file-palette.mjs).
  "accent-side": SIDE_CSS,
};

const WHITEPAPER: IllustrationTokens = {
  ink: "var(--wp-ink, var(--foreground))",
  "ink-faint": "var(--wp-muted, var(--muted-foreground))",
  paper: "var(--background)",
  wash: "var(--surface-muted)",
  shade: "var(--border)",
  accent: "var(--wp-green, var(--primary))",
  "accent-2": "var(--wp-teal, var(--chart-1))",
  "ink-edge": "var(--wp-muted, var(--muted-foreground))",
  "ink-mid": "var(--border-strong)",
  "ink-mark": "var(--rule-strong)",
  "accent-side": SIDE_CSS,
};

/** The plain design for a line figure: its own darker accent, every other role the plain one. */
const LINE_PLAIN: IllustrationTokens = {
  ...PLAIN,
  accent: LINE_PRINT_ACCENT_CSS,
};

const BY_DESIGN: Readonly<Record<string, IllustrationTokens>> = {
  plain: PLAIN,
  whitepaper: WHITEPAPER,
};

/**
 * The print palette of a design for a drawing under `profile`; an unknown design id gets the plain
 * one. Only a line figure in the plain design differs from the design's own palette.
 */
export function printTokens(
  designId: string,
  profile?: string,
): IllustrationTokens {
  return darkensLineAccent(designId, profile)
    ? LINE_PLAIN
    : (BY_DESIGN[designId] ?? PLAIN);
}

/** Whether a drawing under `profile` in `designId` prints the line print accent. */
export function darkensLineAccent(designId: string, profile?: string): boolean {
  return profile === LINE_PROFILE && (BY_DESIGN[designId] ?? PLAIN) === PLAIN;
}
