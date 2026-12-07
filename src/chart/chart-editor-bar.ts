/**
 * DG-555: the hosted chart editor's share of the page's one bar. On a chart page the shared top
 * bar (`shell/top-bar.tsx`) draws the editor's views (Chart, Data, Source) in its centre and its
 * Undo, Redo and the checks left of Done; the editor itself (`chart-editor.tsx`, `host`) draws
 * no bar of its own. This store is the meeting point: the bar sets the view, the editor reports
 * whether it can undo or redo and what its checks found (DG-561), and registers the steps. Small
 * and React free apart from the one hook, so the bar never loads the editor.
 */
import { useSyncExternalStore } from "react";
import { createStore } from "../state/create-store";

export type ChartEditorView = "chart" | "data" | "source";

export interface ChartEditorBarState {
  /** The managed path of the chart whose editor is open, or null. */
  readonly path: string | null;
  readonly view: ChartEditorView;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  /** DG-561: how many things the checks found; null while the source cannot be checked. */
  readonly checks: number | null;
  /** The list of them is shown. */
  readonly checksOpen: boolean;
}

export const CHART_VIEWS: readonly (readonly [ChartEditorView, string])[] = [
  ["chart", "Chart"],
  ["data", "Data"],
  ["source", "Source"],
];

/** DG-554: what a reader of the chart's page chooses from: the drawing, or its numbers. */
export type ChartReaderView = Exclude<ChartEditorView, "source">;
export const CHART_READER_VIEWS = CHART_VIEWS.filter(
  (view): view is readonly [ChartReaderView, string] => view[0] !== "source",
);

const CLOSED: ChartEditorBarState = {
  path: null,
  view: "chart",
  canUndo: false,
  canRedo: false,
  checks: null,
  checksOpen: false,
};

export const chartEditorBarStore = createStore<ChartEditorBarState>(CLOSED);

interface Steps {
  undo: () => void;
  redo: () => void;
  /** Called before the view changes (the editor seals its history there). */
  leaveView: () => void;
  /** Opens the list of checks, from any view, or closes it. */
  toggleChecks: () => void;
}
let steps: Steps | null = null;

export const chartEditorBarActions = {
  /** The editor of `path` opens: it starts on the Chart view. */
  attach(path: string, next: Steps): void {
    steps = next;
    if (chartEditorBarStore.get().path !== path)
      chartEditorBarStore.set({ ...CLOSED, path });
  },
  /** The newest handlers of the open editor (they close over its newest state). */
  update(path: string, next: Steps): void {
    if (chartEditorBarStore.get().path === path) steps = next;
  },
  report(path: string, history: { canUndo: boolean; canRedo: boolean }): void {
    const now = chartEditorBarStore.get();
    if (now.path !== path) return;
    if (now.canUndo === history.canUndo && now.canRedo === history.canRedo)
      return;
    chartEditorBarStore.set(history);
  },
  reportChecks(
    path: string,
    next: Pick<ChartEditorBarState, "checks" | "checksOpen">,
  ): void {
    const now = chartEditorBarStore.get();
    if (now.path !== path) return;
    if (now.checks === next.checks && now.checksOpen === next.checksOpen)
      return;
    chartEditorBarStore.set(next);
  },
  /** The editor of `path` closes: the bar shows none of its controls. */
  detach(path: string): void {
    if (chartEditorBarStore.get().path !== path) return;
    steps = null;
    chartEditorBarStore.set(CLOSED);
  },
  setView(view: ChartEditorView): void {
    if (chartEditorBarStore.get().view === view) return;
    steps?.leaveView();
    chartEditorBarStore.set({ view });
  },
  undo(): void {
    if (chartEditorBarStore.get().canUndo) steps?.undo();
  },
  redo(): void {
    if (chartEditorBarStore.get().canRedo) steps?.redo();
  },
  toggleChecks(): void {
    if (chartEditorBarStore.get().checks !== null) steps?.toggleChecks();
  },
};

/** One field of the bar state, re-read when it changes. */
export function useChartEditorBar<T>(
  select: (state: ChartEditorBarState) => T,
): T {
  const read = () => select(chartEditorBarStore.get());
  return useSyncExternalStore(chartEditorBarStore.subscribe, read, read);
}

/**
 * DG-554: the view of the chart being read. `path` is the chart whose page shows it, null while
 * none does (also while its editor is open, or when the chart cannot be drawn), so the bar offers
 * the choice only where it does something. Opening a chart starts on the drawing.
 */
export interface ChartReaderState {
  readonly path: string | null;
  readonly view: ChartReaderView;
  /** DG-560: the drawing's footer offers the data itself, so Export does not while it shows. */
  readonly dataLink: boolean;
}
const UNREAD: ChartReaderState = { path: null, view: "chart", dataLink: false };
export const chartReaderStore = createStore<ChartReaderState>(UNREAD);
export const chartReaderActions = {
  attach(path: string): void {
    chartReaderStore.set({ path, view: "chart" });
  },
  detach(path: string): void {
    if (chartReaderStore.get().path === path) chartReaderStore.set(UNREAD);
  },
  setView(view: ChartReaderView): void {
    chartReaderStore.set({ view });
  },
  setDataLink(dataLink: boolean): void {
    chartReaderStore.set({ dataLink });
  },
};
export function useChartReader(): ChartReaderState {
  return useSyncExternalStore(
    chartReaderStore.subscribe,
    chartReaderStore.get,
    chartReaderStore.get,
  );
}
