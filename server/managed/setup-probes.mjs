import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { Readable } from "node:stream";
import * as oidc from "openid-client";
import {
  AddressRefusedError,
  checkedHostAddress,
  pinnedLookup,
  probeAddressPolicy,
  systemResolve,
} from "./address-guard.mjs";
import { smtpClient } from "./mail-smtp.mjs";
import { productName } from "./organization.mjs";
import {
  createSsoProbe,
  SAML_ACS_PATH,
  SSO_CALLBACK_PATH,
  ssoGroupDecision,
} from "./identity-port/better-auth.mjs";

/**
 * DG-401 slice B: the setup wizard's connection tests, the only network the
 * setup routes reach.
 *
 * A test sign-in is a real OpenID Connect sign-in with the draft's values
 * (state, nonce and PKCE, as identity.mjs), against the provider's own hosts
 * only: every request (discovery, token, keys) goes through a transport that
 * refuses any other origin, never follows a redirect and bounds the response
 * at 1 MiB, and the discovered endpoints must sit on those hosts too. It
 * returns to the address a real sign-in uses (owner lead decision
 * 2026-11-30), which the provider already has registered, so passing the test
 * also proves the redirect registration.
 *
 * DG-399 D2 and D3: enterprise single sign-on is tested too. Over OIDC the
 * same exchange runs against the issuer's own origin only (owner decision
 * 2026-12-01, Q7: discovered endpoints on another host are refused, as the
 * engine refuses them), with the client authentication the engine picks
 * from discovery. Over SAML a probe instance of the sign-in engine
 * (better-auth.mjs createSsoProbe, owner decision Q6) builds the request
 * and validates the answer the identity provider posts back. Either way a
 * pass says in plain words what the mapped groups decide (admitted,
 * administrator or refused); a tester in no mapped group still passes
 * (owner decision Q2). The issuer or entry point must be https; only
 * `allowLoopbackIssuer` (the development server's, never the production
 * composition's) also accepts plain http on 127.0.0.1.
 *
 * A test email goes to the SMTP server the draft names: any host the holder
 * of the setup session chooses (docs/managed-platform-contract.md, Setup
 * wizard, notes that reach), within the address guard below.
 *
 * DG-64 S3a, the address guard: every connection a test opens resolves its
 * host here, checks every resolved address (address-guard.mjs
 * probeAddressPolicy) and connects to the checked one only (a pinned
 * lookup for the sign-in fetch, the checked address for SMTP), so a second
 * DNS answer cannot swap it. Loopback, link-local and cloud metadata,
 * unspecified, multicast and reserved addresses, and the IPv6 forms that
 * carry one, are always refused; private networks only when
 * `privateNetworks` is `deny` (ATLAS_PROBE_PRIVATE_NETWORKS). Loopback is
 * allowed for the sign-in fetch only with `allowLoopbackIssuer`, and for
 * the SMTP test when private networks are. A refused address is a failure
 * with one fixed sentence; no answer of the remote server is ever echoed
 * beyond a known code. The `fetch` seam replaces the whole sign-in network,
 * guard included (the development server's stand-in providers and the
 * tests); production composition never passes it.
 *
 * A result is a ProbeResult: `{ kind: "success", message }` or
 * `{ kind: "failure", message, providerCode? }`, `message` one plain sentence.
 */

/** Where a sign-in returns: Microsoft Entra (identity.mjs callbackUrl). */
export const ENTRA_CALLBACK_PATH = "/api/auth/callback";
/** Where Google returns (identity-port/better-auth.mjs GOOGLE_CALLBACK_PATH). */
export const GOOGLE_CALLBACK_PATH = "/api/identity/better-auth/callback/google";

const MAX_RESPONSE_BYTES = 1048576;
const PROVIDER_CODE = /^[A-Za-z0-9_.-]{1,64}$/;

/** Each provider's hosts, issuer, scope, return path and name. */
export const SIGN_IN_PROVIDERS = Object.freeze({
  entra: Object.freeze({
    label: "Microsoft Entra",
    origins: Object.freeze(["https://login.microsoftonline.com"]),
    issuer: ({ tenantId }) =>
      `https://login.microsoftonline.com/${tenantId}/v2.0`,
    scope: "openid profile",
    callbackPath: ENTRA_CALLBACK_PATH,
  }),
  "better-auth": Object.freeze({
    label: "Google",
    origins: Object.freeze([
      "https://accounts.google.com",
      "https://oauth2.googleapis.com",
      "https://www.googleapis.com",
      "https://openidconnect.googleapis.com",
    ]),
    issuer: () => "https://accounts.google.com",
    scope: "openid email profile",
    callbackPath: GOOGLE_CALLBACK_PATH,
  }),
  // DG-399: the organization's own provider. `connection.sso` is the
  // single sign-on setting in identity-config.mjs's shape; its only host
  // is the issuer's origin. Over SAML the provider posts its answer to
  // `samlCallbackPath` instead (setup.mjs setupCallback).
  "enterprise-sso": Object.freeze({
    label: "the identity provider",
    origins: ({ sso }) => [
      new URL(sso.protocol === "saml" ? sso.entryPoint : sso.issuer).origin,
    ],
    issuer: ({ sso }) => sso.issuer,
    scope: "openid email profile",
    callbackPath: SSO_CALLBACK_PATH,
    samlCallbackPath: SAML_ACS_PATH,
  }),
});

/** A provider's own origins for `connection`. */
const originsOf = (provider, connection) =>
  typeof provider.origins === "function"
    ? provider.origins(connection)
    : provider.origins;

/**
 * A discovered endpoint as the engine reads it (@better-auth/sso
 * normalizeUrl): an absolute http(s) address as is, otherwise a path under
 * the issuer's path on the issuer's origin.
 */
function engineEndpoint(value, issuer) {
  if (typeof value !== "string" || value === "") throw new TypeError(value);
  const web = (url) => url.protocol === "http:" || url.protocol === "https:";
  try {
    const absolute = new URL(value);
    if (web(absolute)) return absolute;
  } catch {
    // Not absolute: resolved against the issuer below.
  }
  const base = new URL(issuer);
  const resolved = new URL(
    `${base.pathname.replace(/\/+$/, "")}/${value.replace(/^\/+/, "")}`,
    base.origin,
  );
  if (!web(resolved)) throw new TypeError(value);
  return resolved;
}

/** A sentence that starts with a provider's label. */
const sentence = (label) => `${label[0].toUpperCase()}${label.slice(1)}`;

/** Whether `connection` is enterprise single sign-on over SAML. */
export const samlConnection = (connection) =>
  connection?.provider === "enterprise-sso" &&
  connection.sso?.protocol === "saml";

/** A request to a host outside a provider's own, or an oversized answer. */
export class ProbeLimitError extends Error {
  constructor(message) {
    super(message);
    this.name = "ProbeLimitError";
  }
}

/** A single sign-on setting the test cannot use, as one plain sentence. */
class ProbeSettingError extends Error {
  constructor(message) {
    super(message);
    this.name = "ProbeSettingError";
  }
}

/**
 * A fetch limited to `origins`: no redirect, no credentials in the address,
 * at most 1 MiB read. `fetchImpl` is the network (a test seam; the
 * address-guarded guardedFetch by default).
 */
export function limitedFetch(origins, fetchImpl = guardedFetch()) {
  return async (url, options) => {
    const target = new URL(url);
    if (!origins.includes(target.origin) || target.username || target.password)
      throw new ProbeLimitError(`refused-host ${target.origin}`);
    const response = await fetchImpl(target.href, {
      ...options,
      redirect: "error",
    });
    const reader = response.body?.getReader();
    const chunks = [];
    let size = 0;
    if (reader)
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.length;
          if (size > MAX_RESPONSE_BYTES)
            throw new ProbeLimitError("response-too-large");
          chunks.push(value);
        }
      } finally {
        await reader.cancel().catch(() => {});
      }
    return new Response(chunks.length ? Buffer.concat(chunks) : null, {
      status: response.status,
      headers: response.headers,
    });
  };
}

/**
 * The connection tests' sign-in network (DG-64 S3a): a fetch over node's
 * http(s) that resolves the host with `resolve`, refuses it as a whole when
 * `allowed` refuses any of its addresses (AddressRefusedError) and connects
 * to the checked address only (pinnedLookup). No connection reuse, no
 * redirect (a 3xx with a location is a ProbeLimitError), no compression
 * (`identity` only). `request` is `{ "http:": fn, "https:": fn }` with the
 * `http.request` signature.
 */
export function guardedFetch({
  resolve = systemResolve,
  request = { "http:": httpRequest, "https:": httpsRequest },
  allowed = probeAddressPolicy(),
} = {}) {
  return async (href, init = {}) => {
    const url = new URL(href);
    const send = request[url.protocol];
    if (typeof send !== "function") throw new ProbeLimitError("refused-scheme");
    const signal = init.signal ?? undefined;
    signal?.throwIfAborted();
    const host = url.hostname.replace(/^\[|\]$/g, "");
    const target = await Promise.race([
      checkedHostAddress(host, { resolve, allowed }),
      ...(signal
        ? [
            new Promise((_, reject) =>
              signal.addEventListener("abort", () => reject(signal.reason), {
                once: true,
              }),
            ),
          ]
        : []),
    ]);
    const headers = Object.fromEntries(new Headers(init.headers ?? {}));
    let body = init.body ?? undefined;
    if (body instanceof URLSearchParams) {
      headers["content-type"] ??=
        "application/x-www-form-urlencoded;charset=UTF-8";
      body = body.toString();
    } else if (body instanceof ArrayBuffer) body = Buffer.from(body);
    else if (
      body !== undefined &&
      typeof body !== "string" &&
      !(body instanceof Uint8Array)
    )
      throw new TypeError("Unsupported request body.");
    if (body !== undefined)
      headers["content-length"] = String(Buffer.byteLength(body));
    headers["accept-encoding"] = "identity";
    const method = (init.method ?? "GET").toUpperCase();
    return new Promise((done, fail) => {
      const req = send(
        {
          protocol: url.protocol,
          hostname: host,
          port: url.port || (url.protocol === "https:" ? 443 : 80),
          path: `${url.pathname}${url.search}`,
          method,
          headers,
          agent: false,
          signal,
          lookup: pinnedLookup(target.address, target.family),
          ...(isIP(host) ? {} : { servername: host }),
          maxHeaderSize: 16384,
        },
        (response) => {
          const status = response.statusCode ?? 0;
          const encoding = String(response.headers["content-encoding"] ?? "")
            .trim()
            .toLowerCase();
          const refuse = (reason) => {
            response.destroy();
            fail(new ProbeLimitError(reason));
          };
          if (status >= 300 && status < 400 && response.headers.location)
            return refuse("redirect");
          if (status < 200 || status > 599) return refuse("status");
          if (encoding && encoding !== "identity") return refuse("encoding");
          const answer = new Headers();
          for (const [name, value] of Object.entries(response.headers))
            for (const one of [value].flat())
              if (typeof one === "string") answer.append(name, one);
          const empty = method === "HEAD" || [204, 205, 304].includes(status);
          if (empty) response.resume();
          done(
            new Response(empty ? null : Readable.toWeb(response), {
              status,
              headers: answer,
            }),
          );
        },
      );
      req.on("error", fail);
      req.end(body);
    });
  };
}

const success = (message) => Object.freeze({ kind: "success", message });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** A claim as display text: control characters out, at most `max` characters. */
const shown = (value, max) => {
  if (typeof value !== "string") return null;
  const text = [...value.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, " ").trim()]
    .slice(0, max)
    .join("");
  return text.isWellFormed() && text ? text : null;
};

/**
 * The identity a passed test sign-in proved, from its verified ID token
 * (lead decision 2026-11-30): the issuer and subject, for Microsoft Entra
 * also the tenant and object IDs, which are what Atlas matches on; the name
 * and email address are for display only. Google's email address must be
 * one Google verified: the identity engine's owner user needs an address.
 * A string (the plain reason) when the token lacks what Atlas needs.
 */
function identityOf(provider, claims) {
  const issuer = typeof claims?.iss === "string" ? claims.iss : "";
  const subject = typeof claims?.sub === "string" ? claims.sub : "";
  if (!issuer || issuer.length > 512 || !subject || subject.length > 255)
    return "The sign-in did not name the account. Start the test again.";
  const name = shown(claims.name, 256);
  if (provider === "entra") {
    const objectId = claims.oid?.toLowerCase?.();
    if (!UUID.test(objectId ?? ""))
      return "The sign-in did not name the account's object ID. Start the test again.";
    return Object.freeze({
      issuer,
      subject,
      tenantId: claims.tid.toLowerCase(),
      objectId,
      name,
      email: shown(claims.email ?? claims.preferred_username, 320),
    });
  }
  const email =
    typeof claims.email === "string" &&
    claims.email.length <= 320 &&
    /^[^\s@]+@[^\s@]+$/.test(claims.email)
      ? claims.email.toLowerCase()
      : null;
  // The engine signs a single sign-on user in by address, verified or not
  // (trustEmailVerified: false keeps it unverified), and refuses one without.
  if (provider === "enterprise-sso") {
    if (!email)
      return "The identity provider did not give an email address for this account, which Atlas needs. Release the email claim or attribute to Atlas and test again.";
    return Object.freeze({
      issuer,
      subject,
      tenantId: null,
      objectId: null,
      name,
      email,
    });
  }
  if (!email || claims.email_verified !== true)
    return "Google did not give a verified email address for this account, which Atlas needs for the first administrator. Sign in with an account whose address Google has verified.";
  return Object.freeze({
    issuer,
    subject,
    tenantId: null,
    objectId: null,
    name,
    email,
  });
}
const failure = (message, providerCode) =>
  Object.freeze({
    kind: "failure",
    message,
    ...(typeof providerCode === "string" && PROVIDER_CODE.test(providerCode)
      ? { providerCode }
      : {}),
  });

/** Every piece of provider text an openid-client error carries. */
function errorText(error) {
  const parts = [];
  for (let at = error, depth = 0; at && depth < 4; at = at.cause, depth += 1)
    for (const field of ["error", "error_description", "message"])
      if (typeof at[field] === "string") parts.push(at[field]);
  return parts.join(" ").slice(0, 4000);
}

const NETWORK_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ETIMEDOUT",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_SOCKET",
]);

function networkFailure(error) {
  for (let at = error, depth = 0; at && depth < 4; at = at.cause, depth += 1) {
    if (NETWORK_CODES.has(at.code)) return true;
    if (at.name === "TimeoutError" || at.name === "AbortError") return true;
    if (at instanceof TypeError && /fetch failed/i.test(at.message))
      return true;
  }
  return false;
}

/**
 * The OAuth error codes a failure may carry back (RFC 6749 5.2 and 4.1.2.1,
 * OpenID Connect Core 3.1.2.6, and Google's redirect_uri_mismatch). Any
 * other `error` a server answers is remote text and is never echoed.
 */
const OAUTH_CODES = new Set([
  "access_denied",
  "account_selection_required",
  "consent_required",
  "interaction_required",
  "invalid_client",
  "invalid_grant",
  "invalid_request",
  "invalid_scope",
  "login_required",
  "redirect_uri_mismatch",
  "server_error",
  "temporarily_unavailable",
  "unauthorized_client",
  "unsupported_grant_type",
  "unsupported_response_type",
]);

/** The one sentence for a host the address guard refused (DG-64 S3a). */
export const ADDRESS_REFUSED = Object.freeze({
  signIn:
    "Atlas does not connect to the identity provider at this address: it is a loopback, link-local, reserved or internal network address this server may not reach. Use the provider's public address, or ask the operator whether private networks are allowed.",
  mail: "Atlas does not connect to the SMTP server at this address: it is a link-local, reserved or internal network address this server may not reach. Use the server's public address, or ask the operator whether private networks are allowed.",
});

/** Whether the address guard refused the host (openid-client wraps it). */
function refusedAddress(error) {
  for (let at = error, depth = 0; at && depth < 4; at = at.cause, depth += 1)
    if (at instanceof AddressRefusedError) return true;
  return false;
}

/** A failed test sign-in as one plain sentence (and the provider's code). */
export function signInFailure(error, provider, redirectUri) {
  const { label } = SIGN_IN_PROVIDERS[provider];
  const Label = sentence(label);
  if (error instanceof ProbeSettingError) return failure(error.message);
  if (refusedAddress(error))
    return failure(ADDRESS_REFUSED.signIn, "address-refused");
  if (
    error instanceof ProbeLimitError &&
    provider === "enterprise-sso" &&
    error.message.startsWith("refused-endpoint ")
  )
    return failure(
      `The identity provider's discovery names ${error.message.slice(17)} on another host. Atlas uses only endpoints on the issuer's own origin, as sign-in does, so this provider cannot be used as configured.`,
    );
  if (error instanceof ProbeLimitError)
    return failure(
      `${Label} answered with an address outside its own hosts, so Atlas stopped the test.`,
    );
  const text = errorText(error);
  // Only Microsoft Entra's own hosts name an AADSTS code; from any other
  // server the same text is remote text, never echoed.
  const aadsts =
    provider === "entra" ? /AADSTS(\d{4,8})/.exec(text)?.[0] : undefined;
  const ENTRA = {
    AADSTS7000215:
      "Microsoft Entra refused the client secret. Copy the secret's Value, not its Secret ID, and test again.",
    AADSTS7000222:
      "The client secret has expired. Create a new one in Microsoft Entra and paste its Value.",
    AADSTS700016:
      "Microsoft Entra does not know this application (client) ID in this tenant. Check both IDs.",
    AADSTS90002:
      "Microsoft Entra does not know this tenant ID. Copy it from the tenant's overview page.",
    AADSTS50011: `The application does not list Atlas's sign-in address. Add ${redirectUri} as a Web redirect URI and test again.`,
    AADSTS65001:
      "The application needs an administrator's consent. Grant it in Microsoft Entra, then test again.",
  };
  if (aadsts && ENTRA[aadsts]) return failure(ENTRA[aadsts], aadsts);
  const answered = [error, error?.cause].find(
    (at) => typeof at?.error === "string",
  )?.error;
  const code = OAUTH_CODES.has(answered) ? answered : undefined;
  if (code === "redirect_uri_mismatch")
    return failure(
      `${Label} does not list Atlas's sign-in address. Add ${redirectUri} as an authorized redirect URI and test again.`,
      code,
    );
  if (code === "invalid_client" || code === "unauthorized_client")
    return failure(
      `${Label} refused the client ID or secret. Copy both again and test again.`,
      code,
    );
  if (code === "access_denied")
    return failure(
      "The test sign-in was cancelled or refused. Test again and accept the request.",
      code,
    );
  if (networkFailure(error))
    return failure(
      `Atlas could not reach ${label}. Check that this server can open secure connections to it.`,
    );
  return failure(
    `${Label} refused the test sign-in. Check the values and test again.`,
    aadsts ?? code,
  );
}

/** The values of a passed single sign-on test's `groups`. */
export const GROUP_DECISIONS = Object.freeze([
  "administrator",
  "member",
  "refused",
]);

/**
 * What the mapped groups decide for the tester: `administrator`, `member`
 * or `refused` (the probe result's `groups`).
 */
export function groupsDecision({ administrator, admitted }) {
  if (administrator) return "administrator";
  if (admitted) return "member";
  return "refused";
}

/** What the mapped groups decide for the tester, as one plain sentence. */
export function groupsSentence(decision) {
  return {
    administrator: "Your groups make you an administrator of Atlas.",
    member: "Your groups admit you to Atlas as a member.",
    refused:
      "You are in none of the mapped groups, so Atlas would refuse you. Add yourself to an admission or administrator group, or check the groups claim, before others sign in.",
  }[groupsDecision(decision)];
}

/** The engine's reason for refusing a SAML answer, as one plain sentence. */
const SAML_REFUSALS = Object.freeze({
  invalid_saml_response:
    "The identity provider's answer did not pass Atlas's checks: it must be signed with the certificate in these settings, be addressed to Atlas and still be current. Check the certificate and test again.",
  replay_detected:
    "This answer from the identity provider was already used. Start the test again.",
  unsolicited_response:
    "The answer does not belong to the test sign-in Atlas started. Start the test again from this page.",
  invalid_state:
    "The answer does not belong to the test sign-in Atlas started. Start the test again from this page.",
  // The engine's code for a response it could not check at all (unsigned).
  saml_error:
    "The identity provider's answer did not pass Atlas's checks: it must be signed with the certificate in these settings, be addressed to Atlas and still be current. Check the certificate and test again.",
});

/** A failed test email as one plain sentence (and nodemailer's code). */
export function mailFailure(error, smtp) {
  if (refusedAddress(error))
    return failure(ADDRESS_REFUSED.mail, "address-refused");
  const code = typeof error?.code === "string" ? error.code : undefined;
  const reply = Number(error?.responseCode);
  const where = `${smtp.host}:${smtp.port}`;
  if (code === "EAUTH")
    return failure("The SMTP server refused the username or password.", code);
  if (code === "ETLS" || /certificate|tls|ssl/i.test(error?.message ?? ""))
    return failure(
      `The secure connection to ${where} failed. Check the security setting and that the server's certificate is trusted.`,
      code,
    );
  if (error?.phase === "send" && reply >= 500 && reply < 600)
    return failure(
      `The SMTP server refused the message (reply ${reply}). Check that this account may send as ${smtp.from}.`,
      String(reply),
    );
  if (code === "EENVELOPE")
    return failure(
      `The SMTP server refused the sender or the recipient. Check that this account may send as ${smtp.from}.`,
      code,
    );
  if (error?.phase === "send")
    return failure(
      "The connection broke while the email was being sent. Check whether it arrived, then test again.",
      code,
    );
  return failure(
    `Atlas could not reach the SMTP server at ${where}. Check the server, port and security setting.`,
    code,
  );
}

/**
 * The settings of an SMTP test pinned to the checked `address`: the same
 * values (the password stays non-enumerable) plus `address`, which
 * smtpClient connects to while it greets and verifies the certificate by
 * `host`.
 */
function pinnedSmtp(smtp, address) {
  const pinned = Object.defineProperties(
    {},
    Object.getOwnPropertyDescriptors(smtp),
  );
  Object.defineProperty(pinned, "address", {
    value: address,
    enumerable: true,
  });
  return Object.freeze(pinned);
}

/**
 * The tests. `privateNetworks` is ATLAS_PROBE_PRIVATE_NETWORKS (`allow` or
 * `deny`; config.mjs services.setup.probePrivateNetworks). Test seams:
 * `resolve(host)` (`[{ address, family }]`, the system resolver by default)
 * and `request` (guardedFetch's) build the default sign-in network;
 * `fetch` replaces that network whole, guard included (the development
 * server's stand-in providers); `smtpTransport` builds the SMTP client
 * (`(config) => ({ sendMail })`) for the checked address (`config.address`).
 */
export function createSetupProbes({
  fetch: fetchSeam,
  resolve = systemResolve,
  request,
  privateNetworks = "allow",
  smtpTransport = smtpClient,
  timeoutSeconds = 10,
  allowLoopbackIssuer = false,
  ssoProbe = createSsoProbe,
} = {}) {
  const fetchImpl =
    fetchSeam ??
    guardedFetch({
      resolve,
      ...(request ? { request } : {}),
      allowed: probeAddressPolicy({
        privateNetworks,
        loopback: allowLoopbackIssuer === true,
      }),
    });
  // The SMTP test treats a loopback relay as a private network (lead
  // decision 2026-12-01): allowed unless private networks are denied.
  const smtpAllowed = probeAddressPolicy({
    privateNetworks,
    loopback: privateNetworks !== "deny",
  });
  // The SMTP test's own name lookup, bounded as the sign-in requests are
  // (`timeoutSeconds`): a resolver that never answers is a connection that
  // could not be made (`ETIMEDOUT`), not a test that never ends.
  const resolveInTime = (host) => {
    let timer;
    const late = new Promise((_, reject) => {
      timer = setTimeout(
        () =>
          reject(
            Object.assign(new Error("The name lookup timed out."), {
              code: "ETIMEDOUT",
            }),
          ),
        timeoutSeconds * 1000,
      );
    });
    return Promise.race([
      Promise.resolve().then(() => resolve(host)),
      late,
    ]).finally(() => clearTimeout(timer));
  };
  /**
   * The single sign-on issuer or entry point `address`: https, or (only
   * with `allowLoopbackIssuer`) plain http on 127.0.0.1. Whether it is
   * plain http, which openid-client must then be told.
   */
  function checkedAddress(address) {
    let url;
    try {
      url = new URL(address);
    } catch {
      throw new ProbeSettingError(
        "The identity provider's address is not a web address. Check it and test again.",
      );
    }
    if (url.username || url.password)
      throw new ProbeSettingError(
        "The identity provider's address must not carry a user name or password.",
      );
    if (url.protocol === "https:") return false;
    if (
      allowLoopbackIssuer &&
      url.protocol === "http:" &&
      url.hostname === "127.0.0.1"
    )
      return true;
    throw new ProbeSettingError(
      "The identity provider's address must start with https://. Atlas signs in only over a secure connection.",
    );
  }

  /** The client authentication the engine picks from discovery (sso). */
  function clientAuthOf(metadata, secret) {
    const supported = metadata.token_endpoint_auth_methods_supported;
    if (
      !Array.isArray(supported) ||
      supported.length === 0 ||
      supported.includes("client_secret_basic")
    )
      return oidc.ClientSecretBasic(secret);
    if (supported.includes("client_secret_post"))
      return oidc.ClientSecretPost(secret);
    if (supported.includes("private_key_jwt"))
      throw new ProbeSettingError(
        "The identity provider accepts only a signed key from its clients, not a client secret. Allow a client secret (client_secret_basic or client_secret_post) for Atlas and test again.",
      );
    return oidc.ClientSecretBasic(secret);
  }

  /** The provider's configuration, its endpoints checked against its hosts. */
  async function discover(connection) {
    const provider = SIGN_IN_PROVIDERS[connection.provider];
    const sso = connection.provider === "enterprise-sso";
    const insecure = sso ? checkedAddress(connection.sso.issuer) : false;
    const clientId = sso ? connection.sso.clientId : connection.clientId;
    const secret = sso ? connection.sso.clientSecret : connection.clientSecret;
    const origins = originsOf(provider, connection);
    const options = {
      timeout: timeoutSeconds,
      [oidc.customFetch]: limitedFetch(origins, fetchImpl),
      ...(insecure ? { execute: [oidc.allowInsecureRequests] } : {}),
    };
    let client = await oidc.discovery(
      new URL(provider.issuer(connection)),
      clientId,
      sso
        ? { client_secret: secret }
        : { client_secret: secret, id_token_signed_response_alg: "RS256" },
      oidc.ClientSecretPost(secret),
      options,
    );
    const metadata = { ...client.serverMetadata() };
    // Owner decision 2026-12-01, Q7: as the engine (normalizeDiscoveryUrls),
    // every endpoint discovery names sits on the issuer's own origin.
    const optional = sso
      ? [
          "userinfo_endpoint",
          "revocation_endpoint",
          "end_session_endpoint",
          "introspection_endpoint",
        ].filter((key) => metadata[key] !== undefined)
      : [];
    for (const key of [
      "authorization_endpoint",
      "token_endpoint",
      "jwks_uri",
      ...optional,
    ]) {
      let url;
      try {
        // Single sign-on: a relative endpoint resolves against the issuer,
        // as the engine's normalizeUrl does; the host check sees the result.
        url = sso
          ? engineEndpoint(metadata[key], provider.issuer(connection))
          : new URL(metadata[key]);
      } catch {
        throw new ProbeLimitError(`missing ${key}`);
      }
      if (!origins.includes(url.origin) || url.username || url.password)
        throw new ProbeLimitError(`refused-endpoint ${key}`);
      if (sso) metadata[key] = url.href;
    }
    if (sso) {
      client = new oidc.Configuration(
        metadata,
        clientId,
        { client_secret: secret },
        clientAuthOf(metadata, secret),
      );
      client[oidc.customFetch] = options[oidc.customFetch];
      if (insecure) oidc.allowInsecureRequests(client);
    }
    oidc.enableNonRepudiationChecks(client);
    client.timeout = timeoutSeconds;
    return client;
  }

  /** The probe engine for a SAML `connection` behind `redirectUri`. */
  const samlProbe = (connection, redirectUri) =>
    ssoProbe({
      origin: new URL(redirectUri).origin,
      draft: connection.sso,
    });

  /**
   * A passed single sign-on test: what the groups decide (in words and as
   * `groups`), and who.
   */
  const ssoPassed = (identity, decision) =>
    Object.freeze({
      ...success(
        `Sign-in works: the identity provider accepted these settings and signed you in. ${groupsSentence(decision)}`,
      ),
      groups: groupsDecision(decision),
      identity,
    });

  return Object.freeze({
    /**
     * Starts a test sign-in for `connection` returning to `redirectUri`:
     * `{ start: { authorizationUrl, state, nonce, pkceVerifier } }`, or
     * `{ result }` (a failure) when the provider cannot be reached or set up.
     */
    async beginSignIn(connection, redirectUri) {
      const provider = SIGN_IN_PROVIDERS[connection.provider];
      if (samlConnection(connection))
        try {
          checkedAddress(connection.sso.entryPoint);
          const { authorizationUrl, relayState, held } = await samlProbe(
            connection,
            redirectUri,
          ).begin();
          if (
            new URL(authorizationUrl).origin !==
            new URL(connection.sso.entryPoint).origin
          )
            throw new ProbeLimitError("refused-host");
          return { start: { authorizationUrl, state: relayState, held } };
        } catch (error) {
          return {
            result: signInFailure(error, connection.provider, redirectUri),
          };
        }
      let client;
      try {
        client = await discover(connection);
      } catch (error) {
        return {
          result: signInFailure(error, connection.provider, redirectUri),
        };
      }
      const state = oidc.randomState(),
        nonce = oidc.randomNonce(),
        pkceVerifier = oidc.randomPKCECodeVerifier();
      const url = oidc.buildAuthorizationUrl(client, {
        redirect_uri: redirectUri,
        response_type: "code",
        scope: provider.scope,
        state,
        nonce,
        code_challenge: await oidc.calculatePKCECodeChallenge(pkceVerifier),
        code_challenge_method: "S256",
        // Always ask: a test proves the person can sign in now.
        prompt: "select_account",
      });
      return {
        start: { authorizationUrl: url.href, state, nonce, pkceVerifier },
      };
    },
    /**
     * Completes a test sign-in: exchanges the code at `callbackUrl` (the
     * held `redirectUri` with the callback's query, so the token request
     * names the address the sign-in began with) with the held `attempt`
     * (`{ connection, redirectUri, nonce, pkceVerifier }`) and the `state`
     * the callback carried. A ProbeResult; a passed one also carries the
     * `identity` that signed in (identityOf), which the wizard never shows
     * as part of the result. Over SAML the provider's answer is the posted
     * `form` (samlAcsBody's), which the probe engine validates against the
     * held state (`attempt.held`); `callbackUrl` and `state` are unused.
     */
    async completeSignIn(attempt, callbackUrl, state, { form } = {}) {
      const { connection } = attempt;
      const { label } = SIGN_IN_PROVIDERS[connection.provider];
      if (samlConnection(connection))
        try {
          const answer = await samlProbe(
            connection,
            attempt.redirectUri,
          ).complete({ held: attempt.held, body: form ?? "" });
          if (!answer.verified)
            return failure(
              (answer.unknownRequest
                ? SAML_REFUSALS.unsolicited_response
                : SAML_REFUSALS[answer.refused]) ??
                "The identity provider refused the test sign-in. Check the values and test again.",
              answer.refused,
            );
          const { verified } = answer;
          const identity = identityOf("enterprise-sso", {
            iss: verified.issuer,
            sub: verified.subject,
            name: verified.name,
            email: verified.email,
          });
          if (typeof identity === "string") return failure(identity);
          return ssoPassed(identity, verified.decision);
        } catch (error) {
          return signInFailure(error, connection.provider, attempt.redirectUri);
        }
      try {
        const tokens = await oidc.authorizationCodeGrant(
          await discover(connection),
          new URL(callbackUrl),
          {
            expectedState: state,
            expectedNonce: attempt.nonce,
            pkceCodeVerifier: attempt.pkceVerifier,
            idTokenExpected: true,
          },
        );
        const claims = tokens.claims();
        if (
          connection.provider === "entra" &&
          claims?.tid?.toLowerCase?.() !== connection.tenantId
        )
          return failure(
            "The account that signed in belongs to another tenant. Sign in with an account of this tenant.",
          );
        const identity = identityOf(connection.provider, claims);
        if (typeof identity === "string") return failure(identity);
        if (connection.provider === "enterprise-sso")
          return ssoPassed(
            identity,
            ssoGroupDecision(
              connection.sso,
              claims[connection.sso.groupsClaim],
            ),
          );
        return Object.freeze({
          ...success(
            `Sign-in works: ${label} accepted these settings and signed you in.`,
          ),
          identity,
        });
      } catch (error) {
        return signInFailure(error, connection.provider, attempt.redirectUri);
      }
    },
    /** Sends one test email through `smtp` (smtpConfigFrom's) to `to`. */
    async testMail(smtp, to) {
      try {
        const { address } = await checkedHostAddress(smtp.host, {
          resolve: resolveInTime,
          allowed: smtpAllowed,
        });
        await smtpTransport(pinnedSmtp(smtp, address)).sendMail({
          from: { name: productName, address: smtp.from },
          to,
          subject: `${productName} test email`,
          text: `This is a test email from the ${productName} setup. ${productName} can send email through ${smtp.host}.`,
          disableFileAccess: true,
          disableUrlAccess: true,
        });
        return success(
          `Atlas sent a test email to ${to}. Check that it arrived.`,
        );
      } catch (error) {
        return mailFailure(error, smtp);
      }
    },
  });
}
