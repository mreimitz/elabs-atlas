/**
 * DG-565: the drawing of a driver tree. chart-tree-model.mjs works out every card's text, its
 * small line and the operator on each connector; this draws them with the chart library's
 * `TreeChart`, one Atlas card per item.
 *
 * - A card shows the item's name, its latest value, a small line over the periods and its
 *   change since the first period. A value the item's children make (its own cell is empty)
 *   is written in italics.
 * - The operator an item adds with (+ − × ÷) sits on the connector into it; a plain first item
 *   of a sum carries none.
 * - A card the emphasis sets apart (the largest driver, or an item picked) has its border and its
 *   value in the emphasis colour; the other cards' small lines turn grey, so the one stands out.
 * - The cards narrow so the whole open tree fits the sheet's width (chart-tree-model.mjs,
 *   `treeCardWidth`); a card too narrow for its small line leaves the line out. The tree is
 *   drawn once its box is measured, so it never draws wide first and then moves.
 * - Cards and connector marks are presentational in the library; each card's facts are restated
 *   as its accessible name, and the whole tree as the chart's description.
 */
import { useEffect, useRef, useState } from "react";
import {
  TreeChart,
  type TreeChartNodeRenderProps,
} from "@elabs-ai/components-charts";
import type {
  TreeDrawing,
  TreeDrawnItem,
  TreePoint,
} from "./chart-tree-model.mjs";
import { TREE_CARD, treeCardWidth } from "./chart-tree-fit.mjs";
import { SHEET_INK } from "./chart-sheet-shared";

const ARROWS = { up: "▲", down: "▼", flat: "▶" } as const;
const TREND_CLASS = {
  up: "text-success-text",
  down: "text-destructive-text",
  flat: "text-muted-foreground",
} as const;

const pathOf = (points: TreePoint[], width: number, height: number) => {
  let path = "";
  let open = false;
  for (const point of points) {
    if (point === null) {
      open = false;
      continue;
    }
    const [x, y] = point;
    path += `${open ? "L" : "M"}${(x * width).toFixed(1)} ${((1 - y) * (height - 4) + 2).toFixed(1)}`;
    open = true;
  }
  return path;
};

/** The small line's width in a card: what the name and value leave, from 40 to 64 pixels. */
const lineWidth = (card: number) => Math.max(40, Math.min(64, card - 100));

function SmallLine({
  points,
  width,
  ink,
}: {
  points: TreePoint[];
  width: number;
  ink: string;
}) {
  const height = 20;
  const last = [...points].reverse().find((point) => point !== null);
  return (
    <svg
      aria-hidden="true"
      data-part="chart-tree-line"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="min-w-0 shrink overflow-visible"
    >
      <path
        d={pathOf(points, width, height)}
        fill="none"
        stroke={ink}
        strokeWidth={1.5}
        strokeLinejoin="round"
      />
      {last ? (
        <circle
          cx={last[0] * width}
          cy={(1 - last[1]) * (height - 4) + 2}
          r={2}
          fill={ink}
        />
      ) : null}
    </svg>
  );
}

/** The width of an element in pixels; null until it is measured, or while `shown` is false. */
function useWidth(shown: boolean) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    setWidth(node.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(entry.contentRect.width);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [shown]);
  return [ref, width] as const;
}

function Card({
  item,
  width,
  quiet,
}: {
  item: TreeDrawnItem;
  width: number;
  /** Another card is set apart: this one's small line is drawn grey. */
  quiet: boolean;
}) {
  return (
    <div
      data-part="chart-tree-card"
      data-item={item.name}
      data-computed={item.computed ? "true" : undefined}
      data-emphasised={item.emphasised ? "true" : undefined}
      className="flex size-full flex-col justify-between rounded-md border bg-background px-2.5 py-2 text-left"
      style={item.emphasised ? { borderColor: SHEET_INK.emphasis } : undefined}
    >
      <div className="truncate text-xs text-muted-foreground">{item.name}</div>
      <div className="flex items-end justify-between gap-2">
        <span
          data-part="chart-tree-value"
          className={`shrink-0 text-lg leading-tight font-semibold whitespace-nowrap tabular-nums ${item.computed ? "italic" : ""}`}
          style={item.emphasised ? { color: SHEET_INK.emphasis } : undefined}
        >
          {item.valueText}
        </span>
        {width >= TREE_CARD.lined && item.points.length > 1 ? (
          <SmallLine
            points={item.points}
            width={lineWidth(width)}
            ink={quiet ? SHEET_INK.context : SHEET_INK.emphasis}
          />
        ) : null}
      </div>
      {item.changeText && item.trend ? (
        <div
          data-part="chart-tree-change"
          className={`text-xs tabular-nums ${TREND_CLASS[item.trend]}`}
        >
          {`${ARROWS[item.trend]} ${item.changeText}`}
        </div>
      ) : (
        <div className="text-xs">&nbsp;</div>
      )}
    </div>
  );
}

export function TreeView({ drawing }: { drawing: TreeDrawing }) {
  const [ref, width] = useWidth(drawing.root !== null);
  const root = drawing.root;
  if (!root) return null;
  const byId = new Map(drawing.items.map((item) => [item.id, item]));
  const cardWidth = width === null ? null : treeCardWidth(drawing, width);
  return (
    <div
      ref={ref}
      data-part="chart-tree"
      data-direction={drawing.direction}
      data-card-width={cardWidth ?? undefined}
      className="size-full"
    >
      {cardWidth === null ? null : (
        <TreeChart<TreeDrawnItem>
          data={root}
          orientation={drawing.direction}
          nodeWidth={cardWidth}
          nodeHeight={TREE_CARD.height}
          plotAlign="center"
          accessibleDescription={drawing.description}
          renderNode={(node: TreeChartNodeRenderProps<TreeDrawnItem>) => {
            const item = node.node.data ?? byId.get(node.id);
            return item ? (
              <Card
                item={item}
                width={cardWidth}
                quiet={drawing.emphasis && !item.emphasised}
              />
            ) : null;
          }}
          renderLink={(link) => {
            const operator = link.target.data?.operator;
            return operator ? (
              <span
                data-part="chart-tree-operator"
                className="flex size-5 items-center justify-center rounded-full bg-muted text-xs font-semibold"
              >
                {operator}
              </span>
            ) : null;
          }}
          datapointLabel={(point) => {
            const datum = point.datum as { id?: string; data?: TreeDrawnItem };
            const item =
              datum.data ?? (datum.id ? byId.get(datum.id) : undefined);
            return item?.line ?? String(point.category ?? "");
          }}
        />
      )}
    </div>
  );
}
