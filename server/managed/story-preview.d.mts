/** Types of story-preview.mjs: the template preview builder (DG-222 hardened check 7). */
import type { PresentationDiagnostic } from "./story-compile.mjs";
import type { RenderSlideOptions } from "./story-render.mjs";
import type { TemplateManifest } from "./story-template.mjs";

/** The image reference the sample content uses; the caller's `resolve` maps it to a URL. */
export const PREVIEW_IMAGE: string;
/** A neutral stand-in picture (a data: URL) a caller's `resolve` may return for `PREVIEW_IMAGE`. */
export const PREVIEW_IMAGE_URL: string;

export interface PreviewSlide {
  id: string;
  kind: "layout" | "primitive";
  layout: string;
  surface: string;
  primitive?: string;
}

export interface PreviewOptions extends RenderSlideOptions {
  /** The catalog icons available, `{ [set]: [name, …] }`; adds icons to the samples. */
  icons?: Record<string, string[]>;
}

export interface Preview {
  source: string;
  contract: Record<string, unknown> | null;
  diagnostics: PresentationDiagnostic[];
  slides: (PreviewSlide & { html: string })[];
}

/** Deterministic neutral words filling about `share` of `max` characters (at least one word). */
export function sampleText(max: number, seed?: number, share?: number): string;
/** The compiler contract the preview uses (derived from the manifest, icons added). */
export function previewContract(
  manifest: TemplateManifest,
  options?: { icons?: Record<string, string[]> },
): Record<string, unknown> | null;
/** The surfaces on which primitives can be shown: those of layouts with a primitives region. */
export function primitiveSurfaces(manifest: TemplateManifest): string[];
/** The generated preview presentation source and the description of each slide. */
export function previewSource(
  manifest: TemplateManifest,
  options?: { icons?: Record<string, string[]> },
): { source: string; slides: PreviewSlide[] };
/** The source compiled with the derived contract and every slide rendered. */
export function buildPreview(
  manifest: TemplateManifest,
  options?: PreviewOptions,
): Preview;
/** The preview as one self-contained static HTML page. */
export function previewDocument(
  manifest: TemplateManifest,
  options?: PreviewOptions,
): { preview: Preview; html: string };
/** The size of the page `previewDocument` draws for `count` slides, in canvas px. */
export function previewPageSize(
  manifest: TemplateManifest,
  count: number,
): { width: number; height: number };
