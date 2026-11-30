/**
 * Which personal sign-in methods this deployment offers (DG-397). A deployment of the
 * `better-auth` identity kind answers `GET /api/identity/better-auth/methods` with 200
 * `{"google": boolean, "passkey": boolean, "passwordReset": boolean}` (the last key since
 * contract 1.36.0, DG-398; an answer without it still reads). Any other answer (the foundation's 401 on a
 * deployment without the adapter, a 404 or 503, a malformed body, a network failure or no answer
 * within five seconds) means "not personal
 * sign-in": the screens keep the organization sign-in flow and wording.
 *
 * The gate asks once, when the page loads and before the session-end watch wraps `fetch`
 * (`session-end.ts`): on a deployment without the adapter the path answers 401, which the
 * watch would otherwise take for an ended session. Everything else reads the answer from
 * `useSignInMethods`.
 */
import { createContext, useContext } from "react";

export type SignInMethods = {
  readonly google: boolean;
  readonly passkey: boolean;
  /**
   * Whether "Forgot password" works here (contract 1.36.0, DG-398): only with a usable system
   * sender. Absent in an older answer, which means it does not.
   */
  readonly passwordReset?: boolean;
};

export const SIGN_IN_METHODS_URL = "/api/identity/better-auth/methods";

/** How long the gate waits for the answer before it shows the organization sign-in flow. */
export const SIGN_IN_METHODS_TIMEOUT_MS = 5000;

/** The methods an answer names, or `null` when it is not exactly the contract's shape. */
export function parseSignInMethods(
  status: number,
  body: unknown,
): SignInMethods | null {
  if (status !== 200) return null;
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const record = body as Record<string, unknown>;
  const keys = Object.keys(record).sort().join(",");
  if (keys !== "google,passkey" && keys !== "google,passkey,passwordReset")
    return null;
  if (typeof record.google !== "boolean" || typeof record.passkey !== "boolean")
    return null;
  if ("passwordReset" in record) {
    if (typeof record.passwordReset !== "boolean") return null;
    return Object.freeze({
      google: record.google,
      passkey: record.passkey,
      passwordReset: record.passwordReset,
    });
  }
  return Object.freeze({ google: record.google, passkey: record.passkey });
}

/** Asks the server; never throws, and gives up (no methods) after `SIGN_IN_METHODS_TIMEOUT_MS`. */
export async function loadSignInMethods(
  fetchImpl: typeof fetch = (input, init) => globalThis.fetch(input, init),
): Promise<SignInMethods | null> {
  try {
    const response = await fetchImpl(SIGN_IN_METHODS_URL, {
      cache: "no-store",
      credentials: "same-origin",
      signal: AbortSignal.timeout(SIGN_IN_METHODS_TIMEOUT_MS),
    });
    if (response.status !== 200) return null;
    return parseSignInMethods(response.status, await response.json());
  } catch {
    return null;
  }
}

let asked: Promise<SignInMethods | null> | null = null;

/** The page's one question (React's development double mount asks once too). */
export function signInMethods(): Promise<SignInMethods | null> {
  asked ??= loadSignInMethods();
  return asked;
}

/** Test seam: forget the page's answer. */
export function resetSignInMethodsForTests(): void {
  asked = null;
}

const SignInMethodsContext = createContext<SignInMethods | null>(null);

/** The gate's answer; `null` until it arrived and on every deployment without personal sign-in. */
export function useSignInMethods(): SignInMethods | null {
  return useContext(SignInMethodsContext);
}

/** The gate provides the answer; tests provide their own. */
export const SignInMethodsProvider = SignInMethodsContext.Provider;
