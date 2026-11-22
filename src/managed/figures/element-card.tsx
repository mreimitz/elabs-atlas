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
 *
 * DG-374 (RS-33 contract 2 section 5): in the Web presentation (a Web block, not on paper) the
 * card is a figure: it stands in the Web figure frame (until it is read, at the reserved box of
 * the element's 4:3 ratio, with the part's title and kind), is numbered with the document's
 * figures, and carries its caption line, provenance line and draft or withdrawn badge.
 */
import { Text, cn } from "@elabs-ai/components-ui";
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { figureSizeKey } from "../document-web/figure-size-memory";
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
import { figureHref } from "./diagram-figure";
import { UpdatedMarker } from "../reader-marks-view";
import { useWebBlock } from "../document-web/web-block-context";
import { figureMarks, useFigureNumber } from "../document-web/figure-numbers";
import {
  WebFigureCaption,
  WebFigureFrame,
  WebFigurePlaceholder,
  WebFigureProvenance,
  figureKind,
  figureStatus,
  reservedBox,
  useFigureBox,
} from "./web-figure-frame";

export const ELEMENT_CARD_LABELS = {
  notInDiagram: "This element is not in the diagram.",
  noCard: "This element has no card.",
  couldNotRead: "This element could not be shown here.",
} as const;

export function ElementCard({
  entry,
  description,
  sizeRef,
}: {
  entry: EmbedEntry;
  /** An override's body, drawn in place of the element's description. */
  description?: ReactNode;
  /**
   * DG-374: the reference as the directive writes it: the key of the card's remembered size,
   * known before the references answer.
   */
  sizeRef?: string;
}) {
  const target = useRef<HTMLDivElement>(null);
  const drawnCard = useRef<HTMLDivElement>(null);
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
  // DG-374: the Web presentation's figure: numbered, framed, at its reserved box until read.
  const web = useWebBlock() !== null && !paper;
  const pending = state.status !== "ready" && state.status !== "failed";
  const number = useFigureNumber(
    target,
    web && (details || pending)
      ? {
          directive: "element",
          title: entry.attributes?.title ?? entry.target?.title ?? null,
        }
      : null,
  );
  // DG-374: the drawn card's own size is its natural size: it sets the card's size class and is
  // remembered, so the next visit reserves the card's box, not the element's default 4:3.
  const drawn = useDrawnSize(drawnCard, web && details !== undefined);
  const box = useFigureBox(target, {
    directive: "element",
    natural: details ? drawn : null,
    sizeKey: figureSizeKey({
      ref: sizeRef,
      publicationId: entry.part?.publicationId,
      revisionId: entry.part?.revisionId,
      step: id === undefined ? undefined : `element:${id}`,
      audience: display.audience,
    }),
    own: web,
    pending: !details || !drawn,
  });
  const captionId = useId();
  // A customer is not told that an element was left out: the card draws nothing.
  if (customer && state.status === "ready" && !details) return null;
  const card = (body: ReactNode) =>
    web ? (
      <figure
        data-slot="web-figure"
        {...figureMarks(
          number.label,
          entry.attributes?.caption ??
            entry.attributes?.title ??
            entry.target?.title,
        )}
        className="m-0 flex min-w-0 flex-col gap-2"
      >
        <ReferenceHeading description={entry.attributes?.description} />
        <WebFigureFrame track={box.track} status={figureStatus(entry)}>
          {body}
        </WebFigureFrame>
        <WebFigureCaption id={captionId} label={number.label}>
          {entry.attributes?.caption ??
            entry.attributes?.title ??
            entry.target?.title}
        </WebFigureCaption>
        <WebFigureProvenance
          entry={entry}
          href={figureHref(entry)}
          describedBy={captionId}
        />
      </figure>
    ) : null;
  if (web && pending)
    return (
      <div
        ref={target}
        role="group"
        aria-label={embedLabel(entry)}
        data-slot="document-embed"
        data-state={entry.state}
        {...embedDataProps(entry)}
        data-card="element"
        className="flex w-full min-w-0 flex-col gap-2"
      >
        {card(
          <WebFigurePlaceholder
            style={reservedBox(box, "element")}
            title={entry.target?.title}
            kind={figureKind(entry)}
            busy={state.status === "loading"}
          />,
        )}
      </div>
    );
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
      className={cn("flex w-full min-w-0 flex-col gap-2", !web && "max-w-md")}
    >
      {web ? null : (
        <ReferenceHeading
          title={entry.attributes?.title}
          description={entry.attributes?.description}
        />
      )}
      {(web ? card : (body: ReactNode) => body)(
        <div
          ref={web ? drawnCard : undefined}
          data-slot={web ? "web-element-card" : undefined}
          className={cn(
            "flex min-w-0 flex-col gap-3 rounded-md border border-border px-4 py-3",
            web && "w-full max-w-md bg-background",
          )}
        >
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
            diagramLink={
              web ? (
                <UpdatedMarker documentId={entry.part?.documentId} />
              ) : (
                <PartFooter entry={entry} />
              )
            }
            docsSection={
              !paper && details.docsSection ? (
                <DocumentSectionLink link={details.docsSection} />
              ) : undefined
            }
          />
        </div>,
      )}
      {web ? null : (
        <ReferenceFooter>{entry.attributes?.caption || null}</ReferenceFooter>
      )}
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

/** The drawn size of `ref`'s element while `active`, read before paint and at every resize. */
function useDrawnSize(
  ref: RefObject<HTMLElement | null>,
  active: boolean,
): { width: number; height: number } | null {
  const [size, setSize] = useState<{ width: number; height: number } | null>(
    null,
  );
  useLayoutEffect(() => {
    const element = ref.current;
    if (!active || !element) return;
    const read = () => {
      const { width, height } = element.getBoundingClientRect();
      setSize((now) =>
        width > 0 && height > 0
          ? now && now.width === width && now.height === height
            ? now
            : { width, height }
          : now,
      );
    };
    read();
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    observer?.observe(element);
    return () => observer?.disconnect();
  }, [ref, active]);
  return active ? size : null;
}
