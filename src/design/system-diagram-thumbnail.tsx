/**
 * DG-606 (phase A, part b): a small drawn sample of a system's diagram look (two nodes, a flow,
 * a zone and an infrastructure tile) for the overview block, in the light scheme.
 */
import { inScheme, type DiagramsPart } from "./system-documents-diagrams-model";

export function SystemDiagramThumbnail({
  diagrams,
}: {
  diagrams: DiagramsPart;
}) {
  const fill = (pair: Parameters<typeof inScheme>[0]) => ({
    fill: inScheme(pair, "light") ?? "transparent",
  });
  const [hero, other] = diagrams.nodes;
  const flow = diagrams.flows[0];
  return (
    <svg
      viewBox="0 0 200 70"
      className="h-auto w-full max-w-sm"
      role="img"
      aria-label="Sample of the diagram look"
      data-diagram-thumbnail=""
    >
      <rect
        x="104"
        y="4"
        width="92"
        height="62"
        rx={diagrams.zones.radius}
        style={fill(diagrams.zones.fill)}
      />
      <rect
        x="8"
        y="12"
        width="52"
        height="22"
        rx="4"
        style={fill(other?.fill ?? null)}
      />
      <rect
        x="116"
        y="12"
        width="52"
        height="22"
        rx="4"
        style={fill(hero?.fill ?? null)}
      />
      <rect
        x="8"
        y="42"
        width="52"
        height="22"
        rx="4"
        style={fill(diagrams.infrastructure.fill)}
      />
      <path
        d="M62 23 H 112"
        fill="none"
        strokeWidth={flow?.width ?? 1.5}
        style={{
          stroke: inScheme(flow?.stroke ?? null, "light") ?? "transparent",
        }}
      />
    </svg>
  );
}
