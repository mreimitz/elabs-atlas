/**
 * DG-540: the drawing of a board placed in a document (`::whiteboard`), from the pinned
 * revision's text: the part its `scope` names (`embedCrop`), a still picture with the board's
 * access-checked previews (`BoardCropPicture` in a `TileProvider`), and under it the steps of a
 * `steps:` scope in the order written (several are numbered); and the same picture alone, as the
 * lightbox draws it (`WhiteboardLightboxPicture`). Its own file so the board's code
 * loads only when a document places a board: the entry hands its loader to
 * `whiteboard-sheet-slot.tsx`, which loads it lazily.
 */
import { Text } from "@elabs-ai/components-ui";
import { useEffect, useMemo, type ReactNode } from "react";
import type { BoardScope } from "../../spec/whiteboard-embed-scope.mjs";
import { BoardCropPicture } from "../../whiteboard/board-crop-picture";
import { embedCrop, type EmbedCrop } from "../../whiteboard/embed-crop";
import { sceneOfText, type Scene } from "../../whiteboard/scene";
import { TileProvider } from "../../whiteboard/tiles/tile-provider";

export interface ReadBoard {
  readonly scene: Scene;
  readonly crop: EmbedCrop;
}

/** The board in `text` and the part `scope` names on it; null when the text is no board. */
export function readBoard(
  text: string,
  scope: BoardScope | null | undefined,
): ReadBoard | null {
  const result = sceneOfText(text);
  if (!result.ok || !result.scene.board) return null;
  const { scene } = result;
  return { scene, crop: embedCrop(scene.board!, scene.home, scope) };
}

export interface WhiteboardFigureSheetProps {
  readonly text: string;
  readonly scope: BoardScope | null;
  readonly boardId: string;
  /** Set when the document shows the board's publication: its placements show approved. */
  readonly publicationId: string | null;
  /** The picture's accessible name. */
  readonly label: string;
  /** Drawn in place of a board the text does not hold. */
  readonly invalid: ReactNode;
  /** Drawn in place of a scope the board no longer has. */
  readonly removed: ReactNode;
}

export default function WhiteboardFigureSheet({
  text,
  scope,
  boardId,
  publicationId,
  label,
  invalid,
  removed,
}: WhiteboardFigureSheetProps) {
  const read = useMemo(() => readBoard(text, scope), [text, scope]);
  if (!read) return <>{invalid}</>;
  const { scene, crop } = read;
  if (crop.removed) return <>{removed}</>;
  return (
    <>
      <TileProvider
        boardId={boardId}
        publicationId={publicationId}
        approved={publicationId !== null}
      >
        <BoardCropPicture
          scene={scene}
          box={crop.box}
          label={label}
          className="rounded-md"
        />
      </TileProvider>
      {crop.steps.length === 1 ? (
        <div
          data-slot="whiteboard-figure-steps"
          className="flex flex-col gap-0.5"
        >
          <Text as="span" className="font-medium break-words">
            {crop.steps[0]!.name}
          </Text>
          {crop.steps[0]!.caption ? (
            <Text as="span" className="break-words text-muted-foreground">
              {crop.steps[0]!.caption}
            </Text>
          ) : null}
        </div>
      ) : crop.steps.length > 1 ? (
        <ol
          data-slot="whiteboard-figure-steps"
          className="m-0 flex list-decimal flex-col gap-1.5 ps-5"
        >
          {crop.steps.map((step) => (
            <li key={step.id} data-step={step.id} className="ps-1">
              <Text as="span" className="block font-medium break-words">
                {step.name}
              </Text>
              {step.caption ? (
                <Text
                  as="span"
                  className="block break-words text-muted-foreground"
                >
                  {step.caption}
                </Text>
              ) : null}
            </li>
          ))}
        </ol>
      ) : null}
    </>
  );
}

export interface WhiteboardLightboxProps {
  readonly text: string;
  readonly scope: BoardScope | null;
  readonly boardId: string;
  readonly publicationId: string | null;
  readonly label: string;
  /** The part's own size, in board units: the lightbox fits and zooms it. */
  readonly onSize: (size: { width: number; height: number }) => void;
  /** Drawn in place of a board or scope that no longer reads. */
  readonly fallback: ReactNode;
}

/** The figure's picture alone, filling the lightbox's zoomed box (its steps stay in the page). */
export function WhiteboardLightboxPicture({
  text,
  scope,
  boardId,
  publicationId,
  label,
  onSize,
  fallback,
}: WhiteboardLightboxProps) {
  const read = useMemo(() => readBoard(text, scope), [text, scope]);
  const box = read && !read.crop.removed ? read.crop.box : null;
  useEffect(() => {
    if (box) onSize({ width: box.w, height: box.h });
  }, [box, onSize]);
  if (!read || read.crop.removed) return <>{fallback}</>;
  return (
    <TileProvider
      boardId={boardId}
      publicationId={publicationId}
      approved={publicationId !== null}
    >
      <BoardCropPicture
        scene={read.scene}
        box={read.crop.box}
        label={label}
        className="size-full"
      />
    </TileProvider>
  );
}
