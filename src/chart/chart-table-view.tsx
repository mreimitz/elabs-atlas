/**
 * DG-564: the drawing of a table: one row per name, its cells numbers, changes, bars, small lines,
 * target bars and states. Every text and every fraction is worked out in chart-table-model.mjs;
 * this writes it as an HTML table, or as cards on a phone with `narrow: cards`. Free of the
 * chart package.
 *
 * What the emphasis sets apart is tinted and bold; nothing else is greyed. In the editor a click
 * on a column's heading selects that column, for its settings.
 */
import type { CSSProperties, ReactNode } from "react";
import type {
  TableCell,
  TableDrawing,
  TableDrawnColumn,
  TablePoint,
  TableTone,
} from "./chart-table-model.mjs";
import { TABLE_COLUMN_PX, TABLE_NAME_PX } from "./chart-table-model.mjs";
import {
  SHEET_INK,
  isSheetSelected,
  type ChartSheetSelection,
} from "./chart-sheet-shared";


/** The text colour of a tone; the arrow and the words say the same without it. */
const TONE_CLASS: Record<TableTone, string> = {
  positive: "text-success-text",
  warning: "text-warning-text",
  negative: "text-destructive-text",
  neutral: "",
};
/** The fill of a state's dot. */
const TONE_FILL: Record<TableTone, string> = {
  positive: "var(--success)",
  warning: "var(--warning)",
  negative: "var(--destructive)",
  neutral: "var(--chart-mono-4)",
};
const ARROWS = { up: "▲", down: "▼", flat: "▶" } as const;

/** The tint of what the emphasis sets apart. */
const APART: CSSProperties = {
  background: `color-mix(in oklab, ${SHEET_INK.emphasis} 12%, transparent)`,
  fontWeight: 600,
};

const pathOf = (points: TablePoint[], width: number, height: number) => {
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

function SmallLine({
  points,
  compare,
}: {
  points: TablePoint[];
  compare: TablePoint[] | null;
}) {
  const [width, height] = [96, 24];
  const last = [...points].reverse().find((point) => point !== null);
  return (
    <svg
      aria-hidden="true"
      data-part="chart-table-line"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="shrink-0 overflow-visible"
    >
      {compare ? (
        <path
          d={pathOf(compare, width, height)}
          fill="none"
          stroke={SHEET_INK.context}
          strokeWidth={1.5}
          strokeDasharray="3 2"
        />
      ) : null}
      <path
        d={pathOf(points, width, height)}
        fill="none"
        stroke={SHEET_INK.emphasis}
        strokeWidth={1.75}
        strokeLinejoin="round"
      />
      {last ? (
        <circle
          cx={last[0] * width}
          cy={(1 - last[1]) * (height - 4) + 2}
          r={2.5}
          fill={SHEET_INK.emphasis}
        />
      ) : null}
    </svg>
  );
}

/** A bar from zero; with a target, a tick where the target stands. */
function CellBar({
  zero,
  at,
  targetAt,
  met,
}: {
  zero: number;
  at: number | null;
  targetAt?: number | null;
  met?: boolean | null;
}) {
  if (at === null) return null;
  const [from, to] = at < zero ? [at, zero] : [zero, at];
  return (
    <span
      aria-hidden="true"
      data-part="chart-table-bar"
      className="relative block h-3 min-w-16 flex-1"
    >
      <span
        className="absolute inset-y-0 rounded-sm"
        style={{
          left: `${from * 100}%`,
          width: `${Math.max(0.5, (to - from) * 100)}%`,
          background:
            met === false ? "var(--chart-mono-3)" : SHEET_INK.emphasis,
        }}
      />
      {targetAt !== null && targetAt !== undefined ? (
        <span
          data-part="chart-table-target"
          className="absolute -inset-y-1 w-0.5"
          style={{
            left: `calc(${targetAt * 100}% - 1px)`,
            background: SHEET_INK.mark,
          }}
        />
      ) : null}
    </span>
  );
}

function CellContent({ cell }: { cell: TableCell }): ReactNode {
  switch (cell.kind) {
    case "text":
    case "number":
      return cell.text;
    case "change":
      return cell.direction === null ? null : (
        <span className={TONE_CLASS[cell.tone]}>
          <span aria-hidden="true" className="me-1 text-xs">
            {ARROWS[cell.direction]}
          </span>
          {cell.text}
        </span>
      );
    case "bar":
      return (
        <span className="flex items-center gap-2">
          <CellBar zero={cell.zero} at={cell.at} />
          <span className="min-w-12 text-end">{cell.text}</span>
        </span>
      );
    case "target":
      return (
        <span className="flex items-center gap-2">
          <CellBar
            zero={cell.zero}
            at={cell.at}
            targetAt={cell.targetAt}
            met={cell.met}
          />
          <span className="text-end whitespace-nowrap">{cell.text}</span>
        </span>
      );
    case "line":
      return (
        <span className="flex items-center gap-2" title={cell.said}>
          <SmallLine points={cell.points} compare={cell.compare} />
          <span className="min-w-10 text-end">{cell.text}</span>
        </span>
      );
    case "status":
      return cell.state === null ? null : (
        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="size-2 shrink-0 rounded-full"
            style={{ background: TONE_FILL[cell.tone] }}
          />
          <span className={TONE_CLASS[cell.tone]}>{cell.text}</span>
        </span>
      );
  }
}

const numeric = (column: TableDrawnColumn | undefined) =>
  column !== undefined && column.kind !== "text" && column.kind !== "status";

/** The heading of a column; in the editor a button that selects it. */
function Heading({
  column,
  selected,
  onSelect,
}: {
  column: TableDrawnColumn;
  selected?: ChartSheetSelection | null;
  onSelect?: (selection: ChartSheetSelection) => void;
}) {
  const id = String(column.index);
  const sorted =
    column.sorted === null
      ? null
      : column.sorted === "highest-first"
        ? "▼"
        : "▲";
  const text = (
    <>
      {column.label}
      {sorted ? (
        <span aria-hidden="true" className="ms-1 text-xs">
          {sorted}
        </span>
      ) : null}
    </>
  );
  return onSelect ? (
    <button
      type="button"
      data-part="chart-table-heading"
      data-selected={isSheetSelected(selected, "table-column", id) || undefined}
      className="rounded-sm px-1 -mx-1 hover:bg-muted data-[selected]:outline-2 data-[selected]:outline-offset-1"
      style={{ outlineColor: SHEET_INK.mark }}
      onClick={(event) => {
        event.stopPropagation();
        onSelect({ kind: "table-column", id });
      }}
    >
      {text}
    </button>
  ) : (
    text
  );
}

export function TableView({
  drawing,
  selected,
  onSelect,
}: {
  drawing: TableDrawing;
  selected?: ChartSheetSelection | null;
  onSelect?: (selection: ChartSheetSelection) => void;
}) {
  if (drawing.cards)
    return (
      <ul
        data-part="chart-table"
        data-cards=""
        aria-label={drawing.description}
        className="m-0 flex list-none flex-col gap-3 p-0"
      >
        {drawing.rows.map((row) => (
          <li
            key={String(row.x)}
            data-part="chart-table-row"
            data-set-apart={row.setApart || undefined}
            className="rounded-lg border px-4 py-3"
            style={row.setApart ? APART : undefined}
          >
            <div
              className="text-[15px] leading-6 font-semibold"
              style={{ color: SHEET_INK.mark }}
            >
              {row.name}
            </div>
            <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[13px] leading-5">
              {row.cells.map((cell, index) => (
                <div key={index} className="contents">
                  <dt style={{ color: SHEET_INK.muted }}>
                    {drawing.columns[index]?.label}
                  </dt>
                  <dd
                    className="m-0 min-w-0 tabular-nums"
                    style={cell.setApart && !row.setApart ? APART : undefined}
                  >
                    <CellContent cell={cell} />
                  </dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
    );
  return (
    <div data-part="chart-table" className="min-w-0 overflow-x-auto">
      <table className="w-full border-collapse text-[13px] leading-5 tabular-nums">
        <caption className="sr-only">{drawing.description}</caption>
        <thead>
          <tr style={{ color: SHEET_INK.muted }}>
            <th
              scope="col"
              className="border-b px-2 py-1.5 text-start font-medium"
              style={{ minWidth: TABLE_NAME_PX }}
            >
              {drawing.nameLabel}
            </th>
            {drawing.columns.map((column) => (
              <th
                key={column.index}
                scope="col"
                data-kind={column.kind}
                className={`border-b px-2 py-1.5 font-medium ${numeric(column) ? "text-end" : "text-start"}`}
                style={{
                  minWidth: TABLE_COLUMN_PX[column.width],
                  ...(column.setApart ? APART : {}),
                }}
              >
                <Heading
                  column={column}
                  selected={selected}
                  onSelect={onSelect}
                />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {drawing.rows.map((row) => (
            <tr
              key={String(row.x)}
              data-part="chart-table-row"
              data-set-apart={row.setApart || undefined}
              style={{
                color: SHEET_INK.mark,
                ...(row.setApart ? APART : {}),
              }}
            >
              <th
                scope="row"
                className="border-b px-2 py-1.5 text-start font-medium"
              >
                {row.name}
              </th>
              {row.cells.map((cell, index) => (
                <td
                  key={index}
                  data-kind={cell.kind}
                  data-set-apart={cell.setApart || undefined}
                  className={`border-b px-2 py-1.5 ${numeric(drawing.columns[index]) ? "text-end" : "text-start"}`}
                  style={cell.setApart && !row.setApart ? APART : undefined}
                >
                  <CellContent cell={cell} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
