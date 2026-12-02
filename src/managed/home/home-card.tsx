/**
 * DG-489: the cover card of Continue and New in Public (build specification section 3, "Cards"):
 * a cover over a body of one kind-and-place line, the title (two lines at most) and one state
 * line. The cover and the "…" menu are the ones Home's recent card had: the drawing compiles
 * when the card is shown, a Markdown document shows its own cover (DG-490), and the menu is the
 * Explorer item's (`homeMenuHandlers`). No status chip, owner or view count of its own: the
 * state line says what the slot needs (`ui-controls.md`, "a state is shown once").
 */
import { useEffect, useState, type ReactNode } from "react";
import { Text } from "@elabs-ai/components-ui";
import { toHash } from "../../routes/use-hash";
import { DiagramCardPreview } from "../../home/diagram-card-preview";
import { usePreviewVisible } from "../../home/use-preview-visible";
import { AssetCover, AssetPlaceholder } from "../../home/asset-cover";
import { CoverCard, TitleText, titleClassName } from "../../home/landing-parts";
import type { ExplorerItem } from "../../explorer/explorer-items";
import { ItemActionsMenu } from "../../explorer/item-actions-menu";
import {
  ExplorerMenuHandlers,
  readItemWatch,
  useItemEntries,
} from "../../explorer/item-context-menu";
import type { DocumentKind } from "../guards";
import type { FolderListing } from "../library-collections";
import { listedDocument } from "../managed-landing";
import { isDraftListing, useManagedNav } from "../store";
import {
  pictureKey,
  readManagedDocument,
  useManagedCover,
} from "../use-managed-compiled";
import { assetKind, kindListIcon } from "../asset-kinds";
import { homeMenuHandlers } from "../home-menu-handlers";

/** The cards' grid: three (or four) in a row, wrapping to fewer rather than leaving one alone. */
export const HOME_CARD_GRID =
  "grid grid-cols-1 gap-4 @xl:grid-cols-2 @4xl:grid-cols-3";
export const HOME_CARD_GRID_FOUR =
  "grid grid-cols-1 gap-4 @xl:grid-cols-2 @4xl:grid-cols-4";

/** The kind's word and its glyph, then the place: "Document · Personal › Documents". */
export function KindLine({
  kind,
  label,
  children,
}: {
  kind: DocumentKind;
  /** DG-494: "Featured", before the kind, in the primary text colour. Never a badge. */
  label?: ReactNode;
  children?: ReactNode;
}) {
  const Icon = kindListIcon(kind);
  return (
    <Text
      variant="meta"
      tone="muted"
      data-slot="home-card-kind"
      className="flex min-w-0 items-center gap-1.5"
    >
      <Icon aria-hidden="true" className="size-4 shrink-0" />
      <span className="truncate">
        {label ? (
          <>
            <span className="text-primary-text" data-slot="home-featured-label">
              {label}
            </span>
            {" · "}
          </>
        ) : null}
        {assetKind(kind).label}
        {children}
      </span>
    </Text>
  );
}

export function HomeCard({
  id,
  kind,
  title,
  kindLine,
  stateLine,
  featured = false,
  summaryText,
}: {
  id: string;
  kind: DocumentKind;
  title: string;
  kindLine: ReactNode;
  stateLine: ReactNode;
  /** DG-494: the reader's wide card (`CoverCard`'s own `featured` layout), with its summary. */
  featured?: boolean;
  summaryText?: string | null;
}) {
  const { ref, visible } = usePreviewVisible();
  // A Markdown document (DG-136) has no drawing to compile: its card shows its own cover.
  const markdown = !assetKind(kind).opensInDiagramEditor;
  const cover = useManagedCover(id, visible && !markdown);
  const listed = useManagedNav((s) => listedDocument(s.documents, id));
  const [read, setRead] = useState<FolderListing | null>(null);
  useEffect(() => {
    if (!markdown || !visible || listed || read) return;
    const controller = new AbortController();
    readManagedDocument(id, controller.signal).then(
      (doc) => {
        if (!controller.signal.aborted) setRead(doc);
      },
      () => {},
    );
    return () => controller.abort();
  }, [id, markdown, visible, listed, read]);
  const document = cover.document ?? listed ?? read ?? null;
  const draft = document && isDraftListing(document) ? document : null;
  const item: ExplorerItem | null = document
    ? { kind: "document", id, listing: document, draft }
    : null;
  return (
    <CoverCard
      resourceId={id}
      featured={featured}
      compact={!featured}
      cover={
        <div ref={ref} className="h-full">
          {markdown && document ? (
            <AssetCover listing={document} compact={!featured} />
          ) : markdown ? (
            <AssetPlaceholder kind={kind} compact={!featured} />
          ) : (
            <DiagramCardPreview
              compiled={cover.status === "ready" ? cover.compiled : null}
              title={title}
              identity={document ? pictureKey(document) : `${id}:loading`}
              loading={cover.status === "loading"}
              compact={!featured}
            />
          )}
        </div>
      }
      badges={kindLine}
      title={
        <a
          href={toHash({ kind: "managed", view: "document", id })}
          data-managed-home-document={id}
          className={titleClassName({
            card: true,
            featured,
            dense: !featured,
          })}
        >
          <TitleText title={title} />
        </a>
      }
      summary={
        featured ? (
          summaryText ? (
            <span data-slot="home-card-summary">{summaryText}</span>
          ) : undefined
        ) : (
          <span data-slot="home-card-state" className="text-caption">
            {stateLine}
          </span>
        )
      }
      extra={
        featured ? (
          <span data-slot="home-card-state" className="text-caption">
            {stateLine}
          </span>
        ) : undefined
      }
      avatar={<span hidden />}
      location=""
      action={
        item ? (
          <ExplorerMenuHandlers handlers={homeMenuHandlers()}>
            <HomeItemActions item={item} name={title} />
          </ExplorerMenuHandlers>
        ) : null
      }
    />
  );
}

/** The card's "…" menu, above the title link's layer that covers the whole card. */
function HomeItemActions({ item, name }: { item: ExplorerItem; name: string }) {
  const entries = useItemEntries(item);
  return (
    <ItemActionsMenu
      name={name}
      entries={entries}
      className="relative z-10"
      onOpen={() => readItemWatch(item)}
    />
  );
}
