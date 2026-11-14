/**
 * RS-15 / DG-170: the illustration palette for print, per document design. Print has no light/dark
 * theme: a drawing takes the design's own palette so it matches the page it sits on. No value is
 * invented: every one is an existing app theme variable (the same ones the whitepaper design maps
 * its `--wp-*` palette from, `designs/whitepaper.tsx`), and the whitepaper names its own `--wp-*`
 * variable first.
 */
import type { IllustrationTokens } from "./tokens";

/** The plain design sets no variables of its own: the app theme's. */
const PLAIN: IllustrationTokens = {
  ink: "var(--foreground)",
  "ink-faint": "var(--muted-foreground)",
  paper: "var(--background)",
  wash: "var(--surface-muted)",
  shade: "var(--border)",
  accent: "var(--primary)",
  "accent-2": "var(--chart-1)",
};

const WHITEPAPER: IllustrationTokens = {
  ink: "var(--wp-ink, var(--foreground))",
  "ink-faint": "var(--wp-muted, var(--muted-foreground))",
  paper: "var(--background)",
  wash: "var(--surface-muted)",
  shade: "var(--border)",
  accent: "var(--wp-green, var(--primary))",
  "accent-2": "var(--wp-teal, var(--chart-1))",
};

const BY_DESIGN: Readonly<Record<string, IllustrationTokens>> = {
  plain: PLAIN,
  whitepaper: WHITEPAPER,
};

/** The print palette of a design; an unknown design id gets the plain one. */
export function printTokens(designId: string): IllustrationTokens {
  return BY_DESIGN[designId] ?? PLAIN;
}
