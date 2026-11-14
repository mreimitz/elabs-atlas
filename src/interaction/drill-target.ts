import {
  buildComponentTable,
  type ComponentFiles,
} from "../spec/compose/resolver";
import type { ArchDiagram } from "../spec/dialect";
import type { CatalogLookup } from "../spec/dialect/catalog-refs";
import { marketectureItems, refFileOf } from "../spec/dialect/ids";

type RefHolder = {
  id: string;
  ref?: string;
  title?: string;
  label?: string;
  unwritten?: readonly string[];
};
/**
 * The element `id` names in `scope`: a node, a participant, a region or tile, (DG-94 P4d) a
 * process step, or (DG-96 T3) a tree node. A drill-in inside an inline expansion has a dotted id (`host.sub`), which the
 * `&into=` chain reads as two hops: through the expanded host's process, then its subprocess.
 */
function holderOf(scope: ArchDiagram, id: string): RefHolder | undefined {
  const holders: readonly RefHolder[] = scope.sequence
    ? scope.sequence.participants
    : scope.marketecture
      ? marketectureItems(scope.marketecture.regions)
      : scope.process
        ? scope.process.steps
        : scope.tree
          ? // DG-96 T3: a drawn tree node (a repeated id or one past the depth cap is not drawn).
            scope.tree.nodes.filter((node) => node.hidden === undefined)
          : scope.nodes;
  return holders.find((holder) => holder.id === id);
}
/** What the element calls itself, unless the referenced document supplied it. */
function crumbTitle(holder: RefHolder, supplied: string): string {
  const own = holder.title ?? holder.label;
  return own === undefined ||
    holder.unwritten?.includes("title") ||
    holder.unwritten?.includes("label")
    ? supplied
    : own;
}

export interface DrillCrumb {
  id: string;
  title: string;
  path: string;
}
export type DrillTarget =
  | { crumbs: DrillCrumb[]; path: string; text: string }
  | { crumbs: DrillCrumb[]; error: string };
/**
 * DG-93 D4b: the most hops an `&into=` chain holds. Navigation-only links may point both ways
 * (owner decision 2026-10-05), so a reader can bounce A → M → A → … and a chain may name the same
 * document more than once; this bound keeps the URL finite. `boundDrillChain` keeps a new hop
 * within it by cutting out the oldest loop, never by showing an error.
 */
export const MAX_DRILL_HOPS = 16;

/** Each hop of `chain` resolved from `ast`, repeats allowed; stops at the first broken hop. */
function walk(
  ast: ArchDiagram,
  files: ComponentFiles,
  catalog: CatalogLookup,
  iconNames: ReadonlySet<string>,
  chain: readonly string[],
): { crumbs: DrillCrumb[]; error?: string } {
  const crumbs: DrillCrumb[] = [];
  // DG-93 D4b: a drill-in resolves one level deep (the resolver walks no navigation refs), so
  // each step reads the references of the document it stands in. A document may recur: every
  // hop is resolved from the one before it, so the walk is as long as the chain and no longer.
  let table = buildComponentTable(ast, files, { catalog, iconNames });
  let scope = ast;
  for (const id of chain) {
    // DG-93 D4b: a step goes through a node, or a participant, region or tile of any kind.
    const node = holderOf(scope, id);
    const path = node?.ref ? refFileOf(node.ref) : undefined;
    if (!node || !path)
      return {
        crumbs,
        error: `The diagram reference “${id}” is no longer here.`,
      };
    const entry = table.get(path);
    if (!entry || entry.status !== "ok")
      return {
        crumbs,
        error: `The referenced diagram “${path}” is unavailable${entry ? ` (${entry.status})` : ""}.`,
      };
    crumbs.push({ id, title: crumbTitle(node, entry.title), path });
    scope = entry.ast;
    table = buildComponentTable(scope, files, { catalog, iconNames });
  }
  return { crumbs };
}

/** Resolve ids against actual reference instances, never concatenate untrusted paths. */
export function resolveDrillTarget(
  ast: ArchDiagram,
  files: ComponentFiles,
  catalog: CatalogLookup,
  iconNames: ReadonlySet<string>,
  chain: readonly string[],
): DrillTarget {
  if (!chain.length || chain.length > MAX_DRILL_HOPS)
    return { crumbs: [], error: "This inspection path is not valid." };
  const walked = walk(ast, files, catalog, iconNames, chain);
  if (walked.error) return { crumbs: walked.crumbs, error: walked.error };
  const { crumbs } = walked;
  const path = crumbs.at(-1)!.path;
  const file = files.get(path);
  return file && "text" in file
    ? { crumbs, path, text: file.text }
    : { crumbs, error: `The referenced diagram “${path}” is unavailable.` };
}

/**
 * `chain` (a new hop just added) kept within `MAX_DRILL_HOPS`: while it is too long, the oldest
 * loop is cut out, the hops between a document and its next visit (the root document, at `root`,
 * counts as the first). The chain still resolves to the same document, and every hop it keeps
 * still steps back through Escape and the breadcrumb. A chain under the bound comes back as it
 * is. Null when no loop is left to cut (more than `MAX_DRILL_HOPS` different documents deep) or
 * a hop does not resolve: the caller then does not navigate.
 */
export function boundDrillChain(
  ast: ArchDiagram,
  root: string | null,
  files: ComponentFiles,
  catalog: CatalogLookup,
  iconNames: ReadonlySet<string>,
  chain: readonly string[],
): string[] | null {
  if (chain.length <= MAX_DRILL_HOPS) return [...chain];
  const walked = walk(ast, files, catalog, iconNames, chain);
  if (walked.error) return null;
  const ids = [...chain];
  // docs[k]: the document shown after k hops (docs[0] is the root).
  const docs: (string | null)[] = [root, ...walked.crumbs.map((c) => c.path)];
  while (ids.length > MAX_DRILL_HOPS) {
    let cut: [number, number] | null = null;
    for (let i = 0; i < docs.length && !cut; i++)
      for (let j = i + 1; j < docs.length; j++)
        if (docs[i] !== null && docs[i] === docs[j]) {
          cut = [i, j];
          break;
        }
    if (!cut) return null;
    const [i, j] = cut;
    ids.splice(i, j - i);
    docs.splice(i + 1, j - i);
  }
  return ids;
}
