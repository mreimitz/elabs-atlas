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
 * - Part C: the branches open as the drawing says (`open`: all of them, or what a walkthrough
 *   step opens); the reader opens and closes further, until the step changes. Closing an item
 *   forgets what was open below it. `onOpen`, given only while a step is edited, hears the
 *   items left open by name, null when every branch is.
 * - Part C: on a phone the tree is an indented list, one row per item in sight: a bare
 *   disclosure button on each item with children, the operator, the name, the value and the
 *   change, the same text as the cards.
 */
import { useEffect, useRef, useState } from "react";
import {
  TreeChart,
  type TreeChartNodeRenderProps,
} from "@elabs-ai/components-charts";
import { Button } from "@elabs-ai/components-ui";
import { ChevronRight } from "lucide-react";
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

/**
 * The items whose children show: what the drawing opens, until the step or what it opens
 * changes; then the reader's own opening and closing. Only items in sight stay open.
 */
function useOpen(
  drawing: TreeDrawing,
  onOpen?: (names: string[] | null) => void,
) {
  const start = `${drawing.step ?? ""}\u0000${drawing.open.join(",")}`;
  const [state, setState] = useState({ start, open: drawing.open });
  if (state.start !== start) setState({ start, open: drawing.open });
  const open = state.start === start ? state.open : drawing.open;
  const byId = new Map(drawing.items.map((item) => [item.id, item]));
  const change = (ids: string[]) => {
    const set = new Set(ids);
    const inSight = (id: string) => {
      for (
        let at = byId.get(id)?.parent ?? null;
        at;
        at = byId.get(at)?.parent ?? null
      )
        if (!set.has(at)) return false;
      return true;
    };
    const next = ids.filter(
      (id) => (byId.get(id)?.children.length ?? 0) > 0 && inSight(id),
    );
    setState({ start, open: next });
    if (!onOpen) return;
    const parents = drawing.items.filter((item) => item.children.length > 0);
    onOpen(
      next.length === parents.length
        ? null
        : next.map((id) => byId.get(id)?.name ?? id),
    );
  };
  return [open, change] as const;
}

/** Part C: the tree on a phone, an indented list of the items in sight. */
function TreeList({
  drawing,
  open,
  onToggle,
}: {
  drawing: TreeDrawing;
  open: string[];
  onToggle: (id: string) => void;
}) {
  const byId = new Map(drawing.items.map((item) => [item.id, item]));
  const shown = new Set(open);
  const rows: TreeDrawnItem[] = [];
  const walk = (id: string) => {
    const item = byId.get(id);
    if (!item) return;
    rows.push(item);
    if (shown.has(id)) for (const child of item.children) walk(child);
  };
  if (drawing.root) walk(drawing.root.id);
  return (
    <ul
      data-part="chart-tree-list"
      aria-label={drawing.description}
      className="flex flex-col"
    >
      {rows.map((item) => {
        const parent = item.children.length > 0;
        const isOpen = shown.has(item.id);
        return (
          <li
            key={item.id}
            data-part="chart-tree-row"
            data-item={item.name}
            data-emphasised={item.emphasised ? "true" : undefined}
            aria-label={item.line}
            className="flex items-center gap-1 border-b py-1.5 last:border-b-0"
            style={{ paddingInlineStart: item.depth * 16 }}
          >
            {parent ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                data-part="chart-tree-toggle"
                aria-expanded={isOpen}
                aria-label={`${isOpen ? "Close" : "Open"} ${item.name}`}
                onClick={() => onToggle(item.id)}
              >
                <ChevronRight
                  aria-hidden="true"
                  className={`size-4 transition-transform motion-reduce:transition-none ${isOpen ? "rotate-90" : ""}`}
                />
              </Button>
            ) : (
              <span aria-hidden="true" className="size-8 shrink-0" />
            )}
            <span
              aria-hidden="true"
              className="w-4 shrink-0 text-center text-xs font-semibold text-muted-foreground"
            >
              {item.operator ?? ""}
            </span>
            <span
              aria-hidden="true"
              className="min-w-0 flex-1 truncate text-sm"
            >
              {item.name}
            </span>
            <span
              aria-hidden="true"
              className="flex shrink-0 flex-col items-end"
            >
              <span
                data-part="chart-tree-value"
                className={`text-sm font-semibold whitespace-nowrap tabular-nums ${item.computed ? "italic" : ""}`}
                style={
                  item.emphasised ? { color: SHEET_INK.emphasis } : undefined
                }
              >
                {item.valueText}
              </span>
              {item.changeText && item.trend ? (
                <span
                  data-part="chart-tree-change"
                  className={`text-xs whitespace-nowrap tabular-nums ${TREND_CLASS[item.trend]}`}
                >
                  {`${ARROWS[item.trend]} ${item.changeText}`}
                </span>
              ) : null}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export function TreeView({
  drawing,
  onOpen,
}: {
  drawing: TreeDrawing;
  /** Part C: given while a step is edited; hears the items left open, null for all. */
  onOpen?: (names: string[] | null) => void;
}) {
  const list = drawing.size === "phone";
  const [ref, width] = useWidth(drawing.root !== null && !list);
  const [open, setOpen] = useOpen(drawing, onOpen);
  const root = drawing.root;
  if (!root) return null;
  if (list)
    return (
      <TreeList
        drawing={drawing}
        open={open}
        onToggle={(id) =>
          setOpen(
            open.includes(id)
              ? open.filter((item) => item !== id)
              : [...open, id],
          )
        }
      />
    );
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
          expandedIds={open}
          onExpandedChange={setOpen}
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
