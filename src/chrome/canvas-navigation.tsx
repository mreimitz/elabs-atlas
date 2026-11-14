import { cn } from "@elabs-ai/components-ui";
// P4: library gap — flow does not re-export `useStore` or the `ReactFlowState` type.
import { useStore, type ReactFlowState } from "@xyflow/react";
import { FlowMiniMap, Panel, ZoomControls } from "../compat/flow";

/** Screen pixels a node may cross the pane edge by and still count as shown (rounding). */
const SHOWN_SLACK = 1;

/** Every shown node lies inside the pane, so the map would only repeat the canvas. */
function wholeDiagramShown(state: ReactFlowState): boolean {
  const {
    width,
    height,
    transform: [x, y, zoom],
    nodeLookup,
  } = state;
  if (!width || !height) return true;
  for (const node of nodeLookup.values()) {
    if (node.hidden) continue;
    const { x: left, y: top } = node.internals.positionAbsolute;
    const right =
      left + (node.measured.width ?? node.width ?? node.initialWidth ?? 0);
    const bottom =
      top + (node.measured.height ?? node.height ?? node.initialHeight ?? 0);
    if (
      left * zoom + x < -SHOWN_SLACK ||
      top * zoom + y < -SHOWN_SLACK ||
      right * zoom + x > width + SHOWN_SLACK ||
      bottom * zoom + y > height + SHOWN_SLACK
    )
      return false;
  }
  return true;
}

/**
 * One navigation panel; compact canvases keep just the zoom and fit controls. The map shows
 * only while part of the diagram is off-screen (owner, 2026-10-11).
 */
export function CanvasNavigation({ onFitView }: { onFitView?: () => void }) {
  const whole = useStore(wholeDiagramShown);
  return (
    <Panel
      position="bottom-right"
      data-slot="canvas-navigation"
      data-whole-diagram={whole || undefined}
      onClickCapture={(event) => {
        if (!onFitView || !(event.target instanceof Element)) return;
        const button = event.target.closest("button");
        const controls = event.currentTarget.querySelector(
          '[data-slot="zoom-controls"]',
        );
        // P4: the pinned flow package has no onFitView seam. Keep its translated
        // controls and override only the final (Fit) button, including keyboard clicks.
        if (!button || button !== controls?.lastElementChild) return;
        event.preventDefault();
        event.stopPropagation();
        onFitView();
      }}
      className="pointer-events-none flex w-24 flex-col @3xl:w-[150px]"
    >
      {/* The hidden map keeps its place, so a fit or story frame reserves the same corner
          whether it shows or not; showing it never moves the camera. */}
      {whole ? (
        <div
          aria-hidden="true"
          data-slot="canvas-minimap-space"
          className="h-24 @max-3xl:hidden"
        />
      ) : null}
      <div className="pointer-events-auto flex flex-col overflow-hidden rounded-lg bg-surface-elevated shadow-ring-md">
        {/* DG-86: a slimmer map that rests translucent (index.css) and solidifies on hover. */}
        {whole ? null : (
          <FlowMiniMap
            position="bottom-right"
            pannable
            zoomable
            style={{ width: 150, height: 96 }}
            className="!rounded-none !shadow-none @max-3xl:hidden"
          />
        )}
        <ZoomControls
          className={cn(
            "h-10 rounded-none border-border shadow-none [&_button]:h-full [&_button]:flex-1",
            !whole && "@3xl:border-t",
          )}
        />
      </div>
    </Panel>
  );
}
