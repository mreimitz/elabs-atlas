import { isNavigation, json, logRequestFailed, logSafely } from "../http.mjs";
import {
  TransportError,
  managedCookies,
  publicError,
  redirect,
  serializeCookie,
  singleHeader,
} from "./transport.mjs";

/**
 * Where a browser lands after a sign-in that did not complete: the app shows
 * the fragment's explanation. A refusal (unknown or replayed attempt,
 * suspended, ineligible, guest or disabled account, another tenant, a
 * malformed callback) and an unavailable provider, directory or store are
 * told apart, nothing more: no reason, code or user data is in the URL.
 */
export const SIGN_IN_REFUSED = "/#signin-refused";
export const SIGN_IN_UNAVAILABLE = "/#signin-unavailable";

const unavailable = () =>
  new TransportError(
    503,
    "service-unavailable",
    "Managed services are unavailable.",
  );
const invalid = () =>
  new TransportError(400, "invalid-request", "Invalid request.");
const requireIdentity = (dependencies, ...methods) => {
  const identity = dependencies.identity;
  if (!methods.every((name) => typeof identity?.[name] === "function"))
    throw unavailable();
  return identity;
};
// Schema: maxLength 1024, pattern ^/(?!/)[^\\]*$. Printable ASCII only keeps
// the later Location header byte-exact; browsers percent-encode the rest.
const returnPathPattern = /^\/(?!\/)[\x21-\x5b\x5d-\x7e]{0,1023}$/;

function query(target) {
  const index = target.indexOf("?");
  return new URLSearchParams(index < 0 ? "" : target.slice(index + 1));
}

/**
 * GET /api/auth/login: 302 to Entra with a browser-bound login cookie.
 * Optional `returnPath`, and `consent=mail` for the consent sign-in that also
 * asks for delegated Mail.Send (invitation email, owner decision
 * 2026-10-11); nothing else is accepted.
 */
export async function beginLogin({ req, res, dependencies }) {
  const identity = requireIdentity(dependencies, "beginLogin");
  const params = query(req.url);
  if (
    [...params.keys()].some((key) => !["returnPath", "consent"].includes(key))
  )
    throw invalid();
  const values = params.getAll("returnPath"),
    consent = params.getAll("consent");
  if (values.length > 1 || consent.length > 1) throw invalid();
  if (consent.length && consent[0] !== "mail") throw invalid();
  const returnPath = values[0] ?? "/";
  if (!returnPathPattern.test(returnPath)) throw invalid();
  const login = await identity.beginLogin({
    returnPath,
    ...(consent.length ? { consent: "mail" } : {}),
  });
  const location = new URL(login.authorizationUrl);
  // An external provider is always https. Better Auth's sign-in page (DG-397)
  // is on the deployment's own origin, which production validation keeps
  // https; only the development harness serves that origin on loopback http.
  const ownOrigin =
    typeof identity.origin === "string" && location.origin === identity.origin;
  if (location.protocol !== "https:" && !ownOrigin) throw unavailable();
  redirect(req, res, 302, location.href, login.cookies.map(serializeCookie));
}

/**
 * GET /api/auth/callback: 303 to the stored same-origin return path. The
 * provider (or the development sign-in page) sends the browser here by
 * navigation, so a sign-in that did not complete also answers a browser
 * navigation with 303: to SIGN_IN_UNAVAILABLE when Atlas could not decide
 * (503: provider, directory, store or identity unavailable), otherwise to
 * SIGN_IN_REFUSED. Any other client keeps the contract's JSON error. Cookies
 * are never changed by a refusal, so a valid earlier session survives.
 */
export async function finishLogin({
  req,
  res,
  dependencies,
  logger,
  requestId,
}) {
  try {
    await completeSignIn({ req, res, dependencies, logger, requestId });
  } catch (error) {
    if (!isNavigation(req, "/api/auth/callback")) throw error;
    // A navigation answers with a redirect, not the 503 the app would log, so
    // the outage's cause is logged here (DG-61).
    const mapped = publicError(error);
    logRequestFailed(logger, {
      requestId,
      route: "auth-callback",
      status: mapped.status,
      code: mapped.code,
      error,
    });
    redirect(
      req,
      res,
      303,
      mapped.status >= 500 ? SIGN_IN_UNAVAILABLE : SIGN_IN_REFUSED,
    );
  }
}

async function completeSignIn({ req, res, dependencies, logger, requestId }) {
  const identity = requireIdentity(dependencies, "completeLogin");
  if (typeof identity.callbackUrl !== "function") throw unavailable();
  const cookies = managedCookies(req);
  try {
    const result = await identity.completeLogin({
      // Canonical configured origin, never the Host header.
      callbackUrl: identity.callbackUrl(req.url),
      bindingToken: cookies.login,
      previousSessionToken: cookies.session,
    });
    logSafely(logger, {
      event: "session-established",
      requestId,
      subjectId: result.actor.id,
    });
    redirect(
      req,
      res,
      303,
      result.returnPath,
      result.cookies.map(serializeCookie),
    );
  } catch (error) {
    logSafely(logger, {
      event: "login-refused",
      requestId,
      code:
        typeof error?.code === "string" && error.code.length <= 64
          ? error.code
          : "unknown",
    });
    throw error;
  }
}

/** GET /api/auth/csrf: eligible session plus cookie-bound CSRF validation. */
export async function getCsrf({ req, res, dependencies }) {
  const identity = requireIdentity(dependencies, "authenticate", "csrf");
  const origin = singleHeader(req, "origin");
  if (origin !== undefined && origin !== identity.origin)
    throw new TransportError(
      403,
      "csrf-invalid",
      "Request verification failed.",
    );
  const cookies = managedCookies(req);
  if (!cookies.session)
    throw new TransportError(
      401,
      "authentication-required",
      "Authentication is required.",
    );
  await identity.authenticate({ sessionToken: cookies.session });
  const result = await identity.csrf({
    sessionToken: cookies.session,
    csrfToken: cookies.csrf,
  });
  json(req, res, 200, { token: result.token });
}

/** POST /api/auth/logout: Origin + X-CSRF-Token + shared revocation, then 204. */
export async function logout({ req, res, dependencies, logger, requestId }) {
  const identity = requireIdentity(dependencies, "logout");
  const cookies = managedCookies(req);
  // The CSRF value comes only from the header; the cookie is never substituted.
  const csrfToken = singleHeader(req, "x-csrf-token");
  const origin = singleHeader(req, "origin");
  const result = await identity.logout({
    sessionToken: cookies.session,
    csrfToken,
    origin,
  });
  logSafely(logger, { event: "session-revoked", requestId });
  res.writeHead(204, { "Set-Cookie": result.cookies.map(serializeCookie) });
  res.end();
}
