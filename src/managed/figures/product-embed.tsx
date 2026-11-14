/**
 * DG-258: `::product{ref show=card|icon|name}` in a document (RS-22 contract §10). `show=card`
 * (the default) draws the product's default icon, name and summary as a link to its Product
 * page, the row the Product page lists sub-products with, on a card; `show=icon` the icon at
 * text height with the name as its tooltip; `show=name` the name as a link, from the resolver's
 * title alone, so it reads nothing. An empty Icon slot shows the Package glyph.
 *
 * The product is read when it nears the viewport, as a figure is (at once on a print view, each
 * read handed to its `track`, the icon picture too). Reads go through the Product page's own
 * (`getProduct`), authorized as it is; one read per product is shared and the last
 * `CARD_LIMIT` are kept. Until it is read, exactly the status placeholder. A restricted product
 * is the status placeholder, as every restricted part is.
 */
import { useEffect, useRef, useState, type RefObject } from "react";
import {
  Card,
  ProseLink,
  Text,
  TooltipProvider,
} from "@elabs-ai/components-ui";
import { embedDataProps, type EmbedEntry } from "../document-embeds";
import { documentPicture, ProfileGlyph } from "../profile/profile-picture";
import {
  productEmbedCard,
  productEmbedHref,
  type ProductEmbedCard,
} from "../product/product-embed-model";
import { managedClient } from "../store";
import { WithTooltip } from "../../shell/with-tooltip";
import {
  EmbedPlaceholder,
  NotedPlaceholder,
  embedLabel,
} from "./embed-placeholder";
import { startNear, useFigureDisplay } from "./figure-display";

export const PRODUCT_EMBED_LABELS = {
  couldNotRead: "This product could not be shown here.",
} as const;

const CARD_LIMIT = 32;
const cards = new Map<string, Promise<ProductEmbedCard>>();

/** The card of `documentId`: one read shared by every embed of it; a failed read is forgotten. */
function cardOf(documentId: string): Promise<ProductEmbedCard> {
  const known = cards.get(documentId);
  if (known) return known;
  if (cards.size >= CARD_LIMIT) {
    const oldest = cards.keys().next().value;
    if (oldest !== undefined) cards.delete(oldest);
  }
  const reading = managedClient()
    .getProduct(documentId)
    .then((resolved) => productEmbedCard(resolved.product));
  reading.catch(() => cards.delete(documentId));
  cards.set(documentId, reading);
  return reading;
}

type CardState =
  | { status: "waiting" }
  | { status: "ready"; card: ProductEmbedCard }
  | { status: "failed" };

function useProductCard(
  entry: EmbedEntry,
  target: RefObject<HTMLElement | null>,
  wanted: boolean,
): CardState {
  const documentId = entry.part?.documentId ?? null;
  const { eager, track } = useFigureDisplay();
  const [state, setState] = useState<{ key: string; value: CardState }>();
  useEffect(() => {
    const element = target.current;
    if (!wanted || !documentId || !element) return;
    let live = true;
    const stop = startNear(
      element,
      () => {
        const work = cardOf(documentId);
        // A print view waits for the card and its icon as for a figure.
        track?.(
          work.then((card) =>
            card.iconDocumentId
              ? documentPicture(card.iconDocumentId, card.iconPublicationId)
              : null,
          ),
        );
        work.then(
          (card) => {
            if (live)
              setState({ key: documentId, value: { status: "ready", card } });
          },
          () => {
            if (live)
              setState({ key: documentId, value: { status: "failed" } });
          },
        );
      },
      eager,
    );
    return () => {
      live = false;
      stop();
    };
  }, [wanted, documentId, target, eager, track]);
  return state && state.key === documentId
    ? state.value
    : { status: "waiting" };
}

export function ProductEmbed({ entry }: { entry: EmbedEntry }) {
  const target = useRef<HTMLDivElement>(null);
  const show = entry.attributes?.show ?? "card";
  const state = useProductCard(entry, target, show !== "name");
  const documentId = entry.part?.documentId;
  const group = {
    role: "group",
    "aria-label": embedLabel(entry),
    "data-slot": "document-embed",
    "data-state": entry.state,
    ...embedDataProps(entry),
  } as const;
  if (show === "name" && documentId && entry.target)
    return (
      <div {...group} data-card="product-name">
        <ProseLink href={productEmbedHref(documentId)}>
          {entry.target.title}
        </ProseLink>
      </div>
    );
  if (state.status === "ready" && documentId && show === "icon")
    return (
      <div ref={target} {...group} data-card="product-icon">
        <TooltipProvider>
          <WithTooltip label={state.card.name} side="top">
            <a
              href={productEmbedHref(documentId)}
              className="inline-flex rounded-sm align-text-bottom focus-visible:focus-ring"
            >
              <ProfileGlyph
                profile={{
                  iconDocumentId: state.card.iconDocumentId,
                  iconPublicationId: state.card.iconPublicationId,
                  iconCatalog: state.card.iconCatalog,
                  kind: "product",
                }}
                className="size-[1lh] text-muted-foreground"
              />
            </a>
          </WithTooltip>
        </TooltipProvider>
      </div>
    );
  if (state.status === "ready" && documentId)
    return (
      <div
        ref={target}
        {...group}
        data-card="product"
        className="w-full max-w-sm min-w-0"
      >
        <Card className="p-0">
          <a
            href={productEmbedHref(documentId)}
            className="flex min-w-0 items-center gap-3 rounded-[inherit] p-3 hover:bg-muted focus-visible:focus-ring"
          >
            <ProfileGlyph
              profile={{
                iconDocumentId: state.card.iconDocumentId,
                iconPublicationId: state.card.iconPublicationId,
                iconCatalog: state.card.iconCatalog,
                kind: "product",
              }}
              className="size-8 text-muted-foreground"
            />
            <span className="flex min-w-0 flex-1 flex-col">
              <Text as="span" className="truncate font-medium">
                {state.card.name}
              </Text>
              {state.card.summary ? (
                <Text as="span" variant="meta" tone="muted">
                  {state.card.summary}
                </Text>
              ) : null}
            </span>
          </a>
        </Card>
      </div>
    );
  if (state.status === "failed")
    return (
      <NotedPlaceholder
        entry={entry}
        note={PRODUCT_EMBED_LABELS.couldNotRead}
      />
    );
  return <EmbedPlaceholder entry={entry} ref={target} />;
}

/** Test seam: forget every remembered card. */
export function forgetProductCards(): void {
  cards.clear();
}
