/**
 * DG-540: a still picture of one part of a board (`box`, in board units), for a document's
 * `::whiteboard` figure, its lightbox and the picker's preview. Nothing on it moves or answers a
 * pointer. The box fills the picture, as a walkthrough step fills the stage (`stageTransform`);
 * the picture keeps the box's shape within `MIN_ASPECT` and `MAX_ASPECT` (`picture-aspect.ts`), so a very tall or
 * very wide part gets canvas beside it instead of a figure taller than the page.
 *
 * The camera is set on `<g data-slot="whiteboard-camera">` as the board view sets it, so the
 * board's placements (inside a `TileProvider`) learn where they are on the screen and read their
 * access-checked previews only when near (DG-537): a restricted source is the tile placeholder.
 */
import {
  useLayoutEffect,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import type { Rect } from "../spec/whiteboard-source.mjs";
import { pictureAspect } from "./picture-aspect";
import type { Scene } from "./scene";
import {
  fitTransform,
  stageTransform,
  transformAttribute,
  type ViewTransform,
} from "./view-transform";
import { BOARD_INK, SceneShape } from "./whiteboard-view";

export function BoardCropPicture({
  scene,
  box,
  label,
  className,
  style,
  overlay,
}: {
  readonly scene: Scene;
  /** The part shown; null for an empty board. */
  readonly box: Rect | null;
  /** The picture's accessible name; none: the picture is decoration beside its own text. */
  readonly label?: string;
  readonly className?: string;
  /** Overrides of the picture's own style (a lightbox sets its size). */
  readonly style?: CSSProperties;
  /**
   * Drawn over the picture once it has a size, with the camera that places the board on it (a
   * board point `p` is at `p * k + (x, y)`): the picker's selected area and its handles.
   */
  readonly overlay?: (transform: ViewTransform) => ReactNode;
}) {
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    if (!element) return;
    const measure = () =>
      setSize({ width: element.clientWidth, height: element.clientHeight });
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  const transform = box
    ? stageTransform(box, size.width, size.height)
    : fitTransform(null, size.width, size.height);
  return (
    <div
      ref={setElement}
      data-slot="board-crop-picture"
      data-box={box ? `${box.x},${box.y},${box.w},${box.h}` : undefined}
      role={label ? "img" : undefined}
      aria-label={label}
      className={["relative w-full overflow-hidden bg-canvas", className]
        .filter(Boolean)
        .join(" ")}
      style={{ ...BOARD_INK, aspectRatio: pictureAspect(box), ...style }}
    >
      {size.width > 0 ? (
        <svg className="absolute inset-0 size-full" aria-hidden="true">
          <g
            data-slot="whiteboard-camera"
            transform={transformAttribute(transform)}
          >
            {scene.items.map((item) => (
              <SceneShape key={item.id} item={item} />
            ))}
          </g>
        </svg>
      ) : null}
      {size.width > 0 && overlay ? overlay(transform) : null}
    </div>
  );
}
