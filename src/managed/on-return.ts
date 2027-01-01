/** Reading again when the page is looked at again: whiteboard tiles and the rows of a chart. */

/** A browser reports one return to the page as up to two events, close together. */
const RETURN_MS = 1_000;

/** Runs `task` once each time the page is looked at again, until the returned function is called. */
export function onReturn(task: () => void): () => void {
  let last = -Infinity;
  const looked = () => {
    if (document.visibilityState !== "visible") return;
    const now = performance.now();
    if (now - last < RETURN_MS) return;
    last = now;
    task();
  };
  window.addEventListener("focus", looked);
  document.addEventListener("visibilitychange", looked);
  return () => {
    window.removeEventListener("focus", looked);
    document.removeEventListener("visibilitychange", looked);
  };
}
