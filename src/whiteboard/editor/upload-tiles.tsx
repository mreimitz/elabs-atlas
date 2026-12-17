/**
 * DG-536: the tiles of image files that are not on the board yet (`image-uploads.ts`), over the
 * canvas at the box the image will take: a progress ring while the file is sent, the same ring
 * at rest while there is no connection, and on failure the reason with "Try again" and "Remove".
 * A failed tile keeps its box: where the words have no room in it on the screen, it shows a warning
 * and the two actions as icons, with the reason in their tooltips; zooming in brings the words.
 *
 * A tile takes no pointer events except on its buttons. Keyboard: with nothing selected, Tab on
 * the canvas goes to the first failed tile's buttons before it goes to the first object
 * (`whiteboard-editor.tsx`); Tab on the last button goes on to that object, Shift+Tab on the first
 * one and Escape go back to the canvas. A pressed button gives the focus to the canvas.
 *
 * It reads the uploads and the camera only, and the camera only while there is a tile.
 */
import {
  Button,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  cn,
} from "@elabs-ai/components-ui";
import { RefreshCw, Trash2, TriangleAlert } from "lucide-react";
import {
  memo,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import type { Rect } from "../../spec/whiteboard-source.mjs";
import { wrapLines } from "../board-text";
import { SOFT } from "../tiles/soft";
import type { EditorController } from "./editor-controller";
import { EDITOR_LABELS } from "./editor-labels";
import type { ImageUploads, UploadTile } from "./image-uploads";
import { onScreen, place } from "./on-screen";
import { editorRenderProbe } from "./render-probe";

/** A failed tile's buttons; the canvas leaves their pointer and key events to them. */
export const UPLOAD_ACTION = "whiteboard-upload-action";

/**
 * The area of a failed tile: it covers what is under it, so the reason and the buttons can be read
 * over a picture or words. Stronger than `SOFT`, which would be the colour of a frame here.
 */
const OPAQUE =
  "color-mix(in oklab, var(--muted-foreground) 16%, var(--canvas))";

/** The ring's diameter; it shrinks with a small tile. */
const RING = 40;

export const UploadTiles = memo(function UploadTiles({
  uploads,
  controller,
  focusCanvas,
}: {
  uploads: ImageUploads;
  controller: EditorController;
  focusCanvas: () => void;
}) {
  const { store } = controller;
  const tiles = useSyncExternalStore(uploads.subscribe, uploads.getTiles);
  const camera = useSyncExternalStore(store.subscribeCamera, () =>
    uploads.getTiles().length > 0 ? store.getCamera() : null,
  );
  editorRenderProbe.on?.("uploads");
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab" && event.key !== "Escape") return;
    const buttons = [
      ...event.currentTarget.querySelectorAll<HTMLElement>(
        `[data-slot="${UPLOAD_ACTION}"]`,
      ),
    ];
    const at = buttons.findIndex((button) => button === event.target);
    const next =
      event.key === "Tab" ? buttons[at + (event.shiftKey ? -1 : 1)] : undefined;
    if (
      !next &&
      event.key === "Tab" &&
      !event.shiftKey &&
      !controller.onKey({ key: "Tab", shift: false, mod: false, alt: false })
    )
      return;
    event.preventDefault();
    if (next) next.focus();
    else focusCanvas();
  };
  return (
    <>
      {camera && tiles.length > 0 ? (
        <div
          data-slot="whiteboard-uploads"
          className="pointer-events-none absolute inset-0 overflow-hidden"
          onKeyDown={onKeyDown}
        >
          {tiles.map((tile) => (
            <Tile
              key={tile.id}
              tile={tile}
              box={onScreen(tile.box, camera)}
              onRetry={() => {
                focusCanvas();
                uploads.retry(tile.id);
              }}
              onRemove={() => {
                focusCanvas();
                uploads.remove(tile.id);
              }}
            />
          ))}
        </div>
      ) : null}
      {/* Always mounted, so a screen reader hears each failure as it is added. */}
      <div
        data-slot="whiteboard-upload-news"
        aria-live="polite"
        className="sr-only"
      >
        {tiles.map((tile) =>
          tile.state === "failed" ? (
            <p key={tile.id}>
              {[`${tile.name}:`, EDITOR_LABELS.imageFailed, tile.detail]
                .filter(Boolean)
                .join(" ")}
            </p>
          ) : null,
        )}
      </div>
    </>
  );
});

function Tile({
  tile,
  box,
  onRetry,
  onRemove,
}: {
  tile: UploadTile;
  box: Rect;
  onRetry: () => void;
  onRemove: () => void;
}) {
  const Failed = wordsFit(tile.detail, box) ? FailedWords : FailedIcons;
  return (
    <div
      role="group"
      aria-label={tile.name}
      data-slot="whiteboard-upload"
      data-state={tile.state}
      className="absolute top-0 left-0 flex items-center justify-center overflow-hidden rounded-sm"
      style={{
        ...place(box),
        background: tile.state === "failed" ? OPAQUE : SOFT,
      }}
    >
      {tile.state === "failed" ? (
        <Failed tile={tile} box={box} onRetry={onRetry} onRemove={onRemove} />
      ) : (
        <Ring tile={tile} size={Math.min(RING, box.w * 0.6, box.h * 0.6)} />
      )}
    </div>
  );
}

interface FailedProps {
  tile: UploadTile;
  box: Rect;
  onRetry: () => void;
  onRemove: () => void;
}

const coarse = () =>
  typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;

/** Whether `FailedWords` has room in `box`: the sizes are those of its classes. */
function wordsFit(detail: string | null, box: Rect): boolean {
  const [pad, icon, line, gap] = [24, 20, 20, 8];
  // The sentence and the two buttons stay on one line each.
  if (box.w < 208) return false;
  const lines = detail
    ? wrapLines(detail, Math.min(232, box.w - pad), 14, Infinity).length
    : 0;
  const reason = lines > 0 ? gap + lines * line : 0;
  const buttons = coarse() ? 44 : 32;
  return box.h >= pad + icon + gap + line + reason + gap + buttons;
}

function FailedWords({ tile, onRetry, onRemove }: FailedProps) {
  return (
    <div
      data-slot="whiteboard-upload-failed"
      data-form="words"
      className="flex flex-col items-center gap-2 p-3 text-center text-sm text-foreground"
    >
      <TriangleAlert
        className="size-5 shrink-0 text-warning-text"
        aria-hidden="true"
      />
      <p className="font-medium">{EDITOR_LABELS.imageFailed}</p>
      {tile.detail ? (
        <p className="max-w-58 text-muted-foreground">{tile.detail}</p>
      ) : null}
      <div className="flex gap-2">
        {tile.retryable ? (
          <Action onClick={onRetry}>{EDITOR_LABELS.imageRetry}</Action>
        ) : null}
        <Action onClick={onRemove}>{EDITOR_LABELS.imageRemove}</Action>
      </div>
    </div>
  );
}

/** The warning and bare icons, beside or under each other, made smaller where the tile is. */
function FailedIcons({ tile, box, onRetry, onRemove }: FailedProps) {
  const button = coarse() ? 44 : 32;
  const buttons = tile.retryable ? button * 2 : button;
  const fit = (w: number, h: number) =>
    Math.min(1, (box.w - 2) / w, (box.h - 2) / h);
  const column = fit(buttons, 20 + button);
  const row = fit(20 + buttons, button);
  const reason = [EDITOR_LABELS.imageFailed, tile.detail]
    .filter(Boolean)
    .join(" ");
  return (
    <TooltipProvider>
      <div
        data-slot="whiteboard-upload-failed"
        data-form="icons"
        className={cn(
          "flex shrink-0 items-center text-foreground",
          column >= row && "flex-col",
        )}
        style={{ transform: `scale(${Math.max(0, column, row)})` }}
      >
        <TriangleAlert
          className="size-5 shrink-0 text-warning-text"
          aria-hidden="true"
        />
        <div className="flex shrink-0">
          {tile.retryable ? (
            <IconAction
              label={EDITOR_LABELS.imageRetry}
              reason={reason}
              onClick={onRetry}
            >
              <RefreshCw aria-hidden="true" />
            </IconAction>
          ) : null}
          <IconAction
            label={EDITOR_LABELS.imageRemove}
            reason={reason}
            onClick={onRemove}
          >
            <Trash2 aria-hidden="true" />
          </IconAction>
        </div>
      </div>
    </TooltipProvider>
  );
}

function Action({
  onClick,
  children,
}: {
  onClick: () => void;
  children: string;
}) {
  return (
    <Button
      type="button"
      variant="secondary"
      size="sm"
      data-slot={UPLOAD_ACTION}
      // The plate's own gray is nearly the tile's in Dark.
      className="pointer-events-auto h-8 bg-foreground/15 whitespace-nowrap hover:bg-foreground/22 pointer-coarse:h-11"
      onClick={onClick}
    >
      {children}
    </Button>
  );
}

/** `WithTooltip` with a second line: the tile has no room to say why. */
function IconAction({
  label,
  reason,
  onClick,
  children,
}: {
  label: string;
  reason: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild aria-label={label}>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          data-slot={UPLOAD_ACTION}
          className="pointer-events-auto size-8 shrink-0 pointer-coarse:size-11"
          onClick={onClick}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="max-w-64">
        {label}
        <span className="block text-background/70">{reason}</span>
      </TooltipContent>
    </Tooltip>
  );
}

/** How much of the file is sent; at rest (no connection) it keeps its place in muted ink. */
function Ring({ tile, size }: { tile: UploadTile; size: number }) {
  const r = 17;
  const round = 2 * Math.PI * r;
  return (
    <div
      role="progressbar"
      aria-label={EDITOR_LABELS.imageUploading}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(tile.progress * 100)}
      style={{ width: size, height: size }}
    >
      <svg
        viewBox="0 0 40 40"
        className="size-full -rotate-90"
        aria-hidden="true"
        fill="none"
        strokeWidth={4}
      >
        <circle cx={20} cy={20} r={r} className="stroke-foreground/15" />
        <circle
          cx={20}
          cy={20}
          r={r}
          strokeLinecap="round"
          strokeDasharray={round}
          // A trace from the start, so the ring reads as one before the first bytes are sent.
          strokeDashoffset={round * (1 - Math.max(0.04, tile.progress))}
          className={cn(
            "transition-[stroke-dashoffset] duration-fast motion-reduce:transition-none",
            tile.state === "waiting"
              ? "stroke-muted-foreground"
              : "stroke-(--wb-selection)",
          )}
        />
      </svg>
    </div>
  );
}

/** "Waiting to upload 1 image", beside the status line, for as long as there is no connection. */
export const UploadsWaiting = memo(function UploadsWaiting({
  uploads,
  className,
}: {
  uploads: ImageUploads;
  className: string;
}) {
  const count = useSyncExternalStore(
    uploads.subscribe,
    () => uploads.getTiles().filter((tile) => tile.state === "waiting").length,
  );
  return (
    <p
      data-slot="whiteboard-uploads-waiting"
      role="status"
      className={cn(className, "min-w-0 empty:hidden")}
    >
      {count > 0 ? EDITOR_LABELS.imagesWaiting(count) : null}
    </p>
  );
});
