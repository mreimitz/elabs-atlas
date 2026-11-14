/**
 * DG-174 — stories over an illustration (docs/dialect-v2.md §14). React-free.
 *
 * The whole figure is one node (`illustration/figure`), so every step lights that node and names
 * the drawing's parts it holds (`ResolvedStoryStep.parts`, keyed by the figure's id; the inline
 * drawing's runtime highlights them, as for DG-173 inline illustrations). A target names an
 * element (its part), `<element>#<part>` (a layer or ring segment) or an arrow by its dialect id
 * (the part the compile drew it as). Callouts pin to the figure and light the element they name.
 * Targets were checked by the dialect (`unknown-story-target`), so one the drawing does not hold
 * (an arrow it could not draw) is skipped here, never reported twice.
 */
import { illustrationTarget } from "../spec/dialect/validate-illustration";
import type { ArchDiagram } from "../spec/dialect/types";
import type { FlowSpec } from "../spec/flow-spec/types";
import {
  ILLUSTRATION_FIGURE_TYPE,
  type IllustrationFigureData,
} from "../spec/flow-spec/illustration";
import type { ResolvedStory, ResolvedStoryStep } from "./types";

/** The step player's default length of one step, as for architecture stories. */
const DEFAULT_DURATION = 8;

/** The part ids one story target lights, in the figure's drawing. */
export function illustrationTargetParts(
  data: Pick<IllustrationFigureData, "illustration" | "arrowParts">,
  target: string,
): string[] {
  const named = illustrationTarget(data.illustration, target);
  if (!named) return [];
  if (named.kind === "arrow") {
    const part = data.arrowParts[named.arrow];
    return part ? [part] : [];
  }
  return [named.part ?? named.element];
}

export function resolveIllustrationStory(
  ast: ArchDiagram,
  spec: FlowSpec,
): ResolvedStory {
  const figure = spec.nodes.find((n) => n.type === ILLUSTRATION_FIGURE_TYPE);
  const data = figure?.data as unknown as IllustrationFigureData | undefined;
  const steps: ResolvedStoryStep[] = [];
  for (const [index, authored] of (ast.story?.steps ?? []).entries()) {
    const into: ResolvedStoryStep = {
      id: `story:${index}`,
      title: authored.title,
      duration: authored.duration ?? DEFAULT_DURATION,
      camera: "fit",
      nodeIds: [],
      edgeIds: [],
      callouts: [],
      follow: [],
    };
    if (authored.text !== undefined) into.text = authored.text;
    if (figure && data) {
      const parts: string[] = [];
      for (const target of authored.targets)
        parts.push(...illustrationTargetParts(data, target));
      for (const callout of authored.callouts) {
        const lit = illustrationTargetParts(data, callout.at);
        if (!lit.length) continue;
        parts.push(...lit);
        into.callouts.push({ at: figure.id, text: callout.text });
      }
      if (parts.length || into.callouts.length) into.nodeIds = [figure.id];
      if (parts.length) into.parts = { [figure.id]: [...new Set(parts)] };
    }
    steps.push(into);
  }
  return { explicit: ast.story !== undefined, steps, issues: [] };
}
