/**
 * DG-540: the reference picker's whiteboard page: "Show in document" ("Whole board", "Walkthrough
 * excerpt", "Selected area"), the controls of the chosen scope, then the preview, in the focus
 * order the item specifies. The excerpt is a check list in walkthrough order (at least one
 * ticked; the preview shows the first). A selected area is a frame or named area from "Area", or
 * a custom rectangle: dragged on the preview (eight handles; the arrow keys move it by 8 units,
 * Shift by 1) or typed in X, Y, Width and Height, each updating the other. "Preview crop" shows
 * the area as the document will. The rules are pure (`embed-scope-choices.ts`); this file only
 * draws them. Its own file so the board's drawing code loads only when a board is chosen.
 */
import {
  Button,
  Checkbox,
  Input,
  Label,
  RadioGroup,
  RadioGroupItem,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Text,
  cn,
} from "@elabs-ai/components-ui";
import {
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import type { BoardScope } from "../../spec/whiteboard-embed-scope.mjs";
import type { Point, Rect } from "../../spec/whiteboard-source.mjs";
import { BoardCropPicture } from "../../whiteboard/board-crop-picture";
import { embedCrop } from "../../whiteboard/embed-crop";
import { pictureFitWidth } from "../../whiteboard/picture-aspect";
import {
  CUSTOM_AREA,
  HANDLES,
  areaChoiceValue,
  areaChoices,
  defaultScope,
  dragRect,
  nudgeRect,
  roundRect,
  scopeMode,
  selectionBox,
  tickStep,
  unionBox,
  validRect,
  type DragHold,
  type ScopeMode,
} from "../../whiteboard/embed-scope-choices";
import { sceneOfText, type Scene } from "../../whiteboard/scene";
import { TileProvider } from "../../whiteboard/tiles/tile-provider";
import type { ViewTransform } from "../../whiteboard/view-transform";
import { stepName } from "../../whiteboard/walkthrough";

export const WHITEBOARD_SCOPE_LABELS = {
  show: "Show in document",
  whole: "Whole board",
  steps: "Walkthrough excerpt",
  area: "Selected area",
  noSteps: "This whiteboard has no walkthrough steps.",
  areaSelect: "Area",
  chooseArea: "Choose an area",
  custom: "Custom rectangle",
  hint: "Drag to select an area or enter its bounds.",
  x: "X",
  y: "Y",
  width: "Width",
  height: "Height",
  previewCrop: "Preview crop",
  invalidSize: "Enter a width and height greater than 0.",
  invalidPlace: "Enter a number for X and Y.",
  /** The selected rectangle on the preview, with its bounds. */
  selected: (rect: Rect) =>
    `Selected area: x ${rect.x}, y ${rect.y}, width ${rect.w}, height ${rect.h}`,
  invalidBoard: "This whiteboard has errors. Open it in Atlas to fix them.",
} as const;

type Fields = { x: string; y: string; w: string; h: string };

function fieldsOf(rect: Rect | null): Fields {
  return rect
    ? { x: `${rect.x}`, y: `${rect.y}`, w: `${rect.w}`, h: `${rect.h}` }
    : { x: "", y: "", w: "", h: "" };
}

/** The typed bounds as numbers (NaN where a field is not a number). */
function rectOf(fields: Fields): Rect {
  const number = (value: string) =>
    value.trim() === "" ? Number.NaN : Number(value);
  return {
    x: number(fields.x),
    y: number(fields.y),
    w: number(fields.w),
    h: number(fields.h),
  };
}

/** Why typed bounds name no area; null when they do. */
function fieldsProblem(fields: Fields): string | null {
  const rect = rectOf(fields);
  if (!(rect.w > 0) || !(rect.h > 0))
    return WHITEBOARD_SCOPE_LABELS.invalidSize;
  if (!Number.isFinite(rect.x) || !Number.isFinite(rect.y))
    return WHITEBOARD_SCOPE_LABELS.invalidPlace;
  return null;
}

export default function WhiteboardScope({
  text,
  title,
  boardId,
  publicationId,
  scope,
  onScope,
}: {
  /** The board's text, as read for the preview. */
  readonly text: string;
  readonly title: string;
  readonly boardId: string;
  readonly publicationId: string | null;
  readonly scope: BoardScope | undefined;
  readonly onScope: (scope: BoardScope | undefined) => void;
}) {
  const t = WHITEBOARD_SCOPE_LABELS;
  const id = useId();
  const read = useMemo(() => sceneOfText(text), [text]);
  const scene = read.ok ? read.scene : null;
  const board = scene?.board ?? null;
  const choices = useMemo(() => (board ? areaChoices(board) : []), [board]);
  const [cropped, setCropped] = useState(false);
  const [room, setRoom] = useState<HTMLDivElement | null>(null);
  const roomHeight = useContentHeight(room);
  // Typed bounds that are not a rectangle yet (a field emptied while typing): shown as typed.
  const [typed, setTyped] = useState<Fields | null>(null);
  if (!scene || !board)
    return (
      <Text className="text-muted-foreground" role="note">
        {t.invalidBoard}
      </Text>
    );
  const mode = scopeMode(scope);
  const selected = selectionBox(board, scene.home, scope);
  const fields = typed ?? fieldsOf(selected ? roundRect(selected) : null);
  const problem = mode === "area" && typed ? fieldsProblem(typed) : null;
  const choose = (next: BoardScope | undefined) => {
    setTyped(null);
    onScope(next);
  };
  const onField = (key: keyof Fields, value: string) => {
    const next = { ...fields, [key]: value };
    setTyped(next);
    // An incomplete rectangle stays the scope, so Insert stays disabled until it is complete.
    onScope({ type: "rect", rect: rectOf(next) });
  };
  const ticked = scope?.type === "steps" ? scope.ids : [];
  return (
    <div
      className="flex min-h-0 flex-1 flex-col gap-4"
      data-slot="whiteboard-scope"
    >
      <div className="flex flex-col gap-2">
        <Label id={`${id}-show`}>{t.show}</Label>
        <RadioGroup
          value={mode}
          aria-labelledby={`${id}-show`}
          className="flex flex-col gap-2"
          onValueChange={(value) =>
            choose(defaultScope(value as ScopeMode, board, scene.home))
          }
        >
          {(["whole", "steps", "area"] as const).map((choice) => {
            const disabled = choice === "steps" && board.steps.length === 0;
            return (
              <div key={choice} className="flex items-start gap-2">
                <RadioGroupItem
                  id={`${id}-${choice}`}
                  value={choice}
                  disabled={disabled}
                  data-scope-mode={choice}
                  aria-describedby={disabled ? `${id}-no-steps` : undefined}
                  className="mt-0.5"
                />
                <Label
                  htmlFor={`${id}-${choice}`}
                  className="flex flex-col items-start gap-0.5 font-normal"
                >
                  <span>{t[choice]}</span>
                  {disabled ? (
                    <span
                      id={`${id}-no-steps`}
                      className="text-caption text-muted-foreground"
                    >
                      {t.noSteps}
                    </span>
                  ) : null}
                </Label>
              </div>
            );
          })}
        </RadioGroup>
      </div>
      {mode === "steps" ? (
        <ul
          className="m-0 flex list-none flex-col gap-2 p-0"
          data-slot="whiteboard-scope-steps"
        >
          {board.steps.map((step, index) => {
            const on = ticked.includes(step.id);
            const boxId = `${id}-step-${index}`;
            return (
              <li key={step.id} className="flex items-start gap-2">
                <Checkbox
                  id={boxId}
                  checked={on}
                  // The last ticked step stays: an excerpt shows at least one.
                  disabled={on && ticked.length === 1}
                  data-step={step.id}
                  onCheckedChange={(value) =>
                    choose({
                      type: "steps",
                      ids: tickStep(board, ticked, step.id, value === true),
                    })
                  }
                  className="mt-0.5"
                />
                <Label htmlFor={boxId} className="font-normal">
                  {`${index + 1}. ${stepName(board, step)}`}
                </Label>
              </li>
            );
          })}
        </ul>
      ) : null}
      {mode === "area" && scope ? (
        <div className="flex flex-col gap-3" data-slot="whiteboard-scope-area">
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-area`}>{t.areaSelect}</Label>
            <Select
              value={areaChoiceValue(scope)}
              onValueChange={(value) => {
                if (value === CUSTOM_AREA)
                  choose({
                    type: "rect",
                    rect: roundRect(selected ?? scene.home ?? EMPTY),
                  });
                else
                  choose(choices.find((each) => each.value === value)?.scope);
              }}
            >
              <SelectTrigger id={`${id}-area`} className="w-full">
                <SelectValue placeholder={t.chooseArea} />
              </SelectTrigger>
              <SelectContent>
                {choices.map((choice) => (
                  <SelectItem key={choice.value} value={choice.value}>
                    {choice.label}
                  </SelectItem>
                ))}
                <SelectItem value={CUSTOM_AREA}>{t.custom}</SelectItem>
              </SelectContent>
            </Select>
            <Text className="text-caption text-muted-foreground">{t.hint}</Text>
          </div>
          <div className="grid grid-cols-4 gap-2">
            {(
              [
                ["x", t.x],
                ["y", t.y],
                ["w", t.width],
                ["h", t.height],
              ] as const
            ).map(([key, label]) => (
              <div key={key} className="flex flex-col gap-1">
                <Label htmlFor={`${id}-${key}`}>{label}</Label>
                <Input
                  id={`${id}-${key}`}
                  inputMode="decimal"
                  value={fields[key]}
                  data-bound={key}
                  aria-invalid={problem ? true : undefined}
                  aria-describedby={problem ? `${id}-problem` : undefined}
                  onChange={(event) => onField(key, event.target.value)}
                />
              </div>
            ))}
          </div>
          {problem ? (
            <Text
              id={`${id}-problem`}
              className="text-caption text-destructive"
              data-slot="whiteboard-scope-problem"
            >
              {problem}
            </Text>
          ) : null}
          {/* A labelled control that is not the accent: the gray plate. */}
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="self-start"
            aria-pressed={cropped}
            data-slot="whiteboard-scope-crop"
            onClick={() => setCropped((on) => !on)}
          >
            {t.previewCrop}
          </Button>
        </div>
      ) : null}
      <div
        ref={setRoom}
        className="min-h-0 flex-1 overflow-auto rounded-md border border-border bg-surface p-3"
        data-slot="whiteboard-scope-preview"
      >
        <TileProvider
          boardId={boardId}
          publicationId={publicationId}
          approved={publicationId !== null}
        >
          {mode === "area" && !cropped ? (
            <AreaPicture
              scene={scene}
              selected={selected}
              roomHeight={roomHeight}
              onRect={(rect) => choose({ type: "rect", rect })}
            />
          ) : (
            <BoardCropPicture
              scene={scene}
              box={previewBox(scene, scope, selected)}
              label={title}
              className="rounded-md"
              style={fitStyle(previewBox(scene, scope, selected), roomHeight)}
            />
          )}
        </TileProvider>
      </div>
    </div>
  );
}

const EMPTY: Rect = { x: 0, y: 0, w: 800, h: 450 };

/**
 * The height inside `element`'s padding, followed as it changes; null until measured. The preview
 * takes the space the dialog leaves it (`flex-1 min-h-0`), so its height never follows the picture.
 */
function useContentHeight(element: HTMLElement | null): number | null {
  const [height, setHeight] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (!element) return;
    const measure = () => {
      const style = getComputedStyle(element);
      setHeight(
        element.clientHeight -
          (parseFloat(style.paddingTop) || 0) -
          (parseFloat(style.paddingBottom) || 0),
      );
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return height;
}

/** A picture of `box` no wider than lets it fit, whole, in the preview: centred, nothing below the fold. */
function fitStyle(
  box: Rect | null,
  roomHeight: number | null,
): CSSProperties | undefined {
  const width = pictureFitWidth(box, roomHeight);
  return width === null ? undefined : { maxWidth: width, marginInline: "auto" };
}

/** What the preview shows: the overview, the first ticked step, or the selected area. */
function previewBox(
  scene: Scene,
  scope: BoardScope | undefined,
  selected: Rect | null,
): Rect | null {
  if (scope?.type === "steps" && scope.ids[0] && scene.board) {
    const crop = embedCrop(scene.board, scene.home, {
      type: "steps",
      ids: [scope.ids[0]],
    });
    return crop.removed ? scene.home : crop.box;
  }
  return selected ?? scene.home;
}

/**
 * The board with the selected area on it: drag on the board to draw a new one, drag the area to
 * move it, drag a handle to resize it. The area is one tab stop; the arrow keys move it.
 */
function AreaPicture({
  scene,
  selected,
  roomHeight,
  onRect,
}: {
  readonly scene: Scene;
  readonly selected: Rect | null;
  /** The preview's height inside its padding, which the picture fits in; null until measured. */
  readonly roomHeight: number | null;
  readonly onRect: (rect: Rect) => void;
}) {
  // The view holds still while a drag runs, so the pointer and the board stay in step.
  const [held, setHeld] = useState<Rect | null>(null);
  const view = held ?? unionBox(scene.home, selected) ?? EMPTY;
  const drag = useRef<{
    hold: DragHold;
    start: Rect;
    from: Point;
    transform: ViewTransform;
  } | null>(null);
  const boardPoint = (
    event: PointerEvent<HTMLElement>,
    transform: ViewTransform,
    surface: HTMLElement,
  ): Point => {
    const box = surface.getBoundingClientRect();
    return {
      x: (event.clientX - box.left - transform.x) / transform.k,
      y: (event.clientY - box.top - transform.y) / transform.k,
    };
  };
  return (
    <BoardCropPicture
      scene={scene}
      box={view}
      className="rounded-md"
      style={fitStyle(view, roomHeight)}
      overlay={(transform) => (
        <div
          className="absolute inset-0 cursor-crosshair touch-none"
          data-slot="whiteboard-scope-surface"
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            const surface = event.currentTarget;
            const target = event.target as HTMLElement;
            const hold = (target
              .closest("[data-hold]")
              ?.getAttribute("data-hold") ?? "new") as DragHold;
            const from = boardPoint(event, transform, surface);
            drag.current = {
              hold,
              start: selected ?? { ...from, w: 0, h: 0 },
              from,
              transform,
            };
            setHeld(view);
            if (hold !== "new")
              target
                .closest<HTMLElement>("[data-slot=whiteboard-scope-rect]")
                ?.focus();
            surface.setPointerCapture(event.pointerId);
            event.preventDefault();
          }}
          onPointerMove={(event) => {
            const current = drag.current;
            if (!current) return;
            const to = boardPoint(
              event,
              current.transform,
              event.currentTarget,
            );
            // A click without a drag draws nothing.
            const moved =
              Math.abs(to.x - current.from.x) * current.transform.k >= 4 ||
              Math.abs(to.y - current.from.y) * current.transform.k >= 4;
            if (current.hold === "new" && !moved) return;
            onRect(dragRect(current.start, current.hold, current.from, to));
          }}
          onPointerUp={(event) => {
            drag.current = null;
            setHeld(null);
            event.currentTarget.releasePointerCapture(event.pointerId);
          }}
          onPointerCancel={() => {
            drag.current = null;
            setHeld(null);
          }}
        >
          {validRect(selected ?? undefined) && selected ? (
            <SelectedArea
              rect={selected}
              transform={transform}
              onRect={onRect}
            />
          ) : null}
        </div>
      )}
    />
  );
}

function SelectedArea({
  rect,
  transform,
  onRect,
}: {
  readonly rect: Rect;
  readonly transform: ViewTransform;
  readonly onRect: (rect: Rect) => void;
}) {
  const left = rect.x * transform.k + transform.x;
  const top = rect.y * transform.k + transform.y;
  const width = rect.w * transform.k;
  const height = rect.h * transform.k;
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = nudgeRect(rect, event.key, event.shiftKey);
    if (!next) return;
    event.preventDefault();
    onRect(next);
  };
  return (
    <div
      role="group"
      tabIndex={0}
      aria-label={WHITEBOARD_SCOPE_LABELS.selected(rect)}
      data-slot="whiteboard-scope-rect"
      data-hold="move"
      data-rect={`${rect.x},${rect.y},${rect.w},${rect.h}`}
      className="absolute cursor-move border-2 border-primary bg-primary/10 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
      style={{ left, top, width, height }}
      onKeyDown={onKeyDown}
    >
      {HANDLES.map((handle) => (
        <span
          key={handle}
          aria-hidden="true"
          data-hold={handle}
          className={cn(
            "absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-sm bg-primary",
            HANDLE_PLACE[handle],
          )}
        />
      ))}
    </div>
  );
}

const HANDLE_PLACE: Readonly<Record<(typeof HANDLES)[number], string>> = {
  nw: "left-0 top-0 cursor-nwse-resize",
  n: "left-1/2 top-0 cursor-ns-resize",
  ne: "left-full top-0 cursor-nesw-resize",
  e: "left-full top-1/2 cursor-ew-resize",
  se: "left-full top-full cursor-nwse-resize",
  s: "left-1/2 top-full cursor-ns-resize",
  sw: "left-0 top-full cursor-nesw-resize",
  w: "left-0 top-1/2 cursor-ew-resize",
};
