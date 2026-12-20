/**
 * DG-539: what a whiteboard scene draws, loaded with its first scene so the board's code never
 * weighs on other stories (`whiteboard-scene.tsx`).
 */
import { TileProvider } from "../../whiteboard/tiles/tile-provider";
import { WhiteboardView } from "../../whiteboard/whiteboard-view";
import type { WalkthroughPlayer } from "../../whiteboard/walkthrough-player";

export { stepName } from "../../whiteboard/walkthrough";
export { WalkthroughPlayer } from "../../whiteboard/walkthrough-player";

export interface WhiteboardSceneViewProps {
  readonly text: string;
  readonly boardId: string;
  /** The publication the board was read through, for its own pictures. */
  readonly publicationId: string | null;
  /** How placed content is read (`LoadedCanvasScene.placed`). */
  readonly placed?: "approved" | "none";
  readonly player: WalkthroughPlayer;
  /** DG-620: drawn in the audience window, without the board's zoom controls. */
  readonly projection?: boolean;
}

export function WhiteboardSceneView({
  text,
  boardId,
  publicationId,
  placed,
  player,
  projection = false,
}: WhiteboardSceneViewProps) {
  const view = (
    <WhiteboardView
      state={{ status: "ready", text }}
      stage={{ player, story: true, projection }}
    />
  );
  return (
    <div data-slot="whiteboard-scene" className="flex min-h-0 flex-1 flex-col">
      {placed === "none" ? (
        view
      ) : (
        <TileProvider
          boardId={boardId}
          publicationId={publicationId}
          approved={placed === "approved"}
        >
          {view}
        </TileProvider>
      )}
    </div>
  );
}
