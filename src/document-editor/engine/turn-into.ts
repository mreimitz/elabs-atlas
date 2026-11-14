/**
 * DG-193: "Turn into" for a whitepaper block, the one list of choices the block handle's menu
 * shows (and DG-194's bubble toolbar is to show). A block turns only into another variant of its
 * own family: the Insert menu's entries that write the same directive (`WHITEPAPER_INSERTS`), so
 * a Band offers Dark band, Teal band and Light band, a Quote its dark-band quote, a Feature grid
 * its list. A variant differs from its siblings only in the keys the family's entries write
 * (a band's `tone`; a feature grid's `columns` and `layout`): turning sets those keys to the
 * variant's values, removes the ones it does not write, and keeps every other key and the whole
 * body. A variant that stands only at the top level (a dark-band quote) is offered only there.
 * One transaction, so one undo.
 */
import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import type { EditorState, Transaction } from "@milkdown/kit/prose/state";
import { CONTAINER, type DirectiveAttributes } from "./schema";
import {
  WHITEPAPER_INSERTS,
  isTopLevelOnly,
  withAttribute,
  type WhitepaperInsert,
  type WhitepaperInsertId,
} from "./whitepaper";

export interface TurnIntoChoice {
  id: WhitepaperInsertId;
  label: string;
  /** The block already is this variant. */
  current: boolean;
}

/** The variants of the directive `name`, in the Insert menu's order; empty for a single one. */
export function turnIntoFamily(name: string): readonly WhitepaperInsert[] {
  const family = WHITEPAPER_INSERTS.filter((entry) => entry.name === name);
  return family.length > 1 ? family : [];
}

/** The keys a family's variants set: the only keys turning changes. */
function familyKeys(family: readonly WhitepaperInsert[]): string[] {
  return [...new Set(family.flatMap((entry) => Object.keys(entry.attributes)))];
}

function isVariant(
  attributes: DirectiveAttributes,
  variant: WhitepaperInsert,
  keys: readonly string[],
): boolean {
  return keys.every(
    (key) => (attributes[key] ?? "") === (variant.attributes[key] ?? ""),
  );
}

/**
 * The choices for the block `node` at `depth` (1 is the top level): the other variants of its
 * family, the current one marked; empty when the block has no family.
 */
export function turnIntoChoices(
  node: ProseNode,
  depth: number,
): TurnIntoChoice[] {
  if (node.type.name !== CONTAINER) return [];
  const family = turnIntoFamily(String(node.attrs.name));
  if (family.length === 0) return [];
  const attributes = (node.attrs.attributes ?? {}) as DirectiveAttributes;
  const keys = familyKeys(family);
  return family
    .filter(
      (variant) =>
        depth === 1 || !isTopLevelOnly(variant.name, variant.attributes),
    )
    .map((variant) => ({
      id: variant.id,
      label: variant.label,
      current: isVariant(attributes, variant, keys),
    }));
}

/** The attributes after turning a block of `name` into the variant `id`, or null. */
export function turnedAttributes(
  name: string,
  attributes: DirectiveAttributes,
  id: WhitepaperInsertId,
): DirectiveAttributes | null {
  const family = turnIntoFamily(name);
  const variant = family.find((entry) => entry.id === id);
  if (!variant) return null;
  let next = attributes;
  for (const key of familyKeys(family))
    next = withAttribute(next, key, variant.attributes[key] ?? "");
  return next;
}

/** The transaction that turns the block at `pos` into the variant `id`, or null. */
export function turnInto(
  state: EditorState,
  pos: number,
  id: WhitepaperInsertId,
): Transaction | null {
  const node = state.doc.nodeAt(pos);
  if (!node || node.type.name !== CONTAINER) return null;
  const depth = state.doc.resolve(pos).depth + 1;
  if (!turnIntoChoices(node, depth).some((choice) => choice.id === id))
    return null;
  const attributes = (node.attrs.attributes ?? {}) as DirectiveAttributes;
  const next = turnedAttributes(String(node.attrs.name), attributes, id);
  if (!next) return null;
  return state.tr.setNodeMarkup(pos, undefined, {
    ...node.attrs,
    attributes: next,
  });
}
