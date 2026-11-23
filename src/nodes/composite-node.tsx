import { useEffect } from "react";
import { useUpdateNodeInternals } from "@xyflow/react";
import {
  FlowNodeCard,
  FlowPort,
  Position,
  resolveFlowTone,
  type Node,
  type NodeProps,
} from "../compat/flow";
import { Badge, IconButton, cn } from "@elabs-ai/components-ui";
import { ChevronDown, ChevronRight, LayoutGrid } from "lucide-react";
import { ArchMark } from "./arch-mark";
import { ArchPorts } from "./service-node";
import { archNodeVariants, archTileVariants } from "./arch-node-variants";
import {
  COMPOSITE_UI,
  useCompositeActions,
} from "../interaction/composite-actions";
import { IDLE_PORT_CLASS, useConnectedPorts } from "./port-visibility";
import type { DiagramKind } from "../spec/dialect/types";
import { KIND_BADGE } from "../interaction/drill-refs";
import type { CompiledFrame } from "../spec/compose/frame-types";
import { Frame } from "./frame-slot";
import {
  ARCH_KIND_DEFAULT_ICON,
  type ArchMarkedKind,
  type ArchNodeKind,
  type ArchNodeData,
} from "./arch-node-data";

export interface CompositeNodeData extends ArchNodeData {
  component: string;
  overrideType?: ArchNodeKind;
  ports?: string[];
  count?: number;
  broken?: true;
  pending?: true;
  inner?: true;
  /** DG-93 D4b: set on a reference to another kind's document; it drills in, never expands. */
  componentKind?: DiagramKind;
  /** DG-116: that document, drawn expanded in a frame inside the node. */
  frame?: CompiledFrame;
}

/** Real workspace references share the mock's stacked tile, with actual named endpoints. */
export function CompositeNode({
  id,
  data,
  selected,
  isConnectable,
}: NodeProps<Node<CompositeNodeData>>) {
  const actions = useCompositeActions();
  const updateInternals = useUpdateNodeInternals();
  const portKey = data.ports?.join("|") ?? "";
  useEffect(() => {
    updateInternals(id);
  }, [id, portKey, updateInternals]);
  const kind: ArchMarkedKind =
    data.overrideType && data.overrideType !== "note"
      ? data.overrideType
      : "service";
  const fallback =
    data.overrideType === "note" ? "lucide/file" : ARCH_KIND_DEFAULT_ICON[kind];
  const connected = useConnectedPorts();
  const { tone, emphasis } = resolveFlowTone(data.tone, data.emphasis);
  const reason =
    data.broken || data.pending
      ? COMPOSITE_UI.unavailable
      : actions?.disabledReason;
  return (
    <FlowNodeCard
      data-slot="arch-composite"
      data-focal={data.focal ? "" : undefined}
      data-component={data.component}
      selected={selected}
      tone={tone}
      emphasis={emphasis}
      className={cn(
        archNodeVariants({ variant: "icon", kind: "service" }),
        // DG-116: a frame sizes the node (`w-max`); a card keeps its fixed width.
        data.frame ? "w-max gap-2" : "w-56 gap-2",
      )}
      data-framed={data.frame ? "" : undefined}
    >
      <ArchPorts isConnectable={isConnectable} />
      <div className="flex w-full items-center justify-between gap-2">
        <span className="text-meta text-muted-foreground">
          {COMPOSITE_UI.component}
        </span>
        {data.componentState === "draft" ? (
          <Badge variant="outline">Draft</Badge>
        ) : null}
        {data.componentKind ? (
          // DG-93 D4b: the card names the referenced kind; DG-116: it expands in a frame.
          <Badge variant="outline" data-slot="drill-kind">
            {KIND_BADGE[data.componentKind]}
          </Badge>
        ) : null}
        {actions ? (
          <IconButton
            label={
              data.frame
                ? COMPOSITE_UI.collapse(data.title)
                : COMPOSITE_UI.expand(data.title)
            }
            icon={
              data.frame ? (
                <ChevronDown aria-hidden="true" />
              ) : (
                <ChevronRight aria-hidden="true" />
              )
            }
            size="icon-sm"
            variant="ghost"
            className="nodrag nopan shrink-0"
            aria-expanded={Boolean(data.frame)}
            disabled={Boolean(reason)}
            onClick={(event) => {
              event.stopPropagation();
              actions.toggle(id);
            }}
          />
        ) : null}
      </div>
      {data.frame ? (
        <>
          <div className="w-full break-words text-body font-medium">
            {data.title}
          </div>
          <Frame frame={data.frame} title={data.title} />
        </>
      ) : (
        <>
          <span
            className={cn(
              archTileVariants({ kind }),
              "mt-3 hairline-stack [--hairline-stack-inset:7px] [--hairline-stack-rise:6px]",
            )}
          >
            <ArchMark
              icon={data.icon ?? fallback}
              art={data.art}
              elementId={id}
              size={32}
            />
          </span>
          <div className="w-full break-words text-body font-medium">
            {data.title}
          </div>
          {data.subtitle ? (
            <div className="w-full break-words text-meta text-muted-foreground">
              {data.subtitle}
            </div>
          ) : null}
          {data.count !== undefined ? (
            <div className="flex items-center gap-1 text-meta text-muted-foreground">
              <LayoutGrid size={12} aria-hidden="true" />
              {COMPOSITE_UI.count(data.count)}
            </div>
          ) : null}
          {actions?.viewerOnly && !reason ? (
            <Badge variant="outline">{COMPOSITE_UI.viewer}</Badge>
          ) : null}
          {reason && actions ? (
            <div className="w-full break-words text-meta text-muted-foreground">
              {reason}
            </div>
          ) : null}
        </>
      )}
      {data.ports?.length ? (
        <div className="w-full border-t border-border pt-1">
          {data.ports.map((port) => (
            <div
              key={port}
              className="relative -mx-3 px-4 py-1 text-meta text-muted-foreground"
              data-slot="composite-port"
            >
              <FlowPort
                port={`inner:${port}`}
                type="target"
                position={Position.Left}
                isConnectable={false}
                className={
                  !connected.has(`in:inner:${port}`)
                    ? IDLE_PORT_CLASS
                    : undefined
                }
              />
              <span className="block truncate" title={port}>
                {port}
              </span>
              <FlowPort
                port={`inner:${port}`}
                type="source"
                position={Position.Right}
                isConnectable={false}
                className={
                  !connected.has(`out:inner:${port}`)
                    ? IDLE_PORT_CLASS
                    : undefined
                }
              />
            </div>
          ))}
        </div>
      ) : null}
    </FlowNodeCard>
  );
}
