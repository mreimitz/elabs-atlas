/** Types of story-stylesheet.mjs: the layered stylesheet stack (DG-222). */
import type { TemplateManifest } from "./story-template.mjs";

export const LAYER_ORDER: readonly [
  "engine",
  "tokens",
  "base",
  "content",
  "layouts",
  "fixed",
];

export type EngineStylesheet = { css: string } | { href: string };

export function tokenCss(manifest: TemplateManifest): string;
export function baseCss(manifest: TemplateManifest): string;
export function fixedCss(manifest: TemplateManifest): string;
/**
 * Throws unless the css is balanced (no stray `}`, unterminated comment or string). Author CSS
 * must never be emitted unlayered: unlayered rules beat every layer, including `fixed`.
 */
export function assertContained(css: string, label: string): void;
/**
 * The whole stylesheet. Every css option is checked with assertContained and wrapped in its layer;
 * the builder never emits unlayered author CSS, and throws on text that could escape its layer.
 */
export function buildStylesheet(
  manifest: TemplateManifest,
  options?: {
    vocabulary?: string;
    engine?: EngineStylesheet[];
    base?: string;
    layouts?: string;
    fixed?: string;
  },
): string;
