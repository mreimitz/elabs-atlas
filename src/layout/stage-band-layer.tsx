/**
 * DG-233 — the root stages band on the canvas: one chevron per stage, named, before the content
 * across the flow (above it in LR, left of it in TB). Its geometry is `stageBand` alone, read
 * from the laid-out nodes, so the canvas, the published viewer (the same canvas) and the
 * export (`DRAWN`, export.ts; the band is in the picture) draw one band. Theme tokens only, so
 * both themes follow. Purely decorative for pointers; the stage names are text, readable
 * without colour.
 */
// P4: library gap — flow does not re-export `ViewportPortal` or `useNodes` (story-callouts.tsx).
import { useNodes, ViewportPortal } from "@xyflow/react";
import { chevronPoints, stageBand, stageLabelLines } from "./stage-band";

export function StageBandLayer() {
  const nodes = useNodes();
  const band = stageBand(nodes);
  if (!band) return null;
  const { box, columns, direction } = band;
  const lr = direction === "LR";
  return (
    <ViewportPortal>
      <svg
        data-slot="stage-band"
        data-direction={direction}
        className="pointer-events-none absolute overflow-visible"
        style={{
          left: box.x,
          top: box.y,
          width: box.width,
          height: box.height,
          // Under nodes and edges (the pane's z order), over the ground.
          zIndex: 0,
        }}
        width={box.width}
        height={box.height}
        viewBox={`0 0 ${box.width} ${box.height}`}
        role="img"
        aria-label={`Stages: ${columns.map((c) => c.label).join(", ")}`}
      >
        {columns.map((column, index) => {
          const points = chevronPoints(band, index);
          const mid = (column.start + column.end) / 2 - (lr ? box.x : box.y);
          return (
            <g key={`${index}:${column.label}`} data-stage={column.label}>
              <polygon
                points={points.map(([x, y]) => `${x},${y}`).join(" ")}
                className="fill-muted stroke-border"
                strokeWidth={1}
              />
              <title>{column.label}</title>
              <text
                x={lr ? mid : box.width / 2}
                y={lr ? box.height / 2 : mid}
                textAnchor="middle"
                dominantBaseline="central"
                className="fill-foreground text-meta font-semibold"
              >
                {/* TB wraps a long name into its chevron; LR ends it in "…". */}
                {stageLabelLines(band, index).map((line, i, all) => (
                  <tspan
                    key={i}
                    x={lr ? mid : box.width / 2}
                    dy={i === 0 ? `${-(all.length - 1) * 0.6}em` : "1.2em"}
                  >
                    {line}
                  </tspan>
                ))}
              </text>
            </g>
          );
        })}
      </svg>
    </ViewportPortal>
  );
}
