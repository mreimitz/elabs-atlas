/**
 * DG-534: the whiteboard editor's tool row (Select, Hand, Sticky, Text, Shape, Connector,
 * Layout; DG-535: Pen, Eraser), in the board's own bar. D2c-2: the bar (`src/shell/top-bar.tsx`, drawn by `AssetBar`)
 * offers a whiteboard an empty target in its views slot (`src/shell/asset-bar-slot.tsx`), and the
 * editor renders this row into it with a portal, so the board has one bar and no strip under it.
 * The read-only view renders no row. It is a named group, not a toolbar: Tab visits the buttons
 * left to right, and no arrow keys are promised.
 *
 * Bare icon buttons (`.claude/rules/ui-controls.md`): the name and the letter in the tooltip,
 * the pressed tool with the primary border on the accent plate (`PRESSED`). The row reads only the store's tool channel, so a tool
 * change renders the row and nothing else; a click hands focus back to the canvas, where the
 * keys act. The Shape button opens the six shapes; R picks the last one again.
 *
 * DG-538: the Layout button replaces the Frame button. Its menu holds Frame (F) and the four
 * layouts, each with a small picture of its cells; G opens the same menu.
 *
 * Touch (item "Pointer, touch and stylus"): on a touch screen a finger's drag on empty canvas
 * pans, so the row adds one toggle, "Drag to select", after the tools: while it is pressed that
 * drag draws the marquee instead. It replaces no control (a mouse has the marquee without it) and
 * shows only on a touch screen. There every button is 44 px.
 *
 * "Add Atlas asset" (DG-537) opens the asset picker; it is no tool, so it is never pressed.
 *
 * "Image" and "Paste" (DG-536) are there on a touch screen only, as "Select several": without them
 * nothing there reaches a file or the clipboard but the menu of a long-press.
 *
 * Undo and Redo end the row (item design, DG-532 study): the same history Mod+Z and Shift+Mod+Z
 * step. They replace no control; undo had keys only, which a touch screen does not have.
 */
import { memo, useSyncExternalStore, type ReactNode } from "react";
import {
  Circle,
  ClipboardPaste,
  Cylinder,
  Diamond,
  Eraser,
  Frame,
  Hand,
  ImagePlus,
  LayoutDashboard,
  MousePointer2,
  PackagePlus,
  Pen,
  Redo2,
  Spline,
  Square,
  SquareDashedMousePointer,
  SquareRoundCorner,
  StickyNote,
  Triangle,
  Type,
  Undo2,
} from "lucide-react";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  cn,
} from "@elabs-ai/components-ui";
import {
  LAYOUT_PRESETS,
  layoutCells,
  presetLayout,
} from "../../spec/whiteboard-layout.mjs";
import type { LayoutKind, ShapeKind } from "../../spec/whiteboard-source.mjs";
import { WithTooltip } from "../../shell/with-tooltip";
import type { EditorController } from "./editor-controller";
import { EDITOR_LABELS, menuShortcut } from "./editor-labels";
import { leave } from "../zoom-control";
import { SHAPE_KINDS, TOOLS, type EditorTool } from "./editor-tools";
import { editorRenderProbe } from "./render-probe";

export const TOOL_ICONS: Record<Exclude<EditorTool, "shape">, ReactNode> = {
  select: <MousePointer2 />,
  hand: <Hand />,
  sticky: <StickyNote />,
  text: <Type />,
  connector: <Spline />,
  frame: <Frame />,
  layout: <LayoutDashboard />,
  pen: <Pen />,
  eraser: <Eraser />,
};

export const SHAPE_ICONS: Record<ShapeKind, ReactNode> = {
  rect: <Square />,
  rounded: <SquareRoundCorner />,
  ellipse: <Circle />,
  diamond: <Diamond />,
  triangle: <Triangle />,
  cylinder: <Cylinder />,
};

/** The cells of each layout, small enough for a menu entry. */
const LAYOUT_PICTURES = LAYOUT_PRESETS.map((preset) => {
  const size = { w: 240, h: 160 };
  const tracks = presetLayout(preset, size, 16)!;
  return {
    preset,
    cells: layoutCells({
      ...tracks,
      layout: preset,
      box: { x: 0, y: 0, ...size },
      cells: tracks.cells.map((cell, i) => ({ id: `c${i + 1}`, ...cell })),
    }),
  };
});

/**
 * The library toggle's pressed look, as the Outline button beside Done wears it. The gray plate
 * (`bg-muted`) is 1.02:1 on the bar in Dark: which tool was on could not be seen.
 */
const PRESSED =
  "border border-primary bg-accent text-accent-foreground hover:bg-accent";

export const ToolRow = memo(function ToolRow({
  controller,
  focusCanvas,
  layoutMenu,
  setLayoutMenu,
}: {
  controller: EditorController;
  focusCanvas: () => void;
  /** Whether the Layout menu is open; G opens it too. */
  layoutMenu: boolean;
  setLayoutMenu: (open: boolean) => void;
}) {
  const { store } = controller;
  const { tool, shape, layout, touch, touchMarquee } = useSyncExternalStore(
    store.subscribeTool,
    store.getTool,
  );
  editorRenderProbe.on?.("tools");
  const pick = (next: EditorTool, kind?: ShapeKind) => {
    controller.setTool(next, kind);
    focusCanvas();
  };
  const button = (
    entry: EditorTool,
    key: string,
    icon: ReactNode,
    onClick?: () => void,
    pressed = entry === tool,
  ) => {
    return (
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        data-tool={entry}
        aria-pressed={pressed}
        aria-keyshortcuts={key}
        onClick={onClick}
        className={cn("pointer-coarse:size-11", pressed && PRESSED)}
      >
        {icon}
      </Button>
    );
  };
  return (
    <TooltipProvider>
      <div
        role="group"
        aria-label={EDITOR_LABELS.toolbar}
        data-slot="whiteboard-tools"
        className="flex shrink-0 items-center gap-0.5"
      >
        {TOOLS.map(({ tool: entry, key }) =>
          entry === "frame" ? null : entry === "layout" ? (
            <DropdownMenu
              key={entry}
              open={layoutMenu}
              onOpenChange={setLayoutMenu}
            >
              <WithTooltip label={EDITOR_LABELS.tools.layout} shortcut={key}>
                <DropdownMenuTrigger asChild>
                  {button(
                    entry,
                    key,
                    TOOL_ICONS.layout,
                    undefined,
                    tool === "layout" || tool === "frame",
                  )}
                </DropdownMenuTrigger>
              </WithTooltip>
              <DropdownMenuContent
                align="start"
                aria-label={EDITOR_LABELS.layoutMenu}
                data-slot="whiteboard-layout-menu"
                onCloseAutoFocus={(event) => {
                  event.preventDefault();
                  focusCanvas();
                }}
              >
                <DropdownMenuRadioGroup
                  value={
                    tool === "frame" ? "frame" : tool === "layout" ? layout : ""
                  }
                  onValueChange={(value) => {
                    if (value === "frame") controller.setTool("frame");
                    else controller.setTool("layout", value as LayoutKind);
                  }}
                >
                  <DropdownMenuRadioItem value="frame" data-layout="frame">
                    <span
                      className="flex w-6 justify-center [&>svg]:size-4"
                      aria-hidden="true"
                    >
                      {TOOL_ICONS.frame}
                    </span>
                    {EDITOR_LABELS.tools.frame}
                    <DropdownMenuShortcut>
                      {TOOLS.find((each) => each.tool === "frame")!.key}
                    </DropdownMenuShortcut>
                  </DropdownMenuRadioItem>
                  <DropdownMenuSeparator />
                  {LAYOUT_PICTURES.map(({ preset, cells }) => (
                    <DropdownMenuRadioItem
                      key={preset}
                      value={preset}
                      data-layout={preset}
                    >
                      <svg
                        viewBox="0 0 240 160"
                        className="h-4 w-6 text-muted-foreground"
                        fill="currentColor"
                        aria-hidden="true"
                      >
                        {cells.map(({ id, box }) => (
                          <rect
                            key={id}
                            x={box.x}
                            y={box.y}
                            width={box.w}
                            height={box.h}
                            rx={12}
                          />
                        ))}
                      </svg>
                      {EDITOR_LABELS.layouts[preset]}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : entry === "shape" ? (
            <DropdownMenu key={entry}>
              <WithTooltip label={EDITOR_LABELS.tools.shape} shortcut={key}>
                <DropdownMenuTrigger asChild>
                  {button(entry, key, SHAPE_ICONS[shape])}
                </DropdownMenuTrigger>
              </WithTooltip>
              <DropdownMenuContent
                align="start"
                aria-label={EDITOR_LABELS.shapeMenu}
                onCloseAutoFocus={(event) => {
                  event.preventDefault();
                  focusCanvas();
                }}
              >
                <DropdownMenuRadioGroup
                  value={tool === "shape" ? shape : ""}
                  onValueChange={(value) => pick("shape", value as ShapeKind)}
                >
                  {SHAPE_KINDS.map((kind) => (
                    <DropdownMenuRadioItem
                      key={kind}
                      value={kind}
                      data-shape={kind}
                    >
                      <span className="[&>svg]:size-4" aria-hidden="true">
                        {SHAPE_ICONS[kind]}
                      </span>
                      {EDITOR_LABELS.shapes[kind]}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : entry === "pen" ? (
            <PenButton
              key={entry}
              controller={controller}
              pressed={tool === entry}
              shortcut={key}
              onClick={() => pick(entry)}
            />
          ) : (
            <WithTooltip
              key={entry}
              label={EDITOR_LABELS.tools[entry]}
              shortcut={key}
            >
              {button(entry, key, TOOL_ICONS[entry], () => pick(entry))}
            </WithTooltip>
          ),
        )}
        {touch ? (
          <WithTooltip label={EDITOR_LABELS.touchMarquee}>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              data-slot="whiteboard-touch-marquee"
              aria-pressed={touchMarquee}
              onClick={() => {
                controller.setTouchMarquee(!touchMarquee);
                focusCanvas();
              }}
              className={cn(
                "ml-2 pointer-coarse:size-11",
                touchMarquee && PRESSED,
              )}
            >
              <SquareDashedMousePointer />
            </Button>
          </WithTooltip>
        ) : null}
        {controller.canPick ? (
          <WithTooltip label={EDITOR_LABELS.addAsset}>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              data-slot="whiteboard-add-asset"
              onClick={() => {
                focusCanvas();
                controller.addAsset(null);
              }}
              className="ml-2 pointer-coarse:size-11"
            >
              <PackagePlus />
            </Button>
          </WithTooltip>
        ) : null}
        {/* DG-536: a touch screen has neither the keys nor a file to drag. */}
        {touch
          ? (
              [
                [
                  EDITOR_LABELS.image,
                  "whiteboard-touch-image",
                  <ImagePlus />,
                  controller.chooseImages,
                ],
                [
                  EDITOR_LABELS.paste,
                  "whiteboard-touch-paste",
                  <ClipboardPaste />,
                  controller.paste,
                ],
              ] as const
            ).map(([label, slot, icon, act]) =>
              act ? (
                <WithTooltip key={slot} label={label}>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    data-slot={slot}
                    onClick={() => {
                      focusCanvas();
                      act();
                    }}
                    className="pointer-coarse:size-11"
                  >
                    {icon}
                  </Button>
                </WithTooltip>
              ) : null,
            )
          : null}
        <HistoryButtons controller={controller} focusCanvas={focusCanvas} />
      </div>
    </TooltipProvider>
  );
});

/**
 * The pen. It reads the board channel for one answer, whether the board takes another stroke.
 * On a full board it keeps its focus and says why it does nothing.
 */
const PenButton = memo(function PenButton({
  controller,
  pressed,
  shortcut,
  onClick,
}: {
  controller: EditorController;
  pressed: boolean;
  shortcut: string;
  onClick: () => void;
}) {
  const full = useSyncExternalStore(
    controller.store.subscribeBoard,
    () => controller.strokesFull,
  );
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          data-tool="pen"
          aria-label={EDITOR_LABELS.tools.pen}
          aria-description={full ? EDITOR_LABELS.ink.tooMany : undefined}
          aria-pressed={pressed}
          aria-disabled={full}
          aria-keyshortcuts={shortcut}
          onClick={onClick}
          className={cn(
            "aria-disabled:opacity-50 pointer-coarse:size-11",
            pressed && PRESSED,
          )}
        >
          {TOOL_ICONS.pen}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        {full ? EDITOR_LABELS.ink.tooMany : EDITOR_LABELS.tools.pen}
        {full ? null : (
          <span data-tooltip-shortcut className="ms-2 text-background/70">
            {shortcut}
          </span>
        )}
      </TooltipContent>
    </Tooltip>
  );
});

/**
 * Undo and Redo. They read the board channel (every history step changes the board), so a tool
 * change or a drag frame renders nothing here. `aria-disabled`, not `disabled`: the last undo would
 * drop the focus to <body>. The click reads the history itself: the press that leads to it ends an
 * open text, and that text is then the step to undo.
 */
const HistoryButtons = memo(function HistoryButtons({
  controller,
  focusCanvas,
}: {
  controller: EditorController;
  focusCanvas: () => void;
}) {
  const { history, store } = controller;
  const canUndo = useSyncExternalStore(
    store.subscribeBoard,
    () => history.canUndo,
  );
  const canRedo = useSyncExternalStore(
    store.subscribeBoard,
    () => history.canRedo,
  );
  editorRenderProbe.on?.("history");
  const button = (
    which: "undo" | "redo",
    can: boolean,
    icon: ReactNode,
    keys: readonly string[],
    ariaKeys: string,
    className?: string,
  ) => (
    <WithTooltip label={EDITOR_LABELS[which]} shortcut={menuShortcut(keys)}>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        data-slot={`whiteboard-${which}`}
        aria-disabled={!can}
        aria-keyshortcuts={ariaKeys}
        className={cn(
          "aria-disabled:opacity-50 pointer-coarse:size-11",
          className,
        )}
        onClick={(event) => {
          if (which === "undo" ? history.canUndo : history.canRedo)
            controller[which]();
          leave(event, focusCanvas);
        }}
      >
        {icon}
      </Button>
    </WithTooltip>
  );
  return (
    <>
      {button(
        "undo",
        canUndo,
        <Undo2 />,
        ["Mod", "Z"],
        "Control+Z Meta+Z",
        "ml-2",
      )}
      {button(
        "redo",
        canRedo,
        <Redo2 />,
        ["Shift", "Mod", "Z"],
        "Control+Shift+Z Meta+Shift+Z",
      )}
    </>
  );
});
