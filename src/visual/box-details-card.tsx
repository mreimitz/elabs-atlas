/** DG-114: a single-member box's card is its node's card. Lazy: it imports the diagram store. */
import { useId } from "react";
import { createPortal } from "react-dom";
import { HoverCardContent } from "@elabs-ai/components-ui";
import { useCatalogEntry } from "../catalog/catalog-service";
import { useDiagram } from "../state/diagram-store";
import { CardBody } from "../interaction/details-card";
import { detailsCardClass } from "../interaction/details-card-body";
import {
  catalogNameOfNode,
  resolveNodeDetails,
} from "../interaction/node-details";

export default function BoxDetailsCard({ memberId }: { memberId: string }) {
  const titleId = useId();
  const node = useDiagram((s) =>
    s.drawn.graph?.nodes.find((candidate) => candidate.id === memberId),
  );
  const entry = useCatalogEntry(catalogNameOfNode(node));
  const iconEntry = useCatalogEntry(entry?.part ? entry.icon : undefined);
  const details = node ? resolveNodeDetails(node, entry, iconEntry) : undefined;
  if (!details) return null;
  // HoverCardContent does not portal itself; the card stays interactive (no pointer-events-none).
  return createPortal(
    <HoverCardContent
      side="right"
      align="start"
      collisionPadding={8}
      data-slot="details-card"
      data-diagram-export="exclude"
      aria-labelledby={titleId}
      className={detailsCardClass(details)}
    >
      <CardBody details={details} titleId={titleId} largePreview />
    </HoverCardContent>,
    document.body,
  );
}
