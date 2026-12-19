/**
 * DG-565 part D: the drawing of a flow and of a network. chart-links-model.mjs works out every
 * name, link and text; this hands them to the chart library: `SankeyChart` for a flow (bands
 * from left to right, as wide as what flows), `NetworkChart` for a network (a settled force
 * layout with a fixed seed, so the same data always stands the same way; a node as large as its
 * links' weight).
 *
 * - Numbers on the nodes and in the tooltips are written as the model writes them, in the value
 *   column's format and unit.
 * - The whole drawing is described to a screen reader by the model's text alternative.
 * - On a phone the drawing is a list, one row per link, the same text the description reads: a
 *   flow's bands or a network's cloud is unreadable 360 pixels wide.
 */
import {
  NetworkChart,
  SankeyChart,
  SankeyLink,
  SankeyNode,
  SankeyTooltip,
} from "@elabs-ai/components-charts";
import type { LinkDrawing } from "./chart-links-model.mjs";

/** The seed of the network's force layout: one data, one arrangement. */
const NETWORK_SEED = 7;

export function LinksView({ drawing }: { drawing: LinkDrawing }) {
  if (drawing.links.length === 0) return null;
  const writes = new Map<number, string>();
  for (const node of drawing.nodes)
    if (node.value !== null && node.valueText !== null)
      writes.set(node.value, node.valueText);
  for (const link of drawing.links)
    if (link.value !== null && link.valueText !== null)
      writes.set(link.value, link.valueText);
  const write = (value: number) => writes.get(value) ?? String(value);
  if (drawing.size === "phone")
    return (
      <ul
        data-part="chart-links-list"
        data-kind={drawing.kind}
        aria-label={drawing.description}
        className="flex flex-col gap-1 text-sm"
      >
        {drawing.links.map((link) => (
          <li
            key={`${link.source}-${link.target}`}
            data-part="chart-links-row"
            className="flex justify-between gap-3 border-b py-1 last:border-b-0"
          >
            <span className="min-w-0 truncate">
              {link.from} {drawing.kind === "flow" ? "→" : "–"} {link.to}
            </span>
            {link.valueText ? (
              <span className="shrink-0 tabular-nums">{link.valueText}</span>
            ) : null}
          </li>
        ))}
      </ul>
    );
  if (drawing.kind === "flow")
    return (
      <div data-part="chart-flow" className="size-full">
        <SankeyChart
          data={{
            nodes: drawing.nodes.map((node) => ({ name: node.name })),
            links: drawing.links.map((link) => ({
              source: link.source,
              target: link.target,
              value: link.value ?? 0,
            })),
          }}
          accessibleDescription={drawing.description}
        >
          <SankeyLink />
          <SankeyNode formatValue={write} />
          <SankeyTooltip formatValue={write} />
        </SankeyChart>
      </div>
    );
  return (
    <div data-part="chart-network" className="size-full">
      <NetworkChart
        layout="force"
        seed={NETWORK_SEED}
        nodes={drawing.nodes.map((node) => ({
          id: node.id,
          label: node.name,
          ...(node.value === null ? {} : { value: node.value }),
        }))}
        links={drawing.links.map((link) => ({
          source: `name-${link.source}`,
          target: `name-${link.target}`,
          ...(link.value === null ? {} : { value: link.value }),
        }))}
        accessibleDescription={drawing.description}
      />
    </div>
  );
}
