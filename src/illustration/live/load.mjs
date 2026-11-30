/**
 * DG-474: the app's one way to the live figure runtime. The engine and three load only here, on
 * demand, through a dynamic import, so no entry chunk carries them (proved by
 * `scripts/tests/illustration-live-boundary.test.mjs`). A failed load is forgotten, so the next
 * call tries again.
 */
let loading = null;

/** The live figure module (`mount.mjs`), loaded once. */
export function loadLiveFigures() {
  loading ??= import("./mount.mjs").catch((error) => {
    loading = null;
    throw error;
  });
  return loading;
}
