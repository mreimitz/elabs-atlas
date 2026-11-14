/**
 * A published page has no hosted documents (DG-285): a referenced diagram's card names no
 * folder and keeps the title written in its YAML.
 */
export const ReferenceScope = () => null;
export const useReferenceTitle = (
  documentId: string | null,
): string | null | undefined => (documentId === null ? undefined : null);
