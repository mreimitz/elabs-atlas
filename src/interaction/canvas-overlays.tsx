import { FlowAnimationControl } from "../particles/animation-control";
import type { Node } from "../compat/flow";
import { Panel } from "../compat/flow";
import { Button } from "@elabs-ai/components-ui";
import { Minimize2 } from "lucide-react";
import { useHash } from "../routes/use-hash";
import { DetailsCard } from "./details-card";
import { exitPresentation, isPresenting } from "./presentation-mode";
import { StoryBar } from "../story/story-bar";
import { CommentMarkLayer } from "../comments/marks/mark-layer";
import { FigureReturnControl } from "./figure-return-control"; // DG-285 A18

/** The overlays' strings, in one place (`conventions/i18n-strings`). */
const OVERLAY_LABELS = {
  exit: "Exit presentation",
} as const;

export interface InteractionOverlaysProps {
  /** The canvas's nodes (DiagramCanvas's state), for the details card. */
  nodes: readonly Node[];
  canvasOnly?: boolean;
  /**
   * DG-290: the canvas is a story scene. The story's own controls lead (RS-26 study 5): no
   * comment marks, step player, figure return or presentation controls; the details card stays.
   */
  storyScene?: boolean;
}

/** The way out of presentation mode: the gray plate (DG-164 S5), never an outline. Exported for
 * the tests. */
export function ExitButton() {
  return (
    <Button variant="secondary" size="sm" onClick={exitPresentation}>
      <Minimize2 aria-hidden="true" />
      {OVERLAY_LABELS.exit}
    </Button>
  );
}

/** Details and stories stay with the canvas; presentation controls occupy the top-right
 * corner. All interactive overlays are excluded from exported diagram pictures. */
export function InteractionOverlays({
  nodes,
  canvasOnly = false,
  storyScene = false,
}: InteractionOverlaysProps) {
  const presenting = isPresenting(useHash());
  const chrome = !canvasOnly && !storyScene;
  return (
    <>
      <DetailsCard nodes={nodes} />
      {chrome && <CommentMarkLayer />}
      {chrome && <StoryBar />}
      {chrome && <FigureReturnControl />}
      {presenting && chrome ? (
        <Panel
          position="top-right"
          data-slot="presentation-controls"
          data-diagram-export="exclude"
        >
          <div className="flex items-center gap-2 rounded-lg border border-border bg-surface-elevated p-1">
            <FlowAnimationControl />
            <ExitButton />
          </div>
        </Panel>
      ) : null}
    </>
  );
}
