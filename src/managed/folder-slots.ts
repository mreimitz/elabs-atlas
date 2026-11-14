/**
 * DG-187: the one walk from a folder up to its nearest fixed folder. Whether a folder is in a
 * catalog tree (its menu offers catalog actions) and whether it refuses documents (Components,
 * Catalog) both ask "what is the nearest fixed folder, itself included?".
 */
import type { FolderSlot, ManagedFolder } from "./guards";

/** The most ancestors a walk follows (a cycle in loaded data ends here). */
const MAX_DEPTH = 64;

type Known = readonly Pick<ManagedFolder, "id" | "parentId" | "slot">[];

/**
 * The id lookup of one known-folders array, built once per array: a menu per folder over a big
 * tree would otherwise rebuild it for every folder (quadratic). The length guards a grown array.
 */
const lookups = new WeakMap<
  Known,
  { size: number; byId: Map<string, Known[number]> }
>();

function lookupOf(known: Known): Map<string, Known[number]> {
  const cached = lookups.get(known);
  if (cached && cached.size === known.length) return cached.byId;
  const byId = new Map(known.map((folder) => [folder.id, folder]));
  lookups.set(known, { size: known.length, byId });
  return byId;
}

/**
 * The fixed folder `folderId` is, or sits below, among the loaded folders: the first slot met
 * going up from the folder itself. `undefined`: no fixed folder is known above it (a folder the
 * navigation does not know included).
 */
export function nearestSlot(
  folderId: string,
  known: Known,
): FolderSlot | undefined {
  const byId = lookupOf(known);
  let current = byId.get(folderId);
  for (let depth = 0; current && depth < MAX_DEPTH; depth += 1) {
    if (current.slot) return current.slot;
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return undefined;
}
