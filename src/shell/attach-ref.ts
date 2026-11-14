/**
 * DG-329 P41: a callback ref that undoes what it set up (listeners, observers) when its node goes,
 * however the node goes. React 19 runs the cleanup a ref returns, but only when the ref reaches the
 * element itself: a component that forwards it as `ref(node)` and drops what comes back (brand-ui's
 * `DialogContent` does) makes React call it with `null` instead, and the cleanup never ran. Here the
 * undo is held, and runs on `null`, before a new node is set up, or from the returned cleanup:
 * once, whichever comes first.
 */
import { useCallback, useRef } from "react";

export function useAttachRef<T extends Element>(
  attach: (node: T) => (() => void) | undefined,
): (node: T | null) => (() => void) | undefined {
  const detach = useRef<(() => void) | null>(null);
  return useCallback(
    (node: T | null) => {
      detach.current?.();
      if (!node) return undefined;
      const undo = attach(node);
      let done = false;
      const once = () => {
        if (done) return;
        done = true;
        if (detach.current === once) detach.current = null;
        undo?.();
      };
      detach.current = once;
      return once;
    },
    [attach],
  );
}
