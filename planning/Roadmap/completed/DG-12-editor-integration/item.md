---
type: "Roadmap Item"
title: "Editor integration: store, debounced parse → diff → patch, issues panel, Monaco line markers"
description: "Editor integration: store, debounced parse → diff → patch, issues panel, Monaco line markers"
tags: ["roadmap","DG-12","P0"]
timestamp: "2026-10-03T00:00:00Z"
status: "done"
priority: "P0"
effort: "M (2 days)"
depends_on: ["DG-10","DG-11"]
source: "apps/diagram/planning/Roadmap/plans/2026-09-26-plan-v1.md §2 D2, D10, §6; docs/review/2026-09-26-research.md §3 (round trip)"
---


# DG-12 Editor integration

Read `docs/verified-apis.md` → **State**, **editor** (incl. **CodeEditor in DG-12**), **ui** (incl. the wave-2 names), **App names (wave 1)**, **React Flow engine facts** and **Browser checks**, then DG-10's and DG-11's item files. DG-10 and DG-11 must be merged first.

Every code block below was typechecked, linted (0 errors), Prettier-formatted with the repo config and audited (0 findings) on b6b6857a + DG-09 + DG-10 + DG-11 on 2026-09-26, and the result was run in Chromium at 1440×900 (Vite 6.4.3). Which step 8 checks ran during hardening is stated per check. **Type the files in exactly as given.** Sonnet: follow the steps in order; do not redesign.

## Finding

- **After DG-11:** `app.tsx` holds the text in `useState(lakehouseYaml)`, compiles it with `useMemo` and passes `compiled` to `CanvasPane`, which lays out every compile from scratch (a new `layoutKey` per compile): typing a title re-runs ELK and loses the selection. The editor has no markers. The top bar (`src/shell/top-bar.tsx`, DG-02) shows "Untitled diagram", three disabled buttons ("LR / TB", "Auto layout", "Export") and a `{text.length} chars` Badge fed through `DiagramShell`'s `text?` prop.
- **Store:** zustand is not in the repo — do not add it. verified-apis.md → State gives the `createStore` + `useSyncExternalStore` pattern.
- **CodeEditor** (`packages/editor/src/code-editor/code-editor.tsx`, exported from `packages/editor/src/index.ts:18`): `CodeEditorProps` L38 — `options` L57 (spread into Monaco's options at L222), `ariaLabel` L64, `ariaInvalid` L66, `ariaDescribedBy` L68, `contextMenu` L74, `onMount(editor, monacoApi)` L76; `CodeEditor` L144. The aria props are stamped on Monaco's `<textarea>` (L228–236) and re-stamped by the effect at L360–371. **Gap:** Monaco 0.55.1 enables `editContext` by default (`monaco-editor/esm/vs/editor/common/config/editorOptions.js` L3135), and in Chromium the focused surface is then an EditContext `<div>`, not the textarea — the stamped `aria-invalid`/`aria-describedby` never reach assistive tech. `options={{ editContext: false }}` puts the textarea back (question 33).
- **Markers** go through `onMount`'s `monacoApi` (`monacoApi.editor.setModelMarkers(model, owner, markers)`, `monacoApi.MarkerSeverity`) — never a global Monaco import. DG-10's `DiagramIssue.range` is 1-based `{ line, col }`, the same as Monaco's marker fields.
- **DG-10/11 surface used:** `compileText`, `CompiledDiagram` (`ast`, `spec`, `graph`, `view`, `origin`, `issues`, `ok`), `archRegistry` (`src/state/compile-text.ts`); `ReactFlowGraph` (`src/spec/flow-spec`); `ArchCompileView` (`src/spec/compile/compile-arch.ts`); `useDiagramLayout`, `FIT_MIN_ZOOM` (`src/layout/use-diagram-layout.ts`). DG-09: `parseArchYaml` (`raw`, `sourceMap.values`), `locate`, `SourceRange`, `ArchIssueSeverity` (`src/spec/dialect`).
- **DG-08 chrome:** `TitleBlock({ title, description, meta, headingLevel = 2 })` (`src/chrome/title-block.tsx:30`), `DiagramLegend({ mode })` (`src/chrome/diagram-legend.tsx:213`, `LegendMode` `src/chrome/build-legend.ts:14`). Both are React Flow `Panel`s (title block top-left, legend bottom-left). The legend counts every edge in React Flow's store, hidden ones included.
- **flow:** `Panel` (`packages/flow/src/index.ts:37`), `useReactFlow` L41, `OnSelectionChangeParams` L64; `FlowMiniMap` L25 takes `position`. `FitViewOptions` is not re-exported (verified-apis.md → flow, "Not re-exported by flow"); `@xyflow/react` 12.11.1 `dist/esm/types/general.d.ts` L72 makes it `FitViewOptionsBase` from `@xyflow/system` 0.0.78, whose `padding` may be per side in px (`dist/esm/types/general.d.ts` L137–146 `Padding`, L151 `padding?`).
- **ui** (`packages/ui/src/index.ts`): `Badge` L165, `Button` L169, `Kbd` L212, `ScrollArea` L242, `SidebarTrigger` (sidebar L249), `StatePanel` L257, `StatusBadge` L258 (`CustomStatus { label, tone, icon? }` `status-badge.tsx` L82–88; `size` sm/md L294–301), `ThemeSwitcher` L267, `ToggleGroup`/`ToggleGroupItem` L272 (`toggle-group.tsx` L21/L44, `variant="segmented"` L32), `Text` L279. **Gap:** `ScrollArea` wraps content in Radix's `display: table` div, which grows to the longest message and defeats `truncate` (observed in the browser) — the panel uses a `max-h-40 overflow-y-auto` box instead (question 28).
- **`yaml` Document round trip** (`doc.set(…); String(doc)`) re-flows flow maps, moves trailing comments and adds a newline (tried on DG-09's `valid-full.yaml`), so the toggles splice the value at DG-09's source-map offsets instead (question 21).
- **Staging:** React Flow writes `visibility` inline on every node wrapper and spreads `node.style` after it (`@xyflow/react` `dist/esm/index.mjs` L2342–2343): a new node is hidden with `style.visibility`, not a class (question 34).

## Design (binding)

- **One store** (`diagram-store.ts`): `text`, `compiled` + `compiledText`, `drawn` (the last compile with a graph) + `structure`, `loadedText`, `selectedId`, `layoutRequest`, `loadCount`. Seeded with `src/examples/lakehouse-aws.yaml?raw` (DG-10's file) so the editor shows what the canvas draws from first paint. Selectors return a field or a primitive, never a new object (the docblock says why).
- **Debounce:** `setText` on every keystroke; the compile runs `COMPILE_DEBOUNCE_MS = 150` after the last one. `loadText` (DG-13's examples) and `setTopLevel` (toggles) compile at once. `loadText` bumps `loadCount`; the canvas remounts its `ReactFlowProvider` with it (fresh viewport, collapse, fit — question 36).
- **The canvas draws `drawn`:** a half-typed line that is not a diagram never blanks it; the badge "Showing the last valid diagram" says so (only when the latest compile has no graph — question 31).
- **Parse → diff → patch** (plan D2, research §3): `structureKey` = layout, node ids/types/parents/variants/zone directions, manual positions, edge ends and handles, text-collapsed zones, note anchors. Same key → `patchGraph` copies `data`, `ariaLabel` and edge markers onto the laid-out graph by id (positions, selection, collapse and viewport stay; unchanged objects keep identity). A change inside or on a zone collapsed on the canvas cannot be patched exactly (flow's collapse snapshot would restore old words) → re-layout (question 25). Different key → `stageGraph` (kept nodes keep their positions; new nodes `style.visibility: hidden`; edges touching a new node `hidden: true` — hidden, not dropped, so the legend already has its final size when the fit measures it) → new `layoutKey` → DG-11 lays out; `apply` unstages. Collapse state on the canvas survives a re-layout while the text's `collapsed:` set is unchanged (question 24).
- **Loading state only for the first layout** of a canvas; later layouts keep the old picture up while new nodes are staged. Error state as DG-11.
- **Fit clear of the chrome:** `chromeFitPadding` reserves room for every React Flow panel (title block, legend, minimap, zoom controls), each cleared vertically or horizontally, whichever combination zooms largest (question 23). The minimap moves to **top-right**: the legend owns bottom-left (question 22).
- **Editor:** markers for every issue of every stage, owner `arch-diagram`; `ariaInvalid={!compiled.ok}`; `editContext: false`. The Problems list sits **between the editor and the Tab-exit hint**; the hint and its `aria-describedby` link stay exactly as DG-02 built them. A row is a ghost `Button` with a `StatusBadge` (severity as label + glyph + tone) and "Line L, column C"; activating it moves the cursor there, reveals the line and focuses the editor.
- **Selection sync:** canvas → editor through `onSelectionChange` → `selectedId` → a `bg-accent` decoration on the entry's range, revealed if off-screen; editor → canvas through the cursor (only while the editor has text focus) → the innermost entry holding the cursor → `selected` on that node or edge. Ranges come from DG-10's `origin` + DG-09's `locate`, built lazily per compile.
- **Top bar:** the diagram title (else "Untitled diagram"); "Direction" and "Node style" segmented `ToggleGroup`s that rewrite `direction:` / `nodeStyle:` in the text (plan D2) — items named "LR, left to right" / "TB, top to bottom" (the visible text starts the name, WCAG 2.5.3 — question 57); **Auto layout** = lay the current graph out again from scratch, disabled under `layout: manual` (question 20); **Export** stays disabled (DG-17); error and warning counts as `StatusBadge`s; the char-count `Badge` stays (question 32).
- **Canvas chrome:** `TitleBlock title={spec.title}` and `DiagramLegend mode={view.legend}` as `CanvasShell` children.

## Steps

### 1. `src/state/create-store.ts`

```ts
/** A dependency-free store (docs/verified-apis.md → State). No zustand in this repo. */
export interface Store<T> {
  get: () => T;
  set: (patch: Partial<T> | ((state: T) => Partial<T>)) => void;
  subscribe: (listener: () => void) => () => void;
}

export function createStore<T>(initial: T): Store<T> {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set: (patch) => {
      state = {
        ...state,
        ...(typeof patch === "function" ? patch(state) : patch),
      };
      listeners.forEach((listener) => listener());
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
```

**Check:** `pnpm --filter @elabs-ai/diagram typecheck:local` exit 0.

### 2. `src/state/pipeline.ts`

```ts
/**
 * DG-12 — the pure half of edit → canvas: what counts as a structural change, how a data-only
 * change is patched into the laid-out graph, and how a text offset maps to a diagram
 * element. React-free; `diagram-store.ts` and the panes call it.
 */
import type { Edge, Node } from "@elabs-ai/components-flow";
import { parseArchYaml, type SourceRange } from "../spec/dialect";
import { locate } from "../spec/dialect/source-map";
import type { ReactFlowGraph } from "../spec/flow-spec";
import type { CompiledDiagram } from "./compile-text";

/**
 * Everything that moves a box: ids, types, parents, edge ends and handles, direction,
 * engine, per-zone direction, a node's `variant` (icon and card differ in size), the text's
 * collapsed zones, note anchors, and — in manual layout — positions. Equal keys → patch
 * `data` in place; different keys → lay out again. `""` when there is no graph.
 */
export function structureKey(compiled: CompiledDiagram): string {
  const { spec, view, graph } = compiled;
  if (!spec || !view || !graph) return "";
  const manual = spec.layout.engine === "none";
  return JSON.stringify([
    spec.layout,
    graph.nodes.map((n) => [
      n.id,
      n.type,
      n.parentId ?? null,
      n.data.variant ?? null,
      n.data.direction ?? null,
      manual ? n.position : null,
    ]),
    graph.edges.map((e) => [e.id, e.source, e.target, e.sourceHandle, e.targetHandle]),
    view.collapsed,
    view.noteAnchors,
  ]);
}

/**
 * Keys flow's `collapseGroup` writes into a zone's `data` (group-operations.ts L279–284:
 * `collapsed`, `childCount`, `__flowGroupCollapsedState`). The compiler never writes them.
 */
function withoutRuntime(data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    if (key === "collapsed" || key === "childCount" || key.startsWith("__flowGroup")) continue;
    out[key] = value;
  }
  return out;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Same structure, new words: copy the compiled `data` (plus the `ariaLabel` and an edge's
 * markers, which DG-10's `decorate` derives from it) onto the laid-out nodes and edges by
 * id. Positions, sizes, handles, selection and collapse state stay. Unchanged items keep
 * their object identity, so React Flow re-renders only what changed.
 *
 * Returns the input arrays when nothing changed. Returns `null` when a patch cannot be
 * exact: the change is inside a zone collapsed on the canvas, or on the collapsed zone
 * itself. `collapseGroup` snapshots those objects and `expandGroup` would restore the old
 * words (group-operations.ts L45–57). The caller then lays out again instead.
 */
export function patchGraph(
  nodes: Node[],
  edges: Edge[],
  next: ReactFlowGraph,
): { nodes: Node[]; edges: Edge[] } | null {
  const nextNodes = new Map(next.nodes.map((n) => [n.id, n]));
  const nextEdges = new Map(next.edges.map((e) => [e.id, e]));
  let exact = true;
  let changed = false;
  const patchedNodes = nodes.map((node) => {
    const want = nextNodes.get(node.id);
    if (!want) return node;
    if (same(withoutRuntime(node.data), want.data) && node.ariaLabel === want.ariaLabel) {
      return node;
    }
    if (node.hidden || node.data.collapsed) exact = false;
    changed = true;
    return { ...node, data: want.data, ariaLabel: want.ariaLabel };
  });
  const patchedEdges = edges.map((edge) => {
    const want = nextEdges.get(edge.id);
    if (!want) return edge; // a collapse proxy edge: not in the compiled graph
    if (
      same(edge.data, want.data) &&
      edge.ariaLabel === want.ariaLabel &&
      same(edge.markerStart, want.markerStart) &&
      same(edge.markerEnd, want.markerEnd)
    ) {
      return edge;
    }
    if (edge.hidden) exact = false;
    changed = true;
    return {
      ...edge,
      data: want.data,
      ariaLabel: want.ariaLabel,
      markerStart: want.markerStart,
      markerEnd: want.markerEnd,
    };
  });
  if (!exact) return null;
  // Nothing changed: hand back the same arrays, so `setNodes` is a no-op.
  return changed ? { nodes: patchedNodes, edges: patchedEdges } : { nodes, edges };
}

/**
 * A node between a structural change and the layout that places it: mounted (React Flow
 * must measure it) but not seen. A style, not a class: React Flow writes `visibility`
 * inline on every node wrapper and spreads `node.style` after it (@xyflow/react
 * dist/esm/index.mjs L2342), so a `className` like `invisible` loses once the node is
 * measured. `useDiagramLayout`'s `apply` calls `unstage`.
 */
export function stage(node: Node): Node {
  return { ...node, style: { ...node.style, visibility: "hidden" } };
}

export function unstage(node: Node): Node {
  if (node.style?.visibility !== "hidden") return node;
  const { visibility: _staged, ...style } = node.style;
  return { ...node, style };
}

/**
 * Before a re-layout: nodes already on the canvas keep their laid-out position (nothing
 * jumps to `{0,0}`); new nodes are staged invisible; edges that touch a new node are
 * `hidden` until the layout places it (drawn now, they would run to the origin). Hidden,
 * not left out: DG-08's legend counts every edge in the store, so it already has its final
 * size when the fit measures it (`chromeFitPadding`). Data comes from the new compile.
 */
export function stageGraph(current: readonly Node[], next: ReactFlowGraph): ReactFlowGraph {
  const placed = new Map(current.map((n) => [n.id, n]));
  const fresh = new Set<string>();
  const nodes = next.nodes.map((node) => {
    const old = placed.get(node.id);
    if (old && old.parentId === node.parentId) {
      // A zone keeps its laid-out box too, unless it was a collapsed chip (220×48).
      const box =
        old.width !== undefined && old.height !== undefined && !old.data.collapsed
          ? { width: old.width, height: old.height }
          : {};
      return { ...node, position: old.position, ...box };
    }
    fresh.add(node.id);
    return stage(node);
  });
  const edges = next.edges.map((edge) =>
    fresh.has(edge.source) || fresh.has(edge.target) ? { ...edge, hidden: true } : edge,
  );
  return { nodes, edges };
}

/** A diagram element's place in the text it was compiled from. */
export interface ElementRange {
  id: string;
  range: SourceRange;
}

/**
 * Node and edge id → the text range of the dialect entry it came from (DG-10 `origin` +
 * DG-09 `locate`). Parses `text` once more: DG-09's `checkArchYaml` does not return its
 * source map. Call it lazily (on a cursor move or a selection), never per keystroke.
 */
export function elementRanges(text: string, compiled: CompiledDiagram): ElementRange[] {
  const { spec, origin } = compiled;
  if (!spec) return [];
  const { sourceMap } = parseArchYaml(text);
  const out: ElementRange[] = [];
  spec.nodes.forEach((node, index) => {
    const path = origin[`nodes[${index}]`];
    if (path !== undefined) out.push({ id: node.id, range: locate(sourceMap, path, "value") });
  });
  spec.edges.forEach((edge, index) => {
    const path = origin[`edges[${index}]`];
    if (path !== undefined) out.push({ id: edge.id, range: locate(sourceMap, path, "value") });
  });
  return out;
}

/** The innermost element whose range holds `offset` (a zone's range holds its children). */
export function elementAt(ranges: readonly ElementRange[], offset: number): string | null {
  let best: ElementRange | undefined;
  for (const entry of ranges) {
    const [start, end] = entry.range.offset;
    if (offset < start || offset > end) continue;
    if (!best || end - start < best.range.offset[1] - best.range.offset[0]) best = entry;
  }
  return best?.id ?? null;
}
```

**Check:** `typecheck:local` exit 0.

### 3. `src/state/edit-text.ts` and `src/state/diagram-store.ts`

```ts
/**
 * DG-12 — top-bar toggles write the text, so the text stays the source of truth (plan D2).
 * Only the value's own characters change: a `yaml` `Document` round trip
 * (`doc.set(…); String(doc)`) re-flows flow maps, moves trailing comments and adds a
 * newline (tried on DG-09's `valid-full.yaml`), so the edit is spliced at DG-09's
 * source-map offsets instead. React-free.
 */
import { parseArchYaml } from "../spec/dialect";

export type TopLevelScalarKey = "direction" | "nodeStyle";

/**
 * `key: value` at the top level. Replaces the existing value, or inserts the line right
 * after `diagram:` when the key is absent. `null` when the text has YAML errors or no
 * `diagram:` key — the caller leaves the text alone.
 */
export function setTopLevelScalar(
  text: string,
  key: TopLevelScalarKey,
  value: string,
): string | null {
  const { raw, sourceMap } = parseArchYaml(text);
  if (raw === undefined) return null;
  const own = sourceMap.values.get(key);
  if (own) return text.slice(0, own[0]) + value + text.slice(own[1]);
  const version = sourceMap.values.get("diagram");
  if (!version) return null;
  const lineEnd = text.indexOf("\n", version[1]);
  const at = lineEnd === -1 ? text.length : lineEnd;
  return `${text.slice(0, at)}\n${key}: ${value}${text.slice(at)}`;
}
```

```ts
/**
 * DG-12 — the one store the panes share (docs/verified-apis.md → State). Text changes on
 * every keystroke; the compile runs 150 ms after the last one. The canvas draws the last
 * compile that produced a graph, so a half-typed line never blanks it.
 */
import { useSyncExternalStore } from "react";
import lakehouseYaml from "../examples/lakehouse-aws.yaml?raw";
import { compileText, type CompiledDiagram } from "./compile-text";
import { createStore } from "./create-store";
import { setTopLevelScalar, type TopLevelScalarKey } from "./edit-text";
import { structureKey } from "./pipeline";

/** Plan D2 / research §3: parse → diff → patch, debounced. */
export const COMPILE_DEBOUNCE_MS = 150;

export interface DiagramState {
  /** What the editor shows. */
  text: string;
  /** The latest compile, and the text it was compiled from (issues and ranges agree with it). */
  compiled: CompiledDiagram;
  compiledText: string;
  /** The last compile with a graph: what the canvas draws. */
  drawn: CompiledDiagram;
  /** `structureKey(drawn)`: the canvas patches while it is unchanged, lays out when it moves. */
  structure: string;
  /** The text last loaded whole (the seed, an example): `text !== loadedText` means edited. */
  loadedText: string;
  /** Canvas ↔ editor selection: a node or edge id. */
  selectedId: string | null;
  /** Bumped by the top bar's "Auto layout": lay the current graph out again from scratch. */
  layoutRequest: number;
  /** Bumped by `loadText`: a new document gets a new canvas (fresh viewport, collapse, fit). */
  loadCount: number;
}

function initialState(text: string): DiagramState {
  const compiled = compileText(text);
  return {
    text,
    compiled,
    compiledText: text,
    drawn: compiled,
    structure: structureKey(compiled),
    loadedText: text,
    selectedId: null,
    layoutRequest: 0,
    loadCount: 0,
  };
}

export const diagramStore = createStore<DiagramState>(initialState(lakehouseYaml));

let pending: ReturnType<typeof setTimeout> | undefined;

function compileNow() {
  pending = undefined;
  const { text } = diagramStore.get();
  const compiled = compileText(text);
  diagramStore.set(
    compiled.graph
      ? {
          compiled,
          compiledText: text,
          drawn: compiled,
          structure: structureKey(compiled),
        }
      : { compiled, compiledText: text },
  );
}

export const diagramActions = {
  /** Every keystroke. The compile follows `COMPILE_DEBOUNCE_MS` after the last one. */
  setText(text: string) {
    if (text === diagramStore.get().text) return;
    diagramStore.set({ text });
    clearTimeout(pending);
    pending = setTimeout(compileNow, COMPILE_DEBOUNCE_MS);
  },
  /** Replace the whole text (DG-13's examples): compile now, clear the selection, new canvas. */
  loadText(text: string) {
    clearTimeout(pending);
    pending = undefined;
    diagramStore.set((state) => ({
      text,
      loadedText: text,
      selectedId: null,
      loadCount: state.loadCount + 1,
    }));
    compileNow();
  },
  /** A top-bar toggle: rewrite one top-level key in the text, then compile now. */
  setTopLevel(key: TopLevelScalarKey, value: string) {
    const next = setTopLevelScalar(diagramStore.get().text, key, value);
    if (next === null) return;
    clearTimeout(pending);
    diagramStore.set({ text: next });
    compileNow();
  },
  select(id: string | null) {
    if (diagramStore.get().selectedId !== id) diagramStore.set({ selectedId: id });
  },
  requestLayout() {
    diagramStore.set((state) => ({ layoutRequest: state.layoutRequest + 1 }));
  },
};

/**
 * Read one slice. `select` must return a field of the state (or a primitive computed from
 * it), never a new object or array: `useSyncExternalStore` compares with `Object.is` and
 * would re-render forever.
 */
export function useDiagram<T>(select: (state: DiagramState) => T): T {
  return useSyncExternalStore(diagramStore.subscribe, () => select(diagramStore.get()));
}
```

**Check:** `typecheck:local` exit 0; `grep -rn "zustand" apps/diagram/src apps/diagram/package.json` prints nothing.

### 4. `src/panes/issues-panel.tsx`

```tsx
import { useId } from "react";
import { CircleX, Info, TriangleAlert } from "lucide-react";
import { Button, StatusBadge, Text, type CustomStatus } from "@elabs-ai/components-ui";
import type { ArchIssueSeverity } from "../spec/dialect";
import type { DiagramIssue } from "../state/compile-text";

/** The panel's strings, in one place (`conventions/i18n-strings`). */
const ISSUES_LABELS = {
  heading: "Problems",
  none: "No problems.",
  line: (line: number, col: number) => `Line ${line}, column ${col}`,
} as const;

/**
 * Severity as label + glyph + tone, never colour alone (conventions → WCAG 1.4.1). A
 * `CustomStatus`: the seven canonical statuses are run states, not severities.
 */
export const SEVERITY_STATUS: Record<ArchIssueSeverity, CustomStatus> = {
  error: { label: "Error", tone: "destructive", icon: CircleX },
  warning: { label: "Warning", tone: "warning", icon: TriangleAlert },
  info: { label: "Info", tone: "info", icon: Info },
};

export interface IssuesPanelProps {
  issues: readonly DiagramIssue[];
  /** Move the editor's cursor to the issue and focus the editor. */
  onReveal: (issue: DiagramIssue) => void;
}

/**
 * DG-12 — every issue from every stage (DG-10's one list), in text order. Each row is a
 * button: activating it puts the editor's cursor on the issue.
 */
export function IssuesPanel({ issues, onReveal }: IssuesPanelProps) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex min-h-0 flex-col border-t">
      <Text as="div" id={headingId} variant="caption" tone="muted" className="px-3 pt-1.5">
        {ISSUES_LABELS.heading}
      </Text>
      {issues.length === 0 ? (
        <Text as="p" variant="caption" tone="muted" className="px-3 pb-1.5">
          {ISSUES_LABELS.none}
        </Text>
      ) : (
        // P4: library gap — ui `ScrollArea` wraps content in Radix's `display: table` div, which
        // grows to the longest message and defeats `truncate`; a max-height box instead.
        // See docs/findings/DG-12-editor-integration.md.
        <div className="max-h-40 overflow-y-auto">
          <ul className="flex flex-col py-1">
            {issues.map((issue, index) => (
              <li key={`${issue.code}-${issue.path}-${index}`}>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-auto w-full min-w-0 justify-start gap-2 rounded-none px-3 py-1 text-start"
                  onClick={() => onReveal(issue)}
                >
                  <StatusBadge status={SEVERITY_STATUS[issue.severity]} size="sm" />
                  <span className="min-w-0 flex-1 truncate">{issue.message}</span>
                  {issue.range ? (
                    <span className="shrink-0 text-meta text-muted-foreground tabular-nums">
                      {ISSUES_LABELS.line(issue.range.start.line, issue.range.start.col)}
                    </span>
                  ) : null}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
```

**Check:** `typecheck:local` exit 0.

### 5. `src/panes/editor-pane.tsx` — replaced

Replace DG-02's file. It keeps DG-02's `IS_MAC`/`TAB_FOCUS_KEYS`, `ariaLabel`, `contextMenu`, the `ariaDescribedBy={hintId}` link with its P4 comment, and the hint `<p id={hintId}>` word for word; it drops the `value`/`onChange` props (the store feeds it).

```tsx
import { useEffect, useId, useRef, useState } from "react";
import {
  CodeEditor,
  type CodeEditorProps,
  type MonacoCodeEditor,
} from "@elabs-ai/components-editor";
import { Kbd } from "@elabs-ai/components-ui";
import type { CompiledDiagram, DiagramIssue } from "../state/compile-text";
import { diagramActions, diagramStore, useDiagram } from "../state/diagram-store";
import { elementAt, elementRanges, type ElementRange } from "../state/pipeline";
import { IssuesPanel } from "./issues-panel";

/** `onMount`'s second argument. The editor package does not export the name; never import Monaco's global. */
type MonacoApi = Parameters<NonNullable<CodeEditorProps["onMount"]>>[1];

/** Marker owner for `setModelMarkers`: replacing it replaces only our markers. */
const MARKER_OWNER = "arch-diagram";

/** Monaco's `editor.action.toggleTabFocusMode` default chord: Ctrl+Shift+M on macOS, Ctrl+M elsewhere. */
const IS_MAC = typeof navigator !== "undefined" && /Mac|iP(hone|ad|od)/.test(navigator.platform);
const TAB_FOCUS_KEYS = IS_MAC ? ["Ctrl", "Shift", "M"] : ["Ctrl", "M"];

/** Keep Monaco on its <textarea> surface (see the P4 note at the CodeEditor). */
const EDITOR_OPTIONS = { editContext: false } as const;

/** Element ranges per compile, built on first use (a cursor move or a canvas selection). */
const rangeCache = new WeakMap<CompiledDiagram, ElementRange[]>();
function rangesOf(compiled: CompiledDiagram, text: string): ElementRange[] {
  let ranges = rangeCache.get(compiled);
  if (!ranges) {
    ranges = elementRanges(text, compiled);
    rangeCache.set(compiled, ranges);
  }
  return ranges;
}

function toMarkers(monacoApi: MonacoApi, issues: readonly DiagramIssue[]) {
  const severity = {
    error: monacoApi.MarkerSeverity.Error,
    warning: monacoApi.MarkerSeverity.Warning,
    info: monacoApi.MarkerSeverity.Info,
  } as const;
  return issues.map((issue) => {
    const start = issue.range?.start ?? { line: 1, col: 1 };
    const end = issue.range?.end ?? start;
    return {
      severity: severity[issue.severity],
      message: issue.message,
      code: issue.code,
      source: issue.stage,
      startLineNumber: start.line,
      startColumn: start.col,
      endLineNumber: end.line,
      endColumn: end.col,
    };
  });
}

/**
 * The left-hand YAML editor (DG-02), wired to the store (DG-12): validator markers on the
 * text, the issues list below it, and selection kept in step with the canvas.
 */
export function EditorPane() {
  const hintId = useId();
  const text = useDiagram((s) => s.text);
  const compiled = useDiagram((s) => s.compiled);
  const selectedId = useDiagram((s) => s.selectedId);
  const editorRef = useRef<MonacoCodeEditor | null>(null);
  const monacoRef = useRef<MonacoApi | null>(null);
  const [mounted, setMounted] = useState(false);

  const onMount: CodeEditorProps["onMount"] = (editor, monacoApi) => {
    editorRef.current = editor;
    monacoRef.current = monacoApi;
    // Editor → canvas: the cursor inside an entry selects it. Only while the editor has
    // focus, so a programmatic cursor move (an issue click) is not read as a selection.
    // Disposed with the editor on unmount.
    editor.onDidChangeCursorPosition((event) => {
      const model = editor.getModel();
      if (!model || !editor.hasTextFocus()) return;
      const { compiled: latest, compiledText } = diagramStore.get();
      const offset = model.getOffsetAt(event.position);
      diagramActions.select(elementAt(rangesOf(latest, compiledText), offset));
    });
    setMounted(true);
  };

  // Markers: every issue, every stage, on its own range.
  useEffect(() => {
    const editor = editorRef.current;
    const monacoApi = monacoRef.current;
    const model = editor?.getModel();
    if (!mounted || !monacoApi || !model) return;
    monacoApi.editor.setModelMarkers(model, MARKER_OWNER, toMarkers(monacoApi, compiled.issues));
  }, [compiled, mounted]);

  // Canvas → editor: highlight the selected entry; reveal it when the canvas chose it.
  const highlight = useRef<ReturnType<MonacoCodeEditor["createDecorationsCollection"]> | null>(
    null,
  );
  useEffect(() => {
    const editor = editorRef.current;
    if (!mounted || !editor) return;
    highlight.current ??= editor.createDecorationsCollection();
    const { compiledText } = diagramStore.get();
    const entry =
      selectedId === null
        ? undefined
        : rangesOf(compiled, compiledText).find((r) => r.id === selectedId);
    if (!entry) {
      highlight.current.clear();
      return;
    }
    const { start, end } = entry.range;
    const range = {
      startLineNumber: start.line,
      startColumn: start.col,
      endLineNumber: end.line,
      endColumn: end.col,
    };
    highlight.current.set([{ range, options: { className: "bg-accent", isWholeLine: false } }]);
    if (!editor.hasTextFocus()) editor.revealRangeInCenterIfOutsideViewport(range);
  }, [selectedId, compiled, mounted]);

  const reveal = (issue: DiagramIssue) => {
    const editor = editorRef.current;
    if (!editor) return;
    const start = issue.range?.start ?? { line: 1, col: 1 };
    editor.setPosition({ lineNumber: start.line, column: start.col });
    editor.revealLineInCenter(start.line);
    editor.focus();
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1">
        <CodeEditor
          value={text}
          onChange={diagramActions.setText}
          onMount={onMount}
          language="yaml"
          height="100%"
          ariaLabel="Diagram YAML"
          ariaInvalid={!compiled.ok}
          // P4: library gap — CodeEditor has no disclosed way to Tab out (Tab indents) and
          // replaces Monaco's own accessibility hint in the label; the caption below advises
          // the chord (WCAG 2.1.2). See docs/findings/DG-02-shell-a11y.md.
          ariaDescribedBy={hintId}
          contextMenu="brand"
          // P4: library gap — CodeEditor stamps aria-invalid/aria-describedby on Monaco's
          // <textarea>, but Monaco 0.55 in Chromium focuses its EditContext <div> and hides
          // the textarea from AT. Off, the textarea is the focused surface again.
          // docs/findings/DG-12-editor-integration.md.
          options={EDITOR_OPTIONS}
        />
      </div>
      <IssuesPanel issues={compiled.issues} onReveal={reveal} />
      <p id={hintId} className="border-t px-3 py-1.5 text-caption text-muted-foreground">
        {TAB_FOCUS_KEYS.map((key, index) => (
          <span key={key}>
            {index > 0 && "+"}
            <Kbd>{key}</Kbd>
          </span>
        ))}{" "}
        switches Tab between indenting and moving focus out of the editor.
      </p>
    </div>
  );
}
```

**Check:** `typecheck:local` exit 0; `grep -n 'id={hintId}\|ariaDescribedBy={hintId}' apps/diagram/src/panes/editor-pane.tsx` prints both lines.

### 6. Canvas: `src/chrome/fit-padding.ts`, `src/layout/use-diagram-layout.ts` (edit), `src/panes/canvas-pane.tsx` (replaced)

```ts
/**
 * DG-12 — fit around the canvas chrome. The title block (top-left), the legend
 * (bottom-left), the minimap (top-right) and the zoom controls (bottom-right) are React
 * Flow `Panel`s over the canvas; a plain `fitView` puts nodes under them. Each panel is
 * cleared either vertically (reserve its height from its top/bottom edge) or horizontally
 * (reserve its width from its left/right edge); every combination is tried and the one
 * that allows the largest zoom wins — a wide LR diagram gives up height, a tall TB one width.
 *
 * P4: library gap — `fitView` has no "avoid these panels" option; CanvasShell could offer
 * one (proposed: `fitViewOptions.avoid: "panels"`). docs/findings/DG-12-editor-integration.md.
 */
import type { Node } from "@elabs-ai/components-flow";
// P4: library gap — flow does not re-export the `FitViewOptions` type (verified-apis.md → flow).
import type { FitViewOptions } from "@xyflow/react";

type Side = "top" | "right" | "bottom" | "left";
type Insets = Record<Side, number>;

/** Room between a panel and the nearest node, and around the diagram elsewhere (px). */
const GAP = 16;

/** Top-level nodes carry absolute positions; their box is the diagram's box (flow units). */
function diagramSize(nodes: readonly Node[]): { width: number; height: number } | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const node of nodes) {
    if (node.parentId !== undefined || node.hidden) continue;
    const width = node.width ?? node.measured?.width ?? 0;
    const height = node.height ?? node.measured?.height ?? 0;
    minX = Math.min(minX, node.position.x);
    minY = Math.min(minY, node.position.y);
    maxX = Math.max(maxX, node.position.x + width);
    maxY = Math.max(maxY, node.position.y + height);
  }
  return minX === Infinity ? null : { width: maxX - minX, height: maxY - minY };
}

/** Each panel's two ways out of the diagram's way. */
function clearances(pane: HTMLElement): [Partial<Insets>, Partial<Insets>][] {
  const box = pane.getBoundingClientRect();
  return [...pane.querySelectorAll<HTMLElement>(".react-flow__panel")].flatMap((panel) => {
    const r = panel.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return [];
    const at = panel.classList;
    const vertical: Partial<Insets> = at.contains("top")
      ? { top: r.bottom - box.top + GAP }
      : { bottom: box.bottom - r.top + GAP };
    const horizontal: Partial<Insets> = at.contains("left")
      ? { left: r.right - box.left + GAP }
      : at.contains("right")
        ? { right: box.right - r.left + GAP }
        : vertical; // a centred panel can only be cleared vertically
    return [[vertical, horizontal]];
  });
}

/**
 * The per-side padding (px) for `fitView` that keeps every node clear of every panel in
 * `pane` (the `.react-flow` element) at the largest zoom. `nodes`: the laid-out graph.
 */
export function chromeFitPadding(
  pane: HTMLElement,
  nodes: readonly Node[],
): FitViewOptions["padding"] {
  const size = diagramSize(nodes);
  const { width, height } = pane.getBoundingClientRect();
  const choices = clearances(pane);
  if (!size || size.width === 0 || size.height === 0) return GAP;
  let best: Insets = { top: GAP, right: GAP, bottom: GAP, left: GAP };
  let bestZoom = -Infinity;
  for (let mask = 0; mask < 1 << choices.length; mask += 1) {
    const insets: Insets = { top: GAP, right: GAP, bottom: GAP, left: GAP };
    choices.forEach((pair, index) => {
      const pick = pair[(mask >> index) & 1] ?? {};
      for (const side of Object.keys(pick) as Side[]) {
        insets[side] = Math.max(insets[side], pick[side] ?? 0);
      }
    });
    const zoom = Math.min(
      (width - insets.left - insets.right) / size.width,
      (height - insets.top - insets.bottom) / size.height,
    );
    if (zoom > bestZoom) {
      bestZoom = zoom;
      best = insets;
    }
  }
  return {
    top: `${best.top}px`,
    right: `${best.right}px`,
    bottom: `${best.bottom}px`,
    left: `${best.left}px`,
  };
}
```

Edit DG-11's hook — five changes: the P4 comment and import also bring `FitViewOptions`; import `unstage`; the `fitPadding` option; `apply` unstages the laid-out nodes and fits with the chrome padding.

```diff
--- a/apps/diagram/src/layout/use-diagram-layout.ts
+++ b/apps/diagram/src/layout/use-diagram-layout.ts
@@ -1,7 +1,8 @@
 import { useEffect, useRef, useState } from "react";
-// P4: library gap — flow does not re-export `useNodesInitialized` (verified-apis.md → flow,
-// "Not re-exported by flow"); read straight from the engine, as the DG-06 zone gallery does.
-import { useNodesInitialized } from "@xyflow/react";
+// P4: library gap — flow does not re-export `useNodesInitialized` or the `FitViewOptions`
+// type (verified-apis.md → flow, "Not re-exported by flow"); read straight from the engine,
+// as the DG-06 zone gallery does.
+import { useNodesInitialized, type FitViewOptions } from "@xyflow/react";
 import { useReactFlow, type Edge, type Node } from "@elabs-ai/components-flow";
 import { isZoneNode } from "../nodes/zone-data";
 import {
@@ -11,6 +12,7 @@
   type DiagramLayoutResult,
 } from "./layout-from-spec";
 import type { DiagramDirection } from "./run-elk";
+import { unstage } from "../state/pipeline"; // DG-12
 
 /**
  * The zoom floor for fitting. React Flow's default `minZoom` (0.5) cannot show the LR
@@ -42,6 +44,8 @@
   layoutEdges: Edge[];
   setNodes: (nodes: Node[]) => void;
   setEdges: (edges: Edge[]) => void;
+  /** DG-12: padding that keeps the fitted diagram clear of the canvas chrome. Default 10 %. */
+  fitPadding?: (nodes: Node[]) => FitViewOptions["padding"];
 }
 
 /** The zones that are collapsed right now, as one comparable string. */
@@ -78,6 +82,7 @@
     layoutEdges,
     setNodes,
     setEdges,
+    fitPadding,
   } = options;
   const { fitView, getNodes, getEdges } = useReactFlow();
   const initialized = useNodesInitialized();
@@ -98,11 +103,15 @@
   latestKey.current = layoutKey;
 
   const apply = (result: DiagramLayoutResult) => {
-    setNodes(result.nodes);
+    // DG-12: placed now, so a node staged invisible (`stageGraph`) is shown.
+    setNodes(result.nodes.map(unstage));
     setEdges(result.edges);
     foldedKey.current = collapsedKey(result.nodes);
     // Queued by React Flow until the new nodes are adopted and measured.
-    void fitView(FIT);
+    void fitView({
+      ...FIT,
+      padding: fitPadding?.(result.nodes) ?? FIT.padding,
+    });
     if (process.env.NODE_ENV !== "production") {
       console.log(`[DG-11] engine=${result.engine} ms=${result.ms} nodes=${result.nodes.length}`);
     }
```

Replace DG-11's canvas pane. Against DG-11 it: reads the store instead of a `compiled` prop; keys the provider by `loadCount`; patches or stages on each compile (`handled` guards StrictMode's double effect run); carries collapse across re-layouts; passes `fitPadding`; shows the loading overlay only until the first layout (`shown`); syncs selection both ways; mounts `TitleBlock`, `DiagramLegend` and the stale badge; moves the minimap to top-right.

```tsx
import { useCallback, useEffect, useRef, useState } from "react";
import {
  CanvasShell,
  FlowMiniMap,
  Panel,
  ReactFlowProvider,
  ZoomControls,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Edge,
  type Node,
  type OnSelectionChangeParams,
} from "@elabs-ai/components-flow";
import { Badge, StatePanel, cn } from "@elabs-ai/components-ui";
import { DiagramLegend } from "../chrome/diagram-legend";
import { chromeFitPadding } from "../chrome/fit-padding";
import { TitleBlock } from "../chrome/title-block";
import { FIT_MIN_ZOOM, useDiagramLayout } from "../layout/use-diagram-layout";
import { isZoneNode } from "../nodes/zone-data";
import { useZoneAutofit } from "../nodes/use-zone-autofit";
import type { ArchCompileView } from "../spec/compile/compile-arch";
import type { FlowSpec, ReactFlowGraph } from "../spec/flow-spec";
import { archRegistry } from "../state/compile-text";
import { diagramActions, useDiagram } from "../state/diagram-store";
import { patchGraph, stageGraph } from "../state/pipeline";

/** The pane's strings, in one place (`conventions/i18n-strings`). */
const CANVAS_LABELS = {
  notADiagram: "Nothing to draw yet",
  notADiagramHint: "The text is not a diagram. Fix the first error in the editor.",
  layingOut: "Laying out the diagram…",
  layoutFailed: "The diagram could not be laid out",
  layoutFailedHint: "The layout engine failed. Reload the page to try again.",
  stale: "Showing the last valid diagram",
} as const;

/**
 * The right-hand canvas: the last compile with a graph (DG-12 store), laid out once (DG-11),
 * then patched in place while only words change.
 */
export function CanvasPane() {
  const drawn = useDiagram((s) => s.drawn);
  const structure = useDiagram((s) => s.structure);
  const stale = useDiagram((s) => s.compiled !== s.drawn);
  const loadCount = useDiagram((s) => s.loadCount);
  const { graph, spec, view } = drawn;
  if (!graph || !spec || !view) {
    return (
      <div className="grid h-full w-full place-items-center p-6">
        <StatePanel
          kind="empty"
          title={CANVAS_LABELS.notADiagram}
          description={CANVAS_LABELS.notADiagramHint}
        />
      </div>
    );
  }
  return (
    // A loaded document starts a fresh canvas: first-layout path, loading state, new fit.
    <ReactFlowProvider key={loadCount}>
      <DiagramCanvas graph={graph} spec={spec} view={view} structure={structure} stale={stale} />
    </ReactFlowProvider>
  );
}

interface DiagramCanvasProps {
  graph: ReactFlowGraph;
  spec: FlowSpec;
  view: ArchCompileView;
  structure: string;
  stale: boolean;
}

/** Zones collapsed on the canvas right now. */
function collapsedOnCanvas(nodes: readonly Node[]): string[] {
  return nodes.filter((n) => isZoneNode(n) && n.data.collapsed).map((n) => n.id);
}

function DiagramCanvas({ graph, spec, view, structure, stale }: DiagramCanvasProps) {
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const { getNodes, getEdges } = useReactFlow();
  const layoutRequest = useDiagram((s) => s.layoutRequest);
  const selectedId = useDiagram((s) => s.selectedId);
  const [layoutKey, setLayoutKey] = useState(0);
  const [collapse, setCollapse] = useState<readonly string[]>(view.collapsed);
  const laidOut = useRef<{
    structure: string;
    request: number;
    textCollapse: string;
  } | null>(null);
  // The compile this effect last handled. StrictMode runs effects twice; the second run
  // must not patch the staged graph back to the empty one `getNodes()` still returns.
  const paneRef = useRef<HTMLDivElement>(null);
  const handled = useRef<{ graph: ReactFlowGraph; request: number } | null>(null);

  // A new compile: same structure → patch the words in place; otherwise stage and lay out.
  useEffect(() => {
    if (handled.current?.graph === graph && handled.current.request === layoutRequest) return;
    handled.current = { graph, request: layoutRequest };
    const last = laidOut.current;
    if (last && last.structure === structure && last.request === layoutRequest) {
      const patched = patchGraph(getNodes(), getEdges(), graph);
      if (patched) {
        setNodes(patched.nodes);
        setEdges(patched.edges);
        return;
      }
    }
    // Collapse survives a re-layout: the canvas's state while the text's `collapsed:` set is
    // unchanged; the text's when it changed.
    const textCollapse = view.collapsed.join(",");
    const ids = new Set(graph.nodes.map((n) => n.id));
    setCollapse(
      last && last.textCollapse === textCollapse
        ? collapsedOnCanvas(getNodes()).filter((id) => ids.has(id))
        : view.collapsed,
    );
    laidOut.current = { structure, request: layoutRequest, textCollapse };
    const staged = stageGraph(getNodes(), graph);
    setNodes(staged.nodes);
    setEdges(staged.edges);
    setLayoutKey((key) => key + 1);
  }, [graph, structure, layoutRequest, view.collapsed, getNodes, getEdges, setNodes, setEdges]);

  const status = useDiagramLayout({
    layoutKey,
    direction: spec.layout.direction,
    manual: spec.layout.engine === "none",
    collapse,
    noteAnchors: view.noteAnchors,
    nodes,
    layoutEdges: graph.edges,
    setNodes,
    setEdges,
    fitPadding: (laid) => {
      const pane = paneRef.current?.querySelector<HTMLElement>(".react-flow");
      return pane ? chromeFitPadding(pane, laid) : undefined;
    },
  });
  useZoneAutofit(nodes, setNodes);

  // Hide the canvas and show the loading state only until the FIRST layout lands; later
  // layouts keep the old picture up (new nodes are staged invisible, `stageGraph`).
  const [shown, setShown] = useState(false);
  if (status === "ready" && !shown) setShown(true);

  // Editor → canvas selection.
  useEffect(() => {
    setNodes((current) =>
      current.map((n) =>
        Boolean(n.selected) === (n.id === selectedId) ? n : { ...n, selected: n.id === selectedId },
      ),
    );
    setEdges((current) =>
      current.map((e) =>
        Boolean(e.selected) === (e.id === selectedId) ? e : { ...e, selected: e.id === selectedId },
      ),
    );
  }, [selectedId, setNodes, setEdges]);
  // Canvas → editor selection: the first selected node, else the first selected edge.
  const onSelectionChange = useCallback(({ nodes: n, edges: e }: OnSelectionChangeParams) => {
    diagramActions.select(n[0]?.id ?? e[0]?.id ?? null);
  }, []);

  return (
    <div className="relative h-full w-full">
      {/* Until the first layout lands the nodes sit at {0,0}: they mount (React Flow must
          measure them) behind `opacity-0` + `inert` — hidden from sight, assistive tech and
          the tab order. Not `invisible`: React Flow writes an inline `visibility: visible` on
          every measured node, which overrides a hidden ancestor (wave-1 review M1). */}
      <div ref={paneRef} className={cn("h-full w-full", !shown && "opacity-0")} inert={!shown}>
        <CanvasShell
          nodes={nodes}
          edges={edges}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onSelectionChange={onSelectionChange}
          nodeTypes={archRegistry.nodeTypes}
          edgeTypes={archRegistry.edgeTypes}
          minZoom={FIT_MIN_ZOOM}
          // No canvas delete: the YAML is the source of truth (plan D2), no undo yet (DG-16).
          deleteKeyCode={null}
          proOptions={{ hideAttribution: true }}
        >
          {/* DG-08: title block top-left, legend bottom-left (both in the exported picture). */}
          <TitleBlock title={spec.title} />
          <DiagramLegend mode={view.legend} />
          {stale ? (
            <Panel position="top-center">
              <Badge variant="warning">{CANVAS_LABELS.stale}</Badge>
            </Panel>
          ) : null}
          {/* Top-right: the legend owns bottom-left. Hidden below `md`: at phone width it
              covers the zoom controls (wave-0 review m11). */}
          <FlowMiniMap position="top-right" pannable zoomable className="max-md:hidden" />
          <ZoomControls />
        </CanvasShell>
      </div>
      {/* P4: library gap — CanvasShell has no `loading` prop; the state overlays the canvas.
          See docs/findings/DG-03-canvas-states.md. */}
      {(status === "error" || !shown) && (
        <div className="absolute inset-0 grid place-items-center p-6">
          {status === "error" ? (
            <StatePanel
              kind="error"
              title={CANVAS_LABELS.layoutFailed}
              description={CANVAS_LABELS.layoutFailedHint}
            />
          ) : (
            <StatePanel kind="loading" title={CANVAS_LABELS.layingOut} />
          )}
        </div>
      )}
    </div>
  );
}
```

**Check:** `typecheck:local` exit 0.

### 7. Shell: `src/shell/top-bar.tsx` (replaced), `src/shell/diagram-shell.tsx` and `src/app.tsx` (edits)

```tsx
import {
  Badge,
  Button,
  SidebarTrigger,
  StatusBadge,
  ThemeSwitcher,
  ToggleGroup,
  ToggleGroupItem,
} from "@elabs-ai/components-ui";
import { SEVERITY_STATUS } from "../panes/issues-panel";
import { diagramActions, useDiagram } from "../state/diagram-store";

/** The top bar's strings, in one place (`conventions/i18n-strings`). */
const TOP_BAR_LABELS = {
  untitled: "Untitled diagram",
  direction: "Direction",
  lr: "LR",
  leftToRight: "LR, left to right",
  tb: "TB",
  topToBottom: "TB, top to bottom",
  nodeStyle: "Node style",
  icons: "Icons",
  cards: "Cards",
  autoLayout: "Auto layout",
  export: "Export",
  chars: (count: number) => `${count} chars`,
  errors: (count: number) => (count === 1 ? "1 error" : `${count} errors`),
  warnings: (count: number) => (count === 1 ? "1 warning" : `${count} warnings`),
} as const;

/**
 * The dashboard shell's top bar (plan §6). DG-12 wires direction, node style and "Auto
 * layout" to the store; the toggles rewrite the text (plan D2). "Export" stays disabled
 * until DG-17.
 */
export function TopBar() {
  const title = useDiagram((s) => s.compiled.ast?.title);
  const direction = useDiagram((s) => s.compiled.ast?.direction);
  const nodeStyle = useDiagram((s) => s.compiled.ast?.nodeStyle);
  const manual = useDiagram((s) => s.compiled.ast?.layout === "manual");
  const length = useDiagram((s) => s.text.length);
  const errors = useDiagram((s) => s.compiled.issues.filter((i) => i.severity === "error").length);
  const warnings = useDiagram(
    (s) => s.compiled.issues.filter((i) => i.severity === "warning").length,
  );
  // No AST (the text is not a diagram): the toggles have nothing to rewrite.
  const disabled = direction === undefined;

  return (
    <header className="flex h-header items-center gap-2 border-b px-4">
      <SidebarTrigger />
      <h1 className="min-w-0 truncate text-body font-medium">{title ?? TOP_BAR_LABELS.untitled}</h1>
      <div className="flex-1" />
      <ToggleGroup
        type="single"
        variant="segmented"
        size="sm"
        aria-label={TOP_BAR_LABELS.direction}
        value={direction ?? ""}
        disabled={disabled}
        onValueChange={(value) => value && diagramActions.setTopLevel("direction", value)}
      >
        <ToggleGroupItem value="LR" aria-label={TOP_BAR_LABELS.leftToRight}>
          {TOP_BAR_LABELS.lr}
        </ToggleGroupItem>
        <ToggleGroupItem value="TB" aria-label={TOP_BAR_LABELS.topToBottom}>
          {TOP_BAR_LABELS.tb}
        </ToggleGroupItem>
      </ToggleGroup>
      <ToggleGroup
        type="single"
        variant="segmented"
        size="sm"
        aria-label={TOP_BAR_LABELS.nodeStyle}
        value={nodeStyle ?? ""}
        disabled={disabled}
        onValueChange={(value) => value && diagramActions.setTopLevel("nodeStyle", value)}
      >
        <ToggleGroupItem value="icon">{TOP_BAR_LABELS.icons}</ToggleGroupItem>
        <ToggleGroupItem value="card">{TOP_BAR_LABELS.cards}</ToggleGroupItem>
      </ToggleGroup>
      <Button
        variant="outline"
        size="sm"
        disabled={disabled || manual}
        onClick={diagramActions.requestLayout}
      >
        {TOP_BAR_LABELS.autoLayout}
      </Button>
      <Button variant="outline" size="sm" disabled>
        {TOP_BAR_LABELS.export}
      </Button>
      {errors > 0 ? (
        <StatusBadge status={SEVERITY_STATUS.error}>{TOP_BAR_LABELS.errors(errors)}</StatusBadge>
      ) : null}
      {warnings > 0 ? (
        <StatusBadge status={SEVERITY_STATUS.warning}>
          {TOP_BAR_LABELS.warnings(warnings)}
        </StatusBadge>
      ) : null}
      {/* A character count carries no status meaning: an outline Badge, not StatusBadge (DG-02 ruling). */}
      <Badge variant="outline" className="tabular-nums">
        {TOP_BAR_LABELS.chars(length)}
      </Badge>
      <ThemeSwitcher mode="dropdown" variant="ghost" size="sm" />
    </header>
  );
}
```

```diff
--- a/apps/diagram/src/shell/diagram-shell.tsx
+++ b/apps/diagram/src/shell/diagram-shell.tsx
@@ -15,15 +15,6 @@
 
 export interface DiagramShellProps {
   children: ReactNode;
-  /**
-   * The current YAML source, forwarded to the top bar's character-count
-   * chip. The item's own shell snippet renders a bare `<TopBar />`, which
-   * cannot see `App`'s `text` state — this prop threads it through without
-   * widening `TopBar`'s own contract. Not a library gap, an app-internal
-   * wiring choice: goes away once DG-12 moves diagram state into the shared
-   * store and `TopBar` reads the count from there directly.
-   */
-  text?: string;
 }
 
 /**
@@ -35,7 +26,7 @@
 /** Target of the skip link: the editor/canvas split (or whichever dev route replaces it). */
 const WORKSPACE_ID = "diagram-workspace";
 
-export function DiagramShell({ children, text = "" }: DiagramShellProps) {
+export function DiagramShell({ children }: DiagramShellProps) {
   return (
     <SidebarProvider>
       {/*
@@ -74,7 +65,7 @@
       {/* `h-svh`: a definite height, so the editor/canvas split fills the viewport instead of
           growing the page past it (min-height alone lets content push it 8 px taller). */}
       <SidebarInset className="h-svh">
-        <TopBar text={text} />
+        <TopBar />
         <div id={WORKSPACE_ID} tabIndex={-1} className="flex min-h-0 flex-1 focus-ring-inset">
           {children}
         </div>
```

`app.tsx` against DG-10/11 (every other line — DG-04…09's routes — stays):

```diff
--- a/apps/diagram/src/app.tsx
+++ b/apps/diagram/src/app.tsx
@@ -1,11 +1,8 @@
-import { useMemo, useState } from "react";
 import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@elabs-ai/components-ui";
 import { DiagramShell } from "./shell/diagram-shell";
 import { EditorPane } from "./panes/editor-pane";
 import { CanvasPane } from "./panes/canvas-pane";
 import { useHash } from "./routes/use-hash";
-import { compileText } from "./state/compile-text"; // DG-10
-import lakehouseYaml from "./examples/lakehouse-aws.yaml?raw"; // DG-10
 // Dev routes — one gallery per work package, each in its own file so parallel items
 // merge without touching each other's code.
 import { IconSheet, iconSheetVendor } from "./icons/icon-sheet"; // DG-04
@@ -16,14 +13,12 @@
 import { SpecCheckView } from "./dev/spec-check-view"; // DG-09
 
 /**
- * The dashboard app shell (DG-02) — sidebar + top bar around the editor/canvas
- * split. `text` is a plain `useState` for now; DG-12 replaces it with the
- * shared parse/validate/compile pipeline's store.
+ * The dashboard app shell (DG-02) — sidebar + top bar around the editor/canvas split. The
+ * text, its compile and the selection live in the DG-12 store (`state/diagram-store.ts`);
+ * each pane reads what it needs.
  */
 export function App() {
-  const [text, setText] = useState(lakehouseYaml); // DG-10: the editor shows what the canvas draws
   const hash = useHash();
-  const compiled = useMemo(() => compileText(text), [text]); // DG-10
 
   // DG-04: "#icons" or "#icons/<vendor>" (sidebar "Icon packs" menu) → the icon sheet.
   // The hash is the pack filter's single source of truth; the sheet's filter buttons write
@@ -31,7 +26,7 @@
   // a remount per pack would also reset the sheet's Brand/Mono choice.
   if (hash.startsWith("#icons")) {
     return (
-      <DiagramShell text={text}>
+      <DiagramShell>
         <IconSheet vendor={iconSheetVendor(hash)} />
       </DiagramShell>
     );
@@ -39,7 +34,7 @@
   // DG-05: "#nodes" → the node catalog gallery (every kind × look × tone).
   if (hash.startsWith("#nodes")) {
     return (
-      <DiagramShell text={text}>
+      <DiagramShell>
         <NodeGalleryView />
       </DiagramShell>
     );
@@ -47,7 +42,7 @@
   // DG-06: "#zones" → the zone gallery (owners × kinds, collapse, auto-fit).
   if (hash === "#zones") {
     return (
-      <DiagramShell text={text}>
+      <DiagramShell>
         <ZoneGalleryView />
       </DiagramShell>
     );
@@ -61,14 +56,14 @@
   // Next item: add a gallery file under ./galleries and one branch here.
 
   return (
-    <DiagramShell text={text}>
+    <DiagramShell>
       <ResizablePanelGroup direction="horizontal">
         <ResizablePanel defaultSize={40} minSize={25}>
-          <EditorPane value={text} onChange={setText} />
+          <EditorPane />
         </ResizablePanel>
         <ResizableHandle withHandle aria-label="Resize editor and canvas" />
         <ResizablePanel minSize={25}>
-          <CanvasPane compiled={compiled} />
+          <CanvasPane />
         </ResizablePanel>
       </ResizablePanelGroup>
     </DiagramShell>
```

**Check:** `typecheck:local` exit 0; `lint:local` 0 errors; `grep -n "text=" apps/diagram/src/app.tsx` prints nothing.

### 8. Browser checks — the recorded session

`pnpm --filter @elabs-ai/diagram dev` → http://localhost:5180, viewport 1440×900, a visible tab (`document.visibilityState === "visible"`). In-page checks import the app's own store module (same URL, same instance): run each snippet as an async IIFE in the console or `agent-browser eval`. Record the session (screenshots per check under `.evidence/DG-12/`) for the findings doc. Checks marked *(run)* passed during hardening; the others were not run.

**a. Seed and fit** *(run)*. Load `/`. **Check:** the editor shows `title: Lakehouse on AWS with Databricks and Snowflake` on line 3; the top bar's heading reads the same; the title block (top-left), the legend (bottom-left) and the minimap (top-right) are up; DG-11's bounds script returns `{ nodes: 19, outside: [] }`, and this returns `[]` (no node under a panel):

```js
(() => {
  const panels = [...document.querySelectorAll(".react-flow__panel")]
    .map((p) => p.getBoundingClientRect())
    .filter((r) => r.width > 0 && r.height > 0);
  const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  return [...document.querySelectorAll(".react-flow__node")]
    .filter((n) => panels.some((p) => hit(n.getBoundingClientRect(), p)))
    .map((n) => n.dataset.id);
})();
```

**b. Patch in place** *(run)*:

```js
(async () => {
  const { diagramStore, diagramActions } = await import("/src/state/diagram-store.ts");
  const viewport = () => document.querySelector(".react-flow__viewport").style.transform;
  const before = viewport();
  diagramActions.select("glue");
  diagramActions.setText(diagramStore.get().text.replace("title: AWS Glue", "title: AWS Glue ETL"));
  await new Promise((resolve) => setTimeout(resolve, 600));
  const glue = document.querySelector('.react-flow__node[data-id="glue"]');
  return {
    renamed: glue.textContent.includes("AWS Glue ETL"),
    selected: glue.classList.contains("selected"),
    sameViewport: viewport() === before,
  };
})();
```

**Check:** `{ renamed: true, selected: true, sameViewport: true }`, and no new `[DG-11]` console line (no layout ran).

**c. Structural change re-lays out, nothing jumps** *(run: staging)*. `setText` with `"nodes:\n"` replaced by `"nodes:\n  - id: airflow\n    title: Airflow\n"`, wait 1 s. **Check:** one new `[DG-11] engine=elk … nodes=20` line; the bounds script returns `{ nodes: 20, outside: [] }`; the 8a panel script returns `[]`; a screenshot taken 100 ms after the `setText` shows no node at the diagram's top-left origin (kept nodes stay put, the new one is hidden until placed).

**d. Markers within 200 ms** *(run: marker, row, `aria-invalid`; the 200 ms timing was not measured)*:

```js
(async () => {
  const { diagramStore, diagramActions } = await import("/src/state/diagram-store.ts");
  const good = diagramStore.get().text;
  diagramActions.setText(good.replace("type: datastore", "type: datastorex"));
  await new Promise((resolve) => setTimeout(resolve, 200));
  const result = {
    squiggles: document.querySelectorAll(".squiggly-error").length,
    row: [...document.querySelectorAll("section[aria-labelledby] li button")]
      .map((b) => b.textContent)
      .find((t) => t.includes("Error")),
    invalid: document.querySelector(".monaco-editor textarea").getAttribute("aria-invalid"),
    describedBy: document.querySelector(".monaco-editor textarea").getAttribute("aria-describedby"),
  };
  diagramActions.setText(good);
  return result;
})();
```

**Check:** `squiggles` ≥ 1; `row` ends `Line 24, column 23`; `invalid` is `"true"`; `describedBy` is the hint's id (`document.getElementById(describedBy).textContent` starts with the chord); the top bar shows **1 error**. After the revert (wait 300 ms): no squiggle, no error row, `aria-invalid` `"false"`, no error badge. Repeat with a bad parent — insert `"    parent: nowhere\n"` after `"  - id: okta\n"` — **Check:** a squiggle and an error row on line 86; reverting clears both.

**e. Selection sync** *(run: canvas → editor)*. Click the `postgres-rds` node. **Check:** the editor shows a `bg-accent` decoration on lines 23–27 (`document.querySelectorAll(".monaco-editor .bg-accent").length` ≥ 1). Click inside line 31 (`title: Amazon MSK`) in the editor. **Check:** `document.querySelector('.react-flow__node[data-id="msk"]').classList.contains("selected")` is `true`.

**f. Tab-exit hint** *(run)*. Note `(await import("/src/state/diagram-store.ts")).diagramStore.get().text.length`. Click in the editor, press the chord (`Control+Shift+m` on macOS, `Control+m` elsewhere), then `Tab`. **Check:** focus is on the first Problems row (the lakehouse has 2 info issues), `Tab` again reaches the second row, one more `Tab` reaches the resize handle (`document.activeElement.getAttribute("aria-label") === "Resize editor and canvas"`), and the text length is unchanged.

**g. Toggles rewrite the text** *(run: TB)*. Click **TB, top to bottom**. **Check:** line 4 reads `direction: TB`, a new `[DG-11]` line, the bounds script returns `outside: []`, the 8a panel script `[]`. Click **Cards**: line 5 reads `nodeStyle: card` and the nodes redraw as cards (re-layout: `variant` is structural). Click **LR, left to right** and **Icons** to go back. **Auto layout**: a new `[DG-11]` line, the same positions. With `layout: manual` in the text, **Auto layout** is disabled.

**h. Stale badge.** Delete line 2 (`diagram: "0"`). **Check:** within 300 ms the canvas still shows the diagram with **Showing the last valid diagram** at top-center; the Problems list shows the error. Undo (`Meta+z`): the badge goes.

**i. Themes, greyscale, keyboard.** Repeat 8a's screenshot and 8d's error row in `dark` and `org-light`, and once under `document.documentElement.style.filter = "grayscale(1)"`. **Check:** severity reads by label and glyph, not colour; the toggles show their pressed state in every theme; every top-bar control is reachable by Tab with a visible focus ring.

### 9. `docs/findings/DG-12-editor-integration.md`

The recorded session (the step 8 screenshots and snippet outputs), then the P4 gaps with their code comments: CodeEditor's aria props miss the EditContext surface (`editContext: false`); `ScrollArea`'s table wrapper defeats `truncate`; `fitView` has no "avoid panels" option (`chromeFitPadding`); flow does not re-export `FitViewOptions`; CodeEditor has no disclosed Tab-out (DG-02's, still open). Plus the `yaml` Document round-trip finding (why the toggles splice).

**Check:** the file exists and links every screenshot under `.evidence/DG-12/`.

### 10. Gates

From the repo root:

```sh
pnpm --filter @elabs-ai/diagram typecheck:local
pnpm --filter @elabs-ai/diagram lint:local
pnpm brand-ui audit --strict apps/diagram/src
pnpm exec prettier --check apps/diagram/src apps/diagram/docs/findings/DG-12-editor-integration.md
pnpm check
git status --short
```

**Check:** exit 0 each; lint warnings only `conventions/i18n-strings` (measured: 18 = DG-11's 23 − the top bar's 5, whose literals moved into `TOP_BAR_LABELS`); audit 0 findings; Prettier clean; `git status` lists only paths from `touches`.

## Acceptance

- A bad value (`type: datastorex`, a bad `parent`) shows a red squiggle on that exact line within 200 ms of the debounce and a row in the Problems list; fixing it clears both (8d).
- Editing a node's `title` re-renders only that node — selection and viewport unchanged, no layout; adding a node re-lays out with nothing jumping (8b, 8c).
- Canvas ↔ editor selection sync works both ways (8e).
- The top-bar toggles change the YAML text visibly (8g).
- The editor opens on the lakehouse, which is what the canvas draws (8a).
- After the Tab-focus chord, Tab leaves the editor, passes the Problems rows and reaches the resize handle; the text length is unchanged; `aria-describedby` still points at the hint (8d, 8f).

## Test / gate

Step 8 (the recorded session) and step 10.

## Stop conditions

- A shared file (`canvas-pane.tsx`, `use-diagram-layout.ts`, `top-bar.tsx`, `diagram-shell.tsx`, `app.tsx`, `editor-pane.tsx`) differs from the base this item assumes (DG-02 / DG-10 / DG-11 as their items print them) → keep the other change, re-apply only this item's edits; if they conflict, stop and report.
- A name in **Finding** moved (CodeEditor props, DG-08 chrome, flow exports) → re-read, adapt, quote the new line; never edit `packages/`.
- "Maximum update depth exceeded" → reload; if it reproduces on a fresh load, stop and report the exact steps (question 59). Never "fix" it by returning a new object from a `useDiagram` selector.
- A check needs a new dependency (zustand, a Monaco import) → stop; neither is allowed.
- The browser tab is hidden (`document.visibilityState === "hidden"`) → open a new visible tab.
- A needed change outside `touches` → stop and report.
- `pnpm check` fails on a DG-12 file → quote the rule and stop; no exemption.

## Notes for later items

- **DG-13:** `diagramActions.loadText(text)` loads an example; `loadedText !== text` means the editor was edited (confirm before replacing).
- **DG-14:** `selectedId` is the inspector's subject; `compiled.origin` + `elementRanges` map it to text; write-back goes through the text (`setText`), never the graph.
- **DG-16:** undo = text history in the store.
- **DG-17:** Export is the disabled top-bar button; the title block and legend are panels inside the picture.

## Orchestrator additions (folded in)

- **Editor and canvas agree from first paint** — the store is seeded with `src/examples/lakehouse-aws.yaml?raw` (8a).
- **Keep the Tab-exit hint** and its `aria-describedby` — kept word for word, the Problems list sits above it; **Check:** after the chord, Tab reaches the resize handle after the Problems rows, and the text length is unchanged (8f).
- Debounced parse → diff → patch; issues panel from library parts (`Button`, `StatusBadge`, `Text`); Monaco markers via `onMount`; keep the char count and the Tab caption; mount `TitleBlock`/`DiagramLegend`; "LR / TB" and "Auto layout" are wired here; Export stays for DG-17.
- `useReactFlow().fitView` directly (DG-11's hook), never `fitViewKey`. No zustand; no new dependency; no script.
- Shared files: `canvas-pane.tsx`, `editor-pane.tsx`, `top-bar.tsx` replaced; `use-diagram-layout.ts`, `diagram-shell.tsx`, `app.tsx` edited exactly as the diffs show.
- Sonnet. The original "Full step→check list to be added" note is resolved by this file.

## Orchestrator rulings (2026-09-26, after hardening)

- Every open question in the hardening report is ruled **as recommended** (splice the text for toggles, minimap top-right, `chromeFitPadding`, `editContext: false`, `style.visibility` staging, stale badge only without a graph).
- Wave-1 carry-forward, binding: `deleteKeyCode={null}` stays on the canvas. Keyboard delete comes back only with DG-14's write-back and DG-16's undo.
- Wave-1 carry-forward, binding: after every fit, no node sits under the title block, the legend or the minimap at 1440×900 in light, dark and org-light (browser check with `getBoundingClientRect` overlap test, not by eye).

## Original roadmap metadata

Preserved verbatim from `roadmap/to_delete/DG-12-editor-integration.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-12
title: "Editor integration: store, debounced parse → diff → patch, issues panel, Monaco line markers"
status: done
priority: P0
effort: M (2 days)
wave: 2
depends_on: [DG-10, DG-11]
blocks: [DG-13, DG-14]
agent: brand-ui-component-builder
model: sonnet
touches:
  - apps/diagram/src/state/create-store.ts (new — dependency-free store, verified-apis.md → State)
  - apps/diagram/src/state/edit-text.ts (new — top-level key splice for the toggles)
  - apps/diagram/src/state/diagram-store.ts (new — text, debounced compile, selection; seeded with the lakehouse)
  - apps/diagram/src/state/pipeline.ts (new — structure key, patch, staging, text ranges)
  - apps/diagram/src/panes/issues-panel.tsx (new — the Problems list)
  - apps/diagram/src/chrome/fit-padding.ts (new — fit clear of the canvas chrome)
  - apps/diagram/src/panes/editor-pane.tsx (existing, DG-02 — store, markers, issues panel, selection)
  - apps/diagram/src/panes/canvas-pane.tsx (existing, DG-11 — store, patch vs layout, title block, legend, selection)
  - apps/diagram/src/layout/use-diagram-layout.ts (existing, DG-11 — `fitPadding` option, unstage on apply)
  - apps/diagram/src/shell/top-bar.tsx (existing, DG-02 — title, direction and node-style toggles, Auto layout, issue counts)
  - apps/diagram/src/shell/diagram-shell.tsx (existing, DG-02 — drop the `text` prop)
  - apps/diagram/src/app.tsx (existing — state moves to the store)
  - apps/diagram/docs/findings/DG-12-editor-integration.md (new)
source: apps/diagram/docs/2026-09-26-plan.md §2 D2, D10, §6; docs/review/2026-09-26-research.md §3 (round trip)
hardened: 2026-09-26 against diagram/integrate b6b6857a (code typechecked, linted, audited and run on b6b6857a + DG-09's item code; library lines re-read at ee5c91dc, where apps/diagram, packages/flow and the editor's code-editor are unchanged; DG-08 names checked at 74fb0552, re-checked at 13688d8a and b6b6857a)
```
