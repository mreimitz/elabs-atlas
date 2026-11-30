import {
  CanvasPreviewContext,
  useCanvasPreview,
} from "./canvas-preview-context";
import { DetailsCardBody, detailsCardClass } from "./details-card-body";
import {
  DETAILS_CARD_MARGIN,
  DETAILS_CARD_OFFSET,
  DETAILS_CARD_WIDE_CLASS,
  DETAILS_CARD_WIDTH,
  detailsCardSide,
} from "./details-card-class";
import { DRILL_UI } from "./drill-refs";
import {
  componentDocumentPath,
  currentComponentFiles,
} from "../state/component-files";
import { documentationFromText } from "../documentation/document-text";
import {
  CAN_NAVIGATE_CATALOG,
  IS_PUBLISHED_VIEWER,
} from "../viewer/capabilities";
import { UsedInCardSection } from "../managed/used-in-card";
import { DocumentSectionLink } from "../managed/document-section-link";
import { usedInCardComponentId } from "../managed/used-in";
import { openDetails } from "../managed/details-store";
import { ReferenceScope, useReferenceTitle } from "../managed/reference-hosted";
import {
  ReferenceActions,
  ReferencePreview,
  ReferenceTechnical,
} from "./reference-card";
import { plainClick, referenceName } from "./reference-labels";
import { useDiagram } from "../state/diagram-store";
import { isManagedPath } from "../state/managed-path";
import { useId, useRef } from "react";
import type { Node } from "../compat/flow";
import {
  Button,
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@elabs-ai/components-ui";
import { useCatalogEntry } from "../catalog/catalog-service";
import { ComponentPreview } from "./component-preview";
import { openDoc } from "../shell/mode-store";
import { toHash } from "../routes/use-hash";
import {
  catalogNameOfNode,
  resolveNodeDetails,
  type NodeDetails,
} from "./node-details";
import { focusCanvasElement } from "./focus-canvas";
import {
  currentCard,
  interactionActions,
  useInteraction,
  type InteractionState,
} from "./interaction-store";

export function CardBody({
  details,
  titleId,
  resolvedIcon,
  drillHint,
  largePreview,
}: {
  details: NodeDetails;
  titleId: string;
  resolvedIcon?: boolean;
  drillHint?: boolean;
  /**
   * Hover cards show the 352 px preview; the inspector and detail aside keep the default. A
   * hover card of a referenced diagram is its popup (DG-285): scope, Expand preview, a one-line
   * purpose, Open diagram and View usages, and the reference folded into technical details.
   */
  largePreview?: boolean;
}) {
  // DG-111: the shared catalog is reachable in hosted mode too. A managed document's component
  // files are not workspace pages, so its documentation link stays local-only; "Open diagram"
  // opens the component's own hosted document where the snapshot named one (DG-110 step 5).
  const shownPath = useDiagram((s) => s.path);
  const managed = isManagedPath(shownPath);
  const previewOnly = useCanvasPreview();
  const openPath =
    details.componentPath && !previewOnly
      ? componentDocumentPath(details.componentPath, shownPath)
      : null;
  const navigable = CAN_NAVIGATE_CATALOG && !previewOnly;
  let documentation = details.documentation;
  if (details.componentPath) {
    const file = currentComponentFiles().get(details.componentPath);
    if (file && "text" in file) {
      try {
        documentation = documentationFromText(file.text);
      } catch {
        /* Invalid references retain their normal error state. */
      }
    }
  }
  // DG-143: a hosted workspace component (one whose snapshot names its own document) lists where
  // it is used. Catalog parts, local mode and embedded previews have none.
  const componentFile = details.componentPath
    ? currentComponentFiles().get(details.componentPath)
    : undefined;
  const usedInId = usedInCardComponentId({
    managed,
    previewOnly,
    file: componentFile,
  });
  // DG-285: the hosted document the reference names (the one whose uses are listed), when the
  // reader may read it.
  const sourceId = usedInId;
  const popup = Boolean(largePreview && details.componentPath);
  const sourceTitle = useReferenceTitle(popup ? sourceId : null);
  const name =
    popup && details.componentPath
      ? referenceName(details.name, details.componentPath, sourceTitle)
      : details.name;
  const openHref = openPath ? toHash({ kind: "doc", path: openPath }) : null;
  const openDiagram = () => {
    if (openPath) openDoc(openPath, { mode: "view" });
  };
  const documentationTarget = !navigable
    ? undefined
    : details.componentPath
      ? // A component's documentation is read from its own document: none in hosted Atlas yet.
        undefined
      : details.catalog
        ? {
            kind: "catalog" as const,
            id: `catalog/${details.catalog.vendor}/${details.catalog.entry}`,
          }
        : undefined;
  return (
    <DetailsCardBody
      details={{ ...details, name, documentation }}
      titleId={titleId}
      resolvedIcon={resolvedIcon}
      hint={
        drillHint && details.componentPath && !previewOnly
          ? DRILL_UI.hint
          : undefined
      }
      documentationTarget={documentationTarget}
      catalogHref={
        details.catalog && navigable
          ? toHash({ kind: "catalog", ...details.catalog })
          : undefined
      }
      preview={
        popup && details.componentPath ? (
          <ReferencePreview
            title={name}
            className="h-[22rem]"
            preview={(className) => (
              <ComponentPreview
                key={details.componentPath}
                path={details.componentPath!}
                title={name}
                className={className}
              />
            )}
          />
        ) : details.componentPath ? (
          <CanvasPreviewContext.Provider value={true}>
            <ComponentPreview
              key={details.componentPath}
              path={details.componentPath}
              title={details.name}
              className={largePreview ? "h-[22rem]" : undefined}
            />
          </CanvasPreviewContext.Provider>
        ) : undefined
      }
      usedIn={
        usedInId ? (
          <UsedInCardSection componentId={usedInId} places={popup} />
        ) : undefined
      }
      // DG-147: a hosted node's own link to a document section; the published viewer's
      // adapter draws nothing, and an embedded preview none (the body's own rule).
      docsSection={
        managed && details.docsSection ? (
          <DocumentSectionLink link={details.docsSection} />
        ) : undefined
      }
      reference={
        popup && details.componentPath
          ? {
              scope: sourceId ? (
                <ReferenceScope documentId={sourceId} />
              ) : undefined,
              actions: (
                <ReferenceActions
                  title={name}
                  href={openHref ?? undefined}
                  onOpen={openDiagram}
                  onUsages={
                    usedInId
                      ? () => {
                          openDetails(usedInId, "used-in");
                          openDiagram();
                        }
                      : undefined
                  }
                />
              ),
              // The published page names its diagrams by an alias of its own; no reference.
              technical: IS_PUBLISHED_VIEWER ? undefined : (
                <ReferenceTechnical componentPath={details.componentPath} />
              ),
            }
          : undefined
      }
      diagramLink={
        openPath && !popup ? (
          <Button asChild variant="link" size="sm" className="self-start px-0">
            <a
              href={openHref ?? undefined}
              onClick={(event) => {
                if (plainClick(event)) {
                  event.preventDefault();
                  openDiagram();
                }
              }}
            >
              Open diagram
            </a>
          </Button>
        ) : undefined
      }
    />
  );
}

function nodeRect(id: string | undefined): DOMRect {
  const element =
    id === undefined
      ? null
      : document.querySelector(
          `.react-flow__node[data-id="${CSS.escape(id)}"]`,
        );
  return element?.getBoundingClientRect() ?? new DOMRect();
}

export interface DetailsCardProps {
  /** The canvas's nodes (DiagramCanvas's state). */
  nodes: readonly Node[];
}

/**
 * A node's live details beside the node, with node overrides ahead of catalog metadata.
 * A ui `Popover`, not `HoverCard`: HoverCard opens on its trigger's pointer and focus only
 * and has no anchor part, and the card must open from the canvas's own hover (React Flow
 * `onNodeMouseEnter`) and from `?` on a focused node. The anchor is virtual — the node's
 * live box — and `updatePositionStrategy="always"` keeps the card on the node while the
 * canvas pans or zooms. Portaled out of the canvas, so the export never contains it.
 * P4: library gap — ui `HoverCard` has no anchor part and no portal; flow has no node details
 * card. docs/findings/DG-18-interactive-layer.md §1.
 */
export function DetailsCard({ nodes }: DetailsCardProps) {
  const card = useInteraction((s) => s.card);
  const titleId = useId();
  // The card being closed: `onCloseAutoFocus` runs after the store already says `null`.
  const shown = useRef<InteractionState["card"]>(null);
  if (card) shown.current = card;
  const anchor = useRef({
    getBoundingClientRect: () => nodeRect(shown.current?.id),
  });
  const content = useRef<HTMLDivElement>(null);

  const node = card
    ? nodes.find((n) => n.id === card.id && !n.hidden)
    : undefined;
  const entry = useCatalogEntry(catalogNameOfNode(node));
  const iconEntry = useCatalogEntry(entry?.part ? entry.icon : undefined);
  const details = node ? resolveNodeDetails(node, entry, iconEntry) : undefined;
  // DG-285: beside the node where the card fits whole, else under or over it, where there is
  // more room (a phone).
  const side =
    card && details
      ? detailsCardSide(
          nodeRect(card.id),
          detailsCardClass(details) === DETAILS_CARD_WIDE_CLASS
            ? DETAILS_CARD_WIDTH.wide
            : DETAILS_CARD_WIDTH.narrow,
          { width: window.innerWidth, height: window.innerHeight },
          DETAILS_CARD_OFFSET,
        )
      : "right";

  return (
    <Popover
      open={Boolean(node && details)}
      onOpenChange={(open) => {
        if (!open) interactionActions.closeCard();
      }}
    >
      <PopoverAnchor virtualRef={anchor} />
      {node && details ? (
        <PopoverContent
          ref={content}
          side={side}
          sideOffset={DETAILS_CARD_OFFSET}
          align={side === "right" ? "start" : "center"}
          collisionPadding={DETAILS_CARD_MARGIN}
          updatePositionStrategy="always"
          aria-labelledby={titleId}
          data-slot="details-card"
          data-diagram-export="exclude"
          className={detailsCardClass(details)}
          // Mouse events, not pointer events: React Flow's `onNodeMouseLeave` is a mouse event,
          // and a pointer event fires before it — the card would keep itself open, then close.
          onMouseEnter={interactionActions.keepCard}
          onMouseLeave={interactionActions.leave}
          // A pointer card must not take focus from the canvas; a keyboard card does, so Tab
          // reaches its link and Esc closes it.
          onOpenAutoFocus={(event) => {
            if (card?.by !== "keyboard") event.preventDefault();
          }}
          // P4: library gap — no Radix trigger, so Radix would return focus to whatever held
          // it before (or `<body>`). A keyboard card hands focus back to its node, unless the
          // person already moved it elsewhere (Tab out of the card). Radix runs this a task
          // after the close; a card opened in between (`?` right after a pointer card closed)
          // holds focus, and handing it to the node would close that card too.
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (currentCard() !== null) return;
            const closed = shown.current;
            const active = document.activeElement;
            const inside = Boolean(active && content.current?.contains(active));
            const lost = active === null || active === document.body || inside;
            // DG-285: a pointer card the person moved focus into (Expand preview, Technical
            // details) hands it back to its node too, as Escape in any popup does.
            if (closed && (closed.by === "keyboard" || inside) && lost)
              focusCanvasElement(closed.id);
          }}
        >
          <CardBody
            key={node.id}
            details={details}
            titleId={titleId}
            largePreview
            drillHint={
              typeof (node.data as { componentKind?: unknown })
                .componentKind === "string"
            }
          />
        </PopoverContent>
      ) : null}
    </Popover>
  );
}
