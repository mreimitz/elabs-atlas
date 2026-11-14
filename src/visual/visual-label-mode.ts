import type { ArchDiagram } from "../spec/dialect/types";
import { resolveStory } from "../story/resolve-story";
import { stepsByEdge } from "../story/edge-steps";
import { visualTextWidth } from "../layout/text-width";
import {
  LABEL_INDEX_SIZE,
  labelBudget,
  type BudgetLabelData,
  type BudgetLabelMode,
} from "../edges/label-budget";

/**
 * DG-119 B2 — `labelMode` in the visual lens. The visual lens is built from the authored
 * diagram, not from the compiled edges, so it repeats the compiler's numbering rule
 * (`compile-arch.ts`): one number per distinct label text, in flow order, taken by the first
 * flow of a `numbered` mode that draws its label (a flow whose label a story marker replaces
 * takes none). Same flows, same order, same numbers, so the legend and the technical lens
 * agree with the visual edge.
 */
export interface VisualLabelMode {
  /** The authored modes only: DG-234's `overview` is the technical lens's simplified level. */
  labelMode?: Exclude<BudgetLabelMode, "overview">;
  labelIndex?: number;
}

/** The `labelMode` / `labelIndex` of each flow of `ast`, by flow index; `{}` for `inline`. */
export function visualLabelModes(ast: ArchDiagram): VisualLabelMode[] {
  const modeOf = (index: number) =>
    ast.flows[index]!.labelMode ?? ast.labelMode ?? "inline";
  const numbered = ast.flows.some((_, i) => modeOf(i) === "numbered");
  const story = numbered ? resolveStory(ast) : undefined;
  const edgeSteps = story ? stepsByEdge(story) : undefined;
  const ends = new Set([
    ...ast.zones.map((zone) => zone.id),
    ...ast.nodes.map((node) => node.id),
  ]);
  const known = (end: string) =>
    ends.has(end) || (end.includes(".") && ends.has(end.split(".")[0]!));
  // Pass 1: the compiler's numbering, over the flows that draw their label as a number.
  const indexOf = new Map<string, number>();
  const seen = new Map<string, number>();
  ast.flows.forEach((flow, i) => {
    if (!story || modeOf(i) !== "numbered" || !flow.label) return;
    if (!known(flow.from) || !known(flow.to)) return;
    const key = `${flow.from}->${flow.to}`;
    const count = (seen.get(key) ?? 0) + 1;
    seen.set(key, count);
    const id = count === 1 ? key : `${key}#${count}`;
    const walkthrough = edgeSteps!.get(id) ?? (story.explicit ? [] : undefined);
    const replaced = walkthrough
      ? walkthrough.length > 0
      : flow.step !== undefined;
    if (!replaced && !indexOf.has(flow.label))
      indexOf.set(flow.label, indexOf.size + 1);
  });
  // Pass 2: a flow takes its text's number. A text no flow draws (a story marker replaces it
  // everywhere) has none and stays inline here, as the technical lens draws it.
  return ast.flows.map((flow, i): VisualLabelMode => {
    const mode = modeOf(i);
    if (!flow.label || mode === "inline") return {};
    if (mode === "short") return { labelMode: "short" };
    const labelIndex = indexOf.get(flow.label);
    return labelIndex === undefined
      ? {}
      : { labelMode: "numbered", labelIndex };
  });
}

/**
 * The width of the label run `process: label` as drawn: the cut `short` lines (the longest
 * one) or the circled index, from the rule module the technical lens draws and measures by;
 * the whole text, as before, for `inline`.
 */
export function visualLabelRunWidth(
  label: string | undefined,
  process: string | undefined,
  mode?: BudgetLabelData,
): number {
  const budget = labelBudget({ ...mode, label });
  if (!budget)
    return visualTextWidth([process, label].filter(Boolean).join(": "));
  const own =
    budget.mode === "short"
      ? Math.max(...budget.lines.map((line) => visualTextWidth(line)))
      : LABEL_INDEX_SIZE;
  return (process ? visualTextWidth(`${process}: `) : 0) + own;
}
