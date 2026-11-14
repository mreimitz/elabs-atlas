import { badgeVariants, cn } from "@elabs-ai/components-ui";
import { measureProbe, type ProbeSize } from "../layout/measure-probe";
import { CLUSTER_CLASS } from "./edge-label-size";
import type { DataFlowEdgeData } from "./data-flow-edge-data";

export type ProtocolData = Pick<
  DataFlowEdgeData,
  | "protocol"
  | "protocolRef"
  | "protocolCatalog"
  | "protocolComponent"
  | "secure"
>;
export const PROTOCOL_ROW_GAP = 2;
/** Same badge, font and 12px slot as the renderer; SSR uses a conservative mono estimate. */
export function protocolLabelSize(data: ProtocolData): ProbeSize | undefined {
  const glyph = Boolean(
    data.protocolCatalog ||
    data.protocolComponent ||
    (data.secure && data.secure !== "none"),
  );
  if (!data.protocol && !glyph) return undefined;
  return (
    measureProbe(`protocol-chip:${JSON.stringify([data.protocol, glyph])}`, {
      className: cn(badgeVariants({ variant: "outline" }), CLUSTER_CLASS.pill),
      children: [
        {
          className: CLUSTER_CLASS.protocol,
          children: [
            ...(glyph ? [{ className: "block size-3 shrink-0" }] : []),
            ...(data.protocol
              ? [{ className: "", children: [data.protocol] }]
              : []),
          ],
        },
      ],
    }) ?? {
      width:
        22 +
        (data.protocol?.length ?? 0) * 8 +
        (glyph ? 12 + (data.protocol ? 4 : 0) : 0),
      height: 24,
    }
  );
}
/** New kinds opt into an additional row; an absent protocol retains the old exact box. */
export function withProtocolSize<T extends ProbeSize>(
  data: ProtocolData,
  text: T,
): T {
  const row = protocolLabelSize(data);
  return row
    ? {
        ...text,
        width: Math.max(text.width, row.width),
        height: text.height + row.height + (text.height ? PROTOCOL_ROW_GAP : 0),
      }
    : text;
}
export function protocolTextHeight(
  data: ProtocolData,
  total: number,
  hasText: boolean,
): number {
  const row = protocolLabelSize(data);
  return row
    ? Math.max(0, total - row.height - (hasText ? PROTOCOL_ROW_GAP : 0))
    : total;
}
