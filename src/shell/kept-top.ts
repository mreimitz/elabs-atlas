/**
 * DG-329 P29: a window's top once the person reaches into it. A shell dialog sits centred, so a
 * section that grows or shrinks (the Properties version list unfolding, a Compare view with fewer
 * slides) would move the whole window, and the button just pressed with it. From the first press
 * or key the window keeps its top and grows downward only, its body scrolling once it meets the
 * screen's foot. It is centred again when it opens next, and when the screen changes size.
 *
 * P39: and it stands on a whole pixel. Centred by its CSS, a window of a fractional height (its
 * lines are) stood on a fractional pixel: drawn soft on a phone's screen, and a device pixel away
 * from where the kept top then drew it. So the window is placed here from its first frame: its
 * centre rounded to a whole pixel as its height changes, until that top is kept. Set on the node,
 * not through React, so it is in place in the frame its height changed.
 *
 * P43: kept, the window grows no further than its own cap. The kept maximum is the room below
 * the kept top, `calc(100dvh - top - 1rem)`; a window capped lower by its class (a wide Compare's
 * 90dvh) and opened at that cap would otherwise grow to the screen's foot on the first press,
 * its Close button with it. So the cap it is drawn with is read as the top is kept, and the kept
 * maximum is the smaller of the two. Read again on the next keep after a resize.
 *
 * Used by the Properties window and the Compare window its Design section opens (P42). `ref` for
 * the window's content, `keep` for its `onPointerDownCapture` and `onKeyDownCapture`. P41: the ref
 * reaches the node through brand-ui's `DialogContent`, which drops a ref's cleanup, so its
 * listener and observer go when the ref is called with `null` (`useAttachRef`).
 */
import { useCallback, useEffect, useRef } from "react";
import { useAttachRef } from "./attach-ref";

export function useKeptTop(open: boolean) {
  // Held across the ref's calls: it runs again for the same window as the window renders, and a
  // top kept by a press must outlive that.
  const held = useRef<{
    node: HTMLElement | null;
    top: number | null;
    // The window's own max height in px as it was drawn when the top was kept; null if it has none.
    cap: number | null;
  }>({
    node: null,
    top: null,
    cap: null,
  });
  const placed = useRef<{ place: () => void; release: () => void } | null>(
    null,
  );
  const attach = useCallback((node: HTMLElement) => {
    const view = node.ownerDocument.defaultView;
    if (!view) return undefined;
    if (held.current.node !== node)
      held.current = { node, top: null, cap: null };
    const place = () => {
      const { top, cap } = held.current;
      if (top === null) {
        node.style.maxHeight = "";
        // From layout, not the drawn box: the opening zoom may still scale it.
        const height = parseFloat(view.getComputedStyle(node).height);
        const room = node.ownerDocument.documentElement.clientHeight;
        if (!Number.isFinite(height)) return;
        node.style.top = `${Math.max(0, Math.round((room - height) / 2))}px`;
      } else {
        node.style.top = `${top}px`;
        const room = `calc(100dvh - ${top}px - 1rem)`;
        node.style.maxHeight = cap === null ? room : `min(${cap}px, ${room})`;
      }
      node.style.translate = "-50% 0";
    };
    const release = () => {
      held.current.top = null;
      held.current.cap = null;
      place();
    };
    const placing = { place, release };
    placed.current = placing;
    place();
    const sizes = new ResizeObserver(() => {
      if (held.current.top === null) place();
    });
    sizes.observe(node);
    view.addEventListener("resize", release);
    return () => {
      sizes.disconnect();
      view.removeEventListener("resize", release);
      if (placed.current === placing) placed.current = null;
    };
  }, []);
  const ref = useAttachRef(attach);
  useEffect(() => {
    if (open) placed.current?.release();
  }, [open]);
  const keep = useCallback(() => {
    const { node, top } = held.current;
    if (!node || top !== null) return;
    const centre = parseFloat(node.style.top);
    if (!Number.isFinite(centre)) return;
    // Before the kept maximum is written: the inline value is empty, so this is the class's cap.
    const view = node.ownerDocument.defaultView;
    const cap = view ? parseFloat(view.getComputedStyle(node).maxHeight) : NaN;
    held.current.cap = Number.isFinite(cap) ? cap : null;
    held.current.top = centre;
    placed.current?.place();
  }, []);
  return { ref, keep };
}
