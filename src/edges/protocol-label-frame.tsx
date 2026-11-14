import type { ReactNode } from "react";
import { CLUSTER_CLASS } from "./edge-label-size";
import { protocolSecurityLabel } from "./protocol-details";
import { ProtocolChip } from "./protocol-chip";
import {
  protocolLabelSize,
  PROTOCOL_ROW_GAP,
  type ProtocolData,
} from "./protocol-label-size";

/** Opt-in companion row; the family reserves this entire box before routing. */
export function ProtocolLabelFrame({
  data,
  width,
  height,
  children,
}: {
  data: ProtocolData;
  width: number;
  height: number;
  children?: ReactNode;
}) {
  if (!protocolLabelSize(data)) return <>{children}</>;
  return (
    <span
      data-slot="connection-label-frame"
      role="group"
      aria-label={[
        data.protocol ??
          data.protocolComponent?.title ??
          data.protocolCatalog?.label,
        protocolSecurityLabel(data.secure),
      ]
        .filter(Boolean)
        .join(", ")}
      className="flex flex-col items-center justify-center"
      style={{ width, height, gap: children ? PROTOCOL_ROW_GAP : 0 }}
    >
      {children}
      <ProtocolChip
        data={data}
        badge={{
          className: `${CLUSTER_CLASS.pill} pointer-events-auto shrink-0`,
        }}
      />
    </span>
  );
}
