import type { StackGrowth } from "../kind/stack-geometry";
import type { SvgNode } from "../kit/primitives.mjs";
const NUMBER = /-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi;
const GEOMETRY = new Set([
  "d",
  "points",
  "transform",
  "x",
  "y",
  "x1",
  "y1",
  "x2",
  "y2",
  "cx",
  "cy",
  "r",
  "rx",
  "ry",
  "width",
  "height",
]);
/** Interpolate matching geometry, never markup, style, IDs or external references. */
export function geometryTween(
  flat: string,
  raised: string,
): (amount: number) => string {
  const a = [...flat.matchAll(NUMBER)].map((m) => Number(m[0]));
  const b = [...raised.matchAll(NUMBER)].map((m) => Number(m[0]));
  if (
    a.length !== b.length ||
    flat.replace(NUMBER, "#") !== raised.replace(NUMBER, "#")
  )
    return (amount) => (amount < 0.5 ? flat : raised);
  return (amount) => {
    let i = 0;
    return raised.replace(NUMBER, () => {
      const j = i++;
      return String(
        Math.round((a[j]! + (b[j]! - a[j]!) * amount) * 1000) / 1000,
      );
    });
  };
}
const flatten = (nodes: readonly SvgNode[]): SvgNode[] =>
  nodes.flatMap((n) => [n, ...flatten(n.children)]);

export function stackGrowthRuntime(
  svg: SVGSVGElement,
  geometry: StackGrowth = {},
  reduced = false,
) {
  const win = svg.ownerDocument.defaultView;
  type Binding = {
    part: Element;
    changes: { el: Element; name: string; value: (amount: number) => string }[];
    amount: number;
    target: number;
    from: number;
    start: number;
  };
  let bindings: Binding[] = [];
  let frame = 0;
  let disposed = false;
  const paint = (b: Binding, amount: number) => {
    b.amount = amount;
    for (const c of b.changes) c.el.setAttribute(c.name, c.value(amount));
  };
  const discover = () => {
    const parts = [...svg.querySelectorAll("[data-part]")];
    bindings = Object.entries(geometry).flatMap(([id, pair]) => {
      const part = parts.find((p) => p.getAttribute("data-part") === id);
      if (!part) return [];
      const elements = [...part.querySelectorAll("*")];
      const flat = flatten(pair.flat),
        raised = flatten(pair.raised);
      const changes: Binding["changes"] = [];
      raised.forEach((node, i) => {
        const el = elements[i],
          other = flat[i];
        if (!el || !other || el.tagName !== node.name) return;
        for (const [name, value] of Object.entries(node.attrs)) {
          if (
            !GEOMETRY.has(name) ||
            other.attrs[name] === undefined ||
            value === other.attrs[name]
          )
            continue;
          changes.push({
            el,
            name,
            value: geometryTween(String(other.attrs[name]), String(value)),
          });
        }
      });
      const b = { part, changes, amount: 0, target: 0, from: 0, start: 0 };
      paint(b, 0);
      return [b];
    });
  };
  const instant = () =>
    reduced ||
    win?.matchMedia?.("(prefers-reduced-motion: reduce)").matches ||
    !win?.requestAnimationFrame;
  const tick = (time: number) => {
    frame = 0;
    if (disposed) return;
    let moving = false;
    for (const b of bindings) {
      if (b.amount === b.target) continue;
      const t = Math.min(1, (time - b.start) / 400);
      const ease = 1 - Math.pow(1 - t, 3);
      paint(b, t === 1 ? b.target : b.from + (b.target - b.from) * ease);
      moving ||= t < 1;
    }
    if (moving) frame = win!.requestAnimationFrame(tick);
  };
  const update = () => {
    if (!bindings.length || bindings.some((b) => !svg.contains(b.part)))
      discover();
    const now = win?.performance.now() ?? 0;
    for (const b of bindings) {
      const target = b.part.closest("[data-stack-active]") ? 1 : 0;
      if (target !== b.target) {
        b.from = b.amount;
        b.target = target;
        b.start = now;
      }
      if (instant()) paint(b, target);
    }
    if (!frame && !instant() && bindings.some((b) => b.amount !== b.target))
      frame = win!.requestAnimationFrame(tick);
  };
  const beforePrint = () => {
    if (frame) win?.cancelAnimationFrame(frame);
    frame = 0;
    bindings.forEach((b) => paint(b, 1));
  };
  const afterPrint = () => {
    bindings.forEach((b) => paint(b, b.target));
  };
  win?.addEventListener("beforeprint", beforePrint);
  win?.addEventListener("afterprint", afterPrint);
  return {
    update,
    dispose() {
      disposed = true;
      if (frame) win?.cancelAnimationFrame(frame);
      bindings.forEach((b) => paint(b, 1));
      win?.removeEventListener("beforeprint", beforePrint);
      win?.removeEventListener("afterprint", afterPrint);
    },
  };
}
