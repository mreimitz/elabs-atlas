import { contentThemeRoot } from "../../themes/content-root.mjs";
import { designPlacementsOf } from "../../catalog/design-overrides";
import { resolvedDocumentDesign, type DocumentDesign } from "./designs";
import {
  loadDesignTheme,
  loadDocumentDesign,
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
  let published: Awaited<ReturnType<typeof loadDocumentDesign>> = null;
  try {
    published = await loadDocumentDesign(client, name, frontMatter);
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
