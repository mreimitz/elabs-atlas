// DG-96 T4 — one module graph for scripts/tests/tree-reorder.test.mjs.
import {
  readTree,
  reorderTreeChildren,
  type TreeEditResult,
} from "../../../src/spec/dialect/tree-edit";

export { readTree, reorderTreeChildren };

/**
 * Test helper (DG-96 T4b: the canvas writes whole orders, so this is no longer product code): node
 * `id` moved to position `toIndex` (0-based) of its own list, the others keeping their order,
 * through `reorderTreeChildren`.
 */
export function moveTreeNode(
  text: string,
  id: string,
  toIndex: number,
): TreeEditResult {
  const view = readTree(text);
  if (typeof view === "string") return { error: view };
  const node = view.nodes.find((n) => n.id === id && n.hidden === undefined);
  if (!node) return { error: `"${id}" is not a node of this tree.` };
  const list = node.path.replace(/\[\d+\]$/, "");
  const siblings = view.nodes
    .filter((n) => n.path.replace(/\[\d+\]$/, "") === list)
    .map((n) => n.id);
  if (!Number.isInteger(toIndex) || toIndex < 0 || toIndex >= siblings.length)
    return { error: `Position ${toIndex + 1} is out of range.` };
  const order = siblings.filter((sibling) => sibling !== id);
  order.splice(toIndex, 0, id);
  const parent = node.parent === undefined ? null : view.nodes[node.parent]!.id;
  return reorderTreeChildren(view, parent, order);
}
export { reorderChildren } from "../../../src/spec/dialect/marketecture-edit";
export { compileText } from "../../../src/state/compile-text";
export { structureKey } from "../../../src/state/pipeline";
export { checkText } from "../../../src/spec/check-text";
export {
  treeReorderEdit,
  treeReorderText,
} from "../../../src/layout/layout-edits";
export {
  cardsPutBack,
  treeCardOf,
  guideFor,
  treeCardDescription,
  treeDocKey,
  treeReorder,
  watchRelease,
  writeTreeChange,
} from "../../../src/layout/use-tree-reorder";
// DG-96 T4c: the shared card keys (Alt + arrow claimed only where it reorders).
export {
  ALT_ARROW_REORDER_KINDS,
  ALT_ARROW_WIDGETS,
  TEXT_ENTRY,
  LAYOUT_PROMPT,
  LAYOUT_PROMPT_CLASS,
  altArrowReorders,
  canvasAltArrow,
  cardOf,
  claimCardAltArrow,
  claimHeldAltArrow,
  claimPromptAltArrow,
  claimWindowAltArrow,
  dropHeldAltArrow,
  heldAltArrow,
  listenForAltArrows,
  releaseHeldAltArrow,
} from "../../../src/interaction/card-keys";
export { diagramStore } from "../../../src/state/diagram-store";
export { DIAGRAM_KINDS } from "../../../src/spec/dialect/types";
export {
  treeDropIndex,
  treeGuide,
  treeNudge,
  treeSlots,
  treeMoveAnnouncement,
  treeDragClamp,
  treeAxisOf,
} from "../../../src/layout/tree-reorder-plan";
export { familyFor, layoutWithFamily } from "../../../src/layout/families";
export { measureProbe } from "../../../src/layout/measure-probe";
export { TREE_NODE_DEFAULTS } from "../../../src/nodes/tree/tree-data";
export {
  DRILL_KIND_ICON,
  drillMarkIcon,
  drillRefOf,
} from "../../../src/interaction/drill-refs";
export { bundledCatalog } from "../../../src/catalog/catalog-bundle";
export { ICON_NAMES } from "../../../src/icons/icon-names";
export { LUCIDE_NAMES } from "../../../src/icons/lucide-names";
