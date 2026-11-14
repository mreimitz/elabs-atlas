import type { CatalogRefEntry } from "./catalog-refs";
import type { DiagramKind, FlowSecure } from "./types";

export type ProtocolComponent = {
  path: string;
  title: string;
  kind: DiagramKind;
  icon?: string;
  description?: string;
};

/** Optional connection identity, shared across diagram kinds. */
export type ProtocolFields = {
  protocol?: string;
  protocolRef?: string;
  secure?: FlowSecure;
  /** Resolved from the supplied catalog snapshot; never authored. */
  protocolCatalog?: CatalogRefEntry;
  /** Resolved workspace identity; never authored. */
  protocolComponent?: ProtocolComponent;
};

/** Copy only defined connection data, preserving historical objects when absent. */
export function protocolData(value: ProtocolFields): ProtocolFields {
  const data: ProtocolFields = {};
  if (value.protocol !== undefined) data.protocol = value.protocol;
  if (value.protocolRef !== undefined) data.protocolRef = value.protocolRef;
  if (value.secure !== undefined) data.secure = value.secure;
  if (value.protocolCatalog !== undefined)
    data.protocolCatalog = value.protocolCatalog;
  if (value.protocolComponent !== undefined)
    data.protocolComponent = value.protocolComponent;
  return data;
}

/** Snapshot serializers may reorder object properties without changing catalog content. */
export function protocolCatalogKey(entry: CatalogRefEntry | undefined): string {
  return JSON.stringify(entry ?? null, (_key, value: unknown) =>
    value !== null && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(
          Object.entries(value).sort(([a], [b]) =>
            a < b ? -1 : a > b ? 1 : 0,
          ),
        )
      : value,
  );
}

export const PROTOCOL_FLOW_FIELDS = {
  protocol: { kind: "string" },
  protocolRef: { kind: "string" },
  protocolCatalog: { kind: "object" },
  protocolComponent: { kind: "object" },
  secure: { kind: "string" },
} as const;
