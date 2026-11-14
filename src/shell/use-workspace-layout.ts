/**
 * DG-284 (RS-24 §"Pane policy"): the document workspace's row, measured, run through the pane
 * solver (`workspace-layout.ts`). Whether Compare's two panes fit is published here, so the
 * layout controls in the top bar describe the arrangement actually drawn (as a phone's do): a
 * Compare that does not fit is shown as Write, with Write and Preview as alternates. The stored
 * choice is never changed, so Compare comes back by itself once there is room again (closing
 * Comments, a wider window), unless the person picked another layout in the meantime.
 */
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from "react";
import { createStore } from "../state/create-store";
import {
  layoutNotice,
  solveDocumentRow,
  solveWorkspaceLayout,
  type WorkspaceLayoutRequest,
  type SupportPanel,
  type WorkspaceLayout,
} from "./workspace-layout";

interface CompareFit {
  /** Compare's editor and preview fit side by side in the row as measured now. */
  docked: boolean;
}

/** One document workspace is on screen at a time; an unmeasured row counts as roomy. */
export const compareFitStore = createStore<CompareFit>({ docked: true });

/** Whether Compare is drawn as two panes now (the layout controls read this). */
export function useCompareDocked(): boolean {
  const read = () => compareFitStore.get().docked;
  return useSyncExternalStore(compareFitStore.subscribe, read, read);
}

/**
 * Measure `ref`'s width while `active` and solve Compare for it, with `support` open beside it.
 * Returns whether the panes dock and the quiet explanation to show when the support panel is
 * what hid the preview ("Preview is hidden while comments are open."), else null. Without a
 * `ResizeObserver` (a test's document) nothing is measured and Compare stays docked.
 */
export function useDocumentRow(
  ref: RefObject<HTMLElement | null>,
  active: boolean,
  support: SupportPanel | null,
): { docked: boolean; notice: string | null } {
  const [rowWidth, setRowWidth] = useState<number | null>(null);
  const previous = useRef<WorkspaceLayout | null>(null);
  useEffect(() => {
    const element = ref.current;
    if (!active || !element || typeof ResizeObserver === "undefined") {
      setRowWidth(null);
      return;
    }
    const measure = () => setRowWidth(element.getBoundingClientRect().width);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, active]);
  let layout: WorkspaceLayout | null = null;
  if (active && rowWidth !== null && rowWidth > 0) {
    layout = solveDocumentRow(rowWidth, support, previous.current);
  }
  useEffect(() => {
    previous.current = layout;
  });
  const docked = layout === null || layout.second.state === "docked";
  useEffect(() => {
    if (compareFitStore.get().docked !== docked)
      compareFitStore.set({ docked });
  }, [docked]);
  useEffect(() => () => compareFitStore.set({ docked: true }), []);
  return { docked, notice: layout ? layoutNotice(layout) : null };
}

/**
 * What the workspace on screen asks of the window, for the library's automatic rail (owner
 * decision 2026-10-31, "Auto-collapse to rail"): its surface, the document mode or the diagram's
 * Source, and the support panel open beside it. `null` (Home, a collection, Settings): nothing
 * asks for room, and the library stays as the person left it.
 */
export type LibraryDemand = Pick<
  WorkspaceLayoutRequest,
  "surface" | "mode" | "source" | "support"
>;

/** The demand of the one workspace on screen. */
export const libraryDemandStore = createStore<{ demand: LibraryDemand | null }>(
  { demand: null },
);

const demandKey = (demand: LibraryDemand | null): string | null =>
  demand
    ? [
        demand.surface,
        demand.mode ?? "",
        demand.source ? "source" : "",
        demand.support ?? "",
      ].join("|")
    : null;

/** Publish what this workspace asks for while it is mounted (see `LibraryDemand`). */
export function usePublishLibraryDemand(demand: LibraryDemand | null): void {
  const key = demandKey(demand);
  const latest = useRef(demand);
  latest.current = demand;
  useEffect(() => {
    libraryDemandStore.set({ demand: key === null ? null : latest.current });
    return () => libraryDemandStore.set({ demand: null });
  }, [key]);
}

/**
 * The library's arrangement for `demand` in a window `windowWidth` wide, the library open at
 * `libraryWidth` as the person asked: the pane solver's own choice (`library.state` is "rail" when
 * it collapses the library to make the panes fit), keeping a rail taken for width until it can be
 * undone with 32 px to spare (`previous`, the last result). `null`: nothing asks for room.
 */
export function libraryArrangement(
  demand: LibraryDemand | null,
  windowWidth: number,
  libraryWidth: number,
  previous?: WorkspaceLayout | null,
): WorkspaceLayout | null {
  if (demand === null) return null;
  return solveWorkspaceLayout(
    { ...demand, libraryCollapsed: false, libraryWidth },
    windowWidth,
    previous,
  );
}

function subscribeToWindow(listener: () => void): () => void {
  window.addEventListener("resize", listener);
  return () => window.removeEventListener("resize", listener);
}

const readWindowWidth = () =>
  typeof window === "undefined" ? 0 : window.innerWidth;

/**
 * The shell's library while the person has it open (`requestedOpen`) at `libraryWidth`:
 * `railed` when the open panes do not fit beside it (it comes back once they do, with the 32 px
 * margin). Nothing here is stored: the person's open state and width stay theirs. The person
 * opening the library while it is railed (`keepOpen(true)`) is the latest request and wins (RS-24
 * §"Pane policy"): it stays open until the workspace asks for something else (another mode or
 * support panel, another document) or the person collapses it (`keepOpen(false)`).
 */
export function useLibraryAutoRail(
  requestedOpen: boolean,
  libraryWidth: number,
): { railed: boolean; keepOpen: (keep: boolean) => void } {
  const demand = useSyncExternalStore(
    libraryDemandStore.subscribe,
    () => libraryDemandStore.get().demand,
    () => null,
  );
  const windowWidth = useSyncExternalStore(
    subscribeToWindow,
    readWindowWidth,
    () => 0,
  );
  const key = demandKey(demand);
  const [keptFor, setKeptFor] = useState<string | null>(null);
  const kept = keptFor !== null && keptFor === key;
  const previous = useRef<WorkspaceLayout | null>(null);
  const layout =
    requestedOpen && !kept && windowWidth > 0
      ? libraryArrangement(demand, windowWidth, libraryWidth, previous.current)
      : null;
  useEffect(() => {
    previous.current = layout;
  });
  const railed = layout !== null && layout.library.state === "rail";
  return {
    railed,
    keepOpen: (keep) => setKeptFor(keep ? key : null),
  };
}
