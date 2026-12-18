/**
 * DG-540: knowing when a placed board has finished drawing, so a print waits for it
 * (`figure-display.ts` `track`, `../document-export/print-settle.ts`). The board's previews load
 * on their own once the picture has a size (each tile learns it is near from the picture's camera,
 * `tile-camera.ts`), and each tile says where it is in `data-tile-state`. So the wait reads the
 * page: a figure note (no board to draw) is settled; otherwise the picture must be drawn and no
 * tile it shows may still be loading. A tile that stays partial (a document whose picture is
 * missing for good) counts once nothing has changed for `quiet` ms; tiles off the picture never
 * load and are not waited for. Bounded by `timeout`: a preview that never answers draws as it is.
 */

/** The longest a print waits for one placed board. */
export const BOARD_SETTLE_MS = 20_000;
/** How long a partial tile must stay unchanged to count as drawn. */
export const PARTIAL_QUIET_MS = 1_000;

export type BoardDrawing = "settled" | "partial" | "waiting";

const overlaps = (a: DOMRect, b: DOMRect) =>
  a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom;

/** How far the board under `root` has drawn. */
export function boardDrawing(root: ParentNode): BoardDrawing {
  if (root.querySelector('[data-slot="whiteboard-figure-note"]'))
    return "settled";
  const svg = root.querySelector('[data-slot="board-crop-picture"] svg');
  if (!svg) return "waiting";
  const frame = svg.getBoundingClientRect();
  let partial = false;
  for (const tile of Array.from(svg.querySelectorAll("[data-tile-state]"))) {
    if (!overlaps(tile.getBoundingClientRect(), frame)) continue;
    const state = tile.getAttribute("data-tile-state");
    if (state === "loading") return "waiting";
    if (state === "partial") partial = true;
  }
  return partial ? "partial" : "settled";
}

/**
 * Resolves once the board under `root` has drawn (`boardDrawing`), once `timeout` ms pass, or as
 * soon as `signal` aborts (the figure left the page). Never rejects: a board that does not draw
 * prints as it is, like a figure that fails.
 */
export function boardSettled(
  root: Element,
  {
    timeout = BOARD_SETTLE_MS,
    quiet = PARTIAL_QUIET_MS,
    signal,
  }: { timeout?: number; quiet?: number; signal?: AbortSignal } = {},
): Promise<void> {
  return new Promise<void>((resolve) => {
    let calm: ReturnType<typeof setTimeout> | undefined;
    const finish = () => {
      observer.disconnect();
      clearTimeout(calm);
      clearTimeout(cut);
      signal?.removeEventListener("abort", finish);
      resolve();
    };
    const check = () => {
      clearTimeout(calm);
      const drawing = boardDrawing(root);
      if (drawing === "settled") finish();
      else if (drawing === "partial") calm = setTimeout(finish, quiet);
    };
    const observer = new MutationObserver(check);
    const cut = setTimeout(finish, timeout);
    if (signal?.aborted) return finish();
    signal?.addEventListener("abort", finish, { once: true });
    observer.observe(root, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["data-tile-state"],
    });
    check();
  });
}
