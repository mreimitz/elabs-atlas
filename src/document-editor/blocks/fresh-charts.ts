/**
 * DG-196: the charts just inserted from the Insert menu, by their node. A chart's view that finds
 * its node here opens the chart editor in its insert mode (on Type, with Insert chart); the view
 * forgets it once the editor closes. A node changed since (an edit, an undo) is a new node.
 * Apart from the insert command so the chart's view reads it without importing the engine.
 */
import type { Node as ProseNode } from "@milkdown/kit/prose/model";

const FRESH_CHARTS = new WeakSet<ProseNode>();

/** Marks `node` as a chart about to be inserted from the menu. */
export const markFreshChart = (node: ProseNode) => {
  FRESH_CHARTS.add(node);
};

/** Whether `node` is a chart just inserted from the menu whose editor has not closed yet. */
export const isFreshChart = (node: ProseNode) => FRESH_CHARTS.has(node);

/** The chart's editor closed: it is an ordinary chart from now on. */
export const forgetFreshChart = (node: ProseNode) => {
  FRESH_CHARTS.delete(node);
};
