/**
 * DG-387: a changed scene's two versions at full size, over the compare review. A click or Enter
 * on a changed scene pair opens it (`StoryCompareScenes`). It shows the left (older) and the right
 * (newer) version side by side; a two-way switch lays them one over the other instead, the left
 * version left of a draggable divider and the right version right of it (owner answer
 * 2026-11-23: both ways, with a switch). An added or removed scene has one version only, so it is
 * always side by side, its missing side saying so. J and K step through the changed scenes inside
 * it, as they step through the rows beneath; Escape closes it and returns to the pair it shows.
 *
 * The pictures come from the same thumbnail service as the tiles at its largest width, so a
 * scene the reader may not read is the server's placeholder here too, and without pictures each
 * side shows the sketch card with the sentence that says it is one.
 */
import {
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import {
  Dialog,
  DialogBody,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Text,
  ToggleGroup,
  ToggleGroupItem,
  cn,
} from "@elabs-ai/components-ui";
import type { ManagedRevision } from "../managed/guards";
import { formatWhen } from "../managed/session";
import { DialogShell } from "../shell/dialog-shell";
import { useNestedDialogEscape } from "../shell/layer-stack";
import { stepChange, stepForKey } from "./compare/compare-model";
import { SceneMedia, SketchNote } from "./story-scene-media";
import type { RouteScene, SceneChange, ScenePair } from "./story-scenes";
import { useSceneThumbnail } from "./use-scene-thumbnail";

export const SCENE_LIGHTBOX_LABELS = {
  title: (change: string, title: string) => `${change}: ${title}`,
  position: (index: number, total: number) =>
    `Changed scene ${index + 1} of ${total}. J and K step through the changed scenes.`,
  layout: "Layout",
  side: "Side by side",
  overlay: "Overlay",
  divider: "Divider between the two versions",
  dividerValue: (left: number) =>
    `${Math.round(left)}% left version, ${Math.round(100 - left)}% right version`,
  absent: "Not in this version",
  picture: (name: string, title: string) => `${name} version of ${title}`,
} as const;

const L = SCENE_LIGHTBOX_LABELS;

/** The thumbnail service's largest width (`server/managed/story-thumbnail*`: 320 to 960). */
export const FULL_WIDTH = 960;

type Layout = "side" | "overlay";

/**
 * A 16:9 frame as large as its box allows, centred: the box is a size container, so the frame's
 * width is the smaller of the box's width and its height's 16:9 width. Both versions and the
 * divider share it, so they line up exactly.
 */
function Frame({ className, children, ...rest }: ComponentProps<"div">) {
  return (
    <div className="grid min-h-0 flex-1 place-items-center [container-type:size]">
      <div
        {...rest}
        className={cn(
          "relative aspect-video overflow-hidden rounded-md bg-muted",
          className,
        )}
        style={{ width: "min(100cqw, calc(100cqh * 16 / 9))" }}
      >
        {children}
      </div>
    </div>
  );
}

/** One side of the side-by-side layout: its name and time over the picture. */
function SideColumn({
  documentId,
  revision,
  name,
  scene,
}: {
  documentId: string;
  revision: ManagedRevision;
  name: string;
  scene: RouteScene | undefined;
}) {
  return (
    <section
      data-slot="scene-lightbox-side"
      aria-label={name}
      className="flex min-h-0 min-w-0 flex-col gap-1.5"
    >
      <h3 className="text-meta font-medium">
        {name}
        <span className="ms-2 font-normal text-muted-foreground">
          {formatWhen(revision.createdAt)}
        </span>
      </h3>
      {scene ? (
        <SidePicture
          documentId={documentId}
          revisionId={revision.id}
          name={name}
          scene={scene}
        />
      ) : (
        <Frame
          data-slot="scene-lightbox-absent"
          className="grid place-items-center border border-dashed border-border bg-transparent"
        >
          <Text variant="meta" tone="muted">
            {L.absent}
          </Text>
        </Frame>
      )}
    </section>
  );
}

function SidePicture({
  documentId,
  revisionId,
  name,
  scene,
}: {
  documentId: string;
  revisionId: string;
  name: string;
  scene: RouteScene;
}) {
  const { ref, state } = useSceneThumbnail(
    documentId,
    revisionId,
    scene.key,
    FULL_WIDTH,
  );
  return (
    <>
      <Frame
        ref={ref}
        data-slot="scene-lightbox-picture"
        data-scene={scene.key}
        data-thumbnail={
          state.status === "ready"
            ? "picture"
            : state.status === "failed"
              ? "sketch"
              : "loading"
        }
      >
        <SceneMedia
          state={state}
          preview={scene.face.preview}
          alt={L.picture(name, scene.face.title)}
        />
      </Frame>
      <SketchNote state={state} />
    </>
  );
}

/**
 * The overlay: both pictures in one frame, the left version left of the divider and the right
 * version right of it. Dragging anywhere on the frame moves the divider; the divider itself is a
 * slider (arrow keys move it by 2%, Page Up and Down by 10%, Home and End to the edges).
 */
function Overlay({
  documentId,
  before,
  after,
  names,
  pair,
  left,
  onLeft,
}: {
  documentId: string;
  before: ManagedRevision;
  after: ManagedRevision;
  names: { left: string; right: string };
  pair: ScenePair & { before: RouteScene; after: RouteScene };
  /** The divider's place, in percent of the frame's width from its left edge. */
  left: number;
  onLeft: (left: number) => void;
}) {
  const older = useSceneThumbnail(
    documentId,
    before.id,
    pair.before.key,
    FULL_WIDTH,
  );
  const newer = useSceneThumbnail(
    documentId,
    after.id,
    pair.after.key,
    FULL_WIDTH,
  );
  const frame = useRef<HTMLDivElement | null>(null);
  const dragging = useRef(false);
  const place = (event: PointerEvent<HTMLDivElement>) => {
    const box = frame.current?.getBoundingClientRect();
    if (!box || box.width === 0) return;
    onLeft(
      Math.min(
        100,
        Math.max(0, ((event.clientX - box.left) / box.width) * 100),
      ),
    );
  };
  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    const by: Record<string, number> = {
      ArrowLeft: -2,
      ArrowDown: -2,
      ArrowRight: 2,
      ArrowUp: 2,
      PageDown: -10,
      PageUp: 10,
    };
    let next: number | null = null;
    if (event.key in by) next = left + by[event.key]!;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = 100;
    if (next === null) return;
    event.preventDefault();
    onLeft(Math.min(100, Math.max(0, next)));
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1.5">
      <div className="grid grid-cols-2 gap-3">
        <h3 className="text-meta font-medium">
          {names.left}
          <span className="ms-2 font-normal text-muted-foreground">
            {formatWhen(before.createdAt)}
          </span>
        </h3>
        <h3 className="text-end text-meta font-medium">
          {names.right}
          <span className="ms-2 font-normal text-muted-foreground">
            {formatWhen(after.createdAt)}
          </span>
        </h3>
      </div>
      <Frame
        ref={(element: HTMLDivElement | null) => {
          frame.current = element;
          older.ref.current = element;
          newer.ref.current = element;
        }}
        data-slot="scene-lightbox-overlay"
        className="cursor-ew-resize touch-none select-none"
        onPointerDown={(event) => {
          dragging.current = true;
          event.currentTarget.setPointerCapture(event.pointerId);
          place(event);
        }}
        onPointerMove={(event) => {
          if (dragging.current) place(event);
        }}
        onPointerUp={() => {
          dragging.current = false;
        }}
        onPointerCancel={() => {
          dragging.current = false;
        }}
      >
        <div
          data-slot="scene-lightbox-overlay-left"
          className="absolute inset-0"
        >
          <SceneMedia
            state={older.state}
            preview={pair.before.face.preview}
            alt={L.picture(names.left, pair.before.face.title)}
          />
        </div>
        <div
          data-slot="scene-lightbox-overlay-right"
          className="absolute inset-0"
          style={{ clipPath: `inset(0 0 0 ${left}%)` }}
        >
          <SceneMedia
            state={newer.state}
            preview={pair.after.face.preview}
            alt={L.picture(names.right, pair.after.face.title)}
          />
        </div>
        <div
          role="slider"
          tabIndex={0}
          aria-label={L.divider}
          aria-orientation="horizontal"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(left)}
          aria-valuetext={L.dividerValue(left)}
          data-slot="scene-lightbox-divider"
          onKeyDown={keys}
          className="focus-ring absolute inset-y-0 w-0.5 -translate-x-1/2 bg-foreground"
          style={{ left: `${left}%` }}
        >
          <span
            aria-hidden="true"
            className="absolute top-1/2 left-1/2 h-8 w-3 -translate-1/2 rounded-full bg-foreground"
          />
        </div>
      </Frame>
      <SketchNote
        state={older.state.status === "failed" ? older.state : newer.state}
      />
    </div>
  );
}

export function StorySceneLightbox({
  documentId,
  before,
  after,
  names,
  pairs,
  index,
  changeNames,
  onIndex,
  onClose,
  onClosed,
}: {
  documentId: string;
  before: ManagedRevision;
  after: ManagedRevision;
  names: { left: string; right: string };
  /** The changed pairs, in route order: what J and K step through. */
  pairs: readonly ScenePair[];
  /** The pair shown, an index into `pairs`; `null` is closed. */
  index: number | null;
  changeNames: Record<SceneChange, string>;
  /** J or K stepped to another pair. */
  onIndex: (index: number) => void;
  /** Escape or the close control asked to close. */
  onClose: () => void;
  /** The view has closed and let go of focus; the caller returns focus to the pair. */
  onClosed?: () => void;
}) {
  const [layout, setLayout] = useState<Layout>("side");
  const [left, setLeft] = useState(50);
  const content = useRef<HTMLDivElement>(null);
  const open = index !== null && pairs[index] !== undefined;
  useNestedDialogEscape(open, content, onClose);
  const pair = open ? pairs[index]! : null;
  const whole =
    pair?.before && pair.after
      ? (pair as ScenePair & { before: RouteScene; after: RouteScene })
      : null;
  const shown: Layout = whole ? layout : "side";
  const title = pair ? (pair.after ?? pair.before)!.face.title : "";
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogShell
        variant="frame"
        size="full"
        ref={content}
        data-slot="scene-lightbox"
        data-scene={pair?.key}
        data-layout={shown}
        className="grid-rows-[auto_minmax(0,1fr)]"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onClosed?.();
        }}
        onKeyDown={(event) => {
          const delta = stepForKey(event);
          if (delta === null || index === null) return;
          // The compare review beneath steps its own rows on J and K; this step is the one.
          event.preventDefault();
          const next = stepChange(index, delta, pairs.length);
          if (next >= 0 && next !== index) onIndex(next);
        }}
      >
        {/* pe-8: the corner close control sits over the header's end. */}
        <DialogHeader className="flex-row flex-wrap items-start justify-between gap-x-4 gap-y-2 pe-8">
          <div className="flex min-w-0 flex-col gap-1">
            <DialogTitle className="break-words">
              {pair && pair.change
                ? L.title(changeNames[pair.change], title)
                : title}
            </DialogTitle>
            <DialogDescription data-slot="scene-lightbox-position">
              {index !== null ? L.position(index, pairs.length) : ""}
            </DialogDescription>
          </div>
          <ToggleGroup
            type="single"
            variant="segmented"
            size="sm"
            value={shown}
            aria-label={L.layout}
            data-slot="scene-lightbox-layout"
            onValueChange={(value) => {
              if (value) setLayout(value as Layout);
            }}
          >
            <ToggleGroupItem value="side">{L.side}</ToggleGroupItem>
            <ToggleGroupItem value="overlay" disabled={!whole}>
              {L.overlay}
            </ToggleGroupItem>
          </ToggleGroup>
        </DialogHeader>
        <DialogBody
          tabIndex={-1}
          data-slot="scene-lightbox-body"
          className="flex min-h-0 flex-col"
        >
          {pair && shown === "overlay" && whole ? (
            <Overlay
              key={pair.key}
              documentId={documentId}
              before={before}
              after={after}
              names={names}
              pair={whole}
              left={left}
              onLeft={setLeft}
            />
          ) : pair ? (
            <div
              key={pair.key}
              className="grid min-h-0 flex-1 grid-rows-2 gap-3 md:grid-cols-2 md:grid-rows-1"
            >
              <SideColumn
                documentId={documentId}
                revision={before}
                name={names.left}
                scene={pair.before ?? undefined}
              />
              <SideColumn
                documentId={documentId}
                revision={after}
                name={names.right}
                scene={pair.after ?? undefined}
              />
            </div>
          ) : null}
        </DialogBody>
      </DialogShell>
    </Dialog>
  );
}
