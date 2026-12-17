/**
 * DG-557: the drawing of a scale: one bar of segments with marks, brackets, a limit and an axis
 * that can be shortened. Where everything stands is worked out in chart-scale.mjs; this writes it
 * as SVG at the width of its place. Free of the chart package.
 */
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
} from "react";
import {
  SCALE_BAR_HEIGHT,
  scaleLayout,
  type ScaleDrawing,
  type ScaleSegment,
  type ScaleText,
} from "./chart-scale.mjs";
import {
  FADE_IN,
  SHEET_INK,
  isSheetSelected,
  type ChartSheetSelection,
} from "./chart-sheet-shared";

/** The sheet's ground, behind a striped segment and the letters on it. */
const GROUND = "var(--card, var(--background))";
/** Half the depth of one tooth of the break, and how many teeth there are. */
const TOOTH = 5;
const TEETH = 6;

/** The line of the break, from the top of the bar to its bottom. */
const zigzag = (x: number, top: number, bottom: number) =>
  Array.from({ length: TEETH + 1 }, (_, index) => {
    const y = top + ((bottom - top) * index) / TEETH;
    return `${index === 0 ? "M" : "L"}${x + (index % 2 === 0 ? -TOOTH : TOOTH)} ${y}`;
  }).join("");

function Lines({ lines, fill }: { lines: ScaleText[]; fill: string }) {
  return lines.map((line, index) => (
    <text
      key={index}
      data-part={`chart-scale-${line.part}`}
      x={line.x}
      y={line.y}
      textAnchor="middle"
      fontSize={line.size}
      fontWeight={line.size > 12 ? 600 : 400}
      fill={fill}
    >
      {line.text}
    </text>
  ));
}

const fillOf = (segment: ScaleSegment, hatch: string) =>
  segment.hatched ? `url(#${hatch}-${segment.key})` : segment.fill;

export function ScaleBar({
  drawing,
  still,
  selected,
  onSelect,
}: {
  drawing: ScaleDrawing;
  /** A step's marks stand at once, without fading in. */
  still: boolean;
  selected?: ChartSheetSelection | null;
  onSelect?: (selection: ChartSheetSelection) => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(640);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    // The layout width: a scaled slide does not change it.
    const read = () => {
      if (node.offsetWidth > 0) setWidth(node.offsetWidth);
    };
    read();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(read);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  // An id in a CSS url: React's own holds characters that would have to be escaped there.
  const hatch = `scale${useId().replace(/[^a-zA-Z0-9]/g, "")}`;

  if (drawing.empty !== null)
    return (
      <p
        data-part="chart-empty"
        className="m-0 py-6 text-center text-[13px]"
        style={{ color: SHEET_INK.muted }}
      >
        {drawing.empty}
      </p>
    );

  const layout = scaleLayout(drawing, width);
  const { top, bottom, breakAt } = layout;
  const fade = still ? undefined : FADE_IN;
  const pick = (selection: ChartSheetSelection) =>
    onSelect
      ? {
          onClick: (event: MouseEvent) => {
            event.stopPropagation();
            onSelect(selection);
          },
          style: { cursor: "pointer" },
        }
      : {};
  /** The frame of a selected mark, and the area a click on it can hit. */
  const area = (
    id: string,
    box: { left: number; right: number; near: number; far: number },
  ) => (
    <rect
      x={box.left - 4}
      y={top - box.far - 2}
      width={box.right - box.left + 8}
      height={box.far - box.near + 4}
      rx={4}
      fill="transparent"
      stroke={isSheetSelected(selected, "mark", id) ? SHEET_INK.mark : "none"}
      strokeWidth={2}
    />
  );
  const keyed = drawing.segments.filter(({ key }) =>
    layout.keyed.includes(key),
  );

  return (
    <div ref={ref} data-part="chart-scale" className="w-full min-w-0">
      <svg
        role="img"
        aria-label={drawing.description}
        width={width}
        height={layout.height}
        viewBox={`0 0 ${width} ${layout.height}`}
        className="block max-w-full overflow-visible"
        style={{ fontFamily: "inherit" }}
      >
        <defs>
          {layout.segments
            .filter(({ hatched }) => hatched)
            .map((segment) => (
              <pattern
                key={segment.key}
                id={`${hatch}-${segment.key}`}
                width={8}
                height={8}
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(45)"
              >
                <rect width={8} height={8} fill={GROUND} />
                <rect width={3} height={8} fill={segment.fill} />
              </pattern>
            ))}
        </defs>
        {layout.segments.map((segment) => (
          <g
            key={segment.key}
            data-part="chart-scale-segment"
            data-tone={segment.tone}
            data-hatched={segment.hatched || undefined}
          >
            <rect
              x={segment.left}
              y={top}
              width={segment.right - segment.left}
              height={SCALE_BAR_HEIGHT}
              fill={fillOf(segment, hatch)}
              stroke={GROUND}
              strokeWidth={1}
            />
            {segment.lines.map((line, index) => (
              <text
                key={index}
                x={line.x}
                y={line.y}
                textAnchor="middle"
                fontSize={13}
                fontWeight={600}
                fill={segment.hatched ? SHEET_INK.mark : segment.ink}
                {...(segment.hatched
                  ? {
                      stroke: GROUND,
                      strokeWidth: 5,
                      strokeLinejoin: "round" as const,
                      paintOrder: "stroke",
                    }
                  : {})}
              >
                {line.text}
              </text>
            ))}
          </g>
        ))}
        {breakAt === null ? null : (
          <g data-part="chart-scale-break" fill="none">
            <path
              d={zigzag(breakAt, top - 3, bottom + 3)}
              stroke={GROUND}
              strokeWidth={7}
            />
            <path
              d={zigzag(breakAt - 4, top - 3, bottom + 3)}
              stroke={SHEET_INK.muted}
            />
            <path
              d={zigzag(breakAt + 4, top - 3, bottom + 3)}
              stroke={SHEET_INK.muted}
            />
          </g>
        )}
        <g
          data-part="chart-scale-axis"
          {...pick({ kind: "axis", id: "value" })}
        >
          {layout.ticks.map((tick) => (
            <g key={tick.at}>
              <line
                x1={tick.x}
                x2={tick.x}
                y1={bottom}
                y2={tick.to}
                stroke={SHEET_INK.muted}
              />
              <Lines lines={tick.lines} fill={SHEET_INK.muted} />
            </g>
          ))}
        </g>
        {layout.brackets.map((bracket) => (
          <g
            key={bracket.id}
            data-part="chart-range"
            data-mark={bracket.id}
            className={fade}
            {...pick({ kind: "mark", id: bracket.id })}
          >
            {area(bracket.id, bracket.box)}
            <path
              d={`M${bracket.left} ${bracket.y + 6}V${bracket.y}H${bracket.right}V${bracket.y + 6}`}
              fill="none"
              stroke="var(--chart-1)"
              strokeWidth={2}
            />
            <Lines lines={bracket.lines} fill={SHEET_INK.mark} />
          </g>
        ))}
        {layout.points.map((point) => (
          <g
            key={point.id}
            data-part={point.limit ? "chart-scale-limit" : "chart-reference"}
            data-mark={point.id}
            className={fade}
            {...pick({ kind: "mark", id: point.id })}
          >
            {area(point.id, point.box)}
            {point.limit ? (
              <rect
                x={Math.min(Math.max(point.x - 3, 0), width - 6)}
                y={point.from}
                width={6}
                height={bottom + 4 - point.from}
                fill="var(--warning)"
              />
            ) : (
              <>
                <line
                  x1={point.x}
                  x2={point.x}
                  y1={point.from}
                  y2={top - 6}
                  stroke={SHEET_INK.muted}
                />
                <path
                  d={`M${point.x - 5} ${top - 9}h10l-5 8z`}
                  fill={SHEET_INK.mark}
                />
              </>
            )}
            <Lines
              lines={point.lines}
              fill={point.limit ? "var(--warning-text)" : SHEET_INK.mark}
            />
          </g>
        ))}
      </svg>
      {keyed.length > 0 ? (
        // The drawing's own text says the same to a screen reader.
        <ul
          aria-hidden
          data-part="chart-scale-key"
          className="m-0 mt-2 flex list-none flex-wrap gap-x-5 gap-y-1 p-0 text-[13px] leading-5"
        >
          {keyed.map((segment) => (
            <li key={segment.key} className="flex min-w-0 items-baseline gap-2">
              <svg
                width={12}
                height={12}
                className="shrink-0 translate-y-px"
                viewBox="0 0 12 12"
              >
                <rect
                  width={12}
                  height={12}
                  rx={2}
                  fill={fillOf(segment, hatch)}
                />
              </svg>
              <span className="min-w-0 break-words">
                {segment.name}{" "}
                <span
                  className="tabular-nums"
                  style={{ color: SHEET_INK.muted }}
                >
                  {segment.range}
                </span>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
