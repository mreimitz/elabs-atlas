import { useReactFlow } from "../compat/flow";
// P4: viewport portal is the supported React Flow projection seam, not re-exported by flow;
// `useNodes` neither (DG-138: a picture's pins follow the laid-out nodes).
import { useNodes, ViewportPortal } from "@xyflow/react";
import { calloutLetter } from "./callout-letter";
import { visibleStoryTarget } from "./visible-targets";
import { useStory } from "./story-store";
import { pinLeft } from "./story-nav";
import {
  CALLOUT_PIN_HALF_WIDTH,
  CALLOUT_PIN_HEIGHT,
  sequenceStepFrame,
} from "./sequence-story"; // DG-92
import { SEQ_PARTICIPANT_TYPE } from "../spec/flow-spec/sequence";
import type { ResolvedStoryStep } from "./types";

/** What the pins of one step need: its flows (a sequence step's rows) and its callouts. */
export type CalloutStep = Pick<ResolvedStoryStep, "edgeIds" | "callouts">;

/** Lettered pins keep lengthy prose in the bounded caption, outside the moving graph. */
export function StoryCallouts() {
  const step = useStory((s) =>
    s.index === null ? undefined : s.story.steps[s.index],
  );
  if (!step?.callouts.length) return null;
  return <StoryCalloutPins step={step} />;
}

/**
 * DG-138: the same pins for a picture of one step (a document's story figure), from the step it
 * is given rather than the story store, and kept in the picture (the page's pins are left out of
 * an export). Re-drawn as the canvas's nodes are laid out, so they stand on their final boxes.
 */
export function StoryPicturePins({ step }: { step: CalloutStep }) {
  useNodes();
  if (!step.callouts.length) return null;
  return <StoryCalloutPins step={step} inPicture />;
}

/**
 * The lettered pins of `step` on the canvas around them. Store-free. `inPicture`: drawn into
 * an export of the canvas (a story figure); otherwise marked as left out of it, as the page's
 * pins always were.
 */
export function StoryCalloutPins({
  step,
  inPicture = false,
}: {
  step: CalloutStep;
  inPicture?: boolean;
}) {
  const { getInternalNode, getNodes, getEdges } = useReactFlow();
  // DG-92: a sequence step frames its message rows, far below the participant headers; its
  // pins stand on their lifelines just above that frame (which the camera keeps in view).
  const row = sequenceStepFrame(step.edgeIds, getEdges());
  return (
    <ViewportPortal>
      <div
        data-diagram-export={inPicture ? undefined : "exclude"}
        data-slot="story-callouts"
        className="pointer-events-none absolute inset-0"
        // Above every node and edge label (labels sit at 1000): a pin standing on a lifeline
        // must not disappear under a fragment frame, a note or a message label (DG-92).
        style={{ zIndex: 1001 }}
        aria-hidden="true"
      >
        {step.callouts.map((callout, index) => {
          const visible = visibleStoryTarget(callout.at, getNodes());
          const node = visible ? getInternalNode(visible.id) : undefined;
          if (!node || node.hidden) return null;
          const { x, y } = node.internals.positionAbsolute;
          const width = node.measured.width ?? node.width ?? 0;
          const top =
            row && node.type === SEQ_PARTICIPANT_TYPE
              ? row.y - CALLOUT_PIN_HEIGHT
              : y - CALLOUT_PIN_HEIGHT;
          return (
            <div
              key={`${callout.at}:${index}`}
              data-slot="story-callout-pin"
              className="absolute flex flex-col items-center"
              style={{
                // Right end of the node: the step markers stand from its left (never covered).
                left:
                  node.type === SEQ_PARTICIPANT_TYPE
                    ? x + width / 2 - CALLOUT_PIN_HALF_WIDTH
                    : pinLeft(x, width, index, CALLOUT_PIN_HALF_WIDTH),
                top,
              }}
            >
              <span className="flex size-6 items-center justify-center rounded-full border-2 border-primary bg-background text-meta font-semibold text-primary">
                {calloutLetter(index)}
              </span>
              <span className="h-3 border-s border-primary" />
            </div>
          );
        })}
      </div>
    </ViewportPortal>
  );
}
