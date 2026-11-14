/**
 * DG-162: inserting a brand block from the visual editor's Insert menu. Kept apart from the node
 * schema (`editor-node.ts`), which the engine's schema list imports: the structure helpers this
 * uses import that list in turn.
 */
import type { EditorState, Transaction } from "@milkdown/kit/prose/state";
import { insertBlockAfter } from "../engine/structure";
import {
  BRAND_BLOCK_NAMES,
  BRAND_BLOCK_STARTERS,
  type BrandBlockName,
} from "./brand-blocks";
import { chartIdsIn, withChartId } from "../engine/chart-ids";
import { markFreshChart } from "./fresh-charts";
import {
  BRAND_BLOCK,
  BRAND_BLOCK_ICONS,
  BRAND_BLOCK_LABELS,
} from "./editor-node";

/** Inserts a new block of `name` with its starter content after the selected block. */
export function insertBrandBlock(
  state: EditorState,
  name: BrandBlockName,
): Transaction | null {
  const type = state.schema.nodes[BRAND_BLOCK];
  if (!type) return null;
  const { attributes, body } = BRAND_BLOCK_STARTERS[name];
  // DG-268: a new chart has its hidden name from the start.
  const node = type.create({
    name,
    attributes:
      name === "chart"
        ? withChartId({ ...attributes }, chartIdsIn(state.doc))
        : { ...attributes },
    body,
  });
  // DG-196: a chart opens its editor on Type once it is in the page.
  if (name === "chart") markFreshChart(node);
  return insertBlockAfter(state, node, "node");
}

/** The Insert menu's brand block choices: their ids, labels and icons. */
export const BRAND_BLOCK_INSERTS = BRAND_BLOCK_NAMES.map((name) => ({
  name,
  id: `insert-${name}`,
  label: BRAND_BLOCK_LABELS[name],
  icon: BRAND_BLOCK_ICONS[name],
}));
