import type { FitViewOptions } from "@xyflow/react";
import { CanvasShell, ReactFlowProvider, ZoomControls } from "../compat/flow";
import { Button, Heading } from "@elabs-ai/components-ui";
import { ErdRelationEdgeView } from "../edges/erd-relation-edge";
import { EntityNode } from "../nodes/erd/entity-node";
import { SchemaNode } from "../nodes/erd/schema-node";
import {
  ERD_ENTITY_TYPE,
  ERD_RELATION_TYPE,
  ERD_SCHEMA_TYPE,
} from "../spec/flow-spec/erd";
import { navigate, useHash } from "../routes/use-hash";
import { erdGalleryFixtures, type ErdGalleryKey } from "./erd-gallery-fixture";

// DG-95 E3: `#dev/erd` (columns), `#dev/erd/keys`, `#dev/erd/names`, `#dev/erd/cardinalities`
// and `#dev/erd/hints` — the ERD renderers (entity card, schema frame, relation edge with
// crow's-foot ends) on hand-built layouts. The gallery passes its own node and edge types:
// registration in `node-types.ts` / `edge-types.ts` is a later step. The route is the state:
// Back and Forward switch scenes and the switcher writes the URL.

/** Module-level: React Flow warns when these are a fresh object every render. */
const GALLERY_NODE_TYPES = {
  [ERD_SCHEMA_TYPE]: SchemaNode,
  [ERD_ENTITY_TYPE]: EntityNode,
};
const GALLERY_EDGE_TYPES = { [ERD_RELATION_TYPE]: ErdRelationEdgeView };
const GALLERY_FIT_VIEW = {
  // Room above the drawing for the switcher, so it never covers a card.
  padding: { top: "72px", right: "24px", bottom: "24px", left: "24px" },
} satisfies FitViewOptions;

const GALLERY_LABELS = {
  region: "ERD gallery",
  switcher: "ERD scene",
} as const;

const OPTIONS: ReadonlyArray<{
  key: ErdGalleryKey;
  label: string;
  name: string;
}> = [
  { key: "columns", label: "Columns", name: "erd" },
  { key: "keys", label: "Keys", name: "erd/keys" },
  { key: "names", label: "Names", name: "erd/names" },
  { key: "cardinalities", label: "Cardinalities", name: "erd/cardinalities" },
  { key: "hints", label: "Hints", name: "erd/hints" },
];

/** `#erd/keys` (the hash with `dev/` stripped) → the scene; anything else is the first. */
function sceneOf(hash: string): ErdGalleryKey {
  const part = hash.replace(/^#/, "").split("/")[1];
  return OPTIONS.find((o) => o.key === part)?.key ?? "columns";
}

export function ErdGalleryView() {
  const key = sceneOf(useHash());
  const fixture = erdGalleryFixtures[key];
  return (
    <main
      className="relative h-dvh w-full bg-background"
      aria-label={GALLERY_LABELS.region}
    >
      <Heading level={1} className="sr-only">
        {GALLERY_LABELS.region}
      </Heading>
      <div
        role="group"
        aria-label={GALLERY_LABELS.switcher}
        className="absolute start-3 top-3 z-10 flex flex-wrap gap-1 rounded-lg border border-border bg-card p-1 shadow-sm"
      >
        {OPTIONS.map((option) => (
          <Button
            key={option.key}
            size="sm"
            variant={option.key === key ? "default" : "ghost"}
            aria-pressed={option.key === key}
            data-gallery-scene={option.key}
            onClick={() => navigate({ kind: "dev", name: option.name })}
          >
            {option.label}
          </Button>
        ))}
      </div>
      <ReactFlowProvider key={key}>
        <CanvasShell
          nodes={fixture.nodes}
          edges={fixture.edges}
          nodeTypes={GALLERY_NODE_TYPES}
          edgeTypes={GALLERY_EDGE_TYPES}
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
