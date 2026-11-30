/**
 * DG-474 milestone 5: how a host (the canvas's figure node, the published viewer) reaches the
 * live figure runtime: one dynamic import, so a page that draws no figure loads neither the
 * runtime nor, through it (`load.mjs`), the reference engine and three. A failed load is
 * forgotten, so the next figure tries again. The published viewer swaps this module for its own
 * (`src/viewer/adapters/live-figures.ts`): there the runtime is inside the page.
 */
let loading = null;

/** The live figure runtime (`runtime.mjs`), loaded once. */
export function loadLiveRuntime() {
  loading ??= import("./runtime.mjs").catch((error) => {
    loading = null;
    throw error;
  });
  return loading;
}
