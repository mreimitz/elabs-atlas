import { cn } from "@elabs-ai/components-ui";
import { FlowPort, Position, type NodeProps } from "../../compat/flow";
import type { StepType } from "../../spec/dialect/types";
import { PROC_PORTS } from "../../spec/flow-spec/process";
import { ArchMark } from "../arch-mark";
import { Frame, FrameToggle } from "../frame-slot";
import { local } from "../marketecture/marketecture-data";
import { ProcText } from "./proc-text";
import { PROC_EXPANSION_UI, type ProcStepNode } from "./process-data";
// DG-94 P4d
import {
  KIND_BADGE,
  drillRefOf,
  type DrillRefData,
} from "../../interaction/drill-refs";
import {
  EVENT_RING_GAP,
  STEP_STROKE,
  gatewayMarker,
  labelAlign,
  stepOutline,
  subprocessMarker,
  type StepOutline,
} from "./step-shape";

/** Invisible anchors: React Flow creates an edge only between two handles; the edge draws its own route. */
const HIDDEN =
  "!h-0 !w-0 !min-w-0 !min-h-0 !border-0 !bg-transparent opacity-0";

/**
 * Per-type paint. Every step stands on the raised surface token (`surface-elevated`: white in
 * light, a lighter grey than the lane tint in dark) with the design system's elevation ink as a
 * soft drop shadow (`STEP_LIFT`), so a step separates from any lane ground by luminance and depth,
 * not by hue. The type is told by the shape, its outline weight and its marker, never by fill.
 */
const STEP_FILL = "fill-surface-elevated";
const SHAPE_CLASS: Record<StepType, string> = {
  start: `${STEP_FILL} stroke-muted-foreground`,
  end: `${STEP_FILL} stroke-foreground`,
  task: `${STEP_FILL} stroke-muted-foreground`,
  subprocess: `${STEP_FILL} stroke-muted-foreground`,
  decision: `${STEP_FILL} stroke-muted-foreground`,
  gateway: `${STEP_FILL} stroke-muted-foreground`,
  document: `${STEP_FILL} stroke-muted-foreground`,
  data: `${STEP_FILL} stroke-muted-foreground`,
  event: `${STEP_FILL} stroke-muted-foreground`,
  annotation: "fill-transparent stroke-muted-foreground",
};
/**
 * The lift under a filled shape: the `--shadow-xs` token as SVG drop shadows. CSS cannot hand
 * the token to `drop-shadow()` itself (it is box-shadow syntax: a spread and a list of layers),
 * so this is its two layers with the token's own ink variables (`--elevation-ink-*`, which carry
 * the theme's shadow colour and strength) and offsets, and each blur converted: the third length
 * of `drop-shadow()` is a standard deviation, half a box-shadow blur radius (2px → 1px,
 * 1px → 0.5px). Chained `drop-shadow()`s differ slightly from stacked box-shadows: the second
 * layer also shadows the first one's shadow, a faint extra at this size. The class must stay a
 * literal for Tailwind; `process-render.test.mjs` checks the conversion against the token, so a
 * retune of the token's geometry fails a test instead of drifting.
 */
export const STEP_LIFT =
  "[filter:drop-shadow(0_1px_1px_var(--elevation-ink-3))_drop-shadow(0_0.5px_0.5px_var(--elevation-ink-2))]";

function Outline({
  outline,
  ...props
}: { outline: StepOutline } & React.SVGProps<SVGPathElement>) {
  return outline.kind === "ellipse" ? (
    <ellipse
      cx={outline.cx}
      cy={outline.cy}
      rx={outline.rx}
      ry={outline.ry}
      {...(props as React.SVGProps<SVGEllipseElement>)}
    />
  ) : (
    <path d={outline.d} {...props} />
  );
}

/** The two invisible anchors every edge names (`PROC_PORTS`). */
function StepPorts() {
  return (
    <>
      <FlowPort
        port="in"
        type="target"
        position={Position.Top}
        isConnectable={false}
        className={HIDDEN}
        aria-hidden="true"
        data-port={PROC_PORTS.in.side}
      />
      <FlowPort
        port="out"
        type="source"
        position={Position.Bottom}
        isConnectable={false}
        className={HIDDEN}
        aria-hidden="true"
        data-port={PROC_PORTS.out.side}
      />
    </>
  );
}

/**
 * DG-94 P4d — the drill-in mark of a subprocess whose `ws/` ref resolved and does not expand: a
 * second outline behind the step, up and to the right (a stack of pages), and a kind badge on
 * its top edge with the referenced document's icon, as a marketecture tile's (`mk-tile-drill`).
 * The badge starts just right of the top centre, where a top-to-bottom flow's incoming edge
 * arrives (edges draw above steps, so a centred badge would sit under the arrowhead), and may
 * run past a narrow step's right edge.
 * Neither changes the step's rect or its text, so the layout, the geometry check and the
 * published picture (which carries no drill-in) are unchanged. Canvas tokens only.
 */
const DRILL_STACK = 5;
const DRILL_BADGE_CLEAR = 12;
function DrillBadge({ drill }: { drill: DrillRefData }) {
  return (
    <span
      data-slot="proc-step-drill"
      data-kind={drill.componentKind}
      aria-hidden="true"
      className="absolute z-[1] flex h-[18px] items-center gap-1 rounded-full border border-border bg-surface-elevated px-1.5 text-eyebrow font-semibold whitespace-nowrap text-foreground shadow-xs"
      style={{
        left: `calc(50% + ${DRILL_BADGE_CLEAR}px)`,
        top: -9 - DRILL_STACK,
      }}
    >
      <ArchMark
        icon={drill.componentIcon ?? "lucide/layers"}
        size={11}
        variant="mono"
      />
      {KIND_BADGE[drill.componentKind]}
    </span>
  );
}
/** DG-94 P4d: the dash of an imported step's outline (shape, not colour, tells it apart). */
const INNER_DASH = "5 3";

/** Selection and focus, drawn along the real outline (a diamond's ring is a diamond). */
const RING_BASE = "pointer-events-none fill-none opacity-0";
const CONTOUR_BASE = `${RING_BASE} stroke-foreground`;
/** Visible width of the `--ring` band outside the border, and of the neutral contour beyond it. */
export const RING_BAND = 3;
export const CONTOUR_BAND = 1.5;

/**
 * `proc/step` — one step of a process, drawn as the shape its `stepType` names, filling
 * `geometry.rect` (the node box). The family measured and wrapped the title: `geometry.label`
 * lines are drawn as given, in their box, which lies outside the shape for gateways and events.
 * A catalog icon (`geometry.icon`) resolves through `ArchMark`, exactly as an architecture
 * node's. Tokens only; the selection ring and the keyboard focus indicator follow the outline.
 *
 * The node's accessible name is the node object's `ariaLabel` ("Decision: Good fit?",
 * `procStepAriaLabel`); the drawing and text repeat it, so they are `aria-hidden`. Handles
 * are invisible and not connectable. No motion of its own, so reduced motion has nothing to stop.
 */
export function StepNode({ id, data, selected }: NodeProps<ProcStepNode>) {
  const g = data.geometry;
  // DG-94 P4a: before its first layout a step has no geometry (process-graph.ts) and is staged
  // invisible, but React Flow creates its edges from the handles right away; draw them alone.
  if (!g) return <StepPorts />;
  const { width, height } = g.rect;
  const origin = { x: g.rect.x, y: g.rect.y };
  const type = data.stepType;
  const outline = stepOutline(type, width, height);
  // An annotation's ring is its box: an open bracket has no inside to outline.
  const ringOutline =
    type === "annotation" ? stepOutline("task", width, height) : outline;
  const strokeWidth = STEP_STROKE[type];
  // The ring and its contour are sized from the border they sit outside, as `FlowEdgePath` sizes
  // its focus layers, so the visible band is the same on every shape (a heavy end border too).
  const border = type === "annotation" ? 1.5 : strokeWidth;
  const ringWidth = border + RING_BAND * 2;
  const contourWidth = ringWidth + CONTOUR_BAND * 2;
  const iconSize = g.icon ? Math.min(g.icon.width, g.icon.height) : 0;
  // DG-94 P4d: a drill-in, an expanded host, or a step imported by an expansion.
  const drill = drillRefOf(data);
  const imported = data.expandedFrom !== undefined;
  const hostTitle =
    typeof data.hostTitle === "string" ? data.hostTitle : data.expandedFrom;
  const tooltip = imported
    ? PROC_EXPANSION_UI.tooltip(hostTitle ?? "")
    : undefined;
  return (
    <div
      className="relative"
      data-slot="proc-step"
      data-type={type}
      data-selected={selected || undefined}
      data-gateway={
        type === "gateway" ? (data.gateway ?? "exclusive") : undefined
      }
      data-drill={drill ? drill.component : undefined}
      data-expanded={data.expanded ? "" : undefined}
      data-expanded-from={data.expandedFrom}
      title={tooltip}
      style={{ width, height }}
    >
      <StepPorts />
      <svg
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-visible"
        width={width}
        height={height}
      >
        {drill ? (
          // Painted first: the focus contour and the selection ring stay whole above it.
          <Outline
            outline={outline}
            data-slot="proc-step-drill-stack"
            transform={`translate(${DRILL_STACK} ${-DRILL_STACK})`}
            className={cn(SHAPE_CLASS[type], "opacity-70")}
            strokeWidth={1.25}
            strokeLinejoin="round"
          />
        ) : null}
        <Outline
          outline={ringOutline}
          data-slot="proc-step-contour"
          className={cn(
            CONTOUR_BASE,
            "[[data-id]:focus-visible_&]:opacity-100",
          )}
          strokeWidth={contourWidth}
          strokeLinejoin="round"
        />
        <Outline
          outline={ringOutline}
          data-slot="proc-step-ring"
          className={cn(
            RING_BASE,
            "stroke-ring",
            selected && "opacity-100",
            "[[data-id]:focus-visible_&]:opacity-100",
          )}
          strokeWidth={ringWidth}
          strokeLinejoin="round"
        />
        <Outline
          outline={outline}
          data-slot="proc-step-shape"
          className={cn(
            "pointer-events-auto",
            SHAPE_CLASS[type],
            type !== "annotation" && STEP_LIFT,
          )}
          strokeWidth={strokeWidth}
          strokeLinejoin="round"
          strokeDasharray={imported ? INNER_DASH : undefined}
        />
        {type === "event" && outline.kind === "ellipse" ? (
          <ellipse
            data-slot="proc-step-event-ring"
            cx={outline.cx}
            cy={outline.cy}
            rx={Math.max(0, outline.rx! - EVENT_RING_GAP)}
            ry={Math.max(0, outline.ry! - EVENT_RING_GAP)}
            className="fill-none stroke-muted-foreground"
            strokeWidth={1.25}
          />
        ) : null}
        {type === "gateway" ? (
          <path
            data-slot="proc-step-gateway-marker"
            d={gatewayMarker(data.gateway ?? "exclusive", width, height)}
            className="fill-none stroke-foreground"
            strokeWidth={2.5}
            strokeLinecap="round"
          />
        ) : null}
        {type === "subprocess"
          ? (() => {
              const mark = subprocessMarker(width, height);
              return (
                <g data-slot="proc-step-subprocess-marker">
                  <rect
                    x={mark.box.x}
                    y={mark.box.y}
                    width={mark.box.size}
                    height={mark.box.size}
                    rx={2}
                    className="fill-none stroke-foreground"
                    strokeWidth={1.25}
                  />
                  <path
                    // DG-94 P4d: an expanded subprocess shows "−" (its steps follow it).
                    d={
                      data.expanded
                        ? `M ${mark.box.x + 3} ${mark.box.y + mark.box.size / 2} H ${mark.box.x + mark.box.size - 3}`
                        : mark.d
                    }
                    data-marker={data.expanded ? "expanded" : "collapsed"}
                    className="fill-none stroke-foreground"
                    strokeWidth={1.25}
                    strokeLinecap="round"
                  />
                </g>
              );
            })()
          : null}
      </svg>
      <div aria-hidden="true" className="pointer-events-none absolute inset-0">
        {drill ? <DrillBadge drill={drill} /> : null}
        {g.icon ? (
          <span
            data-slot="proc-step-icon"
            className="absolute flex items-center justify-center text-foreground"
            style={local(g.icon, origin)}
          >
            <ArchMark icon={data.icon} size={iconSize} />
          </span>
        ) : null}
        {g.label ? (
          <ProcText
            block={g.label}
            origin={origin}
            slot="proc-step-label"
            role={type === "annotation" ? "note" : "step"}
            align={labelAlign(type, g.rect, g.label.box)}
          />
        ) : null}
      </div>
      {drill && drill.componentKind !== "process" && type === "subprocess" ? (
        // DG-116: another kind's diagram expands in a frame below the title; the toggle sits on
        // the top edge, left of the kind badge.
        <div
          className="absolute z-[2] flex rounded-full bg-surface-elevated"
          style={{
            left: `calc(50% - ${DRILL_BADGE_CLEAR + 20}px)`,
            top: -10 - DRILL_STACK,
          }}
        >
          <FrameToggle
            id={id}
            title={data.title ?? id}
            expanded={Boolean(data.frame)}
            className="size-5 p-0"
          />
        </div>
      ) : null}
      {g.frame && data.frame ? (
        <div className="absolute z-[2]" style={local(g.frame, origin)}>
          <Frame frame={data.frame} title={data.title ?? id} />
        </div>
      ) : null}
    </div>
  );
}
