/**
 * DG-533: the read-only board view. It draws a whiteboard's stored source as SVG (objects,
 * connectors and frames by their role colours, `scene.ts`) on a dotted canvas, and lets anyone
 * who may read the board move around it: drag or one finger pans, the wheel or two fingers zoom,
 * and the keyboard pans (arrow keys), zooms (+ and -) and fits the board again (0). The camera is
 * the view's own and is never written to the source. Editing arrives with the editor (DG-534);
 * nothing here changes the board.
 *
 * States: loading (three grey frames, no spinner), failed ("could not be loaded" with Try again),
 * empty ("This whiteboard is empty.") and the drawing. A reader without access never reaches this
 * view: the page shows the ordinary not-found panel instead (`OpenFailurePanel`).
 */
import { sketchConnectorPath, sketchShapePaths } from "./sketch-path";
import { Button, StatePanel } from "@elabs-ai/components-ui";
import {
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type UIEvent,
  useSyncExternalStore,
} from "react";
import {
  PointContextMenu,
  type PointMenuHandle,
} from "../interaction/context-menu-entries";
import type { Point, Rect } from "../spec/whiteboard-source.mjs";
import { unitBounds } from "../spec/whiteboard-geometry.mjs";
import { stepCamera } from "../spec/whiteboard-steps.mjs";
import { pickAt } from "./board-comments";
import { placeOf, useBoardPage } from "./board-page";
import { BoardPlaces } from "./board-places";
import { visibleRect, type BoardPick } from "./board-scope";
import { BOARD_INK, glideMs } from "./board-style";
import { inkOpacity, inkPath } from "./ink/ink-path";
import {
  BODY,
  cutLine,
  LABEL,
  labelBaseline,
  labelBox,
  LINE_HEIGHT,
  ellipsisShift,
  linesIn,
  textTop,
  oneLine,
  TITLE,
  titleTop,
  titleWidth,
  useFontsVersion,
  textPad,
  TEXT_RENDERING,
  wrapLines,
} from "./board-text";
import {
  OutlineToggleSlot,
  WhiteboardOutline,
  visibleCanvas,
} from "./whiteboard-outline";
import { DotPaper } from "../ground/dot-paper";
import {
  EMPTY_BOARD_AREA,
  BOARD_MASK_UNIT,
  BOARD_REPAINT_MS,
  paintGround,
  type GroundPainter,
} from "../ground/ground-painter";
import { LONG_PRESS_MS } from "./editor/editor-commands";
import { WHITEBOARD_LABELS } from "./labels";
import { pickLabel } from "./pick-label";
import { recallCamera, rememberCamera } from "./camera-memory";
import { sceneHaloRects } from "./scene-halo";
import {
  cylinderPaths,
  roundedRadius,
  sceneOfText,
  type Scene,
  type SceneItem,
} from "./scene";
import {
  fitTransform,
  glideAt,
  IDENTITY,
  panBy,
  revealTransform,
  pinchTransform,
  stageTransform,
  transformAttribute,
  wheelFactor,
  zoomAt,
  ZOOM_STEP,
  type ViewTransform,
} from "./view-transform";
import { BoardTile } from "./tiles/board-tile";
import { createPressGuard } from "./tiles/board-press";
import { TileOverlay } from "./tiles/tile-overlay";
import { BoardTilesContext, useBoardTiles } from "./tiles/tiles-context";
import { WalkthroughControls } from "./walkthrough-controls";
import {
  dragKind,
  swipeMove,
  walkKey,
  WalkthroughPlayer,
} from "./walkthrough-player";
import { ZoomControl, zoomPercent } from "./zoom-control";

export type WhiteboardViewState =
  | { readonly status: "loading" }
  | { readonly status: "failed" }
  | { readonly status: "ready"; readonly text: string };

export interface WhiteboardViewProps {
  readonly state: WhiteboardViewState;
  /** Reads the board again after a failure. */
  readonly onRetry?: () => void;
  /**
   * DG-534: the board's key (its document path) in the session's camera memory: the view opens
   * where this board's view or editor last left the camera, and keeps it across text changes.
   */
  readonly cameraKey?: string;
  /** DG-539: the board away from its page, where its walkthrough is played. */
  readonly stage?: WhiteboardStage;
}

/** The editor's preview and a Story scene: no outline, no comments and no menu. */
export interface WhiteboardStage {
  readonly player: WalkthroughPlayer;
  /** The preview's bar, with the way out of it; a Story scene has the Story's own. */
  readonly onEnd?: () => void;
  /**
   * A Story scene: the step's title and caption stand under the board, and the Story's own bar,
   * keys and swipes move through the steps.
   */
  readonly story?: boolean;
  /**
   * DG-620: the board projected in a Present audience window, which nobody there can press:
   * a Story scene without the board's zoom controls. The presenter and the reader keep them.
   */
  readonly projection?: boolean;
}

const KEY_PAN = 48;

// DG-534: the board's selection and focus ink, shared with the editor and the Outline panel.
export { BOARD_INK };

export function WhiteboardView({
  state,
  onRetry,
  cameraKey,
  stage,
}: WhiteboardViewProps) {
  const text = state.status === "ready" ? state.text : null;
  const result = useMemo(
    () => (text === null ? null : sceneOfText(text)),
    [text],
  );
  if (state.status === "loading") return <WhiteboardSkeleton />;
  if (state.status === "failed" || (result && !result.ok))
    return <WhiteboardFailure onRetry={onRetry} />;
  if (!result?.ok) return <WhiteboardSkeleton />;
  return (
    <WhiteboardCanvas
      scene={result.scene}
      cameraKey={cameraKey}
      stage={stage}
    />
  );
}

function WhiteboardSkeleton() {
  return (
    <div
      data-slot="whiteboard-view"
      data-state="loading"
      aria-busy="true"
      className="relative size-full overflow-hidden bg-canvas"
    >
      <div
        data-slot="whiteboard-skeleton"
        aria-hidden="true"
        className="absolute inset-0 flex items-center justify-center gap-6 p-8"
      >
        {[0, 1, 2].map((n) => (
          <div
            key={n}
            className="h-40 w-1/4 max-w-56 rounded-lg bg-foreground/10 motion-safe:animate-pulse"
          />
        ))}
      </div>
    </div>
  );
}

function WhiteboardFailure({ onRetry }: { onRetry?: () => void }) {
  return (
    <div
      data-slot="whiteboard-view"
      data-state="failed"
      className="flex size-full items-center justify-center bg-canvas p-6"
    >
      <div data-slot="whiteboard-error" role="alert">
        <StatePanel
          kind="error"
          title={WHITEBOARD_LABELS.loadFailed}
          actions={
            onRetry ? (
              <Button onClick={onRetry}>{WHITEBOARD_LABELS.retry}</Button>
            ) : undefined
          }
        />
      </div>
    </div>
  );
}

function WhiteboardCanvas({
  scene,
  cameraKey,
  stage,
}: {
  scene: Scene;
  cameraKey?: string;
  stage?: WhiteboardStage;
}) {
  const host = useRef<HTMLDivElement | null>(null);
  // DG-539: the walkthrough this board is played through; its own, or the stage's.
  const [ownPlayer] = useState(() => new WalkthroughPlayer());
  const player = stage?.player ?? ownPlayer;
  const walk = useSyncExternalStore(
    player.state.subscribe,
    player.state.get,
    player.state.get,
  );
  const steps = scene.board?.steps;
  useLayoutEffect(() => {
    player.setSteps(steps?.map(({ id }) => id) ?? []);
  }, [player, steps]);
  /** Whether the bar that plays the steps is there, and its keys with it. */
  const played = Boolean(steps?.length) && (!stage || Boolean(stage.onEnd));
  /** Whether the step's words stand under the board: wherever it is played, and in a Story. */
  const worded = played || (Boolean(steps?.length) && Boolean(stage?.story));
  const [transform, setTransform] = useState<ViewTransform>(
    () => recallCamera(cameraKey) ?? IDENTITY,
  );
  const fitted = useRef(false);
  // Carry-over a (DG-534): whether a person moved the camera (pointer, wheel, keys). Only such a
  // camera is remembered; the automatic fit is not, so a board seen empty and filled later fits.
  const moved = useRef(false);
  // D2c-2: the outline's glide; a person's own camera move stops it.
  const glide = useRef(0);
  const move = useCallback(
    (next: ViewTransform | ((t: ViewTransform) => ViewTransform)) => {
      glide.current += 1;
      moved.current = true;
      player.explore();
      setTransform(next);
    },
    [player],
  );
  // DG-537: the tile the mouse is over, and the place a tap started.
  const tiles = useBoardTiles();
  const spots = useMemo(
    () => scene.items.filter((item) => item.kind === "placeholder"),
    [scene],
  );
  const [hovered, setHovered] = useState<string | null>(null);
  const tap = useRef<Point | null>(null);
  /** A finger that draws across a step turns it when it lifts; the board stays still meanwhile. */
  const swipe = useRef(false);
  const openTile = (id: string | null): boolean => {
    const object = scene.board?.objects.find((entry) => entry.id === id);
    return Boolean(object && tiles?.openAsset(object));
  };
  const pointers = useRef(new Map<number, Point>());
  const gesture = useRef<{
    start: ViewTransform;
    a: Point;
    b: Point;
  } | null>(null);

  const fit = useCallback(() => {
    const element = host.current;
    if (!element) return;
    const { width, height } = visibleCanvas(element);
    if (width <= 0 || height <= 0) return;
    fitted.current = true;
    setTransform(fitTransform(scene.home, width, height));
  }, [scene]);

  // Fit the board once its place has a size (and again when the board text changes), unless the
  // session remembers where this board's camera was (DG-534).
  // A camera a link has moved already is not fitted over (DG-541).
  useEffect(() => {
    fitted.current =
      recallCamera(cameraKey) !== null ||
      (cameraKey !== undefined && moved.current);
    if (!fitted.current) fit();
    const element = host.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (!fitted.current) fit();
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [fit, cameraKey]);
  // A step's own camera is the walkthrough's, not one a person chose.
  const onStep = walk.step !== null && !walk.exploring;
  useEffect(() => {
    if (cameraKey !== undefined && moved.current && !onStep)
      rememberCamera(cameraKey, transform);
  }, [cameraKey, transform, onStep]);

  // The paper (DG-534): the diagrams' steady dots and halo around the objects, driven from the
  // camera imperatively; the view renders per camera change anyway, the painter adds no render.
  const paper = useRef<SVGSVGElement | null>(null);
  const painter = useRef<GroundPainter | null>(null);
  const camera = useRef(transform);
  camera.current = transform;

  // D2c-2: select to read. The outline's pick selects an object, glides the camera to it (instant
  // under reduced motion) and focuses the board; Escape on the board clears the selection. The
  // view edits nothing: the selection is drawn only, with the board ink.
  const [selected, setSelected] = useState<string | null>(null);
  const [pressGuard] = useState(createPressGuard);
  const selection = useMemo(() => (selected ? [selected] : []), [selected]);
  const selectedBox = useMemo(
    () => (selected && scene.board ? unitBounds(scene.board, selected) : null),
    [selected, scene],
  );
  /** Moves the camera over the glide's time, at once under reduced motion. */
  const fly = useCallback((target: ViewTransform) => {
    const run = (glide.current += 1);
    const ms = glideMs();
    if (ms <= 0 || typeof requestAnimationFrame !== "function") {
      setTransform(target);
      return;
    }
    let from: ViewTransform | null = null;
    let start: number | null = null;
    const step = (now: number) => {
      if (run !== glide.current) return;
      // Read with the first frame: a board that has just opened was fitted after this call.
      from ??= camera.current;
      start ??= now;
      const t = Math.min(1, (now - start) / ms);
      setTransform(glideAt(from, target, t));
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }, []);
  /** A glide a person asked for. */
  const glideTo = useCallback(
    (target: ViewTransform) => {
      moved.current = true;
      player.explore();
      fly(target);
    },
    [fly, player],
  );
  // DG-539: the step on screen. The camera glides to it, follows it when the board or its place
  // changes size, and leaves it when a person moves the camera (`move`).
  const stepRect = useMemo(() => {
    const step = onStep && steps?.find(({ id }) => id === walk.step);
    return step && scene.board ? stepCamera(scene.board, step) : null;
  }, [onStep, steps, scene, walk.step]);
  const showStep = useCallback((id: string) => void player.show(id), [player]);
  const walked = useRef(false);
  /** A stage opens on its step; only the steps after it glide. */
  const cut = useRef(Boolean(stage));
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    if (walk.step === null) {
      // Back before the first step: the whole board again.
      if (!walked.current) return;
      walked.current = false;
      const { width, height } = visibleCanvas(element);
      fly(fitTransform(scene.home, width, height));
      return;
    }
    walked.current = true;
    if (!stepRect) return;
    let was = "";
    const look = () => {
      const { width, height } = visibleCanvas(element);
      const size = `${width} ${height}`;
      if (width <= 0 || height <= 0 || size === was) return;
      const target = stageTransform(stepRect, width, height);
      if (was || cut.current) {
        glide.current += 1;
        setTransform(target);
      } else fly(target);
      cut.current = false;
      was = size;
      fitted.current = true;
    };
    look();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(look);
    observer.observe(element);
    return () => observer.disconnect();
  }, [walk.step, stepRect, scene, fly]);
  /** Brings a rectangle of the board into view; no move when it is. */
  const revealRect = useCallback(
    (bounds: Rect | null) => {
      const element = host.current;
      if (!element || !bounds) return;
      const { width, height } = visibleCanvas(element);
      if (width <= 0 || height <= 0) return;
      const from = camera.current;
      const target = revealTransform(from, bounds, width, height);
      if (target !== from) glideTo(target);
    },
    [glideTo],
  );
  const reveal = useCallback(
    (id: string) => {
      setSelected(id);
      revealRect(scene.board ? unitBounds(scene.board, id) : null);
      host.current?.focus({ preventScroll: true });
    },
    [scene, revealRect],
  );
  const focusBoard = useCallback(
    () => host.current?.focus({ preventScroll: true }),
    [],
  );
  useEffect(() => {
    const svg = paper.current;
    if (!svg) return;
    const made = paintGround(svg, {
      empty: EMPTY_BOARD_AREA,
      every: BOARD_REPAINT_MS,
      unit: BOARD_MASK_UNIT,
    });
    painter.current = made;
    made.camera(camera.current.x, camera.current.y, camera.current.k);
    made.boxes(sceneHaloRects(scene));
    return () => {
      painter.current = null;
      made.dispose();
    };
  }, [scene]);
  useEffect(() => {
    painter.current?.camera(transform.x, transform.y, transform.k);
  }, [transform]);

  // The wheel zooms at the pointer. A native listener: React's wheel listener is passive.
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const at = local(element, event.clientX, event.clientY);
      move((t) => zoomAt(t, at, wheelFactor(event.deltaY)));
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [move]);

  // DG-541: the menu of a place on the board (its link and its comments): a right-click, a long
  // press and Shift+F10. A board drawn away from its page has none, and the browser's stays.
  const boardPage = useBoardPage();
  const page = stage ? null : boardPage;
  const menu = useRef<PointMenuHandle | null>(null);
  const press = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** When a finger last touched: the browser's own long-press `contextmenu` is then ignored. */
  const touchedAt = useRef(-Infinity);
  const endPress = () => {
    if (press.current !== null) clearTimeout(press.current);
    press.current = null;
  };
  useEffect(() => endPress, []);
  /** The object a person selected, else the empty board at the middle of the view. */
  const pick = useCallback((): BoardPick => {
    const { x, y, k } = camera.current;
    const { width, height } = host.current
      ? visibleCanvas(host.current)
      : { width: 0, height: 0 };
    return {
      ids: selection,
      point: { x: (width / 2 - x) / k, y: (height / 2 - y) / k },
    };
  }, [selection]);
  const openMenu = (at: Point | null) => {
    const element = host.current;
    const { board } = scene;
    if (!element || !board) return;
    // The press that opened the menu neither pans the board nor taps when it ends.
    tap.current = null;
    pointers.current.clear();
    const { x, y, k } = camera.current;
    const target = at
      ? pickAt(board, { x: (at.x - x) / k, y: (at.y - y) / k })
      : pick();
    const [id] = target.ids;
    if (id !== undefined) setSelected(id);
    const size = visibleCanvas(element);
    const below = id === undefined ? null : unitBounds(board, id);
    const spot =
      at ??
      (below
        ? { x: below.x * k + x, y: (below.y + below.h) * k + y }
        : { x: size.width / 2, y: size.height / 2 });
    const { left, top } = element.getBoundingClientRect();
    menu.current?.openAt(
      {
        kind: id === undefined ? "board-canvas" : "board-object",
        label: pickLabel(board, target.ids),
        board: {
          applies: () => false,
          run: () => undefined,
          place: placeOf(
            page,
            board,
            target,
            visibleRect(camera.current, size.width, size.height),
          ),
        },
      },
      left + spot.x,
      top + spot.y,
    );
  };
  const onContextMenu = (event: MouseEvent<HTMLDivElement>) => {
    if (!page) return;
    event.preventDefault();
    if (performance.now() - touchedAt.current < 1500) return;
    openMenu(local(event.currentTarget, event.clientX, event.clientY));
  };

  const twoFingers = () => {
    const [a, b] = [...pointers.current.values()];
    return a && b ? { a, b } : null;
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const element = host.current;
    if (!element) return;
    element.setPointerCapture?.(event.pointerId);
    pointers.current.set(
      event.pointerId,
      local(element, event.clientX, event.clientY),
    );
    const pair = twoFingers();
    gesture.current = pair ? { start: transform, ...pair } : null;
    tap.current =
      pointers.current.size === 1 && event.button === 0
        ? { x: event.clientX, y: event.clientY }
        : null;
    swipe.current = false;
    endPress();
    if (event.pointerType !== "touch") return;
    touchedAt.current = performance.now();
    if (!page || !tap.current) return;
    const at = local(element, event.clientX, event.clientY);
    press.current = setTimeout(() => {
      press.current = null;
      openMenu(at);
    }, LONG_PRESS_MS);
  };

  /** A tap or a click selects the tile under it, which offers "Open asset"; beside one, none. */
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const from = tap.current;
    tap.current = null;
    onPointerEnd(event);
    if (swipe.current && from) {
      const move = swipeMove(event.clientX - from.x);
      swipe.current = false;
      if (move) player.move(move);
      return;
    }
    if (
      !tiles ||
      !from ||
      Math.hypot(event.clientX - from.x, event.clientY - from.y) > TAP_PX
    )
      return;
    const id = tileAt(event.clientX, event.clientY);
    if (id) setSelected(id);
    else if (spots.some((spot) => spot.id === selected)) setSelected(null);
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const element = host.current;
    const previous = pointers.current.get(event.pointerId);
    if (!element || !previous) return;
    const now = local(element, event.clientX, event.clientY);
    const from = tap.current;
    if (
      !from ||
      Math.hypot(event.clientX - from.x, event.clientY - from.y) > TAP_PX
    )
      endPress();
    if (played && onStep && from && event.pointerType === "touch") {
      const kind = swipe.current
        ? "swipe"
        : dragKind(event.clientX - from.x, event.clientY - from.y);
      swipe.current = kind === "swipe" && pointers.current.size === 1;
      if (kind === "tap" || swipe.current) return;
    }
    pointers.current.set(event.pointerId, now);
    const pair = twoFingers();
    if (pair && gesture.current) {
      const { start, a, b } = gesture.current;
      move(pinchTransform(start, a, b, pair.a, pair.b));
    } else if (pointers.current.size === 1) {
      if (now.x === previous.x && now.y === previous.y) return;
      move((t) => panBy(t, now.x - previous.x, now.y - previous.y));
    }
  };

  const onPointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    endPress();
    pointers.current.delete(event.pointerId);
    const pair = twoFingers();
    gesture.current = pair ? { start: transform, ...pair } : null;
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const element = host.current;
    if (!element) return;
    const { width, height } = visibleCanvas(element);
    const centre = { x: width / 2, y: height / 2 };
    const step: Record<string, () => ViewTransform> = {
      ArrowLeft: () => panBy(transform, KEY_PAN, 0),
      ArrowRight: () => panBy(transform, -KEY_PAN, 0),
      ArrowUp: () => panBy(transform, 0, KEY_PAN),
      ArrowDown: () => panBy(transform, 0, -KEY_PAN),
      "+": () => zoomAt(transform, centre, ZOOM_STEP),
      "=": () => zoomAt(transform, centre, ZOOM_STEP),
      "-": () => zoomAt(transform, centre, 1 / ZOOM_STEP),
      "0": () => fitTransform(scene.home, width, height),
    };
    if (event.key === "Enter" && event.target === event.currentTarget) {
      if (openTile(selected)) event.preventDefault();
      return;
    }
    if (
      page &&
      (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey))
    ) {
      event.preventDefault();
      openMenu(null);
      return;
    }
    if (event.key === "Escape" && selected !== null) {
      event.preventDefault();
      setSelected(null);
      return;
    }
    // The walkthrough's keys are its bar's, which hears them after the board.
    if (played && walkKey(event.key, walk)) return;
    const next = step[event.key];
    if (!next || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    move(next());
  };

  // Focus on a tile's button off the screen scrolls the host: the camera moves there instead.
  const onScroll = (event: UIEvent<HTMLDivElement>) => {
    const element = event.currentTarget;
    const { scrollLeft, scrollTop } = element;
    if (!scrollLeft && !scrollTop) return;
    element.scrollLeft = 0;
    element.scrollTop = 0;
    move((t) => panBy(t, -scrollLeft, -scrollTop));
  };

  // The zoom control's moves are a person's, as the keys' are: the camera is remembered. Stable, so
  // a pan, which renders this view per frame, does not render the control.
  const onFit = useCallback(() => {
    const element = host.current;
    if (!element) return;
    const { width, height } = visibleCanvas(element);
    move(fitTransform(scene.home, width, height));
  }, [scene, move]);
  const onZoom = useCallback(
    (factor: number | "actual") => {
      const element = host.current;
      if (!element) return;
      const { width, height } = visibleCanvas(element);
      const centre = { x: width / 2, y: height / 2 };
      move((t) => zoomAt(t, centre, factor === "actual" ? 1 / t.k : factor));
    },
    [move],
  );

  // The preview opens over the editor: its keys work at once.
  const previews = Boolean(stage?.onEnd);
  useEffect(() => {
    if (previews) host.current?.focus({ preventScroll: true });
  }, [previews]);

  const empty = scene.items.length === 0;
  const pane = (
    <div
      data-slot="whiteboard-view-pane"
      className="relative flex min-h-0 w-full flex-1 flex-row"
    >
      <div className="relative h-full min-w-0 flex-1">
        <div
          ref={host}
          data-slot="whiteboard-view"
          data-state={empty ? "empty" : "ready"}
          role="group"
          aria-roledescription="whiteboard"
          aria-label={scene.title || WHITEBOARD_LABELS.canvas}
          tabIndex={0}
          data-selected={selected ?? undefined}
          className="relative isolate size-full touch-none select-none overflow-hidden bg-canvas outline-none focus-visible:ring-2 focus-visible:ring-(--wb-selection) focus-visible:ring-inset"
          style={{ ...BOARD_INK, touchAction: "none" }}
          {...pressGuard}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerEnd}
          onContextMenu={onContextMenu}
          onPointerOver={(event) => {
            if (tiles && event.pointerType === "mouse")
              setHovered(tileOf(event.target));
          }}
          onPointerLeave={() => setHovered(null)}
          onDoubleClick={(event) =>
            void openTile(tileAt(event.clientX, event.clientY))
          }
          onKeyDown={onKeyDown}
          onScroll={onScroll}
        >
          <DotPaper ref={paper} gap={16} size={1.25} />
          {empty ? (
            <p
              data-slot="whiteboard-empty"
              className="pointer-events-none absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-muted-foreground"
            >
              {WHITEBOARD_LABELS.empty}
            </p>
          ) : null}
          <svg
            data-slot="whiteboard-canvas"
            className="absolute inset-0 size-full"
            aria-hidden="true"
          >
            <g
              data-slot="whiteboard-camera"
              data-transform={transformAttribute(transform)}
              transform={transformAttribute(transform)}
            >
              {scene.items.map((item) => (
                <ViewShape key={item.id} item={item} />
              ))}
            </g>
          </svg>
          {selectedBox ? (
            <div
              data-slot="whiteboard-view-selection"
              aria-hidden="true"
              className="pointer-events-none absolute rounded-sm border-2 border-(--wb-selection)"
              style={{
                left: transform.x + selectedBox.x * transform.k - SELECTION_GAP,
                top: transform.y + selectedBox.y * transform.k - SELECTION_GAP,
                width: selectedBox.w * transform.k + 2 * SELECTION_GAP,
                height: selectedBox.h * transform.k + 2 * SELECTION_GAP,
              }}
            />
          ) : null}
          {tiles ? (
            <TileOverlay
              tiles={spots}
              active={hovered ?? selected}
              selected={selected === null ? undefined : [selected]}
            />
          ) : null}
        </div>
        {stage ? null : (
          <BoardPlaces
            board={scene.board ?? null}
            camera={transform}
            canvas={host}
            moveTo={glideTo}
            reveal={revealRect}
            pick={pick}
            commentKey
            onStep={showStep}
          />
        )}
      </div>
      {stage ? null : (
        <WhiteboardOutline
          board={scene.board ?? null}
          selection={selection}
          boardKey={cameraKey}
          onPick={reveal}
          onLeave={focusBoard}
        />
      )}
      {stage?.projection ? null : (
        <ZoomControl
          percent={zoomPercent(transform.k)}
          onFit={onFit}
          onZoom={onZoom}
          focusBoard={focusBoard}
          keys={VIEW_ZOOM_KEYS}
        />
      )}
      {stage ? null : <OutlineToggleSlot />}
      <PointContextMenu
        handle={menu}
        slot="whiteboard-context-menu"
        headerSlot="whiteboard-context-header"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          focusBoard();
        }}
      />
    </div>
  );
  return (
    <div className="flex size-full min-h-0 flex-col">
      {pane}
      {worded && scene.board ? (
        <WalkthroughControls
          board={scene.board}
          player={player}
          canvas={host}
          onEnd={stage?.onEnd}
          words={!played}
        />
      ) : null}
    </div>
  );
}

/** The view's own zoom keys (`onKeyDown`); it has none for 100%. */
const VIEW_ZOOM_KEYS = { fit: "0", out: "-", in: "+" } as const;

/** Screen pixels between an object and the view's selection outline. */
const SELECTION_GAP = 4;

/** How far a pointer may move and still be a tap. */
const TAP_PX = 6;

/** The tile an element of the drawing belongs to. */
function tileOf(target: EventTarget | null): string | null {
  const tile =
    target instanceof Element
      ? target.closest('[data-whiteboard-item="tile"]')
      : null;
  return tile?.getAttribute("data-id") ?? null;
}

/** The tile at a place on the screen (a captured pointer names only the board). */
const tileAt = (clientX: number, clientY: number): string | null =>
  tileOf(document.elementFromPoint(clientX, clientY));

function local(element: HTMLElement, clientX: number, clientY: number): Point {
  const rect = element.getBoundingClientRect();
  return { x: clientX - rect.left, y: clientY - rect.top };
}

/**
 * Words are drawn as their field sets them: spaces kept, and letters as wide at every zoom (type
 * set for the zoomed size has other widths, emoji most of all).
 */
const AS_TYPED = {
  whiteSpace: "pre",
  textRendering: TEXT_RENDERING,
} as const;

function Lines({
  box,
  text,
  color,
  centred,
  size = BODY.size,
}: {
  box: Rect;
  text: string;
  color: string;
  centred: boolean;
  size?: number;
}) {
  const fonts = useFontsVersion();
  const pad = textPad(box);
  const width = box.w - pad * 2;
  const max = linesIn(box, size);
  // A drag changes neither the words nor the width: its frames keep the lines.
  const { lines, shift } = useMemo(
    () => ({
      lines: wrapLines(text, width, size, max),
      shift: centred ? ellipsisShift(text, width, size, max) : 0,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `fonts`: the widths it measures by
    [text, width, size, max, centred, fonts],
  );
  if (!text) return null;
  const top = textTop(box, lines.length, size, centred);
  const x = centred ? box.x + box.w / 2 : box.x + pad;
  return (
    <text
      style={{ ...AS_TYPED, fill: color, fontSize: size }}
      textAnchor={centred ? "middle" : "start"}
    >
      {lines.map((line, i) => (
        <tspan
          key={i}
          x={i === max - 1 ? x + shift : x}
          y={top + size + i * size * LINE_HEIGHT}
        >
          {line}
        </tspan>
      ))}
    </text>
  );
}

/** A frame's title in its title band, cut where the frame ends. */
function FrameTitle({ box, title }: { box: Rect; title: string }) {
  const fonts = useFontsVersion();
  const width = titleWidth(box);
  const line = useMemo(
    () => cutLine(oneLine(title), width, TITLE.size, TITLE.weight),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `fonts`: the widths it measures by
    [title, width, fonts],
  );
  return (
    <text
      x={box.x + TITLE.pad}
      y={titleTop(box) + TITLE.size}
      style={{
        ...AS_TYPED,
        fill: "var(--muted-foreground)",
        fontSize: TITLE.size,
        fontWeight: TITLE.weight,
      }}
    >
      {line}
    </text>
  );
}

function arrowHead(tip: Point, from: Point, size = 12): string {
  const angle = Math.atan2(tip.y - from.y, tip.x - from.x);
  const left = angle + Math.PI * 0.85;
  const right = angle - Math.PI * 0.85;
  const at = (a: number) =>
    `${tip.x + Math.cos(a) * size},${tip.y + Math.sin(a) * size}`;
  return `${tip.x},${tip.y} ${at(left)} ${at(right)}`;
}

/** A cell's plate: a tint of the ink, so that it shows on the canvas and in a frame, in any theme. */
const CELL_FILL = "color-mix(in oklab, var(--foreground) 8%, transparent)";

/** The view renders with every camera move; its objects do not (DG-537). */
const ViewShape = memo(SceneShape);

/** One scene item as SVG by role tokens; the editor draws with it too (DG-534). */
/** Room the plate behind a connector's label leaves round its letters, in board units. */
const LABEL_PLATE_PAD = 2;

/** The canvas colour behind a connector's label, so the line under it does not cross its words. */
function LabelPlate({
  label,
  from,
  to,
}: {
  label: string;
  from: Point;
  to: Point;
}) {
  const box = labelBox(label, from, to);
  return (
    <rect
      data-slot="whiteboard-label-plate"
      x={box.x - LABEL_PLATE_PAD}
      y={box.y - LABEL_PLATE_PAD}
      width={box.w + 2 * LABEL_PLATE_PAD}
      height={box.h + 2 * LABEL_PLATE_PAD}
      rx={3}
      style={{ fill: "var(--canvas)" }}
    />
  );
}

export function SceneShape({ item }: { item: SceneItem }) {
  switch (item.kind) {
    case "frame":
      return (
        <g data-whiteboard-item="frame" data-id={item.id}>
          <rect
            x={item.box.x}
            y={item.box.y}
            width={item.box.w}
            height={item.box.h}
            rx={12}
            style={{ fill: item.fill }}
          />
          {item.title ? <FrameTitle box={item.box} title={item.title} /> : null}
        </g>
      );
    case "layout":
      // The cells are the drawing: a layout has no outline of its own, and no cell has one.
      return (
        <g data-whiteboard-item="layout" data-id={item.id}>
          {item.cells.map(({ id, box }) => (
            <rect
              key={id}
              data-cell={id}
              x={box.x}
              y={box.y}
              width={box.w}
              height={box.h}
              rx={8}
              style={{ fill: CELL_FILL }}
            />
          ))}
          {item.layout === "card" && item.title ? (
            <FrameTitle box={item.box} title={item.title} />
          ) : null}
        </g>
      );
    case "sticky":
      return (
        <g data-whiteboard-item="sticky" data-id={item.id}>
          <rect
            x={item.box.x}
            y={item.box.y}
            width={item.box.w}
            height={item.box.h}
            rx={6}
            style={{ fill: item.fill, stroke: item.stroke, strokeWidth: 1 }}
          />
          <Lines
            box={item.box}
            text={item.text}
            color="var(--foreground-1)"
            centred={false}
          />
        </g>
      );
    case "text":
      return (
        <g data-whiteboard-item="text" data-id={item.id}>
          <Lines
            box={item.box}
            text={item.text}
            color={item.color}
            centred={false}
          />
        </g>
      );
    case "shape": {
      const { x, y, w, h } = item.box;
      const sketch = item.sketch
        ? sketchShapePaths(item.id, item.shape, item.box)
        : null;
      const style = {
        fill: item.fill,
        stroke: item.stroke,
        strokeWidth: 2,
        strokeDasharray: item.dash ?? undefined,
      };
      return (
        <g data-whiteboard-item="shape" data-id={item.id}>
          {sketch ? (
            <>
              <path
                data-slot="whiteboard-sketch-path"
                d={sketch.outline}
                style={style}
              />
              {sketch.detail && (
                <path d={sketch.detail} style={{ ...style, fill: "none" }} />
              )}
            </>
          ) : item.shape === "ellipse" ? (
            <ellipse
              cx={x + w / 2}
              cy={y + h / 2}
              rx={w / 2}
              ry={h / 2}
              style={style}
            />
          ) : item.shape === "diamond" ? (
            <polygon
              points={`${x + w / 2},${y} ${x + w},${y + h / 2} ${x + w / 2},${y + h} ${x},${y + h / 2}`}
              style={style}
            />
          ) : item.shape === "triangle" ? (
            <polygon
              points={`${x + w / 2},${y} ${x + w},${y + h} ${x},${y + h}`}
              style={style}
            />
          ) : item.shape === "cylinder" ? (
            <>
              <path d={cylinderPaths(item.box).body} style={style} />
              <path
                d={cylinderPaths(item.box).rim}
                style={{ ...style, fill: "none" }}
              />
            </>
          ) : item.shape === "rounded" ? (
            <rect
              x={x}
              y={y}
              width={w}
              height={h}
              rx={roundedRadius(item.box)}
              style={style}
            />
          ) : (
            <rect x={x} y={y} width={w} height={h} rx={8} style={style} />
          )}
          <Lines
            box={item.box}
            text={item.label}
            color="var(--foreground-1)"
            centred
          />
        </g>
      );
    }
    case "connector": {
      const mid = {
        x: (item.from.x + item.to.x) / 2,
        y: (item.from.y + item.to.y) / 2,
      };
      const style = {
        fill: "none",
        stroke: item.stroke,
        strokeWidth: 2,
        strokeDasharray: item.dash ?? undefined,
      };
      return (
        <g data-whiteboard-item="connector" data-id={item.id}>
          {item.sketch ? (
            <path
              data-slot="whiteboard-sketch-path"
              d={sketchConnectorPath(item.id, item.from, item.to)}
              style={style}
            />
          ) : (
            <line
              x1={item.from.x}
              y1={item.from.y}
              x2={item.to.x}
              y2={item.to.y}
              style={style}
            />
          )}
          {item.arrowEnd ? (
            <polygon
              points={arrowHead(item.to, item.from)}
              style={{ fill: item.stroke }}
            />
          ) : null}
          {item.arrowStart ? (
            <polygon
              points={arrowHead(item.from, item.to)}
              style={{ fill: item.stroke }}
            />
          ) : null}
          {item.label ? (
            <>
              {/* DG-542: the canvas colour goes behind the label as a plate, not as a stroke
                  round its letters: a PDF writes stroked letters a second time into its text,
                  so copying or finding the label read each letter twice. */}
              <LabelPlate label={item.label} from={item.from} to={item.to} />
              <text
                x={mid.x}
                y={labelBaseline(mid.y)}
                textAnchor="middle"
                style={{
                  ...AS_TYPED,
                  fill: "var(--foreground-2)",
                  fontSize: LABEL.size,
                }}
              >
                {oneLine(item.label)}
              </text>
            </>
          ) : null}
        </g>
      );
    }
    case "ink":
      return (
        <path
          data-whiteboard-item="ink"
          data-id={item.id}
          d={inkPath(item.points, item.brush, item.width)}
          transform={`translate(${item.at.x} ${item.at.y})`}
          style={{ fill: item.stroke, opacity: inkOpacity(item.brush) }}
        />
      );
    case "placeholder":
      return <Placeholder item={item} />;
  }
}

/** DG-537: the tile of a placement or a picture; neutral where no previews are loaded. */
function Placeholder({
  item,
}: {
  item: Extract<SceneItem, { kind: "placeholder" }>;
}) {
  const tiles = useContext(BoardTilesContext);
  if (tiles)
    return (
      <BoardTile
        id={item.id}
        box={item.box}
        source={item.source}
        alt={item.source.type === "image" ? item.label : ""}
        crop={item.crop}
      />
    );
  return (
    <g data-whiteboard-item="placeholder" data-id={item.id}>
      <rect
        x={item.box.x}
        y={item.box.y}
        width={item.box.w}
        height={item.box.h}
        rx={8}
        style={{
          fill: "var(--surface-muted)",
          stroke: "var(--border)",
          strokeWidth: 1,
          strokeDasharray: "6 4",
        }}
      />
      <Lines
        box={item.box}
        text={item.label}
        color="var(--muted-foreground)"
        centred
        size={14}
      />
    </g>
  );
}
