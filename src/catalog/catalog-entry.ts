/**
 * DG-24 — the catalog entry shape, split out of catalog-service.ts (DG-26 1b.3) so the
 * bundled-catalog merge (catalog-merge.ts) and the live service can both import it without a
 * cycle. React-free.
 */
import type { ArchNodeType } from "../spec/dialect";
import type { DiagramKind } from "../spec/dialect/types";

export interface CatalogPart {
  subtitle?: string;
  badges?: string[];
  /** DG-240: what a node of this part runs, unless the node writes its own `artifacts`. */
  artifacts?: { name: string; version: string }[];
  /** DG-240: how many replicas a node of this part runs, unless the node writes `replicas`. */
  replicas?: number;
}

/** A marketecture tile's copy: the short label a tile shows and the sentence a card shows (DG-93). */
export interface CatalogTile {
  short: string;
  caption?: string;
}

export interface CatalogEntry {
  /** "aws/lambda" (an icon) or "connectivity/files" (a part). */
  name: string;
  /** Previous vendor/slug identity, retained for existing references. */
  legacyName?: string;
  /** Full parent path, including the vendor. */
  folder?: string;
  vendor: string;
  slug: string;
  /** Display name: the catalog's `name`, else the index label. */
  label: string;
  layoutRole?: import("../spec/dialect/types").LayoutRole;
  capability?: string;
  description?: string;
  /** Optional authored Markdown documentation, distinct from summary and docs URL. */
  documentation?: string;
  docs?: string;
  /** The YAML `type:` a node of this entry defaults to (the dialect's own union). */
  kind?: ArchNodeType;
  /**
   * The diagram kinds that can place this entry (DG-93). Absent means every kind, so an entry
   * that never says it reads exactly as before.
   */
  usableIn?: DiagramKind[];
  /** Marketecture tile copy (DG-93). */
  tile?: CatalogTile;
  tags: string[];
  aliases: string[];
  /** Set on a part: a preset node drawn with `icon`. */
  part?: CatalogPart;
  /** The icon name the entry draws with: `name` itself, or a part's `icon:`. */
  icon: string;
  /** false until the maintainer checks it (in the YAML); the MCP fill never overwrites true. */
  curated: boolean;
  /** Product without its own shipped icon; icon holds its resolved drawable fallback. */
  generic?: true;
  /** The server could not reach `docs` when it was written. */
  docsUnverified?: boolean;
  /** From index.json (icons only). */
  iconPath?: string;
  /** DG-258, hosted: the Public product bound to this entry that the person may read; absent when none. */
  product?: { documentId: string; name: string };
}
