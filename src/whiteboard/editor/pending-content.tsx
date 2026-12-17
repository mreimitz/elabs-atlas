/**
 * DG-536: what waits for its place to be confirmed (`EditorController.pending`), over the board and
 * not part of it: the new objects drawn pale where they will be, and a bar with their number and
 * "Cancel" and "Place". The bar stands where the ink bar does; the two are never there together.
 * The crop of an image waits the same way: the rest of its picture drawn pale around the image,
 * whose selection handles size the window, and a bar with "Cancel" and "Apply".
 *
 * The bar replaces no control: until its second button nothing is written, and the keys that answer it
 * (Enter, Escape) are not there on a touch screen. Its buttons are gray plates, because Done stays
 * the screen's one accent.
 *
 * Keyboard: Tab on the canvas goes to the bar, Escape there cancels as on the canvas. A pressed
 * button gives the focus back to the canvas.
 */
import { Button } from "@elabs-ai/components-ui";
import { memo, useId, useSyncExternalStore } from "react";
import type { Rect } from "../../spec/whiteboard-source.mjs";
import type {
  EditorController,
  Pending,
  PendingCrop,
} from "./editor-controller";
import { EDITOR_LABELS, menuShortcut } from "./editor-labels";
import { EditorShape } from "./editor-shapes";

/** The bar; the canvas leaves its pointer and key events to it. */
export const PENDING_BAR = "whiteboard-pending-bar";

const usePending = ({ pending }: EditorController) =>
  useSyncExternalStore(pending.subscribe, pending.get);

const outline = ({ x, y, w, h }: Rect) => `M${x} ${y}h${w}v${h}h${-w}Z`;

/** The picture outside the crop window; the image itself shows what is inside. */
function CropSurround({ picture, view: { whole, window } }: PendingCrop) {
  const clip = useId();
  return (
    <g data-slot="whiteboard-crop" opacity={0.4}>
      <clipPath id={clip}>
        <path d={outline(whole) + outline(window)} clipRule="evenodd" />
      </clipPath>
      <image
        href={picture.url}
        x={whole.x}
        y={whole.y}
        width={whole.w}
        height={whole.h}
        preserveAspectRatio="none"
        clipPath={`url(#${clip})`}
      />
    </g>
  );
}

/** What each kind says in the bar. */
function wordsOf(pending: Pending) {
  if (pending.kind === "crop") {
    const { name, cancel, apply, news } = EDITOR_LABELS.crop;
    return {
      bar: name,
      text: name,
      cancel,
      keep: apply,
      news: news(menuShortcut(["Mod"])),
    };
  }
  const { bar, count, cancel, place, news } = EDITOR_LABELS.stickies;
  const text = count(pending.items.length);
  return { bar, text, cancel, keep: place, news: news(text) };
}

/** The objects, inside the camera's group. */
export const PendingLayer = memo(function PendingLayer({
  controller,
}: {
  controller: EditorController;
}) {
  const pending = usePending(controller);
  if (!pending) return null;
  if (pending.kind === "crop") return <CropSurround {...pending} />;
  return (
    <g data-slot="whiteboard-pending" opacity={0.55}>
      {pending.items.map((item) => (
        <g key={item.id} data-ghost={item.id}>
          <EditorShape item={item} />
        </g>
      ))}
    </g>
  );
});

export const PendingBar = memo(function PendingBar({
  controller,
  focusCanvas,
}: {
  controller: EditorController;
  focusCanvas: () => void;
}) {
  const pending = usePending(controller);
  const words = pending && wordsOf(pending);
  const button = (label: string, slot: string, act: () => void) => (
    <Button
      type="button"
      variant="secondary"
      size="sm"
      data-slot={slot}
      className="h-8 pointer-coarse:h-11"
      onClick={() => {
        focusCanvas();
        act();
      }}
    >
      {label}
    </Button>
  );
  return (
    <>
      {words ? (
        <div
          role="group"
          aria-label={words.bar}
          data-slot={PENDING_BAR}
          className="pointer-events-auto absolute top-8 left-8 z-[3] flex cursor-default items-center gap-2 rounded-md bg-surface-elevated p-1 pl-3 text-sm text-foreground shadow-ring-sm"
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            focusCanvas();
            controller.dropPending();
          }}
        >
          <span className="mr-2 tabular-nums">{words.text}</span>
          {button(words.cancel, "whiteboard-pending-cancel", () =>
            controller.dropPending(),
          )}
          {button(words.keep, "whiteboard-pending-place", () =>
            controller.keepPending(),
          )}
        </div>
      ) : null}
      {/* Always mounted, so a screen reader hears that something waits and which keys answer. */}
      <p
        data-slot="whiteboard-pending-news"
        aria-live="polite"
        className="sr-only"
      >
        {words ? words.news : ""}
      </p>
    </>
  );
});
