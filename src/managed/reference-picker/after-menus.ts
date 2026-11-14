/**
 * DG-160: the reference picker opens once the menu it was chosen from has gone. A menu that is
 * still leaving (its exit animation, at most 120 ms, `src/shell/layer-stack.ts`) takes the focus
 * back when the dialog's backdrop slides under the pointer, and leaves it on the page when it
 * goes; the picker's search box would then not hold the focus. Seen with the toolbar's More ›
 * Insert submenu at phone width and with the source editor's Insert menu.
 */

/** A menu, open or still leaving. */
const MENU = '[role="menu"]';
/** The longest wait: past it the picker opens anyway. */
const LIMIT_MS = 500;

export interface AfterMenusOptions {
  root?: ParentNode;
  frame?: (run: () => void) => unknown;
  now?: () => number;
}

/** Runs `open` on a later frame once no menu is in the page, or after `LIMIT_MS` at the latest. */
export function afterMenusClose(
  open: () => void,
  {
    root = globalThis.document,
    frame = (run) => globalThis.requestAnimationFrame(run),
    now = () => globalThis.performance.now(),
  }: AfterMenusOptions = {},
): void {
  const start = now();
  const tick = () => {
    if (root?.querySelector(MENU) == null || now() - start >= LIMIT_MS) open();
    else frame(tick);
  };
  frame(tick);
}
