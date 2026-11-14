/**
 * DG-285 (RS-24 "Signature interaction: document figure to diagram", A18): a diagram opened
 * from a document's figure keeps the way back to it. The figure's link is an ordinary Atlas
 * link (the hash changes and the shell opens or focuses the diagram's tab, `mode-store.ts`), so
 * nothing about opening changes; the reader notes, as the link is clicked, where it came from
 * (`noteFigureOpen`, `managed/figure-return-source.ts`): the document's address and title, the
 * figure's number among the document's figures and its identity (the embed offsets from the
 * outermost include in). When the hash then arrives at that diagram, the return is active and
 * the Back step the click made is marked in `history.state`.
 *
 * The diagram's canvas shows "Back to <document> · Figure <n>" (`figure-return-control.tsx`).
 * It goes back through that Back step when it is still the one before (so browser Back and the
 * control agree and repeated opens stack no history), else it opens the document's address as
 * a new step. Either way, arriving at the document ends the return and hands the figure to the
 * reader, which restores its reading place (`reading-anchor.ts`) and gives the figure's link
 * the focus. In memory only, like the reading place (owner decision Q11).
 */
import { useSyncExternalStore } from "react";
import { createStore } from "../state/create-store";
import { navigate, parseRoute } from "../routes/use-hash";

/** Where a figure link was followed from. */
export interface FigureSource {
  /** The document's address when the link was clicked (its section, part and view kept). */
  sourceHash: string;
  /** The document's path (the route's `path`). */
  sourcePath: string;
  /** The document's title, or null when it is not known. */
  title: string | null;
  /** The figure's number among the document's figures (1 for the first), or null. */
  figure: number | null;
  /** The figure's identity: its embed offsets, outermost first, joined with "/". */
  figureKey: string | null;
  /** The diagram the link opens (the route's `path`). */
  targetPath: string;
}

export interface ActiveFigureReturn extends FigureSource {
  id: number;
}

/** The `history.state` field that marks the Back step a figure link made. */
export const FIGURE_RETURN_STATE = "atlasFigureReturn";

/** How long a noted click waits for its hash change (the browser's own, immediate). */
const PENDING_MS = 2000;

export const FIGURE_RETURN_LABELS = {
  back: (title: string | null, figure: number | null) =>
    `Back to ${title?.trim() || "the document"}${figure ? ` · Figure ${figure}` : ""}`,
} as const;

interface FigureReturnState {
  pending: (FigureSource & { at: number }) | null;
  active: ActiveFigureReturn | null;
  /** The return that reached its document, until that document's reader takes it. */
  arrived: ActiveFigureReturn | null;
}

const store = createStore<FigureReturnState>({
  pending: null,
  active: null,
  arrived: null,
});
let sequence = 0;

const now = () =>
  typeof performance !== "undefined" ? performance.now() : Date.now();

function routePath(hash: string): string | null {
  const route = parseRoute(hash);
  return route.kind === "doc" ? route.path : null;
}

/** The reader saw a plain click on a figure's link to `source.targetPath`. */
export function noteFigureOpen(source: FigureSource): void {
  store.set({ pending: { ...source, at: now() } });
}

/** The hash changed: a noted click arrives, or a return reaches its document. */
export function figureReturnHashChanged(
  hash: string = window.location.hash,
): void {
  const path = routePath(hash);
  const { pending, active } = store.get();
  if (pending) {
    if (path === pending.targetPath && now() - pending.at < PENDING_MS) {
      const { at, ...source } = pending;
      void at;
      const next = { ...source, id: ++sequence };
      store.set({ pending: null, active: next, arrived: null });
      try {
        window.history.replaceState(
          { ...(window.history.state ?? {}), [FIGURE_RETURN_STATE]: next.id },
          "",
        );
      } catch {
        // A history that refuses the state only costs the Back step (a new one is made).
      }
      return;
    }
    store.set({ pending: null });
  }
  if (active && path === active.sourcePath)
    store.set({ active: null, arrived: active });
}

/** Go back to the figure: through the Back step the link made, or to its address. */
export function returnToFigure(): void {
  const { active } = store.get();
  if (!active) return;
  const state = window.history.state as Record<string, unknown> | null;
  if (state?.[FIGURE_RETURN_STATE] === active.id) {
    window.history.back();
    return;
  }
  navigate(parseRoute(active.sourceHash));
}

/** The return the diagram at `path` offers, if any. */
export function useFigureReturn(
  path: string | null,
): ActiveFigureReturn | null {
  const active = useSyncExternalStore(
    store.subscribe,
    () => store.get().active,
    () => null,
  );
  return active && path !== null && active.targetPath === path ? active : null;
}

/** The figure a return brought back to the document at `path`, taken once. */
export function takeFigureArrival(path: string): ActiveFigureReturn | null {
  const { arrived } = store.get();
  if (!arrived || arrived.sourcePath !== path) return null;
  store.set({ arrived: null });
  return arrived;
}

/** Test seam: the current return state. */
export function currentFigureReturn(): Readonly<FigureReturnState> {
  return store.get();
}

/** For tests and sign-out: forget every return. */
export function forgetFigureReturns(): void {
  store.set({ pending: null, active: null, arrived: null });
}

if (
  typeof window !== "undefined" &&
  typeof window.addEventListener === "function"
)
  window.addEventListener("hashchange", () => figureReturnHashChanged());
