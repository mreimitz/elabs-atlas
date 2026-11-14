/**
 * RS-15 / DG-170: the four slots a document reference may fill on a contract drawing
 * (`::image{label icon accent highlight}`), applied to the sanitised tree before it is built.
 * Pure; never touches the raw upload.
 */
import type { IllustrationSlots, SvgElement, SvgNode } from "./sanitise";

export const SLOT_KEYS = ["label", "icon", "accent", "highlight"] as const;

/** The slots in a directive's attribute record, or undefined when none is set. */
export function slotsOf(
  attributes: Readonly<Record<string, unknown>> | undefined,
): IllustrationSlots | undefined {
  if (!attributes) return undefined;
  const out: IllustrationSlots = {};
  for (const key of SLOT_KEYS) {
    const value = attributes[key];
    if (typeof value === "string" && value.trim() !== "")
      out[key] = value.trim();
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

const clone = (node: SvgElement): SvgElement => ({
  tag: node.tag,
  attrs: { ...node.attrs },
  children: node.children.map((c) => (typeof c === "string" ? c : clone(c))),
  // DG-183: a figure's parsed stylesheet travels with its style node (it is data, never text).
  ...(node.sheet ? { sheet: node.sheet } : {}),
});

/** The first element (document order) for which `test` holds. */
function find(
  node: SvgElement,
  test: (el: SvgElement) => boolean,
): SvgElement | null {
  if (test(node)) return node;
  for (const child of node.children) {
    if (typeof child === "string") continue;
    const hit = find(child, test);
    if (hit) return hit;
  }
  return null;
}

function setText(el: SvgElement, text: string): boolean {
  const target = find(el, (n) => n.tag === "text" || n.tag === "tspan");
  if (!target) return false;
  // Keep the first tspan (its x/y/anchor) with the new words; later tspans go.
  const tspan = find(target, (n) => n !== target && n.tag === "tspan");
  if (tspan) {
    tspan.children = [text];
    target.children = [tspan];
  } else target.children = [text];
  return true;
}

/** The box `[x, y, w, h]` of the first rect, circle or ellipse inside `el`. */
export function boxOf(el: SvgElement): [number, number, number, number] | null {
  const shape = find(el, (n) => ["rect", "circle", "ellipse"].includes(n.tag));
  if (!shape) return null;
  const n = (name: string) => Number.parseFloat(shape.attrs[name] ?? "0") || 0;
  if (shape.tag === "rect") {
    const w = n("width");
    const h = n("height");
    return w > 0 && h > 0 ? [n("x"), n("y"), w, h] : null;
  }
  const rx = shape.tag === "circle" ? n("r") : n("rx");
  const ry = shape.tag === "circle" ? n("r") : n("ry");
  return rx > 0 && ry > 0 ? [n("cx") - rx, n("cy") - ry, rx * 2, ry * 2] : null;
}

/**
 * A copy of `tree` with the slots applied.
 * - `label`: the words of the first `data-slot="label"` part are replaced.
 * - `icon`: the `data-slot="icon"` part draws `iconTree` (a sanitised icon drawing) inside its
 *   first shape's box; a part with no measurable box is left as authored.
 * - `highlight`: `data-highlight="true"` on the part named so.
 * `accent` is not a tree change: it re-points `--accent` through `tokenStyle`.
 */
export function applySlots(
  tree: SvgElement,
  slots: IllustrationSlots | undefined,
  iconTree?: SvgElement | null,
): SvgElement {
  if (!slots) return tree;
  const out = clone(tree);
  if (slots.label) {
    const part = find(out, (n) => n.attrs["data-slot"] === "label");
    if (part) setText(part, slots.label);
  }
  if (slots.icon && iconTree) {
    const part = find(out, (n) => n.attrs["data-slot"] === "icon");
    const box = part ? boxOf(part) : null;
    if (part && box) {
      const [x, y, w, h] = box;
      const side = Math.min(w, h);
      const nested: SvgElement = {
        tag: "svg",
        attrs: {
          ...iconTree.attrs,
          x: String(x + (w - side) / 2),
          y: String(y + (h - side) / 2),
          width: String(side),
          height: String(side),
        },
        children: iconTree.children as SvgNode[],
      };
      delete nested.attrs.style;
      part.children = [nested];
    }
  }
  if (slots.highlight) {
    const part = find(out, (n) => n.attrs["data-part"] === slots.highlight);
    if (part) part.attrs["data-highlight"] = "true";
  }
  return out;
}
