/** Types of story-icons.mjs: icon inlining for stories (DG-222). */
import type { TemplateManifest } from "./story-template.mjs";

export interface InlinedIcon {
  /** Safe SVG markup coloured by `--pr-icon-base` and `--pr-icon-accent`; null when unusable. */
  svg: string | null;
  /** How many paint values were mapped to each icon role. */
  replaced: { base: number; accent: number };
  diagnostics: string[];
}

/** A short or long hex colour in any case, as lower-case long form; null otherwise. */
export function normaliseHex(value: unknown): string | null;
export function inlineIcon(
  svg: string,
  manifest: TemplateManifest,
  setId: string,
): InlinedIcon;
