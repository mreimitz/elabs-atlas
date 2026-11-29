/**
 * DG-373 (RS-33 contract 3 §2): the facts the page gives its Web masthead's trust strip, from
 * what the page already holds: the shown document (its owner as every reader sees them, the
 * shown publication and the shown text's date) and the references answer (the includes' words
 * count towards the reading time). Owner 2026-11-29: no references chip and no copy buttons;
 * Copy link and Copy Markdown are the document bar's More menu entries.
 */
import { useMemo } from "react";
import type { DocumentReferences } from "../document-embeds";
import { useShownManagedDocument } from "../document-store";
import { useIncludedWords } from "./include-words";
import type { MastheadFacts } from "./masthead";

export function useMastheadFacts(
  path: string | null | undefined,
  references: DocumentReferences | null,
  /** The shown text: its includes' words count towards the reading time. */
  text?: string | null,
): MastheadFacts | null {
  const shown = useShownManagedDocument(path ?? null);
  const includedWords = useIncludedWords(path ? text : null, references);
  return useMemo(() => {
    if (!shown || !path) return null;
    const { document, head, publication } = shown;
    const ownerName = document.owner?.displayName ?? null;
    return {
      owner: ownerName ? { id: document.ownerId, name: ownerName } : null,
      publicationNumber: publication?.number ?? null,
      includedWords,
      updatedAt: publication?.createdAt ?? head.createdAt,
    };
  }, [shown, path, includedWords]);
}
