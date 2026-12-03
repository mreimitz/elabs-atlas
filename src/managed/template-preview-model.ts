/**
 * DG-222 hardened check 7: what the template asset's preview shows, from the manifest text the
 * page holds (the head for its author, the publication for a reader) and nothing else. The
 * shared parser validates the text (`parseTemplate`); the shared preview builder generates the
 * sample deck, compiles it with the derived contract and renders every slide with the static
 * renderer into one static page (`previewDocument`, the generated stylesheet stack inline, no
 * script). Artwork resolves through the design catalog (`design/<slug>` to its release file,
 * `artUrl`), the sample icons come from the catalog's icon inventory of the template's own icon
 * sets, and the sample picture is the builder's neutral stand-in. Pure and React-free.
 */
import iconIndex from "../icons/icon-index";
import { BASE_LINE_ICON_SET } from "../../server/catalog-hierarchy.mjs";
import { LUCIDE_NAMES } from "../icons/lucide-names";
import { storyArtworkUrl } from "./story-artwork";
import type { ContentThemeInput } from "../themes/content-root.mjs";
import {
  PREVIEW_IMAGE,
  PREVIEW_IMAGE_URL,
  previewDocument,
  previewPageSize,
} from "../../server/managed/story-preview.mjs";
import {
  parseTemplate,
  type TemplateDiagnostic,
  type TemplateManifest,
} from "../../server/managed/story-template.mjs";

/** The preview's strings, in one place (`conventions/i18n-strings`). */
export const TEMPLATE_PREVIEW_LABELS = {
  region: "Template preview",
  frame: "Every layout and primitive of this template",
  loading: "Drawing the template preview…",
  invalid: "This template cannot be previewed",
  invalidDetail: "Fix the problems in its source first.",
} as const;

type IconIndex = Record<string, { path: string; pack: string }>;
const ICONS = iconIndex as IconIndex;

/**
 * The catalog's icons of the template's own icon sets, `{ [set]: [name, …] }`, names sorted; the
 * base line icon set lists its bundled glyphs.
 */
export function templateIconInventory(
  manifest: TemplateManifest,
  index: IconIndex = ICONS,
): Record<string, string[]> {
  const sets = Object.keys(
    ((manifest.icons as { sets?: Record<string, unknown> } | undefined)?.sets ??
      {}) as Record<string, unknown>,
  );
  const inventory: Record<string, string[]> = {};
  for (const set of sets) {
    const files = Object.keys(index)
      .filter((ref) => ref.startsWith(`${set}/`) && index[ref]?.pack === set)
      .map((ref) => ref.slice(set.length + 1));
    // DG-357: the base line icons have no catalog files; their glyphs ship in the bundle.
    const names = (
      files.length || set !== BASE_LINE_ICON_SET ? files : [...LUCIDE_NAMES]
    ).sort();
    if (names.length) inventory[set] = names;
  }
  return inventory;
}

/** The icon the samples show (the preview builder takes the first one offered), or null. */
export function sampleIconRef(
  inventory: Record<string, string[]>,
): string | null {
  for (const [set, names] of Object.entries(inventory))
    if (names.length) return `${set}/${names[0]}`;
  return null;
}

/** Where the preview reads an icon's SVG text: its catalog file. */
export function iconFileUrl(
  ref: string,
  index: IconIndex = ICONS,
): string | null {
  return index[ref]?.path ?? null;
}

/**
 * The URL a reference of the preview is drawn from: a catalog design piece from its release
 * file, the sample picture from the stand-in, anything else nothing (a marked placeholder).
 */
export function templatePreviewResolve(
  ref: string,
  theme?: ContentThemeInput | null,
): string | null {
  if (ref === PREVIEW_IMAGE) return PREVIEW_IMAGE_URL;
  if (ref.startsWith("design/")) return storyArtworkUrl(ref, theme);
  return null;
}

export type TemplatePreviewPage =
  | {
      kind: "ready";
      html: string;
      width: number;
      height: number;
      slides: number;
    }
  | { kind: "invalid"; diagnostics: TemplateDiagnostic[] };

/** The manifest of `text`, or its diagnostics. */
export function templateOf(
  text: string,
):
  | { manifest: TemplateManifest; diagnostics: [] }
  | { manifest: null; diagnostics: TemplateDiagnostic[] } {
  const { manifest, diagnostics } = parseTemplate(text);
  return manifest
    ? { manifest, diagnostics: [] }
    : { manifest: null, diagnostics };
}

/**
 * The preview page of a valid manifest: the static page and its size in canvas px. `iconSvg` is
 * the SVG text of the sample icon (`sampleIconRef`), or null when it could not be read.
 */
export function templatePreviewPage(
  manifest: TemplateManifest,
  iconSvg: string | null,
  theme?: ContentThemeInput | null,
): TemplatePreviewPage {
  const icons = templateIconInventory(manifest);
  const sample = sampleIconRef(icons);
  const { preview, html } = previewDocument(manifest, {
    icons,
    icon: (ref) => (ref === sample ? iconSvg : null),
    resolve: (ref) => templatePreviewResolve(ref, theme),
    footnote:
      typeof manifest.description === "string" ? manifest.description : null,
  });
  const { width, height } = previewPageSize(manifest, preview.slides.length);
  return { kind: "ready", html, width, height, slides: preview.slides.length };
}
