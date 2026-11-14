import { groupOverlappingLabels, type LabelBox } from "./overlap-label-groups";
import type { ProxyLabelGroup } from "./proxy-label-groups";

/**
 * Overlap groups computed from where each caption is ACTUALLY drawn. The edge renderer knows
 * its final label anchor (ELK's slot, the route midpoint, the smooth-step centre or a shared
 * port offset); an estimate made elsewhere from layout data disagrees whenever the renderer
 * falls back (live failure 2026-10-07: four captions printed on one point while the estimate
 * put them 50px apart, so no "N flows" chip appeared). One registry per canvas.
 */
export interface LabelAnchor extends LabelBox {
  label: string;
}

export interface LabelRegistry {
  publish(anchor: LabelAnchor): void;
  retract(id: string): void;
  subscribe(listener: () => void): () => void;
  groupOf(id: string): ProxyLabelGroup | undefined;
}

const key = (g: ProxyLabelGroup) =>
  `${g.ownerId}|${g.memberIds.join(",")}|${Math.round(g.x)}|${Math.round(g.y)}`;

export function createLabelRegistry(
  schedule: (run: () => void) => void = queueMicrotask,
): LabelRegistry {
  const anchors = new Map<string, LabelAnchor>();
  const listeners = new Set<() => void>();
  let groups = new Map<string, ProxyLabelGroup>();
  let pending = false;

  const recompute = () => {
    pending = false;
    const next = new Map<string, ProxyLabelGroup>();
    const previous = new Map<string, ProxyLabelGroup>();
    for (const g of groups.values()) previous.set(key(g), g);
    for (const group of groupOverlappingLabels([...anchors.values()])) {
      const members = group.memberIds.map((id) => anchors.get(id)!);
      const full: ProxyLabelGroup = {
        ...group,
        x: members.reduce((sum, m) => sum + m.x, 0) / members.length,
        y: members.reduce((sum, m) => sum + m.y, 0) / members.length,
        labels: members.map((m) => m.label),
      };
      const reused = previous.get(key(full));
      for (const id of group.memberIds) next.set(id, reused ?? full);
    }
    const changed =
      next.size !== groups.size ||
      [...next].some(([id, g]) => groups.get(id) !== g);
    groups = next;
    if (changed) for (const listener of [...listeners]) listener();
  };
  const touch = () => {
    if (pending) return;
    pending = true;
    schedule(recompute);
  };

  return {
    publish(anchor) {
      const old = anchors.get(anchor.id);
      if (
        old &&
        Math.abs(old.x - anchor.x) < 0.5 &&
        Math.abs(old.y - anchor.y) < 0.5 &&
        old.width === anchor.width &&
        old.height === anchor.height &&
        old.label === anchor.label
      )
        return;
      anchors.set(anchor.id, anchor);
      touch();
    },
    retract(id) {
      if (anchors.delete(id)) touch();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    groupOf: (id) => groups.get(id),
  };
}
