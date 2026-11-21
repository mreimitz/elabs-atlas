/**
 * DG-373 (RS-33 contract 3 §2): the facts the page gives its Web masthead's trust strip, from
 * what the page already holds: the shown document (its owner as every reader sees them, the
 * shown publication and the shown text's date), the references answer (the resolved embeds and
 * whether each changed since approval) and the two copies (the document's link, its Markdown).
 */
import { useMemo } from "react";
import { copyDocumentLink } from "../copy-document-link";
import type { DocumentReferences } from "../document-embeds";
import { useShownManagedDocument } from "../document-store";
import { useManagedSession } from "../session";
import { copyDocumentMarkdown } from "./copy-markdown";
import { useIncludedWords } from "./include-words";
import type { MastheadFacts } from "./masthead";

export function useMastheadFacts(
  path: string | null | undefined,
  references: DocumentReferences | null,
  /** The shown text: its includes' words count towards the reading time. */
  text?: string | null,
): MastheadFacts | null {
  const shown = useShownManagedDocument(path ?? null);
  const subject = useManagedSession()?.subject;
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
      embeds:
        references?.embeds.map((embed) => ({
          state: embed.status,
          changedSinceApproval: embed.target?.changedSinceApproval === true,
        })) ?? null,
      copyLink: () => void copyDocumentLink(document),
      copyMarkdown: () =>
        copyDocumentMarkdown({
          path,
          documentId: document.id,
          name: document.title,
          // The export cover's author rule: the reader's own name when they own the document.
          ownerName:
            subject && subject.id === document.ownerId
              ? subject.displayName
              : null,
        }),
    };
  }, [shown, references, path, subject, includedWords]);
}
