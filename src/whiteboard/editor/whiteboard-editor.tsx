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
 * controller's own commands. A page that can copy a link to a spot or take a comment on it adds
 * those entries (`useBoardPage`, DG-541); the read-only view's menu has only them. On a touch
 * screen the handles' hit areas grow to 44 px (`data-touch` on the canvas).
 *
 * Drops (DG-537): the canvas takes Atlas documents dragged from the Explorer. What a drop may be
 * is the payload list in `EditorCanvas` (`board-drop.ts`); the outline of what it would place is a
 * layer of its own (`drop-outline.tsx`), so a drag over the board renders nothing else.
 *
 * Image files (DG-536) come by a drop, a paste or the menu's "From file…", all through
 * `ImageUploads`, which ends when this editor goes; their tiles are a layer too
 * (`upload-tiles.tsx`).
 *
 * Focus ink: the canvas's focus frame, the selection and the text field's outline all draw with
 * `--wb-selection` (`BOARD_INK`), set on the canvas, never with the ring token alone.
 */
import { toast } from "@elabs-ai/components-ui";
import { Lock } from "lucide-react";
import { ValueCardView } from "./value-card";
import {
  memo,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type DragEvent,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from "react";
import { createPortal, flushSync } from "react-dom";
import { registerContextAction } from "../../interaction/context-actions";
import { isMacPlatform } from "../../shell/keymap";
import {
  PointContextMenu,
  type PointMenuHandle,
} from "../../interaction/context-menu-entries";
import type {
  BoardPlace,
  ContextTarget,
} from "../../interaction/context-targets";
import {
  HANDLES,
  topmostAt,
  type ResizeHandle,
} from "../../spec/whiteboard-geometry.mjs";
import { thingId } from "../../spec/whiteboard-ids.mjs";
import { placeOf, useBoardPage } from "../board-page";
import { BoardPlaces } from "../board-places";
import { visibleRect } from "../board-scope";
import { thingsOf } from "../returned-things";
import { labelBox } from "../board-text";
import { removalUses } from "../part-uses";
import { removeCommand } from "./editor-commands";
import type { Point, Rect } from "../../spec/whiteboard-source.mjs";
import { sceneOf, type SceneItem } from "../scene";
import { DotPaper } from "../../ground/dot-paper";
import {
  BOARD_MASK_UNIT,
  BOARD_REPAINT_MS,
  EMPTY_BOARD_AREA,
  paintGround,
} from "../../ground/ground-painter";
import { ASSET_ACCEPT } from "../../managed/document-assets";
import { motionMs, prefersReducedMotion, readMotion } from "../../motion";
import { WHITEBOARD_EMPTY_HINT, WHITEBOARD_LABELS } from "../labels";
import { sceneHaloRects } from "../scene-halo";
import { transformAttribute } from "../view-transform";
import { WalkthroughPlayer } from "../walkthrough-player";
import { BOARD_INK, WhiteboardView } from "../whiteboard-view";
import { EditorSnapGuides } from "./editor-snap-guides";
import { EditorRulers } from "./editor-rulers";
import {
  EditorSelectionTools,
  type SelectionPanel,
  inConnectedZone,
  screen as screenBox,
} from "./editor-selection-tools";
import { EditorProperties } from "./editor-properties";
import { RemoveUsedDialog, type RemovalQuestion } from "./part-uses-view";
import { ZoomControl, zoomPercent } from "../zoom-control";
import { glideMs } from "../board-style";
import {
  OutlineToggleSlot,
  WhiteboardOutline,
  useOutlineOpen,
  visibleCanvas,
} from "../whiteboard-outline";
import { createPressGuard } from "../tiles/board-press";
import { removableTiles } from "../tiles/removable-tile";
import { TileOverlay, type TileSpot } from "../tiles/tile-overlay";
import { useBoardTiles, useTilesVersion } from "../tiles/tiles-context";
import { useAssetBarSlot } from "../../shell/asset-bar-slot";
import { recallCamera, rememberCamera } from "../camera-memory";
import {
  EditorController,
  type BoardMenuCommand,
  type ValueCard,
  type BoardMenuTarget,
  type EditorHost,
  type PickerRequest,
} from "./editor-controller";
import { openBoardExportDialog } from "../export/board-export-dialog";
import { BOARD_MENU, EDITOR_LABELS, menuShortcut } from "./editor-labels";
import { EditorShape } from "./editor-shapes";
import { isCreationTool, isInkTool } from "./editor-tools";
import { InkBar } from "./editor-ink-controls";
import { InkMarkLayer, LiveInkLayer } from "../ink/ink-layers";
import {
  InkSession,
  readInkSettings,
  writeInkSettings,
  type PenSample,
} from "../ink/ink-session";
import { atlasPayload } from "./atlas-drop";
import {
  copyEnvelope,
  envelopeOf,
  writeClip,
  type ClipServer,
} from "./board-clip";
import { BoardPaste, type PasteRequest } from "./board-paste";
import type { BoardAssets } from "./board-assets";
import { createBoardDrop } from "./board-drop";
import type { BoardImages } from "./board-images";
import { NOTE, NOTES } from "./board-note";
import {
  ClipNoticeView,
  createClipNoticeBox,
  type ClipNoticeBox,
} from "./clip-notice";
import { DropOutline } from "./drop-outline";
import type { CellRef } from "./editor-layouts";
import { filePayload } from "./file-drop";
import { ImageLinkDialog } from "./image-link-dialog";
import { PasteDialog } from "./paste-dialog";
import { PENDING_BAR, PendingBar, PendingLayer } from "./pending-content";
import { ImageUploads, TOLD_MS } from "./image-uploads";
import {
  CELL_ADD,
  LayoutOverlay,
  RemoveLayoutDialog,
  trackOf,
} from "./layout-overlay";
import { SCENE_BUTTON, SceneButton } from "./scene-button";
import { TextField } from "./text-field";
import { ToolRow } from "./tool-row";
import { UPLOAD_ACTION, UploadTiles, UploadsWaiting } from "./upload-tiles";
import { StepOutline, WalkthroughPanel } from "./walkthrough-panel";
import {
  EditorStore,
  type OverlaySnapshot,
  type ToolSnapshot,
} from "./editor-store";
import { onScreen, place } from "./on-screen";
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
  /** DG-537: what is known about the Atlas assets on the board. */
  readonly assets?: BoardAssets;
  /** DG-536: stores image files with the board; without it the board takes none. */
  readonly images?: BoardImages;
  /** DG-542: the board's document ID, which a copy carries; absent for a board not stored. */
  readonly boardId?: string;
  /** DG-542: the server a paste of copied objects is checked with; without it they stay out. */
  readonly clips?: ClipServer;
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
  assets,
  images,
  boardId,
  clips,
  onReady,
}: WhiteboardEditorProps) {
  const tiles = useBoardTiles();
  const host = {
    onChange,
    retiredIds,
    cameraKey,
    assets,
    tiles,
    images,
    boardId,
    clips,
  };
  const latest = useRef(host);
  latest.current = host;
  const canvas = useRef<HTMLDivElement | null>(null);
  const menu = useRef<PointMenuHandle | null>(null);
  // A command that opens a text runs once the menu has closed and let go of focus.
  const pending = useRef<(() => void) | null>(null);
  const [picking, setPicking] = useState<PickerRequest | null>(null);
  const [valueCard, setValueCard] = useState<ValueCard | null>(null);
  const [selectionPanel, setSelectionPanel] = useState<SelectionPanel | null>(
    null,
  );
  const [layoutMenu, setLayoutMenu] = useState(false);
  const [cellMenu, setCellMenu] = useState<CellRef | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [usedRemoval, setUsedRemoval] = useState<RemovalQuestion | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const paster = useRef<BoardPaste | null>(null);
  /** The board point the files being chosen go to. */
  const filesAt = useRef<Point | null>(null);
  // Stable, so the memoised tool row never renders for a new text.
  const [focusCanvas] = useState(() => focusOf(canvas));
  /** The toast that offers a fitted stroke back. */
  const keepToast = useRef<string | number | null>(null);
  const endKeepToast = useCallback(() => {
    if (keepToast.current !== null) toast.dismiss(keepToast.current);
    keepToast.current = null;
  }, []);
  useEffect(() => endKeepToast, [endKeepToast]);
  const [controller] = useState(() => {
    const host: EditorHost = {
      strokeFitted: (kind) => {
        keepToast.current = toast(EDITOR_LABELS.ink.fitted[kind], {
          duration: 5000,
          action: {
            label: EDITOR_LABELS.ink.keep,
            onClick: () => {
              made.keepStroke();
              focusCanvas();
            },
          },
        });
      },
      strokeSettled: endKeepToast,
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
      tidyMotion: tidyTiming,
      openTidy: (selection) => setSelectionPanel({ kind: "tidy", selection }),
      openValueCard: setValueCard,
      openLineStyle: (selection) =>
        setSelectionPanel({ kind: "style", selection }),
      frame:
        typeof requestAnimationFrame === "function"
          ? (callback) => requestAnimationFrame(callback)
          : undefined,
      openMenu: (screen, point) => openMenu(screen, point),
      openLayoutMenu: () => setLayoutMenu(true),
      openCellMenu: setCellMenu,
      askRemoveLayout: setRemoving,
      beforeRemoval: (parts, remove) => {
        const uses = latestPage.current?.uses;
        if (!uses) return remove();
        removalUses(uses, parts).then(
          (found) =>
            found ? setUsedRemoval({ uses: found, remove }) : remove(),
          () => undefined,
        );
      },
      openPicker: setPicking,
      get assets() {
        return latest.current.assets;
      },
      get tiles() {
        return latest.current.tiles;
      },
      get chooseImages() {
        return latest.current.images
          ? (at: Point | null) => {
              filesAt.current = at;
              fileInput.current?.click();
            }
          : undefined;
      },
      get askImageLink() {
        return latest.current.images?.fromLink
          ? (at: Point | null) => setLinking({ at })
          : undefined;
      },
      paste: (request) => void paster.current?.read(request),
      get exportSelection() {
        const boardId = latest.current.boardId;
        return boardId
          ? // The chosen menu row is gone when the dialog closes: focus goes back to the canvas.
            (ids: readonly string[]) =>
              openBoardExportDialog(boardId, ids, canvas.current)
          : undefined;
      },
      copy: (ids) => {
        const envelope = envelopeOf(
          made.store.text,
          ids,
          latest.current.boardId ?? null,
        );
        if (!envelope) return;
        void copyEnvelope(envelope).then((copied) =>
          made.store.setStatus(
            copied
              ? EDITOR_LABELS.copied(envelope.clip.objects.length)
              : EDITOR_LABELS.copyFailed,
            TOLD_MS,
          ),
        );
      },
    };
    const made = new EditorController(
      new EditorStore(),
      host,
      new InkSession(readInkSettings(), writeInkSettings),
    );
    made.load(text);
    return made;
  });
  const [uploads] = useState(
    () => new ImageUploads(controller, () => latest.current.images),
  );
  /** The open "Add image from link" dialog, and where its image goes. */
  const [linking, setLinking] = useState<{ at: Point | null } | null>(null);
  const [pasting, setPasting] = useState<PasteRequest | null>(null);
  const [notices] = useState(createClipNoticeBox);
  const [paste] = useState(
    () =>
      new BoardPaste(
        controller,
        uploads,
        setPasting,
        undefined,
        () => latest.current.clips,
        notices.set,
      ),
  );
  /** DG-539: the walkthrough plays over the editor. */
  const [previewing, setPreviewing] = useState(false);
  const startPreview = useCallback(() => setPreviewing(true), []);
  const endPreview = useCallback(() => {
    // The pane takes focus again before its button gets it back.
    flushSync(() => setPreviewing(false));
    const button = document.querySelector<HTMLElement>(
      '[data-slot="whiteboard-walkthrough-preview"]',
    );
    if (button) button.focus();
    else focusCanvas();
  }, [focusCanvas]);
  useEffect(() => {
    paster.current = paste;
    if (previewing) return;
    paste.open();
    return () => paste.close();
  }, [paste, previewing]);
  // Another board, or none: what is still on its way to this one stops.
  useEffect(() => {
    uploads.open();
    const release = images?.guard?.(uploads);
    return () => {
      release?.();
      uploads.close();
    };
  }, [uploads, images]);
  /** Opens the board's menu at `screen` over board `point`, or (both null) at the selection. */
  function openMenu(screen: Point | null, point: Point | null): void {
    const element = canvas.current;
    // A preview waits for its answer; the menu's commands would not act under it.
    if (!element || !menu.current || controller.pending.get()) return;
    const target = controller.menuTargetAt(point);
    const at = screen ?? controller.menuAnchor(target);
    const visible = visibleCanvas(element);
    const rect = element.getBoundingClientRect();
    menu.current.openAt(
      boardTarget(
        controller,
        target,
        (run) => {
          pending.current = run;
        },
        placeOf(
          latestPage.current,
          controller.store.board,
          target,
          visibleRect(
            controller.store.getCamera(),
            visible.width,
            visible.height,
          ),
        ),
      ),
      rect.left + at.x,
      rect.top + at.y,
    );
  }
  const page = useBoardPage();
  const latestPage = useRef(page);
  latestPage.current = page;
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
  // The text cannot be read: the view says so, and a dropped file is answered (DG-536) instead of
  // being opened by the browser in the app's place.
  if (!controller.store.board)
    return (
      <div
        data-slot="whiteboard-editor-unreadable"
        className="relative size-full min-h-0"
        onDragOver={(event) => {
          if (uploads.enabled && event.dataTransfer.types.includes("Files"))
            event.preventDefault();
        }}
        onDrop={(event) => {
          if (!uploads.enabled || event.dataTransfer.files.length === 0) return;
          event.preventDefault();
          void uploads.add(Array.from(event.dataTransfer.files), null);
        }}
      >
        <WhiteboardView state={{ status: "ready", text }} />
        <div className={NOTES}>
          <StatusLine store={controller.store} />
        </div>
      </div>
    );
  return (
    <div className="relative size-full min-h-0">
      <div
        data-slot="whiteboard-editor-pane"
        className="relative flex size-full min-h-0 flex-row"
        inert={previewing}
      >
        {toolSlot && !previewing
          ? createPortal(
              <ToolRow
                controller={controller}
                focusCanvas={focusCanvas}
                layoutMenu={layoutMenu}
                setLayoutMenu={setLayoutMenu}
              />,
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
            selectionPanel={selectionPanel}
            setSelectionPanel={setSelectionPanel}
            cellMenu={cellMenu}
            setCellMenu={setCellMenu}
            valueCard={valueCard}
            setValueCard={setValueCard}
            uploads={uploads}
            paste={paste}
            notices={notices}
            boardId={boardId}
          />
          <EditorPlaces controller={controller} canvas={canvas} />
        </div>
        <input
          ref={fileInput}
          type="file"
          multiple
          hidden
          accept={ASSET_ACCEPT}
          data-slot="whiteboard-image-files"
          onChange={({ target }) => {
            const files = Array.from(target.files ?? []);
            // The same file can be chosen again.
            target.value = "";
            void uploads.add(files, filesAt.current, true);
          }}
        />
        <EditorOutline
          controller={controller}
          boardKey={cameraKey}
          focusCanvas={focusCanvas}
          onPreview={startPreview}
        />
        <EditorZoom controller={controller} focusCanvas={focusCanvas} />
        {previewing ? null : <OutlineToggleSlot />}
        <PointContextMenu
          handle={menu}
          slot="whiteboard-context-menu"
          headerSlot="whiteboard-context-header"
          onCloseAutoFocus={onMenu.closed}
        />
        {picking ? (
          <AssetPicker
            controller={controller}
            request={picking}
            onClose={() => setPicking(null)}
            focusCanvas={focusCanvas}
          />
        ) : null}
        <RemoveLayoutDialog
          controller={controller}
          id={removing}
          onClose={() => setRemoving(null)}
          focusCanvas={focusCanvas}
        />
        <RemoveUsedDialog
          question={usedRemoval}
          onClose={() => setUsedRemoval(null)}
          focusCanvas={focusCanvas}
        />
        <PasteDialog
          paste={paste}
          request={pasting}
          onClose={() => setPasting(null)}
          focusCanvas={focusCanvas}
        />
        {linking ? (
          <ImageLinkDialog
            uploads={uploads}
            at={linking.at}
            onClose={() => setLinking(null)}
            focusCanvas={focusCanvas}
          />
        ) : null}
      </div>
      {previewing ? (
        <WalkthroughPreview
          controller={controller}
          text={text}
          onEnd={endPreview}
        />
      ) : null}
    </div>
  );
}

/**
 * DG-539: "Preview walkthrough" plays the steps over the editor exactly as the reader plays them,
 * from the chosen step on. Nothing under it can be reached until it ends.
 */
function WalkthroughPreview({
  controller,
  text,
  onEnd,
}: {
  controller: EditorController;
  text: string;
  onEnd: () => void;
}) {
  const [player] = useState(() => {
    const ids = (controller.store.getBoard()?.steps ?? []).map(({ id }) => id);
    const made = new WalkthroughPlayer(ids);
    if (!made.show(controller.walk.state.get().selected ?? "")) made.goTo(0);
    return made;
  });
  return (
    <div
      data-slot="whiteboard-preview"
      className="absolute inset-0 z-20 bg-canvas"
    >
      <WhiteboardView
        state={{ status: "ready", text }}
        stage={{ player, onEnd }}
      />
    </div>
  );
}

/** DG-541: the linked spot and the comments over the canvas; they read the board and the camera. */
const EditorPlaces = memo(function EditorPlaces({
  controller,
  canvas,
}: {
  controller: EditorController;
  canvas: { current: HTMLDivElement | null };
}) {
  const { store } = controller;
  const board = useSyncExternalStore(store.subscribeBoard, store.getBoard);
  const camera = useSyncExternalStore(store.subscribeCamera, store.getCamera);
  return (
    <BoardPlaces
      board={board}
      camera={camera}
      canvas={canvas}
      moveTo={(target) => controller.glideTo(target)}
      reveal={(rect) => controller.showRect(rect)}
      pick={() => ({
        ids: store.getSelection(),
        point: controller.viewCentre(),
      })}
      commentKey={false}
    />
  );
});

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
  onPreview,
}: {
  controller: EditorController;
  boardKey?: string;
  focusCanvas: () => void;
  onPreview: () => void;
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
  const [walkthrough, setWalkthrough] = useState(false);
  useEffect(() => {
    controller.walk.setOpen(open && walkthrough);
    // Done, and leaving the page, keep what was typed.
    return () => controller.walk.setOpen(false);
  }, [controller, open, walkthrough]);
  editorRenderProbe.on?.("outline");
  return (
    <WhiteboardOutline
      board={board}
      selection={selection}
      boardKey={boardKey}
      onPick={onPick}
      onToggle={onToggle}
      onLeave={focusCanvas}
      properties={
        <EditorProperties
          controller={controller}
          boardStyle={selection.length === 0 ? board?.style : undefined}
          guides={board?.guides}
          focusCanvas={focusCanvas}
          selected={
            selection.length === 1
              ? board?.objects.find(({ id }) => id === selection[0])
              : undefined
          }
        />
      }
      walkthrough={{
        open: walkthrough,
        onOpen: setWalkthrough,
        body: (showCanvas) =>
          board ? (
            <WalkthroughPanel
              controller={controller}
              board={board}
              focusCanvas={focusCanvas}
              showCanvas={showCanvas}
              onPreview={onPreview}
            />
          ) : null,
      }}
    />
  );
});

/**
 * DG-537: the asset picker while it is open, outside the canvas so that none of its events reach
 * the board. The picked asset goes to the place it was asked for; a story's scene to its tile.
 * A scene's dialog closes when the story can no longer be read or is gone: it names its scenes.
 */
function AssetPicker({
  controller,
  request,
  onClose,
  focusCanvas,
}: {
  controller: EditorController;
  request: PickerRequest;
  onClose: () => void;
  focusCanvas: () => void;
}) {
  const { assets } = controller;
  useTilesVersion(request.kind === "scene");
  const ended =
    request.kind === "scene" && !controller.canChooseScene(request.id);
  useEffect(() => {
    if (!ended) return;
    onClose();
    // The button that opened the dialog went with the access.
    focusCanvas();
    // `onClose` is new in every render and does the same each time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ended, focusCanvas]);
  const story =
    request.kind === "scene" ? controller.placementOf(request.id) : null;
  if (!assets?.Picker || ended) return null;
  return (
    <Suspense fallback={null}>
      <assets.Picker
        selfId={assets.selfId}
        {...(story
          ? { story: { assetId: story.asset, scene: story.part ?? null } }
          : {})}
        onSelect={({ assetId, kind }) => {
          if (kind === "image") assets.prepareAspect(assetId);
        }}
        onPick={(asset) => {
          if (request.kind === "scene")
            controller.setScene(request.id, asset.part ?? null);
          else controller.placeAsset({ ...asset, at: request.at, free: true });
        }}
        onClose={onClose}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          focusCanvas();
        }}
      />
    </Suspense>
  );
}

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
  const touch = useSyncExternalStore(
    store.subscribeTool,
    () => store.getTool().touch,
  );
  const snapping = useSyncExternalStore(
    store.subscribeTool,
    () => store.getTool().snapping,
  );
  return (
    <ZoomControl
      percent={percent}
      onFit={() => controller.zoomToFit()}
      onZoom={(factor) => controller.zoomBy(factor)}
      focusBoard={focusCanvas}
      snap={
        touch
          ? {
              label: EDITOR_LABELS.snap,
              enabled: snapping,
              toggle: () =>
                store.setTool({ snapping: !store.getTool().snapping }),
            }
          : undefined
      }
      keys={{
        fit: menuShortcut(["Mod", "0"]),
        out: menuShortcut(["Mod", "-"]),
        in: menuShortcut(["Mod", "+"]),
        actual: menuShortcut(["Mod", "1"]),
      }}
    />
  );
});

/** Commands that open a text field, a dialog or another page: they run after the menu has closed. */
const OPENS_LATER = new Set<BoardMenuCommand>([
  "edit-text",
  "use-as-value",
  "add-sticky",
  "add-text",
  "add-frame",
  "add-asset",
  "add-image",
  "add-image-link",
  // The canvas has the focus again before a dialog takes it.
  "paste",
  "paste-stickies",
  "choose-scene",
  "open-asset",
  "tidy",
  "line-style",
]);

/** The context menu's target for a board target the controller resolved. */
function boardTarget(
  controller: EditorController,
  target: BoardMenuTarget,
  later: (run: () => void) => void,
  place: BoardPlace | undefined,
): ContextTarget {
  return {
    kind: target.kind,
    label: controller.menuLabel(target),
    board: {
      place,
      applies: (command) =>
        controller.menuApplies(command as BoardMenuCommand, target),
      run: (command) => {
        const run = () =>
          void controller.menuRun(command as BoardMenuCommand, target);
        if (OPENS_LATER.has(command as BoardMenuCommand)) later(run);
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
    submenu: entry.submenu,
    board: true,
    when: (target) => target.board?.applies(entry.command) ?? false,
    run: (target) => target.board?.run(entry.command),
  });

/** A new object's fade (`--duration-fast`); 0 under reduced motion, which skips it. */
export function fadeMs(): number {
  return prefersReducedMotion() ? 0 : readMotion().fast;
}

function tidyTiming(): ReturnType<NonNullable<EditorHost["tidyMotion"]>> {
  const duration = motionMs("base");
  if (
    !duration ||
    typeof KeyframeEffect === "undefined" ||
    typeof Animation === "undefined"
  )
    return null;
  // Sample the theme's easing without creating a DOM animation for every moving object.
  const effect = new KeyframeEffect(null, [], {
    duration,
    easing: readMotion().ease,
    fill: "both",
  });
  const clock = new Animation(effect);
  return {
    duration,
    ease(progress) {
      clock.currentTime = progress * duration;
      return effect.getComputedTiming().progress ?? progress;
    },
  };
}

const focusOf = (canvas: { current: HTMLDivElement | null }) => () =>
  canvas.current?.focus({ preventScroll: true });

/**
 * The cursor of a tool: crosshair to create and to pick (a walkthrough step's target), grab
 * (grabbing while panning) for the hand.
 */
export function cursorOf(tool: ToolSnapshot, picking = false): string {
  if (tool.panning) return "grabbing";
  if (tool.tool === "hand" || tool.spaceHand) return "grab";
  return picking || isCreationTool(tool.tool) || isInkTool(tool.tool)
    ? "crosshair"
    : "";
}

/** Inside the text field and on a button over the board, pointer and key events are their own. */
const inField = (target: EventTarget | null) =>
  !!(target as Element | null)?.closest?.(
    `[data-slot="whiteboard-text-field"], [data-slot="whiteboard-precision-control"], [data-slot="whiteboard-ink-bar"], [data-slot="${PENDING_BAR}"], [data-slot="${SCENE_BUTTON}"], [data-slot="${UPLOAD_ACTION}"], [data-slot="${CELL_ADD}"], [data-slot="whiteboard-clip-notice"]`,
  );

/** On a button of a placed asset's tile. */
const onTile = (target: EventTarget | null) =>
  !!(target as Element | null)?.closest?.(
    '[data-slot="whiteboard-tile-actions"]',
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
  selectionPanel,
  setSelectionPanel,
  cellMenu,
  setCellMenu,
  valueCard,
  setValueCard,
  uploads,
  paste,
  notices,
  boardId,
}: {
  controller: EditorController;
  title?: string;
  cameraKey?: string;
  canvas: { current: HTMLDivElement | null };
  /** Opens the board's menu at a canvas point over a board point; nulls: at the selection. */
  openMenu: (screen: Point | null, point: Point | null) => void;
  selectionPanel: SelectionPanel | null;
  setSelectionPanel: (panel: SelectionPanel | null) => void;
  /** The empty cell whose menu is open. */
  cellMenu: CellRef | null;
  setCellMenu: (cell: CellRef | null) => void;
  valueCard: ValueCard | null;
  setValueCard: (card: ValueCard | null) => void;
  uploads: ImageUploads;
  paste: BoardPaste;
  notices: ClipNoticeBox;
  boardId?: string;
}) {
  const { store } = controller;
  const host = canvas;
  /** Where the pointer was last on the canvas, in its pixels: a paste goes there. */
  const pointer = useRef<Point | null>(null);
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
      element.style.cursor = cursorOf(tool, controller.walk.picking);
      element.dataset.tool = tool.tool;
      if (tool.touch) element.dataset.touch = "true";
      else delete element.dataset.touch;
    };
    cursor();
    const offTool = store.subscribeTool(cursor);
    const offPicking = controller.walk.state.subscribe(cursor);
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
      offPicking();
      offEditing();
      painter?.dispose();
    };
  }, [store, host, controller]);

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

  // DG-537: what may be dropped on the board, asked in this order. Created once.
  const [drops] = useState(() =>
    createBoardDrop({
      payloads: [
        atlasPayload({
          assets: () => controller.assets,
          place: (items, at) => controller.placeAssets(items, at),
        }),
        filePayload({
          enabled: () => uploads.enabled,
          place: (files, at) => void uploads.add(files, at),
        }),
      ],
      toBoard: (clientX, clientY) =>
        controller.toBoard(local(host.current!, clientX, clientY)),
      show: (preview, point) => {
        store.setDrop(preview);
        // DG-538: one document or image dropped over an empty cell fills it.
        const one =
          preview?.kind === "pane" ||
          (preview?.kind === "tiles" && preview.tiles.length === 1);
        store.setCellTarget(
          one && point ? controller.emptyCellAt(point) : null,
        );
      },
      // The drag began elsewhere and left the focus there: the new tiles take the board's keys.
      dropped: focusCanvas,
    }),
  );
  useEffect(() => {
    window.addEventListener("dragend", drops.end);
    return () => {
      window.removeEventListener("dragend", drops.end);
      drops.end();
    };
  }, [drops]);
  const [pointed] = useState(createPointed);
  const [connectedPointed] = useState(createPointed);

  /** Where a paste goes: to the pointer while it is over the board, else (null) to the centre. */
  const [pastePoint] = useState(() => (): Point | null => {
    const at = pointer.current;
    if (!host.current || !at) return null;
    const { width, height } = visibleCanvas(host.current);
    const seen = at.x >= 0 && at.y >= 0 && at.x <= width && at.y <= height;
    return seen ? controller.toBoard(at) : null;
  });
  const [stickyKey] = useState(() =>
    createStickyKey(
      () => void paste.read({ at: pastePoint(), stickies: true, keyed: true }),
    ),
  );

  // DG-536: a paste of image files or text while the board has the focus. Browsers aim the event at
  // the selection or the body, not at a focused element without text, so the document listens.
  // DG-537: Atlas links become placements; nothing does once this editor is gone.
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const element = host.current;
      const active = document.activeElement;
      if (
        !element ||
        event.defaultPrevented ||
        !element.contains(active) ||
        active?.matches("input, textarea, [contenteditable]")
      )
        return;
      const stickies = stickyKey.take();
      const request = { at: pastePoint(), stickies };
      if (paste.give(event.clipboardData, request)) event.preventDefault();
      else if (stickies) paste.nothing();
    };
    document.addEventListener("paste", onPaste);
    return () => {
      stickyKey.take();
      document.removeEventListener("paste", onPaste);
    };
  }, [paste, stickyKey, pastePoint, host]);

  // DG-542: Mod+C with objects selected puts them on the clipboard, for this board or another.
  const latestBoard = useRef(boardId);
  latestBoard.current = boardId;
  useEffect(() => {
    const onCopy = (event: ClipboardEvent) => {
      const element = host.current;
      const active = document.activeElement;
      if (
        !element ||
        !event.clipboardData ||
        event.defaultPrevented ||
        !element.contains(active) ||
        active?.matches("input, textarea, [contenteditable]") ||
        store.getEditing()
      )
        return;
      const envelope = envelopeOf(
        store.text,
        store.getSelection(),
        latestBoard.current ?? null,
      );
      if (!envelope) return;
      writeClip(event.clipboardData, envelope);
      event.preventDefault();
      store.setStatus(
        EDITOR_LABELS.copied(envelope.clip.objects.length),
        TOLD_MS,
      );
    };
    document.addEventListener("copy", onCopy);
    return () => document.removeEventListener("copy", onCopy);
  }, [store, host]);

  // Created once: the canvas's props never change per tool or per gesture.
  const [handlers] = useState(() => {
    const input = (event: PointerEvent<HTMLDivElement>) => {
      const screen = local(event.currentTarget, event.clientX, event.clientY);
      pointer.current = screen;
      const target = event.target as Element | null;
      const handle = (target?.closest?.("[data-handle]") as HTMLElement | null)
        ?.dataset.handle;
      const track = (target?.closest?.("[data-track]") as HTMLElement | null)
        ?.dataset.track;
      return {
        point: controller.toBoard(screen),
        screen,
        button: event.button,
        shift: event.shiftKey,
        mod: event.metaKey || event.ctrlKey,
        alt: event.altKey,
        snap: store.getTool().snapping,
        handle: isHandle(handle) ? handle : null,
        track: trackOf(track),
        pointerType: event.pointerType,
        pointerId: event.pointerId,
        // A mouse and a finger report a constant; only a pen's pressure is drawn.
        ...(event.pointerType === "pen" && { pressure: event.pressure }),
      };
    };
    /** Every position the browser took since the last event, and those it expects next. */
    const inkSamples = (event: PointerEvent<HTMLDivElement>) => {
      const rect = event.currentTarget.getBoundingClientRect();
      const { nativeEvent: native } = event;
      const read = (moves: readonly globalThis.PointerEvent[]): PenSample[] =>
        moves.map((move) => {
          const screen = {
            x: move.clientX - rect.left,
            y: move.clientY - rect.top,
          };
          return {
            point: controller.toBoard(screen),
            screen,
            ...(event.pointerType === "pen" && { pressure: move.pressure }),
          };
        });
      const taken = native.getCoalescedEvents?.() ?? [];
      return {
        samples: read(taken.length > 0 ? taken : [native]),
        predicted: read(native.getPredictedEvents?.() ?? []),
      };
    };
    const which = (event: PointerEvent<HTMLDivElement>) => ({
      pointerType: event.pointerType,
      pointerId: event.pointerId,
    });
    /** When a finger last touched: the browser's own long-press `contextmenu` is then ignored. */
    let touchedAt = -Infinity;
    /** Whether the last two presses were a field's or a button's. A button that goes away when
     *  pressed ("Try again", "Remove") leaves the second press of a double click to the canvas. */
    let pressed: readonly [boolean, boolean] = [false, false];
    const guard = createPressGuard();
    const keyInput = (event: KeyboardEvent<HTMLDivElement>) => ({
      key: event.key,
      code: event.code,
      shift: event.shiftKey,
      mod: event.metaKey || event.ctrlKey,
      alt: event.altKey,
    });
    // React portals keep the canvas in the event path, even when the press is in a dialog.
    const onCanvas = (event: {
      currentTarget: HTMLDivElement;
      target: EventTarget;
    }) => event.currentTarget.contains(event.target as Node);
    return {
      // On the way down: a tile's buttons keep their presses from the canvas.
      ...guard,
      onPointerDownCapture: (event: PointerEvent<HTMLDivElement>) => {
        // The guard sees a press in a popover too: it also sees that press's release and click.
        guard.onPointerDownCapture(event);
        if (!onCanvas(event)) return;
        pressed = [pressed[1], inField(event.target) || onTile(event.target)];
      },
      onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
        if (!onCanvas(event)) return;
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
        if (document.activeElement?.matches("[data-geometry-field]"))
          focusCanvas();
        event.currentTarget.setPointerCapture?.(event.pointerId);
        controller.pointerDown(input(event));
      },
      onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
        if (!onCanvas(event)) return;
        if (inField(event.target) && !controller.busy) {
          controller.ink.mark.set(null);
          return;
        }
        const at = input(event);
        if (controller.inking) {
          controller.pointerMove({ ...at, ...inkSamples(event) });
          return;
        }
        controller.pointerMove(at);
        const hover =
          event.pointerType === "touch" || controller.busy
            ? null
            : objectAt(store, at.point);
        pointed.set(hover);
        const selected = store.getSelection();
        const id = selected.length === 1 ? selected[0] : null;
        if (id && hover === id) {
          connectedPointed.set(id);
          return;
        }
        const shape =
          id && connectedPointed.get() === id && !controller.busy
            ? store.board?.objects.find((object) => object.id === id)
            : null;
        const connected =
          shape?.type === "shape" &&
          inConnectedZone(
            screenBox(shape.box, store.getCamera()),
            at.screen.x,
            at.screen.y,
            store.getTool().touch,
          );
        connectedPointed.set(connected ? shape.id : null);
      },
      onPointerUp: (event: PointerEvent<HTMLDivElement>) => {
        if (!onCanvas(event)) return;
        event.currentTarget.releasePointerCapture?.(event.pointerId);
        controller.pointerUp(which(event));
      },
      onContextMenu: (event: MouseEvent<HTMLDivElement>) => {
        if (!onCanvas(event)) return;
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
        if (!onCanvas(event)) return;
        if (inField(event.target) || pressed[0] || event.button !== 0) return;
        const screen = local(event.currentTarget, event.clientX, event.clientY);
        controller.doubleClick(controller.toBoard(screen));
      },
      onPointerCancel: (event: PointerEvent<HTMLDivElement>) => {
        if (!onCanvas(event)) return;
        controller.pointerCancel(which(event));
        pointed.set(null);
        connectedPointed.set(null);
      },
      onPointerLeave: (event: PointerEvent<HTMLDivElement>) => {
        if (event.pointerType === "pen") controller.penLeave();
        if (!controller.busy) {
          store.setHover(null);
          controller.ink.mark.set(null);
        }
        pointed.set(null);
        connectedPointed.set(null);
      },
      onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => {
        if (!onCanvas(event)) return;
        if (event.key === "Alt" && controller.setSnapBypass(true))
          event.preventDefault();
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
        if (
          event.key.toLowerCase() === "v" &&
          event.shiftKey &&
          !event.altKey &&
          (event.metaKey || event.ctrlKey)
        ) {
          // Paste as stickies: the browser's paste follows this key, except in Safari.
          if (!event.repeat) stickyKey.press();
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
        if (
          event.key === "Tab" &&
          !event.shiftKey &&
          !event.metaKey &&
          !event.ctrlKey &&
          !event.altKey
        ) {
          // DG-537: the selected story's own button comes before the next object.
          // DG-536: with nothing selected, a failed image's buttons come before the first one.
          // DG-538: from an empty cell, the plus that fills it.
          // DG-536: what waits for its place comes before all of them.
          const slot = controller.pending.get()
            ? PENDING_BAR
            : store.getCell()
              ? CELL_ADD
              : store.getSelection().length > 0
                ? SCENE_BUTTON
                : UPLOAD_ACTION;
          const button = event.currentTarget.querySelector<HTMLElement>(
            `[data-slot="${slot}"]${slot === PENDING_BAR ? " button" : ""}`,
          );
          if (button) {
            event.preventDefault();
            button.focus();
            return;
          }
        }
        if (controller.onKey(keyInput(event))) event.preventDefault();
      },
      onDragEnter: (event: DragEvent<HTMLDivElement>) => drops.over(event),
      onDragOver: (event: DragEvent<HTMLDivElement>) => drops.over(event),
      onDragLeave: (event: DragEvent<HTMLDivElement>) =>
        drops.leave(
          event.currentTarget.contains(event.relatedTarget as Node | null),
        ),
      onDrop: (event: DragEvent<HTMLDivElement>) => drops.drop(event),
      onKeyUp: (event: KeyboardEvent<HTMLDivElement>) => {
        if (!onCanvas(event)) return;
        if (event.key === "Alt" && controller.setSnapBypass(false))
          event.preventDefault();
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
          <LiveInkLayer ink={controller.ink} />
          <PendingLayer controller={controller} />
        </g>
        <InkMarkLayer ink={controller.ink} />
      </svg>
      <UploadTiles
        uploads={uploads}
        controller={controller}
        focusCanvas={focusCanvas}
      />
      <EditorRulers
        controller={controller}
        canvas={host}
        focusCanvas={focusCanvas}
      />
      <LayoutOverlay
        controller={controller}
        open={cellMenu}
        setOpen={setCellMenu}
        focusCanvas={focusCanvas}
      />
      <StepOutline controller={controller} />
      <SelectionOverlay store={store} />
      <EditorSelectionTools
        controller={controller}
        canvas={host}
        over={connectedPointed}
        panel={selectionPanel}
        setPanel={setSelectionPanel}
        focusCanvas={focusCanvas}
      />

      {valueCard && (
        <ValueCardView
          controller={controller}
          card={valueCard}
          close={() => setValueCard(null)}
          focusCanvas={focusCanvas}
        />
      )}
      <EditorTiles controller={controller} pointed={pointed} />
      <InkBar controller={controller} focusCanvas={focusCanvas} />
      <PendingBar controller={controller} focusCanvas={focusCanvas} />
      <TextField controller={controller} focusCanvas={focusCanvas} />
      <SceneButton controller={controller} focusCanvas={focusCanvas} />
      <DropOutline store={store} />
      {/* What is selected, then what just happened; right of the ruler. */}
      <div className={`${NOTES} ml-6`}>
        <ClipNoticeView box={notices} focusCanvas={focusCanvas} />
        <InkOffer ink={controller.ink} />
        <SelectionCount store={store} />
        <UploadsWaiting uploads={uploads} className={NOTE} />
        <StatusLine store={store} />
      </div>
    </div>
  );
});

const NO_TILES: readonly TileSpot[] = [];

/**
 * Mod+Shift+V. Chrome and Firefox follow it with a paste event, which `take` turns into a paste as
 * stickies; Safari sends none on a canvas, so after a moment `read` asks for the clipboard.
 */
function createStickyKey(read: () => void) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const take = (): boolean => {
    if (timer === null) return false;
    clearTimeout(timer);
    timer = null;
    return true;
  };
  return {
    take,
    press() {
      take();
      timer = setTimeout(() => {
        timer = null;
        read();
      }, 150);
    },
  };
}

/** The topmost object at a point, a group's member as itself. */
const objectAt = (store: EditorStore, point: Point): string | null => {
  const board = store.getBoard();
  return board ? topmostAt(board, point, { labelBox }) : null;
};

/** The object the mouse or pen points at; the editor's own hover names its group instead. */
function createPointed() {
  let id: string | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => id,
    set(next: string | null) {
      if (next === id) return;
      id = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/** DG-537: the buttons of the board's tiles, gone while a gesture moves or resizes something. */
function EditorTiles({
  controller,
  pointed,
}: {
  controller: EditorController;
  pointed: ReturnType<typeof createPointed>;
}) {
  const { store } = controller;
  const board = useSyncExternalStore(store.subscribeBoard, store.getBoard);
  const moving = useSyncExternalStore(
    store.subscribeOverlay,
    () => store.getOverlay().transforming,
  );
  const selection = useSyncExternalStore(
    store.subscribeOverlay,
    () => store.getOverlay().selection,
  );
  const selected = selection.length === 1 ? selection[0]! : null;
  const selecting = useSyncExternalStore(
    store.subscribeTool,
    () => store.getTool().tool === "select",
  );
  const spots = useMemo(
    () =>
      board
        ? sceneOf(board).items.filter((item) => item.kind === "placeholder")
        : NO_TILES,
    [board],
  );
  // A tile under the pointer, or else the selected one.
  const over = useSyncExternalStore(pointed.subscribe, () => {
    const id = pointed.get();
    return selecting && spots.some((spot) => spot.id === id) ? id : null;
  });
  const removable = useMemo(() => removableTiles(board), [board]);
  // The selection stays as it is: a refused removal must not leave a group's member selected.
  const onRemove = useCallback(
    (id: string) => {
      controller.run(EDITOR_LABELS.remove(1), removeCommand(store.text, [id]));
    },
    [controller, store],
  );
  return useBoardTiles() ? (
    <TileOverlay
      tiles={moving ? NO_TILES : spots}
      active={over ?? selected}
      selected={selection}
      onRemove={onRemove}
      removable={removable}
    />
  ) : null;
}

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

/** The eraser touched it: it goes when the eraser is let go. */
const ERASING: CSSProperties = { opacity: 0.4 };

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
  const erasing = useSyncExternalStore(subscribe, () => store.isErasing(id));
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
      data-erasing={erasing || undefined}
      style={lifted ? LIFTED : erasing ? ERASING : undefined}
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

/** Screen px between an object's drawn edge and its hover outline. */
const HOVER_GAP = 3;
/** Screen px around a selection no handle resizes (a connector is as thin as its own line). */
const BOUND_GAP = 6;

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
      <EditorSnapGuides
        guides={o.snapGuides}
        camera={t}
        selection={o.selectionBounds}
      />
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
              className="pointer-events-auto absolute z-[3] rounded-sm border border-(--wb-selection) bg-background before:absolute before:-inset-[18px] before:hidden before:content-[''] group-data-[touch=true]/board:before:block group-data-[typing=true]/board:hidden"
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

/** What letting go now would make of the stroke (DG-535). */
function InkOffer({ ink }: { ink: InkSession }) {
  const offer = useSyncExternalStore(ink.offer.subscribe, ink.offer.get);
  return (
    <p
      data-slot="whiteboard-ink-chip"
      role="status"
      className={`${NOTE} whitespace-nowrap empty:hidden`}
    >
      {offer && EDITOR_LABELS.ink.offer[offer.kind]}
    </p>
  );
}

/** The board's status line: refusals, locked items left, nothing to undo. */
function StatusLine({ store }: { store: EditorStore }) {
  const status = useSyncExternalStore(store.subscribeStatus, store.getStatus);
  const bypassed = useSyncExternalStore(
    store.subscribeOverlay,
    () => store.getOverlay().snapBypassed,
  );
  const snapping = useSyncExternalStore(
    store.subscribeTool,
    () => store.getTool().snapping,
  );
  useEffect(() => {
    if (!status || store.statusMs === 0) return;
    const timer = setTimeout(() => store.setStatus(""), store.statusMs);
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
      {(bypassed || !snapping) && (
        <span data-slot="whiteboard-snapping-off">
          {status ? " " : ""}
          {EDITOR_LABELS.snappingOff}
        </span>
      )}
    </p>
  );
}
