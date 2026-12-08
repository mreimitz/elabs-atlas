/** DG-580: a new whiteboard, its scene fitted on the board's own dot paper. */
import { useEffect, useMemo, useRef } from "react";
import { DotPaper } from "../../../ground/dot-paper";
import {
  BOARD_MASK_UNIT,
  BOARD_REPAINT_MS,
  EMPTY_BOARD_AREA,
  paintGround,
} from "../../../ground/ground-painter";
import { sceneOfText } from "../../../whiteboard/scene";
import { sceneHaloRects } from "../../../whiteboard/scene-halo";
import {
  fitTransform,
  transformAttribute,
} from "../../../whiteboard/view-transform";
import { BOARD_INK, SceneShape } from "../../../whiteboard/whiteboard-view";
import { PreviewPicture, useSize, type PreviewProps } from "./picture";

export default function WhiteboardPreview({ text, onSettled }: PreviewProps) {
  const [board, size] = useSize<HTMLDivElement>();
  const paper = useRef<SVGSVGElement>(null);
  const read = useMemo(() => sceneOfText(text), [text]);
  const scene = read.ok ? read.scene : null;
  const transform = fitTransform(
    scene?.home ?? null,
    size.width,
    size.height,
    20,
  );
  const { x, y, k } = transform;
  useEffect(() => {
    if (!paper.current || !scene) return;
    const painter = paintGround(paper.current, {
      empty: EMPTY_BOARD_AREA,
      every: BOARD_REPAINT_MS,
      unit: BOARD_MASK_UNIT,
    });
    painter.camera(x, y, k);
    painter.boxes(sceneHaloRects(scene));
    return () => painter.dispose();
  }, [scene, x, y, k]);
  return (
    <PreviewPicture
      type="whiteboard"
      text={text}
      failed={!scene}
      settled={size.width > 0}
      onSettled={onSettled}
    >
      <div
        ref={board}
        className="absolute inset-0 isolate overflow-hidden bg-canvas"
        style={BOARD_INK}
      >
        <DotPaper ref={paper} gap={16} size={1.25} />
        <svg className="absolute inset-0 size-full" aria-hidden="true">
          <g transform={transformAttribute(transform)}>
            {scene?.items.map((item) => (
              <SceneShape key={item.id} item={item} />
            ))}
          </g>
        </svg>
      </div>
    </PreviewPicture>
  );
}
