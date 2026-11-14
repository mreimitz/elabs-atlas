/**
 * DG-24 — a node for one catalog entry in dialect v1: what MCP `catalog_get` returns as `yaml`
 * and what the entry page copies. One function for both (the server reaches it through
 * `server-surface.ts`). React-free. DG-26 (1b): reference-first — a real catalog item
 * (not a glyph) writes `ref:`, not a copy of its title/icon/subtitle/badges.
 */
import type { DiagramKind } from "../spec/dialect/types";
import { GLYPH_VENDOR } from "../spec/dialect/catalog-refs";
import { nodeItem, type NewEntryValue } from "../spec/dialect/entry-text";

export interface SnippetEntry {
  name: string;
  vendor: string;
  slug: string;
  label: string;
  icon: string;
  kind?: string;
  /** The diagram kinds that can place the entry; absent means every kind (DG-93). */
  usableIn?: readonly string[];
  tile?: { short: string; caption?: string };
  part?: { subtitle?: string; badges?: readonly string[] };
}

/** An id starts with a letter (dialect v1); an icon stem like "3scale" gets a prefix. */
function idOf(slug: string): string {
  return /^[a-z]/.test(slug) ? slug : `n-${slug}`;
}

/**
 * `aws/lambda` → `- id: lambda\n  ref: catalog/aws/lambda\n`. A generic glyph (Ruling 7:
 * `catalog/lucide/*` is never a reference) still copies icon/title/subtitle/badges.
 */
export function entrySnippet(e: SnippetEntry): string {
  if (e.vendor === GLYPH_VENDOR) {
    const fields: Record<string, NewEntryValue> = {
      id: idOf(e.slug),
      ...(e.kind && e.kind !== "service" ? { type: e.kind } : {}),
      icon: e.icon,
      title: e.label,
      ...(e.part?.subtitle ? { subtitle: e.part.subtitle } : {}),
      ...(e.part?.badges?.length ? { badges: e.part.badges } : {}),
    };
    return nodeItem(fields);
  }
  return nodeItem({ id: idOf(e.slug), ref: `catalog/${e.name}` });
}

/**
 * DG-93 — the marketecture tile form: a tile in the `tiles:` list. A catalog item is referenced
 * and carries its short label (`tile.short`, else its name); a glyph copies icon and label.
 */
export function tileSnippet(e: SnippetEntry): string {
  const label = e.tile?.short ?? e.label;
  if (e.vendor === GLYPH_VENDOR)
    return nodeItem({ id: idOf(e.slug), icon: e.icon, label });
  return nodeItem({ id: idOf(e.slug), ref: `catalog/${e.name}`, label });
}

/** A snippet form an entry page offers for one diagram kind. */
export interface KindSnippet {
  kind: DiagramKind;
  /** What the snippet is: "node" (architecture) or "tile" (marketecture). */
  form: "node" | "tile";
  text: string;
}

/** The kinds with a snippet form today, in display order. */
const FORMS: readonly [DiagramKind, "node" | "tile", (e: SnippetEntry) => string][] =
  [
    ["architecture", "node", entrySnippet],
    ["marketecture", "tile", tileSnippet],
  ];

/**
 * The entry page's snippets: one for each kind the entry can be placed in that has a form. An
 * entry that names no kinds is usable everywhere but keeps today's single architecture node
 * snippet, so existing pages do not change; an entry that lists `marketecture` gets the tile.
 */
export function entrySnippets(e: SnippetEntry): KindSnippet[] {
  return FORMS.filter(([kind]) =>
    e.usableIn ? e.usableIn.includes(kind) : kind === "architecture",
  ).map(([kind, form, make]) => ({ kind, form, text: make(e) }));
}
