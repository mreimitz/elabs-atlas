/**
 * DG-138 step 7: `::element{ref node}` (and its `:::element` override), the element's card as the
 * diagram page shows it: the shared detail card body (`details-card-body.tsx`), from the part's
 * own compiled diagram (`part-content.ts`; a dot-qualified id names an element inside a
 * component, as on the canvas) and the catalog entry it names (`catalogService`, as the page's
 * card reads it). An override's body is shown in place of the description. "Open in Atlas" opens
 * the diagram (the hosted route has no way to select an element). Until the part is read the
 * status placeholder stands in place; an id the diagram does not have, an element without a
 * card, or a part that cannot be read keep it with a short note.
 *
 * DG-177: the reference's own title and description stand above the card and its `caption`
 * below it (`reference-text.tsx`).
 */
import { Text } from "@elabs-ai/components-ui";
import { useId, useRef, type ReactNode } from "react";
import { DetailsCardBody } from "../../interaction/details-card-body";
import {
  catalogNameOfNode,
  resolveNodeDetails,
} from "../../interaction/node-details";
import { toHash } from "../../routes/use-hash";
import { DocumentSectionLink } from "../document-section-link";
import { embedDataProps, type EmbedEntry } from "../document-embeds";
import { useCatalogServiceEntry } from "./catalog-card";
import { PartFooter } from "./documentation-part";
import {
  EmbedPlaceholder,
  NotedPlaceholder,
  embedLabel,
} from "./embed-placeholder";
import { usePartContent } from "./part-content";
import { useFigureDisplay } from "./figure-display";
import { ReferenceFooter, ReferenceHeading } from "./reference-text";

export const ELEMENT_CARD_LABELS = {
  notInDiagram: "This element is not in the diagram.",
  noCard: "This element has no card.",
  couldNotRead: "This element could not be shown here.",
} as const;

export function ElementCard({
  entry,
  description,
}: {
  entry: EmbedEntry;
  /** An override's body, drawn in place of the element's description. */
  description?: ReactNode;
}) {
  const target = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const state = usePartContent(entry.part ?? null, target);
  // DG-141: for a customer, the element as the customer's figure has it (an internal one: none).
  const display = useFigureDisplay();
  const customer = display.audience === "customer";
  // DG-141: on paper, nothing that only works on screen: no reader, catalog or section link,
  // and the whole description (no "More").
  const paper = display.paper === true;
  const id = entry.attributes?.node;
  const node =
    state.status === "ready" && id
      ? customer
        ? state.content.customerElement?.(id)
        : state.content.element(id)
      : undefined;
  const catalogEntry = useCatalogServiceEntry(catalogNameOfNode(node));
  const iconEntry = useCatalogServiceEntry(
    catalogEntry?.part ? catalogEntry.icon : undefined,
  );
  const details = node
    ? resolveNodeDetails(node, catalogEntry, iconEntry)
    : undefined;
  // A customer is not told that an element was left out: the card draws nothing.
  if (customer && state.status === "ready" && !details) return null;
  // Until the part is read, exactly the placeholder (observed through its own element).
  return details ? (
    // The same named group as the placeholder it replaces.
    <div
      ref={target}
      role="group"
      aria-label={embedLabel(entry)}
      data-slot="document-embed"
      data-state={entry.state}
      {...embedDataProps(entry)}
      data-card="element"
      className="flex w-full max-w-md min-w-0 flex-col gap-2"
    >
      <ReferenceHeading
        title={entry.attributes?.title}
        description={entry.attributes?.description}
      />
      <div className="flex min-w-0 flex-col gap-3 rounded-md border border-border px-4 py-3">
        <DetailsCardBody
          details={paper ? { ...details, documentation: undefined } : details}
          titleId={titleId}
          descriptionOverride={
            description ??
            (paper && details.description ? (
              <Text className="break-words whitespace-pre-line">
                {details.description}
              </Text>
            ) : undefined)
          }
          documentationTarget={
            !paper && details.catalog
              ? {
                  kind: "catalog",
                  id: `catalog/${details.catalog.vendor}/${details.catalog.entry}`,
                }
              : undefined
          }
          catalogHref={
            !paper && details.catalog
              ? toHash({ kind: "catalog", ...details.catalog })
              : undefined
          }
          diagramLink={<PartFooter entry={entry} />}
          docsSection={
            !paper && details.docsSection ? (
              <DocumentSectionLink link={details.docsSection} />
            ) : undefined
          }
        />
      </div>
      <ReferenceFooter>{entry.attributes?.caption || null}</ReferenceFooter>
    </div>
  ) : state.status === "failed" ? (
    <NotedPlaceholder entry={entry} note={ELEMENT_CARD_LABELS.couldNotRead} />
  ) : state.status === "ready" ? (
    <NotedPlaceholder
      entry={entry}
      note={
        node ? ELEMENT_CARD_LABELS.noCard : ELEMENT_CARD_LABELS.notInDiagram
      }
    />
  ) : (
    <EmbedPlaceholder entry={entry} ref={target} />
  );
}
