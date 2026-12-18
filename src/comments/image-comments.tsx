/**
 * DG-218 — comments on an Image asset's picture, drawn with DG-207's shared marks and chips.
 * The page's comments host is the diagram page's (`DiagramComments`: binding, panel, toggle, C
 * and Shift+C, comment links); this adds the picture's side:
 *
 * - the marks: each `rect` thread a frame over its area of the picture, its chip in the gutter
 *   above or below the picture (`MarkOverlay`), mapped through `image-anchor.ts`;
 * - comment mode (C): a drag on the picture marks an area and opens the composer on it; Enter
 *   on the focused picture, or Shift+C, opens it on the whole picture.
 *
 * Only inside `PictureCommentsProvider` (the hosted Image asset page): the same picture in a
 * review, a version or a publication preview draws no comment and takes none.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { cn } from "@elabs-ai/components-ui";
import { AREA_LABEL } from "../interaction/context-targets";
import { canComment, setCommentMode, useCommentMode } from "./comment-mode";
import { CommentMarksProvider } from "./diagram-comments";
import {
  WHOLE_PICTURE,
  boxBetween,
  containedBox,
  imageAnchorOf,
  imageTargets,
} from "./image-anchor";
import { CHIP_HEIGHT, EDGE_MARGIN, GUTTER_GAP } from "./marks/chip-layout";
import { useCommentMarks } from "./marks/context";
import { MarkOverlay } from "./marks/mark-layer";
import type { Box, Point } from "./marks/types";
import { comments } from "./store";
import { useComments } from "./use-comments";

export const PICTURE_COMMENT_LABELS = { picture: "Picture" } as const;

/** Whether the picture inside takes comments (exported for its tests). */
export const PictureCommentsContext = createContext(false);

/** The hosted Image asset page: its picture draws and takes comments. */
export function PictureCommentsProvider({ children }: { children: ReactNode }) {
  return (
    <CommentMarksProvider>
      <PictureCommentsContext.Provider value={true}>
        {children}
      </PictureCommentsContext.Provider>
    </CommentMarksProvider>
  );
}

/** The picture (`children`, one `img`), with its comments when the page has them. */
export function CommentablePicture({
  label,
  children,
}: {
  /** The picture's name (its alt text), for the focusable picture in comment mode. */
  label: string;
  children: ReactNode;
}) {
  const enabled = useContext(PictureCommentsContext);
  if (!enabled) return <>{children}</>;
  return <PictureSurface label={label}>{children}</PictureSurface>;
}

/** Room above and below the picture for one row of chips. */
const GUTTER = GUTTER_GAP + CHIP_HEIGHT + EDGE_MARGIN;
/** Pixels a press moves before it is read as a drag (as on the canvas). */
const DRAG_THRESHOLD = 4;

interface Geometry {
  canvas: { width: number; height: number };
  picture: Box;
}

const sameGeometry = (a: Geometry | null, b: Geometry | null) =>
  JSON.stringify(a) === JSON.stringify(b);

function PictureSurface({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  const marks = useCommentMarks();
  const bound = useComments((s) => s.host !== null);
  const mode = useCommentMode();
  const surface = useRef<HTMLDivElement>(null);
  const [geometry, setGeometry] = useState<Geometry | null>(null);
  const drawing =
    marks.visible && marks.threads.some((t) => t.anchor.kind === "rect");

  const measure = useCallback(() => {
    const element = surface.current;
    const image = element?.querySelector("img");
    if (!element || !image) return;
    const outer = element.getBoundingClientRect();
    const inner = image.getBoundingClientRect();
    const picture = containedBox(
      {
        x: inner.left - outer.left,
        y: inner.top - outer.top,
        width: inner.width,
        height: inner.height,
      },
      { width: image.naturalWidth, height: image.naturalHeight },
    );
    const next = picture
      ? { canvas: { width: outer.width, height: outer.height }, picture }
      : null;
    setGeometry((current) => (sameGeometry(current, next) ? current : next));
  }, []);

  useLayoutEffect(() => {
    measure();
    const element = surface.current;
    const image = element?.querySelector("img");
    if (!element) return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    if (image) observer.observe(image);
    image?.addEventListener("load", measure);
    return () => {
      observer.disconnect();
      image?.removeEventListener("load", measure);
    };
  }, [measure, drawing]);

  const targets = useMemo(
    () => (geometry ? imageTargets(marks.threads, geometry.picture) : []),
    [marks.threads, geometry],
  );

  // A drag in comment mode, in pixels of the surface; the marked area stays shown while its
  // comment is being written.
  const drag = useRef<{ from: Point; moved: boolean } | null>(null);
  const [area, setArea] = useState<Box | null>(null);
  const composingArea = useComments((s) => s.composer?.anchor.kind === "rect");
  useEffect(() => {
    if (!composingArea && drag.current === null) setArea(null);
  }, [composingArea]);

  const at = (event: PointerEvent<HTMLDivElement>): Point => {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };
  const taking = mode && bound;
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!taking || event.button !== 0 || event.pointerType === "touch") return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    drag.current = { from: at(event), moved: false };
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current) return;
    const point = at(event);
    if (
      !current.moved &&
      Math.hypot(point.x - current.from.x, point.y - current.from.y) <
        DRAG_THRESHOLD
    )
      return;
    current.moved = true;
    setArea(boxBetween(current.from, point));
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    drag.current = null;
    if (!current?.moved) return;
    const marked = boxBetween(current.from, at(event));
    const anchor =
      geometry && canComment() ? imageAnchorOf(marked, geometry.picture) : null;
    // An area wholly beside the picture has no place: the rectangle goes, the mode stays.
    if (!anchor) {
      setArea(null);
      return;
    }
    setArea(marked);
    setCommentMode(false);
    comments.startComposer(anchor, AREA_LABEL);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!taking || event.key !== "Enter" || !canComment()) return;
    event.preventDefault();
    setCommentMode(false);
    comments.startComposer(WHOLE_PICTURE, AREA_LABEL);
  };

  return (
    <div
      ref={surface}
      data-comment-picture=""
      data-comment-mode={taking ? "on" : undefined}
      role="group"
      aria-label={label || PICTURE_COMMENT_LABELS.picture}
      tabIndex={bound ? 0 : undefined}
      className={cn(
        "relative rounded-md focus-ring",
        taking && "cursor-crosshair touch-none select-none",
      )}
      style={
        drawing ? { paddingTop: GUTTER, paddingBottom: GUTTER } : undefined
      }
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onKeyDown={onKeyDown}
      // The browser's own picture drag would take the press from the marked area.
      onDragStart={taking ? (event) => event.preventDefault() : undefined}
    >
      {children}
      {drawing && geometry ? (
        <MarkOverlay
          marks={marks}
          targets={targets}
          sheet={geometry.picture}
          canvas={geometry.canvas}
        />
      ) : null}
      {area ? (
        <div
          aria-hidden="true"
          data-slot="area-marquee"
          data-diagram-export="exclude"
          className="pointer-events-none absolute z-[5] border-2 border-dashed border-warning bg-warning/10"
          style={{
            left: area.x,
            top: area.y,
            width: area.width,
            height: area.height,
          }}
        />
      ) : null}
    </div>
  );
}
