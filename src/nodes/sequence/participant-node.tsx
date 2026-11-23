import { useEffect, useRef } from "react";
import { cva } from "class-variance-authority";
import { cn } from "@elabs-ai/components-ui";
import {
  FlowNodeCard,
  FlowPort,
  Position,
  type NodeProps,
} from "../../compat/flow";
import { SEQ_PORTS, type SeqPortName } from "../../spec/flow-spec/sequence";
import type { ParticipantType } from "../../spec/dialect/types";
import { ArchMark } from "../arch-mark";
import { Frame, FrameToggle } from "../frame-slot";
import { KIND_BADGE, drillRefOf } from "../../interaction/drill-refs";
import { reorderActions, useSequenceReorderState } from "./reorder-store";
import {
  PARTICIPANT_TYPE_LABEL,
  type SeqParticipantNode,
} from "./sequence-data";

/** The glyph a participant draws when it names no icon: its stereotype, in a mark. */
export const PARTICIPANT_DEFAULT_ICON: Record<ParticipantType, string> = {
  actor: "lucide/user",
  system: "lucide/server",
  service: "lucide/box",
  boundary: "lucide/globe",
  control: "lucide/workflow",
  database: "lucide/database",
};

/**
 * The header card per stereotype. The shape is the second channel beside the eyebrow word
 * (never colour alone): actor a pill, database a rounded bottom (the cylinder), boundary a
 * heavy left rail, control a dashed frame, system a double-weight frame, service the plain
 * card.
 */
export const participantHeaderVariants = cva(
  "pointer-events-auto absolute flex items-center gap-2 px-3 shadow-xs",
  {
    variants: {
      type: {
        actor: "rounded-full px-4",
        system: "border-2 border-border-strong",
        service: "",
        boundary: "border-s-4 border-s-border-strong",
        control: "border-dashed border-border-strong",
        database: "rounded-t-md rounded-b-2xl",
      } satisfies Record<ParticipantType, string>,
    },
    defaultVariants: { type: "service" },
  },
);

/** Handle position per port name. Handles are invisible anchors: the edge draws its own route. */
const PORT_POSITION: Record<SeqPortName, Position> = {
  "out-right": Position.Right,
  "in-left": Position.Left,
  "out-left": Position.Left,
  "in-right": Position.Right,
};

/** Bar thickness comes from the geometry; this is the nested bar's paint. */
const BAR_CLASS =
  "pointer-events-none absolute rounded-xs border border-border-strong bg-card";

/**
 * `seq/participant` — one lifeline: the header card (the architecture node's look, with the
 * participant's icon and a stereotype word), the dashed lifeline, the activation bars and,
 * for a destroyed participant, the end cross. The node box spans header to lifeline end, in
 * the layout's coordinates; everything inside is drawn relative to it.
 *
 * The wrapper takes no pointer events (see `SEQ_NODE_DEFAULTS`): only the header does.
 */
export function ParticipantNode({
  id,
  data,
  selected,
}: NodeProps<SeqParticipantNode>) {
  // DG-92 S4c: reordering. `enabled` is false wherever the canvas is read-only.
  const enabled = useSequenceReorderState((s) => s.enabled);
  const drag = useSequenceReorderState((s) =>
    s.drag?.id === id ? s.drag : null,
  );
  const said = useSequenceReorderState((s) =>
    s.announcement?.id === id ? s.announcement.text : "",
  );
  const press = useRef<{ x: number; moved: boolean } | null>(null);
  const justDragged = useRef(false);
  // While a press is down, Escape (heard on the window: keys go to the focused node, never to
  // the header card) cancels the gesture. Removed on release, cancel and unmount.
  const stopEscape = useRef<(() => void) | null>(null);
  const endPress = () => {
    press.current = null;
    stopEscape.current?.();
    stopEscape.current = null;
  };
  useEffect(() => () => endPress(), []);
  const g = data.geometry;
  const originX = g.x - g.columnWidth / 2;
  const originY = g.header.y;
  const width = g.columnWidth;
  const height = g.lifelineTop + g.lifelineHeight - originY;
  const lifelineX = g.x - originX;
  const lifelineTop = g.lifelineTop - originY;
  const bars = [...g.activations].sort((a, b) => a.depth - b.depth);
  const word = PARTICIPANT_TYPE_LABEL[data.type];
  const drill = drillRefOf(data); // DG-93 D4b
  return (
    <div
      className="relative"
      data-slot="seq-participant"
      data-type={data.type}
      style={{ width, height }}
    >
      {(Object.keys(SEQ_PORTS) as SeqPortName[]).map((port) => (
        <FlowPort
          key={port}
          id={port}
          type={SEQ_PORTS[port].direction === "output" ? "source" : "target"}
          position={PORT_POSITION[port]}
          isConnectable={false}
          className="pointer-events-none opacity-0"
        />
      ))}
      <svg
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-visible"
        width={width}
        height={height}
      >
        <line
          data-slot="seq-lifeline"
          x1={lifelineX}
          x2={lifelineX}
          y1={lifelineTop}
          y2={lifelineTop + g.lifelineHeight}
          className="stroke-muted-foreground"
          strokeWidth={1.5}
          strokeDasharray="6 4"
        />
        {g.destroyY !== undefined ? (
          <g
            data-slot="seq-destroy"
            className="stroke-foreground"
            strokeWidth={2.5}
            strokeLinecap="round"
          >
            <line
              x1={lifelineX - 9}
              x2={lifelineX + 9}
              y1={g.destroyY - originY - 9}
              y2={g.destroyY - originY + 9}
            />
            <line
              x1={lifelineX - 9}
              x2={lifelineX + 9}
              y1={g.destroyY - originY + 9}
              y2={g.destroyY - originY - 9}
            />
          </g>
        ) : null}
      </svg>
      {drag ? (
        <div
          aria-hidden="true"
          data-slot="seq-reorder-indicator"
          data-index={drag.targetIndex}
          className="pointer-events-none absolute z-10 w-[3px] rounded-full bg-primary"
          style={{
            left: drag.boundary - originX - 1.5,
            top: g.header.y - originY - 6,
            height: height - (g.header.y - originY) + 12,
          }}
        />
      ) : null}
      <span
        role="status"
        aria-live="polite"
        data-slot="seq-reorder-status"
        className="sr-only"
      >
        {said}
      </span>
      {bars.map((bar) => (
        <div
          key={`${bar.depth}:${bar.from}`}
          data-slot="seq-activation"
          data-depth={bar.depth}
          className={BAR_CLASS}
          style={{
            left: bar.rect.x - originX,
            top: bar.rect.y - originY,
            width: bar.rect.width,
            height: bar.rect.height,
          }}
        />
      ))}
      <FlowNodeCard
        data-slot="seq-participant-header"
        data-reorderable={enabled || undefined}
        data-reordering={drag ? "" : undefined}
        title={
          enabled
            ? "Drag sideways to reorder, or press Alt+← / Alt+→"
            : undefined
        }
        className={cn(
          participantHeaderVariants({ type: data.type }),
          // DG-116: the title row on top, the frame below it.
          data.frame && "flex-col items-stretch justify-start gap-0 py-2",
          enabled && "nopan nodrag cursor-grab touch-none",
          drag && "z-10 cursor-grabbing bg-card shadow-lg ring-2 ring-primary",
        )}
        selected={selected}
        style={{
          left: g.header.x - originX,
          top: g.header.y - originY,
          width: g.header.width,
          height: g.header.height,
          ...(drag ? { transform: `translateX(${drag.dx}px)` } : {}),
        }}
        onPointerDown={(event) => {
          if (!enabled || event.button !== 0 || !event.isPrimary) return;
          justDragged.current = false;
          endPress();
          const start = { x: event.clientX, moved: false };
          press.current = start;
          event.currentTarget.setPointerCapture(event.pointerId);
          const onKey = (key: globalThis.KeyboardEvent) => {
            if (key.key !== "Escape" || press.current !== start) return;
            // The gesture's own key: the shell must not also leave edit mode.
            key.preventDefault();
            key.stopImmediatePropagation();
            if (start.moved) justDragged.current = true;
            endPress();
            reorderActions.cancel();
          };
          window.addEventListener("keydown", onKey, true);
          stopEscape.current = () =>
            window.removeEventListener("keydown", onKey, true);
        }}
        onPointerMove={(event) => {
          const start = press.current;
          if (!start) return;
          const dx = event.clientX - start.x;
          if (!start.moved && Math.abs(dx) < 4) return;
          start.moved = true;
          reorderActions.drag(id, dx);
        }}
        onPointerUp={(event) => {
          const start = press.current;
          endPress();
          if (!start) return;
          event.currentTarget.releasePointerCapture(event.pointerId);
          if (!start.moved) return;
          justDragged.current = true;
          reorderActions.drop(id, event.clientX - start.x);
        }}
        onPointerCancel={() => {
          endPress();
          reorderActions.cancel();
        }}
        onClickCapture={(event) => {
          // A drop is not a click: it must not change the selection.
          if (!justDragged.current) return;
          justDragged.current = false;
          event.stopPropagation();
        }}
      >
        <div
          className={cn(
            "flex min-w-0 items-center gap-2",
            data.frame ? "h-10 shrink-0" : "flex-1",
          )}
        >
          <ArchMark
            className="text-muted-foreground"
            data-flow-tone-part="mark"
            icon={data.icon ?? PARTICIPANT_DEFAULT_ICON[data.type]}
            size={20}
            variant="mono"
          />
          <div className="min-w-0 flex-1">
            <div
              className="truncate text-eyebrow uppercase text-muted-foreground"
              data-slot="seq-participant-stereotype"
            >
              {`«${word.toLowerCase()}»`}
            </div>
            <div className="truncate text-body font-medium">{data.title}</div>
          </div>
          {drill ? (
            // DG-116: another diagram expands in a frame below the title row.
            <FrameToggle
              id={id}
              title={data.title}
              expanded={Boolean(data.frame)}
            />
          ) : null}
        </div>
        {data.frame ? <Frame frame={data.frame} title={data.title} /> : null}
      </FlowNodeCard>
      {drill ? (
        // DG-93 D4b: the drill-in mark, on the header's top edge (outside its text, so the
        // header keeps its size). Enter or a double-click opens the referenced document.
        <span
          data-slot="seq-participant-drill"
          data-kind={drill.componentKind}
          aria-hidden="true"
          className="pointer-events-auto absolute z-[1] flex h-[18px] -translate-x-full items-center gap-1 rounded-full border border-border bg-popover px-1.5 text-eyebrow font-semibold whitespace-nowrap text-foreground shadow-xs"
          style={{
            left: g.header.x - originX + g.header.width - 8,
            top: g.header.y - originY - 9,
          }}
        >
          <ArchMark
            icon={drill.componentIcon ?? "lucide/layers"}
            size={11}
            variant="mono"
          />
          {KIND_BADGE[drill.componentKind]}
        </span>
      ) : null}
    </div>
  );
}
