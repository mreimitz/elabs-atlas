import { useEffect, useState } from "react";
import type { FitViewOptions } from "@xyflow/react";
import { CanvasShell, ReactFlowProvider, ZoomControls } from "../compat/flow";
import { Button, Heading } from "@elabs-ai/components-ui";
import { archEdgeTypes } from "../edges/edge-types";
import { archNodeTypes } from "../nodes/node-types";
import { navigate, useHash } from "../routes/use-hash";
import {
  processGalleryFixtures,
  type ProcessGalleryFixture,
} from "./process-gallery-fixture";
import { buildRealProcessFixture } from "./process-gallery-real";

// DG-94 P3: `#dev/process` (top-to-bottom), `#dev/process/lr` (left-to-right) and
// `#dev/process/real` (P1's valid-process-full.yaml through compileProcess and P2's
// layoutProcess) — the process renderers (steps, lane and phase bands, next and association
// edges) drawing a hand-built fixture or a real layout. The route is the state: Back and
// Forward switch fixtures and the switcher writes the URL.

/** Module-level: React Flow warns when `fitViewOptions` is a fresh object every render. */
const GALLERY_FIT_VIEW = {
  // Room above the drawing for the switcher, so it never covers a lane header.
  padding: {
    top: "72px",
    right: "24px",
    bottom: "24px",
    left: "24px",
  },
} satisfies FitViewOptions;

const GALLERY_LABELS = {
  region: "Process gallery",
  switcher: "Process fixture",
  loading: "Laying out the process",
  failed: "The process could not be laid out",
} as const;

const OPTIONS = [
  { key: "tb", label: "Top to bottom", name: "process" },
  { key: "lr", label: "Left to right", name: "process/lr" },
  { key: "real", label: "Real layout", name: "process/real" },
] as const;
type OptionKey = (typeof OPTIONS)[number]["key"];

/** `#process/lr` (the hash with `dev/` stripped) → the option; anything else is the first. */
function optionOf(hash: string): OptionKey {
  const part = hash.replace(/^#/, "").split("/")[1];
  return part === "lr" || part === "real" ? part : "tb";
}

/** The real option lays a file out asynchronously (ELK), once per visit. */
function useRealFixture(enabled: boolean) {
  const [state, setState] = useState<
    | { status: "loading" }
    | { status: "ready"; fixture: ProcessGalleryFixture }
    | { status: "failed" }
  >({ status: "loading" });
  useEffect(() => {
    if (!enabled) return;
    // Every visit lays out afresh: never show a stale drawing or failure while ELK runs.
    setState({ status: "loading" });
    let cancelled = false;
    buildRealProcessFixture().then(
      (fixture) => !cancelled && setState({ status: "ready", fixture }),
      () => !cancelled && setState({ status: "failed" }),
    );
    return () => {
      cancelled = true;
    };
  }, [enabled]);
  return state;
}

export function ProcessGalleryView() {
  const key = optionOf(useHash());
  const real = useRealFixture(key === "real");
  const fixture =
    key === "real"
      ? real.status === "ready"
        ? real.fixture
        : undefined
      : processGalleryFixtures[key];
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
        className="absolute start-3 top-3 z-10 flex gap-1 rounded-lg border border-border bg-card p-1 shadow-sm"
      >
        {OPTIONS.map((option) => (
          <Button
            key={option.key}
            size="sm"
            variant={option.key === key ? "default" : "ghost"}
            aria-pressed={option.key === key}
            data-gallery-direction={option.key}
            onClick={() => navigate({ kind: "dev", name: option.name })}
          >
            {option.label}
          </Button>
        ))}
      </div>
      {fixture ? (
        <ReactFlowProvider key={key}>
          <CanvasShell
            nodes={fixture.nodes}
            edges={fixture.edges}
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
      ) : (
        <p role="status" className="p-16 text-body text-muted-foreground">
          {real.status === "failed"
            ? GALLERY_LABELS.failed
            : GALLERY_LABELS.loading}
        </p>
      )}
    </main>
  );
}
