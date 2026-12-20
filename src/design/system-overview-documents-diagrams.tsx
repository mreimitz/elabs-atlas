/**
 * DG-606 (phase A, part b): the design system overview's Documents and Diagrams blocks
 * (after-overview.jpg): thumbnails, counts and a link to each page. The seam step places them in
 * the overview in place of the text-only blocks of `design-system-page.tsx`.
 */
import type { CSSProperties } from "react";
import { Card, Text } from "@elabs-ai/components-ui";
import { DocumentPage } from "./document-look";
import {
  DIAGRAMS_LINK,
  diagramsSummary,
  documentsLink,
  lookOfDesign,
  type DiagramsPart,
  type DocumentsPart,
} from "./system-documents-diagrams-model";
import { SystemDiagramThumbnail } from "./system-diagram-thumbnail";

/** A block's title with its count link on the right (after-overview.jpg); shared by the blocks. */
export function BlockHeader({
  title,
  link,
}: {
  title: string;
  link: { label: string; href: string } | null;
}) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <h2 className="text-subtitle">{title}</h2>
      {link ? (
        <a
          href={link.href}
          className="focus-ring rounded-sm text-caption underline"
        >
          {link.label}
        </a>
      ) : null}
    </div>
  );
}

/** The Documents block: the first two designs' cover pages, their names, the count link. */
export function OverviewDocumentsBlock({
  systemId,
  documents,
  variables = {},
}: {
  systemId: string;
  documents: DocumentsPart;
  /** The system's theme as CSS variables so the thumbnails draw under it. */
  variables?: Record<string, string>;
}) {
  const shown = documents.designs.slice(0, 2);
  return (
    <Card className="gap-3 p-4" data-block="Documents">
      <BlockHeader
        title="Documents"
        link={
          documents.total > 0
            ? {
                label: documentsLink(documents),
                href: `#m/design/${systemId}/documents`,
              }
            : null
        }
      />
      {shown.length === 0 ? (
        <Text className="text-caption text-muted-foreground">
          No document designs in this system.
        </Text>
      ) : (
        <ul
          className="flex items-end gap-3"
          style={variables as CSSProperties}
          data-document-thumbnails=""
        >
          {shown.map((design) => (
            <li key={design.documentId} className="flex min-w-0 flex-col">
              <DocumentPage
                look={lookOfDesign(design)}
                page="cover"
                className="w-20 rounded-xs border border-border shadow-sm"
              />
            </li>
          ))}
        </ul>
      )}
      {shown.length > 0 ? (
        // One caption under the thumbnails, as the prototype's "Whitepaper · Plain".
        <Text
          className="truncate text-caption text-muted-foreground"
          data-document-labels=""
        >
          {shown.map((design) => design.label).join(" · ")}
        </Text>
      ) : null}
    </Card>
  );
}

/** The Diagrams block: a small sample of the look, its counts and the page link. */
export function OverviewDiagramsBlock({
  systemId,
  diagrams,
}: {
  systemId: string;
  diagrams: DiagramsPart;
}) {
  return (
    <Card className="gap-3 p-4" data-block="Diagrams">
      <BlockHeader
        title="Diagrams"
        link={{ label: DIAGRAMS_LINK, href: `#m/design/${systemId}/diagrams` }}
      />
      <SystemDiagramThumbnail diagrams={diagrams} />
      <Text className="text-caption text-muted-foreground">
        {diagramsSummary(diagrams)}
      </Text>
    </Card>
  );
}
