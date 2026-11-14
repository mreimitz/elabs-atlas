/**
 * DG-85 — the shape a cover is composed from: a diagram's zones, its nodes as marks and the
 * number of its flows, read tolerantly from the parsed YAML. Pure and React-free, with no
 * workspace or network import, so local Home's search index and the managed Home (which reads
 * only the managed API) share it.
 */
import { parseDocument } from "yaml";

/** A node as a cover draws it: its mark comes from `icon`, else from the catalog entry of `ref`. */
export interface ShapeMark {
  id: string;
  icon?: string;
  ref?: string;
}

export interface ShapeZone {
  id: string;
  title?: string;
  /** 0 for a top-level zone. */
  depth: number;
  /** The zone's own nodes (not those of nested zones). */
  marks: ShapeMark[];
}

export interface DiagramShape {
  zones: ShapeZone[];
  /** Top-level nodes outside every zone. */
  nodes: ShapeMark[];
  flows: number;
  /** Some zones or marks were dropped at the caps. */
  truncated: boolean;
}

export const SHAPE_MAX_ZONES = 12;
export const SHAPE_MAX_MARKS = 24;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** A zone has children or a zone `kind`; anything else in a zone list is a node. */
const isZone = (obj: Record<string, unknown>) =>
  Array.isArray(obj.children) || typeof obj.kind === "string";

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

/**
 * The v0/v1 `zones:` tree, top-level `nodes:` and the `flows:` count, read tolerantly from the
 * parsed document: unknown or malformed parts are skipped, never thrown. Caps keep a cover
 * bounded for any document.
 */
export function extractShape(root: Record<string, unknown>): DiagramShape {
  const shape: DiagramShape = { zones: [], nodes: [], flows: 0, truncated: false };
  let marks = 0;
  const mark = (obj: Record<string, unknown>): ShapeMark | undefined => {
    const id = asString(obj.id);
    if (!id) return undefined;
    if (marks >= SHAPE_MAX_MARKS) {
      shape.truncated = true;
      return undefined;
    }
    marks += 1;
    const icon = asString(obj.icon);
    const ref = asString(obj.ref) ?? asString(obj.component);
    return { id, ...(icon ? { icon } : {}), ...(ref ? { ref } : {}) };
  };
  const walkZones = (list: unknown, depth: number): void => {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (!isRecord(item)) continue;
      if (!isZone(item)) {
        const node = mark(item);
        if (node) {
          const parent = shape.zones[shape.zones.length - 1];
          if (parent && depth > 0) parent.marks.push(node);
          else shape.nodes.push(node);
        }
        continue;
      }
      const id = asString(item.id);
      if (!id) continue;
      if (shape.zones.length >= SHAPE_MAX_ZONES) {
        shape.truncated = true;
        continue;
      }
      const zone: ShapeZone = { id, depth, marks: [] };
      const title = asString(item.title);
      if (title) zone.title = title;
      shape.zones.push(zone);
      const children = Array.isArray(item.children) ? item.children : [];
      for (const child of children) {
        if (!isRecord(child)) continue;
        if (isZone(child)) walkZones([child], depth + 1);
        else {
          const node = mark(child);
          if (node) zone.marks.push(node);
        }
      }
    }
  };
  walkZones(root.zones, 0);
  if (Array.isArray(root.nodes)) {
    for (const item of root.nodes) {
      if (!isRecord(item)) continue;
      const node = mark(item);
      if (node) shape.nodes.push(node);
    }
  }
  if (Array.isArray(root.flows)) {
    shape.flows = root.flows.filter(
      (flow) => typeof flow === "string" || isRecord(flow),
    ).length;
  }
  return shape;
}

/**
 * A document's shape from its YAML text; `undefined` when the text is not a mapping (empty,
 * a list, a scalar) or cannot be read at all. Never throws, whatever the text.
 */
export function shapeOfYaml(text: string): DiagramShape | undefined {
  try {
    const parsed: unknown = parseDocument(text).toJS();
    return isRecord(parsed) ? extractShape(parsed) : undefined;
  } catch {
    return undefined;
  }
}
