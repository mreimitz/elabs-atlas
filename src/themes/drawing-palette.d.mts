/** Types of drawing-palette.mjs (DG-358). */
import type { ContentThemeInput } from "./content-root.mjs";

/** The seven backup colours of a drawing file, each `#RRGGBB`. */
export type DrawingPalette = Readonly<
  Record<
    "ink" | "ink-faint" | "paper" | "wash" | "shade" | "accent" | "accent-2",
    string
  >
>;

/** DG-471: the three line tones of a line figure as backup colours, each `#RRGGBB`. */
export type DrawingLinePalette = Readonly<
  Record<"ink-edge" | "ink-mid" | "ink-mark", string>
>;

export interface DrawingPaletteOptions {
  /** Any theme `illustrationRoles` reads; absent, the pack's content theme. */
  theme?: ContentThemeInput | null;
  scheme?: "light" | "dark";
  /** The drawing's theme profile; the brand profile reads only the base tokens. */
  profile?: string;
}

/** A colour as `#RRGGBB`, or null when it is not one opaque colour. */
export function hexColour(text: unknown): string | null;
export function drawingPalette(options?: DrawingPaletteOptions): DrawingPalette;
export function drawingLinePalette(
  options?: DrawingPaletteOptions,
): DrawingLinePalette;
/** DG-471: `drawingPalette`, plus the line tones under the line profile `atlas-line/1`. */
export function drawingFilePalette(
  options?: DrawingPaletteOptions,
): DrawingPalette & Partial<DrawingLinePalette>;
export function drawingPalettes(
  options?: Omit<DrawingPaletteOptions, "scheme">,
): Readonly<{ light: DrawingPalette; dark: DrawingPalette }>;
/** `svgText` with each role token's backup colour set to `palette`'s; nothing else changes. */
export function repaintDrawingFallbacks(
  svgText: string,
  palette: DrawingPalette & Partial<DrawingLinePalette>,
): string;
