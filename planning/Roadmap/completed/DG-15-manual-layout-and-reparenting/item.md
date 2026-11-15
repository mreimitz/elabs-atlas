---
type: "Roadmap Item"
title: "layout: manual — first-drag prompt, positions written back, drag re-parenting between zones"
description: "layout: manual — first-drag prompt, positions written back, drag re-parenting between zones"
tags: ["roadmap","DG-15","P1"]
timestamp: "2026-10-03T00:00:00Z"
status: "done"
priority: "P1"
effort: "M (2 days)"
depends_on: ["DG-14"]
source: "apps/diagram/planning/Roadmap/plans/2026-09-26-plan-v1.md §2 D6, §6; docs/review/2026-09-26-research.md §3 (re-parenting is DIY)"
---


# DG-15 Manual layout + re-parenting

Read `docs/verified-apis.md` → **Wave 3 (DG-14 … DG-18)**, **Layout (DG-11)**, **React Flow engine facts**, **State (DG-12)** and **Browser checks**, then DG-14's item (its Design "Wave-3 seams" and step 8's helpers). DG-14 must be merged first: this item calls `editActions.applyEdit`, appends to DG-14's `write-back.ts`, uses `focusCanvasElement` and `WORKSPACE_ID`, and fills DG-14's `layoutProps` slot and `// DG-15 import slot`s. It runs in parallel with DG-16, DG-17 and DG-18 (the report's parallel-safety plan): its only shared files are `canvas-pane.tsx` and `top-bar.tsx`, and it edits only its own slot lines there.

Every code block below is copied from branch `diagram/harden3-w3-dg15` (commit 816282de: DG-14's code de5a482d plus this item). `git diff de5a482d diagram/harden3-w3-dg15 -- apps/diagram` is exactly steps 1–6 and step 8. It typechecked, linted, passed Prettier and the audit on its own, and step 7's checks were driven on the merged DG-14…18 tree. **Type the files in exactly as given** (or cherry-pick the branch's commits after `de5a482d` onto `diagram/integrate` once DG-14 is merged, then run every Check). Do not redesign.

## Finding

- **Where manual stands at 62aa5f55.** The dialect already reads `layout: manual` and `position: { x, y }` (DG-09), and the compile maps it to `layout: { engine: manual ? "none" : "elk", … }` (`spec/compile/compile-arch.ts:308`). `layoutManual` (`layout/layout-from-spec.ts:292`) draws the text's positions; `layoutDiagram` (L238) is the ELK path. Nothing writes a position, and the canvas cannot be dragged into a change: the top bar only has a disabled-under-manual "Auto layout" button (DG-14's `top-bar.tsx`, replaced here).
- **Two DG-12 pipeline gaps under manual.** `structureKey` (`state/pipeline.ts:18`) put every node's position into the key, so a position edit re-laid out and re-fitted the viewport after every drag. `stageGraph` (L147) put back each node's OLD position when it restaged, so an edited `position:` never reached the canvas (findings, "Not a library gap").
- **React Flow drag events.** `onNodeDragStart` L63, `onNodeDragStop` L67, `onSelectionDragStart` L140, `onSelectionDragStop` L144 (`@xyflow/react` 12.11.1 `dist/esm/types/component-props.d.ts`); `getInternalNode` (`types/instance.d.ts:55`) gives `internals.positionAbsolute`, which React Flow updates **in place** while dragging (copy it).
- **Keyboard moves fire no drag event.** A focused, selected node moves 5 px per arrow key (×4 with Shift) through `moveSelectedNodes` (`dist/esm/index.mjs:1711–1748`, the node's `onKeyDown` arrow branch L2290–2305); no drag handler runs (findings §2).
- **Re-parenting is DIY** (research §3). flow's `useFlowGroups` groups, ungroups and collapses (`collapseGroup` `group-operations.ts:228`, `expandGroup` L308, `toggleGroupCollapsed` L343; exported through `packages/flow/src/index.ts:30`) but has no "which group did this land in" (findings §3). `getIntersectingNodes` (`types/instance.d.ts:113`) runs after the drop, when DG-06's zone auto-fit has already grown the zone the node left, so it is not used.
- **Collapse snapshots.** `collapseGroup` snapshots each child as it is; `expandGroup` restores those objects. A child staged invisible by `stageGraph` came back invisible on expand (findings §4) — the wave-2 carry-forward's cause.
- **Dialogs without a trigger.** ui `ConfirmDialog` (`packages/ui/src/components/confirm-dialog/confirm-dialog.tsx:91`) is controlled and has no trigger; Radix's `onCloseAutoFocus` prevents the default and focuses the null trigger ref (`@radix-ui/react-dialog` 1.1.15 `dist/index.mjs:146–148`), so focus lands on `<body>` (findings §1).
- **Zone auto-fit.** `fitZones` (`nodes/use-zone-autofit.ts:70`) returns the nodes with every zone fitted round its children; `useZoneAutofit` (L165) runs it on drop. `ZONE_HEADER_HEIGHT` 44 and `ZONE_PADDING` 16 (`nodes/zone-data.ts:63–64`); `isZoneNode` L47.
- **ui controls.** `ToggleGroup` (`toggle-group.tsx:21`, `variant="segmented"`, `size="sm"`) and `ToggleGroupItem` (L44); `DropdownMenuRadioGroup` (`dropdown-menu.tsx:11`), `DropdownMenuRadioItem` (L53), `DropdownMenuLabel` (L151).

## Design (binding)

- **Auto by default; under auto nothing is written** — not a position, not transiently. The first drag or arrow-key move under auto opens "Switch to manual layout?". "Switch to manual" writes `layout: manual` plus every zone's and node's position, the dragged ones where they were dropped; "Put it back" (or Escape) restores the canvas from the snapshot and leaves the text alone. — Plan D6; the orchestrator note.
- **Auto → Manual is pixel-identical.** Switching (toggle or prompt) writes the canvas's current, auto-fitted positions (`fitZones`), rounded to integers and relative to the parent, as DG-10 reads them. — Carry-forward from DG-14; measured 0.27 screen px at zoom 0.38 (the rounding).
- **Under manual every gesture is one text edit** (`manualEdit` through `applyEdit`): the moved nodes' positions, the zones the auto-fit moved, and any re-parenting, together — one undo step for DG-16. Unchanged positions are not rewritten. — Smallest diff; one step per gesture.
- **Snapshot before the gesture.** `begin` records every node and its absolute position at drag start (or on the arrow key's capture phase); the text is written from that snapshot plus the gesture, never from the canvas after the drop. — The auto-fit has already grown the zone the node left (findings §3).
- **Drop target = the deepest zone that holds the node's centre** (`dropTarget`), zones measured before the gesture. Outside every zone → top level. — A centre rule, not an overlap share: it lets a node land on a zone collapsed to its 220 × 48 chip, which is shorter than most nodes. Replaces the original item's "≥ 60 % of the area".
- **A drop on a zone collapsed on the canvas** puts the node below the zone's hidden children at the left padding (`slotBelow`), so it shows clear of them on expand. — Carry-forward: a reparent into a collapsed zone.
- **Where the entry goes.** A nested entry moves whole, re-indented, to the end of the target zone's `children:` (`moveEntry`; a list left empty loses its key, a missing one is created). A flat `nodes[i]` entry gets `parent:` instead. — The original item's rule; the entry's own mapping stays intact.
- **`layout: manual` goes after the header block**: after the first of `legend`, `nodeStyle`, `direction`, `title`, `diagram` the text has. — It reads as a document setting, not a stray key at the end.
- **Manual → Auto asks first** ("Switch to auto layout?", destructive, "Remove positions"): it removes `layout:` and every `position:`, and ELK lays out again. — Destructive actions confirm (conventions).
- **"Re-layout" (manual) runs ELK once and writes every position.** Zones collapsed on the canvas are expanded first (`expandedOf`, outermost first); the text's own `collapsed:` zones fold as auto layout would. When ELK fails and the engine falls back to dagre, nothing is written. The fit then goes through `diagramActions.requestLayout()`. — Carry-forward: re-layout of zones collapsed on the canvas; DG-12's rule (any fit through the existing path); a dagre fallback is not the picture the user asked for.
- **The pipeline under manual.** `structureKey` no longer includes positions; `patchGraph(nodes, edges, next, previous)` moves a node whose TEXT position changed since the last compile and keeps the canvas's own otherwise (zones the auto-fit moved); a moved note or a moved hidden node makes the patch inexact (re-layout). `stageGraph(current, next, manual)` keeps the text's position under manual. — A drag must not re-fit the viewport; an edited `position:` must reach the canvas.
- **Un-stage before folding** (`use-diagram-layout.ts`). — Findings §4.
- **Keyboard moves are written like drags**: the capture phase of the arrow key takes the snapshot, key-up writes. — Findings §2; keyboard parity.
- **Focus.** After either dialog, focus returns to where it was: the canvas node by id (the edit may re-render it, via `focusCanvasElement`), else the element, else the workspace. From the compact options menu, focus returns to the menu's trigger ("Diagram options"). — Findings §1.
- **Zone resize stays view-only.** Nothing writes `size:` or `sizing: manual`. — Open question 3 in the hardening report (recommendation: keep resize out of wave 3; DG-06's auto-fit owns zone size and a written size would fight it).
- **DG-12's rules.** The one new node writer (`undoDrag`) uses an updater plus `keepSelection`; the only fit is `requestLayout`; `deleteKeyCode` is untouched.
- **Top bar (DG-14 slots).** `LayoutControls` is always mounted (it owns both dialogs) and takes `compact`; the wide bar shows `Layout: Auto | Manual` and one button ("Auto layout" under auto, "Re-layout" under manual). `LayoutMenuItems` fills the options menu's slot with a "Layout" radio group and the same button. `TOP_BAR_LABELS.autoLayout` and the `manual` prop go.

## Steps

### 1. `src/state/pipeline.ts` — manual positions reach the canvas

```diff
diff --git a/apps/diagram/src/state/pipeline.ts b/apps/diagram/src/state/pipeline.ts
--- a/apps/diagram/src/state/pipeline.ts
+++ b/apps/diagram/src/state/pipeline.ts
@@ -8,17 +8,20 @@ import { parseArchYaml, type SourceRange } from "../spec/dialect";
 import { locate } from "../spec/dialect/source-map";
 import type { ReactFlowGraph } from "../spec/flow-spec";
 import type { CompiledDiagram } from "./compile-text";
+import { NODE_TYPE_KEY } from "../spec/compile/arch-definitions"; // DG-15
+
+const NOTE_TYPE: string = NODE_TYPE_KEY.note; // DG-15
 
 /**
  * Everything that moves a box: ids, types, parents, edge ends and handles, direction,
  * engine, per-zone direction, a node's `variant` (icon and card differ in size), the text's
- * collapsed zones, note anchors, and — in manual layout — positions. Equal keys → patch
- * `data` in place; different keys → lay out again. `""` when there is no graph.
+ * collapsed zones and note anchors. Equal keys → patch `data` in place; different keys →
+ * lay out again. `""` when there is no graph. DG-15: a manual `position` is not structure —
+ * `patchGraph` moves the node (a re-layout would re-fit the viewport after every drag).
  */
 export function structureKey(compiled: CompiledDiagram): string {
   const { spec, view, graph } = compiled;
   if (!spec || !view || !graph) return "";
-  const manual = spec.layout.engine === "none";
   return JSON.stringify([
     spec.layout,
     graph.nodes.map((n) => [
@@ -27,7 +30,6 @@ export function structureKey(compiled: CompiledDiagram): string {
       n.parentId ?? null,
       n.data.variant ?? null,
       n.data.direction ?? null,
-      manual ? n.position : null,
     ]),
     graph.edges.map((e) => [e.id, e.source, e.target, e.sourceHandle, e.targetHandle]),
     view.collapsed,
@@ -73,25 +75,40 @@ function withoutRoute(data: Record<string, unknown> | undefined): Record<string,
  * exact: the change is inside a zone collapsed on the canvas, or on the collapsed zone
  * itself. `collapseGroup` snapshots those objects and `expandGroup` would restore the old
  * words (group-operations.ts L45–57). The caller then lays out again instead.
+ *
+ * DG-15 — under `layout: manual`, pass `previous`, the graph the canvas was last built
+ * from: a node whose text `position` changed since then moves there. A position the text
+ * did not change stays the canvas's (a zone the auto-fit moved or one resized by hand). A
+ * moved note, or a moved node that is hidden, makes the patch inexact: notes sit beside
+ * their anchor (`placeNotesBeside`) and hidden nodes are in a collapse snapshot.
  */
 export function patchGraph(
   nodes: Node[],
   edges: Edge[],
   next: ReactFlowGraph,
+  previous?: ReactFlowGraph,
 ): { nodes: Node[]; edges: Edge[] } | null {
   const nextNodes = new Map(next.nodes.map((n) => [n.id, n]));
   const nextEdges = new Map(next.edges.map((e) => [e.id, e]));
+  const before = new Map(previous?.nodes.map((n) => [n.id, n.position])); // DG-15
   let exact = true;
   let changed = false;
   const patchedNodes = nodes.map((node) => {
     const want = nextNodes.get(node.id);
     if (!want) return node;
-    if (same(withoutRuntime(node.data), want.data) && node.ariaLabel === want.ariaLabel) {
+    const moved = previous !== undefined && !same(before.get(node.id), want.position); // DG-15
+    if (!moved && same(withoutRuntime(node.data), want.data) && node.ariaLabel === want.ariaLabel) {
       return node;
     }
     if (node.hidden || node.data.collapsed) exact = false;
+    if (moved && want.type === NOTE_TYPE) exact = false; // DG-15
     changed = true;
-    return { ...node, data: want.data, ariaLabel: want.ariaLabel };
+    return {
+      ...node,
+      data: want.data,
+      ariaLabel: want.ariaLabel,
+      ...(moved && { position: { ...want.position } }), // DG-15
+    };
   });
   const patchedEdges = edges.map((edge) => {
     const want = nextEdges.get(edge.id);
@@ -143,8 +160,15 @@ export function unstage(node: Node): Node {
  * `hidden` until the layout places it (drawn now, they would run to the origin). Hidden,
  * not left out: DG-08's legend counts every edge in the store, so it already has its final
  * size when the fit measures it (`chromeFitPadding`). Data comes from the new compile.
+ *
+ * DG-15 — `manual`: every node keeps the TEXT's position (`layout: manual` draws what the
+ * text says; before DG-15 an edited `position:` was dropped here for the old one).
  */
-export function stageGraph(current: readonly Node[], next: ReactFlowGraph): ReactFlowGraph {
+export function stageGraph(
+  current: readonly Node[],
+  next: ReactFlowGraph,
+  manual = false,
+): ReactFlowGraph {
   const placed = new Map(current.map((n) => [n.id, n]));
   const fresh = new Set<string>();
   const nodes = next.nodes.map((node) => {
@@ -155,7 +179,7 @@ export function stageGraph(current: readonly Node[], next: ReactFlowGraph): Reac
         old.width !== undefined && old.height !== undefined && !old.data.collapsed
           ? { width: old.width, height: old.height }
           : {};
-      return { ...node, position: old.position, ...box };
+      return { ...node, position: manual ? node.position : old.position, ...box }; // DG-15
     }
     fresh.add(node.id);
     return stage(node);
```

**Check:** `pnpm --filter @elabs-ai/diagram typecheck:local 2>&1 | grep -c "error TS"` → `0`; `grep -c "// DG-15" apps/diagram/src/state/pipeline.ts` → `7`.

### 2. `src/layout/use-diagram-layout.ts` — un-stage before the fold

```diff
diff --git a/apps/diagram/src/layout/use-diagram-layout.ts b/apps/diagram/src/layout/use-diagram-layout.ts
--- a/apps/diagram/src/layout/use-diagram-layout.ts
+++ b/apps/diagram/src/layout/use-diagram-layout.ts
@@ -228,8 +228,13 @@ export function useDiagramLayout(options: UseDiagramLayoutOptions): DiagramLayou
   // Full layout: once per `layoutKey`, when every visible node has been measured.
   useEffect(() => {
     if (!initialized || busy.current || laidOutKey.current === layoutKey) return;
-    const current = getNodes();
-    if (!isMeasured(current) || !matchesDom(domNode ?? null, current)) return;
+    const measured = getNodes();
+    if (!isMeasured(measured) || !matchesDom(domNode ?? null, measured)) return;
+    // DG-15: shown before the fold — `collapseGroup` snapshots each child of a zone collapsed
+    // on the canvas, and a child staged invisible (`stageGraph`: new, or moved into the zone)
+    // came back invisible on expand. P4: library gap — `expandGroup` restores the snapshot
+    // whole (docs/findings/DG-15-manual-layout.md §4).
+    const current = measured.map(unstage);
     const key = layoutKey;
     busy.current = true;
     laidOutKey.current = key;
```

**Check:** typecheck → `0`; `grep -c "measured.map(unstage)" apps/diagram/src/layout/use-diagram-layout.ts` → `1`.

### 3. `src/spec/dialect/write-back.ts` — `setEntriesKeys` and `moveEntry` (appended)

```diff
diff --git a/apps/diagram/src/spec/dialect/write-back.ts b/apps/diagram/src/spec/dialect/write-back.ts
--- a/apps/diagram/src/spec/dialect/write-back.ts
+++ b/apps/diagram/src/spec/dialect/write-back.ts
@@ -417,3 +417,112 @@ export function removeEntries(text: string, paths: readonly string[]): string |
   }
   return applyEdits(text, edits);
 }
+
+// ── DG-15 ─────────────────────────────────────────────────────────────────────
+// Manual layout: many entries' keys in one edit (positions, `layout`), and moving an entry
+// to another zone. Appended by DG-15; nothing above changes.
+
+export interface EntryKeysPatch {
+  /** A zone, a node, or `""` for the top level. */
+  path: string;
+  patch: EntryPatch;
+  options?: SetKeysOptions;
+}
+
+/** `setEntryKeys` for many entries on one parse; one text edit (one undo step). */
+export function setEntriesKeys(text: string, patches: readonly EntryKeysPatch[]): string | null {
+  const { raw, sourceMap } = parseArchYaml(text);
+  if (raw === undefined) return null;
+  const edits: TextEdit[] = [];
+  for (const { path, patch, options } of patches) {
+    const info = mapAt(sourceMap, path);
+    if (!info) return null;
+    const own = setKeysEdits(text, info, patch, options);
+    if (!own) return null;
+    edits.push(...own);
+  }
+  return applyEdits(text, edits);
+}
+
+/** The `- ` line an entry starts on, through the end of its last line. */
+function entryBlock(text: string, range: readonly [number, number]) {
+  const start = lineStart(text, range[0]);
+  const dash = text.slice(start, range[0]);
+  if (!/^\s*-\s+$/.test(dash)) return null;
+  return {
+    start,
+    end: nextLine(text, trimEnd(text, range[0], range[1])),
+    indent: dash.indexOf("-"),
+  };
+}
+
+/** Every line of `block` moved by `by` columns (blank lines stay blank). */
+function reindent(block: string, by: number): string {
+  if (by === 0) return block;
+  return block
+    .split("\n")
+    .map((line) => {
+      if (line.trim() === "") return line;
+      return by > 0 ? " ".repeat(by) + line : line.slice(Math.min(-by, line.search(/\S/)));
+    })
+    .join("\n");
+}
+
+/**
+ * Move the entry at `path` (a zone's `children` item, or a top-level `nodes` item) to the end
+ * of zone `into`'s `children:` list, or to the top-level `nodes:` list when `into` is `null`.
+ * The entry's own lines move whole, re-indented; a list left empty loses its key; a missing
+ * list is created. Flat entries (`nodes[i]` with `parent:`) are not moved here — the caller
+ * sets `parent:` instead.
+ */
+export function moveEntry(text: string, path: string, into: string | null): string | null {
+  const { raw, sourceMap } = parseArchYaml(text);
+  if (raw === undefined) return null;
+  const range = sourceMap.values.get(path);
+  const block = range && entryBlock(text, range);
+  if (!block) return null;
+  const listPath = into === null ? "nodes" : joinPath(into, "children");
+  if (path.startsWith(`${listPath}[`) && !path.slice(listPath.length + 1).includes(".")) {
+    return text; // already there
+  }
+  // Where the entry lands: after the target list's last item, at that item's indent.
+  const list = valueAt(raw, listPath);
+  let at: number;
+  let indent: number;
+  let header = "";
+  if (Array.isArray(list) && list.length > 0) {
+    const lastRange = sourceMap.values.get(`${listPath}[${list.length - 1}]`);
+    const last = lastRange && entryBlock(text, lastRange);
+    if (!last) return null;
+    at = last.end;
+    indent = last.indent;
+  } else {
+    const holder = mapAt(sourceMap, into ?? "");
+    const first = holder?.keys[0];
+    if (!holder || !first) return null;
+    const keyIndent = first.keyStart - lineStart(text, first.keyStart);
+    const anchor = holder.keys.at(-1);
+    if (!anchor) return null;
+    const anchorEnd = anchor.value
+      ? trimEnd(text, anchor.value[0], anchor.value[1])
+      : anchor.keyEnd + 1;
+    at = nextLine(text, anchorEnd);
+    indent = into === null ? 2 : keyIndent + 2;
+    header = `${" ".repeat(keyIndent)}${into === null ? "nodes" : "children"}:\n`;
+  }
+  const moved = reindent(text.slice(block.start, block.end), indent - block.indent);
+  const lead = at === text.length && !text.endsWith("\n") ? "\n" : "";
+  // Remove the entry (or its whole list, when it was the only item).
+  const match = PARENT_SEQ.exec(path);
+  const seq = match?.[1] ?? "";
+  const siblings = valueAt(raw, seq);
+  let removal: TextEdit | null = { from: block.start, to: block.end, insert: "" };
+  if (Array.isArray(siblings) && siblings.length === 1) {
+    const holderPath = seq.replace(/\.[^.[\]]+$/, "");
+    const info = mapAt(sourceMap, holderPath === seq ? "" : holderPath);
+    const own = info?.keys.find((k) => joinPath(info.path, k.key) === seq);
+    removal = info && own ? removeKey(text, info, own) : null;
+  }
+  if (!removal) return null;
+  return applyEdits(text, [removal, { from: at, to: at, insert: lead + header + moved }]);
+}
```

**Check:** typecheck → `0`; `grep -cE "^export function (setEntriesKeys|moveEntry)" apps/diagram/src/spec/dialect/write-back.ts` → `2`; DG-14's functions above the append are unchanged (`git diff de5a482d -- apps/diagram/src/spec/dialect/write-back.ts | grep -c "^-[^-]"` → `0`). Their behaviour is checked by 15a, 15c and 15g.

### 4. `src/layout/layout-edits.ts`, `src/layout/reparent.ts` and `src/layout/layout-bridge.ts` (new)

`src/layout/layout-edits.ts`:

```ts
/**
 * DG-15 — the text edits of manual layout (plan D2, D6): switch to `layout: manual` with
 * every position, write moved positions, move a node to another zone, switch back to auto.
 * Each returns a DG-14 `TextEditFn` for `editActions.applyEdit`, so one gesture is one
 * text edit. Positions are integers and relative to the parent, as DG-10 reads them.
 * React-free.
 */
import { normalizeArch } from "../spec/dialect/normalize";
import { parseArchYaml } from "../spec/dialect/parse";
import {
  moveEntry,
  setEntriesKeys,
  type EntryKeysPatch,
  type EntryPatch,
} from "../spec/dialect/write-back";
import type { CompiledDiagram } from "../state/compile-text";
import type { TextEditFn } from "../state/diagram-store";
import { entryOf } from "../state/entries";

export interface Point {
  x: number;
  y: number;
}

/** A zone or node and its position as the canvas draws it, relative to its parent. */
export interface Placement {
  id: string;
  position: Point;
}

/** A node dropped into another zone (`into: null` = the top level), at `position` in it. */
export interface Move {
  id: string;
  into: string | null;
  position: Point;
}

const round = (p: Point): Point => ({ x: Math.round(p.x), y: Math.round(p.y) });
const samePoint = (a: Point | undefined, b: Point) => a !== undefined && a.x === b.x && a.y === b.y;

/** `layout:` goes after the first of these the text has (the header block). */
const LAYOUT_AFTER = ["legend", "nodeStyle", "direction", "title", "diagram"];

/** The text path of zone or node `id` in `text` (paths shift as entries move). */
function pathIn(text: string, id: string): string | null {
  const { raw, sourceMap } = parseArchYaml(text);
  const ast = raw === undefined ? null : normalizeArch(raw, sourceMap).ast;
  const hit = ast?.zones.find((z) => z.id === id) ?? ast?.nodes.find((n) => n.id === id);
  return hit?.path ?? null;
}

/** The zone or node `id` was compiled from, with its text position. */
function writable(compiled: CompiledDiagram, id: string) {
  const entry = entryOf(compiled, id);
  if (entry?.kind === "zone") return { path: entry.path, position: entry.zone.position };
  if (entry?.kind === "node") return { path: entry.path, position: entry.node.position };
  return null; // a note (no position in the dialect) or a flow
}

/**
 * One gesture, one edit: `switchOn` adds `layout: manual`; every placement whose integer
 * position differs from the text's is written (with `switchOn`, all of them); each move
 * then sets `parent:` (a top-level `nodes:` entry) or moves the entry's lines into the
 * target zone's `children:` (a nested entry).
 */
export function manualEdit(
  placements: readonly Placement[],
  moves: readonly Move[],
  switchOn: boolean,
): TextEditFn {
  return (text, compiled) => {
    const moving = new Map(moves.map((move) => [move.id, move]));
    const patches: EntryKeysPatch[] = [];
    if (switchOn) {
      const { raw } = parseArchYaml(text);
      const keys = raw !== null && typeof raw === "object" ? Object.keys(raw) : [];
      const after = LAYOUT_AFTER.find((key) => keys.includes(key));
      patches.push({ path: "", patch: { layout: "manual" }, options: { after } });
    }
    for (const { id, position } of placements) {
      const entry = writable(compiled, id);
      if (!entry) continue;
      const move = moving.get(id);
      const at = round(move ? move.position : position);
      const patch: Record<string, EntryPatch[string]> = {};
      if (switchOn || !samePoint(entry.position, at)) patch.position = at;
      if (move) {
        const flat = entry.path.startsWith("nodes[");
        // A flat entry says where it lives; a nested one drops a `parent:` it may repeat.
        patch.parent = flat && move.into !== null ? move.into : undefined;
      }
      if (Object.keys(patch).length > 0) patches.push({ path: entry.path, patch });
    }
    let next = patches.length > 0 ? setEntriesKeys(text, patches) : text;
    for (const move of moves) {
      if (next === null) return null;
      const from = pathIn(next, move.id);
      if (from === null || from.startsWith("nodes[")) continue; // flat: `parent:` did it
      const into = move.into === null ? null : pathIn(next, move.into);
      if (move.into !== null && into === null) return null;
      next = moveEntry(next, from, into);
    }
    return next;
  };
}

/** `layout: manual` → auto: `layout:` and every `position:` go (the validator warns on them). */
export const autoEdit: TextEditFn = (text, compiled) => {
  const { ast } = compiled;
  if (!ast) return null;
  const patches: EntryKeysPatch[] = [{ path: "", patch: { layout: undefined } }];
  for (const entry of [...ast.zones, ...ast.nodes]) {
    if (entry.position) patches.push({ path: entry.path, patch: { position: undefined } });
  }
  return setEntriesKeys(text, patches);
};
```

`src/layout/reparent.ts`:

```ts
/**
 * DG-15 — where a dropped node lands. React Flow has no re-parenting (research §3: it is
 * DIY), so this is the rule, as a pure function over boxes in flow coordinates: the
 * deepest zone that holds the node's centre. A centre rule (not an overlap share) lets a
 * node land on a zone collapsed to its 220 × 48 chip, which is shorter than most nodes.
 * React-free.
 * P4: library gap — flow has no drop-target helper for groups
 * (docs/findings/DG-15-manual-layout.md §3).
 */
import type { Node } from "@elabs-ai/components-flow";
import { ZONE_HEADER_HEIGHT, ZONE_PADDING, isZoneNode } from "../nodes/zone-data";
import type { Move, Point } from "./layout-edits";

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ZoneBox extends Box {
  id: string;
  /** Nesting depth: a top-level zone is 0. The deepest holder wins. */
  depth: number;
}

const holds = (zone: Box, x: number, y: number) =>
  x >= zone.x && x <= zone.x + zone.width && y >= zone.y && y <= zone.y + zone.height;

/** The zone `node` is dropped into; `null` = the top level. */
export function dropTarget(node: Box, zones: readonly ZoneBox[]): string | null {
  const x = node.x + node.width / 2;
  const y = node.y + node.height / 2;
  let best: ZoneBox | null = null;
  for (const zone of zones) {
    if (holds(zone, x, y) && (!best || zone.depth > best.depth)) best = zone;
  }
  return best?.id ?? null;
}

/**
 * Where a node dropped on a COLLAPSED zone goes, relative to that zone: below the zone's
 * (hidden) children, at the left padding, so it shows up clear of them on expand.
 */
export function slotBelow(
  children: readonly Box[],
  padding: number,
  header: number,
): { x: number; y: number } {
  const bottom = children.reduce((max, kid) => Math.max(max, kid.y + kid.height), header);
  return { x: padding, y: Math.round(bottom + padding) };
}

// ── After a gesture ──────────────────────────────────────────────────────────
// The text is written from the canvas as it was BEFORE the gesture plus the gesture itself,
// never from the canvas after the drop: the zone auto-fit has by then grown the zone a
// node was dragged out of (DG-06 `useZoneAutofit` runs on drop, before the text is written).

/** A node before the gesture, with its absolute position. */
export interface Placed {
  node: Node;
  abs: Point;
}

export type Snapshot = ReadonlyMap<string, Placed>;

const sizeOf = (node: Node) => ({
  width: node.width ?? node.measured?.width ?? 0,
  height: node.height ?? node.measured?.height ?? 0,
});

/**
 * The drops of a gesture: each dragged node (not a zone, not a note) whose box now sits in
 * another zone than its parent, at its place in that zone. Zones are taken from `start`.
 */
export function dropsOf(start: Snapshot, dragged: ReadonlyMap<string, Point>): Move[] {
  const depth = (node: Node) => {
    let d = 0;
    for (let p = node.parentId; p; p = start.get(p)?.node.parentId) d += 1;
    return d;
  };
  const zones: ZoneBox[] = [];
  for (const { node, abs } of start.values()) {
    if (isZoneNode(node) && !node.hidden) {
      zones.push({ id: node.id, depth: depth(node), ...abs, ...sizeOf(node) });
    }
  }
  const out: Move[] = [];
  for (const [id, abs] of dragged) {
    const node = start.get(id)?.node;
    if (!node || isZoneNode(node) || id.startsWith("note:")) continue;
    const into = dropTarget({ ...abs, ...sizeOf(node) }, zones);
    if (into === (node.parentId ?? null)) continue;
    const target = into === null ? undefined : start.get(into);
    let position: Point = target ? { x: abs.x - target.abs.x, y: abs.y - target.abs.y } : abs;
    if (target && isZoneNode(target.node) && target.node.data.collapsed) {
      const kids = [...start.values()]
        .filter(({ node: kid }) => kid.parentId === into)
        .map(({ node: kid }) => ({ ...kid.position, ...sizeOf(kid) }));
      position = slotBelow(kids, ZONE_PADDING, ZONE_HEADER_HEIGHT);
    }
    out.push({ id, into, position });
  }
  return out;
}

/** The nodes as the text will hold them after the gesture (before the zone auto-fit). */
export function afterGesture(
  start: Snapshot,
  dragged: ReadonlyMap<string, Point>,
  moves: readonly Move[],
): Node[] {
  const dropped = new Map(moves.map((move) => [move.id, move]));
  return [...start.values()].map(({ node }) => {
    const move = dropped.get(node.id);
    if (move) return { ...node, parentId: move.into ?? undefined, position: move.position };
    const abs = dragged.get(node.id);
    if (!abs) return node;
    const parent = node.parentId === undefined ? undefined : start.get(node.parentId);
    const origin = parent?.abs ?? { x: 0, y: 0 };
    return { ...node, position: { x: abs.x - origin.x, y: abs.y - origin.y } };
  });
}
```

`src/layout/layout-bridge.ts`:

```ts
/**
 * DG-15 — where the top bar's layout controls meet the canvas. The top bar sits outside the
 * canvas's `ReactFlowProvider`, and switching to manual, the first-drag answer and
 * "Re-layout" all need the canvas's measured nodes, so the canvas hook registers those
 * handlers here and the controls call them. The open prompt is shared state.
 */
import { useSyncExternalStore } from "react";
import { focusCanvasElement } from "../panes/focus-canvas";
import { WORKSPACE_ID } from "../shell/diagram-shell";
import { createStore } from "../state/create-store";

/** `first-drag`: a drag under auto layout; `to-auto`: Manual → Auto drops every position. */
export type LayoutPrompt = "first-drag" | "to-auto" | null;

export interface LayoutHandlers {
  /** Write `layout: manual` and every position, from the canvas. */
  toManual: () => void;
  /** Lay the visible graph out with ELK once and write the positions. */
  relayout: () => void;
  /** The first-drag prompt was confirmed: switch, keeping the dragged positions. */
  keepDrag: () => void;
  /** The first-drag prompt was cancelled: put the dragged nodes back. */
  undoDrag: () => void;
}

const promptStore = createStore<{ prompt: LayoutPrompt }>({ prompt: null });
let handlers: LayoutHandlers | null = null;
let returnTo: Element | null = null;

/** Up to about half a second at 60 fps: the dialog's exit lands well inside it. */
const MAX_FRAMES = 30;

/**
 * Where focus was when the prompt was asked for. A menu item (the compact top bar's options
 * menu) unmounts with its menu, so it is the trigger that opened the menu — the element whose
 * `aria-controls` names the menu (Radix sets it while the menu is open).
 */
function focusOrigin(): Element | null {
  let origin = document.activeElement;
  for (
    let menu = origin?.closest('[role="menu"]');
    menu?.id;
    menu = origin?.closest('[role="menu"]')
  ) {
    origin = document.querySelector(`[aria-controls="${CSS.escape(menu.id)}"]`);
  }
  return origin;
}

/**
 * Focus back where it was before the prompt: a canvas node by id (the text edit may
 * re-render it), anything else as it is, or the workspace when it has gone. Waits until
 * the dialog has unmounted.
 * P4: library gap — a ConfirmDialog opened without a Radix trigger drops focus to `<body>`
 * on close (@radix-ui/react-dialog 1.1.15 dist/index.mjs:146-148 prevents the default
 * return and focuses the trigger ref, which is null). docs/findings/DG-15-manual-layout.md.
 */
function restoreFocus(): void {
  const target = returnTo;
  returnTo = null;
  if (!(target instanceof HTMLElement) || target === document.body) return;
  let frames = MAX_FRAMES;
  const attempt = () => {
    if (document.querySelector('[data-slot="confirm-dialog"]') && --frames > 0) {
      requestAnimationFrame(attempt);
    } else if (target.matches(".react-flow__node")) {
      focusCanvasElement(target.dataset.id ?? null);
    } else if (target.isConnected) {
      target.focus();
    } else {
      document.getElementById(WORKSPACE_ID)?.focus();
    }
  };
  requestAnimationFrame(attempt);
}

export const layoutBridge = {
  /** The canvas hook's registration; the returned function unregisters. */
  register(next: LayoutHandlers): () => void {
    handlers = next;
    return () => {
      if (handlers === next) handlers = null;
    };
  },
  ask(prompt: LayoutPrompt): void {
    if (prompt !== null && promptStore.get().prompt === null) returnTo = focusOrigin();
    promptStore.set({ prompt });
    if (prompt === null) restoreFocus();
  },
  toManual(): void {
    handlers?.toManual();
  },
  relayout(): void {
    handlers?.relayout();
  },
  answerFirstDrag(keep: boolean): void {
    promptStore.set({ prompt: null });
    if (keep) handlers?.keepDrag();
    else handlers?.undoDrag();
    restoreFocus();
  },
};

export function useLayoutPrompt(): LayoutPrompt {
  return useSyncExternalStore(promptStore.subscribe, () => promptStore.get().prompt);
}
```

**Check:** typecheck → `0`; `grep -c "from \"react\"" apps/diagram/src/layout/layout-edits.ts apps/diagram/src/layout/reparent.ts` → `0` each (React-free).

### 5. `src/layout/use-manual-layout.ts` (new) and `src/panes/canvas-pane.tsx` (DG-14's slots)

`src/layout/use-manual-layout.ts`:

```ts
/**
 * DG-15 — the canvas half of `layout: manual` (plan D6). Under auto layout the first drag
 * (or arrow-key move) asks to switch to manual; under manual every drag writes the moved
 * positions — and the zones the auto-fit moved — back to the text, and a node dropped into
 * another zone moves there in the text. Returns a slice of CanvasShell props (DG-14
 * `canvas-props.ts`); registers the top bar's handlers with `layoutBridge`.
 */
import { useCallback, useEffect, useMemo, useRef, type KeyboardEvent } from "react";
import { expandGroup, useReactFlow, type Edge, type Node } from "@elabs-ai/components-flow";
import { fitZones } from "../nodes/use-zone-autofit";
import { isZoneNode } from "../nodes/zone-data";
import type { CanvasProps } from "../panes/canvas-props";
import type { ArchCompileView } from "../spec/compile/compile-arch";
import type { FlowSpec } from "../spec/flow-spec";
import { diagramActions, editActions } from "../state/diagram-store";
import { keepSelection } from "../state/pipeline";
import { layoutBridge } from "./layout-bridge";
import { manualEdit, type Move, type Placement, type Point } from "./layout-edits";
import { layoutDiagram } from "./layout-from-spec";
import { afterGesture, dropsOf, type Snapshot } from "./reparent";

/** React Flow moves a selected, focused node with these (5 px, ×4 with Shift). */
const ARROW_KEYS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]);

/** Notes have no position in the dialect: they sit beside their anchor (DG-11). */
const isNote = (node: Node) => node.id.startsWith("note:");

/** Every zone and node (notes aside) where the zone auto-fit settles them. */
function placementsOf(nodes: Node[]): Placement[] {
  return fitZones(nodes)
    .filter((node) => !isNote(node))
    .map((node) => ({ id: node.id, position: node.position }));
}

/**
 * The graph with every zone collapsed on the canvas expanded again (outermost first:
 * `expandGroup` restores an inner collapsed zone as collapsed). Collapse is view state; the
 * text's picture is the expanded one, plus the zones the text itself marks `collapsed`.
 */
function expandedOf(nodes: Node[], edges: Edge[]): { nodes: Node[]; edges: Edge[] } {
  let graph = { nodes, edges };
  for (;;) {
    const zone = graph.nodes.find(
      (node) => isZoneNode(node) && node.data.collapsed && !node.hidden,
    );
    if (!zone) return graph;
    graph = expandGroup(graph.nodes, graph.edges, zone.id);
  }
}

/** The node the event started on, when it is a canvas node. */
function nodeTarget(event: KeyboardEvent): string | null {
  const element = event.target instanceof Element ? event.target : null;
  return element?.closest<HTMLElement>(".react-flow__node")?.dataset.id ?? null;
}

export function useManualLayout(spec: FlowSpec, view: ArchCompileView): CanvasProps {
  const manual = spec.layout.engine === "none";
  const { getNodes, getEdges, getInternalNode, setNodes } = useReactFlow();
  // The canvas before the gesture (what "Put it back" restores); `null` between gestures.
  const before = useRef<Snapshot | null>(null);
  // A first drag's result, written if the prompt is confirmed.
  const pending = useRef<{ placements: Placement[]; moves: Move[] } | null>(null);

  // A copy: React Flow updates `internals.positionAbsolute` in place while dragging.
  const absOf = useCallback(
    (node: Node): Point => ({
      ...(getInternalNode(node.id)?.internals.positionAbsolute ?? node.position),
    }),
    [getInternalNode],
  );

  const begin = useCallback(() => {
    before.current ??= new Map(getNodes().map((node) => [node.id, { node, abs: absOf(node) }]));
  }, [getNodes, absOf]);

  // After a drag or an arrow-key move: write it (manual), or ask first (auto).
  const settle = useCallback(
    (ids: readonly string[]) => {
      const start = before.current;
      if (!start) return;
      const dragged = new Map<string, Point>();
      for (const node of getNodes()) {
        const was = start.get(node.id)?.abs;
        const abs = absOf(node);
        const movedIt =
          ids.includes(node.id) &&
          was !== undefined &&
          (Math.round(was.x) !== Math.round(abs.x) || Math.round(was.y) !== Math.round(abs.y));
        if (movedIt && !isNote(node)) dragged.set(node.id, abs);
      }
      if (dragged.size === 0) {
        before.current = null;
        return;
      }
      const moves = dropsOf(start, dragged);
      const placements = placementsOf(afterGesture(start, dragged, moves));
      if (!manual) {
        pending.current = { placements, moves };
        layoutBridge.ask("first-drag");
        return;
      }
      before.current = null;
      editActions.applyEdit(manualEdit(placements, moves, false));
    },
    [getNodes, absOf, manual],
  );

  useEffect(
    () =>
      layoutBridge.register({
        toManual: () => {
          editActions.applyEdit(manualEdit(placementsOf(getNodes()), [], true));
        },
        relayout: () => {
          // What auto layout would draw for this text: every zone expanded, then the text's
          // own `collapsed:` zones folded. A zone collapsed only on the canvas is laid out
          // expanded, so expanding it later overlaps nothing (manual never re-lays out).
          const options = {
            direction: spec.layout.direction,
            noteAnchors: view.noteAnchors,
            collapse: view.collapsed,
          };
          const graph = expandedOf(getNodes(), getEdges());
          void layoutDiagram(graph.nodes, graph.edges, options).then((result) => {
            if (result.engine === "dagre") return;
            editActions.applyEdit(manualEdit(placementsOf(result.nodes), [], false));
            // The fit goes through the layout's own path (DG-12): lay out from the text.
            diagramActions.requestLayout();
          });
        },
        keepDrag: () => {
          const result = pending.current;
          before.current = null;
          pending.current = null;
          if (result) editActions.applyEdit(manualEdit(result.placements, result.moves, true));
        },
        undoDrag: () => {
          const start = before.current;
          before.current = null;
          pending.current = null;
          if (!start) return;
          setNodes((live) =>
            keepSelection(
              live.map((node) => {
                const was = start.get(node.id)?.node;
                return was
                  ? { ...node, position: was.position, width: was.width, height: was.height }
                  : node;
              }),
              live,
            ),
          );
        },
      }),
    [getNodes, getEdges, setNodes, spec.layout.direction, view.noteAnchors, view.collapsed],
  );

  return useMemo<CanvasProps>(
    () => ({
      onNodeDragStart: begin,
      onSelectionDragStart: begin,
      onNodeDragStop: (_event, _node, nodes) => settle(nodes.map((node) => node.id)),
      onSelectionDragStop: (_event, nodes) => settle(nodes.map((node) => node.id)),
      // Arrow keys move the selected nodes (React Flow's node keyboard handling): the
      // capture phase sees the key before the node moves.
      // P4: library gap — a keyboard move fires no drag event and flow has no "moved"
      // callback (docs/findings/DG-15-manual-layout.md §2).
      onKeyDownCapture: (event) => {
        if (ARROW_KEYS.has(event.key) && nodeTarget(event) !== null) begin();
      },
      onKeyUp: (event) => {
        if (!ARROW_KEYS.has(event.key) || nodeTarget(event) === null) return;
        settle(
          getNodes()
            .filter((node) => node.selected)
            .map((node) => node.id),
        );
      },
    }),
    [begin, settle, getNodes],
  );
}
```

`src/panes/canvas-pane.tsx` — the import slot, the `layoutProps` slot, and the compile effect (`previous`, `manual`, and `spec.layout.engine` in its deps):

```diff
diff --git a/apps/diagram/src/panes/canvas-pane.tsx b/apps/diagram/src/panes/canvas-pane.tsx
--- a/apps/diagram/src/panes/canvas-pane.tsx
+++ b/apps/diagram/src/panes/canvas-pane.tsx
@@ -27,7 +27,7 @@ import { keepSelection, patchGraph, stageGraph } from "../state/pipeline";
 import { mergeCanvasProps } from "./canvas-props"; // DG-14
 import { useCanvasDelete } from "./use-canvas-delete"; // DG-14
 
-// DG-15 import slot
+import { useManualLayout } from "../layout/use-manual-layout"; // DG-15
 
 // DG-18 import slot
 
@@ -105,10 +105,12 @@ function DiagramCanvas({ graph, spec, view, structure, stale }: DiagramCanvasPro
   // A new compile: same structure → patch the words in place; otherwise stage and lay out.
   useEffect(() => {
     if (handled.current?.graph === graph && handled.current.request === layoutRequest) return;
+    const previous = handled.current?.graph; // DG-15: a manual position moved since
     handled.current = { graph, request: layoutRequest };
+    const manual = spec.layout.engine === "none"; // DG-15
     const last = laidOut.current;
     if (last && last.structure === structure && last.request === layoutRequest) {
-      const patched = patchGraph(getNodes(), getEdges(), graph);
+      const patched = patchGraph(getNodes(), getEdges(), graph, manual ? previous : undefined);
       if (patched) {
         setNodes(patched.nodes);
         setEdges(patched.edges);
@@ -125,7 +127,7 @@ function DiagramCanvas({ graph, spec, view, structure, stale }: DiagramCanvasPro
         : view.collapsed,
     );
     laidOut.current = { structure, request: layoutRequest, textCollapse };
-    const staged = stageGraph(getNodes(), graph);
+    const staged = stageGraph(getNodes(), graph, manual); // DG-15: manual keeps the text's
     setNodes(keepSelection(staged.nodes, getNodes())); // DG-12: the selection survives
     setEdges(keepSelection(staged.edges, getEdges()));
     if (last) {
@@ -138,7 +140,17 @@ function DiagramCanvas({ graph, spec, view, structure, stale }: DiagramCanvasPro
     } else {
       setLayoutKey((key) => key + 1);
     }
-  }, [graph, structure, layoutRequest, view.collapsed, getNodes, getEdges, setNodes, setEdges]);
+  }, [
+    graph,
+    structure,
+    layoutRequest,
+    view.collapsed,
+    spec.layout.engine,
+    getNodes,
+    getEdges,
+    setNodes,
+    setEdges,
+  ]);
 
   const { status, refit } = useDiagramLayout({
     layoutKey,
@@ -161,7 +173,7 @@ function DiagramCanvas({ graph, spec, view, structure, stale }: DiagramCanvasPro
   // line per item, blank lines between, so DG-15 and DG-18 each replace only their own slot.
   const deleteProps = useCanvasDelete(); // DG-14
 
-  const layoutProps = undefined; // DG-15 slot
+  const layoutProps = useManualLayout(spec, view); // DG-15
 
   const interactionProps = undefined; // DG-18 slot
 
```

**Check:** typecheck → `0`; `grep -c "const layoutProps = useManualLayout(spec, view); // DG-15" apps/diagram/src/panes/canvas-pane.tsx` → `1`; `grep -c "// DG-18 import slot" apps/diagram/src/panes/canvas-pane.tsx` → `1` (DG-18's slot untouched).

### 6. `src/layout/layout-controls.tsx` (new) and `src/shell/top-bar.tsx` (DG-14's slots)

`src/layout/layout-controls.tsx`:

```tsx
/**
 * DG-15 — the top bar's layout controls: Auto | Manual (the YAML `layout` key), one
 * layout button ("Auto layout" re-runs ELK; under manual, "Re-layout" runs it once and
 * writes the positions) and the two confirmations. Every change is a text edit. The
 * compact top bar shows the same actions in its options menu (`LayoutMenuItems`).
 */
import {
  Button,
  ConfirmDialog,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  ToggleGroup,
  ToggleGroupItem,
} from "@elabs-ai/components-ui";
import { diagramActions, editActions, useDiagram } from "../state/diagram-store";
import { layoutBridge, useLayoutPrompt } from "./layout-bridge";
import { autoEdit } from "./layout-edits";

/** The controls' strings, in one place (`conventions/i18n-strings`). */
const LAYOUT_LABELS = {
  layout: "Layout",
  auto: "Auto",
  manual: "Manual",
  autoLayout: "Auto layout",
  relayout: "Re-layout",
  firstDragTitle: "Switch to manual layout?",
  firstDragBody:
    "Under auto layout the diagram is laid out for you and a drag is not kept. Manual layout writes every position into the YAML, so the diagram stays where you put it.",
  firstDragConfirm: "Switch to manual",
  firstDragCancel: "Put it back",
  toAutoTitle: "Switch to auto layout?",
  toAutoBody: "Every position is removed from the YAML and the diagram is laid out again.",
  toAutoConfirm: "Remove positions",
} as const;

/** Auto | Manual. To manual writes every position now; back to auto asks first. */
function chooseLayout(value: string, manual: boolean) {
  if (value === "manual" && !manual) layoutBridge.toManual();
  if (value === "auto" && manual) layoutBridge.ask("to-auto");
}

function useManual(): boolean {
  return useDiagram((s) => s.compiled.ast?.layout === "manual");
}

export interface LayoutControlsProps {
  /** The text is not a diagram: nothing to lay out. */
  disabled: boolean;
  /** The compact top bar: only the dialogs render; the actions are in its options menu. */
  compact: boolean;
}

/**
 * Always mounted: the first-drag prompt comes from the canvas, whichever bar is showing.
 */
export function LayoutControls({ disabled, compact }: LayoutControlsProps) {
  const manual = useManual();
  const prompt = useLayoutPrompt();

  return (
    <>
      {compact ? null : (
        <>
          <ToggleGroup
            type="single"
            variant="segmented"
            size="sm"
            aria-label={LAYOUT_LABELS.layout}
            value={disabled ? "" : manual ? "manual" : "auto"}
            disabled={disabled}
            onValueChange={(value) => chooseLayout(value, manual)}
          >
            <ToggleGroupItem value="auto">{LAYOUT_LABELS.auto}</ToggleGroupItem>
            <ToggleGroupItem value="manual">{LAYOUT_LABELS.manual}</ToggleGroupItem>
          </ToggleGroup>
          <Button
            variant="outline"
            size="sm"
            disabled={disabled}
            onClick={manual ? layoutBridge.relayout : diagramActions.requestLayout}
          >
            {manual ? LAYOUT_LABELS.relayout : LAYOUT_LABELS.autoLayout}
          </Button>
        </>
      )}
      <ConfirmDialog
        open={prompt === "first-drag"}
        onOpenChange={(open) => {
          if (!open) layoutBridge.answerFirstDrag(false);
        }}
        title={LAYOUT_LABELS.firstDragTitle}
        description={LAYOUT_LABELS.firstDragBody}
        confirmLabel={LAYOUT_LABELS.firstDragConfirm}
        cancelLabel={LAYOUT_LABELS.firstDragCancel}
        onConfirm={() => layoutBridge.answerFirstDrag(true)}
      />
      <ConfirmDialog
        open={prompt === "to-auto"}
        onOpenChange={(open) => {
          if (!open) layoutBridge.ask(null);
        }}
        tone="destructive"
        title={LAYOUT_LABELS.toAutoTitle}
        description={LAYOUT_LABELS.toAutoBody}
        confirmLabel={LAYOUT_LABELS.toAutoConfirm}
        onConfirm={() => {
          layoutBridge.ask(null);
          editActions.applyEdit(autoEdit);
        }}
      />
    </>
  );
}

/** The compact top bar's layout entries, inside its options menu (top-bar.tsx). */
export function LayoutMenuItems({ disabled }: { disabled: boolean }) {
  const manual = useManual();
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuLabel>{LAYOUT_LABELS.layout}</DropdownMenuLabel>
      <DropdownMenuRadioGroup
        aria-label={LAYOUT_LABELS.layout}
        value={disabled ? "" : manual ? "manual" : "auto"}
        onValueChange={(value) => chooseLayout(value, manual)}
      >
        <DropdownMenuRadioItem value="auto" disabled={disabled}>
          {LAYOUT_LABELS.auto}
        </DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="manual" disabled={disabled}>
          {LAYOUT_LABELS.manual}
        </DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
      <DropdownMenuItem
        disabled={disabled}
        onSelect={manual ? layoutBridge.relayout : diagramActions.requestLayout}
      >
        {manual ? LAYOUT_LABELS.relayout : LAYOUT_LABELS.autoLayout}
      </DropdownMenuItem>
    </>
  );
}
```

`src/shell/top-bar.tsx`:

```diff
diff --git a/apps/diagram/src/shell/top-bar.tsx b/apps/diagram/src/shell/top-bar.tsx
--- a/apps/diagram/src/shell/top-bar.tsx
+++ b/apps/diagram/src/shell/top-bar.tsx
@@ -26,7 +26,7 @@ import { diagramActions, editActions, useDiagram } from "../state/diagram-store"
 import { useEditorVisibility, type EditorVisibility } from "./editor-visibility";
 // Wave 3: one import line per item under its marker; blank lines keep parallel merges clean.
 
-// DG-15 import slot
+import { LayoutControls, LayoutMenuItems } from "../layout/layout-controls"; // DG-15
 
 // DG-16 import slot
 
@@ -45,7 +45,6 @@ const TOP_BAR_LABELS = {
   nodeStyle: "Node style",
   icons: "Icons",
   cards: "Cards",
-  autoLayout: "Auto layout",
   inspector: "Inspector",
   export: "Export",
   canvasOnly: "Canvas only",
@@ -78,7 +77,6 @@ export function TopBar() {
   const title = useDiagram((s) => s.drawn.ast?.title);
   const direction = useDiagram((s) => s.compiled.ast?.direction);
   const nodeStyle = useDiagram((s) => s.compiled.ast?.nodeStyle);
-  const manual = useDiagram((s) => s.compiled.ast?.layout === "manual");
   const length = useDiagram((s) => s.text.length);
   const errors = useDiagram((s) => s.compiled.issues.filter((i) => i.severity === "error").length);
   const warnings = useDiagram(
@@ -128,7 +126,6 @@ export function TopBar() {
             direction={direction}
             nodeStyle={nodeStyle}
             disabled={disabled}
-            manual={manual}
             length={length}
             visibility={phone ? null : visibility}
           />
@@ -170,17 +167,7 @@ export function TopBar() {
           listeners) and takes `compact`: it shows its controls only in the wide bar, and its
           entries in the compact bar come from its own menu-items part in DiagramOptionsMenu. */}
 
-      {/* DG-15 replaces the Auto layout button below with its layout controls. */}
-      {compact ? null : (
-        <Button
-          variant="outline"
-          size="sm"
-          disabled={disabled || manual}
-          onClick={diagramActions.requestLayout}
-        >
-          {TOP_BAR_LABELS.autoLayout}
-        </Button>
-      )}
+      <LayoutControls disabled={disabled} compact={compact} />
 
       {/* DG-17 replaces the disabled Export button below with its export menu. */}
       {compact ? null : (
@@ -234,7 +221,6 @@ interface DiagramOptionsMenuProps {
   direction: string | undefined;
   nodeStyle: string | undefined;
   disabled: boolean;
-  manual: boolean;
   length: number;
   /** The "Canvas only" switch, when the split layout shows it (not on phones: tabs there). */
   visibility: EditorVisibility | null;
@@ -250,7 +236,6 @@ function DiagramOptionsMenu({
   direction,
   nodeStyle,
   disabled,
-  manual,
   length,
   visibility,
 }: DiagramOptionsMenuProps) {
@@ -315,10 +300,7 @@ function DiagramOptionsMenu({
           {TOP_BAR_LABELS.inspector}
         </DropdownMenuCheckboxItem>
 
-        {/* DG-15 replaces the Auto layout item below with its layout items. */}
-        <DropdownMenuItem disabled={disabled || manual} onSelect={diagramActions.requestLayout}>
-          {TOP_BAR_LABELS.autoLayout}
-        </DropdownMenuItem>
+        <LayoutMenuItems disabled={disabled} />
 
         {/* DG-17 replaces the disabled Export item below with its export submenu. */}
         <DropdownMenuItem disabled>{TOP_BAR_LABELS.export}</DropdownMenuItem>
```

**Check:** typecheck → `0` (with DG-17 already merged, also remove the then-unused `DropdownMenuItem,` import: tsc TS6133 at 8:3 — see Notes); `grep -c "autoLayout" apps/diagram/src/shell/top-bar.tsx` → `0`. At 1440×900 the bar shows a `group "Layout"` with radios "Auto" (checked) and "Manual", and an "Auto layout" button; at 1280×720 "Diagram options" holds a "Layout" label, the two radio items and "Auto layout".

### 7. Browser checks — the recorded session

Dev server **restarted after the last file change** (DG-14 step 8). agent-browser at 1440×900, the seed diagram (Lakehouse on AWS), a fresh `open` before each check, `window.__logs` and `window.__changed` from DG-14 step 8. `glue` (AWS Glue) is a direct child of the `aws` zone (`zones[0].children[2]`); `snowflake` is `zones[2]`; `okta` is the top-level `nodes[0]`.

`__rects` records every visible node's screen box, `__moved(a, b)` the largest difference between two records, and `__r0` the record at install time:

```js
(() => {
  window.__rects = () =>
    Object.fromEntries(
      [...document.querySelectorAll(".react-flow__node")]
        .filter((n) => getComputedStyle(n).visibility !== "hidden")
        .map((n) => {
          const r = n.getBoundingClientRect();
          return [n.dataset.id, [r.left, r.top, r.width, r.height]];
        }),
    );
  window.__moved = (a, b) => {
    const ids = new Set([...Object.keys(a), ...Object.keys(b)]);
    const missing = [...ids].filter((id) => !a[id] || !b[id]);
    const delta = Math.max(
      0,
      ...[...ids]
        .filter((id) => a[id] && b[id])
        .flatMap((id) => a[id].map((v, i) => Math.abs(v - b[id][i]))),
    );
    return { missing, maxDelta: Math.round(delta * 100) / 100 };
  };
  window.__r0 = window.__rects();
  return Object.keys(window.__r0).length;
})();
```

A drag is a real mouse drag (React Flow starts on the first move past its threshold and drops that step, hence the nudge):

```sh
# drag.sh <node-id> <dx> <dy> — screen pixels, from the node's centre (at most 30 px below its top)
S="agent-browser --session harden3"
read X Y < <($S eval "(() => { const r=document.querySelector('.react-flow__node[data-id=\"$1\"]').getBoundingClientRect(); return Math.round(r.x+r.width/2)+' '+Math.round(r.y+Math.min(r.height/2, 30)) })()" | tr -d '"')
$S mouse move $X $Y; $S mouse down
$S mouse move $((X + 2)) $((Y + 2)); $S mouse move $X $Y
for i in 1 2 3 4 5; do $S mouse move $((X + $2 * i / 5)) $((Y + $3 * i / 5)); done
$S mouse up
```

- **15a — Auto → Manual is pixel-identical** (run during hardening). Install `__rects`; click the "Manual" radio. Then:

  ```js
  (async () => {
    const { diagramStore } = await import("/src/state/diagram-store.ts");
    const text = diagramStore.get().text;
    return {
      layoutLine: text.split("\n").findIndex((l) => l === "layout: manual") + 1,
      positions: (text.match(/^\s*position: \{ x: -?\d+, y: -?\d+ \}$/gm) ?? [])
        .length,
      nonInteger: /position: \{[^}]*\./.test(text),
      picture: window.__moved(window.__r0, window.__rects()),
    };
  })();
  ```

  Expected: `{ layoutLine: 7, positions: 19, nonInteger: false, picture: { maxDelta: 0.27, missing: [] } }` (line 7 is right after `legend: auto`; 0.27 px is integer rounding at zoom 0.38). Focus stays on "Manual".

- **15b — a manual drag writes one line** (run during hardening, continuing 15a). Install `__changed`; `drag.sh glue 40 0` → `__changed()` = `["59: position: { x: 975, y: 220 }"]`; no `[DG-11]` line and the viewport's `transform` unchanged (re-run on the merged tree).
- **15c — re-parent by drag** (run during hardening, continuing 15b). Drag `glue` so its centre lands at 35 % of the Snowflake zone's width and 75 % of its height (recorded vector `218 18` from `995,383`). Then:

  ```js
  (async () => {
    const { diagramStore } = await import("/src/state/diagram-store.ts");
    const { ast, graph } = diagramStore.get().drawn;
    const glue = ast.nodes.find((n) => n.id === "glue");
    return {
      path: glue.path,
      parent: graph.nodes.find((n) => n.id === "glue").parentId,
      position: glue.position,
      insideOnScreen: (() => {
        const g = document.querySelector('.react-flow__node[data-id="glue"]').getBoundingClientRect();
        const s = document.querySelector('.react-flow__node[data-id="snowflake"]').getBoundingClientRect();
        return g.left >= s.left && g.right <= s.right && g.top >= s.top && g.bottom <= s.bottom;
      })(),
    };
  })()
  ```

  Expected: `{ path: "zones[2].children[2]", parent: "snowflake", position: { x: 75, y: 90 }, insideOnScreen: true }` — the entry moved under `snowflake`'s `children:` and is drawn inside it at the drop point.

- **15c′ — drop on a zone collapsed on the canvas** (run during hardening). Fresh load, "Manual", then the zone's own "Collapse Snowflake (SaaS)" button; drag `okta` onto the chip (recorded vector `-89 46` from `1290,310`). `okta` is flat, so it gains `parent: snowflake` and `position: { x: 16, y: 192 }` (below the hidden children, `slotBelow`). "Expand Snowflake (SaaS)" → `okta` is visible (`visibility: visible`) and inside the zone.
- **15d — first drag under auto, cancelled** (run during hardening). Fresh load, install `__rects` and `__changed`; `drag.sh glue 60 30` → an alertdialog titled "Switch to manual layout?" and `__changed().length === 0`. "Put it back" → `{ changed: [], picture: { missing: [], maxDelta: 0 }, focus: "glue", dialogs: 0 }` (focus = `document.activeElement.dataset.id`).
- **15e — first drag under auto, confirmed** (run during hardening). Fresh load, install `__rects`; `drag.sh glue 60 30`, "Switch to manual" →

  ```js
  (async () => {
    const { diagramStore } = await import("/src/state/diagram-store.ts");
    const text = diagramStore.get().text;
    const { glue, ...rest } = window.__rects();
    const { glue: glue0, ...rest0 } = window.__r0;
    return {
      manual: /^layout: manual$/m.test(text),
      positions: (text.match(/^\s*position: \{ x: -?\d+, y: -?\d+ \}$/gm) ?? [])
        .length,
      glueMoved: [
        Math.round(glue[0] - glue0[0]),
        Math.round(glue[1] - glue0[1]),
      ],
      others: window.__moved(rest0, rest),
      focus:
        document.activeElement.dataset.id ?? document.activeElement.tagName,
    };
  })();
  ```

  Expected: `{ manual: true, positions: 19, glueMoved: [58, 28], others: { maxDelta: 0.27, missing: [] }, focus: "glue" }`.

- **15f — keyboard move** (run during hardening). Under manual: focus the `s3-curated` node, Enter (selects it), install `__changed`, ArrowRight → `{ changed: ["65: position: { x: 1116, y: 278 }"], focus: "s3-curated" }`; a second ArrowRight → `x: 1121`. Under auto, an arrow key opens the first-drag prompt with focus on "Put it back"; Escape puts the node back and returns focus to it (run on the pre-62aa5f55 scratch tree, not re-run).
- **15g — Manual → Auto** (run during hardening). Under manual, focus the "Auto" radio and press Enter → "Switch to auto layout?"; Escape → focus on "Auto", the text still manual. Enter again, "Remove positions" → no `position:` and no `layout:` line in the text; focus on "Auto"; `[DG-11]` lines since load: `2`. From the compact bar (1280×720, "Diagram options" → "Auto"), Escape returns focus to "Diagram options" (run on the scratch tree).
- **15h — Re-layout with a zone collapsed on the canvas** (run during hardening). Fresh load, "Manual", the zone's "Collapse Databricks (SaaS)", reset `__logs`, "Re-layout" → the text is still manual with 19 positions and no `collapsed:` key, one `[DG-11]` line, and no two top-level boxes (`aws`, `databricks`, `snowflake`, `okta`, `analytics-cloud`, `salesforce`) overlap. "Expand Databricks (SaaS)" → still no overlap (screenshot). On the 15c′ page (Snowflake expanded again), "Re-layout" changed 13 lines, kept 19 positions and logged one `[DG-11]` line.
- **15i — a manual YAML reloads to the same picture** (run during hardening). After 15a, open the text in a new page (DG-16's share link, or paste it into the editor of a fresh load) and compare every node's box in flow units (screen box minus the pane origin and the viewport's `translate`, divided by its `scale`) → largest difference `0` over 19 nodes.
- **15j — themes, greyscale, keyboard** (run during hardening on the pre-62aa5f55 scratch tree, not re-run on the merged tree): the first-drag prompt in light, dark, org-light and greyscale (screenshots); Tab reaches "Auto", "Manual" and the layout button; no console errors.

**Check:** each expected value above; screenshots of 15c, 15c′ (after expand), 15e and 15h in the PR.

### 8. `docs/findings/DG-15-manual-layout.md` (new)

```markdown
# DG-15 — manual layout and re-parenting: library gaps

Measured while hardening DG-15 (2026-09-26) against `diagram/integrate` at `de58eeb6`, in the
app's dev server (React 19 StrictMode) and in `agent-browser`.

## 1. A `ConfirmDialog` opened without a trigger drops focus to `<body>` on close

- **Where:** `@radix-ui/react-dialog` 1.1.15 `dist/index.mjs:146-148` — the modal content's
  `onCloseAutoFocus` calls `event.preventDefault()` and then
  `context.triggerRef.current?.focus()`. ui `ConfirmDialog`
  (`packages/ui/src/components/confirm-dialog/confirm-dialog.tsx:19-55`) is controlled by
  `open` and has no trigger, and it does not pass `onCloseAutoFocus` through.
- **Evidence:** the first-drag prompt opens after a drag or an arrow-key move on a canvas
  node. After "Put it back", Escape or "Switch to manual", `document.activeElement` was
  `<body>`, so a keyboard user lost their place on the canvas.
- **App workaround:** `layout/layout-bridge.ts` remembers `document.activeElement` when the
  prompt opens. Once the dialog has unmounted, it focuses that element again, or the canvas
  node with the same id (the text edit may have re-rendered it) through
  `panes/focus-canvas.ts`. When the prompt came from a menu item (the compact top bar's
  options menu, re-checked at `90aaa41f`), the item unmounts with its menu, so it remembers
  the menu's trigger instead (the element whose `aria-controls` names the menu); without
  this, Escape on "Switch to auto layout?" left focus on `<body>`.
- **Proposed API:** `ConfirmDialog` `returnFocus?: HTMLElement | null | (() => HTMLElement | null)`.
  When it is set, `onCloseAutoFocus` focuses that element instead of the trigger ref.
  Alternatively, forward `onCloseAutoFocus` to `AlertDialogContent`.

## 2. React Flow moves nodes by keyboard without any drag event

- **Where:** `@xyflow/react` 12.11.1 `dist/esm/index.mjs:1709-1748`
  (`useMoveSelectedNodes`: 5 px, ×4 with Shift) and `:2290-2305` (the node's `onKeyDown`
  arrow branch). They call `updateNodePositions` directly. `onNodeDragStart` and
  `onNodeDragStop` never fire.
- **Evidence:** focusing a node and pressing an arrow key moved it on the canvas. None of
  the drag handlers ran, so the move was not written to the text.
- **App workaround:** `layout/use-manual-layout.ts` passes `onKeyDownCapture` and `onKeyUp`
  through CanvasShell (both are HTML attributes that `ReactFlowProps` spreads onto the
  wrapper). The capture phase snapshots the canvas before React Flow moves the node, and
  key-up writes the move.
- **Proposed API:** a flow `onNodesMoveEnd(nodes, { source: "drag" | "keyboard" })` on
  CanvasShell, fired once per gesture.

## 3. No re-parenting on drop

- **Where:** research §3 (re-parenting is DIY). flow's `useFlowGroups`
  (`packages/flow/src/use-flow-groups/`) groups, ungroups and collapses nodes. It has no
  "which group did this node land in" step.
- **Evidence:** `getIntersectingNodes` runs after the drop, and by then DG-06's zone
  auto-fit has already grown the zone the node was dragged out of. That zone then still
  "holds" the node.
- **App workaround:** `layout/reparent.ts`. The deepest zone that holds the node's centre
  wins, and the zones are measured from a snapshot taken before the gesture. A zone
  collapsed to its chip takes the node below its hidden children (`slotBelow`).
- **Proposed API:** flow `dropTarget(node, groups)` as a pure helper next to
  `collapseGroup`, taking the group boxes from before the gesture.

## 4. `collapseGroup` snapshots each child's transient style

- **Where:** `packages/flow/src/use-flow-groups/group-operations.ts:228-300`
  (`descendantSnapshots` holds each child exactly as it was) and `:308-340` (`expandGroup`
  restores those objects as they are).
- **Evidence:** a node moved into a zone that was collapsed on the canvas is new to that
  zone, so DG-12's `stageGraph` stages it invisible (`style.visibility: "hidden"`) until the
  layout places it. The layout folded the zone with the staged child inside the snapshot.
  On expand the child came back invisible (`visibility: hidden` at the right place). This
  is the same cause as the wave-2 carry-forward, where the snapshot restores stale words.
- **App workaround:** `layout/use-diagram-layout.ts` removes the staging from every node
  (`unstage`) before `layoutDiagram` or `layoutManual` folds anything.
- **Proposed API:** `expandGroup` restores only what `collapseGroup` changed (`hidden`, the
  group's size, the re-routed edges) and keeps each live node otherwise.

## Not a library gap (fixed in the app)

- DG-12 `stageGraph` put back each node's OLD position when it restaged, so under
  `layout: manual` an edited `position:` never reached the canvas. `state/pipeline.ts` now
  keeps the text's position under manual.
```

The header's `de58eeb6` is where the gaps were first measured; every section was re-checked on the 62aa5f55 tree (step 7).

**Check:** `git diff de5a482d -- apps/diagram/src | grep -c '^+.*P4: library gap'` → `4` (`layout-bridge.ts` §1, `use-manual-layout.ts` §2, `reparent.ts` §3, `use-diagram-layout.ts` §4).

### 9. Gates

```sh
pnpm --filter @elabs-ai/diagram typecheck:local      # exit 0, no "error TS"
pnpm --filter @elabs-ai/diagram lint:local           # "✖ 12 problems (0 errors, 12 warnings)", all conventions/i18n-strings
pnpm brand-ui audit --strict apps/diagram/src        # "--strict: exiting 0 (0 blocking style + 0 content-slop)."
pnpm exec prettier --check apps/diagram              # "All matched files use Prettier code style!"
```

Measured on `diagram/harden3-w3-dg15` alone and on the merged tree. Then step 7.

## Acceptance

- Auto → drag → "Switch to manual" gives a YAML with `layout: manual` and one integer `position` per zone and node; the picture does not move (15a, 15e), and reloading that YAML reproduces it exactly (15i).
- Dragging AWS Glue from the AWS account into Snowflake (SaaS) moves its YAML entry under `snowflake`'s `children:`; the canvas shows it inside the zone at the drop point (15c). A drop on a collapsed zone lands below its children (15c′).
- "Put it back" leaves the YAML untouched and the picture where it was (15d).
- Under manual, a drag or an arrow key changes only the moved node's `position:` line, with no re-layout (15b, 15f).
- Manual → Auto asks, then removes every position (15g); "Re-layout" works with zones collapsed on the canvas (15h).
- Focus never lands on `<body>` after a dialog (15d–15g).

## Test / gate

Step 9's four commands and step 7's recorded session.

## Stop conditions

- A step's Check fails, or the diff touches a path not in `touches`: stop and report.
- Anything is written under auto without a confirmed prompt, or a position is written as a non-integer: stop.
- 15a's `maxDelta` exceeds 1 px: the switch is not using the fitted canvas; stop.
- A drag re-fits the viewport under manual (`[DG-11]` logged by 15b): the `structureKey` change is missing; stop.
- A re-parent would need `getIntersectingNodes` after the drop or a new flow API: stop — use the snapshot rule; the gap is findings §3.
- A zone-size write seems needed: stop; it is open question 3.

## Notes for later items

- **DG-16:** every DG-15 gesture is one `applyEdit`, so it is one undo step; restoring text re-renders nodes, and focus returns through `focusCanvasElement`.
- **DG-17:** export reads the live canvas, so a manual picture exports as drawn.
- **DG-18:** "Collapse all zones" is view state like the zone buttons; 15h's rule (Re-layout expands canvas-collapsed zones first) covers it.
- **Merge rule:** whichever of DG-15 and DG-17 merges second removes the then-unused `DropdownMenuItem,` import from `top-bar.tsx` (TS6133 at 8:3), as merge-test commit ab38d3fb did.
- **DG-19** harvests findings §1–§4.

## Orchestrator notes and carry-forward (folded in)

- Opus (was sonnet): the pipeline, snapshot and focus work is not mechanical.
- **Positions are integers; never written under auto, not even transiently** (Design; 15a, 15d).
- **Wave-2 carry-forward:** runtime collapse is view state. A reparent into a zone collapsed on the canvas lands below its hidden children (15c′); an edit on it re-lays out rather than patching (`patchGraph` marks it inexact); the stale-snapshot cause is un-staged before every fold (step 2, findings §4); "Re-layout" expands canvas-collapsed zones first (15h).
- **DG-12's rules:** `undoDrag` is an updater plus `keepSelection`; the only fit is `requestLayout`; `deleteKeyCode` untouched.
- **"Undoable (DG-16)":** Re-layout and every drag are single text edits.

## Maintainer rulings (2026-09-27)

- Open question 3: zone resize stays view-only; nothing writes `size:`. **Accepted as written** — DG-06's auto-fit owns zone size.

## Original roadmap metadata

Preserved verbatim from `roadmap/to_delete/DG-15-manual-layout-and-reparenting.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-15
title: "layout: manual — first-drag prompt, positions written back, drag re-parenting between zones"
status: done
priority: P1
effort: M (2 days)
wave: 3
depends_on: [DG-14]
blocks: [DG-19]
agent: brand-ui-component-builder
model: opus
touches:
  - apps/diagram/src/state/pipeline.ts (existing, DG-12 — `patchGraph` moves a node whose manual `position` changed; `stageGraph` keeps the text's position under manual; `structureKey` no longer keys on positions)
  - apps/diagram/src/layout/use-diagram-layout.ts (existing, DG-11 — un-stage every node before a layout folds zones)
  - apps/diagram/src/spec/dialect/write-back.ts (existing, DG-14 — appends `setEntriesKeys` and `moveEntry`)
  - apps/diagram/src/layout/layout-edits.ts (new — `manualEdit`, `autoEdit`)
  - apps/diagram/src/layout/reparent.ts (new — drop target, `slotBelow`, `dropsOf`, `afterGesture`)
  - apps/diagram/src/layout/layout-bridge.ts (new — top bar ↔ canvas handlers, the open prompt, focus return)
  - apps/diagram/src/layout/use-manual-layout.ts (new — DG-15's CanvasShell prop slice)
  - apps/diagram/src/panes/canvas-pane.tsx (existing, DG-14 slots — `layoutProps`, the compile effect passes `manual`)
  - apps/diagram/src/layout/layout-controls.tsx (new — Auto | Manual, Auto layout / Re-layout, two dialogs, menu items)
  - apps/diagram/src/shell/top-bar.tsx (existing, DG-14 slots — replaces the Auto layout button and menu item)
  - apps/diagram/docs/findings/DG-15-manual-layout.md (new)
source: apps/diagram/docs/2026-09-26-plan.md §2 D6, §6; docs/review/2026-09-26-research.md §3 (re-parenting is DIY)
hardened: 2026-09-26 against diagram/integrate 62aa5f55 plus DG-14 (de5a482d); the code below is branch diagram/harden3-w3-dg15 (816282de) — typechecked, linted with 12 warnings (all conventions/i18n-strings, the baseline), audited, Prettier-clean on that branch alone; driven in Chromium at 1440×900 on the merged DG-14…18 tree (diagram/harden3-w3-merge); library lines read at 62aa5f55
```
