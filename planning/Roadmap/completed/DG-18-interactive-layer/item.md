---
type: "Roadmap Item"
title: "Interactive layer: hover details, zone collapse from the canvas, step-through of numbered flows, presentation mode"
description: "Interactive layer: hover details, zone collapse from the canvas, step-through of numbered flows, presentation mode"
tags: ["roadmap","DG-18","P2"]
timestamp: "2026-10-03T00:00:00Z"
status: "done"
priority: "P2"
effort: "M (2 days)"
depends_on: ["DG-13","DG-14"]
source: "apps/diagram/planning/Roadmap/plans/2026-09-26-plan-v1.md §2 D9 (both, static first), §10 annotations"
---


# DG-18 Interactive layer

Read `docs/verified-apis.md` → **Wave 3 (DG-14 … DG-18)**, **ui**, **flow**, **State (DG-12)** and **Browser checks**, then DG-14's item (Design "Wave-3 seams" and step 8's helpers) and DG-17's Design ("Left out"). DG-14 must be merged first: this item fills DG-14's `interactionProps` slot, its overlay slot and its `// DG-18 import slot`s, and uses `focusCanvasElement` and `WORKSPACE_ID`. It runs in parallel with DG-15, DG-16 and DG-17 (the report's parallel-safety plan); its shared files are `canvas-pane.tsx`, `top-bar.tsx`, `app.tsx` and the two edge files, and in the first two it edits only its own slot lines. **`depends_on` gains DG-14** (the original listed DG-13 only).

Every code block below is copied from branch `diagram/harden3-w3-dg18` (commit e09bd10a: DG-14's code de5a482d plus this item). `git diff de5a482d diagram/harden3-w3-dg18 -- apps/diagram` is exactly steps 1–7 and step 9. It typechecked, linted, passed Prettier and the audit on its own; step 8's checks were driven on the merged DG-14…18 tree. **Type the files in exactly as given** (or cherry-pick the branch's commits after `de5a482d` onto `diagram/integrate` once DG-14 is merged, then run every Check). Do not redesign.

## Finding

- **ui `HoverCard` cannot be driven by the canvas** (findings §1). `HoverCard`/`HoverCardTrigger`/`HoverCardContent` (`packages/ui/src/components/hover-card/hover-card.tsx:5–8`) open only from their own trigger's pointer and focus, have no anchor part and no portal. The card must open from React Flow's `onNodeMouseEnter` and from a key on a focused node, so the card is a ui `Popover` (`popover.tsx:5` `Popover`, L7 `PopoverAnchor` — Radix's anchor, which takes a `virtualRef` — and L9 `PopoverContent`, portaled at L14).
- **Node hover is a mouse event** (findings §2): React Flow's `onNodeMouseEnter`/`onNodeMouseLeave` are `mouseenter`/`mouseleave`; a `pointerleave` on the card fires before the node's `mouseenter`, so the card listens to mouse events too (app fix, no gap).
- **A trigger-less popover returns focus to `<body>`** (findings §3): with no Radix trigger, `onCloseAutoFocus` has nothing to go back to; the card sends a keyboard-opened card's focus back to its node through DG-14's `focusCanvasElement`.
- **One accessible description for every node** (findings §4): CanvasShell spreads the caller's `ariaLabelConfig` over its own defaults (`DEFAULT_ARIA_LABEL_CONFIG`, `packages/flow/src/canvas-shell/canvas-shell.tsx:86`, merged at L152), so a key such as `node.a11yDescription.default` can be replaced, not extended, so the new sentence repeats DG-14's delete hint.
- **No dimmed state** (findings §5): flow's nodes and `FlowEdgePath` have no dimmed or highlighted prop. The walk-through writes `data-dimmed` onto node wrappers (`domAttributes`), edge paths and label clusters, and one class on CanvasShell's root (its `className`, L71, lands on `data-slot="canvas-shell"` at L148) sets their opacity.
- **`--flow-edge-strong` already means `access`** (findings §6; `KIND_STROKE`, `edges/edge-style.ts:65`), so the lit flow is drawn wider, not in another colour: `FLOW_EDGE_DEFAULTS.strokeWidth + FLOW_EDGE_DEFAULTS.selectedWidthIncrease` (1.5 + 1.5 px; `packages/flow/src/flow-edge-path/flow-edge-defaults.ts:31–35`, exported through `flow-edge-path/index.ts` and `packages/flow/src/index.ts:18`).
- **Panels overlap** (findings §7): two React Flow `Panel`s at one position stack on top of each other (`@xyflow/react/dist/style.css:291–295`); the step player takes `bottom-center`, the presentation exit `top-center`, clear of the title block (`top-left`), minimap (`top-right`), legend (`bottom-left`) and zoom controls (`bottom-right`).
- **No "collapse all"** (findings §8): flow's `collapseGroup`, `expandGroup` and `toggleGroupCollapsed` (`use-flow-groups/index.ts:5–7`, re-exported at `packages/flow/src/index.ts:30`) fold one group. Folding all is a fold per zone, innermost first.
- **Numbered flows.** Two D13 examples carry `step:` — ClickHouse Cloud (5) and Analytics Cloud gateway (5); the seed (Lakehouse on AWS) and Analytics Server on-prem have none, so they show no step player.

## Design (binding)

- **The card is a ui `Popover` with a virtual anchor** (the node's live box, `updatePositionStrategy="always"` so it follows pan and zoom), opened after 500 ms of hover (`CARD_OPEN_DELAY_MS`) or at once by `?` on a focused node, closed 150 ms after the pointer leaves node and card (`CARD_CLOSE_DELAY_MS`) or by Escape. — `HoverCard` cannot be opened by the canvas (findings §1); the delay keeps a pointer crossing the canvas from opening cards.
- **A pointer card never takes focus; a keyboard card does**, and Escape hands focus back to its node (`focusCanvasElement`) unless the person already moved it. — Findings §3; focus never lands on `<body>`.
- **The card shows** the kind (eyebrow), title, subtitle, description, badges, the provider mark and an "Open" link for `href` (`target="_blank" rel="noopener noreferrer"`, only for an absolute `http(s)` URL). **Zones and notes have no card.** — The text may come from a shared link (DG-16), so `href` is untrusted; a zone already shows its header, a note its whole text.
- **Never during a drag**: a hover with a button held opens nothing, and a node or selection drag start closes the card. — Original acceptance.
- **Zone folds from the canvas**: double-click on a zone header (not on its buttons) toggles the zone; "Collapse all zones" folds every open zone innermost first, "Expand all zones" opens outermost first. — Open question 5 (recommendation: innermost first, so expanding one zone later opens one level at a time).
- **The walk-through** lists every `step:` number in order (`walkSteps`); the current step's flows are drawn wider and every other flow, label cluster and non-zone node is dimmed (`data-dimmed`, `opacity-25`); zones are never dimmed. The caption names the step's flows ("Label: From → To") and a polite live region announces it. — Plan D9; width because `--flow-edge-strong` means access (findings §6).
- **Keys**: in the player, ←/→ and Page Up/Page Down step; while presenting they step from anywhere but a node, an edge or a field (a node keeps its arrow-key move). Previous/Next use `aria-disabled`, not `disabled`, at the ends. — A presentation clicker sends Page Up/Page Down; a disabled button would drop the focus it holds.
- **View-only**: the card, the step and the zone folds are never written to the text, never persisted, and forgotten on reload; nothing under `interaction/` calls an edit action. The walk persists across entering and leaving presentation; a step the text no longer has ends it. — Plan D9; open question 6 (recommendation: the walk persists).
- **Presentation mode is a hash part**: `#present`, or `#doc=…&present` beside a DG-16 share link; the view is the canvas alone at full viewport (no top bar, sidebar, editor, issues or inspector), with the title block, legend, minimap, zoom controls, step player and an "Exit presentation" button. Escape, the button or Back leaves; focus returns to "Present" (wide bar) or the workspace (compact bar). — Open question 4 (recommendation: Present only adds `present`; a presentation link is Copy share link, then Present).
- **The export contract with DG-17**: every overlay is portaled (the card) or marked `data-diagram-export="exclude"` (player, exit button), and dimming is only `data-dimmed`, which DG-17 resets, so an export during a walk-through is the resting picture. — Open question 8; the two items stay independent.
- **Reduced motion**: dimming has no transition; the card's open animation follows the token layer's reduced-motion rules (`packages/tokens/src/themes.css:3234–3257`). — Original acceptance.
- **Top bar (DG-14 slots)**: the wide bar shows three icon buttons (Collapse all zones, Expand all zones, Present), disabled without zones or without a drawn diagram; the compact bar has the same three items in "Diagram options". — Open question 7 (the wide bar needs 1,440 px, so 1280×720 is compact).
- **DG-12's rules**: every node or edge writer is an updater plus `keepSelection` (folds, dimming); the presentation fit is the existing first-layout fit of a fresh canvas mount (no new `fitView`); `deleteKeyCode` untouched. **No node component changes**: the original's `data-hover` on `nodes/*.tsx` is not needed (React Flow's node events).

## Steps

### 1. `src/interaction/interaction-store.ts`, `src/interaction/steps.ts` and `src/interaction/presentation-mode.ts` (new)

```ts
/**
 * DG-18 — the interactive layer's view state: the details card and the step walk-through.
 * View-only (plan D9): nothing here is ever written to the text, and a reload forgets it.
 *
 * The top bar's "Collapse all" / "Expand all" sit outside the canvas's `ReactFlowProvider`,
 * so the canvas hook registers those two handlers here and the buttons call them (the same
 * seam as DG-15's `layoutBridge`).
 */
import { useSyncExternalStore } from "react";
import { createStore } from "../state/create-store";

/** Who opened the card: a pointer card closes when the pointer leaves, a keyboard one on Esc. */
export type CardOpener = "pointer" | "keyboard";

export interface InteractionState {
  /** The node whose details card is open. */
  card: { id: string; by: CardOpener } | null;
  /** The step being walked through (a flow's `step:` number), or `null`. */
  step: number | null;
}

/** Hover this long before the card opens: a pointer crossing the canvas opens nothing. */
export const CARD_OPEN_DELAY_MS = 500;
/** Grace period to move the pointer from the node onto the card. */
export const CARD_CLOSE_DELAY_MS = 150;

const store = createStore<InteractionState>({ card: null, step: null });
let timer: ReturnType<typeof setTimeout> | undefined;

function later(ms: number, run: () => void): void {
  clearTimeout(timer);
  timer = setTimeout(run, ms);
}

export interface ZoneHandlers {
  collapseAll: () => void;
  expandAll: () => void;
}

let zoneHandlers: ZoneHandlers | null = null;

export const interactionActions = {
  /** The pointer entered a node: open its card after the delay. */
  hoverNode(id: string): void {
    later(CARD_OPEN_DELAY_MS, () => store.set({ card: { id, by: "pointer" } }));
  },
  /** The pointer left a node or the card: close a pointer card after the grace period. */
  leave(): void {
    later(CARD_CLOSE_DELAY_MS, () =>
      store.set((state) => (state.card?.by === "pointer" ? { card: null } : {})),
    );
  },
  /** The pointer is on the card: keep it open. */
  keepCard(): void {
    clearTimeout(timer);
  },
  openCard(id: string, by: CardOpener): void {
    clearTimeout(timer);
    store.set({ card: { id, by } });
  },
  closeCard(): void {
    clearTimeout(timer);
    if (store.get().card !== null) store.set({ card: null });
  },
  setStep(step: number | null): void {
    if (store.get().step !== step) store.set({ step });
  },
  /** The canvas hook's registration; the returned function unregisters. */
  registerZones(next: ZoneHandlers): () => void {
    zoneHandlers = next;
    return () => {
      if (zoneHandlers === next) zoneHandlers = null;
    };
  },
  collapseAll(): void {
    zoneHandlers?.collapseAll();
  },
  expandAll(): void {
    zoneHandlers?.expandAll();
  },
};

/** Read one slice of the interaction state. The selector must return a stable value. */
export function useInteraction<T>(select: (state: InteractionState) => T): T {
  return useSyncExternalStore(store.subscribe, () => select(store.get()));
}
```

```ts
/**
 * DG-18 — the numbered flows (`step:` on a flow, plan D12) as a walk-through: one entry per
 * step number, in order, each naming its flows. Pure; the step player and the canvas hook
 * read it.
 */
import type { Edge, Node } from "@elabs-ai/components-flow";
import type { DataFlowEdgeData } from "../edges/data-flow-edge-data";

export interface WalkFlow {
  /** The flow's edge id. */
  id: string;
  label?: string;
  /** Titles of the two ends, in the arrow's direction. */
  from: string;
  to: string;
}

export interface WalkStep {
  step: number;
  flows: WalkFlow[];
}

function flowData(edge: Edge): DataFlowEdgeData {
  return (edge.data ?? {}) as DataFlowEdgeData;
}

/** Every step number the graph's flows carry, ascending, with the flows of each. */
export function walkSteps(graph: { nodes: readonly Node[]; edges: readonly Edge[] }): WalkStep[] {
  const titles = new Map(
    graph.nodes.map((node) => [
      node.id,
      typeof node.data.title === "string" ? node.data.title : node.id,
    ]),
  );
  const byStep = new Map<number, WalkFlow[]>();
  for (const edge of graph.edges) {
    const data = flowData(edge);
    if (data.step === undefined) continue;
    const source = titles.get(edge.source) ?? edge.source;
    const target = titles.get(edge.target) ?? edge.target;
    // `a <- b` keeps the written order and only flips the arrowhead (DataFlowEdgeData).
    const back = data.direction === "back";
    const flow: WalkFlow = {
      id: edge.id,
      label: data.label,
      from: back ? target : source,
      to: back ? source : target,
    };
    byStep.set(data.step, [...(byStep.get(data.step) ?? []), flow]);
  }
  return [...byStep.entries()].sort(([a], [b]) => a - b).map(([step, flows]) => ({ step, flows }));
}

/**
 * The nodes the current step lights: both ends of every rendered flow with that step,
 * a collapsed zone's proxy flows included (flow's `collapseGroup` copies `data`).
 */
export function litNodeIds(edges: readonly Edge[], step: number): Set<string> {
  const lit = new Set<string>();
  for (const edge of edges) {
    if (edge.hidden || flowData(edge).step !== step) continue;
    lit.add(edge.source);
    lit.add(edge.target);
  }
  return lit;
}
```

```ts
/**
 * DG-18 — presentation mode lives in the URL: `#present`, or `#doc=…&present` beside a DG-16
 * share link, so a link opens straight into it and Back leaves it. The hash is read as
 * `&`-separated parts; `key=value` parts (DG-16 `doc`) are kept, a dev route (`#icons`) is not.
 */

export const PRESENT_PARAM = "present";

function parts(hash: string): string[] {
  const body = hash.replace(/^#/, "");
  return body ? body.split("&") : [];
}

const isPresentPart = (part: string) =>
  part === PRESENT_PARAM || part.startsWith(`${PRESENT_PARAM}=`);

export function isPresenting(hash: string): boolean {
  return parts(hash).some(isPresentPart);
}

/** The hash that presents the current document. */
export function presentingHash(hash: string): string {
  const kept = parts(hash).filter((part) => part.includes("=") && !isPresentPart(part));
  return [...kept, PRESENT_PARAM].join("&");
}

/** The hash back in the editor. */
export function editingHash(hash: string): string {
  return parts(hash)
    .filter((part) => !isPresentPart(part))
    .join("&");
}

let returnToPresent = false;

export function enterPresentation(): void {
  window.location.hash = presentingHash(window.location.hash);
}

export function exitPresentation(): void {
  window.location.hash = editingHash(window.location.hash);
}

/** Presentation mode is showing: however it ends, focus returns to the Present button. */
export function markPresented(): void {
  returnToPresent = true;
}

/** `true` once after presentation mode ended. */
export function takePresentReturn(): boolean {
  const pending = returnToPresent;
  returnToPresent = false;
  return pending;
}
```

**Check:** `pnpm --filter @elabs-ai/diagram typecheck:local 2>&1 | grep -c "error TS"` → `0`.

### 2. `src/edges/data-flow-edge.tsx` and `src/edges/edge-label-cluster.tsx` — lit and dimmed

```diff
diff --git a/apps/diagram/src/edges/data-flow-edge.tsx b/apps/diagram/src/edges/data-flow-edge.tsx
--- a/apps/diagram/src/edges/data-flow-edge.tsx
+++ b/apps/diagram/src/edges/data-flow-edge.tsx
@@ -1,5 +1,10 @@
 import { useSyncExternalStore, type CSSProperties } from "react";
-import { FlowEdgePath, getSmoothStepPath, type EdgeProps } from "@elabs-ai/components-flow";
+import {
+  FLOW_EDGE_DEFAULTS,
+  FlowEdgePath,
+  getSmoothStepPath,
+  type EdgeProps,
+} from "@elabs-ai/components-flow";
 import { useReducedMotion } from "@elabs-ai/components-tokens";
 // P4: library gap — `useInternalNode` is not re-exported by `@elabs-ai/components-flow`
 // (its own `FlowFloatingEdge` imports it from the engine); see DG-07-edge-primitives.md.
@@ -9,6 +14,7 @@ import { EdgeLabelCluster } from "./edge-label-cluster";
 import { KIND_STROKE, resolveDash, resolveLineStyle } from "./edge-style";
 import { fitRoute, polylineMidpoint, roundedOrthogonalPath, type EndBox } from "./route-path";
 import { isZoneNode, resolveEdgeEnds } from "./zone-endpoint";
+import { useInteraction } from "../interaction/interaction-store"; // DG-18
 
 /** Corner radius of the orthogonal path, in flow px. */
 const CORNER_RADIUS = 8;
@@ -102,6 +108,11 @@ export function DataFlowEdge(props: EdgeProps<DataFlowEdgeType>) {
   const kind = data.kind ?? "data";
   const direction = data.direction ?? "forward";
   const reducedMotion = useFlowMotionReduced();
+  // DG-18: the step walk-through draws the current step's flows wider (width, not colour:
+  // `--flow-edge-strong` already means `access`) and dims every other flow.
+  const walkStep = useInteraction((s) => s.step);
+  const lit = walkStep !== null && data.step === walkStep;
+  const dimmed = walkStep !== null && !lit;
   const sourceNode = useInternalNode(source);
   const targetNode = useInternalNode(target);
   // The separate zones a lifted route stops at (`route.via`); `""` matches no node.
@@ -176,6 +187,11 @@ export function DataFlowEdge(props: EdgeProps<DataFlowEdgeType>) {
         path={path}
         selected={selected}
         stroke={KIND_STROKE[kind]}
+        strokeWidth={
+          lit
+            ? FLOW_EDGE_DEFAULTS.strokeWidth + FLOW_EDGE_DEFAULTS.selectedWidthIncrease
+            : undefined
+        }
         strokeDasharray={resolveDash(lineStyle, wantsMotion)}
         markerStart={markerStart}
         markerEnd={markerEnd}
@@ -185,9 +201,17 @@ export function DataFlowEdge(props: EdgeProps<DataFlowEdgeType>) {
         data-direction={direction}
         data-routed={routed ? "elk" : "step"}
         data-motion={wantsMotion ? (marching ? "marching" : "reduced") : undefined}
+        data-dimmed={dimmed || undefined}
         style={motionStyle || style ? { ...motionStyle, ...style } : undefined}
       />
-      <EdgeLabelCluster x={labelX} y={labelY} data={data} kind={kind} selected={selected} />
+      <EdgeLabelCluster
+        x={labelX}
+        y={labelY}
+        data={data}
+        kind={kind}
+        selected={selected}
+        dimmed={dimmed}
+      />
     </>
   );
 }
```

```diff
diff --git a/apps/diagram/src/edges/edge-label-cluster.tsx b/apps/diagram/src/edges/edge-label-cluster.tsx
--- a/apps/diagram/src/edges/edge-label-cluster.tsx
+++ b/apps/diagram/src/edges/edge-label-cluster.tsx
@@ -15,6 +15,8 @@ export interface EdgeLabelClusterProps {
   kind: FlowKind;
   /** The parent edge's `selected` — the label frame takes the same `--ring` cue. */
   selected?: boolean;
+  /** DG-18: another step is being walked through — dimmed with the edge. */
+  dimmed?: boolean;
 }
 
 /**
@@ -32,7 +34,7 @@ export interface EdgeLabelClusterProps {
  * accessible name (`edgeAriaLabel`, on the focusable `g.react-flow__edge`), so a screen
  * reader hears it once, on the edge, instead of as loose text beside it.
  */
-export function EdgeLabelCluster({ x, y, data, kind, selected }: EdgeLabelClusterProps) {
+export function EdgeLabelCluster({ x, y, data, kind, selected, dimmed }: EdgeLabelClusterProps) {
   const KindGlyph = KIND_GLYPH[kind];
   const SecureGlyph = data.secure && data.secure !== "none" ? SECURE_GLYPH[data.secure] : undefined;
   const hasHead = data.step !== undefined || Boolean(data.label) || Boolean(KindGlyph);
@@ -46,6 +48,7 @@ export function EdgeLabelCluster({ x, y, data, kind, selected }: EdgeLabelCluste
       aria-hidden="true"
       data-slot="edge-label-cluster"
       data-kind={kind}
+      data-dimmed={dimmed || undefined}
       className="nodrag nopan pointer-events-auto"
       // B1: the `EdgeLabelRenderer` portal sits BELOW the nodes layer, and React Flow
       // elevates an edge between two child nodes to z 1 — nothing lifts its label with it,
```

**Check:** typecheck → `0`; `grep -c "data-dimmed" apps/diagram/src/edges/data-flow-edge.tsx apps/diagram/src/edges/edge-label-cluster.tsx` → `1` each. With no walk-through the canvas is unchanged (every flow path `1.5px`, no `[data-dimmed]`).

### 3. `src/interaction/details-card.tsx` (new)

```tsx
import { useId, useRef } from "react";
import type { Node } from "@elabs-ai/components-flow";
import {
  Badge,
  Button,
  Heading,
  Popover,
  PopoverAnchor,
  PopoverContent,
  Text,
} from "@elabs-ai/components-ui";
import { ExternalLink } from "lucide-react";
import { ArchMark } from "../nodes/arch-mark";
import {
  ARCH_KIND_DEFAULT_ICON,
  ARCH_KIND_LABEL,
  ARCH_NODE_TYPE,
  type ArchMarkedKind,
  type ArchNodeData,
} from "../nodes/arch-node-data";
import { focusCanvasElement } from "../panes/focus-canvas";
import { interactionActions, useInteraction, type InteractionState } from "./interaction-store";

/** The card's strings, in one place (`conventions/i18n-strings`). */
const CARD_LABELS = {
  open: "Open",
  newTab: "(opens in a new tab)",
} as const;

/** Every kind but `note` (a note shows its whole text on the canvas). */
const MARKED_KINDS = Object.keys(ARCH_KIND_LABEL) as ArchMarkedKind[];

/** The node's kind when it is one the card describes; zones and notes have no card. */
export function detailKind(node: Node): ArchMarkedKind | undefined {
  return MARKED_KINDS.find((kind) => ARCH_NODE_TYPE[kind] === node.type);
}

/** `href` only when it is an absolute http(s) URL: the text is untrusted (a shared link). */
function safeHref(href: unknown): string | undefined {
  if (typeof href !== "string") return undefined;
  try {
    const url = new URL(href);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : undefined;
  } catch {
    return undefined;
  }
}

function nodeRect(id: string | undefined): DOMRect {
  const element =
    id === undefined
      ? null
      : document.querySelector(`.react-flow__node[data-id="${CSS.escape(id)}"]`);
  return element?.getBoundingClientRect() ?? new DOMRect();
}

export interface DetailsCardProps {
  /** The canvas's nodes (DiagramCanvas's state). */
  nodes: readonly Node[];
}

/**
 * DG-18 — a node's details (plan D9: `description`, `href`, badges) beside the node.
 * A ui `Popover`, not `HoverCard`: HoverCard opens on its trigger's pointer and focus only
 * and has no anchor part, and the card must open from the canvas's own hover (React Flow
 * `onNodeMouseEnter`) and from `?` on a focused node. The anchor is virtual — the node's
 * live box — and `updatePositionStrategy="always"` keeps the card on the node while the
 * canvas pans or zooms. Portaled out of the canvas, so the export never contains it.
 * P4: library gap — ui `HoverCard` has no anchor part and no portal; flow has no node details
 * card. docs/findings/DG-18-interactive-layer.md §1.
 */
export function DetailsCard({ nodes }: DetailsCardProps) {
  const card = useInteraction((s) => s.card);
  const titleId = useId();
  // The card being closed: `onCloseAutoFocus` runs after the store already says `null`.
  const shown = useRef<InteractionState["card"]>(null);
  if (card) shown.current = card;
  const anchor = useRef({ getBoundingClientRect: () => nodeRect(shown.current?.id) });
  const content = useRef<HTMLDivElement>(null);

  const node = card ? nodes.find((n) => n.id === card.id && !n.hidden) : undefined;
  const kind = node ? detailKind(node) : undefined;
  const data = node?.data as ArchNodeData | undefined;
  const href = safeHref(data?.href);

  return (
    <Popover
      open={Boolean(node && kind)}
      onOpenChange={(open) => {
        if (!open) interactionActions.closeCard();
      }}
    >
      <PopoverAnchor virtualRef={anchor} />
      {node && kind && data ? (
        <PopoverContent
          ref={content}
          side="right"
          align="start"
          collisionPadding={8}
          updatePositionStrategy="always"
          aria-labelledby={titleId}
          data-slot="details-card"
          data-diagram-export="exclude"
          className="flex flex-col gap-2"
          // Mouse events, not pointer events: React Flow's `onNodeMouseLeave` is a mouse event,
          // and a pointer event fires before it — the card would keep itself open, then close.
          onMouseEnter={interactionActions.keepCard}
          onMouseLeave={interactionActions.leave}
          // A pointer card must not take focus from the canvas; a keyboard card does, so Tab
          // reaches its link and Esc closes it.
          onOpenAutoFocus={(event) => {
            if (card?.by !== "keyboard") event.preventDefault();
          }}
          // P4: library gap — no Radix trigger, so Radix would return focus to whatever held
          // it before (or `<body>`). A keyboard card hands focus back to its node, unless the
          // person already moved it elsewhere (Tab out of the card).
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const closed = shown.current;
            const active = document.activeElement;
            const lost =
              active === null || active === document.body || content.current?.contains(active);
            if (closed?.by === "keyboard" && lost) focusCanvasElement(closed.id);
          }}
        >
          <div className="flex items-start gap-3">
            <ArchMark icon={data.icon ?? ARCH_KIND_DEFAULT_ICON[kind]} size={24} />
            <div className="flex min-w-0 flex-col">
              <Text variant="eyebrow" tone="muted" as="span">
                {ARCH_KIND_LABEL[kind]}
              </Text>
              <Heading level={2} size="subtitle" id={titleId} className="break-words">
                {data.title}
              </Heading>
              {data.subtitle ? (
                <Text variant="meta" tone="muted" as="span">
                  {data.subtitle}
                </Text>
              ) : null}
            </div>
          </div>
          {data.description ? <Text className="break-words">{data.description}</Text> : null}
          {data.badges?.length ? (
            <div className="flex flex-wrap gap-1">
              {data.badges.map((badge) => (
                <Badge key={badge} variant="outline">
                  {badge}
                </Badge>
              ))}
            </div>
          ) : null}
          {href ? (
            <Button asChild variant="link" size="sm" className="self-start px-0">
              <a href={href} target="_blank" rel="noopener noreferrer">
                <ExternalLink aria-hidden="true" />
                {CARD_LABELS.open}
                <span className="sr-only">{CARD_LABELS.newTab}</span>
              </a>
            </Button>
          ) : null}
        </PopoverContent>
      ) : null}
    </Popover>
  );
}
```

**Check:** typecheck → `0`.

### 4. `src/interaction/step-player.tsx` and `src/interaction/canvas-overlays.tsx` (new)

```tsx
import { Fragment, useEffect, useMemo, useRef } from "react";
import { Panel } from "@elabs-ai/components-flow";
import { Button, IconButton, Text, cn } from "@elabs-ai/components-ui";
import { ChevronLeft, ChevronRight, ListOrdered, X } from "lucide-react";
import { useHash } from "../routes/use-hash";
import { useDiagram } from "../state/diagram-store";
import { interactionActions, useInteraction } from "./interaction-store";
import { isPresenting } from "./presentation-mode";
import { walkSteps, type WalkStep } from "./steps";

/** The player's strings, in one place (`conventions/i18n-strings`). */
const STEP_LABELS = {
  region: "Step-through",
  start: (count: number) => `Walk through ${count} ${count === 1 ? "step" : "steps"}`,
  previous: "Previous step",
  next: "Next step",
  end: "End walk-through",
  position: (index: number, count: number) => `Step ${index} of ${count}`,
  to: "to",
} as const;

/** The floating-surface look of the canvas chrome (`TitleBlock`, `DiagramLegend`). */
const SURFACE = "rounded-lg bg-surface-elevated/90 text-meta shadow-ring-sm backdrop-blur";

/** Keys that step: arrows, and Page Up / Page Down (what a presentation clicker sends). */
function keyDelta(key: string): 1 | -1 | 0 {
  if (key === "ArrowRight" || key === "PageDown") return 1;
  if (key === "ArrowLeft" || key === "PageUp") return -1;
  return 0;
}

/** Keys typed into these stay theirs (a node moved by arrow keys, a field). */
const KEEP_KEYS =
  ".react-flow__node, .react-flow__edge, input, textarea, select, [contenteditable]";

function StepCaption({ step }: { step: WalkStep }) {
  return (
    <>
      {step.flows.map((flow, index) => (
        <Fragment key={flow.id}>
          {index > 0 ? "; " : null}
          {flow.label ? `${flow.label}: ` : null}
          {flow.from} <span aria-hidden="true">→</span>
          <span className="sr-only">{STEP_LABELS.to}</span> {flow.to}
        </Fragment>
      ))}
    </>
  );
}

/**
 * DG-18 — steps through the numbered flows (`step:`, plan D9). The current step's flows
 * are drawn wider, every other flow and node dimmed (`DataFlowEdge`, `useCanvasInteraction`),
 * and the caption names the step's flows in a polite live region. View-only: the step is
 * never written to the text. Arrow keys step while focus is in the player; in presentation
 * mode they (and Page Up / Page Down) step from anywhere but a node, an edge or a field.
 */
export function StepPlayer() {
  const graph = useDiagram((s) => s.drawn.graph);
  const steps = useMemo(() => (graph ? walkSteps(graph) : []), [graph]);
  const step = useInteraction((s) => s.step);
  const presenting = isPresenting(useHash());
  const index = step === null ? -1 : steps.findIndex((entry) => entry.step === step);
  const current = index === -1 ? undefined : steps[index];
  const startRef = useRef<HTMLButtonElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  // The control that takes focus after the player swaps its controls (start ↔ walking).
  const focusNext = useRef<"start" | "next" | null>(null);

  // A step the text no longer has (an edit, another document) ends the walk.
  useEffect(() => {
    if (step !== null && index === -1) interactionActions.setStep(null);
  }, [step, index]);

  useEffect(() => {
    const target = focusNext.current === "start" ? startRef : nextRef;
    if (focusNext.current !== null) target.current?.focus();
    focusNext.current = null;
  }, [current]);

  const move = (delta: 1 | -1) => {
    const to = index === -1 ? (delta === 1 ? 0 : -1) : index + delta;
    const next = steps[to];
    if (next) interactionActions.setStep(next.step);
  };

  const end = () => {
    focusNext.current = "start";
    interactionActions.setStep(null);
  };

  // Presentation mode: step from anywhere. The player's own `onKeyDown` runs first (React's
  // root listener) and marks the event handled, so one key press never steps twice.
  const moveRef = useRef(move);
  moveRef.current = move;
  useEffect(() => {
    if (!presenting) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const delta = keyDelta(event.key);
      const target = event.target instanceof Element ? event.target : null;
      if (delta === 0 || event.defaultPrevented || target?.closest(KEEP_KEYS)) return;
      event.preventDefault();
      moveRef.current(delta);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [presenting]);

  if (steps.length === 0) return null;
  const first = index === 0;
  const last = index === steps.length - 1;

  return (
    <Panel
      position="bottom-center"
      role="group"
      aria-label={STEP_LABELS.region}
      data-slot="step-player"
      data-diagram-export="exclude"
      onKeyDown={(event) => {
        const delta = keyDelta(event.key);
        if (delta === 0) return;
        event.preventDefault();
        move(delta);
      }}
    >
      <div
        className={cn("flex max-w-[min(36rem,calc(100vw-2rem))] items-center gap-1 p-1", SURFACE)}
      >
        {current ? (
          <>
            {/* `aria-disabled`, not `disabled`: a disabled button drops the focus it holds. */}
            <IconButton
              label={STEP_LABELS.previous}
              icon={<ChevronLeft />}
              variant="ghost"
              size="icon-sm"
              aria-disabled={first}
              className="aria-disabled:opacity-50"
              onClick={() => move(-1)}
            />
            <div className="flex min-w-0 flex-col px-1">
              <Text variant="meta" as="span" className="font-medium tabular-nums">
                {STEP_LABELS.position(index + 1, steps.length)}
              </Text>
              <Text variant="meta" tone="muted" as="span" className="line-clamp-2 break-words">
                <StepCaption step={current} />
              </Text>
            </div>
            <IconButton
              ref={nextRef}
              label={STEP_LABELS.next}
              icon={<ChevronRight />}
              variant="ghost"
              size="icon-sm"
              aria-disabled={last}
              className="aria-disabled:opacity-50"
              onClick={() => move(1)}
            />
            <IconButton
              label={STEP_LABELS.end}
              icon={<X />}
              variant="ghost"
              size="icon-sm"
              onClick={end}
            />
          </>
        ) : (
          <Button
            ref={startRef}
            variant="ghost"
            size="sm"
            onClick={() => {
              focusNext.current = "next";
              move(1);
            }}
          >
            <ListOrdered aria-hidden="true" />
            {STEP_LABELS.start(steps.length)}
          </Button>
        )}
        {/* Always mounted, so the first step is announced too. */}
        <span className="sr-only" aria-live="polite">
          {current ? (
            <>
              {STEP_LABELS.position(index + 1, steps.length)}: <StepCaption step={current} />
            </>
          ) : null}
        </span>
      </div>
    </Panel>
  );
}
```

```tsx
import type { Node } from "@elabs-ai/components-flow";
import { Panel } from "@elabs-ai/components-flow";
import { Button } from "@elabs-ai/components-ui";
import { Minimize2 } from "lucide-react";
import { useHash } from "../routes/use-hash";
import { DetailsCard } from "./details-card";
import { exitPresentation, isPresenting } from "./presentation-mode";
import { StepPlayer } from "./step-player";

/** The overlays' strings, in one place (`conventions/i18n-strings`). */
const OVERLAY_LABELS = {
  exit: "Exit presentation",
} as const;

export interface InteractionOverlaysProps {
  /** The canvas's nodes (DiagramCanvas's state), for the details card. */
  nodes: readonly Node[];
}

/**
 * DG-18 — everything the interactive layer draws over the canvas: the details card, the step
 * player (bottom-centre) and, while presenting, the way out (top-centre, clear of the title
 * block and the minimap). Each is marked `data-diagram-export="exclude"` or portaled, so a
 * DG-17 export never contains it.
 */
export function InteractionOverlays({ nodes }: InteractionOverlaysProps) {
  const presenting = isPresenting(useHash());
  return (
    <>
      <DetailsCard nodes={nodes} />
      <StepPlayer />
      {presenting ? (
        <Panel position="top-center" data-diagram-export="exclude">
          <Button variant="outline" size="sm" onClick={exitPresentation}>
            <Minimize2 aria-hidden="true" />
            {OVERLAY_LABELS.exit}
          </Button>
        </Panel>
      ) : null}
    </>
  );
}
```

**Check:** typecheck → `0`.

### 5. `src/interaction/use-canvas-interaction.ts` (new) and `src/panes/canvas-pane.tsx` (DG-14's slots)

```ts
/**
 * DG-18 — the canvas half of the interactive layer, as a slice of CanvasShell props
 * (DG-14 `canvas-props.ts`): the details card's hover and `?` key, double-click on a zone
 * header, the step walk-through's dimming, and the "Collapse all" / "Expand all" handlers
 * the top bar calls. View-only: nothing here writes the text.
 */
import { useEffect, useMemo, type Dispatch, type SetStateAction } from "react";
import {
  collapseGroup,
  expandGroup,
  toggleGroupCollapsed,
  useReactFlow,
  type Edge,
  type Node,
} from "@elabs-ai/components-flow";
import { isZoneNode } from "../nodes/zone-data";
import type { CanvasProps } from "../panes/canvas-props";
import { keepSelection } from "../state/pipeline";
import { detailKind } from "./details-card";
import { interactionActions, useInteraction } from "./interaction-store";
import { litNodeIds } from "./steps";

/** The attribute a dimmed node (wrapper div) or flow (path, label) carries. */
export const DIMMED = "data-dimmed";

/**
 * P4: library gap — flow has no dimmed or highlight state for nodes and edges
 * (docs/findings/DG-18-interactive-layer.md §5).
 * Everything the walk-through dims, at one opacity, with no transition (reduced motion needs
 * none). On CanvasShell's root, so it reaches the nodes, the edge paths and the edge labels.
 */
const DIM_CLASS = "[&_[data-dimmed]]:opacity-25";

/**
 * Words a keyboard user hears on every node: React Flow's one description for all nodes.
 * P4: library gap — CanvasShell's default sentence can only be replaced, not extended, so this
 * repeats it (docs/findings/DG-18-interactive-layer.md §4).
 */
const INTERACTION_LABELS = {
  nodeDescription:
    "Press Enter or Space to select this node. Press ? to show its details. Press Delete to remove it, Escape to cancel.",
} as const;

interface Graph {
  nodes: Node[];
  edges: Edge[];
}

function depth(node: Node, byId: ReadonlyMap<string, Node>): number {
  let levels = 0;
  for (let parent = node.parentId; parent; parent = byId.get(parent)?.parentId) levels += 1;
  return levels;
}

/**
 * P4: library gap — flow's group operations have no "all" form (findings §8).
 * Fold every visible open zone, innermost first: each outer zone then stores its inner
 * zones folded, so expanding one zone later opens one level at a time.
 */
export function collapseAllZones(graph: Graph): Graph {
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const open = graph.nodes
    .filter((node) => isZoneNode(node) && !node.hidden && !node.data.collapsed)
    .sort((a, b) => depth(b, byId) - depth(a, byId));
  return open.reduce((next, zone) => collapseGroup(next.nodes, next.edges, zone.id), graph);
}

/** Open every folded zone, outermost first, until none is left folded. */
export function expandAllZones(graph: Graph): Graph {
  let next = graph;
  const opened = new Set<string>();
  for (;;) {
    const zone = next.nodes.find(
      (node) => isZoneNode(node) && !node.hidden && node.data.collapsed && !opened.has(node.id),
    );
    if (!zone) return next;
    opened.add(zone.id);
    next = expandGroup(next.nodes, next.edges, zone.id);
  }
}

function isDimmed(node: Node): boolean {
  return (node.domAttributes as Record<string, unknown> | undefined)?.[DIMMED] !== undefined;
}

/** `node` with the dimmed attribute set or removed; the same object when it already agrees. */
function withDimmed(node: Node, dimmed: boolean): Node {
  if (isDimmed(node) === dimmed) return node;
  const { [DIMMED]: _dropped, ...rest } = (node.domAttributes ?? {}) as Record<string, unknown>;
  const domAttributes = (dimmed ? { ...rest, [DIMMED]: "true" } : rest) as Node["domAttributes"];
  return { ...node, domAttributes };
}

export interface CanvasInteractionOptions {
  nodes: readonly Node[];
  setNodes: Dispatch<SetStateAction<Node[]>>;
  setEdges: Dispatch<SetStateAction<Edge[]>>;
}

export function useCanvasInteraction({
  nodes,
  setNodes,
  setEdges,
}: CanvasInteractionOptions): CanvasProps {
  const { getNodes, getEdges, getNode } = useReactFlow();
  const step = useInteraction((s) => s.step);
  const cardId = useInteraction((s) => s.card?.id ?? null);

  // Zone folds go through flow's pure group operations on the live graph, like the header
  // toggle (`useFlowGroups`); DG-12: an updater plus `keepSelection`. With auto layout the
  // new fold re-lays the visible graph out and fits it (use-diagram-layout.ts, `folded`).
  useEffect(() => {
    const apply = (graph: Graph) => {
      setNodes((live) => keepSelection(graph.nodes, live));
      setEdges((live) => keepSelection(graph.edges, live));
    };
    return interactionActions.registerZones({
      collapseAll: () => apply(collapseAllZones({ nodes: getNodes(), edges: getEdges() })),
      expandAll: () => apply(expandAllZones({ nodes: getNodes(), edges: getEdges() })),
    });
  }, [getNodes, getEdges, setNodes, setEdges]);

  // The walk-through: every node but the current step's ends is dimmed; zones never are (they
  // frame the lit nodes). Re-run on every node change: a re-layout, a patch or a fold's
  // snapshot restore can bring back nodes without the attribute (or with a stale one).
  useEffect(() => {
    const lit = step === null ? null : litNodeIds(getEdges(), step);
    setNodes((live) => {
      const next = live.map((node) =>
        withDimmed(node, lit !== null && !isZoneNode(node) && !lit.has(node.id)),
      );
      return next.some((node, index) => node !== live[index]) ? keepSelection(next, live) : live;
    });
  }, [step, nodes, getEdges, setNodes]);

  // A card whose node was removed or folded away closes.
  useEffect(() => {
    if (cardId !== null && !nodes.some((node) => node.id === cardId && !node.hidden)) {
      interactionActions.closeCard();
    }
  }, [cardId, nodes]);

  return useMemo<CanvasProps>(
    () => ({
      className: DIM_CLASS,
      ariaLabelConfig: { "node.a11yDescription.default": INTERACTION_LABELS.nodeDescription },
      onNodeMouseEnter: (event, node) => {
        // A button held down: a drag or a selection box is under way, never a card.
        if (event.buttons !== 0 || !detailKind(node)) return;
        interactionActions.hoverNode(node.id);
      },
      onNodeMouseLeave: () => interactionActions.leave(),
      onNodeDragStart: () => interactionActions.closeCard(),
      onSelectionDragStart: () => interactionActions.closeCard(),
      onNodeDoubleClick: (event, node) => {
        const target = event.target as Element;
        const header = target.closest('[data-slot="arch-zone-header"]');
        // The header's own buttons (the collapse toggle) keep their click.
        if (!isZoneNode(node) || !header || target.closest("button")) return;
        const graph = toggleGroupCollapsed(getNodes(), getEdges(), node.id);
        setNodes((live) => keepSelection(graph.nodes, live));
        setEdges((live) => keepSelection(graph.edges, live));
      },
      onKeyDown: (event) => {
        if (event.key !== "?" || event.defaultPrevented) return;
        const target = event.target as HTMLElement;
        if (!target.classList.contains("react-flow__node")) return;
        const node = getNode(target.dataset.id ?? "");
        if (!node || !detailKind(node)) return;
        event.preventDefault();
        interactionActions.openCard(node.id, "keyboard");
      },
    }),
    [getNode, getNodes, getEdges, setNodes, setEdges],
  );
}
```

```diff
diff --git a/apps/diagram/src/panes/canvas-pane.tsx b/apps/diagram/src/panes/canvas-pane.tsx
--- a/apps/diagram/src/panes/canvas-pane.tsx
+++ b/apps/diagram/src/panes/canvas-pane.tsx
@@ -29,7 +29,8 @@ import { useCanvasDelete } from "./use-canvas-delete"; // DG-14
 
 // DG-15 import slot
 
-// DG-18 import slot
+import { InteractionOverlays } from "../interaction/canvas-overlays"; // DG-18
+import { useCanvasInteraction } from "../interaction/use-canvas-interaction"; // DG-18
 
 /** The pane's strings, in one place (`conventions/i18n-strings`). */
 const CANVAS_LABELS = {
@@ -163,7 +164,7 @@ function DiagramCanvas({ graph, spec, view, structure, stale }: DiagramCanvasPro
 
   const layoutProps = undefined; // DG-15 slot
 
-  const interactionProps = undefined; // DG-18 slot
+  const interactionProps = useCanvasInteraction({ nodes, setNodes, setEdges }); // DG-18
 
   const waveProps = useMemo(
     () => mergeCanvasProps(deleteProps, layoutProps, interactionProps),
@@ -290,7 +291,8 @@ function DiagramCanvas({ graph, spec, view, structure, stale }: DiagramCanvasPro
               docs/findings/DG-12-editor-integration.md. */}
           <ZoomControls />
 
-          {/* DG-18 slot: canvas overlays (hover card, step player) */}
+          {/* DG-18: details card, step player, presentation exit. */}
+          <InteractionOverlays nodes={nodes} />
         </CanvasShell>
       </div>
       {/* P4: library gap — CanvasShell has no `loading` prop; the state overlays the canvas.
```

**Check:** typecheck → `0`; `grep -c "DG-18 slot\|DG-18 import slot" apps/diagram/src/panes/canvas-pane.tsx` → `0`. In the browser the seed shows no step player; with the ClickHouse example loaded (step 8's load script) a "Walk through 5 steps" button sits bottom-centre, and hovering a node opens its card.

### 6. `src/interaction/interaction-controls.tsx` (new) and `src/shell/top-bar.tsx` (DG-14's slots)

```tsx
import { useEffect, useRef } from "react";
import { DropdownMenuItem, DropdownMenuSeparator, IconButton } from "@elabs-ai/components-ui";
import { ChevronsDownUp, ChevronsUpDown, Presentation } from "lucide-react";
import { isZoneNode } from "../nodes/zone-data";
import { WORKSPACE_ID } from "../shell/diagram-shell";
import { useDiagram } from "../state/diagram-store";
import { interactionActions } from "./interaction-store";
import { enterPresentation, takePresentReturn } from "./presentation-mode";

/** The controls' strings, in one place (`conventions/i18n-strings`). */
const CONTROL_LABELS = {
  collapseAll: "Collapse all zones",
  expandAll: "Expand all zones",
  present: "Present",
} as const;

/** Present needs a drawn diagram; the zone folds need a zone in it. */
function useAvailable() {
  const hasGraph = useDiagram((s) => Boolean(s.drawn.graph));
  const hasZones = useDiagram((s) => s.drawn.graph?.nodes.some(isZoneNode) ?? false);
  return { hasGraph, hasZones };
}

export interface InteractionControlsProps {
  /** The compact top bar: nothing shows here; the actions are in its options menu. */
  compact: boolean;
}

/**
 * DG-18 — the top bar's interactive-layer controls: fold or open every zone on the canvas
 * (view-only, never written to the text) and enter presentation mode. Always mounted: back
 * from presentation mode it puts focus where presenting started.
 */
export function InteractionControls({ compact }: InteractionControlsProps) {
  const { hasGraph, hasZones } = useAvailable();
  const presentRef = useRef<HTMLButtonElement>(null);

  // Back from presentation mode (Esc, its exit button or Back): focus on Present; in the
  // compact bar (Present was a menu item, and the menu is closed) on the workspace.
  useEffect(() => {
    if (!takePresentReturn()) return;
    if (presentRef.current) presentRef.current.focus();
    else document.getElementById(WORKSPACE_ID)?.focus();
  }, []);

  if (compact) return null;
  return (
    <>
      <IconButton
        label={CONTROL_LABELS.collapseAll}
        icon={<ChevronsDownUp />}
        variant="ghost"
        size="icon-sm"
        disabled={!hasZones}
        onClick={interactionActions.collapseAll}
      />
      <IconButton
        label={CONTROL_LABELS.expandAll}
        icon={<ChevronsUpDown />}
        variant="ghost"
        size="icon-sm"
        disabled={!hasZones}
        onClick={interactionActions.expandAll}
      />
      <IconButton
        ref={presentRef}
        label={CONTROL_LABELS.present}
        icon={<Presentation />}
        variant="ghost"
        size="icon-sm"
        disabled={!hasGraph}
        onClick={enterPresentation}
      />
    </>
  );
}

/** The compact top bar's entries, inside its options menu (top-bar.tsx). */
export function InteractionMenuItems() {
  const { hasGraph, hasZones } = useAvailable();
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuItem disabled={!hasZones} onSelect={interactionActions.collapseAll}>
        <ChevronsDownUp aria-hidden="true" />
        {CONTROL_LABELS.collapseAll}
      </DropdownMenuItem>
      <DropdownMenuItem disabled={!hasZones} onSelect={interactionActions.expandAll}>
        <ChevronsUpDown aria-hidden="true" />
        {CONTROL_LABELS.expandAll}
      </DropdownMenuItem>
      <DropdownMenuItem disabled={!hasGraph} onSelect={enterPresentation}>
        <Presentation aria-hidden="true" />
        {CONTROL_LABELS.present}
      </DropdownMenuItem>
    </>
  );
}
```

```diff
diff --git a/apps/diagram/src/shell/top-bar.tsx b/apps/diagram/src/shell/top-bar.tsx
--- a/apps/diagram/src/shell/top-bar.tsx
+++ b/apps/diagram/src/shell/top-bar.tsx
@@ -32,7 +32,7 @@ import { useEditorVisibility, type EditorVisibility } from "./editor-visibility"
 
 // DG-17 import slot
 
-// DG-18 import slot
+import { InteractionControls, InteractionMenuItems } from "../interaction/interaction-controls"; // DG-18
 
 /** The top bar's strings, in one place (`conventions/i18n-strings`). */
 const TOP_BAR_LABELS = {
@@ -189,7 +189,7 @@ export function TopBar() {
         </Button>
       )}
 
-      {/* DG-18 slot: collapse all, expand all, present */}
+      <InteractionControls compact={compact} />
 
       {compact ? null : (
         <IconButton
@@ -323,7 +323,7 @@ function DiagramOptionsMenu({
         {/* DG-17 replaces the disabled Export item below with its export submenu. */}
         <DropdownMenuItem disabled>{TOP_BAR_LABELS.export}</DropdownMenuItem>
 
-        {/* DG-18 menu slot: collapse all, expand all, present */}
+        <InteractionMenuItems />
 
         <DropdownMenuSeparator />
         <DropdownMenuLabel className="font-normal tabular-nums">
```

**Check:** typecheck → `0`; `grep -c "DG-18 slot\|DG-18 menu slot\|DG-18 import slot" apps/diagram/src/shell/top-bar.tsx` → `0`. At 1440×900 the bar shows "Collapse all zones", "Expand all zones" and "Present"; at 1280×720 "Diagram options" ends with the same three items.

### 7. `src/interaction/presentation-view.tsx` (new) and `src/app.tsx`

```tsx
import { useEffect } from "react";
import { CanvasPane } from "../panes/canvas-pane";
import { WORKSPACE_ID } from "../shell/diagram-shell";
import { exitPresentation, markPresented } from "./presentation-mode";

/** The view's strings, in one place (`conventions/i18n-strings`). */
const PRESENTATION_LABELS = {
  region: "Diagram presentation",
} as const;

/**
 * DG-18 — the canvas alone, full viewport: no sidebar, top bar, editor, issues or inspector.
 * A fresh canvas mount, so the diagram is laid out and fitted to the whole screen; the title
 * block and legend come with the canvas. Esc leaves (unless a card or menu takes it first:
 * Radix marks the event handled).
 */
export function PresentationView() {
  useEffect(() => {
    markPresented();
    document.getElementById(WORKSPACE_ID)?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) exitPresentation();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <main
      id={WORKSPACE_ID}
      tabIndex={-1}
      aria-label={PRESENTATION_LABELS.region}
      className="h-svh w-full bg-background focus-ring-inset"
    >
      <CanvasPane />
    </main>
  );
}
```

```diff
diff --git a/apps/diagram/src/app.tsx b/apps/diagram/src/app.tsx
--- a/apps/diagram/src/app.tsx
+++ b/apps/diagram/src/app.tsx
@@ -22,6 +22,8 @@ import { ZoneGalleryView } from "./galleries/zone-gallery-view"; // DG-06
 import { EdgeGalleryView } from "./galleries/edge-gallery-view"; // DG-07
 import { LegendGalleryView } from "./galleries/legend-gallery-view"; // DG-08
 import { SpecCheckView } from "./dev/spec-check-view"; // DG-09
+import { PresentationView } from "./interaction/presentation-view"; // DG-18
+import { isPresenting } from "./interaction/presentation-mode"; // DG-18
 
 /** The workspace's strings, in one place (`conventions/i18n-strings`). */
 const WORKSPACE_LABELS = {
@@ -178,6 +180,8 @@ export function App() {
   // title block demo, full viewport.
   if (hash === "#legend" || hash.startsWith("#legend/")) return <LegendGalleryView />;
   if (hash === "#spec-check") return <SpecCheckView />; // DG-09
+  // DG-18: "#present" or "#doc=…&present" → the canvas alone, full viewport.
+  if (isPresenting(hash)) return <PresentationView />;
   // Next item: add a gallery file under ./galleries and one branch here.
 
   return (
```

**Check:** typecheck → `0`; http://localhost:5180/#present shows the canvas alone with an "Exit presentation" button top-centre.

### 8. Browser checks — the recorded session

Dev server **restarted after the last file change** (DG-14 step 8); agent-browser at 1440×900 unless stated; a fresh `open` before each check. Most checks use the ClickHouse example (5 numbered steps, 14 nodes and zones). Load it with this script; `imp` finds the module instance the app itself uses, which a plain `import("/src/…")` misses once Vite has served a hot update (`?t=`; verified-apis.md → Browser checks):

```js
(async () => {
  const imp = (p) =>
    import(
      performance
        .getEntriesByType("resource")
        .map((e) => e.name)
        .find((n) => n.includes(p)) ?? p
    );
  const { diagramActions } = await imp("/src/state/diagram-store.ts");
  const clickhouse = (
    await import("/src/examples/clickhouse-cloud-stack.yaml?raw")
  ).default;
  diagramActions.loadText(clickhouse);
  await new Promise((resolve) => setTimeout(resolve, 2500));
  return document.querySelectorAll(".react-flow__node").length; // 14
})();
```

The walk-through's state, read after each key:

```js
(() => {
  const lit = [...document.querySelectorAll(".react-flow__edge")]
    .filter((e) => !e.querySelector("[data-dimmed]"))
    .map((e) => e.dataset.id);
  const path = document.querySelector(
    `.react-flow__edge[data-id="${lit[0]}"] path[data-direction]`,
  );
  return {
    position:
      document.querySelector('[data-slot="step-player"] [aria-live]')
        ?.textContent ?? null,
    lit,
    litWidth: path ? getComputedStyle(path).strokeWidth : null,
    dimmedNodes: document.querySelectorAll(".react-flow__node[data-dimmed]")
      .length,
    dimmedOpacity: (() => {
      const n = document.querySelector(".react-flow__node[data-dimmed]");
      return n ? getComputedStyle(n).opacity : null;
    })(),
    focus: document.activeElement.getAttribute("aria-label"),
  };
})();
```

- **18a — the walk-through** (run during hardening, merged tree). Load ClickHouse; before any step every flow is lit (`dimmedNodes: 0`, `litWidth: "1.5px"`). Focus "Walk through 5 steps", Enter → `{ position: "Step 1 of 5: Logical replication: Orders DB →to PostgreSQL CDC", lit: ["orders-db->cdc"], litWidth: "3px", dimmedNodes: 8, dimmedOpacity: "0.25", focus: "Next step" }` (the live region's text joins the hidden "to" to the arrow). PageDown → step 2, `lit: ["cdc->topics"]`, caption "Change events: PostgreSQL CDC → Kafka topics", focus still "Next step". The player is `data-slot="step-player"` with `data-diagram-export="exclude"` and `aria-label="Step-through"`. "End walk-through" → `dimmedNodes: 0`, every flow `1.5px`, focus on the "Walk through 5 steps" button with `:focus-visible`.
- **18b — the details card** (run during hardening, merged tree). Pointer onto `topics` (Kafka topics), wait 800 ms → a `[data-slot="details-card"]` headed "Kafka topics", `data-diagram-export="exclude"`, focus not in it; pointer off → gone within 600 ms. Focus the `topics` node, `?` → the card with focus inside and `aria-labelledby` set; Escape → card gone, focus on `topics` with `:focus-visible`. Pointer onto `topics`, press the button at once and drag, hold 900 ms → no card; release → DG-15's "Switch to manual layout?" prompt, Escape puts it back, focus on `topics`, still no card.
- **18c — zone folds** (run during hardening, merged tree). Install `__changed` (DG-14 step 8), then read `{ shown, collapsedZones }` (visible `.react-flow__node`s; `[aria-expanded="false"]` zone toggles). Idle `{ shown: 14, collapsedZones: 0 }`; "Collapse all zones" → `{ shown: 4, collapsedZones: 3 }`; "Expand all zones" → `{ shown: 14, collapsedZones: 0 }`. Double-click the AWS account header's title → `{ shown: 8, collapsedZones: 1 }`; again → back to 14. `__changed().length` stays `0` throughout.
- **18d — presentation mode** (run during hardening, merged tree). Focus "Present", Enter → `{ hash: "#present", header: false, editor: false, sidebar: false, canvas: true, nodes: 14, focus: "diagram-workspace" }`; the title block and legend are there, the buttons are the zone toggles, Legend, the zoom controls, "Walk through 5 steps" and "Exit presentation". PageDown (focus on the workspace) → "Step 1 of 5: …". Escape → `{ hash: "", header: true, editor: true, sidebar: true, focus: "Present" }`. At 1280×720 through "Diagram options" → "Present": the same view; Escape returns focus to `diagram-workspace`. DG-16's `shareUrl(text) + "&present"` (1,450 characters for ClickHouse) opened in a new tab → presentation mode straight away, 14 nodes, focus on the workspace, no console error.
- **18e — reduced motion** (run during hardening, merged tree; `agent-browser set media light reduced-motion`): the card's open animation lasts `1e-05s`, a dimmed node's and a dimmed path's transition `1e-05s`, opacity `0.25`.
- **18f — export during a walk-through** (run during hardening, merged tree, with DG-17): at step 1 the live canvas has 24 `[data-dimmed]` elements; `pictureOfCanvas` gives 999×1583 with 0 `[data-dimmed]`, no step player, and all 9 flow paths at `stroke-width: 1.5px` (open question 8).
- **18g — themes, greyscale, keyboard**: presentation at step 2 in dark, and in org-light under `filter: grayscale(1)` (screenshots, merged tree): the lit flow is told apart by width alone, dimmed nodes stay legible as context. The card with the player in org-light, and a walk with zones folded, were captured on the pre-62aa5f55 scratch tree (screenshots, not re-run). Tab from the top of the page reaches "Collapse all zones", "Expand all zones" and "Present" after "Export"; Tab from the first node runs through the zone toggles and nodes, "Legend", the zoom controls and then "Walk through 5 steps" (merged tree). No console errors from these checks.
- **Not run:** Safari and Firefox; a real presentation clicker (Page Up/Page Down were sent as keys); a real screen reader (the live region's text was read from the DOM); touch (there is no hover, so on a touch screen the card needs a keyboard).

**Check:** each expected value above; screenshots of 18a step 1, 18b's card, 18d in light and 18g in dark and greyscale in the PR.

### 9. `docs/findings/DG-18-interactive-layer.md` (new)

```markdown
# DG-18 — interactive layer: library gaps and findings

Found while hardening DG-18 (2026-09-26) against `diagram/integrate` at `e00e4910` (DG-13
merged) and re-checked at `90aaa41f` (wave-2 review fixes merged), in the app's dev server (Chromium through `agent-browser`, 1440 × 900 viewport) on
the ClickHouse example (steps 1–5) and the lakehouse seed.

## 1. ui `HoverCard` cannot be opened by the canvas

- **Where:** `packages/ui/src/components/hover-card/hover-card.tsx:5-6` exports `HoverCard`
  and `HoverCardTrigger` only — no anchor part — and `HoverCardContent` renders without a
  portal.
- **Evidence:** the card must open from React Flow's `onNodeMouseEnter` and from `?` on a
  focused node, beside a node the app does not render (the node wrapper belongs to React
  Flow). A Radix hover card opens only from its own trigger's pointer and focus, and inside
  the canvas's transformed viewport an unportaled card would scale with the zoom.
- **App workaround:** `interaction/details-card.tsx` uses ui `Popover` with `PopoverAnchor`
  (`packages/ui/src/components/popover/popover.tsx:7`) and a `virtualRef` whose
  `getBoundingClientRect` reads the node's live box (`@radix-ui/react-popper@1.2.8`
  `dist/index.d.ts:18`), plus `updatePositionStrategy="always"` (`:33`) so the card follows
  a pan or zoom. Open delay 500 ms, close grace 150 ms (`interaction-store.ts`).
- **Proposed API:** flow `NodeDetailsCard` (or a `renderNodeDetails` prop on `CanvasShell`)
  that owns the hover, the keyboard key and the anchor.

## 2. React Flow's node hover is a mouse event; a pointer event on the card fires first

- **Evidence:** `onNodeMouseEnter` / `onNodeMouseLeave` are mouse events
  (`@xyflow/react@12.11.1` `dist/esm/index.mjs:2345`). Moving from a node onto its card fires
  the card's `pointerenter` before the node's `mouseleave`, so a card that kept itself open
  on `onPointerEnter` was closed a moment later by the node's leave.
- **App fix:** the card listens to `onMouseEnter` / `onMouseLeave` (same event family as the
  node). Checked in the browser: the pointer can cross from a node to its card and the card
  stays; leaving the card closes it.

## 3. A trigger-less popover returns focus to `<body>`

- **Evidence:** with no Radix trigger, closing the card would focus whatever held focus
  before it opened, or `<body>` (same root cause as DG-14 and DG-15's dialogs).
- **App workaround:** `onCloseAutoFocus` prevents the default; a card opened with `?` hands
  focus back to its node through DG-14's `focusCanvasElement`, unless the person already
  moved focus elsewhere (Shift+Tab out of the card leaves it there).

## 4. One accessible description for every node

- **Where:** `packages/flow/src/canvas-shell/canvas-shell.tsx:87`
  (`node.a11yDescription.default`, merged over by a caller's `ariaLabelConfig`).
- **Evidence:** React Flow describes every node with one sentence. To say that `?` shows a
  node's details, the app overrides the whole sentence (copying CanvasShell's wording), so a
  later change of the default will not reach the app. Zones and notes hear the `?` hint too,
  although they have no card.
- **Proposed API:** `CanvasShell` `nodeKeyHints` (extra sentences appended to the default),
  or a per-node description.

## 5. No "dimmed" state for nodes and edges

- **Evidence:** a walk-through lights one step and fades the rest. Flow has no such state:
  `FlowEdgePath`'s `strokeOpacity` (`flow-edge-path.tsx:47`) fades the stroke only — not the
  arrowheads (markers are painted from their own `<marker>`) and not the label, which lives
  in `EdgeLabelRenderer`'s layer.
- **App workaround:** `data-dimmed` on the node wrapper (React Flow `Node.domAttributes`,
  `dist/esm/types/nodes.d.ts:24`), on the edge's path (through `FlowEdgePath`'s rest props)
  and on the label cluster's root, faded by one `[&_[data-dimmed]]:opacity-25` class on
  CanvasShell's root. No transition, so reduced motion needs nothing.
- **Proposed API:** a flow `highlight` set on `CanvasShell` (ids to keep, the rest dimmed),
  or a `dimmed` prop on `FlowEdgePath` / `FlowNodeCard` / `FlowEdgeLabel`.

## 6. `--flow-edge-strong` already means "access"

- **Where:** `apps/diagram/src/edges/edge-style.ts:65-71` (`KIND_STROKE.access`), shown in
  the legend.
- **Evidence:** painting the current step with `--flow-edge-strong`, as the item first said,
  would make a data flow read as an access flow.
- **App choice:** the lit flow is drawn wider
  (`FLOW_EDGE_DEFAULTS.strokeWidth + selectedWidthIncrease`) and everything else is dimmed:
  shape and contrast, not a colour. Verified in greyscale.
- **Proposed token:** `--flow-edge-emphasis`, if a coloured highlight is wanted later.

## 7. Two panels at the same position overlap

- **Where:** `@xyflow/react/dist/style.css:291-295` (`.react-flow__panel`, unlayered, with
  `margin: 15px`, so a Tailwind margin class on the panel loses).
- **Evidence:** DG-12's stale badge and the step player both sat bottom-centre, one over the
  other, until wave-2 review m4 moved the badge under the title card (`TitleBlock`'s
  children). The app needs no workaround now; any later bottom-centre panel collides again.
- **Proposed API:** `Panel` stacking (panels at one position lay out in a column).

## 8. No "collapse all" in flow's group operations

- **Where:** `packages/flow/src/use-flow-groups/group-operations.ts:228`
  (`collapseGroup`), `:308` (`expandGroup`).
- **Evidence:** folding every zone needs an order: innermost first, so each outer zone keeps
  its inner zones folded in its snapshot; opening needs outermost first, repeated until none
  is folded.
- **App workaround:** `collapseAllZones` / `expandAllZones` in
  `interaction/use-canvas-interaction.ts`.
- **Proposed API:** `collapseAll(nodes, edges)` / `expandAll(nodes, edges)` beside the
  existing operations.
```

The header's `de58eeb6` is where the gaps were first measured; every section was re-checked on the 62aa5f55 tree (step 8).

**Check:** `git diff de5a482d -- apps/diagram/src | grep -c '^+.*P4: library gap'` → `5` (`details-card.tsx`: §1 at `DetailsCard`, §3 at `onCloseAutoFocus`; `use-canvas-interaction.ts`: §5 at `DIM_CLASS`, §4 at `INTERACTION_LABELS`, §8 at `collapseAllZones`).

### 10. Gates

```sh
pnpm --filter @elabs-ai/diagram typecheck:local      # exit 0, no "error TS"
pnpm --filter @elabs-ai/diagram lint:local           # "✖ 12 problems (0 errors, 12 warnings)", all conventions/i18n-strings
pnpm brand-ui audit --strict apps/diagram/src        # "--strict: exiting 0 (0 blocking style + 0 content-slop)."
pnpm exec prettier --check apps/diagram              # "All matched files use Prettier code style!"
```

Measured on `diagram/harden3-w3-dg18` alone and on the merged tree. Then step 8.

## Acceptance

- Hover (after 500 ms) and `?` on a focused node both show the card; it never appears during a drag; Escape returns focus to the node (18b).
- The step player walks ClickHouse's five numbered flows in order: the current flows wider, everything else dimmed, the caption announced; ends leave nothing dimmed (18a). Reduced motion shows no transition (18e).
- Double-click on a zone header, "Collapse all zones" and "Expand all zones" fold and open zones without touching the text (18c).
- Presentation mode shows the canvas alone, opens straight from `#doc=…&present` in a new tab, and returns focus to where presenting started (18d).
- An export during a walk-through is the resting picture (18f).

## Test / gate

Step 10's four commands and step 8's recorded session.

## Stop conditions

- A step's Check fails, or the diff touches a path not in `touches`: stop and report.
- Anything under `interaction/` writes the text or persists state (`applyEdit`, `diagramActions`, storage): stop; the layer is view-only.
- The card opens during a drag, or focus lands on `<body>` after it closes: stop.
- A node or edge writer without an updater plus `keepSelection`, or a new `fitView`: stop (DG-12's rules).
- A walk-through export shows dimming or the player: the attribute contract with DG-17 is broken; stop.
- A change to a node component or to `packages/`: stop; the gaps go to the findings.

## Notes for later items

- **DG-17:** overlays carry `data-diagram-export="exclude"` or are portaled; dimming is `data-dimmed`; the lit width is a React prop that DG-17's `unselect` resets. No other coupling.
- **DG-16:** a presentation link is a share link plus `&present`; `presentingHash` keeps every `key=value` part.
- **DG-19** harvests findings §1–§8; the dimmed state (§5) and the step player as a registry block are the P4 candidates the original item named.
- **Seen, not fixed** (in the report's incidents): at 1440×900 the step player and the legend sit over the bottom of the ClickHouse diagram while presenting (findings §7), and a fit after a fold can clip edge labels at the edge of the view.

## Orchestrator notes and carry-forward (folded in)

- Opus (was sonnet): the focus return, the event ordering and the DG-17 contract are not mechanical.
- **Touches corrected**: the original's `hover-card.tsx`, `presentation-mode.tsx` and `nodes/*.tsx` are replaced by the files above; no node component changes.
- **Keep everything under `src/interaction/`** so P4 can decide what is library-worthy — the only edits outside it are DG-14's slots, the presentation route and the two edge files' `data-dimmed`.
- **DG-12's rules** hold (Design); `deleteKeyCode` is untouched.
- **Wave-2 carry-forward:** zone folds are view state; with auto layout a fold re-lays out the visible graph through the existing path (`use-diagram-layout.ts`), and DG-15's Re-layout expands canvas-folded zones first.

## Maintainer rulings (2026-09-27)

- Open questions 4, 5, 6 and 8 (Present only adds `present` to the hash; Collapse all folds innermost-first; the walk-through persists across presentation; export during a walk-through is the resting picture) were not put to the maintainer: each is inside the plan's latitude, and the item's recommendation stands.
- Walk-through dimming (wave-3 review m2), asked 2026-09-27: **labels stay readable.** Shapes, icons and lines outside the lit step still fade to 25 %; label text fades only to about half, so it keeps at least 3:1 and axe's `color-contrast` passes. Built in the wave-3 tail fix lane.

## Original roadmap metadata

Preserved verbatim from `roadmap/to_delete/DG-18-interactive-layer.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-18
title: "Interactive layer: hover details, zone collapse from the canvas, step-through of numbered flows, presentation mode"
status: done
priority: P2
effort: M (2 days)
wave: 3
depends_on: [DG-13, DG-14]
blocks: [DG-19]
agent: brand-ui-component-builder
model: opus
touches:
  - apps/diagram/src/interaction/interaction-store.ts (new — the card and step view state, the zone-handler seam)
  - apps/diagram/src/interaction/steps.ts (new — `walkSteps`, `litNodeIds`)
  - apps/diagram/src/interaction/presentation-mode.ts (new — the `present` hash part)
  - apps/diagram/src/edges/data-flow-edge.tsx (existing, DG-07 — the lit width and `data-dimmed`)
  - apps/diagram/src/edges/edge-label-cluster.tsx (existing, DG-07 — a `dimmed` prop)
  - apps/diagram/src/interaction/details-card.tsx (new — a node's details, a ui Popover)
  - apps/diagram/src/interaction/step-player.tsx (new)
  - apps/diagram/src/interaction/canvas-overlays.tsx (new — card, player, presentation exit)
  - apps/diagram/src/interaction/use-canvas-interaction.ts (new — DG-18's CanvasShell prop slice)
  - apps/diagram/src/panes/canvas-pane.tsx (existing, DG-14 slots — `interactionProps`, the overlays)
  - apps/diagram/src/interaction/interaction-controls.tsx (new — Collapse all, Expand all, Present, menu items)
  - apps/diagram/src/shell/top-bar.tsx (existing, DG-14 slots)
  - apps/diagram/src/interaction/presentation-view.tsx (new)
  - apps/diagram/src/app.tsx (existing — the presentation route)
  - apps/diagram/docs/findings/DG-18-interactive-layer.md (new)
source: apps/diagram/docs/2026-09-26-plan.md §2 D9 (both, static first), §10 annotations
hardened: 2026-09-26 against diagram/integrate 62aa5f55 plus DG-14 (de5a482d); the code below is branch diagram/harden3-w3-dg18 (e09bd10a) — typechecked, linted with 12 warnings (all conventions/i18n-strings, the baseline), audited, Prettier-clean on that branch alone; driven in Chromium at 1440×900 and 1280×720 on the merged DG-14…18 tree (diagram/harden3-w3-merge); no dependency added; library lines read at 62aa5f55
```
