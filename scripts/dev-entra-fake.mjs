/**
 * DG-401 slice C2: a stand-in Microsoft Entra for the setup wizard's walk step, development
 * only. It never runs in production: it lives under scripts/ (never staged into the runtime
 * image) and scripts/tests/managed-boundary.test.mjs refuses any server/managed/ import of it.
 *
 * Two halves, because the walk and the development server are separate processes:
 *
 * - `createFakeEntraFetch()` is the network the server's test sign-in uses
 *   (`createSetupProbes({ fetch })`, passed by `pnpm dev:managed --ephemeral --setup-walk`): the
 *   discovery document, the signing keys and the token endpoint of the development tenant.
 * - `fakeEntraAuthorize(authorizationUrl)` is what the browser's visit to Microsoft returns
 *   (the walk fulfils that request with a redirect to it): the callback address with a code.
 *
 * The code carries the authorization request's nonce, PKCE challenge and redirect address,
 * so the token endpoint checks them as Microsoft does without shared state. The client secret
 * is checked: a wrong one is refused with Microsoft's own error, AADSTS7000215. The person who
 * signs in is the development user Bea (server/managed/dev-identity.mjs), so after setup she is
 * the first administrator and signs in through the development sign-in.
 */
import { createHash, createSign, generateKeyPairSync } from "node:crypto";

/**
 * The app registration the walk types into the wizard, and the person who signs in: the
 * development tenant and its user Bea, as server/managed/dev-identity.mjs defines them. Written
 * out, because that module refuses to load outside the development server (its flag), and the
 * walk imports this one; scripts/tests/dev-entra-fake.test.mjs checks they still agree.
 */
export const FAKE_ENTRA = Object.freeze({
  tenantId: "de000000-0000-4000-8000-000000000000",
  clientId: "de000000-0000-4000-8000-0000000c0001",
  clientSecret: "dev-setup-walk-client-secret",
  person: Object.freeze({
    objectId: "de000000-0000-4000-8000-000000000002",
    name: "Bea Author",
    email: "bea@atlas-dev.invalid",
  }),
});

const HOST = "https://login.microsoftonline.com";
const issuer = `${HOST}/${FAKE_ENTRA.tenantId}/v2.0`;
const metadata = Object.freeze({
  issuer,
  authorization_endpoint: `${HOST}/${FAKE_ENTRA.tenantId}/oauth2/v2.0/authorize`,
  token_endpoint: `${HOST}/${FAKE_ENTRA.tenantId}/oauth2/v2.0/token`,
  jwks_uri: `${HOST}/${FAKE_ENTRA.tenantId}/discovery/v2.0/keys`,
  response_types_supported: ["code"],
  subject_types_supported: ["pairwise"],
  id_token_signing_alg_values_supported: ["RS256"],
});

const encode = (value) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");
const decode = (text) => {
  try {
    return JSON.parse(Buffer.from(String(text), "base64url").toString("utf8"));
  } catch {
    return null;
  }
};

/** The network of the development tenant's Microsoft Entra, for `createSetupProbes`. */
export function createFakeEntraFetch() {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const jwk = {
    ...publicKey.export({ format: "jwk" }),
    kid: "dev-setup-walk",
    alg: "RS256",
    use: "sig",
  };
  const sign = (claims) => {
    const head = `${encode({ alg: "RS256", kid: jwk.kid, typ: "JWT" })}.${encode(claims)}`;
    return `${head}.${createSign("RSA-SHA256").update(head).sign(privateKey).toString("base64url")}`;
  };
  return async (url, options = {}) => {
    if (url === `${issuer}/.well-known/openid-configuration`)
      return Response.json(metadata);
    if (url === metadata.jwks_uri) return Response.json({ keys: [jwk] });
    if (url !== metadata.token_endpoint)
      return new Response("not found", { status: 404 });
    const body = new URLSearchParams(String(options.body ?? ""));
    if (
      body.get("client_id") !== FAKE_ENTRA.clientId ||
      body.get("client_secret") !== FAKE_ENTRA.clientSecret
    )
      return Response.json(
        {
          error: "invalid_client",
          error_description: "AADSTS7000215: Invalid client secret provided.",
        },
        { status: 401 },
      );
    const grant = decode(body.get("code"));
    const challenge = createHash("sha256")
      .update(body.get("code_verifier") ?? "")
      .digest("base64url");
    if (
      !grant ||
      grant.challenge !== challenge ||
      grant.redirectUri !== body.get("redirect_uri")
    )
      return Response.json({ error: "invalid_grant" }, { status: 400 });
    const now = Math.floor(Date.now() / 1000);
    return Response.json({
      access_token: "dev-setup-walk-access",
      token_type: "Bearer",
      expires_in: 3600,
      id_token: sign({
        iss: issuer,
        aud: FAKE_ENTRA.clientId,
        sub: `dev-setup-walk-${FAKE_ENTRA.person.objectId}`,
        tid: FAKE_ENTRA.tenantId,
        oid: FAKE_ENTRA.person.objectId,
        name: FAKE_ENTRA.person.name,
        preferred_username: FAKE_ENTRA.person.email,
        nonce: grant.nonce,
        iat: now,
        exp: now + 600,
      }),
    });
  };
}

/**
 * Microsoft's answer to the browser's visit of `authorizationUrl`: the absolute callback
 * address with a code and the request's state. The code is the request itself, so the token
 * endpoint (another process) can check the nonce, the PKCE challenge and the redirect address.
 */
export function fakeEntraAuthorize(authorizationUrl) {
  const url = new URL(authorizationUrl);
  if (
    url.origin !== HOST ||
    url.pathname !== new URL(metadata.authorization_endpoint).pathname
  )
    throw new Error(
      `Not the development tenant's sign-in address: ${url.origin}${url.pathname}`,
    );
  const redirectUri = url.searchParams.get("redirect_uri");
  const back = new URL(redirectUri);
  back.searchParams.set(
    "code",
    encode({
      nonce: url.searchParams.get("nonce"),
      challenge: url.searchParams.get("code_challenge"),
      redirectUri,
    }),
  );
  back.searchParams.set("state", url.searchParams.get("state") ?? "");
  return back.href;
}
