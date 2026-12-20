/**
 * DG-606 (phase A, part b): the types and helpers of the design system's Documents and Diagrams
 * pages and their overview blocks. The shapes mirror the `documents` and `diagrams` read parts
 * (server/managed/design-system-documents-diagrams.mjs). Pure: no React.
 */
import type { DocumentLook, DocumentZoneLook } from "./design-fixtures";

export interface ColourPair {
  light: string;
  dark: string;
}

export type DocumentPageName = "cover" | "contents" | "chapter" | "closing";

export interface DocumentPart {
  id: string;
  label: string;
  content: "logo" | "art" | "text";
  piece: string | null;
  on: string;
  anchor: string | null;
  size: number | null;
  bleed: boolean;
  rect: { x: number; y: number; w: number; h: number } | null;
}

export interface DocumentDesignPart {
  documentId: string;
  name: string;
  label: string;
  version: string;
  family: string;
  contents: boolean;
  pages: { kind: DocumentPageName; label: string }[];
  parts: DocumentPart[];
  /** The readable documents drawn with it; up to five named by title (DG-623). */
  usage: { documents: number | null; assets: { id: string; title: string }[] };
}

export interface DocumentsPart {
  designs: DocumentDesignPart[];
  total: number;
}

export interface DiagramsPart {
  lens: "technical";
  authored: boolean;
  nodes: {
    id: string;
    label: string;
    fill: ColourPair | null;
    text: ColourPair | null;
  }[];
  flows: {
    id: string;
    label: string;
    stroke: ColourPair | null;
    width: number;
    dash: string;
    marker: string;
  }[];
  zones: {
    fill: ColourPair | null;
    radius: number;
    accentHeight: number;
    accents: { id: string; label: string; colour: ColourPair | null }[];
  };
  infrastructure: { fill: ColourPair | null; text: ColourPair | null };
  counts: {
    nodes: number;
    flows: number;
    zones: number;
    infrastructure: number;
  };
}

const plural = (count: number, one: string, many = `${one}s`): string =>
  `${count} ${count === 1 ? one : many}`;

/** The link text of the overview's Documents block: "2 designs". */
export const documentsLink = (documents: DocumentsPart): string =>
  plural(documents.total, "design");

/** The link text of the overview's Diagrams block. */
export const DIAGRAMS_LINK = "Diagram look";

/**
 * The overview block's count line, one entry per style group:
 * "2 node styles · 2 flow styles · 5 zone styles · 1 infrastructure style".
 */
export function diagramsSummary(diagrams: DiagramsPart): string {
  const { nodes, flows, zones, infrastructure } = diagrams.counts;
  return [
    plural(nodes, "node style"),
    plural(flows, "flow style"),
    plural(zones, "zone style"),
    plural(infrastructure, "infrastructure style"),
  ].join(" · ");
}

/**
 * A design's family as its meta line reads it: "Whitepaper family". The document editor names
 * this setting Family, so the page says family, never layout.
 */
export const familyLine = (family: string): string =>
  `${family.charAt(0).toUpperCase()}${family.slice(1)} family`;

/** The usage line of a design: "Used on 18 documents", or nothing when it was not measured. */
export function documentUsage(design: DocumentDesignPart): string | null {
  const count = design.usage.documents;
  return count === null ? null : `Used on ${plural(count, "document")}`;
}

/** The part as the document renderer's zone (`DocumentZoneLook`). */
export function zoneOf(part: DocumentPart): DocumentZoneLook {
  return {
    id: part.id,
    content: part.content,
    ...(part.piece ? { piece: part.piece } : {}),
    on: part.on,
    ...(part.anchor ? { anchor: part.anchor } : {}),
    ...(part.size !== null ? { size: part.size } : {}),
    ...(part.bleed ? { bleed: true } : {}),
    ...(part.rect ? { rect: part.rect } : {}),
  };
}

/** The design as the document renderer's look. */
export function lookOfDesign(design: DocumentDesignPart): DocumentLook {
  return {
    family: design.family,
    contents: design.contents,
    zones: design.parts.map(zoneOf),
  };
}

/** One part's line: "On the cover · anchored top-left". */
export function partWhere(part: DocumentPart): string {
  const on =
    part.on === "every"
      ? "On every page"
      : `On the ${part.on === "chapter" ? "chapter opener" : part.on}`;
  return part.anchor
    ? `${on} · anchored ${part.anchor.replace(/-/g, " ")}`
    : on;
}

/** The dash pattern as the SVG draws it; "none" is a solid line. */
export const dashOf = (dash: string): string | undefined =>
  dash === "none" ? undefined : dash;

/** The hex a pair draws in the given scheme, or null. */
export const inScheme = (
  pair: ColourPair | null,
  scheme: "light" | "dark",
): string | null => (pair ? pair[scheme] : null);
