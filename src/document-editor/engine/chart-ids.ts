/**
 * DG-268 (owner decision 2026-11-02): each chart's hidden name, its `id` attribute, which a
 * comment on the chart keeps through reorders, retitles and inserts. The visual editor gives one
 * to every chart it inserts and to a chart without one the next time it is edited (its editor
 * applied, or its size dragged); a copy (Duplicate, a paste) gets its own when its id is taken,
 * since the grammar wants each chart id once (`duplicate-id`). A source edit keeps what is
 * written.
 */
import {
  Fragment,
  Slice,
  type Node as ProseNode,
} from "@milkdown/kit/prose/model";
import { Plugin, type Transaction } from "@milkdown/kit/prose/state";
import { $prose } from "@milkdown/kit/utils";
import {
  HEADING_ID_PATTERN,
  freshChartId,
} from "../../../server/managed/document-references.mjs";
import { BRAND_BLOCK } from "../blocks/editor-node";

type Attributes = Record<string, string>;

const isChart = (node: ProseNode) =>
  node.type.name === BRAND_BLOCK && node.attrs.name === "chart";

/** A chart node's id, or null when it has none (or a malformed one). */
export function chartIdOf(node: ProseNode): string | null {
  const id = (node.attrs.attributes as Attributes | undefined)?.id;
  return typeof id === "string" && HEADING_ID_PATTERN.test(id) ? id : null;
}

/** The ids of the charts in `node`. */
export function chartIdsIn(node: ProseNode | Fragment): Set<string> {
  const ids = new Set<string>();
  node.descendants((child) => {
    if (isChart(child)) {
      const id = chartIdOf(child);
      if (id) ids.add(id);
    }
  });
  return ids;
}

/** `attributes` with a new `id` (not in `taken`) when they have none; the same object otherwise. */
export function withChartId(
  attributes: Attributes,
  taken: ReadonlySet<string>,
): Attributes {
  if (
    typeof attributes.id === "string" &&
    HEADING_ID_PATTERN.test(attributes.id)
  )
    return attributes;
  return { ...attributes, id: freshChartId(taken) };
}

/**
 * Gives every chart between `from` and `to` of `tr`'s document whose id another chart of the
 * document already has a new id (a copy's charts: the original keeps its id).
 */
export function renewChartIds(tr: Transaction, from: number, to: number) {
  const outside = new Set<string>();
  tr.doc.descendants((node, pos) => {
    if (isChart(node) && (pos < from || pos >= to)) {
      const id = chartIdOf(node);
      if (id) outside.add(id);
    }
  });
  tr.doc.nodesBetween(from, to, (node, pos) => {
    if (!isChart(node)) return;
    const id = chartIdOf(node);
    if (id && !outside.has(id)) {
      outside.add(id);
      return;
    }
    if (!id) return;
    const attributes = {
      ...(node.attrs.attributes as Attributes),
      id: freshChartId(outside),
    };
    outside.add(attributes.id!);
    tr.setNodeMarkup(pos, undefined, { ...node.attrs, attributes });
  });
}

/** The charts of `fragment` with a new id where `taken` has theirs (each id once). */
function renewedFragment(fragment: Fragment, taken: Set<string>): Fragment {
  const children: ProseNode[] = [];
  fragment.forEach((child) => {
    if (isChart(child)) {
      const id = chartIdOf(child);
      if (id && taken.has(id)) {
        const attributes = {
          ...(child.attrs.attributes as Attributes),
          id: freshChartId(taken),
        };
        taken.add(attributes.id!);
        children.push(
          child.type.create(
            { ...child.attrs, attributes },
            child.content,
            child.marks,
          ),
        );
        return;
      }
      if (id) taken.add(id);
      children.push(child);
      return;
    }
    children.push(
      child.isLeaf ? child : child.copy(renewedFragment(child.content, taken)),
    );
  });
  return Fragment.from(children);
}

/**
 * A pasted chart whose id the document already has gets a new one. A chart dragged inside the
 * editor keeps its id while it is dropped (a move leaves one chart with it); only a dropped copy
 * whose id the document still has after the drop gets a new one.
 */
export const chartIdPaste = $prose(
  () =>
    new Plugin({
      props: {
        transformPasted(slice, view) {
          if (view.dragging) return slice;
          const taken = chartIdsIn(view.state.doc);
          if (taken.size === 0) return slice;
          return new Slice(
            renewedFragment(slice.content, taken),
            slice.openStart,
            slice.openEnd,
          );
        },
      },
      appendTransaction(transactions, _old, state) {
        const at = transactions.findIndex(
          (tr) => tr.docChanged && tr.getMeta("uiEvent") === "drop",
        );
        if (at < 0) return null;
        let { from, to } = transactions[at]!.selection;
        for (const later of transactions.slice(at + 1)) {
          from = later.mapping.map(from, -1);
          to = later.mapping.map(to, 1);
        }
        const tr = state.tr;
        renewChartIds(tr, from, to);
        return tr.docChanged ? tr : null;
      },
    }),
);
