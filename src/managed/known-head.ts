import { useEffect, useState } from "react";

/**
 * The last known document and head revision: the page's references are null while a new
 * revision's answer loads (every autosave), and the map keeps its provider and pictures through
 * that. Only a different document's references change it.
 */
export function useKnownHead(
  references: { documentId: string; revisionId: string } | null | undefined,
): { documentId: string; revisionId: string } | null {
  const [known, setKnown] = useState<{
    documentId: string;
    revisionId: string;
  } | null>(null);
  const documentId = references?.documentId;
  const revisionId = references?.revisionId;
  useEffect(() => {
    if (documentId && revisionId) setKnown({ documentId, revisionId });
  }, [documentId, revisionId]);
  return known;
}
