import { Minus, Plus } from "lucide-react";
import { IconButton, cn } from "@elabs-ai/components-ui";
import { useTreeBranches } from "../../interaction/tree-branches";
import {
  FlowNodeCard,
  FlowPort,
  Position,
  type NodeProps,
} from "../../compat/flow";
import { TREE_PORTS, type TreeNodeData } from "../../spec/flow-spec/tree";
import { ArchMark } from "../arch-mark";
import { archNodeVariants } from "../arch-node-variants";
import { TREE_UI, type TreeCardNode } from "./tree-data";
import { Frame, FrameToggle } from "../frame-slot";
import {
  drillMarkIcon,
  drillRefOf,
  type DrillRefData,
} from "../../interaction/drill-refs";

/** Invisible anchors: React Flow creates an edge only between two handles; the edge draws its own route. */
const HIDDEN =
  "!h-0 !w-0 !min-w-0 !min-h-0 !border-0 !bg-transparent opacity-0";

/** A neutral card with a title row and constrained description/detail rows beneath it. */
export const TREE_CARD_CLASS = cn(
  archNodeVariants({ variant: "card", kind: "service" }),
  "w-max min-w-32 max-w-60 flex-col items-stretch gap-2",
);
/** The title's type role: the icon look's title (`text-caption font-medium`, 13/18 px). */
export const TREE_TITLE_CLASS =
  "min-w-0 flex-1 break-words text-caption font-medium";
/** The icon beside the title (the card look's header mark size). */
export const TREE_ICON_SIZE = 20;

/**
 * Fills the layout's measured box; before layout, only the title row contributes intrinsic
 * width. Description and details wrap inside that width. The full description is in the
 * details card.
 */
export function TreeCard({
  data,
  size,
  selected,
  className,
  children,
  below,
}: {
  data: Pick<
    TreeNodeData,
    "title" | "icon" | "description" | "childCount" | "details"
  > &
    Partial<Pick<TreeNodeData, "depth">>;
  size?: { width: number; height: number };
  selected?: boolean;
  className?: string;
  /** Trailing marks in the card's row, after the title (measured with the card). */
  children?: React.ReactNode;
  /** DG-116: drawn under the card's text (a frame). */
  below?: React.ReactNode;
}) {
  return (
    <FlowNodeCard
      className={cn(
        TREE_CARD_CLASS,
        "rounded-sm shadow-none hover:shadow-none",
        data.depth === 0
          ? "bg-surface-muted border-border-strong"
          : data.childCount > 0
            ? "bg-card border-border-strong"
            : "bg-background",
        className,
      )}
      data-slot="tree-node"
      data-level={
        data.depth === 0 ? "root" : data.childCount > 0 ? "branch" : "leaf"
      }
      data-branch={data.childCount > 0 ? "" : undefined}
      selected={selected}
      style={
        size
          ? {
              width: size.width,
              height: size.height,
              minWidth: size.width,
              maxWidth: size.width,
            }
          : undefined
      }
    >
      <div
        data-slot="tree-node-title-row"
        className="flex min-w-0 items-start gap-2"
      >
        {data.icon ? (
          <ArchMark
            className="shrink-0 text-muted-foreground"
            data-slot="tree-node-icon"
            icon={data.icon}
            size={TREE_ICON_SIZE}
            variant="mono"
          />
        ) : null}
        <div className={TREE_TITLE_CLASS} data-slot="tree-node-title">
          {data.title}
        </div>
        {children}
      </div>
      {data.description?.trim() ? (
        <TreeDescription description={data.description} />
      ) : null}
      {data.details?.length ? (
        <dl
          data-slot="tree-node-details"
          className="m-0 flex min-w-0 flex-col gap-1 text-meta [contain:inline-size]"
        >
          {data.details.map(({ label, value }, index) => (
            <div key={index} className="min-w-0 break-words">
              <dt className="inline text-muted-foreground">{label}:</dt>{" "}
              <dd className="m-0 inline text-foreground">{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {below}
    </FlowNodeCard>
  );
}

/** The excerpt is clamped to two lines; the details card shows the full description. */
function TreeDescription({ description }: { description: string }) {
  return (
    <div className="min-w-0 [contain:inline-size]">
      <span
        data-slot="tree-node-description"
        className="line-clamp-2 min-w-0 break-words text-meta font-normal text-muted-foreground"
      >
        {description}
      </span>
    </div>
  );
}

/**
 * DG-96 T3 — the drill-in mark of a card whose `ws/` ref resolved: an icon in a small ring at the
 * end of the card's row, after the title. It is in the row's flow, so `measureTreeCard` measures
 * the card with it and the laid-out box always holds it (it never overhangs a sibling, a bus or
 * the export box), and it sits at the right end, clear of where a link lands (the top middle in
 * TB, the left middle in LR). DG-96 T4: the icon is the referenced document's own, else its
 * kind's (`drillMarkIcon`: a process opens under a workflow mark, a data model under a table), so
 * a keyboard or touch reader who never sees the tooltip still sees what it opens; the kind and
 * the title of the document are in the details card and the card's accessible
 * name says it opens (`withDrillRefs`).
 */
function TreeDrillMark({ drill }: { drill: DrillRefData }) {
  const icon = drillMarkIcon(drill);
  return (
    <span
      data-slot="tree-node-drill"
      data-kind={drill.componentKind}
      data-icon={icon}
      aria-hidden="true"
      className="flex size-5 shrink-0 items-center justify-center self-center rounded-full border border-border bg-surface-elevated text-muted-foreground"
    >
      <ArchMark icon={icon} size={12} variant="mono" />
    </span>
  );
}

/** The two invisible anchors every edge names (`TREE_PORTS`). */
function TreePorts() {
  return (
    <>
      <FlowPort
        port="in"
        type="target"
        position={Position.Top}
        isConnectable={false}
        className={HIDDEN}
        aria-hidden="true"
        data-port={TREE_PORTS.in.side}
      />
      <FlowPort
        port="out"
        type="source"
        position={Position.Bottom}
        isConnectable={false}
        className={HIDDEN}
        aria-hidden="true"
        data-port={TREE_PORTS.out.side}
      />
    </>
  );
}

/**
 * `tree/node` — one node of a tree, drawn as the Atlas node card (`TreeCard`) filling
 * `geometry.rect`; before its first layout (no geometry) the card takes its natural size, which
 * is what the canvas measures for the family. Handles are invisible and not connectable: the
 * edges draw their own routes. Selection is the card's ring; keyboard focus is the card's proxied
 * focus ring (on React Flow's wrapper). No motion of its own beyond the card's token transitions,
 * which the reduced-motion tokens already shorten.
 */
export function TreeNode({ id, data, selected }: NodeProps<TreeCardNode>) {
  const branches = useTreeBranches();
  const rect = data.geometry?.rect;
  const drill = drillRefOf(data); // DG-96 T3

  return (
    <div
      className="relative"
      data-depth={data.depth}
      data-children={data.childCount}
      data-drill={drill ? drill.component : undefined}
    >
      <TreePorts />
      <TreeCard
        data={data}
        selected={selected}
        size={rect ? { width: rect.width, height: rect.height } : undefined}
        below={
          // DG-116: another kind's diagram, drawn under the card's text.
          data.frame ? (
            <Frame frame={data.frame} title={data.title} className="mt-auto" />
          ) : undefined
        }
      >
        {drill ? <TreeDrillMark drill={drill} /> : null}
        {drill ? (
          <FrameToggle
            id={id}
            title={data.title}
            expanded={Boolean(data.frame)}
            className="size-5 self-center p-0"
          />
        ) : null}
      </TreeCard>
      {branches && rect && data.childCount > 0 && data.geometry?.disclosure ? (
        <div
          data-slot="tree-branch-control"
          data-diagram-export="exclude"
          className="absolute z-10 size-6 -translate-x-1/2 -translate-y-1/2"
          style={{
            left: data.geometry.disclosure.point.x - rect.x,
            top: data.geometry.disclosure.point.y - rect.y,
          }}
        >
          <IconButton
            data-slot="tree-branch-toggle"
            data-side={data.geometry.disclosure.side}
            label={
              data.treeCollapsed
                ? TREE_UI.expand(data.title)
                : TREE_UI.collapse(data.title)
            }
            icon={
              data.treeCollapsed ? (
                <Plus aria-hidden="true" />
              ) : (
                <Minus aria-hidden="true" />
              )
            }
            size="icon-sm"
            variant="outline"
            className="nodrag nopan size-6 rounded-full border-border-strong bg-canvas p-0 text-foreground shadow-none"
            disabled={branches.disabled}
            aria-expanded={!data.treeCollapsed}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              branches.toggle(id);
            }}
          />
        </div>
      ) : null}
    </div>
  );
}
