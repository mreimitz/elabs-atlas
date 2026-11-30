import { DocumentationReaderAction } from "../documentation/documentation-reader";
import {
  Badge,
  Card,
  Heading,
  cn,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Text,
} from "@elabs-ai/components-ui";
import type { MouseEvent } from "react";
import { toHash } from "../routes/use-hash";
import { useBrowserState } from "./browser-state";
import {
  BadgeCheck,
  Boxes,
  FileBox,
  Folder,
  LayoutTemplate,
} from "lucide-react";
import { ArchMark } from "../nodes/arch-mark";
import { BrowserCover } from "./browser-cover";
import type {
  BrowseItem,
  BrowserResults,
  CatalogBrowseItem,
} from "./browser-model";
import { assetKind, kindListIcon } from "../managed/asset-kinds";
import {
  hasBrowseDocumentation,
  isDocumentItem,
  itemAssetKind,
  type ItemAssetKind,
} from "./browser-model";
import {
  CoverCard,
  CoverWhen,
  TitleText,
  dateLabel,
  titleClassName,
  whenLabel,
} from "./landing-parts";

export { dateLabel };

const LABELS = {
  name: "Name",
  type: "Type",
  locationVendor: "Location / vendor",
  created: "Created",
  lastEdited: "Last edited",
  curated: "Curated",
  reusablePart: "Reusable part",
} as const;

/** DG-84: one check for a maintainer-checked entry; unreviewed entries carry no badge. */
function CuratedMark({ item }: { item: CatalogBrowseItem }) {
  if (!item.catalog.curated) return null;
  return (
    <span
      data-slot="curated-mark"
      role="img"
      aria-label={LABELS.curated}
      title={LABELS.curated}
      className="inline-flex shrink-0 text-success-text"
    >
      <BadgeCheck aria-hidden="true" className="size-4" />
    </span>
  );
}

export const kindLabel = (item: BrowseItem) =>
  isDocumentItem(item)
    ? assetKind(itemAssetKind(item)).label
    : item.kind === "catalog"
      ? item.catalog.part
        ? "Part"
        : "Product"
      : item.kind === "component"
        ? `Component · ${item.file.componentState === "published" ? "Published" : "Draft"}`
        : item.kind === "template"
          ? "Template"
          : "Diagram";
const ItemIcon = ({ item }: { item: BrowseItem }) =>
  isDocumentItem(item) ? (
    <DocumentIcon kind={itemAssetKind(item)} />
  ) : item.kind === "component" ? (
    <Boxes aria-hidden="true" className="size-4" />
  ) : item.kind === "template" ? (
    <LayoutTemplate aria-hidden="true" className="size-4" />
  ) : (
    <FileBox aria-hidden="true" className="size-4" />
  );
function DocumentIcon({ kind }: { kind: ItemAssetKind }) {
  const Icon = kindListIcon(kind);
  return <Icon aria-hidden="true" className="size-4" />;
}
const location = (item: BrowseItem) =>
  item.source === "catalog" ? item.vendorLabel : item.folder || "Workspace";
type Result = BrowserResults["items"][number];

export function ItemTitle({
  item,
  onOpen,
  card = false,
  featured = false,
  dense = false,
  quiet = false,
}: {
  item: BrowseItem;
  onOpen: (item: BrowseItem) => void;
  card?: boolean;
  featured?: boolean;
  /** DG-84: a tile's title stays at body size. */
  dense?: boolean;
  /** Owner round 5 (home hero): no native tooltip; the title is shown in full anyway. */
  quiet?: boolean;
}) {
  const tooltip = quiet ? undefined : item.title;
  const browser = useBrowserState();
  const className = titleClassName({ card, featured, dense });
  const children = <TitleText title={item.title} />;
  if (item.kind === "template")
    return (
      <button
        type="button"
        className={className}
        title={tooltip}
        onClick={() => onOpen(item)}
      >
        {children}
      </button>
    );
  const href =
    item.source === "catalog"
      ? toHash({
          kind: "catalog",
          vendor: item.vendor,
          entry: item.catalog.name.slice(item.vendor.length + 1),
          browser,
        })
      : toHash({ kind: "doc", path: item.path });
  const activate = (event: MouseEvent<HTMLAnchorElement>) => {
    if (
      !event.metaKey &&
      !event.ctrlKey &&
      !event.shiftKey &&
      !event.altKey &&
      event.button === 0
    ) {
      event.preventDefault();
      onOpen(item);
    }
  };
  return (
    <a href={href} title={tooltip} className={className} onClick={activate}>
      {children}
    </a>
  );
}

function Match({ result }: { result: Result }) {
  if (!result.match) return null;
  const reasons = [...(result.match.reasons ?? [])];
  // Title-only matches need a visible excerpt too when the full title is clamped on a phone.
  if (result.match.titleRanges?.length)
    reasons.unshift({
      field: "title",
      text: result.item.title,
      ranges: result.match.titleRanges,
    });
  return (
    <div className="flex flex-col gap-1">
      {reasons.map((reason) => (
        <Text
          key={`${reason.field}:${reason.text}`}
          variant="meta"
          tone="muted"
          className="break-words"
        >
          {reason.field}:{" "}
          {reason.ranges.map((range, ri) => {
            const start = Math.max(0, range.start - 18);
            const end = Math.min(reason.text.length, range.end + 28);
            return (
              <span key={range.start}>
                {ri ? " · " : ""}
                {start ? "…" : ""}
                {reason.text.slice(start, range.start)}
                <mark className="rounded-sm bg-accent text-accent-foreground">
                  {reason.text.slice(range.start, range.end)}
                </mark>
                {reason.text.slice(range.end, end)}
                {end < reason.text.length ? "…" : ""}
              </span>
            );
          })}
        </Text>
      ))}
    </div>
  );
}

export interface BrowserResultsViewProps {
  results: BrowserResults["items"];
  layout: "grid" | "table";
  recent: boolean;
  onOpen: (item: BrowseItem) => void;
}

export function BrowserResultsView({
  results,
  layout,
  recent,
  onOpen,
}: BrowserResultsViewProps) {
  const catalogOnly =
    results.length > 0 &&
    results.every((result) => result.item.source === "catalog");
  if (layout === "table")
    return (
      <div
        data-slot="browser-table"
        className="rounded-lg border border-border bg-card [&>[data-slot=table-scroll-region]]:overflow-visible"
      >
        <Table className="table-fixed">
          <TableHeader className="sticky top-0 z-10 bg-surface-muted">
            <TableRow>
              <TableHead className="w-3/5 sm:w-2/5">{LABELS.name}</TableHead>
              <TableHead>{LABELS.type}</TableHead>
              <TableHead className="hidden md:table-cell">
                {LABELS.locationVendor}
              </TableHead>
              {catalogOnly ? null : (
                // DG-154: when each document was made; the widest tables only.
                <TableHead className="hidden xl:table-cell">
                  {LABELS.created}
                </TableHead>
              )}
              <TableHead className="hidden lg:table-cell">
                {recent
                  ? "Last opened"
                  : catalogOnly
                    ? "Capability"
                    : LABELS.lastEdited}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {results.map((result) => {
              const { item } = result;
              return (
                <TableRow
                  key={item.id}
                  data-slot="browser-result"
                  data-resource-id={item.id}
                >
                  <TableCell>
                    <div className="flex items-center gap-3">
                      <span className="hidden shrink-0 sm:flex">
                        {item.source === "catalog" ? (
                          <ArchMark icon={item.icon} size={28} />
                        ) : (
                          <ItemIcon item={item} />
                        )}
                      </span>
                      <div className="min-w-0">
                        <span className="flex items-center gap-1.5">
                          <ItemTitle item={item} onOpen={onOpen} />
                          {item.source === "catalog" ? (
                            <CuratedMark item={item} />
                          ) : null}
                        </span>
                        <Match result={result} />
                      </div>
                    </div>
                  </TableCell>
                  <TableCell>
                    <Text variant="meta" tone="muted">
                      {kindLabel(item)}
                    </Text>
                  </TableCell>
                  <TableCell className="hidden md:table-cell">
                    <Text
                      variant="meta"
                      tone="muted"
                      className="truncate"
                      title={location(item)}
                    >
                      {location(item)}
                    </Text>
                  </TableCell>
                  {catalogOnly ? null : (
                    <TableCell className="hidden xl:table-cell">
                      <Text variant="meta" tone="muted">
                        {whenLabel(
                          item.source === "workspace" ? item.created : null,
                        )}
                      </Text>
                    </TableCell>
                  )}
                  <TableCell className="hidden lg:table-cell">
                    <Text variant="meta" tone="muted">
                      {!recent && catalogOnly && item.source === "catalog"
                        ? item.capability || item.catalog.kind || "—"
                        : recent
                          ? dateLabel(result.openedAt)
                          : whenLabel(
                              item.source === "workspace" ? item.mtime : null,
                            )}
                    </Text>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    );
  return (
    <ul
      className={cn(
        "grid",
        catalogOnly
          ? "grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] gap-4"
          : "grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))] gap-5",
      )}
    >
      {results.map((result) => (
        <li key={result.item.id} className="min-w-0">
          <BrowserResourceCard
            result={result}
            recent={recent}
            onOpen={onOpen}
          />
        </li>
      ))}
    </ul>
  );
}

/** DG-84: a catalog entry as a tile — mark on its vendor plate, name, capability, provenance. */
function CatalogTile({
  result,
  onOpen,
}: {
  result: Result & { item: CatalogBrowseItem };
  onOpen: (item: BrowseItem) => void;
}) {
  const { item } = result;
  const capability = item.capability || "";
  const description =
    item.description && item.description !== capability ? item.description : "";
  const line =
    capability || description || (item.catalog.part ? LABELS.reusablePart : "");
  return (
    // DG-89 (owner round 2): a taller tile with its details in place — vendor eyebrow, title,
    // capability, the description when it adds something, and a ruled footer.
    <Card
      interactive
      data-slot="browser-result"
      data-density="tile"
      data-resource-id={item.id}
      data-vendor={item.vendor}
      className="group/resource relative flex h-full min-h-40 min-w-0 flex-col gap-3 p-5"
    >
      <div className="flex min-w-0 items-start gap-4">
        <span
          data-slot="tile-plate"
          className="flex size-16 shrink-0 items-center justify-center"
        >
          <ArchMark icon={item.icon} size={52} />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <Text variant="eyebrow" tone="muted" className="truncate">
            {item.vendorLabel}
          </Text>
          <Heading level={3} size="subtitle" className="text-balance">
            <ItemTitle item={item} onOpen={onOpen} card dense />
          </Heading>
          {line ? (
            <Text
              variant="caption"
              tone="muted"
              className="line-clamp-2 break-words"
              title={line}
            >
              {line}
            </Text>
          ) : null}
        </div>
      </div>
      {capability && description ? (
        <Text
          variant="caption"
          className="line-clamp-2 break-words text-pretty"
          title={description}
        >
          {description}
        </Text>
      ) : null}
      <Match result={result} />
      <div className="mt-auto flex min-w-0 items-center gap-2 border-t border-border pt-3">
        {item.catalog.part ? <Badge variant="outline">Part</Badge> : null}
        <CuratedMark item={item} />
        <span className="ms-auto flex shrink-0">
          <DocumentationReaderAction
            title={item.title}
            hasDocumentation={hasBrowseDocumentation(item)}
            documentation={item.catalog.documentation}
            target={{ kind: "catalog", id: item.referenceId }}
          />
        </span>
      </div>
    </Card>
  );
}

/** The card family: a cover card for workspace documents and featured items, a tile for the catalog. */
export function BrowserResourceCard({
  result,
  recent = false,
  featured = false,
  onOpen,
}: {
  result: Result;
  recent?: boolean;
  featured?: boolean;
  onOpen: (item: BrowseItem) => void;
}) {
  const { item } = result;
  if (item.source === "catalog" && !featured)
    return (
      <CatalogTile
        result={result as Result & { item: CatalogBrowseItem }}
        onOpen={onOpen}
      />
    );
  const summary =
    item.description || (item.source === "catalog" ? item.capability : "");
  const when = recent
    ? result.openedAt
    : item.source === "workspace"
      ? item.mtime
      : null;
  return (
    <CoverCard
      resourceId={item.id}
      featured={featured}
      cover={<BrowserCover item={item} />}
      badges={
        <>
          {featured ? (
            <Badge variant="secondary">
              {recent
                ? "Continue where you left off"
                : "Explore an architecture"}
            </Badge>
          ) : null}
          <Badge variant="outline">{kindLabel(item)}</Badge>
          {item.source === "catalog" ? <CuratedMark item={item} /> : null}
        </>
      }
      title={<ItemTitle item={item} onOpen={onOpen} card featured={featured} />}
      summary={summary}
      extra={<Match result={result} />}
      locationIcon={
        item.source === "catalog" ? (
          <ArchMark icon={item.icon} size={20} />
        ) : (
          <Folder aria-hidden="true" className="size-4" />
        )
      }
      location={location(item)}
      meta={
        when ? (
          <CoverWhen>
            {recent ? "Opened" : "Edited"} {dateLabel(when)}
          </CoverWhen>
        ) : item.source === "catalog" ? (
          <Text variant="meta" tone="muted" className="truncate">
            {item.catalog.tags.slice(0, 2).join(" · ") || "Catalog product"}
          </Text>
        ) : null
      }
      action={
        <DocumentationReaderAction
          title={item.title}
          hasDocumentation={hasBrowseDocumentation(item)}
          documentation={
            item.source === "catalog" ? item.catalog.documentation : undefined
          }
          target={
            item.source === "catalog"
              ? { kind: "catalog", id: item.referenceId }
              : undefined
          }
        />
      }
    />
  );
}
