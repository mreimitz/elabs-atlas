import { currentCatalog } from "../catalog/catalog-bundle";
import type { CatalogLookup } from "../spec/dialect/catalog-refs";
import { catalogRefsOf } from "../spec/dialect/ids";
import { normalizeArch } from "../spec/dialect/normalize";
import { parseArchYaml } from "../spec/dialect/parse";

/** Only the active editable managed document may preview references newly added to its draft. */
export interface DocumentCatalogAuthoring {
  /** Saved root and component texts belonging to this exact dependency snapshot. */
  baseTexts: readonly string[];
  /** Latest server-acknowledged root text, even while its dependency snapshot is pending. */
  currentSavedText(): string;
  /** null outside this document's authoring mode (including read-only/history previews). */
  currentDraft(): string | null;
  /** Successfully loaded, authorized live catalog only; never the bundled fallback. */
  liveCatalog(): CatalogLookup | null;
}

// null means local authoring; an empty map means unavailable managed dependencies.
let pinned: CatalogLookup | null = null;
let authoring: DocumentCatalogAuthoring | undefined;
let baseReferences = new Set<string>();
let cache:
  | {
      text: string;
      savedText: string;
      live: CatalogLookup;
      catalog: CatalogLookup;
    }
  | undefined;

function references(text: string): string[] {
  const parsed = parseArchYaml(text);
  if (parsed.raw === undefined) return [];
  const { ast } = normalizeArch(parsed.raw, parsed.sourceMap);
  return ast ? catalogRefsOf(ast) : [];
}

export function currentDocumentCatalog(text?: string): CatalogLookup {
  if (pinned === null) return currentCatalog();
  const draft = authoring?.currentDraft();
  if (draft == null || (text !== undefined && text !== draft)) return pinned;
  const live = authoring?.liveCatalog();
  if (!live) return pinned;
  const savedText = authoring!.currentSavedText();
  if (
    cache?.text === draft &&
    cache.savedText === savedText &&
    cache.live === live
  )
    return cache.catalog;

  // A save acknowledgement arrives before its immutable dependency snapshot. Do not keep
  // borrowing preview metadata for the references that the server has now accepted.
  const savedReferences = new Set([
    ...baseReferences,
    ...references(savedText),
  ]);

  // Protect saved identities even if their snapshot is unavailable or they are referenced
  // through a newly typed alias. Live metadata is used here only to recognize identity.
  const savedIdentities = new Set(savedReferences);
  for (const name of savedReferences) {
    const identity = live.get(name)?.name;
    if (identity) savedIdentities.add(identity);
  }
  const catalog = new Map(pinned);
  for (const name of references(draft)) {
    if (catalog.has(name) || savedReferences.has(name)) continue;
    const candidate = live.get(name);
    if (!candidate) continue;
    const frozen = pinned.get(candidate.name);
    if (frozen) catalog.set(name, frozen);
    else if (!savedIdentities.has(candidate.name)) catalog.set(name, candidate);
  }
  cache = { text: draft, savedText, live, catalog };
  return catalog;
}

export const pinnedDocumentCatalog = (): CatalogLookup | null => pinned;
export function putDocumentCatalog(
  catalog: CatalogLookup | null,
  preview?: DocumentCatalogAuthoring,
): void {
  pinned = catalog;
  authoring = catalog === null ? undefined : preview;
  baseReferences = new Set(authoring?.baseTexts.flatMap(references) ?? []);
  cache = undefined;
}
