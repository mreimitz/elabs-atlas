/**
 * DG-541: one version of a board as a picture, for the previews of old versions and the review
 * pages. Placed content shows as it is today; the board itself is that version's exact text.
 */
import { useMemo } from "react";
import { StatePanel } from "@elabs-ai/components-ui";
import { sceneOfText } from "../scene";
import { TileProvider } from "../tiles/tile-provider";
import { BoardPane, useBoardCamera } from "./board-pane";
import { BOARD_COMPARE_LABELS } from "./compare-labels";

export default function BoardPicture({
  boardId,
  text,
  label,
}: {
  /** The board's document; without it placed content keeps its placeholder. */
  boardId?: string;
  text: string;
  label: string;
}) {
  const read = useMemo(() => sceneOfText(text), [text]);
  const scene = read.ok ? read.scene : null;
  const camera = useBoardCamera(scene?.home ?? null);
  if (!scene)
    return (
      <StatePanel
        kind="error"
        title={BOARD_COMPARE_LABELS.unreadable}
        data-slot="board-picture-unreadable"
      />
    );
  const pane = (
    <BoardPane
      scene={scene}
      label={label}
      camera={camera}
      measured
      control
      className="size-full"
    />
  );
  return boardId ? <TileProvider boardId={boardId}>{pane}</TileProvider> : pane;
}
