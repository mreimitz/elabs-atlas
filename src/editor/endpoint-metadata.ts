import { isMap, isScalar, isSeq } from "yaml";
import {
  catalogLookupOf,
  resolveCatalogRefs,
  suppliedBy,
  type CatalogLookup,
} from "../spec/dialect/catalog-refs";
import { catalogNameOf } from "../spec/dialect/ids";
import { isSuppliedKeyWritten, type SuppliedKey } from "../spec/dialect/types";
import { NODE_DEF, ZONE_DEF } from "../spec/dialect/definitions";
import { normalizeArch } from "../spec/dialect/normalize";
import {
  parseArchYaml,
  parseYamlSource,
  type YamlSource,
} from "../spec/dialect/parse";
import { resolveTree } from "../spec/dialect/validate-tree";
import { resolveErd } from "../spec/dialect/validate-erd";
import { documentKind } from "./editor-kind";
import type { YamlPath } from "./yaml-context";

export interface EndpointMetadata {
  id: string;
  title: string;
  kind?: string;
  icon?: string;
  description?: string;
}

interface CompiledEndpoint {
  id: string;
  type?: string;
  data: Record<string, unknown>;
}
const ZONE_ONLY = Object.keys(ZONE_DEF.fields).filter(
  (key) => !(key in NODE_DEF.fields),
);

/** Read the current buffer, including incomplete edits, without borrowing stale graph titles.
 * The caller may add qualified endpoints only when that graph was compiled from this text. */
export function endpointMetadata(
  text: string,
  catalog: CatalogLookup,
  compiled: readonly CompiledEndpoint[] = [],
): EndpointMetadata[] {
  // One parse decides the kind and is walked (yaml's defaults, plus the line counter the dialect
  // needs). DG-96: a tree's cross links and story name tree nodes, most with derived ids, so only
  // a tree file reads them as the dialect does, from the same parse.
  const source = parseYamlSource(text);
  const { doc } = source;
  if (documentKind(doc) === "tree") return treeEndpoints(text, source, catalog);
  // DG-95: an erd relation names entities and their columns, most by derived ids.
  if (documentKind(doc) === "erd") return erdEndpoints(text, source);
  const out = new Map<string, EndpointMetadata>();
  const walk = (node: unknown, path: YamlPath) => {
    if (isMap(node)) {
      const id = node.get("id");
      const container = path.at(-2);
      if (
        typeof id === "string" &&
        typeof path.at(-1) === "number" &&
        (container === "nodes" ||
          container === "zones" ||
          container === "children")
      ) {
        const ref = node.get("ref");
        const name = typeof ref === "string" ? catalogNameOf(ref) : undefined;
        const entry = name ? catalog.get(name) : undefined;
        const supplied =
          entry && entry.vendor !== "lucide"
            ? suppliedBy(entry, catalog)
            : undefined;
        const raw = Object.fromEntries(
          ["title", "type", "icon"]
            .filter((key) => node.has(key))
            .map((key) => {
              const value = node.get(key, true);
              return [key, isScalar(value) ? value.value : undefined];
            }),
        );
        // YAML null is unwritten; an explicitly empty scalar is a deliberate override.
        const field = (key: SuppliedKey, fallback?: string) =>
          isSuppliedKeyWritten(raw, key)
            ? typeof raw[key] === "string"
              ? String(raw[key])
              : undefined
            : fallback;
        out.set(id, {
          id,
          title: field("title", supplied?.title) ?? id,
          kind:
            container === "zones" ||
            (container === "children" && ZONE_ONLY.some((key) => node.has(key)))
              ? "zone"
              : field("type", supplied?.type ?? "service"),
          icon: field("icon", supplied?.icon),
          description:
            typeof node.get("description") === "string"
              ? String(node.get("description"))
              : supplied?.description,
        });
      }
      for (const pair of node.items)
        if (isScalar(pair.key))
          walk(pair.value, [...path, String(pair.key.value)]);
    } else if (isSeq(node))
      node.items.forEach((item, index) => walk(item, [...path, index]));
  };
  walk(doc.contents, []);
  for (const node of compiled) {
    if (!node.id.includes(".") || !out.has(node.id.split(".")[0]!)) continue;
    const string = (value: unknown) =>
      typeof value === "string" ? value : undefined;
    out.set(node.id, {
      id: node.id,
      title: string(node.data.title) ?? node.id,
      kind: node.type?.replace(/^arch\//, ""),
      icon: string(node.data.icon),
      description: string(node.data.description),
    });
  }
  return [...out.values()];
}

/**
 * The catalog a `ref:` resolves against, as the compile reads it (`catalogLookupOf`): without the
 * glyphs (Ruling 7), and with each entry's legacy name. Built once per editor catalog.
 */
const refCatalogs = new WeakMap<CatalogLookup, CatalogLookup>();
function refCatalogOf(catalog: CatalogLookup): CatalogLookup {
  let refs = refCatalogs.get(catalog);
  if (!refs) {
    refs = catalogLookupOf(catalog.values());
    refCatalogs.set(catalog, refs);
  }
  return refs;
}

/**
 * DG-98: a buffer as the dialect reads it, so the ids offered are the compile's, aliases included
 * (the same bounded walk). A buffer the strict walk stops on, mid-edit with a YAML error or with an
 * alias it refuses, is read tolerantly instead: it keeps what the buffer has, and an alias reads as
 * null.
 */
function readBuffer(text: string, source: YamlSource) {
  const strict = parseArchYaml(text, { source });
  return strict.raw !== undefined
    ? strict
    : parseArchYaml(text, { tolerant: true, source });
}

/**
 * DG-96 — the drawn nodes of a tree file as the dialect reads and resolves them: derived ids are
 * the ones the file gets, a node inside a dropped subtree is not offered, and a repeated id names
 * the drawn node. Titled by the node's title, else its catalog entry's (the dialect's own fill),
 * else its id; no architecture type, since a tree node has none. The buffer is read as the
 * dialect reads it (`readBuffer`), and refs resolve against the compile's catalog: a glyph
 * supplies nothing (ref-missing there), a legacy name what its entry does.
 */
function treeEndpoints(
  text: string,
  source: YamlSource,
  editorCatalog: CatalogLookup,
): EndpointMetadata[] {
  const parsed = readBuffer(text, source);
  if (parsed.raw === undefined) return [];
  const ast = normalizeArch(parsed.raw, parsed.sourceMap).ast;
  if (!ast?.tree) return [];
  const catalog = refCatalogOf(editorCatalog);
  // Icon names only word a missing ref's message, which nothing here shows.
  const tree = resolveCatalogRefs(ast, catalog, new Set()).ast.tree!;
  return resolveTree(tree).nodes.map(({ spec }) => {
    const entry =
      spec.catalogEntry !== undefined
        ? catalog.get(spec.catalogEntry)
        : undefined;
    const description =
      spec.description ??
      (entry ? suppliedBy(entry, catalog).description : undefined);
    return {
      id: spec.id,
      title: spec.title ?? spec.id,
      ...(spec.icon !== undefined && { icon: spec.icon }),
      ...(description !== undefined && { description }),
    };
  });
}

/**
 * DG-95 — what an erd relation end can name, as the dialect reads and resolves the file: each drawn
 * entity by its id (derived ids are the ones the file gets), then each of its columns as
 * `<entity id>.<column>`. Titled by the entity's title or name; `kind` says table, view or the
 * column's type. Schemas are not ends. The buffer is read as for a tree (`readBuffer`).
 */
function erdEndpoints(text: string, source: YamlSource): EndpointMetadata[] {
  const parsed = readBuffer(text, source);
  if (parsed.raw === undefined) return [];
  const ast = normalizeArch(parsed.raw, parsed.sourceMap).ast;
  if (!ast?.erd) return [];
  return resolveErd(ast.erd).entities.flatMap(({ spec }) => {
    const title = spec.title ?? spec.name ?? spec.id;
    return [
      {
        id: spec.id,
        title,
        kind: spec.entityType,
        ...(spec.description !== undefined && {
          description: spec.description,
        }),
      },
      ...spec.columns.map((column) => ({
        id: `${spec.id}.${column.name}`,
        title: `${title}.${column.name}`,
        kind: column.type ?? "column",
        ...(column.description !== undefined && {
          description: column.description,
        }),
      })),
    ];
  });
}
