/**
 * Personal sign-in (DG-397, identity kind `better-auth`): the requests behind the sign-in page
 * and the owner's passkey settings, without React, so their rules are tested on their own.
 *
 * The flow (docs/managed-identity.md, "Better Auth"): `GET /api/auth/login` creates the
 * browser-bound login attempt and sends the browser to `/sign-in?state=<state>`. The page
 * proves the person to the engine (email and password, a passkey, or Google), then opens the
 * bridge `GET /api/identity/better-auth/bridge?state=<state>`, which hands the person to
 * Atlas's own sign-in callback; that callback sends the browser on to the address it was
 * headed for (the attempt's return path) or to `/#signin-refused`.
 *
 * Every request is a same-origin `fetch` with a JSON body: the deployment's no-referrer policy
 * makes a form POST send `Origin: null`, which the adapter refuses. Engine messages never reach
 * the person: each answer becomes one of the plain sentences below.
 */
import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/browser";
import type { SsoProtocol } from "./sign-in-methods";

export const BETTER_AUTH_BASE = "/api/identity/better-auth";
/** Where `GET /api/auth/login` sends the browser on a personal sign-in deployment. */
export const PERSONAL_SIGN_IN_PATH = "/sign-in";

// The adapter's state: 32 random bytes, base64url (server/managed/identity-port/better-auth.mjs).
const STATE = /^[A-Za-z0-9_-]{43}$/;

export type PersonalSignInError =
  | "missing-fields"
  | "wrong-password"
  | "too-many-tries"
  | "passkey-cancelled"
  | "passkey-unknown"
  | "expired"
  | "unavailable";

export const PERSONAL_SIGN_IN_ERRORS: Readonly<
  Record<PersonalSignInError, string>
> = {
  "missing-fields": "Enter your email address and password.",
  "wrong-password":
    "That email address and password do not match. Check them and try again.",
  "too-many-tries": "Too many tries. Wait a few seconds, then try again.",
  "passkey-cancelled":
    "The passkey sign-in was cancelled. Try again, or sign in another way.",
  "passkey-unknown":
    "Atlas does not know this passkey. Sign in with your email and password.",
  expired: "This sign-in took too long. Start again.",
  unavailable:
    "Sign-in is temporarily unavailable. Try again in a few minutes.",
};

export type SignInOutcome =
  | { readonly ok: true; readonly next: string }
  | { readonly ok: false; readonly error: PersonalSignInError };

type Fetch = typeof fetch;
const defaultFetch: Fetch = (input, init) => globalThis.fetch(input, init);

/** Whether the page address is the personal sign-in page. */
export const isPersonalSignInPath = (pathname: string): boolean =>
  pathname === PERSONAL_SIGN_IN_PATH;

/** The login attempt's state: exactly one well-formed `state` parameter, otherwise `null`. */
export function signInStateFrom(search: string): string | null {
  const params = new URLSearchParams(search);
  const keys = [...params.keys()];
  if (keys.length !== 1 || keys[0] !== "state") return null;
  const state = params.get("state") ?? "";
  return STATE.test(state) ? state : null;
}

/** Where the browser goes once the engine has proven the person. */
export function bridgeUrl(state: string): string {
  return `${BETTER_AUTH_BASE}/bridge?state=${state}`;
}

/** The `code` of an error body (the engine's or Atlas's), if any. */
async function codeOf(response: Response): Promise<string | null> {
  try {
    const body: unknown = await response.json();
    return body && typeof body === "object" && "code" in body
      ? typeof body.code === "string"
        ? body.code
        : null
      : null;
  } catch {
    return null;
  }
}

/**
 * The plain sentence for a refused engine answer. `step` is the request that failed: a 401
 * from the password check is a wrong password, a 401 from the passkey check an unknown passkey.
 */
export function signInErrorFor(
  step: "password" | "passkey" | "google" | "sso",
  status: number,
  code: string | null,
): PersonalSignInError {
  if (status === 429) return "too-many-tries";
  if (step === "password" && (status === 400 || status === 401))
    return "wrong-password";
  if (step === "passkey") {
    if (code === "CHALLENGE_NOT_FOUND") return "expired";
    if (status === 400 || status === 401) return "passkey-unknown";
  }
  return "unavailable";
}

const jsonPost = (body: unknown): RequestInit => ({
  method: "POST",
  cache: "no-store",
  credentials: "same-origin",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

/** Email and password; on success the bridge is next. */
export async function signInWithPassword(
  {
    email,
    password,
    state,
  }: { email: string; password: string; state: string },
  fetchImpl: Fetch = defaultFetch,
): Promise<SignInOutcome> {
  const address = email.trim();
  if (!address || !password) return { ok: false, error: "missing-fields" };
  try {
    const response = await fetchImpl(
      `${BETTER_AUTH_BASE}/sign-in/email`,
      jsonPost({ email: address, password }),
    );
    if (response.ok) return { ok: true, next: bridgeUrl(state) };
    return {
      ok: false,
      error: signInErrorFor(
        "password",
        response.status,
        await codeOf(response),
      ),
    };
  } catch {
    return { ok: false, error: "unavailable" };
  }
}

/** Google: the engine answers the address of Google's sign-in, which the browser opens. */
export async function signInWithGoogle(
  state: string,
  fetchImpl: Fetch = defaultFetch,
): Promise<SignInOutcome> {
  try {
    const response = await fetchImpl(
      `${BETTER_AUTH_BASE}/sign-in/social`,
      jsonPost({ provider: "google", callbackURL: bridgeUrl(state) }),
    );
    if (!response.ok)
      return {
        ok: false,
        error: signInErrorFor(
          "google",
          response.status,
          await codeOf(response),
        ),
      };
    const body: unknown = await response.json();
    const url =
      body && typeof body === "object" && "url" in body ? body.url : null;
    if (typeof url !== "string") return { ok: false, error: "unavailable" };
    let target: URL;
    try {
      target = new URL(url);
    } catch {
      return { ok: false, error: "unavailable" };
    }
    if (target.protocol !== "https:")
      return { ok: false, error: "unavailable" };
    return { ok: true, next: target.href };
  } catch {
    return { ok: false, error: "unavailable" };
  }
}

/** This machine's loopback names, as `URL.hostname` and `location.hostname` spell them. */
const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

/** The host name of the page this runs on, or "" outside a browser. */
function pageHostname(): string {
  return typeof window === "undefined" ? "" : window.location.hostname;
}

/**
 * Where a sign-in start may send the browser: an https address, or plain http on this machine's
 * loopback only while the page itself is on loopback too (the development command's stand-in
 * identity provider). A deployment's page never sends the browser to plain http, even on
 * loopback; the server also refuses any other single sign-on address in production.
 */
function providerAddress(url: unknown, pageHost: string): string | null {
  if (typeof url !== "string") return null;
  let target: URL;
  try {
    target = new URL(url);
  } catch {
    return null;
  }
  if (target.protocol === "https:") return target.href;
  const loopback =
    LOOPBACK_HOSTS.includes(target.hostname) &&
    LOOPBACK_HOSTS.includes(pageHost);
  return target.protocol === "http:" && loopback ? target.href : null;
}

/**
 * Single sign-on (DG-399): one start with the provider ID the methods answer names (`oidc` or
 * `saml`, contract betterAuthSignInSso). The engine answers the address of the organization's
 * identity provider, which the browser opens; the provider sends the person back to the bridge.
 */
export async function signInWithSso(
  state: string,
  providerId: SsoProtocol,
  fetchImpl: Fetch = defaultFetch,
  pageHost: string = pageHostname(),
): Promise<SignInOutcome> {
  if (providerId !== "oidc" && providerId !== "saml")
    return { ok: false, error: "unavailable" };
  try {
    const response = await fetchImpl(
      `${BETTER_AUTH_BASE}/sign-in/sso`,
      jsonPost({ providerId, callbackURL: bridgeUrl(state) }),
    );
    if (!response.ok)
      return {
        ok: false,
        error: signInErrorFor("sso", response.status, await codeOf(response)),
      };
    const body: unknown = await response.json();
    const next = providerAddress(
      body && typeof body === "object" && "url" in body ? body.url : null,
      pageHost,
    );
    return next ? { ok: true, next } : { ok: false, error: "unavailable" };
  } catch {
    // A network failure or an answer that is not JSON.
    return { ok: false, error: "unavailable" };
  }
}

export type AuthenticationCeremony = (options: {
  optionsJSON: PublicKeyCredentialRequestOptionsJSON;
}) => Promise<AuthenticationResponseJSON>;

/**
 * A passkey: the engine's challenge, the browser's ceremony, the engine's check. A ceremony
 * that throws (cancelled, timed out, no passkey on this device) is "cancelled".
 */
export async function signInWithPasskey(
  state: string,
  ceremony: AuthenticationCeremony,
  fetchImpl: Fetch = defaultFetch,
): Promise<SignInOutcome> {
  let optionsJSON: PublicKeyCredentialRequestOptionsJSON;
  try {
    const response = await fetchImpl(
      `${BETTER_AUTH_BASE}/passkey/generate-authenticate-options`,
      { cache: "no-store", credentials: "same-origin" },
    );
    if (!response.ok)
      return {
        ok: false,
        error: signInErrorFor(
          "passkey",
          response.status,
          await codeOf(response),
        ),
      };
    optionsJSON =
      (await response.json()) as PublicKeyCredentialRequestOptionsJSON;
  } catch {
    return { ok: false, error: "unavailable" };
  }
  let answer: AuthenticationResponseJSON;
  try {
    answer = await ceremony({ optionsJSON });
  } catch {
    return { ok: false, error: "passkey-cancelled" };
  }
  // As the engine's own client sends it: the response without the extension results.
  const { clientExtensionResults: _unused, ...response } = answer;
  void _unused;
  try {
    const verified = await fetchImpl(
      `${BETTER_AUTH_BASE}/passkey/verify-authentication`,
      jsonPost({ response }),
    );
    if (verified.ok) return { ok: true, next: bridgeUrl(state) };
    return {
      ok: false,
      error: signInErrorFor("passkey", verified.status, await codeOf(verified)),
    };
  } catch {
    return { ok: false, error: "unavailable" };
  }
}

export type AddPasskeyError =
  "owner-only" | "cancelled" | "failed" | "unavailable";

export const ADD_PASSKEY_ERRORS: Readonly<Record<AddPasskeyError, string>> = {
  "owner-only": "Only the owner account can add a passkey.",
  cancelled: "Adding the passkey was cancelled.",
  failed: "The passkey was not added. Try again.",
  unavailable:
    "Passkeys cannot be added right now. Try again in a few minutes.",
};

export type RegistrationCeremony = (options: {
  optionsJSON: PublicKeyCredentialCreationOptionsJSON;
}) => Promise<RegistrationResponseJSON>;

/** Atlas's refusal of a registration request, in plain words. */
export function addPasskeyErrorFor(
  status: number,
  code: string | null,
): AddPasskeyError {
  if (status === 403 && code === "forbidden") return "owner-only";
  // The plugin refused a verified registration (DG-397 B2): start again.
  if (status === 403 && code === "passkey-refused") return "failed";
  if (status === 400) return "failed";
  return "unavailable";
}

/**
 * The signed-in owner adds a passkey (Atlas's own registration routes: the Atlas session, its
 * CSRF token and the owner check on the server; no engine session).
 */
export async function addPasskey(
  ceremony: RegistrationCeremony,
  fetchImpl: Fetch = defaultFetch,
): Promise<{ ok: true } | { ok: false; error: AddPasskeyError }> {
  let token: string;
  try {
    const csrf = await fetchImpl("/api/auth/csrf", {
      cache: "no-store",
      credentials: "same-origin",
    });
    const body: unknown = csrf.ok ? await csrf.json() : null;
    if (
      !body ||
      typeof body !== "object" ||
      !("token" in body) ||
      typeof body.token !== "string" ||
      !body.token
    )
      return { ok: false, error: "unavailable" };
    token = body.token;
  } catch {
    return { ok: false, error: "unavailable" };
  }
  const post = (path: string, body?: unknown): Promise<Response> =>
    fetchImpl(`${BETTER_AUTH_BASE}/passkey/${path}`, {
      method: "POST",
      cache: "no-store",
      credentials: "same-origin",
      headers:
        body === undefined
          ? { "X-CSRF-Token": token }
          : { "X-CSRF-Token": token, "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  let optionsJSON: PublicKeyCredentialCreationOptionsJSON;
  try {
    const response = await post("registration/options");
    if (!response.ok)
      return {
        ok: false,
        error: addPasskeyErrorFor(response.status, await codeOf(response)),
      };
    optionsJSON =
      (await response.json()) as PublicKeyCredentialCreationOptionsJSON;
  } catch {
    return { ok: false, error: "unavailable" };
  }
  let answer: RegistrationResponseJSON;
  try {
    answer = await ceremony({ optionsJSON });
  } catch {
    return { ok: false, error: "cancelled" };
  }
  const { clientExtensionResults: _unused, ...response } = answer;
  void _unused;
  try {
    const saved = await post("registration", { response });
    if (saved.ok) return { ok: true };
    return {
      ok: false,
      error: addPasskeyErrorFor(saved.status, await codeOf(saved)),
    };
  } catch {
    return { ok: false, error: "unavailable" };
  }
}

// --- DG-398: the links the emails carry, and "Forgot password" ---------------------------------
//
// An invitation link is `/sign-in#invitation=<invitation id>.<token>` (admin-services.mjs), a
// reset link `/sign-in#reset=<token>` (createEngineMessages in better-auth.mjs). The token stays
// in the fragment: the browser never sends a fragment to the server, and the page sends the
// token only in the one POST body that uses it, never in a query string and never to a log.

/** The minimum and maximum password length the engine accepts (better-auth.mjs). */
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

const INVITATION_LINK =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[A-Za-z0-9_-]{43}$/;
const RESET_TOKEN = /^[A-Za-z0-9_-]{16,64}$/;

export type SignInLink =
  | { readonly kind: "invitation"; readonly invitation: string }
  | { readonly kind: "reset"; readonly token: string };

/**
 * The link the page address carries in its fragment: `null` when it carries none (the ordinary
 * sign-in page), `"invalid"` when it names an invitation or reset whose value is malformed (a
 * link cut short by a mail program, for example).
 */
export function signInLinkFrom(hash: string): SignInLink | "invalid" | null {
  const match = /^#(invitation|reset)=(.*)$/s.exec(hash);
  if (!match) return null;
  let value: string;
  try {
    value = decodeURIComponent(match[2] ?? "");
  } catch {
    return "invalid";
  }
  if (match[1] === "invitation")
    return INVITATION_LINK.test(value)
      ? { kind: "invitation", invitation: value }
      : "invalid";
  return RESET_TOKEN.test(value) ? { kind: "reset", token: value } : "invalid";
}

export type LinkError =
  | "missing-email"
  | "password-short"
  | "password-long"
  | "password-mismatch"
  | "invitation-invalid"
  | "address-taken"
  | "account-unavailable"
  | "reset-invalid"
  | "reset-failed"
  | "too-many-tries";

export const LINK_ERRORS: Readonly<Record<LinkError, string>> = {
  "missing-email": "Enter your email address.",
  "password-short": `Choose a password of at least ${PASSWORD_MIN_LENGTH} characters.`,
  "password-long": `Choose a password of at most ${PASSWORD_MAX_LENGTH} characters.`,
  "password-mismatch": "The two passwords do not match.",
  "invitation-invalid":
    "This invitation link is not valid any more. Ask the person who invited you for a new one.",
  "address-taken":
    "This email address already has an Atlas account. Sign in instead.",
  "account-unavailable":
    "Your account could not be created right now. Try again in a few minutes.",
  "reset-invalid":
    "This reset link is not valid any more. Ask for a new one with Forgot password.",
  "reset-failed": "Your password was not changed. Try again in a few minutes.",
  "too-many-tries": PERSONAL_SIGN_IN_ERRORS["too-many-tries"],
};

/** A new password and its repetition: the plain-word problem, or `null` when they will do. */
export function newPasswordError(
  password: string,
  repeated: string,
): LinkError | null {
  if (password.length < PASSWORD_MIN_LENGTH) return "password-short";
  if (password.length > PASSWORD_MAX_LENGTH) return "password-long";
  if (password !== repeated) return "password-mismatch";
  return null;
}

/** The display name as the engine accepts it: control characters become spaces, then trimmed. */
export function displayNameOf(name: string): string {
  // eslint-disable-next-line no-control-regex
  return name.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
}

/**
 * Accepts an invitation: creates the person's account with the chosen password. On success the
 * answer names the address to sign in with (the invitation's own).
 */
export async function acceptInvitation(
  {
    invitation,
    password,
    name,
  }: { invitation: string; password: string; name: string },
  fetchImpl: Fetch = defaultFetch,
): Promise<
  | { readonly ok: true; readonly email: string }
  | { readonly ok: false; readonly error: LinkError }
> {
  const shown = displayNameOf(name);
  try {
    const response = await fetchImpl(
      `${BETTER_AUTH_BASE}/invitation/accept`,
      jsonPost({ invitation, password, ...(shown ? { name: shown } : {}) }),
    );
    if (response.ok) {
      const body: unknown = await response.json();
      const email =
        body && typeof body === "object" && "email" in body ? body.email : null;
      return typeof email === "string" && email
        ? { ok: true, email }
        : { ok: false, error: "account-unavailable" };
    }
    if (response.status === 409) return { ok: false, error: "address-taken" };
    if (response.status === 429) return { ok: false, error: "too-many-tries" };
    // 400 (an unknown, used, cancelled or wrong link; the page checked everything else) and
    // 404 (this deployment does not admit by invitation).
    if (response.status === 400 || response.status === 404)
      return { ok: false, error: "invitation-invalid" };
    return { ok: false, error: "account-unavailable" };
  } catch {
    return { ok: false, error: "account-unavailable" };
  }
}

/**
 * Asks for a reset link. The page shows the same confirmation whatever happens (owner decision
 * 2026-11-30: the answer is the same whatever the address), so this resolves without a result
 * and never throws; the server answers no sooner than its fixed floor for every address.
 */
export async function requestPasswordReset(
  email: string,
  fetchImpl: Fetch = defaultFetch,
): Promise<void> {
  try {
    await fetchImpl(
      `${BETTER_AUTH_BASE}/request-password-reset`,
      jsonPost({ email: email.trim() }),
    );
  } catch {
    // The same confirmation: nothing here may tell one address from another.
  }
}

/** Sets the new password with the reset link's token. */
export async function resetPassword(
  { token, newPassword }: { token: string; newPassword: string },
  fetchImpl: Fetch = defaultFetch,
): Promise<
  { readonly ok: true } | { readonly ok: false; readonly error: LinkError }
> {
  try {
    const response = await fetchImpl(
      `${BETTER_AUTH_BASE}/reset-password`,
      jsonPost({ token, newPassword }),
    );
    if (response.ok) return { ok: true };
    if (response.status === 429) return { ok: false, error: "too-many-tries" };
    // One 400 for any refused token; 404 where this deployment offers no reset.
    if (response.status === 400 || response.status === 404)
      return { ok: false, error: "reset-invalid" };
    return { ok: false, error: "reset-failed" };
  } catch {
    return { ok: false, error: "reset-failed" };
  }
}
