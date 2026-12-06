/**
 * DG-532 study (candidate A), extras part 2: three stops inside the Story stage. A throwaway
 * scene adapter draws the board read-only on the same flow canvas (`board-flow.tsx`) and moves
 * its camera to each walkthrough step, one beat per step (the canvas scene's rule,
 * `src/story-player/adapters/canvas-scene.tsx`). It implements the shipped `SceneAdapter`
 * contract and is driven by the shipped navigator and scene runtime
 * (`createNavigator`, `createSceneRuntime`, `navigate`) and the shipped reader keys
 * (`useStoryKeys`); `sceneFactories` is not touched and nothing is registered. Development builds
 * only, behind `?wb-study`.
 *
 * The stage after DG-539 "Reader and Story stage": the board fills the stage; a header with
 * "Back to board" once the reader explores; a footer with the position ("Scene 2 of 3 ·
 * Whiteboard · Step 2 of 3"), the step title and caption, "Previous" and the accent "Next". Any
 * pan or zoom by the reader enters Explore: the footer dims and "Back to step" appears. A camera
 * change takes `--t-slow` with `--ease-standard`; under reduced motion it is a cut.
 *
 * The stage is a full-window region, not a dialog: the Story keys refuse keys inside a
 * `role="dialog"` (`story-keys.ts`, `OWN_KEYS`), as they do on the real Story page.
 */
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createRoot, type Root } from "react-dom/client";
import { X } from "lucide-react";
import { Button, cn } from "@elabs-ai/components-ui";
import { ReactFlow, ReactFlowProvider, useReactFlow } from "../compat/flow";
import { prefersReducedMotion } from "../motion";
import {
  createSceneRuntime,
  navigate,
  type SceneAdapter,
  type SceneContainer,
} from "../story-player/adapter";
import { createNavigator, type NavState } from "../story-player/navigation";
import { useStoryKeys } from "../story-player/chrome/use-story-keys";
import { WithTooltip } from "../shell/with-tooltip";
import {
  StudyCanvasContext,
  WB_EDGE_TYPES,
  WB_NODE_TYPES,
  boardToFlow,
  type StudyCanvasApi,
  type WbFlowEdge,
  type WbFlowNode,
} from "./board-flow";
import type { WbBox, Whiteboard } from "./model";
import {
  STAGE_LABELS,
  STUDY_SCENES,
  STUDY_SCENE_TEXT,
  beatRect,
  cubicBezier,
  positionLine,
  studyStoryManifest,
} from "./walkthrough";

/** P4 strain: the flow package does not re-export `ReactFlowInstance`. */
type ReactFlowInstance<N extends WbFlowNode, E extends WbFlowEdge> = ReturnType<
  typeof useReactFlow<N, E>
>;

/** Board units around a step's area, so a frame is never cut at the stage's edge. */
const STEP_MARGIN = 32;

/** Nodes read the editor's API; the stage edits nothing. */
const READ_ONLY_API: StudyCanvasApi = {
  editingId: null,
  singleSelected: null,
  connectTarget: null,
  resizeStart: () => {},
  resize: () => false,
  commitText: () => {},
  erasing: new Set(),
  addConnected: () => {},
};

/** `--ease-standard` of the tokens (cubic-bezier(0.2, 0, 0, 1)). */
const EASE_STANDARD = cubicBezier(0.2, 0, 0, 1);

/** `--t-slow` in ms, or 0 under reduced motion (DG-539: the camera cuts). */
function slowMs(): number {
  if (prefersReducedMotion() || typeof document === "undefined") return 0;
  const raw = getComputedStyle(document.documentElement)
    .getPropertyValue("--duration-slow")
    .trim();
  const value = Number.parseFloat(raw);
  if (!Number.isFinite(value)) return 380;
  return raw.endsWith("ms") ? value : raw.endsWith("s") ? value * 1000 : value;
}

// ---- The board scene adapter -------------------------------------------------------------------

interface BoardSceneState {
  beat: number;
  explore: boolean;
  /** Bumped to move the camera again to the same beat (Back to step). */
  camera: number;
  animate: boolean;
}

interface BoardSceneStore {
  read(): BoardSceneState;
  set(patch: Partial<BoardSceneState>): void;
  subscribe(listener: () => void): () => void;
}

function createBoardSceneStore(): BoardSceneStore {
  let state: BoardSceneState = {
    beat: 0,
    explore: false,
    camera: 0,
    animate: false,
  };
  const listeners = new Set<() => void>();
  return {
    read: () => state,
    set(patch) {
      state = { ...state, ...patch };
      for (const listener of listeners) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export interface BoardSceneAdapter extends SceneAdapter {
  readonly store: BoardSceneStore;
  /** Leaves Explore and moves the camera back to the beat's step. */
  backToStep(): void;
}

interface BoardCapture {
  beat: number;
  viewport: { x: number; y: number; zoom: number } | null;
}

/**
 * The throwaway board scene: beats = walkthrough steps (one beat for a board without steps),
 * capture and restore of the camera, `native` (the canvas keeps its own pointer gestures).
 */
export function createBoardSceneAdapter(board: Whiteboard): BoardSceneAdapter {
  const store = createBoardSceneStore();
  const count = Math.max(1, board.steps?.length ?? 0);
  let root: Root | null = null;
  let region: HTMLElement | null = null;
  let flow: ReactFlowInstance<WbFlowNode, WbFlowEdge> | null = null;
  let pending: BoardCapture["viewport"] = null;
  const goTo = (beat: number) =>
    store.set({
      beat: Math.max(0, Math.min(count - 1, beat)),
      explore: false,
      camera: store.read().camera + 1,
      animate: root !== null,
    });
  return {
    store,
    capabilities: {
      beats: true,
      capture: true,
      native: true,
      frame: false,
      media: false,
    },
    load: () => Promise.resolve(),
    render(container: SceneContainer) {
      region = document.createElement("div");
      region.tabIndex = -1;
      region.className = "h-full w-full outline-none";
      region.setAttribute("aria-label", board.title);
      container.append(region);
      root = createRoot(region);
      root.render(
        <ReactFlowProvider>
          <BoardSceneView
            board={board}
            store={store}
            onInit={(instance) => {
              flow = instance;
              if (pending) {
                void instance.setViewport(pending);
                pending = null;
              }
            }}
          />
        </ReactFlowProvider>,
      );
    },
    focus: () => region?.focus({ preventScroll: true }),
    beats: {
      count: () => count,
      goTo,
      next: () => goTo(store.read().beat + 1),
      previous: () => goTo(store.read().beat - 1),
    },
    backToStep: () => goTo(store.read().beat),
    pause() {
      // A camera in flight stops where it is.
      if (flow) void flow.setViewport(flow.getViewport());
    },
    capture: (): BoardCapture => ({
      beat: store.read().beat,
      viewport: flow ? flow.getViewport() : null,
    }),
    restore(capture) {
      const value = capture as BoardCapture | undefined;
      if (!value) return;
      store.set({ beat: value.beat, explore: false });
      if (!value.viewport) return;
      if (flow) void flow.setViewport(value.viewport);
      else pending = value.viewport;
    },
    dispose() {
      const current = root;
      root = null;
      flow = null;
      // Unmounting inside a React render warns; the runtime may dispose from an effect.
      queueMicrotask(() => current?.unmount());
      region?.remove();
      region = null;
    },
    staticFallback: () => null,
    accessibleDescription: () =>
      [board.title, ...(board.steps ?? []).map((s) => s.title ?? s.id)].join(
        ". ",
      ),
  };
}

function BoardSceneView({
  board,
  store,
  onInit,
}: {
  board: Whiteboard;
  store: BoardSceneStore;
  onInit: (instance: ReactFlowInstance<WbFlowNode, WbFlowEdge>) => void;
}) {
  const flow = useReactFlow<WbFlowNode, WbFlowEdge>();
  const state = useSyncExternalStore(store.subscribe, store.read);
  const cache = useRef(new Map());
  const [ready, setReady] = useState(false);
  const { nodes, edges } = useMemo(
    () => boardToFlow(board, new Set(), cache.current),
    [board],
  );
  const frame = (rect: WbBox | null, duration: number) => {
    if (!rect) return;
    const padded = {
      x: rect.x - STEP_MARGIN,
      y: rect.y - STEP_MARGIN,
      width: rect.w + 2 * STEP_MARGIN,
      height: rect.h + 2 * STEP_MARGIN,
    };
    void flow.fitBounds(padded, {
      padding: 0.04,
      duration,
      ease: EASE_STANDARD,
    });
  };
  useEffect(() => {
    if (!ready || state.explore) return;
    frame(beatRect(board, state.beat), state.animate ? slowMs() : 0);
    // `frame` reads the flow instance; the camera moves on a beat or a Back to step only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, state.beat, state.camera, board]);
  return (
    <StudyCanvasContext.Provider value={READ_ONLY_API}>
      <ReactFlow<WbFlowNode, WbFlowEdge>
        nodes={nodes}
        edges={edges}
        nodeTypes={WB_NODE_TYPES}
        edgeTypes={WB_EDGE_TYPES}
        zIndexMode="manual"
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        nodesFocusable={false}
        edgesFocusable={false}
        disableKeyboardA11y
        zoomOnDoubleClick={false}
        minZoom={0.1}
        maxZoom={4}
        proOptions={{ hideAttribution: true }}
        onInit={(instance) => {
          onInit(instance);
          setReady(true);
        }}
        // A move with an event is the reader's own pan or zoom: Explore (DG-539).
        onMoveStart={(event) => {
          if (event && !store.read().explore) store.set({ explore: true });
        }}
      />
    </StudyCanvasContext.Provider>
  );
}

// ---- A plain card scene (before and after the board) ---------------------------------------

function createCardAdapter(title: string, text: string): SceneAdapter {
  let card: HTMLElement | null = null;
  return {
    capabilities: {
      beats: false,
      capture: false,
      native: false,
      frame: false,
      media: false,
    },
    load: () => Promise.resolve(),
    render(container) {
      card = document.createElement("div");
      card.tabIndex = -1;
      card.className =
        "flex h-full w-full flex-col items-center justify-center gap-2 bg-background text-center outline-none";
      const heading = document.createElement("h2");
      heading.className = "text-2xl font-semibold text-foreground";
      heading.textContent = title;
      const body = document.createElement("p");
      body.className = "text-sm text-muted-foreground";
      body.textContent = text;
      card.append(heading, body);
      container.append(card);
    },
    focus: () => card?.focus({ preventScroll: true }),
    pause: () => {},
    dispose() {
      card?.remove();
      card = null;
    },
    staticFallback: () => ({ text }),
    accessibleDescription: () => `${title}. ${text}`,
  };
}

// ---- The stage -------------------------------------------------------------------------------

const NO_EXPLORE = () => () => {};

/** The Story stage with the study Story: a card, the board's steps, a card. */
export function StoryStageStudy({
  board,
  onClose,
}: {
  board: Whiteboard;
  onClose: () => void;
}) {
  const nav = useMemo(
    () => createNavigator(studyStoryManifest(board)),
    [board],
  );
  const stageRef = useRef<HTMLElement>(null);
  const containers = useRef(new Map<string, HTMLDivElement>());
  const boardAdapter = useRef<BoardSceneAdapter | null>(null);
  const runtime = useMemo(
    () =>
      createSceneRuntime({
        manifest: nav.manifest,
        container: (key) => containers.current.get(key)!,
        adapterFor: (scene) => {
          if (scene.id === STUDY_SCENES.board) {
            const adapter = createBoardSceneAdapter(board);
            boardAdapter.current = adapter;
            return adapter;
          }
          const text =
            STUDY_SCENE_TEXT[scene.id as keyof typeof STUDY_SCENE_TEXT];
          return createCardAdapter(text.title, text.text);
        },
      }),
    [nav, board],
  );
  const [state, setState] = useState<NavState>(() => nav.start()!);
  const stateRef = useRef(state);
  const busy = useRef(false);
  const [mountedBoard, setMountedBoard] = useState<BoardSceneAdapter | null>(
    null,
  );

  useEffect(() => {
    void runtime
      .enter(stateRef.current, nav.adjacent(stateRef.current))
      .then(() => setMountedBoard(boardAdapter.current));
    return () => runtime.dispose();
  }, [runtime, nav]);

  const explore = useSyncExternalStore(
    mountedBoard?.store.subscribe ?? NO_EXPLORE,
    () => mountedBoard?.store.read().explore ?? false,
  );

  const go = async (direction: "next" | "back") => {
    if (busy.current) return;
    const from = stateRef.current;
    if (direction === "next" && nav.successor(from).kind === "end") return;
    busy.current = true;
    try {
      const next = await navigate(runtime, nav, from, (capture) =>
        nav.move(from, direction, { capture }),
      );
      stateRef.current = next;
      setState(next);
      setMountedBoard(boardAdapter.current);
      if (next.node === STUDY_SCENES.board && next.node === from.node)
        boardAdapter.current?.store.set({ explore: false });
    } finally {
      busy.current = false;
    }
  };

  useStoryKeys({
    mode: "reader",
    scope: stageRef,
    onDirection: (direction) => {
      if (direction === "next" || direction === "back") void go(direction);
    },
    onOther: (_op, event) => {
      if (event.key === "Escape") {
        if (explore) boardAdapter.current?.backToStep();
        else onClose();
        return true;
      }
      return false;
    },
  });

  // Focus enters the stage on open and returns to the board when it closes.
  useEffect(() => {
    stageRef.current?.focus({ preventScroll: true });
  }, []);

  const onBoard = state.node === STUDY_SCENES.board;
  const steps = board.steps ?? [];
  const step = onBoard ? steps[state.beat] : undefined;
  const route = nav.manifest.routes[0]!;
  const position = positionLine({
    scene: route.stops.indexOf(state.node) + 1,
    scenes: route.stops.length,
    board: onBoard ? { step: state.beat + 1, steps: steps.length } : null,
  });
  const atEnd = nav.successor(state).kind === "end";
  const atStart = state.history.length === 0;

  return (
    <section
      ref={stageRef}
      tabIndex={-1}
      aria-label={STAGE_LABELS.stage}
      data-slot="whiteboard-story-stage"
      className="fixed inset-0 z-50 flex flex-col bg-background outline-none"
    >
      <header className="flex h-12 shrink-0 items-center gap-2 border-b px-3">
        {explore ? (
          <Button type="button" variant="secondary" size="sm" onClick={onClose}>
            {STAGE_LABELS.backToBoard}
          </Button>
        ) : null}
        <h1 className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
          {board.title}
        </h1>
        <WithTooltip label={STAGE_LABELS.close} shortcut="Esc">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={STAGE_LABELS.close}
            onClick={onClose}
          >
            <X />
          </Button>
        </WithTooltip>
      </header>
      <div data-story-stage className="relative min-h-0 flex-1 bg-canvas">
        {route.stops.map((key) => (
          <div
            key={key}
            ref={(el) => {
              if (el) containers.current.set(key, el);
              else containers.current.delete(key);
            }}
            data-scene={key}
            hidden={state.node !== key}
            className="absolute inset-0"
          />
        ))}
      </div>
      <footer
        data-explore={explore || undefined}
        className="flex shrink-0 items-center gap-4 border-t px-4 py-3"
      >
        <div
          className={cn(
            "min-w-0 flex-1 transition-opacity duration-base ease-standard",
            explore && "opacity-50",
          )}
        >
          <p
            data-slot="whiteboard-story-position"
            aria-live="polite"
            className="text-xs text-muted-foreground tabular-nums"
          >
            {position}
          </p>
          {step?.title ? (
            <p className="truncate text-sm font-medium text-foreground">
              {step.title}
            </p>
          ) : null}
          {step?.caption ? (
            <p className="line-clamp-2 text-sm text-muted-foreground">
              {step.caption}
            </p>
          ) : null}
        </div>
        {explore ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => boardAdapter.current?.backToStep()}
          >
            {STAGE_LABELS.backToStep}
          </Button>
        ) : null}
        <Button
          type="button"
          variant="secondary"
          disabled={atStart}
          onClick={() => void go("back")}
        >
          {STAGE_LABELS.previous}
        </Button>
        <Button type="button" disabled={atEnd} onClick={() => void go("next")}>
          {STAGE_LABELS.next}
        </Button>
      </footer>
    </section>
  );
}
