/**
 * DG-541: two versions of a board side by side under one camera. Added things are outlined green,
 * changed ones amber, removed ones red and dashed: over the thing on the left, at its old place on
 * the right. Each outline carries its change's icon, so color is never the only sign; the list
 * under the panes names every mark and is what J and K step through.
 *
 * Where `onRestore` is given, the removed objects on the left are buttons (a click, or Tab and
 * Space, in outline order), and "Restore selected" brings the picked ones back.
 */
import { useEffect, useMemo, useState } from "react";
import { Check, Minus, Pencil, Plus } from "lucide-react";
import { Badge, Button, StatePanel, Text, cn } from "@elabs-ai/components-ui";
import {
  COMPARE_BADGE,
  COMPARE_MARK_CLASS,
  COMPARE_TEXT,
} from "../../history/compare/compare-marks";
import type { Rect } from "../../spec/whiteboard-source.mjs";
import type { Scene } from "../scene";
import { TileProvider } from "../tiles/tile-provider";
import type { ViewTransform } from "../view-transform";
import { BoardPane, useBoardCamera, type BoardCamera } from "./board-pane";
import { compareBoards, sharedHome, type BoardMark } from "./board-marks";
import { BOARD_COMPARE_LABELS } from "./compare-labels";

const ICONS = { added: Plus, changed: Pencil, removed: Minus } as const;
/** Screen pixels between a thing and its outline. */
const GAP = 4;
/** The smallest side of a mark that can be picked, in screen pixels. */
const TARGET = 24;

export interface BoardSide {
  readonly text: string;
  /** "Left", or what the version is. */
  readonly name: string;
  /** When it was saved, where that says something. */
  readonly when?: string;
}

/** Where a mark's outline is drawn on the pane. */
function outlineAt(box: Rect, t: ViewTransform) {
  const side = (from: number, length: number, shift: number) => {
    const size = Math.max(length * t.k + 2 * GAP, TARGET);
    return { start: (from + length / 2) * t.k + shift - size / 2, size };
  };
  const x = side(box.x, box.w, t.x);
  const y = side(box.y, box.h, t.y);
  return { left: x.start, top: y.start, width: x.size, height: y.size };
}

function MarkChip({
  change,
  picked = false,
}: {
  change: BoardMark["change"];
  picked?: boolean;
}) {
  const Icon = picked ? Check : ICONS[change];
  return (
    <span
      aria-hidden="true"
      className={cn(
        "absolute -top-2 -left-2 grid size-4 place-items-center rounded-full bg-surface-elevated shadow-ring-sm",
        COMPARE_TEXT[change],
      )}
    >
      <Icon className="size-3" strokeWidth={2.5} />
    </span>
  );
}

function Pane({
  side,
  scene,
  marks,
  place,
  camera,
  current,
  picked,
  onPick,
  right = false,
  alone,
}: {
  side: BoardSide;
  scene: Scene | null;
  marks: readonly BoardMark[];
  place: (mark: BoardMark) => Rect | null;
  camera: BoardCamera;
  current: string | null;
  picked?: ReadonlySet<string>;
  onPick?: (id: string) => void;
  right?: boolean;
  /** The other version could not be drawn: this pane carries the camera and its control. */
  alone: boolean;
}) {
  const label = side.when ? `${side.name}: ${side.when}` : side.name;
  return (
    <section
      data-slot="board-compare-pane"
      data-side={right ? "right" : "left"}
      aria-label={label}
      className="flex min-w-0 flex-col gap-2"
    >
      <h4 className="font-medium">
        {side.name}
        {side.when ? (
          <span className="ms-2 font-normal text-muted-foreground">
            {side.when}
          </span>
        ) : null}
      </h4>
      <div
        className={cn(
          "h-[min(28rem,60dvh)] min-w-0 overflow-hidden rounded-md border border-border",
          COMPARE_MARK_CLASS,
        )}
      >
        {scene ? (
          <BoardPane
            scene={scene}
            label={label}
            camera={camera}
            measured={!right || alone}
            control={right || alone}
            className="size-full"
          >
            {marks.map((mark) => {
              const box = place(mark);
              if (!box) return null;
              const shared = {
                "data-compare-mark": mark.change,
                "data-compare-current": current === mark.id ? "" : undefined,
                "data-mark-id": mark.id,
                style: outlineAt(box, camera.transform),
              };
              const on = picked?.has(mark.id) ?? false;
              return onPick && mark.object && mark.change === "removed" ? (
                <button
                  key={mark.id}
                  type="button"
                  {...shared}
                  aria-pressed={on}
                  aria-label={BOARD_COMPARE_LABELS.mark("removed", mark.name)}
                  className="absolute cursor-pointer rounded-sm hover:bg-destructive/10 focus-visible:ring-2 focus-visible:ring-(--wb-selection) focus-visible:ring-offset-4 aria-pressed:bg-destructive/20"
                  onClick={() => onPick(mark.id)}
                  onFocus={() => camera.reveal(box)}
                >
                  <MarkChip change="removed" picked={on} />
                </button>
              ) : (
                <div
                  key={mark.id}
                  {...shared}
                  aria-hidden="true"
                  className="pointer-events-none absolute rounded-sm"
                >
                  <MarkChip change={mark.change} />
                </div>
              );
            })}
          </BoardPane>
        ) : (
          <StatePanel kind="error" title={BOARD_COMPARE_LABELS.unreadable} />
        )}
      </div>
    </section>
  );
}

const before = (mark: BoardMark) => mark.before;
/** On the right a removed thing leaves its outline at its old place. */
const after = (mark: BoardMark) => mark.after ?? mark.before;

export default function BoardCompare({
  boardId,
  left,
  right,
  current = -1,
  busy = false,
  onRestore,
}: {
  boardId: string;
  left: BoardSide;
  right: BoardSide;
  /** The mark J and K stopped on (an index into the list). */
  current?: number;
  /** A restore is on its way. */
  busy?: boolean;
  /** Brings the picked objects of the left version back; absent: nothing can be picked. */
  onRestore?: (ids: string[]) => void;
}) {
  const comparison = useMemo(
    () => compareBoards(left.text, right.text),
    [left.text, right.text],
  );
  const home = useMemo(() => sharedHome(comparison), [comparison]);
  const camera = useBoardCamera(home);
  const { marks } = comparison;
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => setPicked(new Set()), [comparison]);
  const offered =
    onRestore !== undefined &&
    marks.some((mark) => mark.change === "removed" && mark.object);

  const at = marks[current];
  const { reveal } = camera;
  useEffect(() => {
    const box = at && after(at);
    if (box) reveal(box);
  }, [at, reveal]);

  const pick = (id: string) =>
    setPicked((held) => {
      const next = new Set(held);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const shared = { camera, marks, current: at?.id ?? null };
  return (
    <TileProvider boardId={boardId}>
      <div data-slot="board-compare" className="flex min-w-0 flex-col gap-4">
        <div className="grid gap-4 md:grid-cols-2">
          <Pane
            {...shared}
            side={left}
            alone={comparison.right === null}
            scene={comparison.left}
            place={before}
            picked={picked}
            onPick={offered ? pick : undefined}
          />
          <Pane
            {...shared}
            side={right}
            alone={comparison.left === null}
            scene={comparison.right}
            place={after}
            right
          />
        </div>
        {offered ? (
          <div className="flex flex-wrap items-center gap-3">
            <Button
              size="sm"
              // DG-541 craft review: the one action here, so it is the primary one.
              data-slot="board-compare-restore"
              disabled={picked.size === 0 || busy}
              onClick={() =>
                onRestore(
                  marks
                    .filter((mark) => picked.has(mark.id))
                    .map((mark) => mark.id),
                )
              }
            >
              {BOARD_COMPARE_LABELS.restore(picked.size)}
            </Button>
            <Text variant="meta" tone="muted">
              {BOARD_COMPARE_LABELS.pick}
            </Text>
          </div>
        ) : null}
        {marks.length === 0 ? (
          <Text tone="muted">
            {comparison.unplaced === 0
              ? BOARD_COMPARE_LABELS.none
              : BOARD_COMPARE_LABELS.unplaced(comparison.unplaced)}
          </Text>
        ) : (
          <section
            aria-label={BOARD_COMPARE_LABELS.legend}
            className="flex min-w-0 flex-col gap-1"
          >
            <h3 className="font-medium">{BOARD_COMPARE_LABELS.legend}</h3>
            <ul className="flex flex-wrap gap-2">
              {marks.map((mark, index) => {
                const Icon = ICONS[mark.change];
                return (
                  <li
                    key={`${mark.change}:${mark.id}`}
                    data-change-item=""
                    data-change={mark.change}
                    data-element-id={mark.id}
                    data-current={current === index}
                    tabIndex={-1}
                    className="focus-ring max-w-full rounded-md data-[current=true]:ring-2 data-[current=true]:ring-foreground data-[current=true]:ring-offset-2"
                  >
                    <Badge
                      variant={COMPARE_BADGE[mark.change]}
                      className="max-w-full"
                    >
                      <Icon aria-hidden="true" />
                      <span className="max-w-64 truncate">
                        {BOARD_COMPARE_LABELS.mark(mark.change, mark.name)}
                      </span>
                    </Badge>
                  </li>
                );
              })}
            </ul>
            {comparison.unplaced > 0 ? (
              <Text variant="meta" tone="muted">
                {BOARD_COMPARE_LABELS.unplaced(comparison.unplaced)}
              </Text>
            ) : null}
          </section>
        )}
      </div>
    </TileProvider>
  );
}
