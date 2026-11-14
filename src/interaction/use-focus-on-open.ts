/**
 * DG-206 — `#m/doc/<id>&focus=<elementId>` ("Copy link to here"): once the diagram's layout has
 * settled, the element is selected, framed and focused. A node is framed by the orientation
 * frame the drill-down uses (`lensActions.setLens` with `frameNodeIds`, which also focuses it);
 * a flow is framed by its two ends and focused.
 *
 * Opening a document resets selection and frame more than once (`settleForDocument`, layout
 * and fit re-running), so a single apply can be undone. The hook therefore keeps applying until
 * the selection and the frame have held for two frames in a row, within a time budget (not a
 * frame count: background tabs throttle `requestAnimationFrame`). An id the diagram does not
 * have, or one that never appears within the budget, changes nothing. Once per path and id.
 *
 * A reset and a person's own change look the same to the stores (a click on another node or on
 * the empty sheet changes the selection as a reset does), so the settler watches the input
 * instead: once the person presses a pointer button or a key, or turns the wheel, after the
 * first apply, it stops and leaves what they did.
 */
import { useEffect } from "react";
import { isLayoutReady } from "../panes/layout-ready-store";
import { focusCanvasElement } from "./focus-canvas";
import { lensActions, lensStore } from "../shell/lens-store";
import { diagramActions, diagramStore } from "../state/diagram-store";
import { useRoute } from "../routes/use-hash";

export const FOCUS_BUDGET_MS = 10_000;
export const FOCUS_HOLD_FRAMES = 2;

/** What the settler reads and does; real stores in the hook, fakes in the tests. */
export interface FocusEnv {
  now(): number;
  /** The drawn graph's ids and edge ends, or null before a graph is drawn for this path. */
  graph(): {
    nodes: readonly { id: string }[];
    edges: readonly { id: string; source: string; target: string }[];
  } | null;
  layoutReady(): boolean;
  selectedId(): string | null;
  /** Whether the lens store still carries the frame this settler set. */
  framed(): boolean;
  apply(ids: string[], edge: boolean): void;
  /** When the person last pressed, typed or scrolled (`now()`'s clock); -Infinity for never. */
  lastInput(): number;
}

/** `stopped`: the person acted after the first apply, so their change stands. */
export type FocusStep = "wait" | "done" | "gave-up" | "stopped";

/** One frame of the settler: call each animation frame until it is not `"wait"`. */
export function createFocusSettler(
  focus: string,
  env: FocusEnv,
  budgetMs = FOCUS_BUDGET_MS,
  holdFrames = FOCUS_HOLD_FRAMES,
): () => FocusStep {
  const started = env.now();
  let held = 0;
  /** When the settler first applied the focus; null before. */
  let appliedAt: number | null = null;
  return () => {
    if (appliedAt !== null && env.lastInput() > appliedAt) return "stopped";
    const graph = env.graph();
    const ready = graph !== null && env.layoutReady();
    const node = ready ? graph.nodes.find((n) => n.id === focus) : undefined;
    const edge =
      ready && !node ? graph.edges.find((e) => e.id === focus) : undefined;
    if (ready && (node || edge)) {
      if (appliedAt !== null && env.selectedId() === focus && env.framed()) {
        held += 1;
        if (held >= holdFrames) return "done";
        return "wait";
      }
      held = 0;
      appliedAt ??= env.now();
      env.apply(node ? [node.id] : [edge!.source, edge!.target], !node);
    }
    return env.now() - started > budgetMs ? "gave-up" : "wait";
  };
}

const done = new Set<string>();

/** The input that is a person's own change while a link's focus settles. */
const INPUT_EVENTS = ["pointerdown", "keydown", "wheel"] as const;

export function useFocusOnOpen(): void {
  const route = useRoute();
  const path = route.kind === "doc" ? route.path : null;
  const focus = route.kind === "doc" ? route.focus : undefined;
  const visual = route.kind === "doc" && route.lens === "visual";
  useEffect(() => {
    if (!focus || visual || path === null) return;
    const key = `${path}\n${focus}`;
    if (done.has(key)) return;
    let frame = 0;
    let lastInput = -Infinity;
    const onInput = (event: Event) => {
      if (event.isTrusted) lastInput = performance.now();
    };
    for (const type of INPUT_EVENTS)
      window.addEventListener(type, onInput, { capture: true, passive: true });
    const stopListening = () => {
      for (const type of INPUT_EVENTS)
        window.removeEventListener(type, onInput, { capture: true });
    };
    const step = createFocusSettler(focus, {
      now: () => performance.now(),
      graph: () => diagramStore.get().drawn.graph,
      layoutReady: () => isLayoutReady(path),
      selectedId: () => diagramStore.get().selectedId,
      framed: () => (lensStore.get().frameNodeIds?.length ?? 0) > 0,
      apply: (ids, edge) => {
        diagramActions.select(focus, "editor");
        lensActions.setLens("technical", { frameNodeIds: ids });
        if (edge) focusCanvasElement(focus);
      },
      lastInput: () => lastInput,
    });
    const tick = () => {
      const result = step();
      if (result === "wait") {
        frame = requestAnimationFrame(tick);
        return;
      }
      if (result === "done" || result === "stopped") done.add(key);
      stopListening();
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      stopListening();
    };
  }, [path, focus, visual]);
}
