/**
 * DG-492: Products, the reader's row of product tiles. Its own timed loader over the product
 * listing (`listProducts`, DG-256): the first five tiles in tree order, the top products and
 * their direct sub-products (`productTiles`). A tile opens the product page; "All products"
 * opens Public, Products in the Explorer. Absent when the server has no product (an empty
 * listing, or a server without the route).
 */
import { useEffect, useMemo } from "react";
import { explorerActions } from "../../explorer/explorer-store";
import { kindListIcon } from "../asset-kinds";
import { ManagedApiError } from "../client";
import type { ProductTreeNode } from "../product/product-guards";
import { managedClient, useKnownFolders } from "../store";
import { createTimedLoader, useTimedLoader } from "../timed-loader";
import { usedInHref } from "../used-in";
import type { HomeSlotProps } from "./home-context";
import { READER_LABELS, productTiles, type ProductTile } from "./reader-model";
import { slotFailureText, slotView } from "./slot-loader";
import { SlotFailure, SlotHeading, SlotLink } from "./slot-parts";
import { Skeleton } from "@elabs-ai/components-ui";

/** Levels below Public › Products: a group, a product and its sub-products. */
const PRODUCT_DEPTH = 3;

async function readProducts(signal: AbortSignal): Promise<ProductTreeNode[]> {
  try {
    return await managedClient().listProducts({
      depth: PRODUCT_DEPTH,
      signal,
    });
  } catch (error) {
    // A server without the product listing has no products: the row is absent.
    if (error instanceof ManagedApiError && error.status === 404) return [];
    throw error;
  }
}

const TILE_GRID =
  "grid grid-cols-1 gap-4 @xl:grid-cols-2 @3xl:grid-cols-3 @5xl:grid-cols-5";

export function ProductsSlot(_props: HomeSlotProps) {
  const known = useKnownFolders();
  const loader = useMemo(() => createTimedLoader(readProducts), []);
  useEffect(() => {
    void loader.load();
    return () => loader.abort();
  }, [loader]);
  const view = slotView(useTimedLoader(loader));
  const tiles = view.phase === "ready" ? productTiles(view.value) : [];
  if (view.phase === "ready" && tiles.length === 0) return null;
  const productsFolder = known.find(
    (folder) => folder.slot === "public-products",
  );
  return (
    <section
      aria-label={READER_LABELS.productsTitle}
      data-slot="home-products"
      className="flex min-w-0 flex-col gap-4"
    >
      <SlotHeading
        title={READER_LABELS.productsTitle}
        link={
          productsFolder ? (
            <SlotLink
              label={READER_LABELS.allProducts}
              slot="home-all-products"
              arrow={false}
              onClick={() => explorerActions.open(productsFolder.id)}
            />
          ) : null
        }
      />
      {view.phase === "skeleton" ? (
        <div role="status" aria-busy="true" className={TILE_GRID}>
          {Array.from({ length: 5 }, (_, index) => (
            <Skeleton key={index} className="h-20" />
          ))}
        </div>
      ) : view.phase === "failed" ? (
        <SlotFailure
          message={slotFailureText("products")}
          onRetry={() => void loader.retry()}
        />
      ) : (
        <ul className={TILE_GRID}>
          {tiles.map((tile) => (
            <li key={tile.documentId} className="min-w-0">
              <ProductTileLink tile={tile} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ProductTileLink({ tile }: { tile: ProductTile }) {
  const Icon = kindListIcon("product");
  return (
    <a
      href={usedInHref(tile.documentId)}
      data-product={tile.documentId}
      data-slot="home-product-tile"
      className="hairline-corners focus-ring flex min-w-0 flex-col gap-2 p-4 hover:bg-surface-muted"
    >
      <span className="flex min-w-0 items-center gap-2">
        <Icon
          aria-hidden="true"
          className="size-5 shrink-0 text-muted-foreground"
        />
        <span className="min-w-0 truncate text-body font-medium text-foreground">
          {tile.name}
        </span>
      </span>
      <span className="min-w-0 truncate text-meta text-muted-foreground">
        {tile.place}
      </span>
    </a>
  );
}
