import { StoreError } from "./store-errors.mjs";

/**
 * Delegated directory access with no Microsoft sign-in of the acting person
 * held in memory or stored (owner decision 2026-10-21): nothing to read the
 * directory with, so search, sharing and ownership changes need a fresh
 * sign-in rather than a retry. A held token that cannot be redeemed now
 * (network, Graph outage) stays `identity-unavailable`.
 */
export const DIRECTORY_SIGN_IN_REQUIRED = "directory-sign-in-required";

// Store preserves this sanitized typed domain error through transaction rollback.
// `options.cause` keeps the failure an `identity-unavailable` replaced, for the
// request-failed log (DG-61); it is non-enumerable and never reaches a response.
export class IdentityError extends StoreError {
  constructor(code, options) {
    super(code, options);
    this.name = "IdentityError";
    this.code = code;
    // `session-read-only` is the G-REVOCATION grace refusal of a mutation
    // (service-context.mjs). It is a 503 like an identity outage but is
    // published under its own code so clients can tell "reads work, writes
    // wait" from "nothing works"; it carries no evidence time or cause.
    // `consent-required` (owner decision 2026-10-11): an operation needs a
    // Microsoft permission the person has not granted Atlas yet (delegated
    // Mail.Send for an invitation email); the consent sign-in grants it.
    this.status =
      code === "identity-unavailable" || code === "session-read-only"
        ? 503
        : code === "csrf-invalid" ||
            code === "consent-required" ||
            code === DIRECTORY_SIGN_IN_REQUIRED
          ? 403
          : 401;
  }
}

/**
 * True for `directory-sign-in-required`. Services that turn any directory
 * failure into an outage pass this one through, so the person learns to
 * sign in again instead of retrying.
 */
export const directorySignInRequired = (error) =>
  error instanceof IdentityError && error.code === DIRECTORY_SIGN_IN_REQUIRED;
