import { contentLinks } from "../../spec/theme-resolution.mjs";
import { contentThemeRoot } from "../../themes/content-root.mjs";
import { designPlacementsOf } from "../../catalog/design-overrides";
import { resolvedDocumentDesign, type DocumentDesign } from "./designs";
import {
  loadPublishedDocumentDesign,
  loadDocumentTheme,
  coverLogoOf,
  DEFAULT_COVER_LOGO,
  zonePlacements,
  type DocumentDesignReader,
} from "./designs/zones";
import { documentThemeArtSources } from "./theme-art-sources";

/** Preserve the built-in print fallback, but never silently replace a custom design. */
export async function loadPrintDesign(
  client: DocumentDesignReader,
  name: string,
  frontMatter: Record<string, unknown> | null,
): Promise<DocumentDesign> {
  const legacy = name === "plain" || name === "whitepaper";
  const link = contentLinks("document", frontMatter).design;
  let published: Awaited<ReturnType<typeof loadPublishedDocumentDesign>> = null;
  try {
    published = await loadPublishedDocumentDesign(
      client,
      name,
      link?.name === name ? link.pin : null,
    );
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
  const chosen = resolvedDocumentDesign(name, published?.manifest ?? null);
  let theme: Awaited<ReturnType<typeof loadDocumentTheme>> = null;
  if (published) {
    try {
      theme = await loadDocumentTheme(client, published.manifest);
    } catch (cause) {
      if (!legacy)
        throw new Error(
          `The theme for document design “${name}” could not be loaded.`,
          { cause },
        );
    }
  }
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
    logo: published
      ? coverLogoOf(published.logo, theme?.logos ?? null)
      : DEFAULT_COVER_LOGO,
    placements: designPlacementsOf(
      name,
      chosen.placements,
      published ? zonePlacements(published.manifest.zones, theme?.logos) : null,
    ),
  };
}
