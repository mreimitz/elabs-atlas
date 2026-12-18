/**
 * DG-541: a board's comments on its canvas. Each open thread is a pin of constant size at its
 * target's top right corner, pins closer than 24 px share one; a thread whose object or frame is
 * gone keeps a dashed pin where that was last. An area's rectangle is drawn while its thread is open
 * or being written. Opening a thread anywhere brings its place into view.
 *
 * A new one starts from the board's menu, from Shift+C on the selection, or in comment mode: a click
 * takes the object under it, a drag marks an area.
 */
import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import {
  COMMENT_ACTION_LABELS,
  canComment,
  commentModeOn,
  setCommentMode,
  useCommentMode,
} from "../comments/comment-mode";
import { holdFocus } from "../comments/hold-focus";
import {
  CLUSTER_SIZE,
  clusterTargets,
  clusterWidth,
} from "../comments/marks/chip-layout";
import { CommentCluster } from "../comments/marks/comment-chip";
import type { CommentAnchor, WhiteboardAnchor } from "../comments/model";
import { boardThreads, comments } from "../comments/store";
import { useComments } from "../comments/use-comments";
import { registerContextAction } from "../interaction/context-actions";
import { AREA_LABEL } from "../interaction/context-targets";
import { useCommentKeys, type CommentKeys } from "../shell/keymap";
import type {
  Point,
  Rect,
  WhiteboardBoard,
} from "../spec/whiteboard-source.mjs";
import { PLACE_LABELS } from "./board-page";
import type { BoardPlacesProps } from "./board-places";
import {
  anchorOfPick,
  anchorPlace,
  boardRect,
  type BoardPick,
} from "./board-scope";
import { clickSelection, dragRect } from "./editor/editor-commands";
import { pickLabel } from "./pick-label";
import type { ViewTransform } from "./view-transform";

/** How far a press moves before it draws an area. */
const DRAG_PX = 4;
/** How much of a pin lies over its target's corner. */
const PIN_OVER = 10;

/** What a press at `point` is on: the object there, also a locked one, else the bare board. */
export function pickAt(board: WhiteboardBoard, point: Point): BoardPick {
  const hit = clickSelection(board, point);
  const id = hit.ids[0] ?? hit.excluded[0]?.id;
  return { ids: id === undefined ? [] : [id], point };
}

function commentOn(board: WhiteboardBoard | null, pick: BoardPick | null) {
  if (!board || !pick || !canComment()) return;
  comments.startComposer(
    anchorOfPick(board, pick),
    pick.ids.length > 1 ? AREA_LABEL : pickLabel(board, pick.ids),
  );
}

function registerBoardComments(): () => void {
  const removals = [
    registerContextAction({
      id: "board-comment",
      group: "comment",
      label: PLACE_LABELS.comment,
      board: true,
      when: ({ board }) => !!board?.place && canComment(),
      run: ({ board }) => {
        if (board?.place)
          comments.startComposer(board.place.anchor, board.place.label);
      },
    }),
    registerContextAction({
      id: "board-comment-area",
      group: "comment",
      label: PLACE_LABELS.commentArea,
      board: true,
      when: ({ board }) => !!board?.place && canComment(),
      run: () => setCommentMode(true),
    }),
    registerContextAction({
      id: "board-reattach-comment",
      group: "comment",
      label: COMMENT_ACTION_LABELS.reattach,
      board: true,
      when: ({ board }) =>
        !!board?.place && comments.store.get().reattaching !== null,
      run: ({ board }) => {
        if (board?.place)
          void comments.reattach(board.place.anchor, board.place.label);
      },
    }),
  ];
  return () => removals.forEach((remove) => remove());
}

const isBoard = (
  anchor: CommentAnchor | undefined,
): anchor is WhiteboardAnchor => anchor?.kind === "whiteboard";

/** An area's rectangle while its thread is open, being written or being drawn. */
function Area({ rect, camera }: { rect: Rect; camera: ViewTransform }) {
  return (
    <div
      data-slot="whiteboard-comment-area"
      aria-hidden="true"
      className="absolute border border-dashed border-(--wb-selection)"
      style={{
        left: camera.x + rect.x * camera.k,
        top: camera.y + rect.y * camera.k,
        width: rect.w * camera.k,
        height: rect.h * camera.k,
      }}
    />
  );
}

/** The pins, laid out once per zoom: a pan only moves the layer they are in. */
function Pins({ board, k }: { board: WhiteboardBoard | null; k: number }) {
  const state = useComments((s) => s);
  const pins = useMemo(() => {
    const targets = boardThreads(state).flatMap((thread) => {
      const place = isBoard(thread.anchor)
        ? anchorPlace(board, thread.anchor)
        : null;
      if (!place) return [];
      const { x, y, w } = place.box;
      const box = { x: (x + w) * k, y: y * k, width: 0, height: 0 };
      return [{ thread, kind: "frame" as const, box, gone: place.gone }];
    });
    const gone = new Set(
      targets.filter((entry) => entry.gone).map(({ thread }) => thread.id),
    );
    return clusterTargets(targets).map((group) => ({
      threads: group.map((target) => target.thread),
      at: group[0]!.box,
      gone: group.every((target) => gone.has(target.thread.id)),
    }));
  }, [state, board, k]);
  return pins.map(({ threads, at, gone }) => (
    <CommentCluster
      key={threads[0]!.id}
      threads={threads}
      x={at.x - PIN_OVER}
      y={at.y - CLUSTER_SIZE + PIN_OVER}
      width={clusterWidth(threads.length)}
      height={CLUSTER_SIZE}
      focused={threads.some((thread) => thread.id === state.focusedThreadId)}
      gone={gone ? PLACE_LABELS.removed : undefined}
      onOpenMany={(ids) =>
        ids.length === 1
          ? comments.openThread(ids[0]!)
          : comments.openThreads(ids)
      }
      onFocus={(id) => comments.focus(id)}
    />
  ));
}

/** Comment mode: the next click takes what is under it, a drag marks an area. */
function CommentModeLayer({
  board,
  camera,
  canvas,
  pick,
}: Pick<BoardPlacesProps, "board" | "camera" | "canvas" | "pick">) {
  const layer = useRef<HTMLDivElement | null>(null);
  const [drag, setDrag] = useState<{ from: Point; to: Point } | null>(null);
  // The layer has the keys while it is there, so Escape leaves the mode and not a selection; the
  // menu that started the mode hands its focus back later.
  useEffect(() => {
    const board = canvas.current;
    const element = layer.current;
    const release = holdFocus(
      () => element,
      () => element,
      undefined,
      undefined,
      { preventScroll: true },
    );
    return () => {
      release();
      if (
        document.activeElement === element ||
        document.activeElement === document.body
      )
        board?.focus({ preventScroll: true });
    };
  }, [canvas]);
  const at = (event: PointerEvent<HTMLDivElement>): Point => {
    const { left, top } = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - left, y: event.clientY - top };
  };
  const toBoard = ({ x, y }: Point): Point => ({
    x: (x - camera.x) / camera.k,
    y: (y - camera.y) / camera.k,
  });
  const area =
    drag &&
    Math.hypot(drag.to.x - drag.from.x, drag.to.y - drag.from.y) >= DRAG_PX
      ? dragRect(toBoard(drag.from), toBoard(drag.to))
      : null;
  return (
    <div
      ref={layer}
      data-slot="whiteboard-comment-mode"
      tabIndex={-1}
      className="pointer-events-auto absolute inset-0 cursor-crosshair touch-none outline-none"
      onPointerDown={(event) => {
        if (event.button !== 0 || drag) return;
        event.currentTarget.setPointerCapture?.(event.pointerId);
        setDrag({ from: at(event), to: at(event) });
      }}
      onPointerMove={(event) => {
        if (drag) setDrag({ from: drag.from, to: at(event) });
      }}
      onPointerCancel={() => setDrag(null)}
      onPointerUp={() => {
        if (!drag) return;
        setDrag(null);
        if (area && canComment())
          comments.startComposer(
            { kind: "whiteboard", rect: boardRect(area) },
            AREA_LABEL,
          );
        else if (board) commentOn(board, pickAt(board, toBoard(drag.from)));
        setCommentMode(false);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Enter") return;
        event.preventDefault();
        commentOn(board, pick());
        setCommentMode(false);
      }}
    >
      {area ? <Area rect={area} camera={camera} /> : null}
    </div>
  );
}

export function BoardComments(props: BoardPlacesProps) {
  const { board, camera, reveal, commentKey } = props;
  const mode = useCommentMode();
  const latest = useRef(props);
  useEffect(() => {
    latest.current = props;
  });
  useEffect(() => {
    const remove = registerBoardComments();
    return () => {
      remove();
      setCommentMode(false);
    };
  }, []);
  const keys = useMemo<CommentKeys>(
    () => ({
      toggleMode: () => {
        if (commentKey) setCommentMode(!commentModeOn() && canComment());
      },
      commentOn: () => {
        setCommentMode(false);
        commentOn(latest.current.board, latest.current.pick());
      },
    }),
    [commentKey],
  );
  useCommentKeys(keys);

  const visible = useComments((s) => s.visible && s.host !== null);
  const open = useComments((s) => {
    const thread = s.threads.find((entry) => entry.id === s.openThreadId);
    return isBoard(thread?.anchor) ? thread : undefined;
  });
  const composing = useComments((s) => s.composer?.anchor);
  const anchor = isBoard(composing) ? composing : open?.anchor;
  // The thread a person opens comes into view once; their own moves are theirs after that.
  const openId = open?.id;
  const show = useRef(reveal);
  useEffect(() => {
    show.current = reveal;
  });
  useEffect(() => {
    const thread = comments.store
      .get()
      .threads.find((entry) => entry.id === openId);
    const place = isBoard(thread?.anchor)
      ? anchorPlace(latest.current.board, thread.anchor)
      : null;
    if (place) show.current(place.box);
  }, [openId]);

  return (
    <>
      {visible && isBoard(anchor) && "rect" in anchor ? (
        <Area rect={anchor.rect} camera={camera} />
      ) : null}
      <div
        data-slot="whiteboard-comment-pins"
        className="absolute left-0 top-0 size-0"
        style={{ transform: `translate(${camera.x}px, ${camera.y}px)` }}
      >
        <Pins board={board} k={camera.k} />
      </div>
      {mode ? <CommentModeLayer {...props} /> : null}
    </>
  );
}
