/** The details card's read model. Keep catalog precedence and link safety outside React. */
import type { Node } from "../compat/flow";
import type { CatalogEntry } from "../catalog/catalog-entry";
import {
  ARCH_COMPOSITE_TYPE,
  ARCH_KIND_DEFAULT_ICON,
  ARCH_KIND_LABEL,
  ARCH_NODE_TYPE,
  type ArchMarkedKind,
  type ArchNodeData,
  type ArchNodeStatus,
} from "../nodes/arch-node-data";
import { suppliedBy } from "../spec/dialect/catalog-refs";
import {
  docsSectionLink,
  type DocsSectionLink,
} from "../spec/dialect/docs-link";
import { refFileOf } from "../spec/dialect/ids";
import { SEQ_PARTICIPANT_TYPE } from "../spec/flow-spec/sequence";
import { MK_REGION_TYPE, MK_TILE_TYPE } from "../spec/flow-spec/marketecture";
import { PROC_LANE_TYPE, PROC_STEP_TYPE } from "../spec/flow-spec/process";
import { TREE_NODE_TYPE } from "../spec/flow-spec/tree";
import { ERD_ENTITY_TYPE } from "../spec/flow-spec/erd";
import { KIND_BADGE, drillMarkIcon, drillRefOf } from "./drill-refs";

const MARKED_KINDS = Object.keys(ARCH_KIND_LABEL) as ArchMarkedKind[];

/** DG-114: the other kinds' elements that may stand for something. */
const ELEMENT_KINDS = {
  [SEQ_PARTICIPANT_TYPE]: "participant",
  [MK_TILE_TYPE]: "tile",
  [MK_REGION_TYPE]: "region",
  [PROC_STEP_TYPE]: "step",
  [TREE_NODE_TYPE]: "tree-node",
  // DG-115 (owner 2026-10-27): a lane's title strip and an ERD table or view.
  [PROC_LANE_TYPE]: "lane",
  [ERD_ENTITY_TYPE]: "table",
} as const;
type ElementKind = (typeof ELEMENT_KINDS)[keyof typeof ELEMENT_KINDS];
const ELEMENT_LABEL: Record<ElementKind, string> = {
  participant: "Participant",
  tile: "Tile",
  region: "Region",
  step: "Step",
  "tree-node": "Tree node",
  lane: "Lane",
  table: "Table",
};
const ELEMENT_ICON: Record<ElementKind, string> = {
  participant: "lucide/box",
  tile: "lucide/box",
  region: "lucide/layout-dashboard",
  step: "lucide/workflow",
  "tree-node": "lucide/folder-tree",
  lane: "lucide/users",
  table: "lucide/table",
};
const elementKindOf = (node: Node): ElementKind | undefined =>
  node.type && Object.hasOwn(ELEMENT_KINDS, node.type)
    ? ELEMENT_KINDS[node.type as keyof typeof ELEMENT_KINDS]
    : undefined;

const isElementKind = (kind: DetailKind): kind is ElementKind =>
  Object.hasOwn(ELEMENT_LABEL, kind);

type ElementData = {
  title?: string;
  description?: string;
  icon?: string;
  catalogEntry?: string;
  docs?: string;
  href?: string;
  laneGrid?: { label?: string; title?: string; icon?: string };
};

export type DetailKind = ArchMarkedKind | "composite" | ElementKind;

const text = (value: unknown) =>
  typeof value === "string" && value.trim() !== "" ? value : undefined;

/** Zones and notes already expose their content on the canvas. Another kind's element shows a
 * card only when it has something to show: a reference, a description or a documentation link. */
export function detailKind(node: Node): DetailKind | undefined {
  if (node.type === ARCH_COMPOSITE_TYPE) return "composite";
  const element = elementKindOf(node);
  if (element) {
    const data = node.data as ElementData;
    return (text(data.catalogEntry) ??
      drillRefOf(data) ??
      text(data.description) ??
      safeHref(data.docs) ??
      docsSectionLink(data.docs) ??
      safeHref(data.href))
      ? element
      : undefined;
  }
  return MARKED_KINDS.find((kind) => ARCH_NODE_TYPE[kind] === node.type);
}

/** Shared diagrams are untrusted: only absolute web links are actionable. */
export function safeHref(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}

/** A catalog reference keeps its identity when its display icon is overridden. */
export function catalogNameOfNode(node: Node | undefined): string | undefined {
  if (node && elementKindOf(node)) {
    const name = text((node.data as ElementData).catalogEntry);
    return name && !name.startsWith("lucide/") ? name : undefined;
  }
  if (!node || !detailKind(node) || node.type === ARCH_COMPOSITE_TYPE)
    return undefined;
  const data = node.data as ArchNodeData;
  const name = data.catalogEntry ?? data.icon;
  return typeof name === "string" && !name.startsWith("lucide/")
    ? name
    : undefined;
}

/** Only the compiler's normalized workspace path can become an internal route. */
export function componentPathOf(
  data: Pick<ArchNodeData, "component" | "broken">,
): string | undefined {
  const path = data.component;
  return !data.broken &&
    typeof path === "string" &&
    refFileOf(`ws/${path}`) === path
    ? path
    : undefined;
}

export interface NodeDetails {
  kind: DetailKind;
  name: string;
  eyebrow: string;
  product?: string;
  subtitle?: string;
  icon: string;
  badges: readonly string[];
  description?: string;
  documentation?: string;
  docs?: string;
  docsUnverified: boolean;
  /**
   * DG-147: the node's own `docs` names a section of a hosted document. It replaces the web link
   * (`docs` is then absent, the catalog's included): the hosted card opens the section instead.
   */
  docsSection?: DocsSectionLink;
  status?: ArchNodeStatus;
  catalog?: { vendor: string; entry: string };
  componentPath?: string;
  componentState?: "draft" | "published";
  /** DG-286: the node's `links` as written (the card lists them, §8.2); absent when none. */
  links?: readonly { to: string; title?: string }[];
}

const STATUSES: readonly ArchNodeStatus[] = [
  "ok",
  "degraded",
  "down",
  "planned",
];

/**
 * The card's documentation link: the node's own section link (DG-147), else its own web link,
 * else the catalog's, unless `clearable` and the node's own `docs` is empty. A section link
 * keeps every web link away, the catalog's included, as the node's own web link does.
 */
function docsOf(
  data: { docs?: unknown; href?: unknown },
  catalog: { docs?: string; docsUnverified?: boolean } | undefined,
  clearable: boolean,
): Pick<NodeDetails, "docs" | "docsUnverified" | "docsSection"> {
  const docsSection = docsSectionLink(data.docs);
  if (docsSection) return { docsUnverified: false, docsSection };
  const ownDocs = safeHref(data.docs) ?? safeHref(data.href);
  const docsCleared =
    clearable && typeof data.docs === "string" && data.docs.trim() === "";
  const docs = docsCleared ? undefined : (ownDocs ?? safeHref(catalog?.docs));
  return {
    docs,
    docsUnverified: Boolean(docs && !ownDocs && catalog?.docsUnverified),
  };
}

function elementDetails(
  node: Node,
  kind: ElementKind,
  entry?: CatalogEntry,
  iconEntry?: CatalogEntry,
): NodeDetails {
  const data = node.data as ElementData;
  const lane = data.laneGrid;
  const drill = drillRefOf(node.data);
  const catalog = entry
    ? suppliedBy(entry, new Map(iconEntry ? [[iconEntry.name, iconEntry]] : []))
    : undefined;
  return {
    kind,
    name:
      text(data.title) ??
      text(lane?.label) ??
      text(lane?.title) ??
      drill?.componentTitle ??
      entry?.label ??
      node.id,
    eyebrow: ELEMENT_LABEL[kind],
    subtitle: drill
      ? `${KIND_BADGE[drill.componentKind]}: ${drill.componentTitle}`
      : undefined,
    icon:
      text(data.icon) ??
      text(lane?.icon) ??
      (drill
        ? drillMarkIcon(drill)
        : // DG-115: an ERD table never draws its catalog icon; its card shows it.
          (text(entry?.icon) ?? ELEMENT_ICON[kind])),
    badges: [],
    description:
      text(data.description) ??
      drill?.componentDescription ??
      text(catalog?.description),
    documentation: entry?.documentation,
    ...docsOf(data, catalog, false),
    catalog: entry
      ? {
          vendor: entry.vendor,
          entry: entry.name.slice(entry.vendor.length + 1),
        }
      : undefined,
    componentPath: componentPathOf({ component: drill?.component }),
  };
}

export function resolveNodeDetails(
  node: Node,
  entry?: CatalogEntry,
  iconEntry?: CatalogEntry,
): NodeDetails | undefined {
  const kind = detailKind(node);
  if (!kind) return undefined;
  if (isElementKind(kind)) return elementDetails(node, kind, entry, iconEntry);
  const data = node.data as ArchNodeData;
  const catalog = entry
    ? suppliedBy(entry, new Map(iconEntry ? [[iconEntry.name, iconEntry]] : []))
    : undefined;
  // DG-115: a protocol entry placed as a node draws as a service; its card still says "Protocol".
  const label =
    kind === "composite"
      ? "Diagram reference"
      : kind === "service" && entry?.tags.includes("protocol")
        ? "Protocol"
        : ARCH_KIND_LABEL[kind];
  const provider = text(data.provider);
  return {
    kind,
    name: data.title,
    eyebrow: provider ? `${provider} · ${label}` : label,
    product: entry?.label !== data.title ? text(entry?.label) : undefined,
    subtitle: text(data.subtitle),
    icon:
      data.icon ??
      (kind === "composite" ? "lucide/layers" : ARCH_KIND_DEFAULT_ICON[kind]),
    badges: data.badges ?? [],
    description:
      typeof data.description === "string"
        ? data.description
        : text(catalog?.description),
    documentation: entry?.documentation,
    ...docsOf(data, catalog, true),
    status: STATUSES.find((status) => status === data.status),
    catalog: entry
      ? {
          vendor: entry.vendor,
          entry: entry.name.slice(entry.vendor.length + 1),
        }
      : undefined,
    componentState: data.componentState,
    componentPath: kind === "composite" ? componentPathOf(data) : undefined,
    ...(data.links?.length ? { links: data.links } : {}), // DG-286
  };
}
