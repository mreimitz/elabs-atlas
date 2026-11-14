/**
 * DG-285: the hosted parts of a referenced diagram's popup, read as the link layer reads a
 * document (DG-283, `links/atlas-target`): where the diagram's document lives, and its title.
 * Neither is said when the reader cannot read that document. The published page has no hosted
 * documents and swaps this module for `viewer/adapters/reference-hosted.ts`, which says neither,
 * so the offline page never carries the link layer or the hosted client.
 */
import { Text } from "@elabs-ai/components-ui";
import { Folder } from "lucide-react";
import { useDocumentBrief, useDocumentFolder } from "../links/atlas-target";
import { REFERENCE_LABELS } from "../interaction/reference-labels";

/** Where the referenced diagram lives: its hosted folder, once read. */
export function ReferenceScope({ documentId }: { documentId: string }) {
  const folder = useDocumentFolder(documentId);
  if (!folder) return null;
  return (
    <Text
      variant="meta"
      tone="muted"
      as="span"
      data-slot="details-card-scope"
      className="flex min-w-0 items-center gap-1"
    >
      <Folder
        aria-hidden="true"
        focusable="false"
        className="size-3 shrink-0"
      />
      <span className="truncate" translate="no">
        {REFERENCE_LABELS.scope(folder)}
      </span>
    </Text>
  );
}

/**
 * The title of the referenced diagram's own document: `undefined` while it is read or when
 * there is none (`null`), `null` when it cannot be read.
 */
export function useReferenceTitle(
  documentId: string | null,
): string | null | undefined {
  const brief = useDocumentBrief(documentId);
  return brief === undefined ? undefined : (brief?.title ?? null);
}
