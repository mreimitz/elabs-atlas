import { anchorComponentLayout } from "./anchored-component-layout";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";
// P4: library gap — flow does not re-export `useNodesInitialized`, `useStore`, `useStoreApi` or
// the `Viewport` type (verified-apis.md → flow, "Not re-exported by flow"); read straight from
// the engine, as the DG-06 zone gallery does. `getViewportForBounds` is called through
// `frameViewport` (chrome/fit-padding.ts).
import {
  useNodesInitialized,
  useStore,
  useStoreApi,
  type Viewport,
} from "@xyflow/react";
import { useReactFlow, type Edge, type Node } from "../compat/flow";
import {
  claimLateRelayout,
  keepReaderView,
  sameViewport,
} from "./viewport-keep";
import { MOTION, motionMs, prefersReducedMotion } from "../motion";
import { interpolate, layoutFrame, motionProgress } from "./layout-motion";
import { isZoneNode } from "../nodes/zone-data";
import { keepFloors, type ZoneFloors } from "../nodes/use-zone-autofit";
import {
  layoutManual,
  type DiagramLayoutOptions,
  type DiagramLayoutResult,
} from "./layout-from-spec";
import {
  familyFor,
  layoutWithFamily,
  relayoutWithFamily,
  replaceOrLayoutWithFamily,
} from "./families"; // DG-91 D2
import { replaceWanted } from "./process-drag-rule"; // DG-94 P4e
import { measureProbe } from "./measure-probe";
import type { DiagramKind } from "../spec/dialect/types";
import type { DiagramDirection, HandleAnchor, HandleAnchors } from "./run-elk";
import { keepSelection, unstage, withPositions } from "../state/pipeline"; // DG-12
import { isProcessEdge } from "../state/process-graph"; // DG-94 P4c
// DG-12
import {
  drawnFrame,
  fitSize,
  frameViewport,
  type FitFrame,
  type FitZoomLimits,
} from "../chrome/fit-padding";

/**
 * The zoom floor for fitting. React Flow's default `minZoom` (0.5) cannot show the LR
 * lakehouse in a 710 px pane (DG-03-elk-nested.md §5). `fitView` clamps to the store's
 * `minZoom` unless the call passes one (`@xyflow/system` `fitViewport`), and a zoom below
 * the `minZoom` prop is undone by the next wheel zoom, so the canvas passes this as its
 * `minZoom` prop too.
 */
export const FIT_MIN_ZOOM = 0.1;
const FIT = { padding: 0.1, minZoom: FIT_MIN_ZOOM } as const;

export type LayoutStatus = "pending" | "ready" | "error";

export interface ComponentLayoutChange {
  id: string;
  source: string;
  nodes: Node[];
  edges: Edge[];
  profile: string;
}

export interface UseDiagramLayoutOptions {
  /** Explicit inline expansion preserves the local canvas context. */
  componentChange?: MutableRefObject<ComponentLayoutChange | null>;
  onAnimationStart?: () => void;
  profile?: string;
  /** Change it to lay out the current nodes from scratch (a new graph, a new direction). */
  layoutKey: string | number;
  /** Compiled structure: invalidates in-flight work before the deferred layout key advances. */
  source: string;
  direction: DiagramDirection;
  /** `layout: manual` — positions come from the text; no ELK. */
  manual: boolean;
  /**
   * DG-91 D2: the kind that picks the layout family (`familyFor`). Default `architecture`. Every
   * pane passes `drawnKind(compiled)` (DG-94 refine): the kind whose pipeline drew the scene, not
   * the declared `kind:`, so a kind taken out of `IMPLEMENTED_KINDS` is laid out as the
   * architecture it is then drawn as, and that table stays the whole switch.
   */
  kind?: DiagramKind;
  /** DG-92 S4a2: the sequence lens drawn (`compact` leaves out returns and bars); `full` default. */
  sequenceLens?: "full" | "compact";
  /**
   * DG-95: the ERD family's view (`erdLayoutOptions`, state/erd-graph.ts): the detail drawn, the
   * arrangement and the star's centre. A pane changes `layoutKey` (through its structure) when
   * it changes; every other family ignores it.
   */
  erd?: DiagramLayoutOptions["erd"];
  /**
   * DG-96 T3: the tree family's variant (`TreeCompileView.variant`); a change moves the pane's
   * structure, so `layoutKey`. Every other family ignores it.
   */
  treeVariant?: DiagramLayoutOptions["treeVariant"];
  /** Zones the text marks `collapsed: true` (DG-10 `view.collapsed`). */
  collapse: readonly string[];
  noteAnchors: Readonly<Record<string, string>>;
  /** The canvas's node state: re-read on every change to see measurement and collapse. */
  nodes: Node[];
  /**
   * The compiled edges. A from-scratch layout lays these out — never the edge state, which
   * may hold collapse proxies or (DG-12) leave out edges to nodes not yet placed.
   */
  layoutEdges: Edge[];
  /** DG-12: React's setters — `apply` takes the live selection through an updater. */
  setNodes: Dispatch<SetStateAction<Node[]>>;
  setEdges: Dispatch<SetStateAction<Edge[]>>;
  /**
   * DG-12: the fit of a laid-out graph for the canvas's zoom limits: the box to frame and the
   * padding around it (`chromeFit` keeps it clear of the canvas chrome). The two travel together,
   * since a per-side padding is only right for its own box. Default (absent, or `null`): 10 %
   * around the whole drawn box (`drawnFrame`).
   */
  fitFrame?: (
    nodes: Node[],
    limits: FitZoomLimits,
    edges?: Edge[],
  ) => FitFrame | null;
  /**
   * Called at every point `status` settles to a new value for the run in flight — "pending" the
   * moment a fresh `layoutKey` starts, then "ready" or "error" once it lands. The caller writes
   * this straight to whatever it needs to track readiness by (`canvas-pane.tsx` →
   * `layout-ready-store.ts`) instead of watching the returned `status` in its own effect.
   */
  onSettled?: (status: LayoutStatus) => void;
  /**
   * DG-94 P4c: when this alone changes (a manual process's written positions,
   * `processPositionsKey`), the current nodes are placed again through the family, with their
   * edges re-routed, but the view is not fitted and nothing animates: a drag or a nudge keeps the
   * camera where the user put it. A change that comes with a new `layoutKey` is the full layout's.
   */
  replaceKey?: string;
}

export interface DiagramLayout {
  status: LayoutStatus;
  /**
   * Wave-2 review M1 — fits the last layout again through the same chrome-aware path, for a
   * pane that changed size. A no-op before the first fit, and while the user has moved the
   * view away from the last fit (panned, zoomed, the minimap, the zoom buttons); the next
   * layout's fit (a new diagram, Auto layout, a collapse) re-arms it. Stable across renders.
   */
  refit: () => void;
  /** An explicit Fit command re-arms framing even after the person moved the camera. */
  fit: () => void;
  /** DG-285 (A16): whether the person moved the camera off the last fit. Stable. */
  moved: () => boolean;
  /**
   * The peer-band floors of the layout on the canvas (`DiagramLayoutResult.zoneFloors`), set
   * with its nodes; the pane hands them to DG-06's auto-fit, so the fit keeps the equal bands
   * the layout drew. Empty for a manual layout and for every family but `layered`.
   */
  zoneFloors: ZoneFloors;
}

const NO_FLOORS: ZoneFloors = new Map();

/** The zones that are collapsed right now, as one comparable string. */
function collapsedKey(nodes: readonly Node[]): string {
  return nodes
    .filter((node) => isZoneNode(node) && node.data.collapsed)
    .map((node) => node.id)
    .sort()
    .join(",");
}

/** Every visible node has a measured box (React Flow's `getNodes()`). */
function isMeasured(nodes: readonly Node[]): boolean {
  return (
    nodes.length > 0 &&
    nodes.every(
      (node) => node.hidden || (node.measured?.width && node.measured.height),
    )
  );
}

/**
 * DG-12 — `measured` agrees with the DOM box React Flow measures (`offsetWidth`/`offsetHeight`,
 * @xyflow/system `getDimensions`) for every visible node.
 *
 * P4: library gap — CanvasShell's `useMeasuredNodes` caches each node's last measured size by
 * id and merges it into every node the app passes in (flow canvas-shell/use-measured-nodes.ts
 * L80–90). A node restaged with a new look (top bar "Cards": icon → card) therefore arrives
 * "measured" at its OLD size, and ELK would lay out the old boxes (cards overflowing their
 * zones). The ResizeObserver reports the real size a frame later, which re-runs the layout
 * effect. docs/findings/DG-12-editor-integration.md.
 */
function matchesDom(root: HTMLElement | null, nodes: readonly Node[]): boolean {
  if (!root) return true;
  return nodes.every((node) => {
    if (node.hidden) return true;
    const el = root.querySelector<HTMLElement>(
      `.react-flow__node[data-id="${CSS.escape(node.id)}"]`,
    );
    return (
      !el ||
      (el.offsetWidth === node.measured?.width &&
        el.offsetHeight === node.measured.height)
    );
  });
}

/**
 * DG-11 — lays the diagram out once its nodes are measured, re-lays out the visible graph
 * when a zone is collapsed or expanded on the canvas. Component disclosure preserves the
 * camera; other layouts fit the diagram. Must run inside `ReactFlowProvider`. Returns the status the
 * pane shows: nodes stay invisible behind a loading state until the layout lands.
 */
/** DG-94 P4c: no written positions equal this: the canvas needs a re-place for the latest ones. */
const DIRTY = "\u0000dirty";

export function useDiagramLayout(
  options: UseDiagramLayoutOptions,
): DiagramLayout {
  const {
    layoutKey,
    source,
    direction,
    manual,
    collapse,
    noteAnchors,
    nodes,
    layoutEdges,
    setNodes,
    setEdges,
    fitFrame,
    onSettled,
    kind,
    sequenceLens,
    replaceKey = "",
    erd,
    treeVariant,
  } = options;
  const family = familyFor(kind);
  const { setViewport, getNodes, getEdges, getInternalNode } = useReactFlow();
  const flowStore = useStoreApi(); // DG-12: the fit
  const initialized = useNodesInitialized();
  const domNode = useStore((state) => state.domNode); // DG-12: `matchesDom`
  // A port list can change without changing its node's dimensions. Subscribe to the
  // actual measured handles so the layout waits for the new IDs, not stale bounds.
  const namedHandleMeasurements = useStore((state) =>
    JSON.stringify(
      [...state.nodeLookup.values()]
        .filter((node) => node.type === "arch/composite")
        .map((node) => [node.id, node.internals.handleBounds]),
    ),
  );
  const measuredHandles = (
    measured: Node[],
    edges: Edge[],
  ): HandleAnchors | undefined => {
    const anchors = new Map<string, Map<string, HandleAnchor>>();
    for (const node of measured) {
      if (node.type !== "arch/composite") continue;
      const bounds = getInternalNode(node.id)?.internals.handleBounds;
      const entries = new Map<string, HandleAnchor>();
      for (const handle of [
        ...(bounds?.source ?? []),
        ...(bounds?.target ?? []),
      ]) {
        if (!handle.id?.includes(":inner:")) continue;
        entries.set(handle.id, {
          id: handle.id,
          side: handle.position,
          x: handle.x + handle.width / 2,
          y: handle.y + handle.height / 2,
        });
      }
      anchors.set(node.id, entries);
    }
    for (const edge of edges) {
      if (
        edge.sourceHandle?.startsWith("out:inner:") &&
        !anchors.get(edge.source)?.has(edge.sourceHandle)
      )
        return;
      if (
        edge.targetHandle?.startsWith("in:inner:") &&
        !anchors.get(edge.target)?.has(edge.targetHandle)
      )
        return;
    }
    return anchors;
  };
  const [settled, setSettled] = useState<{
    key: string | number;
    status: LayoutStatus;
  }>({
    key: Number.NaN,
    status: "pending",
  });
  const status: LayoutStatus =
    settled.key === layoutKey ? settled.status : "pending";
  const busy = useRef(false);
  const laidOutKey = useRef<string | number | null>(null);
  // DG-94 P4c: the written positions the canvas shows (`null` before the first layout, `DIRTY`
  // when a result was dropped and the canvas may show neither), the latest compiled ones, and the
  // positions whose re-place failed once (the retry lays the scene out in full).
  const shownPositions = useRef<string | null>(null);
  const latestPositions = useRef(replaceKey);
  latestPositions.current = replaceKey;
  const failedPositions = useRef<string | null>(null);
  // DG-94 P4e: the structure and the drawn kind of the last full layout applied. A re-place runs
  // only on that structure: a compile that changes the structure (and the positions with it)
  // restages the canvas in the same commit, so its nodes are still the old ones there.
  const laid = useRef<{ source: string; kind: DiagramKind | undefined } | null>(
    null,
  );
  const foldedKey = useRef("");
  const folded = collapsedKey(nodes);
  const latestFold = useRef(folded);
  latestFold.current = folded;
  // The key of the latest render: a run that finishes after the key moved on is dropped.
  const latestKey = useRef(layoutKey);
  latestKey.current = layoutKey;
  const latestSource = useRef(source);
  latestSource.current = source;
  // DG-12: the last layout's nodes, until the fit effect below has fitted them.
  const revealPending = useRef(false);
  const onAnimationStart = options.onAnimationStart;
  useLayoutEffect(() => {
    if (!revealPending.current) return;
    revealPending.current = false;
    onAnimationStart?.();
  }, [nodes, onAnimationStart]);
  const componentSnapshots = useRef(
    new Map<
      string,
      { source: string; layout: { nodes: Node[]; edges: Edge[] } }
    >(),
  );
  const previousLayout = useRef<{ nodes: Node[]; edges: Edge[] } | null>(null);
  const [zoneFloors, setZoneFloors] = useState<ZoneFloors>(NO_FLOORS);
  const shownFloors = useRef<ZoneFloors>(NO_FLOORS);
  const cancelMotion = useRef<(() => void) | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      cancelMotion.current?.();
    };
  }, []);
  useEffect(() => {
    cancelMotion.current?.();
  }, [source, layoutKey]);
  // Wave-2 M1: the last fitted layout and the viewport that fit set — `refit`'s input, and how
  // it tells a view the user moved from the one the fit left.
  const lastFit = useRef<{
    laid: Node[];
    edges?: Edge[];
    viewport: Viewport;
  } | null>(null);
  // DG-95 E5 refine 4: the late re-layout of a primed-late ERD is scheduled for one (key, source).
  // The full-layout run for that very pair claims it when it starts (`claimLateRelayout`) and
  // carries it as its own `late` argument to `apply`; no other run (a zone fold) can read it, and
  // a run for another key or source drops it.
  const lateRelayout = useRef<{ key: string | number; source: string } | null>(
    null,
  );
  const fitFrameRef = useRef(fitFrame);
  fitFrameRef.current = fitFrame;
  /** The fit of `laid`: the pane's own, else the default 10 % around the drawn box. */
  const frameOf = useCallback(
    (laid: Node[], limits: FitZoomLimits, edges?: Edge[]) =>
      fitFrameRef.current?.(laid, limits, edges) ??
      drawnFrame(laid, FIT.padding),
    [],
  );
  const onSettledRef = useRef(onSettled);
  onSettledRef.current = onSettled;

  /** `setSettled`, plus the caller's own notification — the one place `status` actually settles. */
  const settle = useCallback(
    (next: { key: string | number; status: LayoutStatus }) => {
      setSettled(next);
      onSettledRef.current?.(next.status);
    },
    [],
  );

  // The chrome-aware fit of one layout; every fit goes through here.
  // P4: library gap — `fitView` reads React Flow's node sizes, and CanvasShell merges each
  // zone's cached pre-layout size into the laid-out node (see `matchesDom`); React Flow resolves
  // a queued `fitView` in `setNodes` with those (@xyflow/react store `setNodes`), so after
  // TB → LR the diagram sat 144 px above centre. This is `fitView`'s own maths
  // (`getViewportForBounds`, the store's zoom limits: the canvas's `minZoom`, FIT_MIN_ZOOM) on
  // the layout's own box. docs/findings/DG-12-editor-integration.md.
  const fitLaid = useCallback(
    (laid: Node[], edges?: Edge[]) => {
      const state = flowStore.getState();
      const { minZoom, maxZoom } = state;
      const frame = frameOf(laid, { minZoom, maxZoom }, edges);
      if (!frame) return;
      // The pane's own box, as the frame's panel clearances were measured in it.
      const { width, height } = fitSize(state.domNode, state);
      const viewport = frameViewport(frame, width, height, {
        minZoom,
        maxZoom,
      });
      lastFit.current = { laid, edges, viewport };
      void setViewport(viewport);
    },
    [flowStore, setViewport, frameOf],
  );

  const refit = useCallback(() => {
    const last = lastFit.current;
    if (!last) return;
    const [x, y, zoom] = flowStore.getState().transform;
    // Moved by the user since the last fit: leave their view alone.
    if (!sameViewport({ x, y, zoom }, last.viewport)) return;
    fitLaid(last.laid, last.edges);
  }, [flowStore, fitLaid]);

  /** DG-285 (A16): the person moved the camera off the last fit (presenting hands it over). */
  const moved = useCallback(() => {
    const last = lastFit.current;
    if (!last) return false;
    const [x, y, zoom] = flowStore.getState().transform;
    return !sameViewport({ x, y, zoom }, last.viewport);
  }, [flowStore]);

  // The "Fit view" control: frames what is drawn now (a fold, a zone resized by auto-fit or a
  // drag since the last layout moved the boxes), not the last layout's boxes.
  const fit = useCallback(() => {
    const state = flowStore.getState();
    const shown = state.nodes as Node[];
    if (shown.some((node) => !node.hidden && node.parentId === undefined))
      fitLaid(shown, state.edges as Edge[]);
    else if (lastFit.current)
      fitLaid(lastFit.current.laid, lastFit.current.edges);
  }, [flowStore, fitLaid]);

  const apply = async (
    result: DiagramLayoutResult,
    fold?: string,
    late = false,
    /** DG-94 P4c: a re-place (`replaceKey`) neither animates nor fits. */
    replace = false,
  ): Promise<boolean> => {
    cancelMotion.current?.();
    let keepView = false;
    if (late) {
      const [x, y, zoom] = flowStore.getState().transform;
      keepView = keepReaderView({ x, y, zoom }, lastFit.current?.viewport);
    }
    const requested = options.componentChange?.current;
    const change = requested?.profile === options.profile ? requested : null;
    if (requested && !change) {
      if (options.componentChange) options.componentChange.current = null;
      options.onAnimationStart?.();
    }
    if (!change) componentSnapshots.current.clear();
    let after = { nodes: result.nodes.map(unstage), edges: result.edges };
    const before = change
      ? { nodes: change.nodes, edges: change.edges }
      : previousLayout.current;
    let finishCollapse: (() => void) | undefined;
    if (change && before) {
      const expanded =
        after.nodes.find((node) => node.id === change.id)?.type === "arch/zone";
      const saved = componentSnapshots.current.get(change.id);
      if (!expanded && saved?.source === change.source) {
        const boxes = new Map(
          saved.layout.nodes.map((node) => [node.id, node]),
        );
        const routes = new Map(
          saved.layout.edges.map((edge) => [edge.id, edge.data?.route]),
        );
        after = {
          nodes: after.nodes.map((node) => {
            const old = boxes.get(node.id);
            return old
              ? {
                  ...node,
                  position: old.position,
                  width: old.width,
                  height: old.height,
                }
              : node;
          }),
          edges: after.edges.map((edge) => ({
            ...edge,
            data: { ...edge.data, route: routes.get(edge.id) },
          })),
        };
        // A reverse click can arrive while this collapse is still moving. Keep the
        // canonical compact geometry until the collapse actually finishes; otherwise
        // reopening would save an interpolated box as the next collapsed shape.
        finishCollapse = () => {
          if (componentSnapshots.current.get(change.id) === saved)
            componentSnapshots.current.delete(change.id);
        };
      } else {
        after = anchorComponentLayout(before, after, change.id, direction);
        if (expanded && saved?.source !== source)
          componentSnapshots.current.set(change.id, { source, layout: before });
      }
    }
    const duration =
      before && !manual && !replace ? motionMs(change ? "camera" : "base") : 0;
    const key = layoutKey,
      input = source;
    const valid = () =>
      mounted.current &&
      key === latestKey.current &&
      input === latestSource.current &&
      (fold === undefined || fold === latestFold.current);
    if (!valid()) return false;
    foldedKey.current = collapsedKey(result.nodes);
    // A full layout (or re-place) replaces the floors. After a fold on the canvas, a zone folded
    // away keeps its band floor only from the same run and while its band stands (`keepFloors`,
    // DG-118): a floor never outlives an edit, direction change or band member hidden since.
    const floors =
      fold === undefined
        ? (result.zoneFloors ?? NO_FLOORS)
        : keepFloors(
            result.zoneFloors ?? NO_FLOORS,
            shownFloors.current,
            result.nodes,
          );
    const commit = (frame: typeof after) => {
      shownFloors.current = floors;
      setZoneFloors(floors);
      setNodes((live) => keepSelection(frame.nodes, live));
      setEdges((live) => keepSelection(frame.edges, live));
      previousLayout.current = frame;
      if (change) revealPending.current = true;
    };
    if (!before || duration === 0) {
      commit(after);
      if (replace) return true;
      if (keepView && lastFit.current)
        lastFit.current = {
          ...lastFit.current,
          laid: after.nodes,
          edges: after.edges,
        };
      else if (!change) fitLaid(after.nodes, after.edges);
      else lastFit.current = null;
      if (
        options.componentChange &&
        options.componentChange.current === change
      ) {
        finishCollapse?.();
        options.componentChange.current = null;
      }
      return true;
    }
    const { minZoom, maxZoom, transform, ...pane } = flowStore.getState();
    const { width, height } = fitSize(pane.domNode, pane);
    const frame =
      change || keepView
        ? null
        : frameOf(after.nodes, { minZoom, maxZoom }, after.edges);
    const from = { x: transform[0], y: transform[1], zoom: transform[2] };
    const to = frame
      ? frameViewport(frame, width, height, { minZoom, maxZoom })
      : from;
    return new Promise((resolve) => {
      let frame = 0;
      const start = performance.now();
      const cancel = () => {
        cancelAnimationFrame(frame);
        resolve(false);
      };
      cancelMotion.current = cancel;
      const tick = (now: number) => {
        if (!valid()) {
          cancel();
          return;
        }
        const raw = prefersReducedMotion()
          ? 1
          : Math.min(1, (now - start) / duration);
        const progress = motionProgress(MOTION.ease, raw);
        commit(layoutFrame(before, after, progress, Boolean(change)));
        // A kept view (the person's own camera) is never driven by the animation.
        if (!change && !keepView)
          void setViewport({
            x: interpolate(from.x, to.x, progress),
            y: interpolate(from.y, to.y, progress),
            zoom: interpolate(from.zoom, to.zoom, progress),
          });
        if (raw < 1) frame = requestAnimationFrame(tick);
        else {
          lastFit.current = change
            ? null
            : {
                laid: after.nodes,
                edges: after.edges,
                viewport:
                  keepView && lastFit.current ? lastFit.current.viewport : to,
              };
          if (
            options.componentChange &&
            options.componentChange.current === change
          ) {
            finishCollapse?.();
            options.componentChange.current = null;
          }
          if (cancelMotion.current === cancel) cancelMotion.current = null;
          resolve(true);
        }
      };
      frame = requestAnimationFrame(tick);
    });
  };

  // Full layout: once per `layoutKey`, when every visible node has been measured.
  useEffect(() => {
    if (!initialized || busy.current || laidOutKey.current === layoutKey)
      return;
    const measured = getNodes();
    if (!isMeasured(measured) || !matchesDom(domNode ?? null, measured)) return;
    const handleAnchors = measuredHandles(measured, layoutEdges);
    if (!handleAnchors) return;
    // DG-15: shown before the fold — `collapseGroup` snapshots each child of a zone collapsed
    // on the canvas, and a child staged invisible (`stageGraph`: new, or moved into the zone)
    // came back invisible on expand. P4: library gap — `expandGroup` restores the snapshot
    // whole (docs/findings/DG-15-manual-layout.md §4).
    // DG-94 P4c: the run reads the written positions of the text it starts for, never what the
    // canvas nodes carry (a position-only patch may not have reached them yet).
    const runPositions = replaceKey;
    const current = withPositions(measured.map(unstage), runPositions);
    const key = layoutKey;
    const input = source;
    const runKind = kind;
    busy.current = true;
    laidOutKey.current = key;
    // This run owns the late flag from here: claimed and cleared, so it cannot leak to another run.
    const late = claimLateRelayout(lateRelayout.current, key, input);
    lateRelayout.current = null;
    onSettledRef.current?.("pending");
    const layoutOptions = {
      direction,
      noteAnchors,
      collapse,
      handleAnchors,
      sequenceLens,
      erd, // DG-95
      treeVariant, // DG-96
    };
    const run = manual
      ? Promise.resolve(layoutManual(current, layoutEdges, layoutOptions))
      : layoutWithFamily(
          family,
          // DG-96 T3: the canvas element, where the tree family measures its cards.
          { nodes: current, edges: layoutEdges, root: domNode ?? null },
          layoutOptions,
          measureProbe,
        );
    run
      .then(async (result) => {
        if (
          !mounted.current ||
          key !== latestKey.current ||
          input !== latestSource.current
        ) {
          // Stale: a newer graph arrived mid-run. Re-render so this effect runs for it.
          return;
        }
        if (result.engine === "dagre")
          throw new Error("ELK failed; flow fell back to dagre");
        if (await apply(result, undefined, late)) {
          shownPositions.current = runPositions; // DG-94 P4c
          laid.current = { source: input, kind: runKind }; // DG-94 P4e
          settle({ key, status: "ready" });
        }
        // DG-95 E5 refine 2: the family stopped waiting for a web face its text needs; once it
        // has loaded, lay the same scene out once more (the faces are then primed, so no third).
        // A macrotask later, so this run has released `busy` even when the faces were already in.
        void result.late?.then(() =>
          setTimeout(() => {
            if (
              !mounted.current ||
              key !== latestKey.current ||
              input !== latestSource.current
            )
              return;
            laidOutKey.current = null;
            lateRelayout.current = { key, source: input };
            setSettled((previous) => ({ ...previous }));
          }, 0),
        );
      })
      .catch((error: unknown) => {
        console.error("[DG-11] layout failed", error);
        if (
          mounted.current &&
          key === latestKey.current &&
          input === latestSource.current
        )
          settle({ key, status: "error" });
      })
      .finally(() => {
        busy.current = false;
        if (
          mounted.current &&
          (key !== latestKey.current || input !== latestSource.current)
        )
          setSettled((previous) => ({ ...previous }));
      });
    // The option values are read when a run starts; these are the triggers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialized, nodes, layoutKey, settled, namedHandleMeasurements]);

  // DG-94 P4c: the written positions alone changed (a drag, a nudge, its undo or redo, a hand
  // edit): place the scene again through the family (one placement round from its prepared
  // sizing, `replaceWithFamily`), with no fit and no animation. Each run is for the positions it
  // started with and is applied only if they are still the latest; otherwise it is dropped and a
  // run for the latest starts. A failed run shows the hidden edges again and is retried once as
  // a full family layout from a fresh sizing (P4e: the failed entry is forgotten first; still
  // without a fit); a second failure gives up on those positions. `onSettled` reports "pending"
  // until the run lands, so nothing captures the canvas mid-way. P4e: only a process, on the
  // structure of the last full layout of a process (`replaceWanted`); a structure or kind change
  // is the full layout's, positions and all.
  useEffect(() => {
    if (
      !replaceWanted(
        {
          ready: status === "ready",
          busy: busy.current,
          manual,
          source,
          kind,
          positions: replaceKey,
          shown: shownPositions.current,
        },
        laid.current,
      )
    )
      return;
    const want = replaceKey;
    const full = failedPositions.current === want;
    busy.current = true;
    const key = layoutKey;
    const input = source;
    onSettledRef.current?.("pending");
    const nodesNow = withPositions(getNodes().map(unstage), want);
    const scene = {
      nodes: nodesNow,
      edges: layoutEdges,
      root: domNode ?? null,
    };
    const options = {
      direction,
      noteAnchors,
      collapse,
      handleAnchors: measuredHandles(nodesNow, layoutEdges),
      sequenceLens,
      erd, // DG-95
      treeVariant, // DG-96
    };
    replaceOrLayoutWithFamily(family, scene, options, measureProbe, full)
      .then(async (result) => {
        if (
          !mounted.current ||
          key !== latestKey.current ||
          input !== latestSource.current
        )
          return; // a new structure: the full layout takes over
        if (result.engine === "dagre")
          throw new Error("ELK failed; flow fell back to dagre");
        if (want !== latestPositions.current) {
          // Stale: the text moved on. The canvas may show neither (a drag already moved the
          // step), so the next run is for the latest positions whatever they are.
          shownPositions.current = DIRTY;
          return;
        }
        if (await apply(result, undefined, false, true)) {
          shownPositions.current = want;
          failedPositions.current = null;
          onSettledRef.current?.("ready");
        }
      })
      .catch((error: unknown) => {
        console.error("[DG-94] re-place failed", error);
        if (!mounted.current) return;
        // The edges a drag hid lead to old places, but a canvas without them is worse.
        setEdges((live) =>
          live.map((edge) =>
            edge.hidden && isProcessEdge(edge)
              ? { ...edge, hidden: false }
              : edge,
          ),
        );
        if (failedPositions.current !== want) failedPositions.current = want;
        else {
          shownPositions.current = want; // give up on these positions
          onSettledRef.current?.("ready");
        }
      })
      .finally(() => {
        busy.current = false;
        if (mounted.current) setSettled((previous) => ({ ...previous }));
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replaceKey, status, settled]);

  // A zone collapsed or expanded on the canvas (ZoneNode's toggle → flow `toggleCollapse`).
  useEffect(() => {
    if (
      status !== "ready" ||
      manual ||
      busy.current ||
      folded === foldedKey.current
    )
      return;
    foldedKey.current = folded;
    busy.current = true;
    const key = layoutKey;
    const input = source;
    const fold = folded;
    const shown = getNodes();
    const edges = getEdges();
    relayoutWithFamily(
      family,
      { nodes: shown, edges, root: domNode ?? null },
      {
        direction,
        noteAnchors,
        handleAnchors: measuredHandles(shown, edges),
        sequenceLens,
        erd, // DG-95
        treeVariant, // DG-96
      },
      measureProbe,
    )
      .then(async (result) => {
        if (
          !mounted.current ||
          key !== latestKey.current ||
          input !== latestSource.current ||
          fold !== latestFold.current
        ) {
          // Release a full layout that was waiting for this obsolete fold to finish.
          return;
        }
        if (result.engine !== "dagre") {
          settle({ key, status: "pending" });
          if (await apply(result, fold)) settle({ key, status: "ready" });
        }
      })
      .catch((error: unknown) =>
        console.error("[DG-11] re-layout failed", error),
      )
      .finally(() => {
        busy.current = false;
        if (
          mounted.current &&
          key === latestKey.current &&
          input === latestSource.current &&
          fold !== latestFold.current
        )
          settle({ key, status: "ready" });
        if (
          mounted.current &&
          (key !== latestKey.current || input !== latestSource.current)
        )
          setSettled((previous) => ({ ...previous }));
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folded, status, settled]);

  return { status, refit, fit, moved, zoneFloors };
}
