/**
 * DG-191 (caret jump found 2026-10-26): a save gives every heading without an id its `{#id}`
 * (DG-137) and writes that text back into the editor. Replacing the whole document for it would
 * move the caret to the end while the person types; instead the ids are set on the headings in
 * place. Only a text that parses to the same document apart from heading ids counts; anything
 * else is an outside change the editor replaces as before.
 */
import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import type { EditorState, Transaction } from "@milkdown/kit/prose/state";
import { Transform } from "@milkdown/kit/prose/transform";

const isHeading = (node: ProseNode) => node.type.name === "heading";

/** Each heading's id (`atlasId`), in document order. */
export function headingIdsOf(doc: ProseNode): (string | null)[] {
  const ids: (string | null)[] = [];
  doc.descendants((node) => {
    if (isHeading(node))
      ids.push(
        typeof node.attrs.atlasId === "string" ? node.attrs.atlasId : null,
      );
  });
  return ids;
}

function withoutHeadingIds(doc: ProseNode): ProseNode {
  const transform = new Transform(doc);
  doc.descendants((node, pos) => {
    if (isHeading(node) && node.attrs.atlasId != null)
      transform.setNodeMarkup(pos, undefined, {
        ...node.attrs,
        atlasId: null,
      });
  });
  return transform.doc;
}

/**
 * The heading ids of `next` when it is `previous` with only heading ids changed (both parsed by
 * the editor's own pipeline), or null when anything else differs.
 */
export function headingIdRewrite(
  previous: ProseNode,
  next: ProseNode,
): (string | null)[] | null {
  return withoutHeadingIds(previous).eq(withoutHeadingIds(next))
    ? headingIdsOf(next)
    : null;
}

/**
 * Sets `ids` on the headings of `state`'s document, in order, without moving the selection and
 * outside the undo history (the ids are the save's, not the person's edit). Null when the
 * document's headings are not as many as `ids`.
 */
export function setHeadingIds(
  state: EditorState,
  ids: readonly (string | null)[],
): Transaction | null {
  const headings: { node: ProseNode; pos: number }[] = [];
  state.doc.descendants((node, pos) => {
    if (isHeading(node)) headings.push({ node, pos });
  });
  if (headings.length !== ids.length) return null;
  const tr = state.tr;
  headings.forEach(({ node, pos }, index) => {
    const id = ids[index] ?? null;
    if ((node.attrs.atlasId ?? null) !== id)
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, atlasId: id });
  });
  return tr.setMeta("addToHistory", false);
}
