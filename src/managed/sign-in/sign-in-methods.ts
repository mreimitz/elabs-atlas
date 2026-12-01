/**
 * Which personal sign-in methods this deployment offers (DG-397). A deployment of the
 * `better-auth` identity kind answers `GET /api/identity/better-auth/methods` with 200
 * `{"google": boolean, "passkey": boolean, "password": boolean, "passwordReset": boolean,
 * "sso": "oidc" | "saml" | null}` (`passwordReset` since contract 1.36.0, DG-398; `sso` since
 * 1.48.0, DG-399, naming the protocol rather than a boolean since DG-399 D5; `password` since
 * 1.55.0, DG-509; an answer without any of them still reads). Any other answer (the foundation's 401 on a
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
   * Whether email and password are offered to everyone (contract 1.55.0, DG-509). `false`: they
   * are the owner's alone, and the page words its form for the owner and puts Google first.
   * Absent in an older answer, which means they are offered to everyone.
   */
  readonly password?: boolean;
  /**
   * Whether "Forgot password" works here (contract 1.36.0, DG-398): only with a usable system
   * sender. Absent in an older answer, which means it does not.
   */
  readonly passwordReset?: boolean;
  /**
   * The single sign-on protocol, `"oidc"` or `"saml"`, or `null` without single sign-on
   * (DG-399). While it is set, directory groups decide who gets in, so there is no invitation
   * link to hand out, and the sign-in page posts exactly this providerId. Absent in an older
   * answer, which means there is no single sign-on.
   */
  readonly sso?: SsoProtocol | null;
};

/** The single sign-on protocols the methods answer may name. */
export type SsoProtocol = "oidc" | "saml";

export const SIGN_IN_METHODS_URL = "/api/identity/better-auth/methods";

/** How long the gate waits for the answer before it shows the organization sign-in flow. */
export const SIGN_IN_METHODS_TIMEOUT_MS = 5000;

/** The keys an answer may carry besides `google` and `passkey`. */
const OPTIONAL_KEYS = ["password", "passwordReset", "sso"] as const;

/** The methods an answer names, or `null` when it is not exactly the contract's shape. */
export function parseSignInMethods(
  status: number,
  body: unknown,
): SignInMethods | null {
  if (status !== 200) return null;
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const record = body as Record<string, unknown>;
  const allowed = new Set<string>(["google", "passkey", ...OPTIONAL_KEYS]);
  if (!("google" in record) || !("passkey" in record)) return null;
  if (Object.keys(record).some((key) => !allowed.has(key))) return null;
  if (typeof record.google !== "boolean" || typeof record.passkey !== "boolean")
    return null;
  const methods: {
    google: boolean;
    passkey: boolean;
    password?: boolean;
    passwordReset?: boolean;
    sso?: SsoProtocol | null;
  } = { google: record.google, passkey: record.passkey };
  for (const key of ["password", "passwordReset"] as const) {
    if (!(key in record)) continue;
    const value = record[key];
    if (typeof value !== "boolean") return null;
    methods[key] = value;
  }
  if ("sso" in record) {
    const sso = record.sso;
    if (sso !== null && sso !== "oidc" && sso !== "saml") return null;
    methods.sso = sso;
  }
  return Object.freeze(methods);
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
