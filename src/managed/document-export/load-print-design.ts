import type { EffectiveTheme } from "../../spec/theme-resolution.mjs";
import { contentThemeRoot } from "../../themes/content-root.mjs";
import { designPlacementsOf } from "../../catalog/design-overrides";
import { resolvedDocumentDesign, type DocumentDesign } from "./designs";
import {
  loadDesignTheme,
  loadDocumentDesign,
  coverLogoOf,
  DEFAULT_COVER_LOGO,
  zonePlacements,
  type ApprovalSource,
  type DocumentDesignReader,
  type PublishedDocumentDesign,
} from "./designs/zones";
import { documentThemeArtSources } from "./theme-art-sources";

/**
 * The design a print draws with, from what was read of it: the published design (null: the
 * release's own of that name) and its theme. DG-552: a proposed design takes the same path.
 */
export function printDesignOf(
  name: string,
  design: Pick<PublishedDocumentDesign, "manifest" | "logo"> | null,
  theme: EffectiveTheme | null,
): DocumentDesign {
  const chosen = resolvedDocumentDesign(name, design?.manifest ?? null);
  return {
    ...chosen,
    ...(theme
      ? {
          theme,
          variables: {
            ...chosen.variables,
            ...contentThemeRoot("light", theme).style,
          },
          artSources: documentThemeArtSources(theme),
        }
      : {}),
    logo: design
      ? coverLogoOf(design.logo, theme?.logos ?? null)
      : DEFAULT_COVER_LOGO,
    placements: designPlacementsOf(
      name,
      chosen.placements,
      design ? zonePlacements(design.manifest.zones, theme?.logos) : null,
    ),
  };
}

/**
 * Preserve the built-in print fallback, but never silently replace a custom design. DG-326:
 * `approval` names where the document's approval record is read (`loadDocumentDesign`).
 */
export async function loadPrintDesign(
  client: DocumentDesignReader,
  name: string,
  frontMatter: Record<string, unknown> | null,
  approval: ApprovalSource | null = null,
): Promise<DocumentDesign> {
  const legacy = name === "plain" || name === "whitepaper";
  let published: Awaited<ReturnType<typeof loadDocumentDesign>> = null;
  try {
    published = await loadDocumentDesign(client, name, frontMatter, approval);
  } catch (cause) {
    if (!legacy)
      throw new Error(`The document design “${name}” could not be loaded.`, {
        cause,
      });
  }
  if (!published && !legacy)
    throw new Error(
      `The document design “${name}” has no readable published version.`,
    );
  let theme: Awaited<ReturnType<typeof loadDesignTheme>> = null;
  if (published) {
    try {
      theme = await loadDesignTheme(client, published);
    } catch (cause) {
      if (!legacy)
        throw new Error(
          `The theme for document design “${name}” could not be loaded.`,
          { cause },
        );
    }
  }
  return printDesignOf(name, published, theme);
}
