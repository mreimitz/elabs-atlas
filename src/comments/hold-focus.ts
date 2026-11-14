/**
 * DG-207 — keeping a new comment's field focused while the right-click menu that opened it
 * closes. DOM only, no React: the composer (`comment-composer.tsx`) calls it on mount.
 */
/**
 * Focuses the field and keeps focus inside the composer while the menu that opened it closes:
 * the canvas's right-click menu hands focus back to the element it was opened on once its exit
 * animation ends, after this field took it. Until the person clicks somewhere, presses Tab or
 * Escape, or a second passes, focus leaving the composer is pulled back to the field (typing
 * keeps the hold, since the menu may close while the first letters arrive). `focusOptions` go
 * to every `focus()` call (the feedback overlay passes `preventScroll`). Returns the cleanup.
 */
export function holdFocus(
  field: () => HTMLElement | null,
  within: () => HTMLElement | null,
  windowMs = 1000,
  now: () => number = Date.now,
  focusOptions?: FocusOptions,
): () => void {
  field()?.focus(focusOptions);
  const started = now();
  const onFocusIn = (event: FocusEvent) => {
    const target = field();
    if (!target || now() - started > windowMs) return stop();
    const root = within() ?? target;
    if (event.target instanceof Node && root.contains(event.target)) return;
    target.focus(focusOptions);
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Tab" || event.key === "Escape") stop();
  };
  function stop() {
    document.removeEventListener("focusin", onFocusIn, true);
    document.removeEventListener("pointerdown", stop, true);
    document.removeEventListener("keydown", onKey, true);
  }
  document.addEventListener("focusin", onFocusIn, true);
  document.addEventListener("pointerdown", stop, true);
  document.addEventListener("keydown", onKey, true);
  return stop;
}
