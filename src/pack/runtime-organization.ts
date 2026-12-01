/**
 * DG-401 slice C2: the organization's names in effect, read once from the page. The hosted
 * server writes them into the entry page as two meta tags (server/managed/organization-meta.mjs):
 * the environment's names, else the ones the setup wizard stored, else the pack's. Without the
 * tags (the published view, a test, a page from an older server) the pack's names stand.
 */

/** The meta tag names; server/managed/organization-meta.mjs writes the same two. */
export const ORGANIZATION_META = {
  name: "atlas-organization",
  shortName: "atlas-organization-short",
} as const;

export interface OrganizationNames {
  readonly name: string;
  readonly shortName: string;
}

/** The part of `document` this reads, so a test can pass its own. */
export interface MetaSource {
  querySelector(
    selector: string,
  ): { getAttribute(name: string): string | null } | null;
}

/** The names in the page's meta tags, each falling back to `fallback`'s. */
export function organizationFromPage(
  page: MetaSource | null | undefined,
  fallback: OrganizationNames,
): OrganizationNames {
  const read = (meta: string, otherwise: string): string => {
    const value = page
      ?.querySelector(`meta[name="${meta}"]`)
      ?.getAttribute("content")
      ?.trim();
    return value ? value : otherwise;
  };
  return {
    name: read(ORGANIZATION_META.name, fallback.name),
    shortName: read(ORGANIZATION_META.shortName, fallback.shortName),
  };
}
