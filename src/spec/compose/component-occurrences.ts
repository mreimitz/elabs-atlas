/**
 * Catalog occurrences a published component may replace (DG-93 D4b, DG-110). One implementation
 * for local mode (`server/components-fs.mjs`, through `src/server-surface.ts`) and hosted mode
 * (`server/managed/component-services.mjs`, through the private content engine), so both offer
 * the same occurrences and block the same ones.
 *
 * Pure: the caller supplies `check`, its own catalog-aware `checkText` for one text. Nothing here
 * reads files, the catalog or the network.
 */
import { isScalar, parseDocument } from "yaml";
import { pathSegments } from "../dialect/write-back";

/** The part of a checked diagram the occurrence search reads. */
interface Holder {
  readonly id: string;
  readonly path: string;
  readonly ref?: string;
  readonly title?: string;
  readonly label?: string;
  readonly [key: string]: unknown;
}
interface RegionLike extends Holder {
  readonly children: readonly (Holder & { readonly item?: string })[];
}
export interface OccurrenceAst {
  readonly nodes: readonly Holder[];
  readonly sequence?: { readonly participants?: readonly Holder[] } | null;
  readonly marketecture?: { readonly regions?: readonly RegionLike[] } | null;
}
export type OccurrenceCheck = (text: string) => {
  readonly ast?: OccurrenceAst | null;
};

export interface ComponentOccurrence {
  readonly id: string;
  readonly title: string;
  readonly start: number;
  readonly end: number;
  readonly ref: string;
  /** Why this occurrence needs a manual edit, or null when it may be replaced. */
  readonly blocked: string | null;
}

/** A replacement problem with a message for the person (never a stack trace). */
export class OccurrenceError extends Error {
  override readonly name = "OccurrenceError";
}

type Kind = "node" | "participant" | "region" | "tile";

/**
 * The elements a replacement may retarget, beside nodes: a sequence participant and a
 * marketecture region or tile, matched by the same rule (the `ref` names the component's catalog
 * entry). `kind` decides which visible fields a swap must keep (`VISIBLE`).
 */
function refHolders(ast: OccurrenceAst) {
  const out: { item: Holder; kind: Kind }[] = ast.nodes.map((item) => ({
    item,
    kind: "node",
  }));
  for (const item of ast.sequence?.participants ?? [])
    out.push({ item, kind: "participant" });
  const visit = (region: RegionLike) => {
    out.push({ item: region, kind: "region" });
    for (const child of region.children)
      if (child.item === "region") visit(child as unknown as RegionLike);
      else if (child.item === "tile") out.push({ item: child, kind: "tile" });
  };
  for (const region of ast.marketecture?.regions ?? []) visit(region);
  return out;
}

/**
 * What a reader sees of each element and a `ws/` ref does not supply (it supplies nothing to a
 * participant, region or tile; dialect v2 section 8.9). A node is not listed: its `ws/` ref
 * supplies title and icon from the component.
 */
const VISIBLE: Partial<Record<Kind, readonly string[]>> = {
  participant: ["title", "icon", "type"],
  region: ["title", "icon"],
  tile: ["label", "caption", "icon"],
};

/**
 * Why swapping this element's catalog ref for `wsRef` would change the picture, or null. The
 * dialect itself decides (the text with only this ref swapped, checked against the same catalog):
 * the derived id (section 8.5: a region's comes from its written title, else the ref; a tile's
 * from the ref) and every visible field the catalog supplied.
 */
function swapLoss(
  text: string,
  holder: { item: Holder; kind: Kind },
  range: readonly [number, number],
  wsRef: string,
  check: OccurrenceCheck,
) {
  const lost = VISIBLE[holder.kind];
  if (!lost || !wsRef) return null;
  const swapped =
    text.slice(0, range[0]) + JSON.stringify(wsRef) + text.slice(range[1]);
  const after = check(swapped).ast;
  const twin = after
    ? refHolders(after).find((h) => h.item.path === holder.item.path)?.item
    : undefined;
  if (!twin) return "This reference needs a manual edit.";
  const reasons: string[] = [];
  if (twin.id !== holder.item.id)
    reasons.push(
      "This id comes from the reference; write an id first, then replace the reference.",
    );
  const gone = lost.filter(
    (key) =>
      JSON.stringify(holder.item[key] ?? null) !==
      JSON.stringify(twin[key] ?? null),
  );
  if (gone.length)
    reasons.push(
      `The catalog supplies this ${holder.kind}'s ${gone.join(", ")}, which a ws/ reference does not; write ${gone.length === 1 ? "it" : "them"} first, then replace the reference.`,
    );
  return reasons.length ? reasons.join(" ") : null;
}

/**
 * Every element of `text` whose `ref` is one of `names`, with its exact source range and the
 * reason it is blocked, if any. Throws `OccurrenceError` for text that cannot be indexed.
 */
export function componentOccurrences(
  text: string,
  names: ReadonlySet<string>,
  wsRef: string,
  check: OccurrenceCheck,
): ComponentOccurrence[] {
  const doc = parseDocument(text),
    found: ComponentOccurrence[] = [];
  if (doc.errors.length)
    throw new OccurrenceError("Invalid YAML must be fixed before replacement.");
  const ast = check(text).ast;
  if (!ast) throw new OccurrenceError("The diagram could not be indexed.");
  for (const holder of refHolders(ast)) {
    const node = holder.item;
    if (typeof node.ref !== "string" || !names.has(node.ref)) continue;
    const ref = doc.getIn([...pathSegments(node.path), "ref"], true);
    const [start, end] =
      isScalar(ref) && ref.range ? [ref.range[0], ref.range[1]] : [-1, -1];
    found.push({
      id: node.id,
      title: (holder.kind === "tile" ? node.label : node.title) || node.id,
      start,
      end,
      ref: node.ref,
      blocked:
        !isScalar(ref) || ref.anchor
          ? "Anchored or aliased references need a manual edit."
          : swapLoss(text, holder, [start, end], wsRef, check),
    });
  }
  return found;
}
