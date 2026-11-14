/**
 * DG-226: the print page's side of the render service protocol v1 (the lead's shared interface,
 * "Service protocol v1"). The service loads `#story/<uuid>&print-pdf&render`, waits for
 * `document.documentElement.dataset.renderState` to become `"ready"` (or `"failed"`, with
 * `dataset.renderError`), then prints, screenshots each `[data-render-page]` or calls
 * `window.__atlasRender.measure()`.
 *
 * The state is `"loading"` while the page reads and draws; it is removed again when the page
 * goes away, so another route never inherits a stale `ready`.
 */
import type { MeasuredDiagnostic } from "../slide/slide-measure";

export type RenderState = "loading" | "ready" | "failed";

/** What `window.__atlasRender.measure()` answers: the measured rules over the slide pages. */
export interface RenderMeasure {
  readonly diagnostics: readonly MeasuredDiagnostic[];
}

export interface AtlasRenderApi {
  measure(): Promise<RenderMeasure>;
}

declare global {
  interface Window {
    __atlasRender?: AtlasRenderApi;
  }
}

/** Sets the page's render state; `error` (a short reason, never content) only with `failed`. */
export function setRenderState(state: RenderState, error?: string): void {
  const data = document.documentElement.dataset;
  data.renderState = state;
  if (state === "failed") data.renderError = error || "failed";
  else delete data.renderError;
}

/**
 * The short `renderError` code for a failure the page did not word itself: `http-<status>` for
 * a refused request (the managed client's errors carry the status), `network` for a request
 * that never got an answer, else `failed`. Never the error's message: that is the server's text.
 */
export function renderErrorCode(error: unknown): string {
  const status = (error as { status?: unknown } | null)?.status;
  if (typeof status === "number" && Number.isInteger(status))
    return `http-${status}`;
  if (error instanceof TypeError) return "network";
  return "failed";
}

/** Removes the state and the measure hook (the page left). */
export function clearRenderState(): void {
  const data = document.documentElement.dataset;
  delete data.renderState;
  delete data.renderError;
}

/** Offers `api` as `window.__atlasRender` until the returned function is called. */
export function exposeRenderApi(api: AtlasRenderApi): () => void {
  window.__atlasRender = api;
  return () => {
    if (window.__atlasRender === api) delete window.__atlasRender;
  };
}
