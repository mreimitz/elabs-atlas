import * as oidc from "openid-client";
import { smtpClient } from "./mail-smtp.mjs";
import { productName } from "./organization.mjs";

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
 * A test email goes to the SMTP server the draft names: any host the holder
 * of the setup session chooses (docs/managed-platform-contract.md, Setup
 * wizard, notes that reach).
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
});

/** A request to a host outside a provider's own, or an oversized answer. */
export class ProbeLimitError extends Error {
  constructor(message) {
    super(message);
    this.name = "ProbeLimitError";
  }
}

/**
 * A fetch limited to `origins`: no redirect, no credentials in the address,
 * at most 1 MiB read. `fetchImpl` is the network (a test seam).
 */
export function limitedFetch(origins, fetchImpl = globalThis.fetch) {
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

/** A failed test sign-in as one plain sentence (and the provider's code). */
export function signInFailure(error, provider, redirectUri) {
  const { label } = SIGN_IN_PROVIDERS[provider];
  if (error instanceof ProbeLimitError)
    return failure(
      `${label} answered with an address outside its own hosts, so Atlas stopped the test.`,
    );
  const text = errorText(error);
  const aadsts = /AADSTS(\d{4,8})/.exec(text)?.[0];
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
  const code = [error, error?.cause].find(
    (at) => typeof at?.error === "string",
  )?.error;
  if (code === "redirect_uri_mismatch")
    return failure(
      `${label} does not list Atlas's sign-in address. Add ${redirectUri} as an authorized redirect URI and test again.`,
      code,
    );
  if (code === "invalid_client" || code === "unauthorized_client")
    return failure(
      `${label} refused the client ID or secret. Copy both again and test again.`,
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
    `${label} refused the test sign-in. Check the values and test again.`,
    aadsts ?? code,
  );
}

/** A failed test email as one plain sentence (and nodemailer's code). */
export function mailFailure(error, smtp) {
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
 * The tests. `fetch` is the network for a test sign-in and `smtpTransport`
 * builds the SMTP client (`(config) => ({ sendMail })`); both are test seams.
 */
export function createSetupProbes({
  fetch: fetchImpl = globalThis.fetch,
  smtpTransport = smtpClient,
  timeoutSeconds = 10,
} = {}) {
  /** The provider's configuration, its endpoints checked against its hosts. */
  async function discover(connection) {
    const provider = SIGN_IN_PROVIDERS[connection.provider];
    const client = await oidc.discovery(
      new URL(provider.issuer(connection)),
      connection.clientId,
      {
        client_secret: connection.clientSecret,
        id_token_signed_response_alg: "RS256",
      },
      oidc.ClientSecretPost(connection.clientSecret),
      {
        timeout: timeoutSeconds,
        [oidc.customFetch]: limitedFetch(provider.origins, fetchImpl),
      },
    );
    const metadata = client.serverMetadata();
    for (const key of [
      "authorization_endpoint",
      "token_endpoint",
      "jwks_uri",
    ]) {
      let url;
      try {
        url = new URL(metadata[key]);
      } catch {
        throw new ProbeLimitError(`missing ${key}`);
      }
      if (
        !provider.origins.includes(url.origin) ||
        url.username ||
        url.password
      )
        throw new ProbeLimitError(`refused-endpoint ${key}`);
    }
    oidc.enableNonRepudiationChecks(client);
    client.timeout = timeoutSeconds;
    return client;
  }

  return Object.freeze({
    /**
     * Starts a test sign-in for `connection` returning to `redirectUri`:
     * `{ start: { authorizationUrl, state, nonce, pkceVerifier } }`, or
     * `{ result }` (a failure) when the provider cannot be reached or set up.
     */
    async beginSignIn(connection, redirectUri) {
      const provider = SIGN_IN_PROVIDERS[connection.provider];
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
     * as part of the result.
     */
    async completeSignIn(attempt, callbackUrl, state) {
      const { connection } = attempt;
      const { label } = SIGN_IN_PROVIDERS[connection.provider];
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
        await smtpTransport(smtp).sendMail({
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
