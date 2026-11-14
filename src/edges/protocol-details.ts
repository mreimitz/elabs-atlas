import type { CatalogRefEntry } from "../spec/dialect/catalog-refs";
import { ARCH_KIND_LABEL } from "../nodes/arch-node-data";
import { safeHref, type NodeDetails } from "../interaction/node-details";
import { KIND_BADGE, drillMarkIcon } from "../interaction/drill-refs";
import { SECURE_WORDS } from "./edge-style";
import type { DataFlowEdgeData, FlowSecure } from "./data-flow-edge-data";

export function protocolSecurityLabel(secure?: FlowSecure): string | undefined {
  return secure === "none"
    ? "No transport security"
    : secure
      ? SECURE_WORDS[secure]
      : undefined;
}

/** A protocol-tagged entry says "Protocol"; any other catalog item names its own kind. */
function catalogEyebrow(entry: CatalogRefEntry): string {
  if (entry.tags?.includes("protocol") || !entry.kind) return "Protocol";
  return Object.hasOwn(ARCH_KIND_LABEL, entry.kind)
    ? ARCH_KIND_LABEL[entry.kind as keyof typeof ARCH_KIND_LABEL]
    : "Protocol";
}

/** Use the compiled revision's entry, never the mutable catalog head. */
export function protocolDetails(
  entry: CatalogRefEntry,
  secure?: FlowSecure,
): NodeDetails {
  const security = protocolSecurityLabel(secure);
  return {
    kind: "service",
    name: entry.label,
    eyebrow: catalogEyebrow(entry),
    subtitle: entry.name,
    icon: entry.icon,
    description: entry.description,
    documentation: entry.documentation,
    docs: safeHref(entry.docs),
    docsUnverified: Boolean(entry.docsUnverified),
    badges: [...(entry.part?.badges ?? []), ...(security ? [security] : [])],
    catalog: {
      vendor: entry.vendor,
      entry: entry.name.slice(entry.vendor.length + 1),
    },
  };
}

/** A catalog mark supplies appearance while the component remains the inspected subject. */
export function protocolComponentDetails(
  component: NonNullable<DataFlowEdgeData["protocolComponent"]>,
  entry?: CatalogRefEntry,
  secure?: FlowSecure,
): NodeDetails {
  const security = protocolSecurityLabel(secure);
  return {
    kind: "composite",
    name: component.title,
    eyebrow: KIND_BADGE[component.kind],
    // DG-285: no storage file name under the title (a hosted one is the document's id); the
    // card's technical details carry the reference.
    icon:
      entry?.icon ??
      drillMarkIcon({
        componentIcon: component.icon,
        componentKind: component.kind,
      }),
    description: component.description,
    componentPath: component.path,
    docsUnverified: false,
    badges: security ? [security] : [],
  };
}
