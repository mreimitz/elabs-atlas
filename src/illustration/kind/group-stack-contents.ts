import type { IllustrationSpec } from "../../spec/dialect/illustration-types";
import type { Part } from "../kit/primitives.mjs";

/**
 * A prop standing inside a stack footprint, exactly at a layer's elevation,
 * belongs to that layer. Labels naming the stack move with that elevation too.
 * This preserves element/part IDs and the authored positions.
 */
export function groupStackContents(
  spec: IllustrationSpec,
  parts: Part[],
  byId: ReadonlyMap<string, Part>,
  arrowParts: Readonly<Record<string, string>>,
): boolean {
  const owned = new Map<string, Part>();
  let hasStack = false;
  for (const stack of spec.elements.filter((el) => el.type === "stack")) {
    const parent = byId.get(stack.id);
    if (!parent || parent.parts.length < 2) continue;
    hasStack = true;
    const [x = 0, y = 0, z = 0] = stack.at;
    const [w = 6, d = 4] = stack.size ?? [];
    const gap = stack.gap ?? 2;
    for (const element of spec.elements) {
      if (
        element === stack ||
        element.type === "stack" ||
        owned.has(element.id)
      )
        continue;
      const [cx = 0, cy = 0, cz = 0] = element.at;
      const index = (cz - z) / gap;
      if (!Number.isInteger(index) || index < 0 || index >= parent.parts.length)
        continue;
      const [w0 = 0, d0 = 0] = element.size ?? [];
      // Panel size is width × upright height, not a floor footprint.
      const [ew, ed] =
        element.type === "panel"
          ? element.facing === "right"
            ? [0, w0]
            : [w0, 0]
          : [w0, d0];
      const inside =
        cx >= x! && cy >= y! && cx + ew <= x! + w && cy + ed <= y! + d;
      if (!inside && element.for !== stack.id) continue;
      const part = byId.get(element.id);
      if (!part) continue;
      const layer = parent.parts[index]!;
      layer.parts.push(part);
      owned.set(element.id, layer);
    }
  }
  for (const arrow of spec.arrows) {
    const layer = owned.get(arrow.from);
    if (!layer || layer !== owned.get(arrow.to)) continue;
    const id = arrowParts[arrow.id];
    const part = parts.find((p) => p.id === id);
    if (part) {
      layer.parts.push(part);
      owned.set(part.id, layer);
    }
  }
  for (let i = parts.length - 1; i >= 0; i--)
    if (owned.has(parts[i]!.id)) parts.splice(i, 1);
  return hasStack;
}
