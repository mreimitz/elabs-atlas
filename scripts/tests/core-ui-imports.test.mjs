/**
 * DG-219 — core code must not grow new imports of UI code, and the largest import cycle must not
 * grow. Both are read from the gate's own dependency graph (`scripts/gate-plan.mjs`), the one
 * that decides which unit tests a change runs, so type-only imports do not count here either.
 *
 * Owner decisions 2026-10-27: a ratchet, not a clean sweep. The imports from core folders into UI
 * folders that existed after the DG-219 cuts are listed exactly below; a new one fails, and so
 * does a listed one that is gone (remove it from the list, so it cannot come back unnoticed). The
 * largest cycle is bound at exactly its size after the cuts, 36 files, and may only shrink
 * (DG-258: 35, with the noted placeholder out of `story-figure.tsx`).
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { buildGraph } from "../gate-plan.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));

/** Parsing, state, layout, catalog reading and styling: what the UI is built on. */
const CORE = /^src\/(spec|state|layout|catalog|style)\//;
/** The shell, panes, workspace client, edge renderers and managed screens. */
const UI = /^src\/(shell|panes|workspace|edges|managed)\//;

/** Core-to-UI imports allowed today. Only ever remove lines; never add one. */
const ALLOWED = [
  "src/catalog/catalog-folder-tree.tsx > src/shell/dialog-shell.tsx",
  "src/catalog/design-overrides.ts > src/managed/document-export/designs/page-art.ts",
  "src/catalog/entry-editor.tsx > src/shell/copy.ts",
  "src/catalog/entry-editor.tsx > src/shell/dialog-shell.tsx",
  "src/catalog/entry-view.tsx > src/managed/clone-catalog-file.ts",
  "src/catalog/entry-view.tsx > src/managed/create-component.tsx",
  "src/catalog/entry-view.tsx > src/shell/sign-in-screen.tsx",
  "src/catalog/image-picker.tsx > src/shell/dialog-shell.tsx",
  "src/catalog/use-catalog-editable.ts > src/shell/sign-in-screen.tsx",
  "src/layout/families/erd-place.ts > src/edges/protocol-label-size.ts",
  "src/layout/families/lane-grid-layout.ts > src/edges/protocol-label-size.ts",
  "src/layout/families/lane-grid-route.ts > src/edges/protocol-label-size.ts",
  "src/layout/families/swimlane-layered-place.ts > src/edges/protocol-label-size.ts",
  "src/layout/families/tree-model.ts > src/edges/protocol-label-size.ts",
  "src/layout/layout-controls.tsx > src/shell/with-tooltip.tsx",
  "src/layout/layout-from-spec.ts > src/edges/data-flow-edge-data.ts",
  "src/layout/layout-from-spec.ts > src/edges/edge-label-size.ts",
  "src/layout/layout-from-spec.ts > src/edges/group-flow-labels.ts",
  "src/layout/layout-from-spec.ts > src/edges/zone-endpoint.ts",
  "src/layout/layout-sketch.ts > src/edges/label-budget.ts",
  "src/layout/node-size-estimate.ts > src/edges/label-budget.ts",
  "src/layout/use-manual-layout.ts > src/shell/mode-store.ts",
  "src/spec/compile/registry.ts > src/edges/edge-style.ts",
  "src/spec/compile/registry.ts > src/edges/message-edge-style.ts",
  "src/state/diagram-store.ts > src/shell/lens-store.ts",
  "src/state/history.ts > src/shell/focus.ts",
  "src/state/history.ts > src/shell/lens-store.ts",
  "src/state/pipeline.ts > src/edges/group-flow-labels.ts",
  "src/style/config-service.ts > src/workspace/client.ts",
];

/** Files in the largest import cycle after the DG-219 cuts. Only ever lower it. */
const MAX_CYCLE = 35;

const files = execFileSync(
  "git",
  ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
  { cwd: root, encoding: "utf8" },
)
  .split("\0")
  .filter((file) => file && existsSync(`${root}/${file}`));
const graph = buildGraph(files, (file) =>
  readFileSync(`${root}/${file}`, "utf8"),
);

/** The largest strongly connected component among `src/` files (Tarjan, iterative). */
function largestCycle() {
  const nodes = [...graph.deps.keys()].filter((file) =>
    file.startsWith("src/"),
  );
  const inSrc = new Set(nodes);
  const index = new Map();
  const low = new Map();
  const onStack = new Set();
  const stack = [];
  let next = 0;
  let largest = [];
  for (const start of nodes) {
    if (index.has(start)) continue;
    const work = [[start, null]];
    while (work.length) {
      const top = work.at(-1);
      const [node] = top;
      if (!index.has(node)) {
        index.set(node, next);
        low.set(node, next++);
        stack.push(node);
        onStack.add(node);
        top[1] = [...graph.deps.get(node).files].filter((to) => inSrc.has(to));
      }
      if (top[1].length) {
        const to = top[1].pop();
        if (!index.has(to)) work.push([to, null]);
        else if (onStack.has(to))
          low.set(node, Math.min(low.get(node), index.get(to)));
        continue;
      }
      work.pop();
      if (work.length) {
        const parent = work.at(-1)[0];
        low.set(parent, Math.min(low.get(parent), low.get(node)));
      }
      if (low.get(node) === index.get(node)) {
        const component = [];
        let member;
        do {
          member = stack.pop();
          onStack.delete(member);
          component.push(member);
        } while (member !== node);
        if (component.length > largest.length) largest = component;
      }
    }
  }
  return largest.sort();
}

test("core folders import UI folders only where the DG-219 list allows", () => {
  const found = [];
  for (const [from, own] of graph.deps)
    if (CORE.test(from))
      for (const to of own.files)
        if (UI.test(to)) found.push(`${from} > ${to}`);
  const allowed = new Set(ALLOWED);
  const present = new Set(found);
  assert.deepEqual(
    found.filter((edge) => !allowed.has(edge)).sort(),
    [],
    "new core-to-UI import: move the shared piece into a core folder instead",
  );
  assert.deepEqual(
    ALLOWED.filter((edge) => !present.has(edge)),
    [],
    "this import is gone: remove it from ALLOWED so it cannot come back",
  );
});

test("the largest import cycle stays within its DG-219 bound", () => {
  const cycle = largestCycle();
  assert.ok(
    cycle.length <= MAX_CYCLE,
    `largest cycle has ${cycle.length} files (bound ${MAX_CYCLE}):\n${cycle.join("\n")}`,
  );
  assert.ok(
    !cycle.some((file) => CORE.test(file)),
    `a core file is back in the largest cycle:\n${cycle.join("\n")}`,
  );
});
