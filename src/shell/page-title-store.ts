/**
 * DG-375 (RS-33 contract 3 §1, "In the Web presentation the document's title is the one `h1`"):
 * whether the page draws the open document's title as its own `h1`. Every main hero of the
 * Web presentation (`document-hero.tsx`: the masthead, or an author's own main hero) claims it
 * while it is drawn; while one does, the top
 * bar's location crumb names the document without a heading of its own, so the page keeps one
 * `h1`. Every other screen keeps the top bar's `h1`.
 */
import { useSyncExternalStore } from "react";
import { createStore } from "../state/create-store";

const store = createStore<{ holders: number }>({ holders: 0 });

/** The page draws the document's title as its `h1`; the returned function withdraws the claim. */
export function claimPageTitle(): () => void {
  store.set(({ holders }) => ({ holders: holders + 1 }));
  let released = false;
  return () => {
    if (released) return;
    released = true;
    store.set(({ holders }) => ({ holders: Math.max(0, holders - 1) }));
  };
}

/** Whether a drawn element claims the page's title (`claimPageTitle`). */
export function usePageDrawsTitle(): boolean {
  return useSyncExternalStore(
    store.subscribe,
    () => store.get().holders > 0,
    () => store.get().holders > 0,
  );
}
