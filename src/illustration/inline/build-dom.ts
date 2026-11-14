/**
 * RS-15 / DG-170: builds live SVG nodes from the sanitised tree. Every element and attribute is
 * created one by one (`createElementNS`, `setAttribute`), so nothing from the upload is parsed as
 * markup by the page.
 */
import { SVG_NS, type SvgElement, type SvgNode } from "./sanitise";

const XLINK_NS = "http://www.w3.org/1999/xlink";
const XML_NS = "http://www.w3.org/XML/1998/namespace";

function setAttribute(el: Element, name: string, value: string) {
  if (name === "xlink:href") el.setAttributeNS(XLINK_NS, name, value);
  else if (name === "xml:space" || name === "xml:lang")
    el.setAttributeNS(XML_NS, name, value);
  else el.setAttribute(name, value);
}

/** One node of the tree as a DOM node owned by `doc`. */
export function buildNode(doc: Document, node: SvgNode): Node {
  if (typeof node === "string") return doc.createTextNode(node);
  const el = doc.createElementNS(SVG_NS, node.tag);
  for (const [name, value] of Object.entries(node.attrs))
    setAttribute(el, name, value);
  for (const child of node.children) el.appendChild(buildNode(doc, child));
  return el;
}

/** The children of the tree root (the root itself is the caller's own `<svg>`). */
export function buildChildren(doc: Document, tree: SvgElement): Node[] {
  return tree.children.map((child) => buildNode(doc, child));
}

/** Root attributes the caller's own `<svg>` takes from the drawing (everything but the style). */
export function rootAttributes(tree: SvgElement): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(tree.attrs)) {
    if (
      name === "style" ||
      name === "id" ||
      name === "width" ||
      name === "height"
    )
      continue;
    out[name] = value;
  }
  return out;
}
