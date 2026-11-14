/** DG-84 — the catalog root: one shelf per vendor with its mark, count and a rail of top entries. */
import { useMemo } from "react";
import { Button, Heading, SectionHeader, Text } from "@elabs-ai/components-ui";
import { ArrowRight } from "lucide-react";
import { useCatalogRoots } from "../catalog/catalog-service";
import { DESIGN_VENDOR, DesignShelf } from "../catalog/design-shelf";
import { ArchMark } from "../nodes/arch-mark";
import { browserNavigationState } from "./browser-navigation";
import { catalogShelves, type BrowseItem } from "./browser-model";
import { BrowserResultsView } from "./browser-results";
import { browserParams, type BrowserState } from "./browser-state";
import { vendorMark } from "./vendors";

const LABELS = {
  eyebrow: "01 / Catalog",
  title: "Products and parts by vendor",
  browseAll: "Browse all",
  shelves: "Catalog vendors",
} as const;

const entries = (n: number) => `${n} ${n === 1 ? "entry" : "entries"}`;
const vendors = (n: number) => `${n} ${n === 1 ? "vendor" : "vendors"}`;

export function CatalogShelves({
  items,
  state,
  onOpen,
}: {
  items: readonly BrowseItem[];
  state: BrowserState;
  onOpen: (item: BrowseItem) => void;
}) {
  const roots = useCatalogRoots();
  const shelves = useMemo(
    () =>
      catalogShelves(
        items,
        6,
        roots.flatMap((root) => root.vendors),
      ),
    [items, roots],
  );
  const total = shelves.reduce((sum, shelf) => sum + shelf.count, 0);
  return (
    <div
      data-slot="catalog-shelves"
      aria-label={LABELS.shelves}
      className="@container mx-auto flex w-full max-w-7xl flex-col"
    >
      {/* DG-89: the shelves stack as ruled bands with a registration cross at each seam. */}
      <div className="hairline-rails px-6 pt-4 pb-8 [--hairline-rails-top:none]">
        <SectionHeader
          as="h2"
          size="lg"
          eyebrow={LABELS.eyebrow}
          title={LABELS.title}
          description={`${entries(total)} across ${vendors(shelves.length)}.`}
        />
      </div>
      {shelves.map((shelf) => {
        const headingId = `catalog-shelf-${shelf.vendor}`;
        const href = `#home${browserParams(
          browserNavigationState(state, {
            collection: "catalog",
            folder: "",
            vendor: shelf.vendor,
          }),
        )}`;
        return (
          <section
            key={shelf.vendor}
            data-slot="catalog-shelf"
            data-vendor={shelf.vendor}
            aria-labelledby={headingId}
            className="hairline-rails flex flex-col gap-4 px-6 py-8"
          >
            <div className="flex min-w-0 items-center gap-3">
              <span
                data-slot="tile-plate"
                className="hairline-corners flex size-12 shrink-0 items-center justify-center"
              >
                <ArchMark
                  icon={vendorMark(shelf.vendor)}
                  size={36}
                  variant="mono"
                />
              </span>
              <div className="min-w-0 flex-1">
                <Heading id={headingId} level={3} size="subtitle">
                  {shelf.label}
                </Heading>
                <Text variant="meta" tone="muted" className="tabular-nums">
                  {entries(shelf.count)}
                  {shelf.curatedCount ? ` · ${shelf.curatedCount} curated` : ""}
                </Text>
              </div>
              <Button asChild variant="ghost" size="sm" className="shrink-0">
                <a href={href}>
                  {LABELS.browseAll}
                  <ArrowRight aria-hidden="true" />
                </a>
              </Button>
            </div>
            <BrowserResultsView
              results={shelf.top.map((item) => ({ item, match: null }))}
              layout="grid"
              recent={false}
              onOpen={onOpen}
            />
          </section>
        );
      })}
      {/* DG-168: the Design family, document artwork that is never a node. */}
      <DesignShelf
        browseHref={`#home${browserParams(
          browserNavigationState(state, {
            collection: "catalog",
            folder: "",
            vendor: DESIGN_VENDOR,
          }),
        )}`}
      />
    </div>
  );
}
