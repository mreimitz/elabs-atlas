/**
 * DG-419 (RS-36 contract B7): why a render feature answered 503 `render-unavailable`. Each
 * reason names the one precondition that failed, never a value (no URL, token, host or
 * message), so it may reach the structured log (error-chain.mjs `reason`) and the story (verb render)
 * refusal (`reason`, with advice) alike.
 *
 * - `not-configured`: the web server has no render service (`ATLAS_RENDER_SERVICE_URL` and
 *   `ATLAS_RENDER_SERVICE_TOKEN` unset), or no render path was composed.
 * - `config-invalid`: they are set, but the URL is not an `http(s)` origin without a path or
 *   the token is not 32 to 512 visible ASCII characters (a trailing newline or space included).
 * - `keys-required`: they are valid, but the cursor keyring, the identity configuration or the
 *   store the render grants need is missing.
 * - `unreachable`: the service could not be reached (DNS, refused or reset connection, TLS).
 * - `browser-unavailable`: the service answered 503: its browser is not up.
 * - `token-rejected`: the service answered 401: the two sides hold different tokens.
 * - `wrong-endpoint`: the service answered 404, 405 or a redirect: the URL names another
 *   service (or an ingress that redirects).
 * - `cancelled`: the caller went away while the job ran.
 *
 * This module imports nothing, so error-chain.mjs may read the list without a cycle.
 */
export const RENDER_UNAVAILABLE_REASONS = Object.freeze([
  "not-configured",
  "config-invalid",
  "keys-required",
  "unreachable",
  "browser-unavailable",
  "token-rejected",
  "wrong-endpoint",
  "cancelled",
]);

/**
 * DG-382: the reasons that mean this deployment has no usable render service. Retrying never
 * cures them, so every render feature answers them with `retryable: false` and no
 * `Retry-After`; a busy or unreachable service stays retryable.
 */
export const RENDER_SETUP_REASONS = Object.freeze([
  "not-configured",
  "config-invalid",
  "keys-required",
]);

/**
 * DG-382: the public message of a `render-unavailable` answer for each RENDER_SETUP_REASONS
 * reason. None names a value of the deployment (no URL, host, token or setting).
 */
export const RENDER_SETUP_MESSAGES = Object.freeze({
  "not-configured": "This deployment has no render service",
  "config-invalid": "This deployment's render service settings are not valid",
  "keys-required":
    "This deployment's render service is missing the keys it needs",
});

/** The reason a render service whose composition status is `status` cannot run a job. */
export const reasonForRenderStatus = (status) =>
  status === "invalid"
    ? "config-invalid"
    : status === "keys-required"
      ? "keys-required"
      : "not-configured";

/** The RENDER_UNAVAILABLE_REASONS reason of `error` or one of its causes (at most five). */
export function renderReasonOf(error) {
  let link = error;
  for (let depth = 0; depth < 5 && link && typeof link === "object"; depth++) {
    try {
      if (
        typeof link.reason === "string" &&
        RENDER_UNAVAILABLE_REASONS.includes(link.reason)
      )
        return link.reason;
      link = link.cause;
    } catch {
      return undefined;
    }
  }
  return undefined;
}
