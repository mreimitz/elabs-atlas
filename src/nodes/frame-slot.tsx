/**
 * DG-116 — what a host draws for a frame, without importing the frame's renderer: the renderer
 * (`frame-view.tsx`) compiles and draws a whole diagram, so it imports the compiler, which imports
 * the node registry that imports the hosts. Not even lazily: a dynamic import is an edge of the
 * import graph too, and this one would close a cycle of 62 files (bound 35,
 * `scripts/tests/core-ui-imports.test.mjs`). Each entry (`src/main.tsx`, `src/viewer/main.tsx`)
 * hands its loader in with `provideFrameView`, as it hands in the link layer. The renderer loads
 * on first use; until then, or where no entry provided it, the frame's box holds its place at the
 * compiled size, so nothing moves when it arrives.
 */
import {
  lazy,
  Suspense,
  type ComponentType,
  type LazyExoticComponent,
} from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { IconButton, cn } from "@elabs-ai/components-ui";
import {
  COMPOSITE_UI,
  useCompositeActions,
} from "../interaction/composite-actions";
import type { CompiledFrame } from "../spec/compose/frame-types";

interface FrameProps {
  frame: CompiledFrame;
  title: string;
  className?: string;
}
type FrameViewLoader = () => Promise<{ default: ComponentType<FrameProps> }>;

let loadFrameView: FrameViewLoader | undefined;
let FrameViewLazy: LazyExoticComponent<ComponentType<FrameProps>> | undefined;

/** Called once by each entry with `() => import("./nodes/frame-view")`. */
export function provideFrameView(load: FrameViewLoader): void {
  loadFrameView = load;
  FrameViewLazy = undefined;
}

export function Frame({ frame, title, className }: FrameProps) {
  if (loadFrameView) FrameViewLazy ??= lazy(loadFrameView);
  const pending = (
    <div
      data-slot="kind-frame"
      data-frame-pending=""
      className={cn(
        "shrink-0 rounded-md border border-border bg-background",
        className,
      )}
      // The compiled box, as the frame itself draws it.
      style={{ width: frame.width, height: frame.height }}
    />
  );
  if (!FrameViewLazy) return pending;
  return (
    <Suspense fallback={pending}>
      <FrameViewLazy frame={frame} title={title} className={className} />
    </Suspense>
  );
}

/**
 * The expand / collapse control of a host that is not an architecture composite (which draws its
 * own, the same chevron): absent where the canvas offers no actions (a picture, a preview).
 */
export function FrameToggle({
  id,
  title,
  expanded,
  className,
}: {
  id: string;
  title: string;
  expanded: boolean;
  className?: string;
}) {
  const actions = useCompositeActions();
  if (!actions) return null;
  return (
    <IconButton
      data-slot="frame-toggle"
      label={
        expanded ? COMPOSITE_UI.collapse(title) : COMPOSITE_UI.expand(title)
      }
      icon={
        expanded ? (
          <ChevronDown aria-hidden="true" />
        ) : (
          <ChevronRight aria-hidden="true" />
        )
      }
      size="icon-sm"
      variant="ghost"
      className={cn("nodrag nopan pointer-events-auto shrink-0", className)}
      aria-expanded={expanded}
      disabled={Boolean(actions.disabledReason)}
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        actions.toggle(id);
      }}
    />
  );
}
