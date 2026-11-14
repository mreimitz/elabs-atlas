// DG-122 C — measures a diagram's layout the way the acts checks read it: the whole drawing's
// extent, the number of top-level rank bands along the main axis, the top-level zones' boxes and
// the node overlaps. Used by scripts/tests/acts.test.mjs and on its own:
//
//   node scripts/acts-measure.mjs <file.yaml> [...]
//
// prints one JSON line per file and direction (LR, TB). Boxes use the layout baseline's fixed
// stub sizes (scripts/layout-baseline.mjs), so the numbers compare runs, not the browser.
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { stubSize } from "./layout-baseline.mjs";
import { corpusDir, frozenCatalog } from "./kind-baseline.mjs";

const loadFile = async (path) => {
  try {
    return { text: await readFile(join(corpusDir, path), "utf8"), mtime: 1 };
  } catch {
    return null;
  }
};

const sizeNodes = (nodes) =>
  nodes.map((node) => {
    const { width, height } = stubSize(node);
    return { ...node, width, height, measured: { width, height } };
  });

/** Absolute boxes of laid-out React Flow nodes (positions are relative to the parent). */
export function absoluteBoxes(nodes) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const at = (n) => {
    let x = n.position.x;
    let y = n.position.y;
    for (
      let p = byId.get(n.parentId ?? "");
      p;
      p = byId.get(p.parentId ?? "")
    ) {
      x += p.position.x;
      y += p.position.y;
    }
    return { x, y };
  };
  return nodes
    .filter((n) => !n.hidden)
    .map((n) => {
      const { x, y } = at(n);
      const width = n.width ?? n.measured?.width ?? 0;
      const height = n.height ?? n.measured?.height ?? 0;
      return {
        id: n.id,
        type: n.type,
        parentId: n.parentId,
        x,
        y,
        width,
        height,
      };
    });
}

/** Distinct bands along `axis` ("x" or "y"): overlapping intervals merge into one band. */
export function bandCount(boxes, axis) {
  const size = axis === "x" ? "width" : "height";
  const spans = boxes
    .map((b) => [b[axis], b[axis] + b[size]])
    .sort((a, b) => a[0] - b[0]);
  let count = 0;
  let end = -Infinity;
  for (const [start, stop] of spans) {
    if (start >= end - 0.5) count++;
    end = Math.max(end, stop);
  }
  return count;
}

/** Pairs of leaf nodes (not zones, not notes) whose boxes overlap by more than 1 px. */
export function overlaps(boxes) {
  const leaves = boxes.filter(
    (b) => b.type !== "arch/zone" && b.type !== "arch/note",
  );
  const out = [];
  for (let i = 0; i < leaves.length; i++)
    for (let j = i + 1; j < leaves.length; j++) {
      const a = leaves[i];
      const b = leaves[j];
      const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      if (w > 1 && h > 1) out.push([a.id, b.id]);
    }
  return out;
}

/** Pairs of top-level boxes (zones and nodes at the root) that overlap by more than 1 px. */
export function topOverlaps(boxes) {
  const top = boxes.filter(
    (b) => b.parentId === undefined && b.type !== "arch/note",
  );
  return overlaps(top.map((b) => ({ ...b, type: "top" })));
}

export async function loadMeasure() {
  const { ssrTestServer } = await import("./tests/helpers/vite-server.mjs");
  const root = fileURLToPath(new URL("../", import.meta.url));
  const server = await ssrTestServer(root);
  const load = (path) => server.ssrLoadModule(`${root}src/${path}`);
  const api = await load("server-surface.ts");
  const { layoutDiagram } = await load("layout/layout-from-spec.ts");
  const { toReactFlow } = await load("spec/flow-spec/index.ts");
  const { ARCH_DEFINITIONS } = await load("spec/compile/arch-definitions.ts");
  const catalog = await frozenCatalog();
  /** Lay `text` out in `direction`; `edit` may change the AST-derived spec first. */
  const measure = async (text, direction) => {
    const checked = await api.checkDiagramResolved(text, loadFile, catalog);
    const spec = {
      ...checked.spec,
      layout: { ...checked.spec.layout, direction },
    };
    const graph = toReactFlow(spec, ARCH_DEFINITIONS);
    const result = await layoutDiagram(sizeNodes(graph.nodes), graph.edges, {
      direction,
      noteAnchors: checked.view.noteAnchors,
      collapse: checked.view.collapsed,
    });
    const boxes = absoluteBoxes(result.nodes);
    const left = Math.min(...boxes.map((b) => b.x));
    const top = Math.min(...boxes.map((b) => b.y));
    const right = Math.max(...boxes.map((b) => b.x + b.width));
    const bottom = Math.max(...boxes.map((b) => b.y + b.height));
    const topLevel = boxes.filter(
      (b) => b.parentId === undefined && b.type === "arch/zone",
    );
    const main = direction === "LR" ? "x" : "y";
    return {
      direction,
      width: Math.round(right - left),
      height: Math.round(bottom - top),
      mainExtent: Math.round(main === "x" ? right - left : bottom - top),
      ranks: bandCount(topLevel, main),
      overlaps: overlaps(boxes).length,
      topOverlaps: topOverlaps(boxes).length,
      zones: Object.fromEntries(
        topLevel.map((b) => [
          b.id,
          [
            Math.round(b.x - left),
            Math.round(b.y - top),
            Math.round(b.width),
            Math.round(b.height),
          ],
        ]),
      ),
      boxes,
      result,
      checked,
    };
  };
  return { measure, close: () => server.close(), api, load };
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
) {
  const { measure, close } = await loadMeasure();
  try {
    for (const file of process.argv.slice(2)) {
      const text = await readFile(file, "utf8");
      for (const direction of ["LR", "TB"]) {
        const {
          boxes: _b,
          result: _r,
          checked: _c,
          ...m
        } = await measure(text, direction);
        console.log(JSON.stringify({ file, ...m }));
      }
    }
  } finally {
    await close();
  }
}
