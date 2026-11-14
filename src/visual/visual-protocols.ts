import { protocolCatalogKey } from "../spec/dialect/protocol";
import { visualLabelRunWidth } from "./visual-label-mode";
import type { BudgetLabelData } from "../edges/label-budget";
import type { VisualFlow, VisualRelationship } from "./visual-model";

export type VisualProtocol = Pick<
  VisualRelationship,
  | "protocol"
  | "protocolRef"
  | "protocolCatalog"
  | "protocolComponent"
  | "secure"
>;

/** An annotation may bundle different protocols. Keep each frozen identity intact. */
export function visualProtocols(flow: VisualFlow): VisualProtocol[] {
  const protocols = new Map<string, VisualProtocol>();
  for (const relationship of flow.relationships ?? []) {
    if (!relationship.protocolRef) continue;
    const {
      protocol,
      protocolRef,
      protocolCatalog,
      protocolComponent,
      secure,
    } = relationship;
    const value = {
      protocol,
      protocolRef,
      protocolCatalog,
      secure,
      ...(protocolComponent ? { protocolComponent } : {}),
    };
    protocols.set(
      JSON.stringify([
        protocol,
        protocolRef,
        protocolCatalogKey(protocolCatalog),
        secure,
      ]),
      value,
    );
  }
  return [...protocols.values()];
}

/** Fixed one-line badge widths keep browser and offline routing deterministic. The 8px
 * monospace advance is conservative at text-code size; the catalog mark retains its 12px slot. */
export function visualProtocolWidth(protocol: VisualProtocol): number {
  return (
    22 + (protocol.protocol?.length ?? 0) * 8 + 12 + (protocol.protocol ? 4 : 0)
  );
}

export function visualProtocolLabelWidth(
  label: string | undefined,
  process: string | undefined,
  protocols: readonly VisualProtocol[],
  mode?: BudgetLabelData,
): number {
  const text = [process, label].filter(Boolean).join(": ");
  return (
    (text
      ? Math.min(192, visualLabelRunWidth(label, process, mode) + 16) + 4
      : 0) +
    protocols.reduce(
      (width, protocol) => width + visualProtocolWidth(protocol),
      0,
    ) +
    Math.max(0, protocols.length - 1) * 4 +
    8
  );
}
