/**
 * DG-93 D2c — the canvas half of reordering a marketecture under `layout: manual`: drag a tile or
 * region to a new place among its siblings, drag the handle in a gap to resize its two
 * neighbours, or use the keyboard (Alt+arrows, Alt+Shift+arrows). Every gesture ends in one text
 * edit (`spec/dialect/marketecture-edit.ts`: an order, or two weights, never a position), so one
 * gesture is one undo step. Under auto layout the same gesture first asks "Switch to manual
 * layout?" (the architecture first-drag prompt, answered through `layoutBridge`).
 *
 * Dragging uses React Flow's own node drag: the node follows the pointer, a bar shows where it
 * would land (`nodes/marketecture/reorder-store.ts`, drawn by the region renderer), and on
 * release the node is put back where the layout has it, then the edit is written and the layout
 * draws the new order. A drop outside the tile's own region is refused (the tile snaps back and
 * the change is announced): moving a child to another region is not a reorder. Registered only
 * while the canvas is editable, so read-only views (view mode, presenting, a locked lens) never
 * reorder. The first-drag prompt's "Put it back" writes nothing; the tile has already snapped back.
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type KeyboardEvent,
} from "react";
import { useReactFlow, type Node } from "../compat/flow";
import {
  mkReorder,
  registerMkReorderHost,
} from "../nodes/marketecture/reorder-store";
import { focusCanvasElement } from "../interaction/focus-canvas";
import { reorderEdit, weightsEdit } from "../spec/dialect/marketecture-edit";
import { MK_ROOT_ID } from "../spec/flow-spec/marketecture";
import { diagramStore, editActions } from "../state/diagram-store";
import { layoutBridge } from "./layout-bridge";
import {
  intrinsicMinima,
  moveAnnouncement,
  nudgeOrder,
  nudgeWeight,
  planInsert,
  planRegions,
  planWeights,
  type MkPlanRegion,
  type PlanNode,
} from "./marketecture-plan";

export interface MarketectureReorder {
  /** The first-drag prompt was confirmed: write `layout: manual` and the change. */
  keep: () => void;
  /** The first-drag prompt was cancelled: nothing was written. */
  undo: () => void;
  /** CanvasShell props for a marketecture canvas. */
  props: {
    onNodeDragStart: (event: unknown, node: Node, nodes: Node[]) => void;
    onNodeDrag: (event: unknown, node: Node, nodes: Node[]) => void;
    onNodeDragStop: (event: unknown, node: Node, nodes: Node[]) => void;
    onSelectionDragStart: (event: unknown, nodes: Node[]) => void;
    onSelectionDragStop: (event: unknown, nodes: Node[]) => void;
    onKeyDownCapture: (event: KeyboardEvent) => void;
  };
}

/** How far Alt+Shift+arrow moves a boundary, in drawing px. */
const WEIGHT_STEP = 24;

const isManual = () => diagramStore.get().compiled.ast?.layout === "manual";

type Pending =
  | {
      kind: "order";
      region: string;
      order: string[];
      id: string;
      host: string;
      text: string;
    }
  | {
      kind: "weights";
      weights: Record<string, number>;
      host: string;
      text: string;
    };

const ARROWS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]);

/** `enabled`: a marketecture file on a canvas that may be edited. */
export function useMarketectureReorder(enabled: boolean): MarketectureReorder {
  const {
    getNodes,
    getEdges,
    getNode,
    getInternalNode,
    getViewport,
    setNodes,
  } = useReactFlow();
  // Where the nodes were when a drag began (what "snap back" restores).
  const before = useRef<Map<
    string,
    { x: number; y: number; zIndex: number | undefined }
  > | null>(null);
  const pending = useRef<Pending | null>(null);
  const minimaCache = useRef<{
    key: string;
    minima: Map<string, number>;
  } | null>(null);

  const plans = useCallback(
    () => planRegions(getNodes() as unknown as PlanNode[]),
    [getNodes],
  );

  const restore = useCallback(() => {
    const start = before.current;
    before.current = null;
    if (!start) return;
    setNodes((live) =>
      live.map((node) => {
        const was = start.get(node.id);
        return was
          ? {
              ...node,
              position: { x: was.x, y: was.y },
              zIndex: was.zIndex,
            }
          : node;
      }),
    );
  }, [setNodes]);

  /** Each child's intrinsic main-axis size (the engine's floor), for a region's weights. */
  const minimaOf = useCallback(
    (region: MkPlanRegion): Map<string, number> => {
      const key = `${region.id}|${diagramStore.get().text}`;
      if (minimaCache.current?.key === key) return minimaCache.current.minima;
      const minima = intrinsicMinima(region, {
        nodes: getNodes(),
        edges: getEdges(),
      });
      minimaCache.current = { key, minima };
      return minima;
    },
    [getNodes, getEdges],
  );

  const say = useCallback((host: string, text: string) => {
    // One host, one live region: the region that holds the moved child.
    mkReorder.set({ announcement: { host, text } });
  }, []);

  const write = useCallback(
    (change: Pending, switchToManual: boolean) => {
      const focused =
        document.activeElement?.closest(".react-flow__node") !== null;
      const edit =
        change.kind === "order"
          ? reorderEdit(change.region, change.order, switchToManual)
          : weightsEdit(change.weights, switchToManual);
      if (!editActions.applyEdit(edit)) {
        say(change.host, "That change could not be written.");
        return;
      }
      say(change.host, change.text);
      if (change.kind === "order" && focused) focusCanvasElement(change.id);
    },
    [say],
  );

  /** Write a change, or ask the first-drag question under auto layout. */
  const settle = useCallback(
    (change: Pending) => {
      if (!isManual()) {
        pending.current = change;
        layoutBridge.ask("first-drag");
        return;
      }
      write(change, false);
    },
    [write],
  );

  const orderChange = useCallback(
    (region: MkPlanRegion, order: string[], id: string): Pending => ({
      kind: "order",
      region: region.id,
      order,
      id,
      host: region.id,
      text: moveAnnouncement(region, order, id),
    }),
    [],
  );

  /** The plan for a dragged node: `cross` when its centre left its own region. */
  const planDrag = useCallback(
    (node: Node) => {
      const parent = node.parentId;
      const region = parent ? plans().get(parent) : undefined;
      const internal = getInternalNode(node.id);
      const parentAt = parent
        ? getInternalNode(parent)?.internals.positionAbsolute
        : undefined;
      if (!region || !internal || !parentAt) return null;
      // The event's own position is the live one (the store's absolute position lags a frame).
      const w = internal.measured.width || node.width || 0;
      const h = internal.measured.height || node.height || 0;
      const point = {
        x: parentAt.x + node.position.x + w / 2,
        y: parentAt.y + node.position.y + h / 2,
      };
      const geometry = (
        getNode(parent!)?.data as
          | {
              geometry?: {
                rect: { x: number; y: number; width: number; height: number };
              };
            }
          | undefined
      )?.geometry;
      const rect = geometry?.rect;
      const cross =
        rect !== undefined &&
        (point.x < rect.x ||
          point.x > rect.x + rect.width ||
          point.y < rect.y ||
          point.y > rect.y + rect.height);
      return { region, cross, plan: planInsert(region, node.id, point) };
    },
    [plans, getInternalNode, getNode],
  );

  /** Remember where everything is, and lift the dragged nodes above their siblings. */
  const begin = useCallback(
    (ids: readonly string[]) => {
      before.current ??= new Map(
        getNodes().map((node) => [
          node.id,
          { ...node.position, zIndex: node.zIndex },
        ]),
      );
      setNodes((live) =>
        live.map((node) =>
          ids.includes(node.id) ? { ...node, zIndex: 100 } : node,
        ),
      );
    },
    [getNodes, setNodes],
  );

  const onDrag = useCallback(
    (_event: unknown, node: Node, nodes: Node[]) => {
      if (nodes.length > 1) return;
      const result = planDrag(node);
      mkReorder.set({
        guide:
          result && !result.cross && result.plan
            ? {
                region: result.region.id,
                kind: "insert",
                rect: result.plan.guide,
              }
            : null,
      });
    },
    [planDrag],
  );

  const onDragStop = useCallback(
    (_event: unknown, node: Node, nodes: Node[]) => {
      const result = nodes.length > 1 ? null : planDrag(node);
      mkReorder.set({ guide: null });
      restore();
      if (nodes.length > 1) {
        say(
          node.parentId ?? MK_ROOT_ID,
          "Drag one tile or region at a time to reorder.",
        );
        return;
      }
      if (!result || !result.plan) return;
      if (result.cross) {
        say(
          result.region.id,
          `${result.region.items.find((i) => i.id === node.id)?.title ?? node.id} stays in ${result.region.id === MK_ROOT_ID ? "its place" : result.region.title}: a tile reorders within its region, it does not move to another one.`,
        );
        return;
      }
      const now = result.region.items.map((item) => item.id);
      if (result.plan.order.every((id, i) => id === now[i])) return;
      settle(orderChange(result.region, result.plan.order, node.id));
    },
    [planDrag, restore, say, settle, orderChange],
  );

  // ── Weight handles ────────────────────────────────────────────────────────────────

  const weightChange = useCallback(
    (region: MkPlanRegion, gap: number, delta: number) => {
      const plan = planWeights(region, gap, delta, minimaOf(region));
      return plan ? { plan, region } : null;
    },
    [minimaOf],
  );

  useEffect(() => {
    if (!enabled) return;
    const unregister = registerMkReorderHost({
      zoom: () => getViewport().zoom || 1,
      previewWeights: (regionId, gap, delta) => {
        const region = plans().get(regionId);
        const planned = region ? weightChange(region, gap, delta) : null;
        mkReorder.set({
          guide: planned
            ? { region: regionId, kind: "weight", rect: planned.plan.guide }
            : null,
        });
      },
      commitWeights: (regionId, gap, delta) => {
        const region = plans().get(regionId);
        const planned = region ? weightChange(region, gap, delta) : null;
        if (!region || !planned) return;
        const [a, b] = Object.keys(planned.plan.weights).map((id) =>
          region.items.find((item) => item.id === id)!,
        );
        settle({
          kind: "weights",
          weights: planned.plan.weights,
          host: region.id,
          text: `${a!.title} and ${b!.title} resized: weights ${planned.plan.weights[a!.id]} and ${planned.plan.weights[b!.id]}.`,
        });
      },
    });
    return () => {
      pending.current = null;
      before.current = null;
      unregister();
    };
  }, [enabled, getViewport, plans, weightChange, settle]);

  const keep = useCallback(() => {
    const change = pending.current;
    pending.current = null;
    before.current = null;
    if (change) write(change, true);
  }, [write]);
  const undo = useCallback(() => {
    pending.current = null;
    before.current = null;
  }, []);

  // ── Keyboard ──────────────────────────────────────────────────────────────────────

  const onKeyDownCapture = useCallback(
    (event: KeyboardEvent) => {
      if (!ARROWS.has(event.key) || event.ctrlKey || event.metaKey) return;
      const target = event.target instanceof Element ? event.target : null;
      const element = target?.closest<HTMLElement>(".react-flow__node") ?? null;
      const id = element?.dataset.id ?? null;
      if (target === null || element === null || id === null) return;
      // Only the node itself has the keys, not a control inside it.
      if (
        !target.classList.contains("react-flow__node") &&
        target.closest("input, textarea, [contenteditable]")
      )
        return;
      const node = getNode(id);
      const region = node?.parentId ? plans().get(node.parentId) : undefined;
      if (!node || !region) return;
      const swallow = () => {
        event.preventDefault();
        event.stopPropagation();
      };
      // An arrow key alone would nudge a selected node 5 px (React Flow): nothing here is free.
      event.stopPropagation();
      if (!event.altKey) return;
      const back = event.key === "ArrowLeft" || event.key === "ArrowUp";
      const alongRow = event.key === "ArrowLeft" || event.key === "ArrowRight";
      const alongColumn = event.key === "ArrowUp" || event.key === "ArrowDown";
      // The other axis is not this gesture's key (a grid reorders along its rows).
      if (region.direction === "row" ? !alongRow : !alongColumn) return;
      swallow();
      const item = region.items.find((entry) => entry.id === id);
      if (!item) return;
      const host = region.id;
      if (!event.shiftKey) {
        const order = nudgeOrder(region, id, back ? -1 : 1);
        if (!order) {
          say(host, `${item.title} is already ${back ? "first" : "last"}.`);
          return;
        }
        settle(orderChange(region, order, id));
        return;
      }
      if (!region.weighted) {
        say(
          host,
          region.grid
            ? "A grid has equal tracks: there is no weight to change."
            : "Sizes here follow the content: there is no weight to change.",
        );
        return;
      }
      const moved = nudgeWeight(
        region,
        id,
        back ? -1 : 1,
        WEIGHT_STEP,
        minimaOf(region),
      );
      if (!moved) {
        say(
          host,
          `${item.title} is as ${back ? "small" : "large"} as it can be.`,
        );
        return;
      }
      const [a, b] = Object.keys(moved.plan.weights).map((key) =>
        region.items.find((entry) => entry.id === key)!,
      );
      settle({
        kind: "weights",
        weights: moved.plan.weights,
        host,
        text: `${item.title} ${back ? "narrowed" : "widened"}: weight ${moved.plan.weights[id]}, next to ${(a!.id === id ? b : a)!.title} ${moved.plan.weights[(a!.id === id ? b : a)!.id]}.`,
      });
    },
    [getNode, plans, say, settle, orderChange, minimaOf],
  );

  return useMemo(
    () => ({
      keep,
      undo,
      props: {
        onNodeDragStart: (_event: unknown, _node: Node, nodes: Node[]) =>
          begin(nodes.map((n) => n.id)),
        onNodeDrag: onDrag,
        onNodeDragStop: onDragStop,
        onSelectionDragStart: (_event: unknown, nodes: Node[]) =>
          begin(nodes.map((n) => n.id)),
        onSelectionDragStop: (_event: unknown, nodes: Node[]) => {
          mkReorder.set({ guide: null });
          restore();
          if (nodes.length > 0)
            say(
              nodes[0]!.parentId ?? MK_ROOT_ID,
              "Drag one tile or region at a time to reorder.",
            );
        },
        onKeyDownCapture,
      },
    }),
    [keep, undo, begin, onDrag, onDragStop, restore, say, onKeyDownCapture],
  );
}
