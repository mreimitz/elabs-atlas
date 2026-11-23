import { cva } from "class-variance-authority";
import { cn } from "@elabs-ai/components-ui";
import type { NodeProps } from "../../compat/flow";
import {
  LANE_GRID_METRICS,
  type LaneGridLegendEntry,
  type LaneGridRegionType,
} from "../../layout/families/lane-grid-model";
import {
  LEGEND_ENTRY_GAP,
  LEGEND_LABEL_GAP,
  LEGEND_ROW,
  LEGEND_SWATCH,
} from "../../layout/families/lane-grid-legend";
import { MK_ROOT_ID } from "../../spec/flow-spec/marketecture";
import {
  ITEM_HEADER_INSET,
  itemMetricsOf,
} from "../../layout/families/lane-grid-items";
import { ArchMark } from "../arch-mark";
import { Frame, FrameToggle } from "../frame-slot";
import { drillRefOf } from "../../interaction/drill-refs";
import { MarketectureHandles } from "./marketecture-handles";
import { local, type MkRegionNode } from "./marketecture-data";
import { ReorderOverlay } from "./reorder-overlay";
import type { CSSProperties } from "react";
import {
  frameStyle,
  OUTLINE_STROKE,
  OutlineFrame,
  useBoxPaint,
} from "../fill-paint";
import { fillProperty } from "../../spec/dialect/fill-names";

/**
 * DG-417: the words of the sheet key. A dark canvas sets `--atlas-diagram-canvas-ink`; without it
 * the key reads as a region title does.
 */
const LEGEND_INK = "var(--atlas-diagram-canvas-ink, var(--mk-region-title))";

/**
 * DG-417 (RS-36 A7) — the sheet key: one row at the bottom of the root's band (lane-grid-legend.ts),
 * a swatch (the fill, or a solid or dashed outline) then its label per entry. A list with a name,
 * so a screen reader reads the key; the swatches are decoration beside their words.
 */
export function MkLegend({
  entries,
}: {
  entries: readonly LaneGridLegendEntry[];
}) {
  return (
    <ul
      data-slot="mk-legend"
      aria-label="Key"
      className="absolute inset-x-0 bottom-0 m-0 flex list-none items-center p-0 text-meta whitespace-nowrap"
      style={{
        height: LEGEND_ROW,
        columnGap: LEGEND_ENTRY_GAP,
        color: LEGEND_INK,
      }}
    >
      {entries.map((entry) => {
        const property =
          entry.swatch === "fill" ? fillProperty(entry.key) : undefined;
        return (
          <li
            key={`${entry.swatch}:${entry.key}`}
            data-slot="mk-legend-entry"
            data-key={entry.key}
            className="flex items-center"
            style={{ columnGap: LEGEND_LABEL_GAP }}
          >
            <span
              aria-hidden="true"
              data-slot="mk-legend-swatch"
              data-swatch={entry.swatch}
              className="relative inline-block shrink-0 rounded-sm"
              style={{
                width: LEGEND_SWATCH,
                height: LEGEND_SWATCH,
                // A hairline in the key's ink, so a fill close to the canvas still shows.
                ...(property
                  ? {
                      background: `var(${property})`,
                      boxShadow:
                        "inset 0 0 0 1px color-mix(in oklab, currentColor 30%, transparent)",
                    }
                  : {}),
              }}
            >
              {entry.swatch === "outline" ? (
                <svg
                  className="absolute inset-0 overflow-visible"
                  width={LEGEND_SWATCH}
                  height={LEGEND_SWATCH}
                >
                  <rect
                    x={1}
                    y={1}
                    width={LEGEND_SWATCH - 2}
                    height={LEGEND_SWATCH - 2}
                    rx={2}
                    fill="none"
                    style={{ stroke: OUTLINE_STROKE }}
                    strokeWidth={2}
                    strokeDasharray={entry.key === "dashed" ? "4 3" : undefined}
                  />
                </svg>
              ) : null}
            </span>
            <span data-slot="mk-legend-label">{entry.label}</span>
          </li>
        );
      })}
    </ul>
  );
}
import { useDiagramCanvas } from "../../style/react-style";

/**
 * One look per region type, from the paint variables (`marketecturePaint`). The shape is the
 * channel, never colour alone: a panel is a framed card, a band a full-width strip with a neutral
 * boundary, a column a framed pillar, a grid a quiet tray; a row, stack and hub are
 * arrangement only and draw no frame (a title, when written, still shows).
 */
export const regionFrameVariants = cva(
  "absolute inset-0 transition-shadow duration-base ease-standard motion-reduce:transition-none",
  {
    variants: {
      type: {
        panel: "rounded-sm border border-(--mk-region-border) bg-(--mk-region)",
        band: "overflow-hidden rounded-sm border border-(--mk-region-border) bg-(--mk-region-muted)",
        column:
          "overflow-hidden rounded-sm border border-(--mk-region-border) bg-(--mk-region)",
        grid: "rounded-sm border border-(--mk-region-border) bg-(--mk-region-muted)",
        row: "rounded-lg",
        stack: "rounded-lg",
        hub: "rounded-lg",
      } satisfies Record<LaneGridRegionType, string>,
    },
  },
);

/** Header title placement per type: a column's title is centred over its pillar. */
const TITLE_ALIGN: Record<LaneGridRegionType, string> = {
  panel: "justify-start",
  band: "justify-start",
  column: "justify-center",
  grid: "justify-start",
  row: "justify-start",
  stack: "justify-start",
  hub: "justify-center",
};

/**
 * DG-121: a `platform` or `foundation` region is the slide's ground tier: its fill is the muted
 * region fill mixed towards the sheet, quieter than a layer band above it. Theme tokens only
 * (`--mk-region-muted`, `--mk-sheet`), so light, dark and a fixed profile all follow. DG-416: on
 * a dark canvas every region frame fills with the zone (`--mk-region-muted` is the zone there),
 * so the tier is not mixed.
 */
const MUTED_ROLES = new Set(["platform", "foundation"]);
const MUTED_FILL =
  "color-mix(in oklab, var(--mk-region-muted) 55%, var(--mk-sheet))";

/** Frameless types say their title in the quieter caption colour. */
const FRAMELESS = new Set<LaneGridRegionType>(["row", "stack", "hub"]);

/**
 * `mk/region` — one region of a marketecture: its frame, header (icon and title) and, for a
 * `connector: chevron` row, the chevrons in its gaps. The node box is `geometry.rect`; every part
 * is placed from the geometry relative to it. The file's root (`@marketecture`, an invisible
 * stack) draws nothing.
 *
 * The node's accessible name is the node object's `ariaLabel` ("Panel: Capabilities",
 * `regionAriaLabel`); the visible title is the same words, so it is `aria-hidden`.
 */
export function RegionNode({ id, data, selected }: NodeProps<MkRegionNode>) {
  const paint = useBoxPaint(data.laneGrid.fill, data.laneGrid.outline); // DG-415
  const canvas = useDiagramCanvas();
  const g = data.geometry;
  if (!g) return null;
  // The file's root draws nothing itself, but its children are the top-level regions: the
  // insertion bar, resize handles and live region for them live here (the root takes no
  // pointer events; the handles opt back in).
  if (id === MK_ROOT_ID)
    return (
      <div
        className="relative"
        data-slot="mk-root"
        style={{ width: g.rect.width, height: g.rect.height }}
      >
        {data.laneGrid.legend?.length ? (
          <MkLegend entries={data.laneGrid.legend} />
        ) : null}
        <ReorderOverlay id={id} geometry={g} />
      </div>
    );
  const origin = { x: g.rect.x, y: g.rect.y };
  const type = g.type;
  const title = data.laneGrid.title;
  const icon = data.laneGrid.icon;
  const frameless = FRAMELESS.has(type);
  const role = data.laneGrid.role;
  const muted =
    role !== undefined && MUTED_ROLES.has(role) && canvas !== "dark";
  const styled = itemMetricsOf(data.laneGrid.itemStyle, data.laneGrid.density);
  // DG-416 (RS-36 A5): presentation density says region titles bold, uppercase and tracked (the
  // layout measured them so).
  const titleCase = styled?.uppercaseTitles
    ? {
        className: "font-bold uppercase",
        style: { letterSpacing: `${styled.titleTracking ?? 0}em` },
      }
    : { className: "font-semibold", style: {} };
  // A band's title in a column at its left (icon-led item styles): the header is narrower than the band.
  const side =
    styled && g.header && g.header.width < g.rect.width ? styled : undefined;
  return (
    <div
      className="relative"
      data-slot="mk-region"
      data-type={type}
      data-role={role}
      data-selected={selected || undefined}
      data-fill={data.laneGrid.fill}
      data-outline={data.laneGrid.outline}
      style={{
        width: g.rect.width,
        height: g.rect.height,
        // DG-415: a filled region's header words, header rule and chevrons take its fill's ink.
        ...(paint.background &&
          paint.ink &&
          ({
            "--mk-region-title": paint.ink,
            "--mk-caption": paint.ink,
            "--mk-chevron": paint.ink,
            "--mk-region-border": `color-mix(in oklab, ${paint.ink} 35%, transparent)`,
          } as CSSProperties)),
      }}
    >
      <MarketectureHandles />
      <div
        aria-hidden="true"
        data-slot="mk-region-frame"
        className={cn(
          regionFrameVariants({ type }),
          selected && "ring-2 ring-ring ring-offset-2 ring-offset-background",
        )}
        style={
          muted || paint.background || paint.outline
            ? {
                ...(muted ? { background: MUTED_FILL } : {}),
                ...frameStyle(paint),
              }
            : undefined
        }
      >
        {paint.outline ? <OutlineFrame outline={paint.outline} /> : null}
      </div>
      {g.header && side && (title || icon) ? (
        <div
          aria-hidden="true"
          data-slot="mk-region-header"
          data-side="true"
          className="absolute flex flex-col items-start justify-center gap-2 overflow-hidden"
          style={{ ...local(g.header, origin), paddingInline: side.sideInset }}
        >
          {icon ? (
            <ArchMark
              icon={icon}
              size={side.sideIcon}
              variant="mono"
              className="text-(--mk-region-title)"
            />
          ) : null}
          {title ? (
            <span
              data-slot="mk-region-title"
              className={cn(
                "line-clamp-3 text-(--mk-region-title)",
                titleCase.className,
              )}
              style={{
                ...titleCase.style,
                fontSize: side.sideTitleFont,
                lineHeight: `${side.sideTitleLine}px`,
              }}
            >
              {title}
            </span>
          ) : null}
        </div>
      ) : null}
      {g.header && !side && (title || icon) ? (
        <div
          aria-hidden="true"
          data-slot="mk-region-header"
          className={cn(
            "absolute flex items-center gap-2 px-4",
            TITLE_ALIGN[type],
            type === "panel" || type === "grid"
              ? "border-b border-(--mk-region-border)"
              : undefined,
          )}
          style={{
            ...local(g.header, origin),
            ...(styled ? { paddingInline: ITEM_HEADER_INSET } : {}),
          }}
        >
          {icon ? (
            <ArchMark
              icon={icon}
              size={styled?.headerIcon ?? 16}
              variant="mono"
              className="text-(--mk-region-title)"
            />
          ) : null}
          {title ? (
            <span
              data-slot="mk-region-title"
              style={{
                ...titleCase.style,
                fontSize: styled?.titleFont ?? LANE_GRID_METRICS.HEADER_FONT,
              }}
              className={cn(
                "truncate",
                titleCase.className,
                frameless ? "text-(--mk-caption)" : "text-(--mk-region-title)",
              )}
            >
              {title}
            </span>
          ) : null}
        </div>
      ) : null}
      {data.connectors?.length ? (
        <svg
          aria-hidden="true"
          data-slot="mk-chevrons"
          className="pointer-events-none absolute inset-0 overflow-visible"
          width={g.rect.width}
          height={g.rect.height}
        >
          {data.connectors.map((chevron) => (
            <polygon
              key={chevron.index}
              data-slot="mk-chevron"
              data-between={chevron.between.join(" ")}
              points={chevron.points
                .map((p) => `${p.x - origin.x},${p.y - origin.y}`)
                .join(" ")}
              className="fill-(--mk-chevron)"
              opacity={0.85}
            />
          ))}
        </svg>
      ) : null}
      <ReorderOverlay
        id={id}
        geometry={g}
        leading={data.laneGrid.cellTitle ? 1 : 0}
      />
      {drillRefOf(data) ? (
        // DG-116: the expand toggle on the region's top edge.
        <div
          className="absolute z-[2] flex rounded-full bg-(--mk-badge)"
          style={{ left: 8, top: -10 }}
        >
          <FrameToggle
            id={id}
            title={title ?? id}
            expanded={Boolean(data.frame)}
            className="size-5 p-0"
          />
        </div>
      ) : null}
      {g.frame && data.frame ? (
        <div className="absolute z-[2]" style={local(g.frame, origin)}>
          <Frame frame={data.frame} title={title ?? id} />
        </div>
      ) : null}
    </div>
  );
}
