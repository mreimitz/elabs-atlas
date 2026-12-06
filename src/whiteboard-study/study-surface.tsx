/**
 * DG-532 study (candidate A): the whiteboard editor study surface. Development builds only,
 * behind `?wb-study` (`flag.ts`); it replaces a document's canvas and inspector in the document
 * view and keeps the Atlas shell (Explorer, breadcrumb bar) around it. Nothing is saved: the
 * board lives in memory and undo is local.
 *
 * Built to measure DG-534's interaction specification and DG-545's snapping, not to ship: tools
 * not built yet (Layout) render disabled.
 *
 * Study extras, part 1: the Pen (D; Shift+D cycles the brush) and the eraser (X, or a pen's
 * eraser end) after DG-535; images dropped, pasted (Mod+V) or chosen with Image, held in memory
 * (`media.ts`) after DG-536; and "Add Atlas asset", which places a diagram or a document excerpt
 * with a live preview (`previews.tsx`) after DG-537.
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import {
  ClipboardPaste,
  Frame,
  Hand,
  ImagePlus,
  LibraryBig,
  Maximize,
  Minus,
  MousePointer2,
  PenLine,
  Plus,
  Presentation,
  Redo2,
  Spline,
  Square,
  StickyNote,
  Type,
  Undo2,
} from "lucide-react";
import {
  Button,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
  Input,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  TooltipProvider,
  cn,
} from "@elabs-ai/components-ui";
import {
  Background,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type EdgeChange,
  type NodeChange,
} from "../compat/flow";
import { AssetBar } from "../shell/asset-bar";
import { WithTooltip } from "../shell/with-tooltip";
import { prefersReducedMotion } from "../motion";
import {
  StudyCanvasContext,
  WB_EDGE_TYPES,
  WB_NODE_TYPES,
  boardToFlow,
  ghostNodes,
  objectLabel,
  type StudyCanvasApi,
  type WbFlowEdge,
  type WbFlowNode,
} from "./board-flow";
import {
  addObject,
  allocateId,
  boxOf,
  facingAnchors,
  formatUnits,
  frameOfMember,
  isBoxed,
  objectById,
  parseUnits,
  recordEdit,
  redoEdit,
  removeObjects,
  reorderObjects,
  round2,
  setObjectBox,
  translateObjects,
  undoEdit,
  unionBox,
  withMembers,
  type BoardHistory,
  type WbBox,
  type WbObject,
  type Whiteboard,
} from "./model";
import {
  BOARD_GRID_UNITS,
  snapBoardRect,
  type BoardAxisMode,
  type BoardGuide,
  type BoardSnapState,
  type BoardSnapTarget,
} from "./snap";
import { loadStudyBoard } from "./sample-board";
import {
  openHostedBoard,
  RECOVERY_LABELS,
  WB_BOARD_PARAM,
  WB_MEDIA_PARAM,
  type HostedBase,
  type HostedBoardApi,
} from "./hosted-board";
import { RecoveryBar } from "./recovery-bar";
import { useHostedBoard } from "./use-hosted-board";
import { managedClient } from "../managed/store";
import {
  WB_MARKS,
  createGestureMarks,
  installRouteMarks,
  studyMark,
  type GestureKind,
} from "./marks";
import {
  BRUSH_LOOK,
  DEFAULT_BRUSH,
  DEFAULT_INK_WIDTH,
  ERASER_RADIUS_PX,
  MIN_POINT_SPACING_PX,
  appendSample,
  buildInk,
  endErase,
  nextBrush,
  objectBounds,
  strokesUnderEraser,
  type InkSample,
  type WbBrush,
} from "./ink";
import {
  IMAGE_TYPES,
  imageFiles,
  placedSize,
  registerMedia,
  releaseStudyMedia,
  rowOfBoxes,
} from "./media";
import {
  endPreviewSession,
  placementSize,
  previewTypeOf,
  rememberAssetHint,
} from "./previews";
import { AssetPicker, type PickedAsset } from "./asset-picker";
import {
  ARROW_DIRECTION,
  STICKY_PASTE_LIMIT,
  TIDY_GAP,
  addConnected,
  applyTidy,
  parseGap,
  placeStickies,
  splitStickies,
  stickyBoxes,
  tidyBoxes,
  tidyItems,
  type ConnectDirection,
  type StickyCell,
  type TidyLayout,
} from "./quick-actions";
import { QUICK_LABELS, SelectionBar, StickyBar } from "./quick-ui";
import { StoryStageStudy } from "./story-stops";
import { STAGE_LABELS } from "./walkthrough";

/** The study's strings, in one place (`conventions/i18n-strings`). */
const LABELS = {
  tools: "Whiteboard tools",
  select: "Select",
  hand: "Hand",
  sticky: "Sticky note",
  text: "Text",
  shape: "Shape",
  connector: "Connector",
  pen: "Pen",
  frame: "Layout and frame",
  image: "Image",
  addAsset: "Add Atlas asset",
  paste: "Paste",
  undo: "Undo",
  redo: "Redo",
  canvas: "Whiteboard canvas",
  outline: "Outline",
  walkthrough: "Walkthrough",
  properties: "Properties",
  nothingSelected: "Nothing selected",
  selected: (n: number) => `${n} selected`,
  x: "X",
  y: "Y",
  w: "Width",
  h: "Height",
  enterNumber: "Enter a number.",
  fit: "Fit board",
  zoomIn: "Zoom in",
  zoomOut: "Zoom out",
  zoomReset: "Zoom to 100%",
  empty: "Double-click to add a note, or pick a tool.",
  nothingToUndo: "Nothing to undo.",
  nothingToRedo: "Nothing to redo.",
  snappingOff: "Snapping off",
  noSteps: "No walkthrough steps yet.",
  newSticky: "",
  newText: "Text",
  newShape: "Label",
  newFrame: "Frame",
  eraser: "Eraser",
  brush: (brush: WbBrush) =>
    `Brush: ${{ pen: "Fine pen", marker: "Marker", highlighter: "Highlighter" }[brush]}`,
  strokeAtCap: "This stroke is at its maximum length.",
  dropHint: "Drop to place the image here",
  imagePlaced: (n: number) =>
    n === 1 ? "1 image placed" : `${n} images placed`,
  imageUnsupported:
    "This file type is not supported. Use PNG, JPEG, WebP or SVG.",
  storyStage: STAGE_LABELS.open,
  pasteRefused: `Press ${typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl+"}V to paste here.`,
} as const;

type Tool =
  | "select"
  | "hand"
  | "sticky"
  | "text"
  | "shape"
  | "connector"
  | "frame"
  | "pen"
  | "eraser";

/** One pen or eraser gesture in progress. */
interface InkGesture {
  mode: "pen" | "eraser";
  pointerId: number;
  samples: InkSample[];
  /** The same points in canvas pixels, for the live line. */
  screen: string[];
  last: { x: number; y: number };
  hits: Set<string>;
  capped: boolean;
}

const MOD_LABEL =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform)
    ? "⌘"
    : "Ctrl+";

function useRouteKey(): string {
  return useSyncExternalStore(
    (notify) => {
      window.addEventListener("hashchange", notify);
      return () => window.removeEventListener("hashchange", notify);
    },
    () => location.hash,
    () => "",
  );
}

/** The study surface; a new route opens a fresh board (and new timing marks). */
export function WhiteboardStudySurface() {
  useEffect(() => installRouteMarks(), []);
  const route = useRouteKey();
  // Review carry-overs: another route's board, or leaving the study, lets go of its pictures
  // (object URLs); leaving the study also aborts preview reads still running and forgets them.
  useEffect(() => () => releaseStudyMedia(), [route]);
  useEffect(() => () => endPreviewSession(), []);
  const hosted = useHostedOpen(route);
  if (hosted.status === "loading") return null;
  if (hosted.status === "failed")
    return (
      <p role="alert" className="m-auto text-sm text-muted-foreground">
        {RECOVERY_LABELS.openFailed}
      </p>
    );
  return (
    <TooltipProvider>
      <ReactFlowProvider key={route}>
        <StudyEditor hosted={hosted.base} mediaDocumentId={hosted.media} />
      </ReactFlowProvider>
    </TooltipProvider>
  );
}

/** The study's URL parameters naming a hosted board and its Media document (S6), development only. */
function hostedParams(): { board: string | null; media: string | null } {
  if (!import.meta.env.DEV || typeof window === "undefined")
    return { board: null, media: null };
  const query = new URLSearchParams(window.location.search);
  return { board: query.get(WB_BOARD_PARAM), media: query.get(WB_MEDIA_PARAM) };
}

type HostedOpen =
  | { status: "loading" }
  | { status: "failed" }
  | { status: "ready"; base: HostedBase | null; media: string | null };

/** S6: reads the hosted board the URL names (once per route); without one the study is in memory. */
function useHostedOpen(route: string): HostedOpen {
  const [params] = useState(hostedParams);
  const [state, setState] = useState<HostedOpen>(() =>
    params.board
      ? { status: "loading" }
      : { status: "ready", base: null, media: null },
  );
  useEffect(() => {
    if (!params.board) return;
    let live = true;
    setState({ status: "loading" });
    openHostedBoard(
      managedClient() as unknown as HostedBoardApi,
      params.board,
    ).then(
      (base) =>
        live && setState({ status: "ready", base, media: params.media }),
      () => live && setState({ status: "failed" }),
    );
    return () => {
      live = false;
    };
  }, [params, route]);
  return state;
}

interface DragState {
  before: Whiteboard;
  ids: string[];
  starts: Map<string, WbBox>;
  union: WbBox;
  targets: BoardSnapTarget[];
  zoom: number;
  snap: BoardSnapState;
  cancelled: boolean;
}

interface ResizeState {
  id: string;
  before: Whiteboard;
  start: WbBox;
  parent: WbBox | null;
  modes: { x: BoardAxisMode; y: BoardAxisMode };
  targets: BoardSnapTarget[];
  snap: BoardSnapState;
}

const DEFAULT_SIZE = {
  sticky: { w: 160, h: 160 },
  text: { w: 240, h: 48 },
  shape: { w: 192, h: 96 },
  frame: { w: 480, h: 320 },
} as const;

const PREFIX = {
  sticky: "n",
  text: "t",
  shape: "s",
  frame: "f",
  connector: "c",
  ink: "ink",
  image: "img",
  placement: "p",
} as const;

function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
  );
}

const snapGrid = (value: number) =>
  Math.round(value / BOARD_GRID_UNITS) * BOARD_GRID_UNITS;

function StudyEditor({
  hosted,
  mediaDocumentId,
}: {
  /** S6: the hosted board the study edits and saves, or null for the in-memory board. */
  hosted: HostedBase | null;
  mediaDocumentId: string | null;
}) {
  const flow = useReactFlow<WbFlowNode, WbFlowEdge>();
  // P4: the flow package does not re-export `useNodesInitialized`; `onInit` fires once the
  // canvas holds its (pre-measured) nodes and viewport.
  const [initialized, setInitialized] = useState(false);
  const [board, setBoardState] = useState<Whiteboard>(
    () => hosted?.board ?? loadStudyBoard(),
  );
  const boardRef = useRef(board);
  const [history, setHistoryState] = useState<BoardHistory>({
    past: [],
    future: [],
  });
  const historyRef = useRef(history);
  const [selection, setSelectionState] = useState<string[]>([]);
  const selectionRef = useRef(selection);
  const [tool, setTool] = useState<Tool>("select");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [connectTarget, setConnectTarget] = useState<string | null>(null);
  const [connectSource, setConnectSource] = useState<string | null>(null);
  const [guides, setGuides] = useState<BoardGuide[]>([]);
  const [status, setStatus] = useState("");
  const [zoom, setZoom] = useState(1);
  const [snapOff, setSnapOff] = useState(false);
  const [ready, setReady] = useState(false);
  const retired = useRef(new Set<string>());
  const canvasRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const resizeRef = useRef<ResizeState | null>(null);
  const altRef = useRef(false);
  const gestures = useMemo(() => createGestureMarks(), []);
  const pressed = useRef(false);
  const nodeCache = useRef(new Map());
  const [brush, setBrush] = useState<WbBrush>(DEFAULT_BRUSH);
  const [erasing, setErasing] = useState<ReadonlySet<string>>(new Set());
  const [dropActive, setDropActive] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const inkRef = useRef<InkGesture | null>(null);
  const livePath = useRef<SVGPathElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const lastPointer = useRef<{ x: number; y: number } | null>(null);
  /** DG-535: one-finger touch draws only until a pen has been seen in this session. */
  const penSeen = useRef(false);
  /** Extras part 2: a Paste as stickies preview, the Tidy popover, the Story stage. */
  const [stickyPreview, setStickyPreview] = useState<{
    cells: StickyCell[];
    boxes: WbBox[];
  } | null>(null);
  const stickyPasteNext = useRef(false);
  const menuPoint = useRef<{ x: number; y: number } | null>(null);
  const [tidyOpen, setTidyOpen] = useState(false);
  const [tidyLayout, setTidyLayout] = useState<TidyLayout>("row");
  const [tidyGap, setTidyGap] = useState(String(TIDY_GAP));
  const [tidyMoving, setTidyMoving] = useState(false);
  const [stageOpen, setStageOpen] = useState(false);

  const setBoard = useCallback((next: Whiteboard) => {
    boardRef.current = next;
    setBoardState(next);
  }, []);
  const setHistory = useCallback((next: BoardHistory) => {
    historyRef.current = next;
    setHistoryState(next);
  }, []);
  const setSelection = useCallback((next: string[]) => {
    selectionRef.current = next;
    setSelectionState(next);
  }, []);
  /** S6: the board read again from the server; the undo history starts again. */
  const replaceBoard = useCallback(
    (next: Whiteboard) => {
      setHistory({ past: [], future: [] });
      setSelection([]);
      setBoard(next);
    },
    [setBoard, setHistory, setSelection],
  );
  const link = useHostedBoard({
    initial: hosted,
    mediaDocumentId,
    board,
    boardRef,
    replaceBoard,
    retired: retired.current,
  });
  /** One undo step from `before` to `next`. */
  const commit = useCallback(
    (next: Whiteboard, before: Whiteboard = boardRef.current) => {
      if (next === before) return;
      setHistory(recordEdit(historyRef.current, before));
      setBoard(next);
      setStatus("");
    },
    [setBoard, setHistory],
  );

  // `wb-study:select-ready`: the first frame after the canvas reports its nodes drawn.
  useEffect(() => {
    if (!initialized || ready) return;
    const frame = requestAnimationFrame(() => {
      studyMark(WB_MARKS.selectReady);
      setReady(true);
    });
    return () => cancelAnimationFrame(frame);
  }, [initialized, ready]);

  const selectedSet = useMemo(() => new Set(selection), [selection]);
  const { nodes, edges } = useMemo(
    () => boardToFlow(board, selectedSet, nodeCache.current),
    [board, selectedSet],
  );

  const focusCanvas = useCallback(() => {
    canvasRef.current?.focus({ preventScroll: true });
  }, []);

  // ---- Extras part 2: Tidy selection (DG-545) and Paste as stickies (DG-536) ---------------

  const tidyList = useMemo(
    () => tidyItems(board, selection),
    [board, selection],
  );
  const canTidy = tidyList.length >= 2;
  const tidyGapValue = parseGap(tidyGap);
  /** The preview's ghosts are the very boxes Apply or Place commits. */
  const ghosts = useMemo(() => {
    if (stickyPreview)
      return stickyPreview.cells.map((cell, i) => ({
        id: `sticky-${i}`,
        box: stickyPreview.boxes[i]!,
        text: cell.text,
      }));
    if (tidyOpen && canTidy) {
      const boxes = tidyBoxes(tidyList, tidyLayout, tidyGapValue ?? TIDY_GAP);
      return tidyList.map((item) => ({
        id: item.id,
        box: boxes.get(item.id)!,
      }));
    }
    return [];
  }, [stickyPreview, tidyOpen, canTidy, tidyList, tidyLayout, tidyGapValue]);
  const flowNodes = useMemo(
    () =>
      ghosts.length
        ? [...nodes, ...ghostNodes(ghosts, board.objects.length + 10)]
        : nodes,
    [nodes, ghosts, board.objects.length],
  );

  /** Snap targets: every boxed object outside the moving set. */
  const targetsExcept = useCallback(
    (source: Whiteboard, moving: Set<string>): BoardSnapTarget[] =>
      source.objects
        .filter((o) => isBoxed(o) && !moving.has(o.id))
        .map((o) => ({ id: o.id, rect: (o as { box: WbBox }).box })),
    [],
  );

  const absoluteOf = useCallback(
    (id: string, position: { x: number; y: number }) => {
      const parent = frameOfMember(boardRef.current).get(id);
      const parentBox = parent ? boxOf(boardRef.current, parent) : null;
      return parentBox
        ? { x: position.x + parentBox.x, y: position.y + parentBox.y }
        : position;
    },
    [],
  );

  // ---- Selection and drag (flow changes) -------------------------------------------------

  const applySelectChanges = useCallback(
    (changes: { id: string; selected: boolean }[]) => {
      if (changes.length === 0) return;
      const next = new Set(selectionRef.current);
      for (const change of changes)
        if (change.selected) next.add(change.id);
        else next.delete(change.id);
      // Keep list order: the outline and Tab follow it.
      const ordered = boardRef.current.objects
        .map((o) => o.id)
        .filter((id) => next.has(id));
      setSelection(ordered);
    },
    [setSelection],
  );

  const onNodesChange = useCallback(
    (changes: NodeChange<WbFlowNode>[]) => {
      const selects: { id: string; selected: boolean }[] = [];
      for (const change of changes) {
        if (change.type === "select")
          selects.push({ id: change.id, selected: change.selected });
        if (change.type === "position" && change.position && change.dragging) {
          const drag = dragRef.current;
          if (!drag || drag.cancelled) continue;
          const start = drag.starts.get(change.id);
          if (!start) continue;
          const abs = absoluteOf(change.id, change.position);
          const dx = abs.x - start.x;
          const dy = abs.y - start.y;
          const rect = {
            ...drag.union,
            x: drag.union.x + dx,
            y: drag.union.y + dy,
          };
          let snapped = rect;
          let nextGuides: BoardGuide[] = [];
          if (!altRef.current) {
            const result = snapBoardRect({
              rect,
              targets: drag.targets,
              zoom: drag.zoom,
              previous: drag.snap,
            });
            snapped = result.rect;
            nextGuides = result.guides;
            drag.snap = result.state;
          } else drag.snap = {};
          setBoard(
            translateObjects(
              drag.before,
              drag.ids,
              round2(snapped.x - drag.union.x),
              round2(snapped.y - drag.union.y),
            ),
          );
          setGuides(nextGuides);
          // One position change per frame is enough: every dragged node moves by one delta.
          break;
        }
      }
      applySelectChanges(selects);
    },
    [absoluteOf, applySelectChanges, setBoard],
  );

  const onEdgesChange = useCallback(
    (changes: EdgeChange<WbFlowEdge>[]) => {
      applySelectChanges(
        changes.flatMap((change) =>
          change.type === "select"
            ? [{ id: change.id, selected: change.selected }]
            : [],
        ),
      );
    },
    [applySelectChanges],
  );

  const onNodeDragStart = useCallback(
    (_event: unknown, _node: WbFlowNode, dragged: WbFlowNode[]) => {
      const source = boardRef.current;
      // Ink moves by its drawn bounds; its `at` origin moves with them (`translateObjects`).
      const ids = dragged
        .map((n) => n.id)
        .filter((id) => objectBounds(source, id));
      const starts = new Map<string, WbBox>();
      for (const id of ids) starts.set(id, objectBounds(source, id)!);
      const union = unionBox([...starts.values()]);
      if (!union) return;
      gestures.retag("drag");
      dragRef.current = {
        before: source,
        ids,
        starts,
        union,
        targets: targetsExcept(source, withMembers(source, ids)),
        zoom: flow.getZoom(),
        snap: {},
        cancelled: false,
      };
    },
    [flow, gestures, targetsExcept],
  );

  const onNodeDragStop = useCallback(() => {
    const drag = dragRef.current;
    dragRef.current = null;
    setGuides([]);
    if (!drag || drag.cancelled) return;
    if (boardRef.current !== drag.before) {
      setHistory(recordEdit(historyRef.current, drag.before));
      setStatus("");
    }
  }, [setHistory]);

  // ---- Resize (NodeResizer, snapped by the study) ------------------------------------------

  const resizeStart = useCallback(
    (id: string) => {
      const source = boardRef.current;
      const start = boxOf(source, id);
      if (!start) return;
      const parent = frameOfMember(source).get(id);
      gestures.retag("resize");
      resizeRef.current = {
        id,
        before: source,
        start,
        parent: parent ? boxOf(source, parent) : null,
        modes: { x: "none", y: "none" },
        targets: targetsExcept(source, new Set([id])),
        snap: {},
      };
    },
    [gestures, targetsExcept],
  );

  const resize = useCallback<StudyCanvasApi["resize"]>(
    (id, params) => {
      const state = resizeRef.current;
      if (!state || state.id !== id) return false;
      const x = params.x + (state.parent?.x ?? 0);
      const y = params.y + (state.parent?.y ?? 0);
      const rect = { x, y, w: params.width, h: params.height };
      // Which edge moves on each axis, fixed the first time it is seen.
      if (state.modes.x === "none" && rect.w !== state.start.w)
        state.modes.x = rect.x !== state.start.x ? "start" : "end";
      if (state.modes.y === "none" && rect.h !== state.start.h)
        state.modes.y = rect.y !== state.start.y ? "start" : "end";
      let snapped = rect;
      let nextGuides: BoardGuide[] = [];
      if (!altRef.current) {
        const result = snapBoardRect({
          rect,
          targets: state.targets,
          zoom: flow.getZoom(),
          mode: state.modes,
          previous: state.snap,
        });
        snapped = result.rect;
        nextGuides = result.guides;
        state.snap = result.state;
      }
      setBoard(setObjectBox(state.before, id, snapped));
      setGuides(nextGuides);
      return false;
    },
    [flow, setBoard],
  );

  // ---- Pointer gestures: marks, Alt bypass, resize end ------------------------------------

  useEffect(() => {
    const up = () => {
      if (!pressed.current) return;
      pressed.current = false;
      gestures.up();
      setSnapOff(false);
      const state = resizeRef.current;
      resizeRef.current = null;
      if (state) {
        setGuides([]);
        if (boardRef.current !== state.before) {
          setHistory(recordEdit(historyRef.current, state.before));
          setStatus("");
        }
      }
    };
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
  }, [gestures, setHistory]);

  const spaceHeld = useRef(false);
  const gestureKind = (event: React.PointerEvent): GestureKind => {
    const target = event.target as Element;
    if (inkRef.current)
      return inkRef.current.mode === "pen" ? "stroke" : "erase";
    if (target.closest(".react-flow__resize-control")) return "resize";
    if (tool === "hand" || event.button === 1 || spaceHeld.current)
      return "pan";
    if (target.closest(".react-flow__node")) return "drag";
    return "marquee";
  };

  // ---- Commands ----------------------------------------------------------------------------

  const viewportCentre = useCallback(() => {
    const el = canvasRef.current;
    if (!el) return { x: 0, y: 0 };
    const rect = el.getBoundingClientRect();
    return flow.screenToFlowPosition({
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    });
  }, [flow]);

  const create = useCallback(
    (
      kind: "sticky" | "text" | "shape" | "frame",
      at?: { x: number; y: number },
    ) => {
      const source = boardRef.current;
      const id = allocateId(source, retired.current, PREFIX[kind]);
      const centre = at ?? viewportCentre();
      const size = DEFAULT_SIZE[kind];
      let box: WbBox = {
        x: snapGrid(centre.x - size.w / 2),
        y: snapGrid(centre.y - size.h / 2),
        ...size,
      };
      let object: WbObject;
      if (kind === "frame") {
        // A frame made with a selection lists it as members (explicit, invariant 5).
        const members = selectionRef.current.filter(
          (m) =>
            boxOf(source, m) || objectById(source, m)?.type === "connector",
        );
        const around = unionBox(
          members.map((m) => boxOf(source, m)).filter((b): b is WbBox => !!b),
        );
        if (around && !at)
          box = {
            x: snapGrid(around.x - 32),
            y: snapGrid(around.y - 32),
            w: snapGrid(around.w + 64),
            h: snapGrid(around.h + 64),
          };
        object = {
          id,
          type: "frame",
          title: LABELS.newFrame,
          box,
          members: at ? [] : members,
        };
      } else if (kind === "sticky")
        object = {
          id,
          type: "sticky",
          box,
          text: LABELS.newSticky,
          color: "accent-1",
        };
      else if (kind === "text")
        object = { id, type: "text", box, text: LABELS.newText };
      else
        object = {
          id,
          type: "shape",
          shape: "rect",
          box,
          label: LABELS.newShape,
        };
      // A new frame goes to the back so it never covers what it holds.
      const next =
        kind === "frame"
          ? { ...source, objects: [object, ...source.objects] }
          : addObject(source, object);
      commit(next, source);
      setSelection([id]);
      setTool("select");
      setEditingId(kind === "frame" ? null : id);
    },
    [commit, setSelection, viewportCentre],
  );

  const connect = useCallback(
    (from: string, to: string) => {
      const source = boardRef.current;
      const a = boxOf(source, from);
      const b = boxOf(source, to);
      if (!a || !b || from === to) return;
      const anchors = facingAnchors(a, b);
      const id = allocateId(source, retired.current, PREFIX.connector);
      commit(
        addObject(source, {
          id,
          type: "connector",
          from: { object: from, anchor: anchors.from },
          to: { object: to, anchor: anchors.to },
        }),
        source,
      );
      setSelection([id]);
      setTool("select");
      setConnectTarget(null);
      setConnectSource(null);
    },
    [commit, setSelection],
  );

  const removeSelection = useCallback(() => {
    const ids = selectionRef.current;
    if (ids.length === 0) return;
    for (const id of ids) retired.current.add(id);
    commit(removeObjects(boardRef.current, ids));
    setSelection([]);
  }, [commit, setSelection]);

  const undo = useCallback(() => {
    const result = undoEdit(historyRef.current, boardRef.current);
    if (!result) return setStatus(LABELS.nothingToUndo);
    setHistory(result.history);
    setBoard(result.board);
    setSelection(
      selectionRef.current.filter((id) => objectById(result.board, id)),
    );
    setStatus("");
  }, [setBoard, setHistory, setSelection]);

  const redo = useCallback(() => {
    const result = redoEdit(historyRef.current, boardRef.current);
    if (!result) return setStatus(LABELS.nothingToRedo);
    setHistory(result.history);
    setBoard(result.board);
    setSelection(
      selectionRef.current.filter((id) => objectById(result.board, id)),
    );
    setStatus("");
  }, [setBoard, setHistory, setSelection]);

  const duplicate = useCallback(() => {
    const source = boardRef.current;
    const picked = selectionRef.current
      .map((id) => objectById(source, id))
      .filter((o): o is Extract<WbObject, { box: WbBox }> => !!o && isBoxed(o));
    if (picked.length === 0) return;
    let next = source;
    const ids: string[] = [];
    for (const object of picked) {
      const id = allocateId(
        next,
        retired.current,
        object.id.replace(/\d+$/, ""),
      );
      const copy = {
        ...structuredClone(object),
        id,
        box: { ...object.box, x: object.box.x + 16, y: object.box.y + 16 },
      } as WbObject;
      if (copy.type === "frame") copy.members = [];
      next = addObject(next, copy);
      ids.push(id);
    }
    commit(next, source);
    setSelection(ids);
  }, [commit, setSelection]);

  /** DG-545 Add connected item: one edit; the new object is selected with its label editing. */
  const addConnectedTo = useCallback(
    (id: string, direction: ConnectDirection) => {
      const source = boardRef.current;
      const result = addConnected(source, retired.current, id, direction);
      if (!result) return;
      commit(result.board, source);
      setSelection([result.objectId]);
      setEditingId(result.objectId);
    },
    [commit, setSelection],
  );

  const openTidy = useCallback((open: boolean) => {
    if (!open) return setTidyOpen(false);
    if (tidyItems(boardRef.current, selectionRef.current).length < 2) {
      setStatus(QUICK_LABELS.tidyDisabled);
      return;
    }
    setStickyPreview(null);
    setTidyOpen(true);
  }, []);

  /** Apply: the previewed boxes in one undo step, moved over `--t-base` (a cut when reduced). */
  const applyTidyNow = useCallback(() => {
    const gap = parseGap(tidyGap);
    if (gap === null) return;
    const source = boardRef.current;
    const items = tidyItems(source, selectionRef.current);
    setTidyOpen(false);
    if (items.length < 2) return;
    if (!prefersReducedMotion()) {
      setTidyMoving(true);
      window.setTimeout(() => setTidyMoving(false), 600);
    }
    commit(applyTidy(source, items, tidyBoxes(items, tidyLayout, gap)), source);
  }, [commit, tidyGap, tidyLayout]);

  const startStickyPaste = (
    text: string,
    at: { x: number; y: number } | undefined,
  ) => {
    const split = splitStickies(text);
    if (!split.ok) {
      setStatus(
        split.reason === "limit"
          ? QUICK_LABELS.stickyLimit(split.count, STICKY_PASTE_LIMIT)
          : QUICK_LABELS.stickyEmpty,
      );
      return;
    }
    setTidyOpen(false);
    setStatus("");
    setStickyPreview({
      cells: split.cells,
      boxes: stickyBoxes(split.cells, split.columns, at ?? viewportCentre()),
    });
  };

  const readTextAsStickies = async (
    at: { x: number; y: number } | undefined,
  ) => {
    try {
      startStickyPaste(await navigator.clipboard.readText(), at);
    } catch {
      setStatus(LABELS.pasteRefused);
    }
  };

  /** Place: every previewed note in one edit, so one undo removes them all. */
  const placeStickyPreview = () => {
    const preview = stickyPreview;
    if (!preview) return;
    const source = boardRef.current;
    const placed = placeStickies(
      source,
      retired.current,
      preview.cells,
      preview.boxes,
    );
    setStickyPreview(null);
    commit(placed.board, source);
    setSelection(placed.ids);
    focusCanvas();
  };

  const cancelStickyPreview = () => {
    setStickyPreview(null);
    focusCanvas();
  };

  const textOf = (object: WbObject | undefined) =>
    object?.type === "sticky" || object?.type === "text"
      ? "text"
      : object?.type === "shape"
        ? "label"
        : object?.type === "frame"
          ? "title"
          : null;

  const commitText = useCallback(
    (id: string, text: string) => {
      setEditingId((current) => (current === id ? null : current));
      const source = boardRef.current;
      const object = objectById(source, id);
      const field = textOf(object);
      if (
        object &&
        field &&
        (object as unknown as Record<string, unknown>)[field] !== text
      )
        commit({
          ...source,
          objects: source.objects.map((o) =>
            o.id === id ? ({ ...o, [field]: text } as WbObject) : o,
          ),
        });
      requestAnimationFrame(focusCanvas);
    },
    [commit, focusCanvas],
  );

  const selectOnly = useCallback(
    (id: string) => {
      setSelection([id]);
      const box = boxOf(boardRef.current, id);
      if (!box || !canvasRef.current) return;
      // Keep the selected object in view.
      const { x, y, zoom: z } = flow.getViewport();
      const rect = canvasRef.current.getBoundingClientRect();
      const left = box.x * z + x;
      const top = box.y * z + y;
      if (
        left < 0 ||
        top < 0 ||
        left + box.w * z > rect.width ||
        top + box.h * z > rect.height
      )
        void flow.setCenter(box.x + box.w / 2, box.y + box.h / 2, {
          zoom: z,
          duration: prefersReducedMotion() ? 0 : 160,
        });
    },
    [flow, setSelection],
  );

  const fit = useCallback(() => {
    void flow.fitView({
      padding: 0.1,
      duration: prefersReducedMotion() ? 0 : 200,
    });
  }, [flow]);

  // ---- Ink: pen and eraser (DG-535) ---------------------------------------------------------

  const clearLive = () => livePath.current?.setAttribute("d", "");

  const cancelInk = useCallback(() => {
    const gesture = inkRef.current;
    inkRef.current = null;
    livePath.current?.setAttribute("d", "");
    // Escape mid-erase: the dimmed strokes come back and the board is untouched.
    setErasing(
      endErase(boardRef.current, gesture?.hits ?? new Set(), "cancel").dimmed,
    );
  }, []);

  /** Adds every stroke the eraser's move touches to the gesture's hits (drawn dimmed). */
  const eraseAlong = (
    gesture: InkGesture,
    from: { x: number; y: number },
    to: { x: number; y: number },
  ) => {
    const before = gesture.hits.size;
    for (const id of strokesUnderEraser(
      boardRef.current.objects,
      from,
      to,
      ERASER_RADIUS_PX / flow.getZoom(),
    ))
      gesture.hits.add(id);
    if (gesture.hits.size !== before) setErasing(new Set(gesture.hits));
  };

  const canvasPixel = (event: { clientX: number; clientY: number }) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return `${round2(event.clientX - rect.left)},${round2(event.clientY - rect.top)}`;
  };

  /** Starts a pen or eraser gesture; true when this pointer draws or erases. */
  const inkDown = (event: React.PointerEvent<HTMLDivElement>): boolean => {
    if (event.pointerType === "pen") penSeen.current = true;
    const eraserEnd =
      event.pointerType === "pen" &&
      (event.button === 5 || (event.buttons & 32) !== 0);
    const mode = eraserEnd
      ? "eraser"
      : tool === "pen" || tool === "eraser"
        ? tool
        : null;
    if (!mode) return false;
    // A second finger while drawing is a pinch or a pan: the stroke is dropped.
    if (inkRef.current) {
      cancelInk();
      return false;
    }
    if (event.button !== 0 && !eraserEnd) return false;
    if (event.pointerType === "touch" && penSeen.current) return false;
    const target = event.target as Element;
    if (isTyping(target) || target.closest(".react-flow__panel")) return false;
    const point = flow.screenToFlowPosition({
      x: event.clientX,
      y: event.clientY,
    });
    const gesture: InkGesture = {
      mode,
      pointerId: event.pointerId,
      samples: [
        event.pointerType === "pen"
          ? { ...point, pressure: event.pressure || 0.5 }
          : point,
      ],
      screen: [canvasPixel(event)],
      last: point,
      hits: new Set(),
      capped: false,
    };
    inkRef.current = gesture;
    canvasRef.current?.setPointerCapture(event.pointerId);
    if (mode === "eraser") eraseAlong(gesture, point, point);
    else {
      const look = BRUSH_LOOK[brush];
      const live = livePath.current;
      if (live) {
        live.style.strokeWidth = String(
          DEFAULT_INK_WIDTH * look.scale * flow.getZoom(),
        );
        live.style.opacity = String(look.opacity);
        live.setAttribute("d", `M${gesture.screen[0]}L${gesture.screen[0]}`);
      }
    }
    return true;
  };

  const inkMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const gesture = inkRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const native = event.nativeEvent;
    const moves = native.getCoalescedEvents?.() ?? [];
    const zoom = flow.getZoom();
    for (const move of moves.length ? moves : [native]) {
      const point = flow.screenToFlowPosition({
        x: move.clientX,
        y: move.clientY,
      });
      if (gesture.mode === "eraser") {
        eraseAlong(gesture, gesture.last, point);
        gesture.last = point;
        continue;
      }
      const count = gesture.samples.length;
      const kept = appendSample(
        gesture.samples,
        move.pointerType === "pen"
          ? { ...point, pressure: move.pressure || 0.5 }
          : point,
        MIN_POINT_SPACING_PX / zoom,
      );
      if (!kept && !gesture.capped) {
        gesture.capped = true;
        setStatus(LABELS.strokeAtCap);
      }
      if (gesture.samples.length > count)
        gesture.screen.push(canvasPixel(move));
    }
    if (gesture.mode === "pen")
      livePath.current?.setAttribute("d", `M${gesture.screen.join("L")}`);
  };

  const inkUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const gesture = inkRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    inkRef.current = null;
    if (canvasRef.current?.hasPointerCapture(event.pointerId))
      canvasRef.current.releasePointerCapture(event.pointerId);
    const source = boardRef.current;
    if (gesture.mode === "pen") {
      const ink = buildInk(
        allocateId(source, retired.current, PREFIX.ink),
        gesture.samples,
        { brush },
      );
      if (ink) commit(addObject(source, ink), source);
      // The stored stroke is drawn by its node in the same commit; the live line goes.
      clearLive();
      if (!gesture.capped) setStatus("");
      return;
    }
    const erased = endErase(source, gesture.hits, "release");
    setErasing(erased.dimmed);
    if (erased.removed.length === 0) return;
    for (const id of erased.removed) retired.current.add(id);
    commit(erased.board, source);
    setSelection(selectionRef.current.filter((id) => !gesture.hits.has(id)));
  };

  // ---- Images: drop, paste, file (DG-536), in memory -----------------------------------------

  const placeImages = useCallback(
    async (
      files: File[],
      at?: { x: number; y: number },
      filedIds?: string[],
    ) => {
      if (files.length === 0) return;
      const centre = at ?? viewportCentre();
      // S6: on a hosted board each picture is filed first; it is placed once all are filed.
      if (link.uploads && !filedIds) {
        link.uploadPictures(
          files,
          (ids) => void placeImages(files, centre, ids),
        );
        return;
      }
      const media = await Promise.all(
        files.map((file, i) => registerMedia(file, filedIds?.[i])),
      );
      const boxes = rowOfBoxes(
        centre,
        media.map((item) => placedSize(item)),
      );
      const source = boardRef.current;
      let next = source;
      const ids: string[] = [];
      media.forEach((item, i) => {
        const id = allocateId(next, retired.current, PREFIX.image);
        next = addObject(next, {
          id,
          type: "image",
          media: item.id,
          box: boxes[i]!,
        });
        ids.push(id);
      });
      commit(next, source);
      setSelection(ids);
      setTool("select");
      setStatus(LABELS.imagePlaced(ids.length));
    },
    [commit, link, setSelection, viewportCentre],
  );

  /** Where a paste lands: the last pointer position on the canvas, else the viewport centre. */
  const pastePoint = () => {
    const last = lastPointer.current;
    return last ? flow.screenToFlowPosition(last) : undefined;
  };

  const pasteFromClipboard = async () => {
    try {
      const files: File[] = [];
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find((t) =>
          (IMAGE_TYPES as readonly string[]).includes(t),
        );
        if (type)
          files.push(new File([await item.getType(type)], "pasted", { type }));
      }
      if (files.length) await placeImages(files);
      else setStatus(LABELS.pasteRefused);
    } catch {
      setStatus(LABELS.pasteRefused);
    }
  };

  // ---- Placements (DG-537): a diagram or document with a live preview ------------------------

  const placeAsset = useCallback(
    (asset: PickedAsset) => {
      setPickerOpen(false);
      rememberAssetHint(asset.id, { title: asset.title, kind: asset.kind });
      const source = boardRef.current;
      const id = allocateId(source, retired.current, PREFIX.placement);
      const size = placementSize(previewTypeOf(asset.kind));
      const centre = viewportCentre();
      commit(
        addObject(source, {
          id,
          type: "placement",
          asset: asset.id,
          resolution: "live",
          box: {
            x: snapGrid(centre.x - size.w / 2),
            y: snapGrid(centre.y - size.h / 2),
            ...size,
          },
        }),
        source,
      );
      setSelection([id]);
      setTool("select");
    },
    [commit, setSelection, viewportCentre],
  );

  // ---- Keyboard map (DG-534), canvas focused ------------------------------------------------

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (isTyping(event.target)) return;
    // Keys from a portalled popover or menu bubble here through React; they are not the canvas's.
    if (!event.currentTarget.contains(event.target as Node)) return;
    const mod = event.metaKey || event.ctrlKey;
    const key = event.key;
    // A button inside the canvas (a plus handle, a bar button) takes its own Enter and Space.
    if (
      event.target !== event.currentTarget &&
      event.target instanceof HTMLButtonElement &&
      (key === "Enter" || key === " ")
    )
      return;
    const source = boardRef.current;
    const sel = selectionRef.current;
    const order = source.objects.map((o) => o.id);
    const done = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    if (stickyPreview) {
      if (key === "Enter") {
        placeStickyPreview();
        return done();
      }
      if (key === "Escape") {
        cancelStickyPreview();
        return done();
      }
    }
    if (mod && event.shiftKey && key.toLowerCase() === "v") {
      // No preventDefault: the browser's paste event brings the text (no permission prompt);
      // where it sends none, the clipboard is read instead.
      stickyPasteNext.current = true;
      const at = pastePoint();
      window.setTimeout(() => {
        if (!stickyPasteNext.current) return;
        stickyPasteNext.current = false;
        void readTextAsStickies(at);
      }, 150);
      return;
    }
    if (mod && event.shiftKey && key.toLowerCase() === "t") {
      openTidy(true);
      return done();
    }
    if (key === " " && !spaceHeld.current) {
      spaceHeld.current = true;
      return;
    }
    if (key === "Escape") {
      if (inkRef.current) {
        cancelInk();
        return done();
      }
      const drag = dragRef.current;
      if (drag && !drag.cancelled) {
        drag.cancelled = true;
        setBoard(drag.before);
        setGuides([]);
        return done();
      }
      if (resizeRef.current) {
        setBoard(resizeRef.current.before);
        resizeRef.current = null;
        setGuides([]);
        return done();
      }
      if (tool !== "select") {
        setTool("select");
        setConnectTarget(null);
        setConnectSource(null);
        return done();
      }
      setSelection([]);
      return done();
    }
    if (mod && (key === "z" || key === "Z")) {
      if (event.shiftKey) redo();
      else undo();
      return done();
    }
    if (mod && key === "a") {
      setSelection(order);
      return done();
    }
    if (mod && key === "d") {
      duplicate();
      return done();
    }
    if (mod && key === "0") {
      fit();
      return done();
    }
    if (mod && key === "1") {
      void flow.zoomTo(1);
      return done();
    }
    if (mod && (key === "=" || key === "+")) {
      void flow.zoomIn();
      return done();
    }
    if (mod && key === "-") {
      void flow.zoomOut();
      return done();
    }
    if (key === "]" || key === "[") {
      if (sel.length === 0) return;
      const to =
        key === "]" ? (mod ? "front" : "forward") : mod ? "back" : "backward";
      commit(reorderObjects(source, sel, to));
      return done();
    }
    if (key === "Delete" || key === "Backspace") {
      removeSelection();
      return done();
    }
    if (key.startsWith("Arrow")) {
      if (sel.length === 0) return;
      if (mod && event.altKey) {
        const direction = ARROW_DIRECTION[key];
        if (sel.length === 1 && direction) addConnectedTo(sel[0]!, direction);
        return done();
      }
      const step = event.shiftKey ? 1 : 8;
      const dx = key === "ArrowLeft" ? -step : key === "ArrowRight" ? step : 0;
      const dy = key === "ArrowUp" ? -step : key === "ArrowDown" ? step : 0;
      if (mod) {
        // Resize from the bottom-right handle.
        let next = source;
        for (const id of sel) {
          const box = boxOf(next, id);
          if (box)
            next = setObjectBox(next, id, {
              ...box,
              w: box.w + dx,
              h: box.h + dy,
            });
        }
        commit(next, source);
      } else commit(translateObjects(source, sel, dx, dy), source);
      return done();
    }
    if (key === "Tab") {
      const candidates =
        tool === "connector"
          ? order.filter((id) => boxOf(source, id) && id !== sel[0])
          : order;
      if (candidates.length === 0) return;
      const current = tool === "connector" ? connectTarget : sel.at(-1);
      const index = current ? candidates.indexOf(current) : -1;
      const nextIndex = event.shiftKey ? index - 1 : index + 1;
      // Past the last (or before the first) object, Tab leaves the canvas.
      if (index >= 0 && (nextIndex < 0 || nextIndex >= candidates.length))
        return;
      const id = candidates[nextIndex < 0 ? candidates.length - 1 : nextIndex]!;
      if (tool === "connector") setConnectTarget(id);
      else selectOnly(id);
      return done();
    }
    if (key === "Enter" || key === "F2") {
      if (
        tool === "sticky" ||
        tool === "text" ||
        tool === "shape" ||
        tool === "frame"
      ) {
        create(tool);
        return done();
      }
      if (tool === "connector") {
        const from = connectSource ?? sel[0];
        const to = connectTarget ?? (sel.length === 2 ? sel[1] : undefined);
        if (from && to) connect(from, to);
        return done();
      }
      if (sel.length === 1 && textOf(objectById(source, sel[0]!))) {
        setEditingId(sel[0]!);
        return done();
      }
      return;
    }
    if (mod || event.altKey) return;
    if (event.shiftKey && key.toLowerCase() === "d") {
      const next = nextBrush(brush);
      setBrush(next);
      setTool("pen");
      setStatus(LABELS.brush(next));
      return done();
    }
    const tools: Record<string, Tool> = {
      v: "select",
      h: "hand",
      n: "sticky",
      t: "text",
      r: "shape",
      c: "connector",
      f: "frame",
      d: "pen",
      x: "eraser",
    };
    const next = tools[key.toLowerCase()];
    if (next) {
      setTool(next);
      setConnectTarget(null);
      setConnectSource(
        next === "connector" && sel.length === 1 ? sel[0]! : null,
      );
      return done();
    }
  };

  const onKeyUp = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === " ") spaceHeld.current = false;
  };

  // ---- Canvas API for node components ------------------------------------------------------

  const api = useMemo<StudyCanvasApi>(
    () => ({
      editingId,
      singleSelected: selection.length === 1 ? selection[0]! : null,
      connectTarget,
      resizeStart,
      resize,
      commitText,
      erasing,
      addConnected: addConnectedTo,
    }),
    [
      editingId,
      selection,
      connectTarget,
      resizeStart,
      resize,
      commitText,
      erasing,
      addConnectedTo,
    ],
  );

  const creating =
    tool === "sticky" ||
    tool === "text" ||
    tool === "shape" ||
    tool === "frame";
  const toolButtons: {
    tool: Tool | null;
    label: string;
    key?: string;
    icon: ReactNode;
  }[] = [
    { tool: "select", label: LABELS.select, key: "V", icon: <MousePointer2 /> },
    { tool: "hand", label: LABELS.hand, key: "H", icon: <Hand /> },
    { tool: "sticky", label: LABELS.sticky, key: "N", icon: <StickyNote /> },
    { tool: "text", label: LABELS.text, key: "T", icon: <Type /> },
    { tool: "shape", label: LABELS.shape, key: "R", icon: <Square /> },
    { tool: "connector", label: LABELS.connector, key: "C", icon: <Spline /> },
    { tool: "pen", label: LABELS.pen, key: "D", icon: <PenLine /> },
    { tool: "frame", label: LABELS.frame, key: "F", icon: <Frame /> },
  ];
  const iconButton = (
    label: string,
    icon: ReactNode,
    onClick: (() => void) | null,
    options: { shortcut?: string; pressed?: boolean } = {},
  ) => (
    <WithTooltip key={label} label={label} shortcut={options.shortcut}>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={label}
        aria-pressed={options.pressed}
        disabled={!ready || !onClick}
        onClick={() => {
          onClick?.();
          focusCanvas();
        }}
        className={cn(options.pressed && "bg-muted text-foreground")}
      >
        {icon}
      </Button>
    </WithTooltip>
  );

  return (
    <StudyCanvasContext.Provider value={api}>
      <div
        data-slot="whiteboard-study"
        className="flex h-full min-h-0 w-full min-w-0 flex-col"
      >
        {/* DG-454: the tool row is drawn through AssetBar's slots, unchanged. */}
        <AssetBar
          loading={!ready}
          className="flex justify-between"
          location={
            <div
              role="toolbar"
              aria-label={LABELS.tools}
              className="flex items-center gap-0.5"
            >
              {toolButtons.map((entry) =>
                iconButton(
                  entry.label,
                  entry.icon,
                  entry.tool ? () => setTool(entry.tool!) : null,
                  { shortcut: entry.key, pressed: entry.tool === tool },
                ),
              )}
            </div>
          }
          views={
            <div className="flex items-center gap-0.5">
              {iconButton(LABELS.image, <ImagePlus />, () =>
                fileInput.current?.click(),
              )}
              {iconButton(LABELS.addAsset, <LibraryBig />, () =>
                setPickerOpen(true),
              )}
              {iconButton(LABELS.storyStage, <Presentation />, () =>
                setStageOpen(true),
              )}
            </div>
          }
          actions={
            <>
              {iconButton(
                LABELS.paste,
                <ClipboardPaste />,
                () => void pasteFromClipboard(),
                {
                  shortcut: `${MOD_LABEL}V`,
                },
              )}
              {iconButton(LABELS.undo, <Undo2 />, undo, {
                shortcut: `${MOD_LABEL}Z`,
              })}
              {iconButton(LABELS.redo, <Redo2 />, redo, {
                shortcut: `${MOD_LABEL}⇧Z`,
              })}
            </>
          }
        />
        <div className="flex min-h-0 flex-1">
          {/* A reduced quick menu (DG-536): only the extras' entries; right-click or Shift+F10. */}
          <ContextMenu>
            <ContextMenuTrigger asChild>
              <div
                ref={canvasRef}
                tabIndex={0}
                role="application"
                aria-label={LABELS.canvas}
                aria-roledescription="whiteboard"
                data-tool={tool}
                data-wb-save={link.saveState}
                onKeyDown={onKeyDown}
                onKeyUp={onKeyUp}
                onPointerDownCapture={(event) => {
                  // React bubbles portalled popovers and menus through here; only the canvas's
                  // own DOM is the canvas (focusing it would close the Tidy popover).
                  if (!event.currentTarget.contains(event.target as Node))
                    return;
                  altRef.current = event.altKey;
                  if (!isTyping(event.target)) focusCanvas();
                  // Ink takes the pointer before the canvas sees it: no selection, drag or marquee.
                  if (inkDown(event)) event.preventDefault();
                  pressed.current = true;
                  gestures.down(gestureKind(event));
                }}
                onPointerMoveCapture={(event) => {
                  lastPointer.current = { x: event.clientX, y: event.clientY };
                  inkMove(event);
                  if (!pressed.current) return;
                  gestures.move();
                  if (altRef.current !== event.altKey) {
                    altRef.current = event.altKey;
                    setSnapOff(event.altKey);
                  }
                }}
                onPointerUp={inkUp}
                onPointerCancel={cancelInk}
                onPointerLeave={() => {
                  lastPointer.current = null;
                }}
                onDragOver={(event) => {
                  if (!event.dataTransfer.types.includes("Files")) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "copy";
                  if (!dropActive) setDropActive(true);
                }}
                onDragLeave={(event) => {
                  if (
                    !canvasRef.current?.contains(
                      event.relatedTarget as Node | null,
                    )
                  )
                    setDropActive(false);
                }}
                onDrop={(event) => {
                  if (!event.dataTransfer.types.includes("Files")) return;
                  event.preventDefault();
                  setDropActive(false);
                  const files = imageFiles(event.dataTransfer.files);
                  if (files.length === 0) {
                    setStatus(LABELS.imageUnsupported);
                    return;
                  }
                  void placeImages(
                    files,
                    flow.screenToFlowPosition({
                      x: event.clientX,
                      y: event.clientY,
                    }),
                  );
                }}
                onPaste={(event) => {
                  if (isTyping(event.target)) return;
                  if (stickyPasteNext.current) {
                    stickyPasteNext.current = false;
                    event.preventDefault();
                    startStickyPaste(
                      event.clipboardData.getData("text/plain"),
                      pastePoint(),
                    );
                    return;
                  }
                  const files = imageFiles(event.clipboardData.files);
                  if (files.length === 0) return;
                  event.preventDefault();
                  void placeImages(files, pastePoint());
                }}
                onContextMenuCapture={(event) => {
                  menuPoint.current = flow.screenToFlowPosition({
                    x: event.clientX,
                    y: event.clientY,
                  });
                }}
                onDoubleClick={(event) => {
                  const target = event.target as Element;
                  if (!target.classList.contains("react-flow__pane")) return;
                  create(
                    "sticky",
                    flow.screenToFlowPosition({
                      x: event.clientX,
                      y: event.clientY,
                    }),
                  );
                }}
                className={cn(
                  "relative min-w-0 flex-1 bg-canvas outline-none",
                  "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                  tool === "hand" && "[&_.react-flow__pane]:cursor-grab",
                  creating && "[&_.react-flow__pane]:cursor-crosshair",
                  (tool === "pen" || tool === "eraser") &&
                    "touch-none [&_.react-flow__node]:!cursor-crosshair [&_.react-flow__pane]:cursor-crosshair",
                  tidyMoving &&
                    "[&_.react-flow__node]:[transition:transform_var(--t-base)_var(--ease-standard)]",
                )}
              >
                <ReactFlow<WbFlowNode, WbFlowEdge>
                  nodes={flowNodes}
                  edges={edges}
                  nodeTypes={WB_NODE_TYPES}
                  edgeTypes={WB_EDGE_TYPES}
                  onNodesChange={onNodesChange}
                  onEdgesChange={onEdgesChange}
                  onNodeDragStart={onNodeDragStart}
                  onNodeDragStop={onNodeDragStop}
                  onNodeClick={(_event, node) => {
                    if (tool !== "connector") return;
                    if (!connectSource) setConnectSource(node.id);
                    else connect(connectSource, node.id);
                  }}
                  onPaneClick={(event) => {
                    if (!creating) return;
                    create(
                      tool as "sticky" | "text" | "shape" | "frame",
                      flow.screenToFlowPosition({
                        x: event.clientX,
                        y: event.clientY,
                      }),
                    );
                  }}
                  onMove={(_event, viewport) => {
                    if (viewport.zoom !== zoom) setZoom(viewport.zoom);
                  }}
                  onInit={(instance) => {
                    const overview = boardRef.current.overview;
                    if (overview)
                      void instance.fitBounds(
                        {
                          x: overview.x,
                          y: overview.y,
                          width: overview.w,
                          height: overview.h,
                        },
                        { padding: 0.05 },
                      );
                    setZoom(instance.getZoom());
                    setInitialized(true);
                  }}
                  zIndexMode="manual"
                  elevateNodesOnSelect={false}
                  elevateEdgesOnSelect={false}
                  nodesFocusable={false}
                  edgesFocusable={false}
                  disableKeyboardA11y
                  deleteKeyCode={null}
                  selectionKeyCode={null}
                  multiSelectionKeyCode={["Shift", "Meta", "Control"]}
                  nodesDraggable={tool === "select"}
                  elementsSelectable={tool === "select" || tool === "connector"}
                  selectionOnDrag={tool === "select"}
                  panOnDrag={tool === "hand" ? true : [1]}
                  panOnScroll
                  zoomOnDoubleClick={false}
                  nodeDragThreshold={4}
                  minZoom={0.1}
                  maxZoom={4}
                  proOptions={{ hideAttribution: true }}
                >
                  <Background
                    // P4: the flow package does not re-export `BackgroundVariant`.
                    variant={"dots" as never}
                    gap={BOARD_GRID_UNITS}
                    size={1.25}
                    // The diagram ground's ink (index.css `.dot-ground`), which is scoped to that
                    // class; the class itself would also hide the dots until a mask lands.
                    color="color-mix(in oklab, var(--foreground) 28%, transparent)"
                  />
                  <ZoomControl zoom={zoom} onFit={fit} disabled={!ready} />
                  {tool === "select" && !editingId && !stickyPreview ? (
                    <SelectionBar
                      ids={
                        canTidy ? tidyList.map((item) => item.id) : selection
                      }
                      offset={selection.length === 1 ? 64 : 12}
                      canTidy={canTidy}
                      tidy={{
                        open: tidyOpen,
                        layout: tidyLayout,
                        gap: tidyGap,
                        gapValid: tidyGapValue !== null,
                        onOpenChange: openTidy,
                        onLayout: setTidyLayout,
                        onGap: setTidyGap,
                        onApply: applyTidyNow,
                        onLeave: focusCanvas,
                      }}
                    />
                  ) : null}
                  {stickyPreview ? (
                    <StickyBar
                      count={stickyPreview.cells.length}
                      onCancel={cancelStickyPreview}
                      onPlace={placeStickyPreview}
                    />
                  ) : null}
                  {link.problem ? (
                    <RecoveryBar
                      problem={link.problem}
                      busy={link.busy}
                      onTryAgain={link.tryAgain}
                      onKeepMine={link.keepMine}
                      onDiscardMine={link.discardMine}
                      onCancelUpload={link.cancelUpload}
                    />
                  ) : null}
                  <Panel position="bottom-left" className="pointer-events-none">
                    <p
                      role="status"
                      aria-live="polite"
                      className="flex items-center gap-2 text-xs text-muted-foreground"
                    >
                      {snapOff ? (
                        <span className="rounded-sm bg-muted px-1.5 py-0.5 text-foreground">
                          {LABELS.snappingOff}
                        </span>
                      ) : null}
                      {status}
                    </p>
                  </Panel>
                </ReactFlow>
                <GuideOverlay guides={guides} />
                {/* The stroke being drawn, in canvas pixels; it becomes an ink node on release. */}
                <svg
                  aria-hidden
                  data-slot="whiteboard-live-ink"
                  className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
                >
                  <path
                    ref={livePath}
                    fill="none"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    style={{ stroke: "var(--color-foreground)" }}
                  />
                </svg>
                {dropActive ? (
                  <div
                    data-slot="whiteboard-drop"
                    className="pointer-events-none absolute inset-1 flex items-start justify-center rounded-md border-2 border-dashed border-primary pt-4"
                  >
                    <span className="rounded-sm bg-surface-elevated px-2 py-1 text-sm text-foreground shadow-ring-sm">
                      {LABELS.dropHint}
                    </span>
                  </div>
                ) : null}
                <input
                  ref={fileInput}
                  type="file"
                  hidden
                  multiple
                  accept={IMAGE_TYPES.join(",")}
                  onChange={(event) => {
                    const files = imageFiles(event.currentTarget.files);
                    event.currentTarget.value = "";
                    void placeImages(files);
                  }}
                />
                {board.objects.length === 0 ? (
                  <p className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-muted-foreground">
                    {LABELS.empty}
                  </p>
                ) : null}
              </div>
            </ContextMenuTrigger>
            <ContextMenuContent
              className="w-56"
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                focusCanvas();
              }}
            >
              {selection.length > 0 ? (
                <>
                  <ContextMenuItem
                    disabled={!canTidy}
                    onSelect={() => openTidy(true)}
                  >
                    {QUICK_LABELS.tidy}
                    <ContextMenuShortcut>{`${MOD_LABEL}⇧T`}</ContextMenuShortcut>
                  </ContextMenuItem>
                  <ContextMenuSeparator />
                </>
              ) : null}
              <ContextMenuItem onSelect={() => void pasteFromClipboard()}>
                {LABELS.paste}
                <ContextMenuShortcut>{`${MOD_LABEL}V`}</ContextMenuShortcut>
              </ContextMenuItem>
              <ContextMenuItem
                onSelect={() =>
                  void readTextAsStickies(menuPoint.current ?? undefined)
                }
              >
                {QUICK_LABELS.pasteAsStickies}
                <ContextMenuShortcut>{`${MOD_LABEL}⇧V`}</ContextMenuShortcut>
              </ContextMenuItem>
            </ContextMenuContent>
          </ContextMenu>
          <AssetPicker
            open={pickerOpen}
            onOpenChange={setPickerOpen}
            onPick={placeAsset}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              focusCanvas();
            }}
          />
          <SidePanel
            board={board}
            selection={selection}
            onSelect={(id) => selectOnly(id)}
            onCommitBox={(id, box) =>
              commit(setObjectBox(boardRef.current, id, box))
            }
            onLeave={focusCanvas}
            canUndo={history.past.length > 0}
          />
        </div>
        {stageOpen ? (
          <StoryStageStudy
            board={board}
            onClose={() => {
              setStageOpen(false);
              requestAnimationFrame(focusCanvas);
            }}
          />
        ) : null}
      </div>
    </StudyCanvasContext.Provider>
  );
}

/** Fit, minus, percentage, plus (DG-532 "Visual states"), bottom right. */
function ZoomControl({
  zoom,
  onFit,
  disabled,
}: {
  zoom: number;
  onFit: () => void;
  disabled: boolean;
}) {
  const flow = useReactFlow();
  const button = (
    label: string,
    shortcut: string,
    icon: ReactNode,
    run: () => void,
  ) => (
    <WithTooltip label={label} shortcut={shortcut} side="top">
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={label}
        disabled={disabled}
        onClick={run}
      >
        {icon}
      </Button>
    </WithTooltip>
  );
  return (
    <Panel
      position="bottom-right"
      data-slot="whiteboard-zoom"
      className="flex items-center gap-0.5 rounded-lg bg-surface-elevated p-0.5 shadow-ring-md"
    >
      {button(LABELS.fit, `${MOD_LABEL}0`, <Maximize />, onFit)}
      {button(
        LABELS.zoomOut,
        `${MOD_LABEL}−`,
        <Minus />,
        () => void flow.zoomOut(),
      )}
      <WithTooltip
        label={LABELS.zoomReset}
        shortcut={`${MOD_LABEL}1`}
        side="top"
      >
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={disabled}
          className="w-14 tabular-nums"
          onClick={() => void flow.zoomTo(1)}
        >
          {Math.round(zoom * 100)}%
        </Button>
      </WithTooltip>
      {button(
        LABELS.zoomIn,
        `${MOD_LABEL}+`,
        <Plus />,
        () => void flow.zoomIn(),
      )}
    </Panel>
  );
}

/** Snap guides in screen space over the canvas (no viewport portal in the flow package). */
function GuideOverlay({ guides }: { guides: BoardGuide[] }) {
  const flow = useReactFlow();
  if (guides.length === 0) return null;
  const { x: vx, y: vy, zoom } = flow.getViewport();
  const sx = (x: number) => x * zoom + vx;
  const sy = (y: number) => y * zoom + vy;
  const stroke = { stroke: "var(--color-primary)", strokeWidth: 1 };
  return (
    <svg
      aria-hidden
      data-slot="whiteboard-guides"
      className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
    >
      {guides.map((guide, index) => {
        if (guide.kind === "grid") return null;
        if (guide.kind === "line") {
          const a = guide.from;
          const b = guide.to;
          return guide.axis === "x" ? (
            <line
              key={index}
              data-guide={`${guide.anchor}:${guide.at}`}
              x1={sx(guide.at)}
              x2={sx(guide.at)}
              y1={sy(a) - 8}
              y2={sy(b) + 8}
              style={stroke}
            />
          ) : (
            <line
              key={index}
              data-guide={`${guide.anchor}:${guide.at}`}
              y1={sy(guide.at)}
              y2={sy(guide.at)}
              x1={sx(a) - 8}
              x2={sx(b) + 8}
              style={stroke}
            />
          );
        }
        return (
          <g key={index} data-guide={`gap:${guide.gap}`}>
            {guide.spans.map(([from, to], i) => {
              const horizontal = guide.axis === "x";
              const c = horizontal ? sy(guide.cross) : sx(guide.cross);
              const p = horizontal ? sx(from) : sy(from);
              const q = horizontal ? sx(to) : sy(to);
              const mid = (p + q) / 2;
              return horizontal ? (
                <g key={i}>
                  <path
                    d={`M${p},${c - 4}V${c + 4}M${p},${c}H${q}M${q},${c - 4}V${c + 4}`}
                    style={stroke}
                    fill="none"
                  />
                  <text
                    x={mid}
                    y={c - 6}
                    textAnchor="middle"
                    className="fill-primary text-[11px] tabular-nums"
                  >
                    {guide.gap}
                  </text>
                </g>
              ) : (
                <g key={i}>
                  <path
                    d={`M${c - 4},${p}H${c + 4}M${c},${p}V${q}M${c - 4},${q}H${c + 4}`}
                    style={stroke}
                    fill="none"
                  />
                  <text
                    x={c + 6}
                    y={mid + 4}
                    className="fill-primary text-[11px] tabular-nums"
                  >
                    {guide.gap}
                  </text>
                </g>
              );
            })}
          </g>
        );
      })}
    </svg>
  );
}

function SidePanel({
  board,
  selection,
  onSelect,
  onCommitBox,
  onLeave,
}: {
  board: Whiteboard;
  selection: string[];
  onSelect: (id: string) => void;
  onCommitBox: (id: string, box: WbBox) => void;
  onLeave: () => void;
  canUndo: boolean;
}) {
  const members = useMemo(() => frameOfMember(board), [board]);
  const selected = new Set(selection);
  const single =
    selection.length === 1 ? objectById(board, selection[0]!) : undefined;
  return (
    <aside
      data-slot="whiteboard-panel"
      aria-label={LABELS.properties}
      className="flex w-72 shrink-0 flex-col border-l bg-background"
    >
      <Tabs defaultValue="outline" className="flex min-h-0 flex-1 flex-col">
        <TabsList className="mx-3 mt-3 self-start">
          <TabsTrigger value="outline">{LABELS.outline}</TabsTrigger>
          <TabsTrigger value="walkthrough">{LABELS.walkthrough}</TabsTrigger>
        </TabsList>
        <TabsContent
          value="outline"
          className="mt-2 min-h-0 flex-1 overflow-auto px-2"
        >
          <ul className="flex flex-col">
            {board.objects.map((object) => (
              <li key={object.id}>
                <button
                  type="button"
                  aria-current={selected.has(object.id) || undefined}
                  onClick={() => onSelect(object.id)}
                  className={cn(
                    "w-full truncate rounded-sm px-2 py-1 text-left text-sm text-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                    members.has(object.id) && "pl-6",
                    selected.has(object.id) && "bg-muted font-medium",
                  )}
                >
                  {objectLabel(object as never)}
                </button>
              </li>
            ))}
          </ul>
        </TabsContent>
        <TabsContent
          value="walkthrough"
          className="mt-2 min-h-0 flex-1 overflow-auto px-2"
        >
          {board.steps?.length ? (
            <ol className="flex flex-col gap-1">
              {board.steps.map((step, index) => (
                <li key={step.id} className="rounded-sm px-2 py-1 text-sm">
                  <span className="text-muted-foreground tabular-nums">
                    {index + 1}.{" "}
                  </span>
                  <span className="text-foreground">
                    {step.title ?? step.id}
                  </span>
                  {step.caption ? (
                    <p className="text-xs text-muted-foreground">
                      {step.caption}
                    </p>
                  ) : null}
                </li>
              ))}
            </ol>
          ) : (
            <p className="px-2 text-sm text-muted-foreground">
              {LABELS.noSteps}
            </p>
          )}
        </TabsContent>
      </Tabs>
      <section className="border-t p-3" aria-label={LABELS.properties}>
        <h2 className="mb-2 text-xs font-medium text-muted-foreground">
          {LABELS.properties}
          {selection.length > 1 ? (
            <span className="ms-2 rounded-sm bg-muted px-1.5 py-0.5 text-foreground">
              {LABELS.selected(selection.length)}
            </span>
          ) : null}
        </h2>
        {single && isBoxed(single) ? (
          <GeometryFields
            key={single.id}
            box={single.box}
            onCommit={(box) => onCommitBox(single.id, box)}
            onLeave={onLeave}
          />
        ) : selection.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {LABELS.nothingSelected}
          </p>
        ) : null}
      </section>
    </aside>
  );
}

/** X, Y, Width and Height in board units (DG-545 "Typed geometry"). */
function GeometryFields({
  box,
  onCommit,
  onLeave,
}: {
  box: WbBox;
  onCommit: (box: WbBox) => void;
  onLeave: () => void;
}) {
  const fields = [
    ["x", LABELS.x],
    ["y", LABELS.y],
    ["w", LABELS.w],
    ["h", LABELS.h],
  ] as const;
  return (
    <div className="grid grid-cols-2 gap-2">
      {fields.map(([key, label]) => (
        <GeometryField
          key={key}
          label={label}
          value={box[key]}
          onCommit={(value) => onCommit({ ...box, [key]: value })}
          onLeave={onLeave}
        />
      ))}
    </div>
  );
}

function GeometryField({
  label,
  value,
  onCommit,
  onLeave,
}: {
  label: string;
  value: number;
  onCommit: (value: number) => void;
  onLeave: () => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const shown = draft ?? formatUnits(value);
  const id = `wb-geometry-${label}`;
  const commitDraft = () => {
    if (draft === null) return;
    const parsed = parseUnits(draft);
    if (parsed === null) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    setDraft(null);
    if (parsed !== value) onCommit(parsed);
  };
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-xs text-muted-foreground">
        {label}
      </label>
      <Input
        id={id}
        inputMode="decimal"
        value={shown}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? `${id}-error` : undefined}
        className="h-8 text-right tabular-nums"
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
          if (invalid) {
            setDraft(null);
            setInvalid(false);
          } else commitDraft();
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            commitDraft();
          } else if (event.key === "Escape") {
            event.preventDefault();
            setDraft(null);
            setInvalid(false);
            onLeave();
          } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
            event.preventDefault();
            const step =
              (event.shiftKey ? 8 : 1) * (event.key === "ArrowUp" ? 1 : -1);
            const base = parseUnits(shown) ?? value;
            setDraft(null);
            setInvalid(false);
            onCommit(round2(base + step));
          }
        }}
      />
      {invalid ? (
        <p id={`${id}-error`} className="text-xs text-destructive-text">
          {LABELS.enterNumber}
        </p>
      ) : null}
    </div>
  );
}
