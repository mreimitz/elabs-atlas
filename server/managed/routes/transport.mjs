import { createHash } from "node:crypto";
import { IdentityError } from "../identity-errors.mjs";

/** Exact cookie names from schema `x-managed-cookies`. */
export const COOKIE_NAMES = Object.freeze({
  session: "__Host-atlas_session",
  csrf: "__Host-atlas_csrf",
  login: "__Host-atlas_login",
});
const managedNames = new Set(Object.values(COOKIE_NAMES));
const cookieValue = /^[A-Za-z0-9_-]{0,512}$/;

/**
 * A public failure. `options.cause` (the standard Error option, so
 * non-enumerable) keeps the internal failure it replaced for the
 * `request-failed` log; `publicError` never reads it.
 */
export class TransportError extends Error {
  constructor(status, code, message, options) {
    super(message, options);
    this.name = "TransportError";
    this.status = status;
    this.code = code;
  }
}
const ambiguous = () =>
  new TransportError(400, "invalid-request", "Invalid request.");

// RFC 6265 cookie-string whitespace is SP/HTAB only. String#trim would also
// strip NBSP, line separators and BOM, turning a look-alike name into ours.
const trimWhitespace = (value) => value.replace(/^[ \t]+|[ \t]+$/g, "");

/**
 * DG-226 render grant (render-grant.mjs): a request the grant gate admitted
 * (it carried no managed cookie) presents a per-request random stand-in for
 * the session cookie, which only that request's grant-scoped identity
 * accepts. The binding lives as long as the request object.
 */
const renderGrantBindings = new WeakMap();
const standInValue = /^[A-Za-z0-9_-]{43}$/;
export function bindRenderGrantRequest(req, standIn) {
  if (
    !req ||
    typeof req !== "object" ||
    typeof standIn !== "string" ||
    !standInValue.test(standIn) ||
    renderGrantBindings.has(req)
  )
    throw new Error("Invalid render grant binding.");
  renderGrantBindings.set(req, standIn);
}

/**
 * Reads only the managed cookies. A repeated managed name (for example a
 * second cookie planted by another path or origin) is ambiguous and refused
 * instead of guessing which value is authoritative.
 */
export function managedCookies(req) {
  const standIn = renderGrantBindings.get(req);
  if (standIn !== undefined)
    return { session: standIn, csrf: undefined, login: undefined };
  const headers = req.headersDistinct?.cookie ?? [];
  const found = {};
  for (const header of headers)
    for (const part of header.split(";")) {
      const index = part.indexOf("=");
      if (index < 0) continue;
      const name = trimWhitespace(part.slice(0, index));
      if (!managedNames.has(name)) continue;
      if (Object.hasOwn(found, name)) throw ambiguous();
      found[name] = trimWhitespace(part.slice(index + 1));
    }
  return {
    session: found[COOKIE_NAMES.session] || undefined,
    csrf: found[COOKIE_NAMES.csrf] || undefined,
    login: found[COOKIE_NAMES.login] || undefined,
  };
}

/** A single header value or undefined; repeated values are ambiguous. */
export function singleHeader(req, name) {
  const values = req.headersDistinct?.[name];
  if (!values) return undefined;
  if (values.length !== 1) throw ambiguous();
  return values[0];
}

/**
 * DG-279: the strong validator of a read's JSON answer, the SHA-256 of the exact text sent.
 * DG-338: also the validator of the conditional `/api/v1` reads. It is computed from the body
 * this reader was just authorized to see, so it covers every part that varies by reader.
 */
export const answerTag = (text) =>
  `"${createHash("sha256").update(text).digest("hex")}"`;

/**
 * A 200 JSON answer carrying its `ETag`, or 304 with no body when the request's single
 * `If-None-Match` names exactly that tag. Call it only after authorization: a refused read
 * never reaches it, so a reader without access gets the refusal whatever tag they send.
 * `etag` defaults to `answerTag` of the serialized payload; a caller passing its own must
 * guarantee the same meaning (equal tag only when the body would be byte-identical).
 * `Cache-Control: no-store` from the response defaults stays on both answers.
 */
export function answerConditionally(req, res, payload, etag) {
  const text = payload === undefined ? undefined : JSON.stringify(payload);
  const tag = etag ?? answerTag(text);
  if (singleHeader(req, "if-none-match") === tag) {
    res.writeHead(304, { ETag: tag });
    return res.end();
  }
  res.writeHead(200, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(text),
    ETag: tag,
  });
  res.end(req.method === "HEAD" ? undefined : text);
}

/** Serializes identity cookie descriptors without dropping any attribute. */
export function serializeCookie(descriptor) {
  if (
    !descriptor ||
    !managedNames.has(descriptor.name) ||
    typeof descriptor.value !== "string" ||
    !cookieValue.test(descriptor.value) ||
    descriptor.path !== "/" ||
    descriptor.secure !== true ||
    descriptor.domain !== undefined ||
    !["Lax", "Strict"].includes(descriptor.sameSite) ||
    !Number.isSafeInteger(descriptor.maxAge) ||
    descriptor.maxAge < 0
  )
    throw new TransportError(
      503,
      "service-unavailable",
      "Managed services are unavailable.",
    );
  const parts = [
    `${descriptor.name}=${descriptor.value}`,
    "Path=/",
    `Max-Age=${descriptor.maxAge}`,
  ];
  if (descriptor.maxAge === 0)
    parts.push("Expires=Thu, 01 Jan 1970 00:00:00 GMT");
  parts.push("Secure");
  if (descriptor.httpOnly === true) parts.push("HttpOnly");
  parts.push(`SameSite=${descriptor.sameSite}`);
  return parts.join("; ");
}

/** Cookie descriptors that clear the local session after a definitive denial. */
export const clearedSessionCookies = () =>
  [COOKIE_NAMES.session, COOKIE_NAMES.csrf].map((name) =>
    serializeCookie({
      name,
      value: "",
      path: "/",
      secure: true,
      httpOnly: true,
      sameSite: "Lax",
      maxAge: 0,
    }),
  );

/** Redirect with an empty bounded body; Location is a server-validated target. */
export function redirect(req, res, status, location, cookies = []) {
  res.writeHead(status, {
    Location: location,
    ...(cookies.length ? { "Set-Cookie": cookies } : {}),
    "Content-Length": 0,
  });
  res.end();
}

const messages = {
  "authentication-required": [401, "Authentication is required."],
  "csrf-invalid": [403, "Request verification failed."],
  // Sign in again through GET /api/auth/login?consent=mail to allow it.
  "consent-required": [
    403,
    "Microsoft has not yet allowed Atlas to send email for you.",
  ],
  // Sign in again through GET /api/auth/login.
  "directory-sign-in-required": [
    403,
    "Atlas needs you to sign in again before it can look people up in the Microsoft directory.",
  ],
  "capacity-exceeded": [429, "Request limit was exceeded."],
  "invalid-request": [400, "Invalid request."],
  // G-REVOCATION grace: a mutation refused while the session is read-only.
  "session-read-only": [
    503,
    "The session is read-only until identity can be verified again.",
  ],
};
const unavailable = [503, "Managed services are unavailable."];

/**
 * The sentences of an outage whose cause is known (owner report 2026-10-21:
 * one generic sentence hid what failed). Each names the part that failed,
 * never its content; the code stays `service-unavailable`.
 */
export const OUTAGE_MESSAGES = Object.freeze({
  busy: "Another change to the same items was being saved at the same moment. Try again.",
  // A statement ran past its time limit (PostgreSQL 57014): a long read or a
  // slow database, not a clash with another save.
  timeout: "This took too long to answer. Try again, or narrow the request.",
  database: "Atlas could not reach its database. Try again in a moment.",
  directory:
    "Atlas could not reach the Microsoft directory. Try again in a moment.",
  // Publishing: an item draws with an icon this release no longer has.
  icon: "Something being published uses an icon this version of Atlas no longer has, so it cannot be published.",
});

/**
 * Which part failed, from the `.cause` chain (at most five links, the same
 * bound as the `request-failed` log): a store failure anywhere in the chain
 * wins over the identity error that wrapped it. Null when none is known.
 */
export function outageKind(error) {
  let identity = false;
  let link = error;
  for (let depth = 0; depth < 5 && link && typeof link === "object"; depth++) {
    let name, code;
    try {
      ({ name, code } = link);
    } catch {
      return null;
    }
    if (name === "StoreError" || name === "ManagedReadError") {
      if (code === "transaction-retry-required")
        return timedOut(link.cause, depth + 1) ? "timeout" : "busy";
      if (code === "store-unavailable") return "database";
      if (code === "catalog-icon-missing") return "icon";
    }
    if (name === "IdentityError" && code === "identity-unavailable")
      identity = true;
    try {
      link = link.cause;
    } catch {
      break;
    }
  }
  return identity ? "directory" : null;
}

/**
 * Whether the rest of the chain, within the same five links, holds a
 * statement timeout (PostgreSQL 57014). The store maps it to
 * `transaction-retry-required` so callers retry it; only the sentence differs.
 */
function timedOut(link, depth) {
  for (; depth < 5 && link && typeof link === "object"; depth++) {
    try {
      if (link.code === "57014") return true;
      link = link.cause;
    } catch {
      return false;
    }
  }
  return false;
}

/** The public sentence of a 503: the known part that failed, else generic. */
const outageMessage = (error) =>
  OUTAGE_MESSAGES[outageKind(error)] ?? unavailable[1];

/**
 * Maps internal identity/read/transport errors to the public non-leaking
 * `{error,code,requestId}` shape. Unknown failures are 503 with no details;
 * a known failing part (`outageKind`) is named in the sentence.
 */
export function publicError(error) {
  if (error instanceof TransportError)
    return {
      status: error.status,
      code: error.code,
      message:
        error.code === "service-unavailable" && error.message === unavailable[1]
          ? outageMessage(error.cause)
          : error.message,
      ...(error.problems ? { problems: error.problems } : {}),
      // DG-343: a named refusal rule (routes/domain.mjs `withRule`).
      ...(typeof error.rule === "string" ? { rule: error.rule } : {}),
      // DG-610: copied field by field where the answer is written (http.mjs `failure`).
      ...(error.brandRefusal ? { brandRefusal: error.brandRefusal } : {}),
    };
  const code =
    error instanceof IdentityError ||
    error?.name === "ManagedReadError" ||
    error?.name === "IdentityError"
      ? error.code
      : undefined;
  if (code === "invalid-input") return publicError(ambiguous());
  const known = messages[code];
  if (known) return { status: known[0], code, message: known[1] };
  return {
    status: unavailable[0],
    code: "service-unavailable",
    message: outageMessage(error),
  };
}
