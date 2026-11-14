import { cva } from "class-variance-authority";
import { cn } from "@elabs-ai/components-ui";
import type { NodeProps } from "../../compat/flow";
import {
  LANE_GRID_METRICS,
  type LaneGridRegionType,
} from "../../layout/families/lane-grid-model";
import { MK_ROOT_ID } from "../../spec/flow-spec/marketecture";
import {
  ITEM_HEADER_INSET,
  itemMetricsOf,
} from "../../layout/families/lane-grid-items";
import { ArchMark } from "../arch-mark";
import { MarketectureHandles } from "./marketecture-handles";
import { local, type MkRegionNode } from "./marketecture-data";
import { ReorderOverlay } from "./reorder-overlay";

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
 * (`--mk-region-muted`, `--mk-sheet`), so light, dark and a fixed profile all follow.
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
        <ReorderOverlay id={id} geometry={g} />
      </div>
    );
  const origin = { x: g.rect.x, y: g.rect.y };
  const type = g.type;
  const title = data.laneGrid.title;
  const icon = data.laneGrid.icon;
  const frameless = FRAMELESS.has(type);
  const role = data.laneGrid.role;
  const muted = role !== undefined && MUTED_ROLES.has(role);
  const styled = itemMetricsOf(data.laneGrid.itemStyle);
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
      style={{ width: g.rect.width, height: g.rect.height }}
    >
      <MarketectureHandles />
      <div
        aria-hidden="true"
        data-slot="mk-region-frame"
        className={cn(
          regionFrameVariants({ type }),
          selected && "ring-2 ring-ring ring-offset-2 ring-offset-background",
        )}
        style={muted ? { background: MUTED_FILL } : undefined}
      />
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
              className="line-clamp-3 font-semibold text-(--mk-region-title)"
              style={{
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
                fontSize: styled?.titleFont ?? LANE_GRID_METRICS.HEADER_FONT,
              }}
              className={cn(
                "truncate font-semibold",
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
      <ReorderOverlay id={id} geometry={g} />
    </div>
  );
}
