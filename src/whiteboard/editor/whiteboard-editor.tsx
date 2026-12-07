/**
 * DG-534: the whiteboard editor's canvas. It draws the board with its own SVG renderer (the
 * view's drawing, `editor-shapes.tsx`) on the steady dot paper with the halo, and edits it with
 * the pointer and the keyboard through `EditorController`; every gesture ends in one edit command
 * on the source text and one history step, and the new text goes to `onChange` (the managed
 * editing loop saves it).
 *
 * Render isolation (the DG-532 speed report): objects read the external store per ID, so a
 * selection, a hover, a marquee or a camera move never renders an object; a drag renders only
 * the objects it moves (and connectors bound to them). The selection box and its eight handles are
 * ONE overlay kept mounted outside the object layer and moved by style, never mounted per object.
 * The count of a multi-selection stands at the canvas's bottom left, off the board's words.
 * Handlers are created once; no prop of the canvas changes per tool or per gesture; nothing calls
 * `focus()` during feedback.
 *
 * The tool row (`tool-row.tsx`) and the text field (`text-field.tsx`) read their own channels,
 * the cursor follows the tool channel without a render, and an object renders for its own text
 * session only. Board keys act only while the canvas itself has focus (its own `onKeyDown`, the
 * scoped equivalent of `useStoryKeys`); a key it uses is marked used, so the shell skips it.
 *
 * Motion: a new object fades in over `--duration-fast`, zoom-to-fit glides over
 * `--duration-slow`; under reduced motion both are instant, and nothing moves during a drag.
 *
 * Touch, stylus and the context menu: every pointer event carries its `pointerType` and
 * `pointerId` to the controller, which tells fingers, a pen and a mouse apart (taps, pinches,
 * long-presses, palm rejection). The board's context menu opens on a right-click, on a
 * long-press and on Shift+F10 or the Menu key, at the target the controller resolves; its entries
 * are registered here with `board: true` (`src/interaction/context-actions.ts`) and run the
 * controller's own commands. Only the editor draws the menu: the read-only view has none. On a
 * touch screen the handles' hit areas grow to 44 px (`data-touch` on the canvas).
 *
 * Focus ink: the canvas's focus frame, the selection and the text field's outline all draw with
 * `--wb-selection` (`BOARD_INK`), set on the canvas, never with the ring token alone.
 */
import { Lock } from "lucide-react";
import {
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from "react";
import { createPortal } from "react-dom";
import { registerContextAction } from "../../interaction/context-actions";
import { isMacPlatform } from "../../shell/keymap";
import {
  PointContextMenu,
  type PointMenuHandle,
} from "../../interaction/context-menu-entries";
import type { ContextTarget } from "../../interaction/context-targets";
import { HANDLES, type ResizeHandle } from "../../spec/whiteboard-geometry.mjs";
import { thingId } from "../../spec/whiteboard-ids.mjs";
import { thingsOf } from "../returned-things";
import type { Point, Rect } from "../../spec/whiteboard-source.mjs";
import type { SceneItem } from "../scene";
import { DotPaper } from "../../ground/dot-paper";
import {
  BOARD_MASK_UNIT,
  BOARD_REPAINT_MS,
  EMPTY_BOARD_AREA,
  paintGround,
} from "../../ground/ground-painter";
import { prefersReducedMotion, readMotion } from "../../motion";
import { WHITEBOARD_EMPTY_HINT, WHITEBOARD_LABELS } from "../labels";
import { sceneHaloRects } from "../scene-halo";
import { transformAttribute, type ViewTransform } from "../view-transform";
import { BOARD_INK, WhiteboardView } from "../whiteboard-view";
import { ZoomControl, zoomPercent } from "../zoom-control";
import { glideMs } from "../board-style";
import {
  OutlineToggleSlot,
  WhiteboardOutline,
  useOutlineOpen,
  visibleCanvas,
} from "../whiteboard-outline";
import { useAssetBarSlot } from "../../shell/asset-bar-slot";
import { recallCamera, rememberCamera } from "../camera-memory";
import {
  EditorController,
  type BoardMenuCommand,
  type BoardMenuTarget,
  type EditorHost,
} from "./editor-controller";
import { BOARD_MENU, EDITOR_LABELS, menuShortcut } from "./editor-labels";
import { EditorShape } from "./editor-shapes";
import { isCreationTool } from "./editor-tools";
import { TextField } from "./text-field";
import { ToolRow } from "./tool-row";
import {
  EditorStore,
  type OverlaySnapshot,
  type ToolSnapshot,
} from "./editor-store";
import { editorRenderProbe } from "./render-probe";

export interface WhiteboardEditorProps {
  /** The board's source text as the editing loop holds it. */
  readonly text: string;
  /** Every command's new text. */
  readonly onChange: (text: string) => void;
  /** The board's title, for the canvas's accessible name. */
  readonly title?: string;
  /** The server's highest deleted ID per prefix; new IDs are numbered above them. */
  readonly retiredIds?: readonly string[];
  /** The head revision's text: an ID it declares is not new, even if `text` deleted it unsaved. */
  readonly savedText?: string;
  /** DG-534: the board's key in the session's camera memory (its document path). */
  readonly cameraKey?: string;
  /** Test seam: the controller, once created. */
  readonly onReady?: (controller: EditorController) => void;
}

export { editorRenderProbe };
/** Test seams from the same module graph: the bar's slot targets and the outline's open state. */
export { AssetBarSlot } from "../../shell/asset-bar-slot";
export { outlineOpen } from "../whiteboard-outline";
/** Test seam for the drag preview's cost (carry-over d), from the same module graph. */
export { sceneProbe } from "./editor-store";

export function WhiteboardEditor({
  text,
  onChange,
  title,
  retiredIds,
  savedText,
  cameraKey,
  onReady,
}: WhiteboardEditorProps) {
  const latest = useRef({ onChange, retiredIds, cameraKey });
  latest.current = { onChange, retiredIds, cameraKey };
  const canvas = useRef<HTMLDivElement | null>(null);
  const menu = useRef<PointMenuHandle | null>(null);
  // A command that opens a text runs once the menu has closed and let go of focus.
  const pending = useRef<(() => void) | null>(null);
  // Stable, so the memoised tool row never renders for a new text.
  const [focusCanvas] = useState(() => focusOf(canvas));
  const [controller] = useState(() => {
    const host: EditorHost = {
      onChange: (next) => latest.current.onChange(next),
      retiredIds: () => latest.current.retiredIds ?? [],
      // Carry-over a: only a person's gesture is remembered, never the automatic fit.
      onCameraMoved: (camera) => {
        const key = latest.current.cameraKey;
        if (key !== undefined) rememberCamera(key, camera);
      },
      viewport: () => {
        return canvas.current ? visibleCanvas(canvas.current) : undefined;
      },
      fitMs: glideMs,
      frame:
        typeof requestAnimationFrame === "function"
          ? (callback) => requestAnimationFrame(callback)
          : undefined,
      openMenu: (screen, point) => openMenu(screen, point),
    };
    const made = new EditorController(new EditorStore(), host);
    made.load(text);
    return made;
  });
  /** Opens the board's menu at `screen` over board `point`, or (both null) at the selection. */
  function openMenu(screen: Point | null, point: Point | null): void {
    const element = canvas.current;
    if (!element || !menu.current) return;
    const target = controller.menuTargetAt(point);
    const at = screen ?? controller.menuAnchor(target);
    const rect = element.getBoundingClientRect();
    menu.current.openAt(
      boardTarget(controller, target, (run) => {
        pending.current = run;
      }),
      rect.left + at.x,
      rect.top + at.y,
    );
  }
  const [onMenu] = useState(() => ({
    open: openMenu,
    closed: (event: Event) => {
      event.preventDefault();
      focusCanvas();
      const run = pending.current;
      pending.current = null;
      run?.();
    },
  }));
  useLayoutEffect(() => controller.load(text), [controller, text]);
  // Also when a save's answer comes after the editor opened: what that save stored and this text
  // has deleted since keeps its ID. A text an editor held is not read again for it.
  useLayoutEffect(() => {
    if (savedText !== undefined)
      controller.rememberIds([...thingsOf(savedText)].map(thingId));
  }, [controller, savedText]);
  useEffect(() => onReady?.(controller), [controller, onReady]);
  // The Edit button goes away as the editor opens and leaves focus nowhere: the canvas takes it,
  // so the board's keys work at once. Focus that is somewhere (a dialog, a field) stays there.
  useEffect(() => {
    const active = document.activeElement;
    if (!active || active === document.body) focusCanvas();
  }, [focusCanvas]);
  // D2c-2: the tool row lives in the board's bar (the shell's slot), not in a strip of its own.
  const toolSlot = useAssetBarSlot("views");
  if (!controller.store.board)
    return <WhiteboardView state={{ status: "ready", text }} />;
  return (
    <div
      data-slot="whiteboard-editor-pane"
      className="relative flex size-full min-h-0 flex-row"
    >
      {toolSlot
        ? createPortal(
            <ToolRow controller={controller} focusCanvas={focusCanvas} />,
            toolSlot,
          )
        : null}
      <div className="relative min-h-0 min-w-0 flex-1">
        <EditorCanvas
          controller={controller}
          title={title}
          cameraKey={cameraKey}
          canvas={canvas}
          openMenu={onMenu.open}
        />
      </div>
      <EditorOutline
        controller={controller}
        boardKey={cameraKey}
        focusCanvas={focusCanvas}
      />
      <EditorZoom controller={controller} focusCanvas={focusCanvas} />
      <OutlineToggleSlot />
      <PointContextMenu
        handle={menu}
        slot="whiteboard-context-menu"
        headerSlot="whiteboard-context-header"
        onCloseAutoFocus={onMenu.closed}
      />
    </div>
  );
}

/**
 * D2c-2: the editor's Outline panel. It reads the committed board and the selection only, so a
 * camera frame or a drag renders nothing here. A pick selects the object's unit, glides the
 * camera to it and hands focus to the canvas with that selection; with Shift it adds the unit to
 * the selection or takes it out, and focus stays in the panel.
 */
const NO_SELECTION: readonly string[] = [];

const EditorOutline = memo(function EditorOutline({
  controller,
  boardKey,
  focusCanvas,
}: {
  controller: EditorController;
  boardKey?: string;
  focusCanvas: () => void;
}) {
  const { store } = controller;
  // A closed outline reads nothing: a selection, a drag or an edit renders nothing here.
  const open = useOutlineOpen();
  const board = useSyncExternalStore(store.subscribeBoard, () =>
    open ? store.getBoard() : null,
  );
  const selection = useSyncExternalStore(store.subscribeOverlay, () =>
    open ? store.getSelection() : NO_SELECTION,
  );
  const [onPick] = useState(() => (id: string) => {
    controller.reveal(id);
    focusCanvas();
  });
  const [onToggle] = useState(() => (id: string) => controller.toggle(id));
  editorRenderProbe.on?.("outline");
  return (
    <WhiteboardOutline
      board={board}
      selection={selection}
      boardKey={boardKey}
      onPick={onPick}
      onToggle={onToggle}
      onLeave={focusCanvas}
    />
  );
});

/** The zoom control on the editor's camera: it renders when the whole percent changes. */
const EditorZoom = memo(function EditorZoom({
  controller,
  focusCanvas,
}: {
  controller: EditorController;
  focusCanvas: () => void;
}) {
  const { store } = controller;
  const percent = useSyncExternalStore(store.subscribeCamera, () =>
    zoomPercent(store.getCamera().k),
  );
  return (
    <ZoomControl
      percent={percent}
      onFit={() => controller.zoomToFit()}
      onZoom={(factor) => controller.zoomBy(factor)}
      focusBoard={focusCanvas}
      keys={{
        fit: menuShortcut(["Mod", "0"]),
        out: menuShortcut(["Mod", "-"]),
        in: menuShortcut(["Mod", "+"]),
        actual: menuShortcut(["Mod", "1"]),
      }}
    />
  );
});

/** Commands that open a text field: they run after the menu has closed. */
const OPENS_TEXT = new Set<BoardMenuCommand>([
  "edit-text",
  "add-sticky",
  "add-text",
]);

/** The context menu's target for a board target the controller resolved. */
function boardTarget(
  controller: EditorController,
  target: BoardMenuTarget,
  later: (run: () => void) => void,
): ContextTarget {
  return {
    kind: target.kind,
    label: controller.menuLabel(target),
    board: {
      applies: (command) =>
        controller.menuApplies(command as BoardMenuCommand, target),
      run: (command) => {
        const run = () =>
          void controller.menuRun(command as BoardMenuCommand, target);
        if (OPENS_TEXT.has(command as BoardMenuCommand)) later(run);
        else run();
      },
    },
  };
}

// The board's entries, in `BOARD_MENU`'s order: each shows its key and runs its command.
for (const entry of BOARD_MENU)
  registerContextAction({
    id: `board-${entry.command}`,
    group: entry.group,
    label: entry.label,
    shortcut: entry.keys ? menuShortcut(entry.keys) : undefined,
    board: true,
    when: (target) => target.board?.applies(entry.command) ?? false,
    run: (target) => target.board?.run(entry.command),
  });

/** A new object's fade (`--duration-fast`); 0 under reduced motion, which skips it. */
export function fadeMs(): number {
  return prefersReducedMotion() ? 0 : readMotion().fast;
}

const focusOf = (canvas: { current: HTMLDivElement | null }) => () =>
  canvas.current?.focus({ preventScroll: true });

/** The cursor of a tool: crosshair to create, grab (grabbing while panning) for the hand. */
export function cursorOf(tool: ToolSnapshot): string {
  if (tool.panning) return "grabbing";
  if (tool.tool === "hand" || tool.spaceHand) return "grab";
  return isCreationTool(tool.tool) ? "crosshair" : "";
}

/** Inside the text field, pointer and key events are the field's own. */
const inField = (target: EventTarget | null) =>
  !!(target as Element | null)?.closest?.(
    '[data-slot="whiteboard-text-field"]',
  );

function local(element: HTMLElement, clientX: number, clientY: number): Point {
  const rect = element.getBoundingClientRect();
  return { x: clientX - rect.left, y: clientY - rect.top };
}

const isHandle = (value: string | undefined): value is ResizeHandle =>
  (HANDLES as readonly string[]).includes(value ?? "");

/** The canvas: host, paper, object layer, overlay and status line; it renders once per board. */
const EditorCanvas = memo(function EditorCanvas({
  controller,
  title,
  cameraKey,
  canvas,
  openMenu,
}: {
  controller: EditorController;
  title?: string;
  cameraKey?: string;
  canvas: { current: HTMLDivElement | null };
  /** Opens the board's menu at a canvas point over a board point; nulls: at the selection. */
  openMenu: (screen: Point | null, point: Point | null) => void;
}) {
  const { store } = controller;
  const host = canvas;
  const [focusCanvas] = useState(() => focusOf(canvas));
  const camera = useRef<SVGGElement | null>(null);
  const paper = useRef<SVGSVGElement | null>(null);

  // Open where a person last left this board's camera (view or editor); otherwise fit the board
  // once its place has a size. The fit is not remembered (carry-over a): a board first seen empty
  // and filled later fits again; the host remembers only cameras a gesture made.
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const recalled = recallCamera(cameraKey);
    if (recalled) store.setCamera(recalled);
    let fitted = recalled !== null;
    const fit = () => {
      const { width, height } = visibleCanvas(element);
      if (fitted || width <= 0 || height <= 0) return;
      fitted = true;
      controller.fit(width, height);
    };
    fit();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    return () => observer.disconnect();
  }, [controller, store, cameraKey, host]);

  // The camera and the paper follow the store without a React render.
  useLayoutEffect(() => {
    const svg = paper.current;
    const painter = svg
      ? paintGround(svg, {
          empty: EMPTY_BOARD_AREA,
          every: BOARD_REPAINT_MS,
          unit: BOARD_MASK_UNIT,
        })
      : null;
    const halo = () =>
      painter?.boxes(
        sceneHaloRects({
          title: "",
          items: store.drawnItems(),
          bounds: null,
          home: null,
        }),
      );
    const place = () => {
      const t = store.getCamera();
      const value = transformAttribute(t);
      camera.current?.setAttribute("transform", value);
      camera.current?.setAttribute("data-transform", value);
      painter?.camera(t.x, t.y, t.k);
    };
    place();
    halo();
    const offCamera = store.subscribeCamera(place);
    const offScene = store.subscribeScene(halo);
    // The cursor follows the tool without a render.
    const cursor = () => {
      const element = host.current;
      if (!element) return;
      const tool = store.getTool();
      element.style.cursor = cursorOf(tool);
      element.dataset.tool = tool.tool;
      if (tool.touch) element.dataset.touch = "true";
      else delete element.dataset.touch;
    };
    cursor();
    const offTool = store.subscribeTool(cursor);
    // While a text is typed the selection shows no resize handles: they would cover its words.
    const typing = () => {
      const element = host.current;
      if (!element) return;
      if (store.getEditing()) element.dataset.typing = "true";
      else delete element.dataset.typing;
    };
    typing();
    const offEditing = store.subscribeEditing(typing);
    // A touch screen: the area-select toggle shows and the handles grow before the first touch.
    if (window.matchMedia?.("(pointer: coarse)").matches)
      store.setTool({ touch: true });
    return () => {
      offCamera();
      offScene();
      offTool();
      offEditing();
      painter?.dispose();
    };
  }, [store, host]);

  // The wheel pans; Mod+wheel zooms at the pointer. Native: React's wheel listener is passive.
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const scale = event.deltaMode === 1 ? 16 : 1;
      controller.wheel(
        event.deltaX * scale,
        event.deltaY * scale,
        event.metaKey || event.ctrlKey,
        local(element, event.clientX, event.clientY),
      );
    };
    // Typing past the canvas's edge, the browser scrolls the canvas to show the caret. The camera
    // takes that over: a scrolled canvas would put every later click beside its object.
    const onScroll = () => {
      const { scrollLeft, scrollTop } = element;
      if (!scrollLeft && !scrollTop) return;
      element.scrollLeft = 0;
      element.scrollTop = 0;
      controller.wheel(scrollLeft, scrollTop, false, { x: 0, y: 0 });
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    element.addEventListener("scroll", onScroll);
    return () => {
      element.removeEventListener("wheel", onWheel);
      element.removeEventListener("scroll", onScroll);
    };
  }, [controller, host]);

  // Created once: the canvas's props never change per tool or per gesture.
  const [handlers] = useState(() => {
    const input = (event: PointerEvent<HTMLDivElement>) => {
      const screen = local(event.currentTarget, event.clientX, event.clientY);
      const target = event.target as Element | null;
      const handle = (target?.closest?.("[data-handle]") as HTMLElement | null)
        ?.dataset.handle;
      return {
        point: controller.toBoard(screen),
        screen,
        button: event.button,
        shift: event.shiftKey,
        mod: event.metaKey || event.ctrlKey,
        alt: event.altKey,
        handle: isHandle(handle) ? handle : null,
        pointerType: event.pointerType,
        pointerId: event.pointerId,
      };
    };
    const which = (event: PointerEvent<HTMLDivElement>) => ({
      pointerType: event.pointerType,
      pointerId: event.pointerId,
    });
    /** When a finger last touched: the browser's own long-press `contextmenu` is then ignored. */
    let touchedAt = -Infinity;
    const keyInput = (event: KeyboardEvent<HTMLDivElement>) => ({
      key: event.key,
      shift: event.shiftKey,
      mod: event.metaKey || event.ctrlKey,
      alt: event.altKey,
    });
    return {
      onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
        if (inField(event.target)) return;
        if (event.button !== 0 && event.button !== 1) return;
        if (event.button === 1) event.preventDefault();
        // On a Mac, Control+click is the context click: its `contextmenu` follows and opens the
        // menu of the whole selection, so the press itself must not toggle the object out of it.
        if (
          event.button === 0 &&
          event.ctrlKey &&
          !event.metaKey &&
          event.pointerType !== "touch" &&
          isMacPlatform()
        )
          return;
        if (event.pointerType === "touch") touchedAt = performance.now();
        event.currentTarget.setPointerCapture?.(event.pointerId);
        controller.pointerDown(input(event));
      },
      onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
        if (inField(event.target) && !controller.busy) return;
        controller.pointerMove(input(event));
      },
      onPointerUp: (event: PointerEvent<HTMLDivElement>) => {
        event.currentTarget.releasePointerCapture?.(event.pointerId);
        controller.pointerUp(which(event));
      },
      onContextMenu: (event: MouseEvent<HTMLDivElement>) => {
        // The text field keeps the browser's own menu (spelling).
        if (inField(event.target)) return;
        event.preventDefault();
        // A finger's long-press is the controller's (500 ms); the browser's own is ignored.
        const type = (event.nativeEvent as { pointerType?: string })
          .pointerType;
        if (type === "touch" || performance.now() - touchedAt < 1500) return;
        const screen = local(event.currentTarget, event.clientX, event.clientY);
        openMenu(screen, controller.toBoard(screen));
      },
      onDoubleClick: (event: MouseEvent<HTMLDivElement>) => {
        if (inField(event.target) || event.button !== 0) return;
        const screen = local(event.currentTarget, event.clientX, event.clientY);
        controller.doubleClick(controller.toBoard(screen));
      },
      onPointerCancel: (event: PointerEvent<HTMLDivElement>) =>
        controller.pointerCancel(which(event)),
      onPointerLeave: (event: PointerEvent<HTMLDivElement>) => {
        if (event.pointerType === "pen") controller.penLeave();
        if (!controller.busy) store.setHover(null);
      },
      onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => {
        // Keys typed into the text field inside the canvas are the field's.
        if (event.target !== event.currentTarget) return;
        if (
          (event.key === "ContextMenu" ||
            (event.key === "F10" && event.shiftKey)) &&
          !event.metaKey &&
          !event.ctrlKey &&
          !event.altKey
        ) {
          // Shift+F10 or the Menu key: the menu of the selection, else of the board.
          event.preventDefault();
          openMenu(null, null);
          return;
        }
        if (event.key === " " && !event.metaKey && !event.ctrlKey) {
          // Held Space: the Hand for as long as it is down.
          event.preventDefault();
          controller.setSpaceHand(true);
          return;
        }
        if (event.key === "Enter" && event.repeat) {
          // A held Enter acts once: what it made does not open, and no second one follows.
          event.preventDefault();
          return;
        }
        if (controller.onKey(keyInput(event))) event.preventDefault();
      },
      onKeyUp: (event: KeyboardEvent<HTMLDivElement>) => {
        if (event.key === " ") controller.setSpaceHand(false);
      },
      onBlur: (event: FocusEvent<HTMLDivElement>) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null))
          return;
        controller.setSpaceHand(false);
      },
    };
  });

  return (
    <div
      ref={host}
      data-slot="whiteboard-editor"
      role="application"
      aria-roledescription={EDITOR_LABELS.roleDescription}
      aria-label={title || WHITEBOARD_LABELS.canvas}
      tabIndex={0}
      className="group/board relative isolate size-full touch-none select-none overflow-hidden bg-canvas outline-none focus-visible:ring-2 focus-visible:ring-(--wb-selection) focus-visible:ring-inset"
      style={CANVAS_STYLE}
      {...handlers}
    >
      <DotPaper ref={paper} gap={16} size={1.25} />
      <EmptyHint store={store} />
      <svg
        data-slot="whiteboard-canvas"
        className="pointer-events-none absolute inset-0 size-full"
        aria-hidden="true"
      >
        <g ref={camera} data-slot="whiteboard-camera">
          <ObjectLayer store={store} />
        </g>
      </svg>
      <SelectionOverlay store={store} />
      <TextField controller={controller} focusCanvas={focusCanvas} />
      {/* Bottom left, clear of the zoom control: what is selected, then what just happened. */}
      <div className="pointer-events-none absolute bottom-3 left-3 flex max-w-[calc(100%-16rem)] flex-wrap items-center gap-2">
        <SelectionCount store={store} />
        <StatusLine store={store} />
      </div>
    </div>
  );
});

function EmptyHint({ store }: { store: EditorStore }) {
  const empty = useSyncExternalStore(
    store.subscribeOrder,
    () => store.getOrder().length === 0,
  );
  if (!empty) return null;
  return (
    <p
      data-slot="whiteboard-empty"
      className="pointer-events-none absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-muted-foreground"
    >
      {WHITEBOARD_EMPTY_HINT}
    </p>
  );
}

/** The drawn objects in z order; renders again only when the order or membership changes. */
const ObjectLayer = memo(function ObjectLayer({
  store,
}: {
  store: EditorStore;
}) {
  const order = useSyncExternalStore(store.subscribeOrder, store.getOrder);
  editorRenderProbe.on?.("layer");
  return (
    <>
      {order.map((id) => (
        <EditorObject key={id} id={id} store={store} />
      ))}
    </>
  );
});

/**
 * The canvas's own style: the board ink (`--wb-selection`, `BOARD_INK` in the view) for the focus
 * frame, the selection and the text field; no browser gestures and no iOS callout on a long-press.
 */
const CANVAS_STYLE = {
  ...BOARD_INK,
  touchAction: "none",
  WebkitTouchCallout: "none",
} as CSSProperties;

/** The theme's shadow ink, dark in Dark too: a lifted object never glows. */
const LIFTED: CSSProperties = {
  filter:
    "drop-shadow(0 6px 10px color-mix(in srgb, var(--shadow-color) calc(22% * var(--shadow-strength)), transparent))",
};

/** One object: subscribes to its own item and lifted state, nothing else. */
const EditorObject = memo(function EditorObject({
  id,
  store,
}: {
  id: string;
  store: EditorStore;
}) {
  const [subscribe] = useState(
    () => (listener: () => void) => store.subscribeItem(id, listener),
  );
  const item = useSyncExternalStore(subscribe, () => store.item(id));
  const lifted = useSyncExternalStore(subscribe, () => store.isLifted(id));
  const editing = useSyncExternalStore(subscribe, () => store.isEditing(id));
  const element = useRef<SVGGElement | null>(null);
  editorRenderProbe.on?.(id);
  // A new object fades in once (never during a drag, never under reduced motion).
  useLayoutEffect(() => {
    if (!store.takeFresh(id)) return;
    const ms = fadeMs();
    if (ms > 0)
      element.current?.animate?.([{ opacity: 0 }, { opacity: 1 }], {
        duration: ms,
        easing: readMotion().ease,
      });
  }, [store, id]);
  if (!item) return null;
  return (
    <g
      ref={element}
      data-object={id}
      data-lifted={lifted || undefined}
      data-editing={editing || undefined}
      style={lifted ? LIFTED : undefined}
    >
      <EditorShape item={editing ? withoutText(item) : item} />
    </g>
  );
});

/** An item with its text taken out: drawn under the text field while it is typed. */
function withoutText(item: SceneItem): SceneItem {
  switch (item.kind) {
    case "sticky":
    case "text":
      return { ...item, text: "" };
    case "shape":
    case "connector":
      return { ...item, label: "" };
    case "frame":
      return { ...item, title: "" };
    default:
      return item;
  }
}

/** A handle's drawn size; on touch its hit area reaches 18 px past its 8 px inside: 44 px. */
const HANDLE_PX = 10;
const CURSORS: Record<ResizeHandle, string> = {
  n: "ns-resize",
  s: "ns-resize",
  e: "ew-resize",
  w: "ew-resize",
  ne: "nesw-resize",
  sw: "nesw-resize",
  nw: "nwse-resize",
  se: "nwse-resize",
};

/** A board box on the screen, `pad` px larger on every side, on whole pixels: lines stay sharp. */
function onScreen(box: Rect, t: ViewTransform, pad = 0): Rect {
  const x = Math.round(box.x * t.k + t.x - pad);
  const y = Math.round(box.y * t.k + t.y - pad);
  return {
    x,
    y,
    w: Math.round((box.x + box.w) * t.k + t.x + pad) - x,
    h: Math.round((box.y + box.h) * t.k + t.y + pad) - y,
  };
}

/** Screen px between an object's drawn edge and its hover outline. */
const HOVER_GAP = 3;
/** Screen px around a selection no handle resizes (a connector is as thin as its own line). */
const BOUND_GAP = 6;

function place(rect: Rect | null): CSSProperties {
  if (!rect) return { visibility: "hidden" };
  return {
    transform: `translate(${rect.x}px, ${rect.y}px)`,
    width: rect.w,
    height: rect.h,
  };
}

function handleAt(handle: ResizeHandle, r: Rect): Point {
  const at = (from: boolean, to: boolean, size: number) =>
    from ? 0 : to ? size : Math.round(size / 2);
  return {
    x: at(handle.includes("w"), handle.includes("e"), r.w),
    y: at(handle.includes("n"), handle.includes("s"), r.h),
  };
}

/**
 * The one selection overlay: hover outline, marquee, the selection box with its eight handles, and
 * lock badges. Every element stays mounted; a change moves or hides it by style,
 * so a selection never inserts anything into the board's DOM.
 */
const SelectionOverlay = memo(function SelectionOverlay({
  store,
}: {
  store: EditorStore;
}) {
  const o: OverlaySnapshot = useSyncExternalStore(
    store.subscribeOverlay,
    store.getOverlay,
  );
  editorRenderProbe.on?.("overlay");
  const t = o.camera;
  const box = o.selectionBounds
    ? onScreen(o.selectionBounds, t, o.resizable ? 0 : BOUND_GAP)
    : null;
  // Outside the object's own line (2 board units wide, half of it outside its box): drawn on that
  // line, the hover could not be told from it.
  const hover =
    o.hoverBounds && !o.transforming
      ? onScreen(o.hoverBounds, t, HOVER_GAP + t.k)
      : null;
  const marquee = o.marquee ? onScreen(o.marquee, t) : null;
  const draft = o.draft ? onScreen(o.draft, t) : null;
  const line = o.draftLine
    ? {
        from: {
          x: o.draftLine.from.x * t.k + t.x,
          y: o.draftLine.from.y * t.k + t.y,
        },
        to: {
          x: o.draftLine.to.x * t.k + t.x,
          y: o.draftLine.to.y * t.k + t.y,
        },
      }
    : null;
  // Carry-over b: no handles where a resize would change nothing; the outline stays.
  const handles = box && o.resizable;
  return (
    <div
      data-slot="whiteboard-overlay"
      aria-hidden="true"
      className="pointer-events-none absolute inset-0"
    >
      <div
        data-slot="whiteboard-hover"
        className="absolute top-0 left-0 rounded-sm border border-(--wb-selection)"
        style={place(hover)}
      />
      {o.marqueeBounds.map((b, i) => (
        <div
          key={i}
          data-slot="whiteboard-marquee-hit"
          className="absolute top-0 left-0 border border-(--wb-selection)/60"
          style={place(onScreen(b, t))}
        />
      ))}
      <div
        data-slot="whiteboard-marquee"
        className="absolute top-0 left-0 border border-(--wb-selection) bg-ring/10"
        style={place(marquee)}
      />
      <div
        data-slot="whiteboard-draft"
        className="absolute top-0 left-0 border border-dashed border-(--wb-selection)"
        style={place(draft)}
      />
      <svg
        data-slot="whiteboard-draft-line"
        className="absolute inset-0 size-full overflow-visible"
        style={line ? undefined : { visibility: "hidden" }}
      >
        {line && (
          <line
            x1={line.from.x}
            y1={line.from.y}
            x2={line.to.x}
            y2={line.to.y}
            stroke="var(--wb-selection)"
            strokeWidth={1.5}
          />
        )}
      </svg>
      <div
        data-slot="whiteboard-selection"
        data-count={o.selection.length}
        data-resizable={o.resizable || undefined}
        className="absolute top-0 left-0 border border-(--wb-selection)"
        style={place(box)}
      >
        {HANDLES.map((handle) => {
          const at = box ? handleAt(handle, box) : { x: 0, y: 0 };
          return (
            <div
              key={handle}
              data-handle={handle}
              title={EDITOR_LABELS.handle}
              className="pointer-events-auto absolute rounded-sm border border-(--wb-selection) bg-background before:absolute before:-inset-[18px] before:hidden before:content-[''] group-data-[touch=true]/board:before:block group-data-[typing=true]/board:hidden"
              style={{
                width: HANDLE_PX,
                height: HANDLE_PX,
                transform: `translate(${at.x - HANDLE_PX / 2 - 1}px, ${at.y - HANDLE_PX / 2 - 1}px)`,
                cursor: CURSORS[handle],
                visibility: handles ? undefined : "hidden",
              }}
            />
          );
        })}
      </div>
      {o.flash.map(({ id, box: b }) => {
        const r = onScreen(b, t);
        return (
          <div
            key={id}
            data-slot="whiteboard-lock-badge"
            className="absolute top-0 left-0 flex size-6 items-center justify-center rounded-full bg-surface-elevated text-foreground shadow-ring-sm"
            style={{
              transform: `translate(${r.x + r.w - 12}px, ${r.y - 12}px)`,
            }}
          >
            <Lock className="size-3.5" aria-hidden="true" />
          </div>
        );
      })}
    </div>
  );
});

/** The fill of what the editor says over the board: the zoom control's raised surface. */
const NOTE =
  "rounded-md bg-surface-elevated px-2 py-1 text-xs text-foreground shadow-ring-sm";

/**
 * How many units a multi-selection, or a marquee being drawn, holds. Always mounted: a selection
 * inserts nothing into the board's DOM. It reads the count alone, so a camera frame or a drag
 * renders nothing here.
 */
const SelectionCount = memo(function SelectionCount({
  store,
}: {
  store: EditorStore;
}) {
  const count = useSyncExternalStore(store.subscribeOverlay, () => {
    const o = store.getOverlay();
    const n = o.marquee ? o.marqueeUnits.length : o.selection.length;
    return n > 1 ? n : 0;
  });
  editorRenderProbe.on?.("count");
  return (
    <div
      data-slot="whiteboard-selection-count"
      aria-hidden="true"
      className={`${NOTE} font-medium whitespace-nowrap`}
      style={count ? undefined : { display: "none" }}
    >
      {EDITOR_LABELS.selected(count)}
    </div>
  );
});

/** The board's status line: refusals, locked items left, nothing to undo. */
function StatusLine({ store }: { store: EditorStore }) {
  const status = useSyncExternalStore(store.subscribeStatus, store.getStatus);
  useEffect(() => {
    if (!status) return;
    const timer = setTimeout(() => store.setStatus(""), 5000);
    return () => clearTimeout(timer);
  }, [status, store]);
  return (
    <p
      data-slot="whiteboard-status"
      role="status"
      aria-live="polite"
      className={`${NOTE} min-w-0 empty:hidden`}
    >
      {status}
    </p>
  );
}
