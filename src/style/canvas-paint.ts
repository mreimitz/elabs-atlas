import type { CSSProperties } from "react";
import type { ResolvedStyle } from "./types";

/**
 * DG-416 (RS-36 A2) — the dark diagram canvas: a diagram's `style: { canvas: dark }` draws its
 * ground, region frames, text and arrows in the content theme's `diagram` roles, in every lens
 * and host (canvas, live view, published viewer, export, document and story embeds), whatever the
 * application's light or dark mode. Theme roles only, never a literal colour: a content theme's
 * root (`ContentThemeScope`) sets the roles, the pack's `theme/themes.css` is their fallback.
 */
const role = (name: string) => `var(--atlas-brand-diagram-${name})`;

/** The four roles the dark canvas paints with. */
export const DARK_CANVAS_ROLES = {
  ground: role("ground"),
  zone: role("zone"),
  line: role("muted"),
  ink: role("typography"),
} as const;

/**
 * Custom properties of a dark canvas's diagram root, for a renderer to read: its frame line
 * (`--atlas-diagram-canvas-line`, `diagram.muted`) and its ink (`--atlas-diagram-canvas-ink`,
 * `diagram.typography`). Set only on a dark canvas, so a renderer can test for them with a
 * `var(…, fallback)`.
 */
export const CANVAS_LINE = "--atlas-diagram-canvas-line";
export const CANVAS_INK = "--atlas-diagram-canvas-ink";

/**
 * DG-468: the ground of a frameless canvas (`style: { canvas: none }`): none. The canvas
 * background is transparent, so regions, tiles and nodes stand on the host's own surface (the
 * diagram page, the viewer, a document's figure frame) in the app's light and dark themes, and an
 * export has no ground colour (`io/export.ts` reads the canvas's background).
 */
export const NO_CANVAS_GROUND = "transparent";

/**
 * The scoped token overrides of a diagram root (a lens pane, a live or visual canvas, its
 * portaled chrome) under `canvas`. `undefined` (the default canvas) is `{}`: today's drawing,
 * untouched. Spread after the profile's own variables, so the dark canvas wins. DG-468: `none`
 * only clears the ground (`NO_CANVAS_GROUND`); every other colour stays the profile's or theme's.
 */
export function canvasVariables(
  canvas: ResolvedStyle["canvas"],
): CSSProperties {
  if (canvas === "none")
    return { "--canvas": NO_CANVAS_GROUND } as CSSProperties;
  if (canvas !== "dark") return {};
  const { ground, zone, line, ink } = DARK_CANVAS_ROLES;
  return {
    [CANVAS_LINE]: line,
    [CANVAS_INK]: ink,
    // The ground: the canvas background (and so the export's), the paper's dots on it.
    "--canvas": ground,
    "--canvas-grid": `color-mix(in oklab, ${line} 30%, transparent)`,
    // Zones (every fill rung) and cards on the zone fill; frames in the muted line.
    "--background": zone,
    "--card": zone,
    "--surface-muted": zone,
    "--surface-elevated": zone,
    "--muted": zone,
    "--popover": zone,
    "--flow-node": zone,
    "--flow-group": zone,
    "--border": line,
    "--border-strong": line,
    "--flow-group-border": line,
    // Titles, labels, captions and arrows in the typography role.
    "--foreground": ink,
    "--card-foreground": ink,
    "--popover-foreground": ink,
    "--muted-foreground": ink,
    "--flow-node-foreground": ink,
    "--flow-edge": ink,
    "--flow-edge-weak": ink,
    "--flow-edge-strong": ink,
    "--flow-minimap-node": line,
    "--flow-minimap-mask": `color-mix(in oklab, ${ground} 65%, transparent)`,
    color: ink,
  } as CSSProperties;
}
