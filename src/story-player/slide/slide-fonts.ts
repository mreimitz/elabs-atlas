/**
 * DG-223a, milestone 5: slide fonts are self-hosted. The template names its family
 * (`manifest.fonts.family`); the player never links a font service. The families Atlas ships are
 * registered by the published token stylesheet and the opt-in Inter v3 compatibility face
 * (both imported through `src/index.css`): variable woff2 files served from Atlas's origin.
 * A template naming any other family falls back to the stack's `sans-serif` and is
 * reported by `slideFontIsSelfHosted`.
 *
 * This module must not import that stylesheet itself. A second copy loads after `src/index.css`,
 * and its `:root` fallback block has the specificity of the pack's `[data-theme]` selector, so it would
 * take every token back to the fallback in both schemes
 * (scripts/tests/token-stylesheet-once.test.mjs).
 *
 * `@font-face` rules of the document apply inside the stage's shadow root, so one registration
 * serves every slide on the page.
 */
import type { TemplateManifest } from "../../../server/managed/story-template.mjs";

/** The families Atlas serves itself: the token face and opt-in source-compatible Inter v3. */
export const SELF_HOSTED_FONT_FAMILIES: readonly string[] = [
  "Inter",
  "Inter v3",
];

/** The template's font family, or null when it names none. */
export function slideFontFamily(
  manifest: TemplateManifest | null | undefined,
): string | null {
  const family = (manifest as { fonts?: { family?: unknown } } | null)?.fonts
    ?.family;
  return typeof family === "string" && family.trim() ? family.trim() : null;
}

/** Whether the template's family is one Atlas serves itself (no family: the fallback stack). */
export function slideFontIsSelfHosted(
  manifest: TemplateManifest | null | undefined,
): boolean {
  const family = slideFontFamily(manifest);
  return family === null || SELF_HOSTED_FONT_FAMILIES.includes(family);
}
