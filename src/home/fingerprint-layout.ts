/**
 * DG-85 — what a fingerprint cover draws, from the index's `DiagramShape`. Pure and
 * deterministic: the same shape always yields the same composition, so a cover never flickers
 * between renders and a test can assert it. React-free.
 */
import type { DiagramShape, ShapeMark } from "../workspace/diagram-shape";

export interface FingerprintPlate {
  id: string;
  title?: string;
  /** 0, 1 or 2: deeper zones share the last tier. */
  tier: 0 | 1 | 2;
  marks: ShapeMark[];
  /** Marks this plate holds beyond the ones drawn. */
  more: number;
}

export interface Fingerprint {
  plates: FingerprintPlate[];
  /** Top-level nodes outside every zone. */
  loose: ShapeMark[];
  /** One short hairline per flow, up to the cap. */
  ticks: number;
  /** Flows beyond the ticks drawn. */
  moreFlows: number;
  /** Nothing to draw: the caller shows its fallback. */
  empty: boolean;
}

export const FINGERPRINT_CAPS = {
  plates: 6,
  marksPerPlate: 6,
  loose: 8,
  ticks: 12,
} as const;

export function fingerprintLayout(
  shape: DiagramShape,
  caps: typeof FINGERPRINT_CAPS = FINGERPRINT_CAPS,
): Fingerprint {
  const plates = shape.zones
    .filter((zone) => zone.marks.length > 0)
    .slice(0, caps.plates)
    .map<FingerprintPlate>((zone) => ({
      id: zone.id,
      ...(zone.title ? { title: zone.title } : {}),
      tier: Math.min(zone.depth, 2) as 0 | 1 | 2,
      marks: zone.marks.slice(0, caps.marksPerPlate),
      more: Math.max(0, zone.marks.length - caps.marksPerPlate),
    }));
  const loose = shape.nodes.slice(0, caps.loose);
  const ticks = Math.min(shape.flows, caps.ticks);
  return {
    plates,
    loose,
    ticks,
    moreFlows: Math.max(0, shape.flows - ticks),
    empty: plates.length === 0 && loose.length === 0,
  };
}
