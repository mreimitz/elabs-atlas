import { RenderJobError } from "./render-jobs.mjs";
import { reasonForRenderStatus, renderReasonOf } from "./render-reasons.mjs";

/**
 * DG-382: what this deployment knows about its render service, for the render features'
 * refusal and for administrators (GET /api/v1/admin/render-service, Settings → About Atlas).
 *
 * `createRenderStatus({ status, service })`:
 * - `status` is composition's render status: `unconfigured`, `invalid`, `keys-required` or
 *   `configured` (render-service-client.mjs `renderServiceConfigFrom`, then composition).
 * - `service` is the render service client when one was composed (its `health()` asks the
 *   service's `GET /healthz`, bounded by its own 2 s timeout).
 *
 * Returns a frozen `{ state, absentReason, read }`:
 * - `state`: `not-configured`, `config-invalid`, `keys-required` or `configured`.
 * - `absentReason`: the render-reasons.mjs reason a render feature answers when its path was
 *   not composed (a configured service with a missing render path is `not-configured` too).
 * - `read({ signal }?)` → `{ configured, state, reachable, reason? }`: `reachable` is `null`
 *   unless the service is configured; then `true` when it answered ready, else `false` with
 *   the reason (`unreachable`, `browser-unavailable`, `wrong-endpoint`, ...). It has no side
 *   effect beyond the health request and never carries a URL, host, token or upstream text.
 */
const STATES = Object.freeze({
  unconfigured: "not-configured",
  invalid: "config-invalid",
  "keys-required": "keys-required",
  configured: "configured",
});

export function createRenderStatus({ status, service } = {}) {
  const state = STATES[status] ?? "not-configured";
  const health =
    state === "configured" && typeof service?.health === "function"
      ? service.health
      : null;
  const absentReason = reasonForRenderStatus(status);
  async function read({ signal } = {}) {
    if (state !== "configured")
      return { configured: false, state, reachable: null, reason: state };
    if (!health)
      return {
        configured: true,
        state,
        reachable: false,
        reason: "not-configured",
      };
    try {
      const answer = await health({ signal });
      if (answer?.ok === true && answer.ready === true)
        return { configured: true, state, reachable: true };
      // The service answered but its browser is not up.
      return {
        configured: true,
        state,
        reachable: false,
        reason: "browser-unavailable",
      };
    } catch (error) {
      return {
        configured: true,
        state,
        reachable: false,
        // A health request past its deadline is a service that could not be reached.
        reason:
          (error instanceof RenderJobError && renderReasonOf(error)) ||
          "unreachable",
      };
    }
  }
  return Object.freeze({ state, absentReason, read });
}
