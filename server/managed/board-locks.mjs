/**
 * DG-557: the one order in which a whiteboard and its own charts are locked.
 *
 * A save of a chart locks the chart and the board it belongs to in one call,
 * in ID order (content-services.mjs). What publishes a board publishes its
 * charts too. Had it locked the board first and each chart when it came to it,
 * a chart whose ID sorts before the board's would make the two wait for each
 * other. So whoever locks a board to publish it locks its charts in that same
 * call.
 */
import { assetKind } from "./asset-kinds.mjs";
import { StoreError } from "./store-errors.mjs";

/** The IDs of the whiteboards among the document rows `documents`. */
export const boardIds = (documents) =>
  documents
    .filter((d) => assetKind(d.kind)?.format === "whiteboard")
    .map((d) => d.id);

/**
 * Locks `ids` and every chart that belongs to one of `boards`, in one call of
 * `lock` (which takes the sorted IDs and returns what this returns). A board
 * that got or lost a chart before it was locked is a `conflict`: nothing is
 * written, and the caller's next try sees the charts as they are.
 */
export async function lockWithCharts(tx, boards, ids, lock) {
  const charts = async () => {
    const found = [];
    for (const id of new Set(boards))
      found.push(...(await tx.documents.ownedChartIds(id)));
    return found.sort();
  };
  const before = await charts(),
    locked = await lock([...new Set([...ids, ...before])].sort());
  if (!boards.length) return locked;
  const now = await charts();
  if (now.length !== before.length || now.some((id, n) => id !== before[n]))
    throw new StoreError("conflict");
  return locked;
}
