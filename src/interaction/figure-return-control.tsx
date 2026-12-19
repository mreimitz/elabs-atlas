/**
 * DG-285 (RS-24 A18): "Back to <document> · Figure <n>" in the canvas's top-right corner, when
 * the diagram was opened from a document's figure (`figure-return.ts`). A floating panel like
 * the presentation controls, so a fit keeps nodes out from under it and no exported picture
 * carries it. Both lenses draw it in their own chrome; presenting has its own controls there.
 */
import { ArrowLeft } from "lucide-react";
import { Button } from "@elabs-ai/components-ui";
import { Panel } from "../compat/flow";
import { useRoute } from "../routes/use-hash";
import {
  FIGURE_RETURN_LABELS,
  returnToFigure,
  useFigureReturn,
  type ActiveFigureReturn,
} from "./figure-return";

/** The return the shown diagram offers, when it is shown in the workspace (not presented). */
export function useFigureReturnHere(): ActiveFigureReturn | null {
  const route = useRoute();
  const path =
    route.kind === "doc" && !route.present && !route.canvasOnly
      ? route.path
      : null;
  return useFigureReturn(path);
}

export function FigureReturnControl() {
  const active = useFigureReturnHere();
  if (!active) return null;
  const label = FIGURE_RETURN_LABELS.back(active.title, active.figure);
  return (
    <Panel
      position="top-right"
      data-slot="figure-return"
      data-diagram-export="exclude"
      className="max-w-[calc(100%-2rem)] @3xl:max-w-[16rem]"
    >
      <Button
        // DG-164 S5: a labelled control that is not the accent is the gray plate.
        variant="secondary"
        size="sm"
        title={label}
        onClick={returnToFigure}
        className="max-w-full [@media(pointer:coarse)]:h-11"
      >
        <ArrowLeft aria-hidden="true" />
        <span className="min-w-0 truncate">{label}</span>
      </Button>
    </Panel>
  );
}
