/** DG-608 (C1): the request Edit on a design system's page sends to start or reopen its draft. */
export function systemEditRequest(system: {
  id: string;
  publicationId: string | null;
  members: { kind: string; publicationId: string }[];
}): { sourcePublicationId: string } | { packageId: string } | null;
