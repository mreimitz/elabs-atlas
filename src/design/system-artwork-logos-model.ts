/**
 * DG-605: types of the `artwork` and `logos` parts of a design system's read model
 * (server/managed/design-system-artwork-logos.mjs) and the words and filters the Artwork and Logos
 * pages draw with. React free.
 */

export type Ground = "light" | "dark";

export interface ArtworkPiece {
  id: string;
  label: string;
  kind: string;
  format: "svg" | "png" | "jpeg" | "webp" | null;
  description: string | null;
  anchor: { position: string | null; bleed: boolean };
  /** Null where the server could not read the colours (no SVG, or one too large). */
  colours: { followsTheme: boolean; swatches: string[] } | null;
  grounds: Record<Ground, { url: string; shown: boolean }>;
  /** The readable assets placing it, five named; null where usage was not measured. */
  usage: { count: number; assets: UsageAsset[] } | null;
  author: { id: string; name: string } | null;
  download: { url: string; filename: string };
  /** A panel's share of slide width, from the catalog; absent when it fills its tile. */
  panelShare?: number;
  /** Every slide draws it mirrored (the catalog's tag rule). */
  mirrored?: boolean;
}

export interface UsageAsset {
  id: string;
  kind: "document" | "document-design";
  title: string;
}

export interface ArtworkKindGroup {
  kind: string;
  label: string;
  count: number;
  pieces: ArtworkPiece[];
}

export interface ArtworkPart {
  total: number;
  kinds: ArtworkKindGroup[];
}

export interface LogoVariant {
  id: string;
  label: string;
  ground: "light" | "dark" | "any";
  role: "primary" | "inverse" | null;
  format: "svg" | "png" | "jpeg" | "webp" | null;
  url: string;
  download: { url: string; filename: string };
}

export interface LogosPart {
  light: LogoVariant | null;
  dark: LogoVariant | null;
  others: LogoVariant[];
  clearSpace: { ratio: number; of: "height"; text: string };
  sizes: { id: string; label: string; width: number }[];
  minWidth: number;
}

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

/**
 * A card's usage line: "Used by 3 assets", "Not used yet" only when measured as none, and null
 * (no line) where the server could not measure it: never a made-up zero.
 */
export function usageLabel(usage: ArtworkPiece["usage"]): string | null {
  if (usage === null) return null;
  return usage.count === 0
    ? "Not used yet"
    : `Used by ${plural(usage.count, "asset")}`;
}

/** The detail drawer's usage row: "3 documents and 1 document design"; null hides the row. */
export function usageDetail(usage: ArtworkPiece["usage"]): string | null {
  if (usage === null) return null;
  if (usage.count === 0) return "Not used yet";
  const designs = usage.assets.filter((a) => a.kind === "document-design");
  // Only the named assets say their kind; the rest of the count is "assets".
  if (usage.count > usage.assets.length) return plural(usage.count, "asset");
  const documents = usage.count - designs.length;
  return [
    documents > 0 ? plural(documents, "document") : null,
    designs.length > 0 ? plural(designs.length, "document design") : null,
  ]
    .filter((part): part is string => part !== null)
    .join(" and ");
}

/** Where a usage asset opens: its document page (`#m/doc/<id>`, a document design's too). */
export function usageAssetHref(asset: UsageAsset): string {
  return `#m/doc/${encodeURIComponent(asset.id)}`;
}

export function anchoringLabel(anchor: ArtworkPiece["anchor"]): string {
  const parts = [anchor.position, anchor.bleed ? "bleeds off" : null].filter(
    (part): part is string => part !== null,
  );
  return parts.length > 0 ? parts.join(" · ") : "Not anchored";
}

/** Why a piece is not drawn on a ground, or null when it is. */
export function groundNote(piece: ArtworkPiece): string | null {
  const { light, dark } = piece.grounds;
  if (light.shown && dark.shown) {
    return piece.colours?.followsTheme
      ? "Shown on both grounds because the artwork follows the theme colours."
      : null;
  }
  return light.shown
    ? "Made for light grounds; on a dark ground it can disappear."
    : "Made for dark grounds; on a light ground it can disappear.";
}

export interface ArtworkFilter {
  query: string;
  /** A kind, or null for all. */
  kind: string | null;
}

/** The groups left after the search and the kind filter; a group with no piece left is dropped. */
export function filterArtwork(
  kinds: readonly ArtworkKindGroup[],
  { query, kind }: ArtworkFilter,
): ArtworkKindGroup[] {
  const needle = query.trim().toLowerCase();
  const result: ArtworkKindGroup[] = [];
  for (const group of kinds) {
    if (kind !== null && group.kind !== kind) continue;
    const pieces = needle
      ? group.pieces.filter((piece) =>
          `${piece.label} ${piece.id} ${piece.description ?? ""}`
            .toLowerCase()
            .includes(needle),
        )
      : group.pieces;
    if (pieces.length > 0) result.push({ ...group, pieces });
  }
  return result;
}

/** The ground a logo variant is drawn on: its own, else light. */
export function variantGround(variant: LogoVariant): Ground {
  return variant.ground === "dark" ? "dark" : "light";
}

/** Whether a variant is one logo serving both grounds (so it is one upload slot, not two). */
export const servesBothGrounds = (variant: LogoVariant | null): boolean =>
  variant?.ground === "any";

/** The kind group the catalog's own design pieces stand in (DG-605, lead decision 2026-12-19, option C). */
export const CATALOG_ARTWORK_KIND = "catalog";

/** A catalog design piece as the area reads it (`ArtworkPiece` of design-fixtures). */
export interface CatalogArtworkPiece {
  id: string;
  label: string;
  src: string;
  kind: string;
  ground?: "light" | "dark";
  anchor?: string;
  panelShare?: number;
  mirrored?: boolean;
}

/** The file name a catalog picture downloads as: its id and the extension its address ends in. */
function catalogFilename(piece: CatalogArtworkPiece): string {
  const extension = /\.(svg|png|jpe?g|webp)(?:[?#]|$)/i.exec(piece.src)?.[1];
  return extension ? `${piece.id}.${extension.toLowerCase()}` : piece.id;
}

/**
 * The catalog's design pieces (what Design › Artwork lists) as one more kind group of a system's
 * Artwork page, so no piece disappears from the new page. Usage, colours and author are not
 * measured for them (null, the rows hide); a piece drawn for one ground shows only on it.
 *
 * `shown` is the page's own groups (the system theme's Artwork part). A catalog piece whose slug
 * the theme already lists is left out (lead decision 2026-12-19): `design/<slug>` draws the
 * theme's piece, so the page shows each picture once. The slug is the match: a catalog piece's
 * `id` and a theme piece's `id` are both the slug a document places; catalog pieces carry no
 * image hash.
 */
export function catalogArtworkGroup(
  pieces: readonly CatalogArtworkPiece[],
  shown: readonly ArtworkKindGroup[] = [],
): ArtworkKindGroup | null {
  const themeSlugs = new Set(
    shown.flatMap((group) => group.pieces.map((piece) => piece.id)),
  );
  const usable = pieces.filter(
    (piece) => piece.src !== "" && !themeSlugs.has(piece.id),
  );
  if (usable.length === 0) return null;
  return {
    kind: CATALOG_ARTWORK_KIND,
    label: "Catalog",
    count: usable.length,
    pieces: usable.map((piece) => ({
      id: `${CATALOG_ARTWORK_KIND}:${piece.id}`,
      label: piece.label,
      kind: piece.kind,
      format: null,
      description: null,
      anchor: { position: piece.anchor ?? null, bleed: false },
      colours: null,
      grounds: {
        light: { url: piece.src, shown: piece.ground !== "dark" },
        dark: { url: piece.src, shown: piece.ground !== "light" },
      },
      usage: null,
      author: null,
      download: { url: piece.src, filename: catalogFilename(piece) },
      ...(piece.panelShare ? { panelShare: piece.panelShare } : {}),
      ...(piece.mirrored ? { mirrored: true } : {}),
    })),
  };
}

/** The placement a document writes for a theme piece (`::decoration`); null for a catalog piece. */
export function decorationSnippet(
  piece: Pick<ArtworkPiece, "id">,
): string | null {
  if (piece.id.startsWith(`${CATALOG_ARTWORK_KIND}:`)) return null;
  return `::decoration{ref="design/${piece.id}"}`;
}
