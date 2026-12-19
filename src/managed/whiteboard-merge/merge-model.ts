/**
 * DG-543: the words and the stage rows of "Merge into another whiteboard…" (item.md,
 * "Interaction specification"). React-free, so the unit test reads every state.
 */
import type { WhiteboardScope } from "../../routes/use-hash";
import { parseWhiteboard } from "../../spec/whiteboard-source.mjs";
import type { MergeBlocker, MergeStage, WhiteboardMerge } from "./merge-guards";
import { MERGE_LABELS } from "./merge-labels";

export { MERGE_LABELS };

/** The four rows of the progress list, in order. */
export const STAGE_LABELS: Record<MergeStage, string> = {
  transfer: "Move content",
  references: "Update references",
  check: "Check",
  retire: "Retire original",
};
export const STAGE_ORDER: readonly MergeStage[] = [
  "transfer",
  "references",
  "check",
  "retire",
];

export type RowState = "waiting" | "running" | "done" | "attention" | "failed";
export const ROW_STATE_LABELS: Record<RowState, string> = {
  waiting: "Waiting",
  running: "Running",
  done: "Done",
  attention: "Needs attention",
  failed: "Could not be completed",
};

export interface StageRow {
  stage: MergeStage;
  label: string;
  state: RowState;
}

/**
 * The rows the dialog draws: from the record when there is one, the first stage not done
 * running while a request is under way, needing attention when the merge waits on a blocker,
 * failed when the request itself failed.
 */
export function stageRows(
  merge: Pick<WhiteboardMerge, "stages" | "status"> | null,
  activity: "idle" | "running" | "failed",
): StageRow[] {
  const done = new Set(
    (merge?.stages ?? []).filter((s) => s.state === "done").map((s) => s.stage),
  );
  if (merge?.status === "done") STAGE_ORDER.forEach((stage) => done.add(stage));
  const next = STAGE_ORDER.find((stage) => !done.has(stage));
  return STAGE_ORDER.map((stage) => {
    let state: RowState = done.has(stage) ? "done" : "waiting";
    if (stage === next) {
      if (activity === "running") state = "running";
      else if (activity === "failed") state = "failed";
      else if (merge?.status === "waiting") state = "attention";
    }
    return { stage, label: STAGE_LABELS[stage], state };
  });
}

/** The first row whose state differs between two renderings: where the focus goes. */
export function changedRow(
  before: readonly StageRow[],
  after: readonly StageRow[],
): MergeStage | null {
  const changed = after.filter(
    (row, index) => before[index]?.state !== row.state,
  );
  // The last changed row is the one now in front: a stage done hands over to the next.
  return changed.at(-1)?.stage ?? null;
}

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/** "{n} items will move into {target}." */
export function summaryLine(items: number, target: string): string {
  return `${plural(items, "item", "items")} will move into ${target}.`;
}

/** The reason a blocker gives, as the dialog and the status list show it. */
export function blockerReason(blocker: MergeBlocker): string {
  switch (blocker.type) {
    case "approval-pending":
      return "Waiting for approval";
    case "cannot-edit":
      return "You cannot edit this document";
    case "unreadable":
      return `${plural(blocker.count ?? 1, "place", "places")} you cannot open`;
    case "unsupported":
      return "This use cannot be updated automatically";
    case "unchanged":
      return "Still shows the original whiteboard";
    case "late-reference":
      return "Started using the original after the merge began";
    case "permission-changed":
      return "You can no longer move the original to the trash";
    case "source-approval-pending":
      return "The original whiteboard is waiting for approval";
  }
}

/** The name a blocker row shows: its document, or nothing for what the person cannot open. */
export function blockerTitle(blocker: MergeBlocker): string | null {
  if (blocker.type === "unreadable") return null;
  if (blocker.type === "source-approval-pending") return null;
  if (blocker.type === "permission-changed") return null;
  return blocker.title || MERGE_LABELS.aDocument;
}

export function primaryLabel(blockers: readonly unknown[]): string {
  return blockers.length > 0 ? MERGE_LABELS.mergeAndWait : MERGE_LABELS.merge;
}

/** The pending banner, on the board that leaves or on the one it moves into. */
export function bannerText(
  side: "source" | "target",
  otherTitle: string | null,
): string {
  const other = otherTitle || MERGE_LABELS.anotherWhiteboard;
  return side === "source"
    ? `This whiteboard is being merged into ${other}.`
    : `Content from ${other} was merged in. The original is not retired yet.`;
}

export function doneToast(source: string): string {
  return `Merge complete. ${source} was moved to the trash.`;
}

/** How many objects the board's saved text holds: what moves. */
export function boardItemCount(text: string): number {
  const value = parseWhiteboard(text).value as { objects?: unknown } | null;
  return Array.isArray(value?.objects) ? value.objects.length : 0;
}

/**
 * The spot an old link named, as the board it moved into knows it: a frame, object, layout,
 * step, area or rectangle the address can carry. The whole board, or a set of steps, opens the
 * board without a spot.
 */
export function routeScope(
  scope: Record<string, unknown> | undefined,
): WhiteboardScope | null {
  if (!scope) return null;
  const { type } = scope;
  if (
    (type === "frame" ||
      type === "object" ||
      type === "layout" ||
      type === "step") &&
    typeof scope.id === "string"
  )
    return { type, id: scope.id };
  if (type === "area" && typeof scope.name === "string")
    return { type, name: scope.name };
  if (type === "rect") {
    const rect = scope.rect as Record<string, unknown> | null | undefined;
    if (
      rect &&
      ["x", "y", "w", "h"].every((key) => typeof rect[key] === "number")
    )
      return {
        type,
        rect: {
          x: rect.x as number,
          y: rect.y as number,
          w: rect.w as number,
          h: rect.h as number,
        },
      };
  }
  return null;
}
