/**
 * DG-541: what a board's page knows and its canvas needs: the address links are made from and the
 * spot this visit's link names. `ManagedWhiteboard` provides it to the view and the editor alike; a
 * board drawn anywhere else (an old version, a preview) has none, and offers no link and no comment.
 */
import { toast } from "@elabs-ai/components-ui";
import { createContext, useContext } from "react";
import { registerContextAction } from "../interaction/context-actions";
import { AREA_LABEL, type BoardPlace } from "../interaction/context-targets";
import { copyLink } from "../io/document-controls";
import {
  toHash,
  writeWhiteboardScope,
  type WhiteboardScope,
} from "../routes/use-hash";
import type { Rect, WhiteboardBoard } from "../spec/whiteboard-source.mjs";
import { anchorOfPick, scopeOfPick, type BoardPick } from "./board-scope";
import type { PartUsesReader } from "./part-uses";
import { pickLabel } from "./pick-label";

export interface BoardPage {
  /** The page's document path, which a link carries. */
  path: string;
  title?: string;
  /** The spot an opened link names, until the board has been moved there. */
  scope: WhiteboardScope | null;
  onArrived: () => void;
  /** Shows who can open a link to a place on this board. */
  onShare?: () => void;
  /** Which documents show a frame or layout of this board. */
  uses?: PartUsesReader;
}

export const BoardPageContext = createContext<BoardPage | null>(null);

export const useBoardPage = (): BoardPage | null =>
  useContext(BoardPageContext);

export const PLACE_LABELS = Object.freeze({
  copyLink: "Copy link here",
  copied: "Link copied",
  audience: "Who can open this",
  copyFailed: "The link was not copied",
  copyFailedDetail: "Your browser did not allow access to the clipboard.",
  comment: "Add comment here",
  commentArea: "Comment on an area",
  /** An opened link's spot is not on the board any more. */
  missing: "The linked place is no longer on this whiteboard.",
  /** A comment whose object or frame is gone. */
  removed: "The commented item was removed.",
});

/** What the link and comment entries of a board's menu act on; `visible` is what is on screen. */
export function placeOf(
  page: BoardPage | null,
  board: WhiteboardBoard | null,
  pick: BoardPick,
  visible: Rect,
): BoardPlace | undefined {
  if (!page || !board) return undefined;
  return {
    path: page.path,
    title: page.title,
    onShare: page.onShare,
    scope: scopeOfPick(board, pick, visible),
    anchor: anchorOfPick(board, pick),
    label: pick.ids.length > 1 ? AREA_LABEL : pickLabel(board, pick.ids),
  };
}

async function copyPlace({
  path,
  scope,
  title,
  onShare,
}: BoardPlace): Promise<void> {
  const { origin, pathname } = window.location;
  try {
    await copyLink(
      `${origin}${pathname}${toHash({ kind: "doc", path, scope })}`,
      title,
    );
    toast.success(
      PLACE_LABELS.copied,
      onShare
        ? { action: { label: PLACE_LABELS.audience, onClick: onShare } }
        : {},
    );
  } catch {
    toast.error(PLACE_LABELS.copyFailed, {
      description: PLACE_LABELS.copyFailedDetail,
    });
  }
}

registerContextAction({
  id: "board-copy-link",
  group: "link",
  label: PLACE_LABELS.copyLink,
  board: true,
  when: ({ board }) =>
    !!board?.place && writeWhiteboardScope(board.place.scope) !== null,
  run: ({ board }) => {
    if (board?.place) void copyPlace(board.place);
  },
});
