/**
 * DG-664 — whether a face may move. Two switches stop it: the reader's setting for reduced motion
 * (the system's, or Atlas's own `data-motion-pref`), and `FaceQuiet`, which a surface sets when
 * its view is to be quiet (DG-660 sets it from the view level).
 */
import { createContext, useContext, useSyncExternalStore } from "react";
import { prefersReducedMotion } from "../motion";

/** `true` below a quiet surface: faces there are drawn finished and stand still. */
export const FaceQuiet = createContext(false);

const listeners = new Set<() => void>();
let stop: (() => void) | null = null;

/** One watch for every face on the page. */
function watch(): () => void {
  const tell = () => listeners.forEach((listener) => listener());
  const query = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  query?.addEventListener?.("change", tell);
  const observer = new MutationObserver(tell);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-motion-pref"],
  });
  return () => {
    query?.removeEventListener?.("change", tell);
    observer.disconnect();
  };
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  stop ??= watch();
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    stop?.();
    stop = null;
  };
}

/** Whether a face may move here and now. */
export function useFaceMotion(): boolean {
  const quiet = useContext(FaceQuiet);
  const reduced = useSyncExternalStore(
    subscribe,
    prefersReducedMotion,
    () => true,
  );
  return !quiet && !reduced;
}
