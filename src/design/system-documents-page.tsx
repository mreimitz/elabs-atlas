/**
 * DG-606 (phase A, part b): the design system's Documents page (`#m/design/<system>/documents`).
 * Each document design of the system shows its pages as the design draws them and the parts it
 * places (logo, art, text) with the page they sit on. The theme's colours are not repeated here:
 * they live on the Colours page, and the pages are drawn under the system's theme through
 * `variables`. Editing opens the existing document-design editor through `onEdit`. DG-623: "List
 * uses" beside it names up to five readable documents drawn with the design (`UsesList`).
 */
import type { CSSProperties } from "react";
import {
  Badge,
  Card,
  EmptyState,
  IconButton,
  Text,
} from "@elabs-ai/components-ui";
import { Eye, Pencil } from "lucide-react";
import { DocumentPage } from "./document-look";
import { UsesList } from "./uses-list";
import {
  documentUsage,
  familyLine,
  lookOfDesign,
  partWhere,
  type DocumentDesignPart,
  type DocumentsPart,
} from "./system-documents-diagrams-model";
import { countsText, useSystemCounts } from "./system-counts";

export function SystemDocumentsPage({
  documents,
  variables = {},
  defaultDesigns,
  editable = false,
  onEdit,
}: {
  documents: DocumentsPart;
  /** The names of the designs that are the default of their kind (the former list's badge). */
  defaultDesigns?: ReadonlySet<string>;
  /** The system's theme as CSS variables (`themeVariables`), so the pages draw under it. */
  variables?: Record<string, string>;
  /**
   * Whether the viewer may change document designs here (`documentsEditable`, the More menu's
   * rule): the button reads Edit; otherwise Open, which opens the editor read only.
   */
  editable?: boolean;
  /** Open the design in the document-design editor (read only for a reader); absent: no link. */
  onEdit?: (design: DocumentDesignPart) => void;
}) {
  if (documents.designs.length === 0)
    return (
      <div className="p-4 md:p-6" data-surface="system-documents">
        <EmptyState
          title="No document designs"
          description="This system has no document designs yet."
        />
      </div>
    );
  return (
    <div
      className="flex flex-col gap-4 p-4 md:p-6"
      data-surface="system-documents"
    >
      {documents.designs.map((design) => (
        <DocumentDesignBlock
          key={design.documentId}
          design={design}
          variables={variables}
          isDefault={defaultDesigns?.has(design.name) ?? false}
          editable={editable}
          onEdit={onEdit}
        />
      ))}
    </div>
  );
}

function DocumentDesignBlock({
  design,
  variables,
  isDefault,
  editable,
  onEdit,
}: {
  design: DocumentDesignPart;
  variables: Record<string, string>;
  isDefault: boolean;
  editable: boolean;
  onEdit: ((design: DocumentDesignPart) => void) | undefined;
}) {
  const look = lookOfDesign(design);
  const counts = useSystemCounts();
  const usage = documentUsage(design) ?? countsText(counts);
  const listed =
    (design.usage.documents ?? 0) > 0 && design.usage.assets.length > 0;
  return (
    <Card className="gap-4 p-4" data-document-design={design.name}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="text-subtitle">{design.label}</h2>
            {isDefault ? (
              <Badge variant="secondary" data-default-badge={design.name}>
                Default
              </Badge>
            ) : null}
          </div>
          <Text className="text-caption text-muted-foreground">
            {[
              familyLine(design.family),
              design.contents ? "Contents page on" : "No contents page",
              usage,
            ]
              .filter(Boolean)
              .join(" · ")}
          </Text>
        </div>
        <div className="flex shrink-0 gap-1">
          {listed ? (
            <UsesList
              heading={`Documents using ${design.label}`}
              count={design.usage.documents ?? 0}
              uses={design.usage.assets}
              mark={design.name}
              align="end"
            />
          ) : null}
          {onEdit ? (
            // A reader opens the editor read only, as the former list's cards did.
            <IconButton
              label={`${editable ? "Edit" : "Open"} ${design.label}`}
              icon={editable ? <Pencil /> : <Eye />}
              variant="ghost"
              size="icon-sm"
              data-document-design-edit={design.name}
              data-open={`document-${design.name}`}
              onClick={() => onEdit(design)}
            />
          ) : null}
        </div>
      </div>
      <ul
        className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4"
        style={variables as CSSProperties}
        data-document-pages=""
      >
        {design.pages.map((page) => (
          <li key={page.kind} className="flex flex-col gap-1">
            <DocumentPage
              look={look}
              page={page.kind}
              sample
              className="w-full rounded-xs border border-border shadow-sm"
            />
            <span className="text-caption text-muted-foreground">
              {page.label}
            </span>
          </li>
        ))}
      </ul>
      {design.parts.length > 0 ? (
        <ul className="divide-y divide-border" data-document-parts="">
          {design.parts.map((part) => (
            <li key={part.id} className="flex flex-col gap-0.5 py-2">
              <span className="text-body">
                {part.label}
                {part.piece && part.content === "art" ? ` · ${part.piece}` : ""}
              </span>
              <span className="text-caption text-muted-foreground">
                {partWhere(part)}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <Text className="text-caption text-muted-foreground">
          This design places no logo, artwork or text of its own.
        </Text>
      )}
    </Card>
  );
}
