/**
 * DG-138 step 7: `::catalog{ref}` (and its `:::catalog` override), the catalog entry's card: its
 * icon, title, name and kind as the catalog page shows them, its description, and its
 * documentation as safe Markdown (raw HTML stays text), with headings shifted under the heading
 * the embed stands under. The entry is read through the catalog the app already loads
 * (`catalogService`, the hosted catalog's entries with their documentation); a catalog reference
 * follows the current catalog, so it has no part to read. An override's body is shown in place
 * of the entry's description. An entry the catalog does not have (or has not loaded yet) keeps
 * the status placeholder unchanged.
 *
 * Owner report 2026-10-18: on paper (the paged view, the PDF) the card has no "View in catalog"
 * link. A link into the app means nothing there, and the paper's link pass kept its words, so the
 * card showed a link that did nothing.
 *
 * DG-177 (owner decision 2026-10-18): a catalog reference is first of all a picture. It shows
 * the entry's icon, sized and aligned like a picture, with no path, description or link in the
 * page; an optional title and caption are the author's. The rest is a card on hover. The
 * entry's documentation is no longer drawn in the document.
 *
 * Owner request 2026-10-19: `details=false` turns the hover card off for this reference.
 */
import { useSyncExternalStore, type ReactNode } from "react";
import { Badge, Text, cn } from "@elabs-ai/components-ui";
import { SurfaceLink } from "../../interaction/surface-link";
import { catalogService } from "../../catalog/catalog-service";
import type { CatalogEntry } from "../../catalog/catalog-entry";
import { ArchMark } from "../../nodes/arch-mark";
import { toHash } from "../../routes/use-hash";
import { embedDataProps, type EmbedEntry } from "../document-embeds";
import { EmbedPlaceholder, embedLabel } from "./embed-placeholder";
import { useFigureDisplay } from "./figure-display";
import { frameStyles, framingOf } from "./framing";
import {
  REFERENCE_GROUP,
  ReferenceDetails,
  ReferenceFooter,
  ReferenceHeading,
} from "./reference-text";

export const CATALOG_CARD_LABELS = {
  noDescription: "No description yet.",
  part: "Part",
  viewInCatalog: "View in catalog",
} as const;

/** One catalog entry, live; also rendered on the server (the catalog's current state). */
export function useCatalogServiceEntry(
  name: string | undefined,
): CatalogEntry | undefined {
  const read = () => (name ? catalogService.get(name) : undefined);
  return useSyncExternalStore(catalogService.subscribe, read, read);
}

/** `catalog/aws/dynamodb` → `aws/dynamodb`; anything else → undefined. */
export function catalogEntryName(reference: string | undefined) {
  return reference?.startsWith("catalog/")
    ? reference.slice("catalog/".length) || undefined
    : undefined;
}

function catalogHref(item: CatalogEntry): string {
  const [vendor = "", ...rest] = item.name.split("/");
  return toHash({ kind: "catalog", vendor, entry: rest.join("/") });
}

export function CatalogCard({
  entry,
  description,
  under = 0,
}: {
  entry: EmbedEntry;
  /** An override's body, drawn in place of the entry's description. */
  description?: ReactNode;
  under?: number;
}) {
  const item = useCatalogServiceEntry(catalogEntryName(entry.reference));
  return item ? (
    <CatalogEntryCard
      entry={entry}
      item={item}
      description={description}
      under={under}
    />
  ) : (
    <EmbedPlaceholder entry={entry} />
  );
}

/** The pixel size of a catalog picture without a written width. */
export const CATALOG_PICTURE_SIZE = 64;

/**
 * The picture itself, for a known entry (exported for tests). DG-177: the entry is drawn as its
 * icon, framed like a picture (`width`, `align`); its own title and caption show only when the
 * author wrote them. The details (name, path, kind, description or an override's body, the link
 * to the catalog) are the hover card, on screen only.
 */
export function CatalogEntryCard({
  entry,
  item,
  description,
}: {
  entry: EmbedEntry;
  item: CatalogEntry;
  description?: ReactNode;
  /** Kept for the dispatcher; the picture draws no documentation headings. */
  under?: number;
}) {
  const paper = useFigureDisplay().paper === true;
  const attributes = entry.attributes;
  const framing = framingOf(attributes ?? {});
  const styles = frameStyles(framing);
  const sized = Boolean(styles.box.width);
  const pixels = /^(\d+)px$/.exec(framing.width ?? "")?.[1];
  return (
    <figure
      role="group"
      aria-label={attributes?.title ?? item.label ?? embedLabel(entry)}
      data-slot="document-embed"
      {...embedDataProps(entry)}
      data-state={entry.state}
      data-card="catalog"
      data-align={framing.align}
      className={cn(
        REFERENCE_GROUP,
        "m-0 flex min-w-0 max-w-full flex-col gap-2",
        !sized && "w-fit",
      )}
      style={styles.box}
    >
      <ReferenceHeading title={attributes?.title} />
      <ArchMark
        data-slot="catalog-picture"
        icon={item.icon}
        size={pixels ? Number(pixels) : CATALOG_PICTURE_SIZE}
        className={cn(
          sized && !pixels && "aspect-square w-full [&>*]:!size-full",
        )}
      />
      <ReferenceFooter>{attributes?.caption || null}</ReferenceFooter>
      {paper || attributes?.details === false ? null : (
        // Below the icon, with a width of its own: the icon is far narrower than the card's
        // name, path and description. It hangs from the icon's start edge, or from its end edge
        // when the icon stands at the right, so it stays on the page.
        <ReferenceDetails
          className={cn(
            "top-full bottom-auto mt-1 w-72 max-w-[min(20rem,calc(100vw-2rem))]",
            framing.align === "right" ? "start-auto end-0" : "start-0 end-auto",
          )}
        >
          <Text
            as="span"
            data-slot="catalog-card-title"
            className="font-medium break-words"
          >
            {item.label}
          </Text>
          <Text
            as="span"
            variant="code"
            tone="muted"
            className="[overflow-wrap:anywhere]"
          >
            {item.name}
          </Text>
          {item.part || item.kind ? (
            <div className="flex flex-wrap gap-1">
              {item.part ? (
                <Badge variant="secondary">{CATALOG_CARD_LABELS.part}</Badge>
              ) : null}
              {item.kind ? <Badge variant="outline">{item.kind}</Badge> : null}
            </div>
          ) : null}
          <div
            data-slot="catalog-card-description"
            className="flex min-w-0 flex-col gap-2"
          >
            {description !== undefined ? (
              description
            ) : (
              <Text className="break-words">
                {item.description ?? CATALOG_CARD_LABELS.noDescription}
              </Text>
            )}
          </div>
          <SurfaceLink href={catalogHref(item)} className="self-start">
            {CATALOG_CARD_LABELS.viewInCatalog}
          </SurfaceLink>
        </ReferenceDetails>
      )}
    </figure>
  );
}
