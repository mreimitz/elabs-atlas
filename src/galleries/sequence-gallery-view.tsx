import { CanvasShell, ReactFlowProvider, ZoomControls } from "../compat/flow";
import { Heading } from "@elabs-ai/components-ui";
import { archEdgeTypes } from "../edges/edge-types";
import { archNodeTypes } from "../nodes/node-types";
import {
  sequenceGalleryEdges,
  sequenceGalleryNodes,
} from "./sequence-gallery-fixture";

// DG-92 S3: `#dev/sequence` — the sequence renderers (participants, fragments, note, messages)
// drawing a hand-built fixture in the shape the layout family attaches.

/** Module-level: React Flow warns when `fitViewOptions` is a fresh object every render. */
const GALLERY_FIT_VIEW = { padding: 0.04 };

const GALLERY_LABELS = { region: "Sequence gallery" } as const;

export function SequenceGalleryView() {
  return (
    <main
      className="h-dvh w-full bg-background"
      aria-label={GALLERY_LABELS.region}
    >
      <Heading level={1} className="sr-only">
        {GALLERY_LABELS.region}
      </Heading>
      <ReactFlowProvider>
        <CanvasShell
          nodes={sequenceGalleryNodes}
          edges={sequenceGalleryEdges}
          nodeTypes={archNodeTypes}
          edgeTypes={archEdgeTypes}
          fitView
          fitViewOptions={GALLERY_FIT_VIEW}
          minZoom={0.1}
          deleteKeyCode={null}
          elevateNodesOnSelect={false}
          proOptions={{ hideAttribution: true }}
        >
          <ZoomControls />
        </CanvasShell>
      </ReactFlowProvider>
    </main>
  );
}
