/**
 * DG-532 study (candidate A): the board drawn on the flow canvas. Objects are nodes, connectors
 * are edges, frames are parent nodes; a connector's free end is an invisible one-pixel node,
 * because a flow edge needs a node at both ends. Everything is derived from the board model
 * (`model.ts`), in board units: the flow canvas never owns geometry, selection or order.
 *
 * Ink strokes are nodes too, sized to the stroke's drawn bounds, so they keep their place in the
 * z-order (invariant 3). Their node wrapper takes no pointer: only the drawn line does, so a
 * stroke's empty bounding box never hides the objects under it.
 */
import {
  createContext,
  memo,
  useContext,
  useEffect,
  useRef,
  type CSSProperties,
} from "react";
import { Plus } from "lucide-react";
import { cn } from "@elabs-ai/components-ui";
import {
  Handle,
  MarkerType,
  NodeResizer,
  NodeToolbar,
  Position,
  getStraightPath,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from "../compat/flow";
import {
  MIN_SIZE,
  WB_ANCHORS,
  frameOfMember,
  isBoxed,
  type WbAnchor,
  type WbArrow,
  type WbColorRole,
  type WbBox,
  type WbBoxedObject,
  type WbConnector,
  type WbConnectorEnd,
  type WbFrame,
  type WbImage,
  type WbInk,
  type Whiteboard,
} from "./model";
import { BRUSH_LOOK, inkBounds, inkLineWidth, inkPath } from "./ink";
import { studyMedia } from "./media";
import type { ConnectDirection } from "./quick-actions";
import { PlacementTile } from "./previews";

/** What a node or edge component needs from the editor. */
export interface StudyCanvasApi {
  editingId: string | null;
  /** Only one object is selected: its resize handles show. */
  singleSelected: string | null;
  connectTarget: string | null;
  resizeStart: (id: string) => void;
  /** Returns false: the editor writes the snapped box itself. */
  resize: (
    id: string,
    params: { x: number; y: number; width: number; height: number },
  ) => boolean;
  commitText: (id: string, text: string) => void;
  /** Strokes under the eraser while it is pressed: drawn dimmed until release. */
  erasing: ReadonlySet<string>;
  /** DG-545 Add connected item from a plus handle. */
  addConnected: (id: string, direction: ConnectDirection) => void;
}

export const StudyCanvasContext = createContext<StudyCanvasApi | null>(null);

function useStudyCanvas(): StudyCanvasApi {
  const api = useContext(StudyCanvasContext);
  if (!api) throw new Error("Study canvas context missing");
  return api;
}

export const WB_NODE = {
  object: "wbObject",
  frame: "wbFrame",
  point: "wbPoint",
  ink: "wbInk",
  ghost: "wbGhost",
} as const;
export const WB_EDGE = "wbConnector";

export type WbNodeData =
  | { object: WbBoxedObject }
  | { point: true }
  | { ink: WbInk; box: WbBox }
  | { ghost: true; text?: string };
export type WbFlowNode = Node<WbNodeData>;
export type WbEdgeData = { connector: WbConnector };
export type WbFlowEdge = Edge<WbEdgeData>;

/** A free point's node id; never an object id (object ids have no colon). */
export const pointNodeId = (connector: string, end: "from" | "to") =>
  `pt:${connector}:${end}`;

const ANCHOR_POSITION: Record<WbAnchor, Position> = {
  top: Position.Top,
  right: Position.Right,
  bottom: Position.Bottom,
  left: Position.Left,
  center: Position.Top,
};

/**
 * Handles at every anchor, as both source and target, so edges resolve without the canvas
 * measuring any DOM handle. Flow places an edge end at the handle's side midpoint.
 */
function anchorHandles(w: number, h: number) {
  const at: Record<WbAnchor, { x: number; y: number }> = {
    top: { x: 0, y: 0 },
    right: { x: w, y: 0 },
    bottom: { x: 0, y: h },
    left: { x: 0, y: 0 },
    center: { x: w / 2, y: h / 2 },
  };
  const size: Record<WbAnchor, { width: number; height: number }> = {
    top: { width: w, height: 0 },
    right: { width: 0, height: h },
    bottom: { width: w, height: 0 },
    left: { width: 0, height: h },
    center: { width: 0, height: 0 },
  };
  return WB_ANCHORS.flatMap((anchor) =>
    (["source", "target"] as const).map((type) => ({
      id: anchor,
      type,
      position: ANCHOR_POSITION[anchor],
      ...at[anchor],
      ...size[anchor],
    })),
  );
}

interface NodeCacheEntry {
  key: unknown[];
  node: WbFlowNode;
}

const same = (a: unknown[], b: unknown[]) =>
  a.length === b.length && a.every((value, i) => value === b[i]);

/**
 * Turns the board into flow nodes and edges. `cache` keeps a node object while nothing it
 * depends on changed, so the canvas re-adopts only what moved.
 */
export function boardToFlow(
  board: Whiteboard,
  selected: ReadonlySet<string>,
  cache: Map<string, NodeCacheEntry>,
): { nodes: WbFlowNode[]; edges: WbFlowEdge[] } {
  const parentOf = frameOfMember(board);
  const boxes = new Map<string, WbBox>();
  for (const object of board.objects)
    if (isBoxed(object)) boxes.set(object.id, object.box);
    else if (object.type === "ink") boxes.set(object.id, inkBounds(object));
  // Flow needs a parent before its children: order by frame depth, keep list order within.
  const depth = new Map<string, number>();
  const depthOf = (id: string, seen = new Set<string>()): number => {
    const known = depth.get(id);
    if (known !== undefined) return known;
    const parent = parentOf.get(id);
    const value =
      parent && boxes.has(parent) && !seen.has(parent)
        ? depthOf(parent, new Set([...seen, id])) + 1
        : 0;
    depth.set(id, value);
    return value;
  };
  const nodes: { depth: number; index: number; node: WbFlowNode }[] = [];
  const edges: WbFlowEdge[] = [];
  const live = new Set<string>();
  board.objects.forEach((object, index) => {
    if (object.type === "connector") {
      const ends = (["from", "to"] as const).map((end) => {
        const value: WbConnectorEnd = object[end];
        if ("object" in value && boxes.has(value.object))
          return { node: value.object, handle: value.anchor };
        const point = "point" in value ? value.point : { x: 0, y: 0 };
        const id = pointNodeId(object.id, end);
        live.add(id);
        nodes.push({
          depth: 0,
          index,
          node: {
            id,
            type: WB_NODE.point,
            position: { x: point.x, y: point.y },
            width: 1,
            height: 1,
            measured: { width: 1, height: 1 },
            selectable: false,
            draggable: false,
            focusable: false,
            data: { point: true },
            handles: [
              {
                id: "center",
                type: "source",
                position: Position.Top,
                x: 0,
                y: 0,
                width: 0,
                height: 0,
              },
              {
                id: "center",
                type: "target",
                position: Position.Top,
                x: 0,
                y: 0,
                width: 0,
                height: 0,
              },
            ],
          },
        });
        return { node: id, handle: "center" };
      });
      edges.push({
        id: object.id,
        type: WB_EDGE,
        source: ends[0]!.node,
        sourceHandle: ends[0]!.handle,
        target: ends[1]!.node,
        targetHandle: ends[1]!.handle,
        selected: selected.has(object.id),
        zIndex: index,
        focusable: false,
        // DG-533: `arrow` defaults to `end`.
        ...arrowMarkers(object.arrow ?? "end"),
        data: { connector: object },
      });
      return;
    }
    if (!isBoxed(object) && object.type !== "ink") return;
    const parent = parentOf.get(object.id);
    const parentBox = parent ? boxes.get(parent) : undefined;
    const isSelected = selected.has(object.id);
    const key = [object, isSelected, parent, parentBox, index];
    const cached = cache.get(object.id);
    live.add(object.id);
    if (cached && same(cached.key, key)) {
      nodes.push({ depth: depthOf(object.id), index, node: cached.node });
      return;
    }
    const box = boxes.get(object.id)!;
    const { x, y, w, h } = box;
    const ink = object.type === "ink";
    const node: WbFlowNode = {
      id: object.id,
      type: ink
        ? WB_NODE.ink
        : object.type === "frame"
          ? WB_NODE.frame
          : WB_NODE.object,
      position: parentBox
        ? { x: x - parentBox.x, y: y - parentBox.y }
        : { x, y },
      ...(parentBox ? { parentId: parent } : {}),
      width: w,
      height: h,
      measured: { width: w, height: h },
      zIndex: index,
      selected: isSelected,
      focusable: false,
      // P4 strain: a stroke's node is its bounding box; only the drawn line may take the pointer.
      ...(ink ? { style: { pointerEvents: "none" as const } } : {}),
      data: ink ? { ink: object, box } : { object },
      handles: anchorHandles(w, h),
      ariaLabel: objectLabel(object),
    };
    cache.set(object.id, { key, node });
    nodes.push({ depth: depthOf(object.id), index, node });
  });
  for (const id of cache.keys()) if (!live.has(id)) cache.delete(id);
  nodes.sort((a, b) => a.depth - b.depth || a.index - b.index);
  return { nodes: nodes.map((entry) => entry.node), edges };
}

/** A preview ghost's node id; never an object id (object ids have no colon). */
export const ghostNodeId = (id: string) => `ghost:${id}`;

/**
 * Preview ghosts (Tidy selection, Paste as stickies) as flow nodes above every object, so they
 * follow pan and zoom with the board; they take no pointer and are never selected.
 */
export function ghostNodes(
  ghosts: readonly { id: string; box: WbBox; text?: string }[],
  above: number,
): WbFlowNode[] {
  return ghosts.map(({ id, box, text }) => ({
    id: ghostNodeId(id),
    type: WB_NODE.ghost,
    position: { x: box.x, y: box.y },
    width: box.w,
    height: box.h,
    measured: { width: box.w, height: box.h },
    zIndex: above,
    selectable: false,
    draggable: false,
    focusable: false,
    style: { pointerEvents: "none" as const },
    data: { ghost: true, ...(text ? { text } : {}) },
  }));
}

/** What the outline and assistive technology call an object. */
export function objectLabel(
  object: { type: string; id: string } & Partial<{
    text: string;
    label: string;
    title: string;
  }>,
): string {
  const name = object.text ?? object.label ?? object.title;
  const kind = object.type.charAt(0).toUpperCase() + object.type.slice(1);
  return name ? `${kind}: ${name}` : `${kind} ${object.id}`;
}

const ARROW = { type: MarkerType.ArrowClosed, width: 16, height: 16 } as const;

function arrowMarkers(arrow: WbArrow) {
  return {
    ...(arrow === "start" || arrow === "both" ? { markerStart: ARROW } : {}),
    ...(arrow === "end" || arrow === "both" ? { markerEnd: ARROW } : {}),
  };
}

/** The Atlas token behind each DG-533 colour role (study mapping; never a literal colour).
 * The chart roles use the raw `--chart-N` tokens: Tailwind emits `--color-chart-N` only where a
 * class uses it, so it is empty here.
 */
function roleToken(role: WbColorRole): string {
  const [, family, n] = /^(accent|note|ink)-(\d)$/.exec(role) ?? [];
  if (family === "accent") return `--chart-${n}`;
  if (family === "note") return `--chart-${Number(n) + 6}`;
  if (family === "ink") return "--color-foreground";
  if (role === "positive") return "--color-success";
  if (role === "caution") return "--color-warning";
  if (role === "negative") return "--color-destructive";
  return "--color-muted-foreground";
}

/** A colour role as a token mix over the raised surface (invariant 7). */
function roleFill(role: WbColorRole | undefined, strength: number): string {
  return `color-mix(in oklab, var(${roleToken(role ?? "accent-1")}) ${strength}%, var(--color-surface-elevated))`;
}

const DASH: Record<string, string | undefined> = {
  solid: undefined,
  dashed: "8 6",
  dotted: "2 5",
};

function TextEditor({ id, value }: { id: string; value: string }) {
  const api = useStudyCanvas();
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const area = ref.current;
    if (!area) return;
    area.focus();
    area.select();
  }, []);
  return (
    <textarea
      ref={ref}
      aria-label="Text"
      defaultValue={value}
      className="nodrag nopan nowheel absolute inset-0 h-full w-full resize-none bg-transparent p-3 text-sm text-foreground outline-none"
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape") {
          event.preventDefault();
          api.commitText(id, event.currentTarget.value);
        }
      }}
      onBlur={(event) => api.commitText(id, event.currentTarget.value)}
    />
  );
}

/**
 * Invisible DOM handles at every anchor. P4 strain: user-supplied `node.handles` alone are not
 * enough for nodes inside a frame (a parent); once the canvas measures a child node it reads
 * its handle bounds from the DOM, finds none, and drops that node's edges (error#008).
 */
export function AnchorHandles() {
  return (
    <>
      {WB_ANCHORS.flatMap((anchor) =>
        (["source", "target"] as const).map((type) => (
          <Handle
            key={`${anchor}-${type}`}
            id={anchor}
            type={type}
            position={ANCHOR_POSITION[anchor]}
            isConnectable={false}
            className="pointer-events-none !size-px !min-h-0 !min-w-0 !border-0 !bg-transparent opacity-0"
            style={
              anchor === "center" ? { top: "50%", left: "50%" } : undefined
            }
          />
        )),
      )}
    </>
  );
}

function Resizer({ id }: { id: string }) {
  const api = useStudyCanvas();
  return (
    <>
      <AnchorHandles />
      <NodeResizer
        isVisible={api.singleSelected === id && api.editingId !== id}
        minWidth={MIN_SIZE}
        minHeight={MIN_SIZE}
        color="var(--color-primary)"
        handleClassName="!size-2.5 !rounded-[2px] !border-primary !bg-background"
        lineClassName="!border-transparent"
        onResizeStart={() => api.resizeStart(id)}
        shouldResize={(_event, params) => api.resize(id, params)}
      />
    </>
  );
}

const PLUS_SIDES: { side: ConnectDirection; position: Position }[] = [
  { side: "up", position: Position.Top },
  { side: "right", position: Position.Right },
  { side: "down", position: Position.Bottom },
  { side: "left", position: Position.Left },
];

export const PLUS_LABEL: Record<ConnectDirection, string> = {
  up: "Add connected item above",
  right: "Add connected item to the right",
  down: "Add connected item below",
  left: "Add connected item to the left",
};

/**
 * DG-545 plus handles, 12 px outside each side. Drawn in the flow's toolbar layer
 * (`NodeToolbar`), outside the zoomed viewport, so they keep their screen size at 25% and 400%;
 * 44 px targets on a coarse pointer. P4 strain: that layer is a separate tree, so the pointer
 * leaving the node for a handle ends the node's hover; the study shows the handles while the
 * object is the only selection instead of on hover.
 */
function PlusHandles({ id }: { id: string }) {
  const api = useStudyCanvas();
  const visible = api.singleSelected === id && api.editingId !== id;
  return (
    <>
      {PLUS_SIDES.map(({ side, position }) => (
        <NodeToolbar
          key={side}
          nodeId={id}
          isVisible={visible}
          position={position}
          offset={12}
        >
          <button
            type="button"
            tabIndex={-1}
            aria-label={PLUS_LABEL[side]}
            title={PLUS_LABEL[side]}
            data-wb-plus={side}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => api.addConnected(id, side)}
            className="nodrag nopan flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-ring-sm hover:scale-110 pointer-coarse:size-11 motion-reduce:hover:scale-100"
          >
            <Plus className="size-3 pointer-coarse:size-5" />
          </button>
        </NodeToolbar>
      ))}
    </>
  );
}

const selectionRing =
  "outline-offset-2 hover:outline hover:outline-1 hover:outline-primary";

function ObjectNodeView({ data, selected }: NodeProps<WbFlowNode>) {
  const api = useStudyCanvas();
  if (!("object" in data)) return null;
  const object = data.object;
  const editing = api.editingId === object.id;
  const target = api.connectTarget === object.id;
  const ring = cn(
    "relative h-full w-full",
    selectionRing,
    selected && "outline outline-2 outline-primary",
    target && "outline outline-2 outline-dashed outline-primary",
  );
  if (object.type === "sticky")
    return (
      <div
        data-wb-object={object.id}
        className={cn(ring, "rounded-sm shadow-ring-sm")}
        style={{ background: roleFill(object.color, 32) }}
      >
        <Resizer id={object.id} />
        <PlusHandles id={object.id} />
        {editing ? (
          <TextEditor id={object.id} value={object.text ?? ""} />
        ) : (
          <p className="h-full overflow-hidden p-3 text-sm whitespace-pre-wrap text-foreground">
            {object.text}
          </p>
        )}
      </div>
    );
  if (object.type === "text")
    return (
      <div data-wb-object={object.id} className={ring}>
        <Resizer id={object.id} />
        <PlusHandles id={object.id} />
        {editing ? (
          <TextEditor id={object.id} value={object.text ?? ""} />
        ) : (
          <p className="h-full overflow-hidden p-3 text-lg font-semibold whitespace-pre-wrap text-foreground">
            {object.text}
          </p>
        )}
      </div>
    );
  if (object.type === "shape") {
    const { w, h } = object.box;
    const outline: CSSProperties = {
      fill: "var(--color-surface-elevated)",
      stroke: "var(--color-border-strong)",
      strokeWidth: 1.5,
      strokeDasharray: DASH[object.pattern ?? "solid"],
      vectorEffect: "non-scaling-stroke",
    };
    return (
      <div
        data-wb-object={object.id}
        className={cn(ring, "flex items-center justify-center")}
      >
        <Resizer id={object.id} />
        <PlusHandles id={object.id} />
        <svg
          aria-hidden
          className="absolute inset-0 overflow-visible"
          width={w}
          height={h}
          viewBox={`0 0 ${w} ${h}`}
        >
          {object.shape === "ellipse" ? (
            <ellipse
              cx={w / 2}
              cy={h / 2}
              rx={w / 2}
              ry={h / 2}
              style={outline}
            />
          ) : object.shape === "diamond" ? (
            <polygon
              points={`${w / 2},0 ${w},${h / 2} ${w / 2},${h} 0,${h / 2}`}
              style={outline}
            />
          ) : (
            <rect x={0} y={0} width={w} height={h} rx={6} style={outline} />
          )}
        </svg>
        {editing ? (
          <TextEditor id={object.id} value={object.label ?? ""} />
        ) : (
          <span className="relative px-2 text-center text-sm font-medium text-foreground">
            {object.label}
          </span>
        )}
      </div>
    );
  }
  if (object.type === "image") return <ImageView ring={ring} image={object} />;
  if (object.type === "placement")
    return (
      <div data-wb-object={object.id} className={ring}>
        <Resizer id={object.id} />
        <PlacementTile placement={object} />
      </div>
    );
  // Kinds this deliverable does not draw yet render as a neutral box with their ID, never
  // dropped (DG-534 "Restricted placeholder").
  return (
    <div
      data-wb-object={object.id}
      className={cn(
        ring,
        "flex items-center justify-center rounded-sm bg-muted text-xs text-muted-foreground",
      )}
    >
      {object.id}
      <AnchorHandles />
    </div>
  );
}

/**
 * An image from the study's in-memory media (`media.ts`); a media ID this tab does not hold
 * (a reload, another tab) draws the neutral placeholder with the ID, never a broken picture.
 */
function ImageView({ ring, image }: { ring: string; image: WbImage }) {
  const media = studyMedia(image.media);
  return (
    <div
      data-wb-object={image.id}
      data-media={image.media}
      className={cn(
        ring,
        !media &&
          "flex items-center justify-center rounded-sm bg-muted text-xs text-muted-foreground",
      )}
    >
      <Resizer id={image.id} />
      {media ? (
        <img
          src={media.url}
          alt={image.alt ?? ""}
          draggable={false}
          className="pointer-events-none h-full w-full object-fill select-none"
        />
      ) : (
        image.media
      )}
    </div>
  );
}

/**
 * A stroke, drawn in its node's box. The wrapper takes no pointer (see `boardToFlow`); a wide
 * transparent copy of the line is the hit area, so a click near the line selects the stroke.
 * A stroke with pressure is drawn segment by segment, each as wide as its pressure says.
 */
function InkNodeView({ data, selected }: NodeProps<WbFlowNode>) {
  const api = useStudyCanvas();
  if (!("ink" in data)) return null;
  const { ink, box } = data;
  const dx = ink.at.x - box.x;
  const dy = ink.at.y - box.y;
  const width = inkLineWidth(ink);
  const look = BRUSH_LOOK[ink.brush ?? "pen"];
  const path = inkPath(ink.points, dx, dy);
  const colour = `var(${roleToken(ink.color ?? "ink-1")})`;
  const pressured = ink.points.some((point) => point.length === 3);
  return (
    <div
      data-wb-object={ink.id}
      data-wb-ink={ink.id}
      className={cn(
        "relative h-full w-full",
        selected &&
          "outline outline-1 outline-offset-2 outline-primary outline-dashed",
      )}
      style={{ opacity: api.erasing.has(ink.id) ? 0.4 : 1 }}
    >
      <AnchorHandles />
      <svg
        aria-hidden
        className="absolute inset-0 overflow-visible"
        width={box.w}
        height={box.h}
      >
        <path
          d={path}
          fill="none"
          stroke="transparent"
          strokeWidth={width + 12}
          strokeLinecap="round"
          strokeLinejoin="round"
          style={{ pointerEvents: "stroke" }}
        />
        <g
          opacity={look.opacity}
          style={{
            stroke: colour,
            fill: "none",
            strokeLinecap: "round",
            strokeLinejoin: "round",
            pointerEvents: "none",
          }}
        >
          {pressured ? (
            ink.points.slice(1).map((point, i) => {
              const before = ink.points[i]!;
              const pressure = ((before[2] ?? 0.5) + (point[2] ?? 0.5)) / 2;
              return (
                <path
                  key={i}
                  d={inkPath([before, point], dx, dy)}
                  strokeWidth={width * (0.4 + pressure * 1.2)}
                />
              );
            })
          ) : (
            <path d={path} strokeWidth={width} />
          )}
        </g>
      </svg>
    </div>
  );
}

function FrameNodeView({ data, selected }: NodeProps<WbFlowNode>) {
  const api = useStudyCanvas();
  if (!("object" in data) || data.object.type !== "frame") return null;
  const frame: WbFrame = data.object;
  const editing = api.editingId === frame.id;
  return (
    <div
      data-wb-object={frame.id}
      className={cn(
        "relative h-full w-full rounded-md border border-border-strong",
        selectionRing,
        selected && "outline outline-2 outline-primary",
        api.connectTarget === frame.id &&
          "outline outline-2 outline-dashed outline-primary",
      )}
      style={{
        background:
          "color-mix(in oklab, var(--color-surface) 55%, transparent)",
      }}
    >
      <Resizer id={frame.id} />
      <div className="absolute -top-7 left-0 h-6 min-w-24 text-sm font-medium text-muted-foreground">
        {editing ? (
          <TextEditor id={frame.id} value={frame.title ?? ""} />
        ) : (
          frame.title
        )}
      </div>
    </div>
  );
}

function GhostNodeView({ data }: NodeProps<WbFlowNode>) {
  return (
    <div
      data-wb-ghost
      className="h-full w-full rounded-sm border border-dashed border-primary"
      style={{
        background:
          "color-mix(in oklab, var(--color-primary) 40%, transparent)",
      }}
    >
      {"text" in data && data.text ? (
        <p className="h-full overflow-hidden p-3 text-sm whitespace-pre-wrap text-foreground">
          {data.text}
        </p>
      ) : null}
    </div>
  );
}

function PointNodeView() {
  return (
    <div aria-hidden className="size-px">
      <AnchorHandles />
    </div>
  );
}

function ConnectorEdgeView({
  sourceX,
  sourceY,
  targetX,
  targetY,
  selected,
  data,
  markerStart,
  markerEnd,
}: EdgeProps<WbFlowEdge>) {
  const [path, labelX, labelY] = getStraightPath({
    sourceX,
    sourceY,
    targetX,
    targetY,
  });
  const connector = data?.connector;
  return (
    <g data-wb-object={connector?.id}>
      <path d={path} fill="none" stroke="transparent" strokeWidth={16} />
      <path
        d={path}
        fill="none"
        markerStart={markerStart}
        markerEnd={markerEnd}
        style={{
          stroke: selected
            ? "var(--color-primary)"
            : "var(--color-flow-edge-strong)",
          strokeWidth: selected ? 2.5 : 1.5,
          strokeDasharray: DASH[connector?.pattern ?? "solid"],
        }}
      />
      {connector?.label ? (
        <text
          x={labelX}
          y={labelY - 6}
          textAnchor="middle"
          className="fill-muted-foreground text-xs"
          style={{
            paintOrder: "stroke",
            stroke: "var(--color-canvas)",
            strokeWidth: 4,
          }}
        >
          {connector.label}
        </text>
      ) : null}
    </g>
  );
}

export const WB_NODE_TYPES = {
  [WB_NODE.object]: memo(ObjectNodeView),
  [WB_NODE.frame]: memo(FrameNodeView),
  [WB_NODE.point]: memo(PointNodeView),
  [WB_NODE.ink]: memo(InkNodeView),
  [WB_NODE.ghost]: memo(GhostNodeView),
};

export const WB_EDGE_TYPES = {
  [WB_EDGE]: memo(ConnectorEdgeView),
};
