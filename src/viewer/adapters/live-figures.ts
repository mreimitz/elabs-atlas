/**
 * DG-474 milestone 5: the published viewer's way to the live figure runtime. A published page is
 * one file under a hash-only script policy, so nothing can be fetched: when the page shows a
 * figure model, the publisher puts the runtime (with the reference engine and three) inside the
 * page's one script, ahead of the viewer, as the global `AtlasLiveFigures`
 * (`viewerHtml`, `src/viewer/html.ts`). A page without a figure has no runtime: the figure, had
 * it one, would stay its still.
 */
import type * as LiveRuntime from "../../illustration/live/runtime.mjs";

/** The global the page's live figure code defines (`scripts/build-viewer.mjs`). */
export const LIVE_GLOBAL = "AtlasLiveFigures";

export function loadLiveRuntime(): Promise<typeof LiveRuntime> {
  const runtime = (globalThis as Record<string, unknown>)[LIVE_GLOBAL] as
    typeof LiveRuntime | undefined;
  return typeof runtime?.startLiveFigure === "function"
    ? Promise.resolve(runtime)
    : Promise.reject(new Error("This page carries no live figure runtime."));
}
