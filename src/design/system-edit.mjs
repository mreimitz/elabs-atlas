/**
 * DG-608 (C1): what Edit on a design system's page asks the server for. Edit opens the person's
 * draft of the system's theme inside their draft of the theme package (DG-547), and starts both
 * first when there is none: `createDesignDraft` with the theme's current publication answers the
 * open member draft as it is, so a second Edit reopens the same draft and creates nothing. A
 * system without a theme opens its package draft. Null where there is nothing to draft: the
 * built-in system, and a system not yet published.
 *
 * @param {{ id: string, publicationId: string | null,
 *   members: { kind: string, publicationId: string }[] }} system
 * @returns {{ sourcePublicationId: string } | { packageId: string } | null}
 */
export function systemEditRequest(system) {
  if (system.id === "base" || !system.publicationId) return null;
  const theme = system.members.find(
    (member) => member.kind === "theme" && member.publicationId,
  );
  return theme
    ? { sourcePublicationId: theme.publicationId }
    : { packageId: system.id };
}
