// DG-399: a test OpenID Connect provider on 127.0.0.1 (discovery, a JWKS,
// and a token endpoint that checks the client secret, the redirect URI and
// the PKCE verifier and answers an RS256 ID token signed with node:crypto),
// shared by the OIDC unit test (scripts/tests/managed-better-auth-sso.test.mjs)
// and the PostgreSQL run (scripts/integration/managed-better-auth.test.mjs).
import assert from "node:assert/strict";
import { createServer } from "node:http";
import {
  createHash,
  createSign,
  generateKeyPairSync,
  randomBytes,
} from "node:crypto";

/**
 * The test OIDC provider on 127.0.0.1 (one per test), for the client
 * `CLIENT` ({clientId, clientSecret}). DG-521 options: `advertise` (an
 * issuer such as https://idp.example.test) names the provider in discovery
 * and its tokens in place of its own address, for a test whose network seam
 * carries that name's requests here; `userinfo` adds a user info endpoint
 * that answers the signed-in person's claims for the access token.
 */
export async function startOidcProvider(
  t,
  CLIENT,
  { advertise = null, userinfo = false } = {},
) {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1" };
  const codes = new Map();
  const seen = { token: [], discovery: 0, userinfo: 0 };
  const accessTokens = new Map();
  let issuer;
  const sign = (claims) => {
    const part = (value) =>
      Buffer.from(JSON.stringify(value)).toString("base64url");
    const input = `${part({ alg: "RS256", typ: "JWT", kid: "k1" })}.${part(claims)}`;
    const signature = createSign("RSA-SHA256")
      .update(input)
      .sign(privateKey)
      .toString("base64url");
    return `${input}.${signature}`;
  };
  const json = (res, status, body) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, issuer);
    if (url.pathname === "/.well-known/openid-configuration") {
      seen.discovery += 1;
      return json(res, 200, {
        issuer,
        authorization_endpoint: `${issuer}/authorize`,
        token_endpoint: `${issuer}/token`,
        jwks_uri: `${issuer}/jwks`,
        response_types_supported: ["code"],
        subject_types_supported: ["public"],
        id_token_signing_alg_values_supported: ["RS256"],
        token_endpoint_auth_methods_supported: [
          "client_secret_basic",
          "client_secret_post",
        ],
        code_challenge_methods_supported: ["S256"],
        ...(userinfo ? { userinfo_endpoint: `${issuer}/userinfo` } : {}),
      });
    }
    if (url.pathname === "/jwks") return json(res, 200, { keys: [jwk] });
    if (userinfo && url.pathname === "/userinfo") {
      seen.userinfo += 1;
      const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? "");
      const claims = bearer ? accessTokens.get(bearer[1]) : null;
      return claims
        ? json(res, 200, claims)
        : json(res, 401, { error: "invalid_token" });
    }
    if (url.pathname === "/token" && req.method === "POST") {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const form = new URLSearchParams(raw);
      const basic = /^Basic (.+)$/.exec(req.headers.authorization ?? "");
      const [id, secret] = basic
        ? Buffer.from(basic[1], "base64")
            .toString()
            .split(":")
            .map(decodeURIComponent)
        : [form.get("client_id"), form.get("client_secret")];
      const grant = codes.get(form.get("code"));
      codes.delete(form.get("code"));
      seen.token.push({ id, grant: form.get("grant_type") });
      const verifier = form.get("code_verifier") ?? "";
      if (
        id !== CLIENT.clientId ||
        secret !== CLIENT.clientSecret ||
        form.get("grant_type") !== "authorization_code" ||
        !grant ||
        form.get("redirect_uri") !== grant.redirectUri ||
        createHash("sha256").update(verifier).digest("base64url") !==
          grant.challenge
      )
        return json(res, 400, { error: "invalid_grant" });
      const now = Math.floor(Date.now() / 1000);
      const accessToken = userinfo
        ? randomBytes(16).toString("base64url")
        : "idp-access";
      if (userinfo) accessTokens.set(accessToken, grant.claims);
      return json(res, 200, {
        access_token: accessToken,
        refresh_token: "idp-refresh",
        token_type: "Bearer",
        expires_in: 3600,
        id_token: sign({
          iss: issuer,
          aud: CLIENT.clientId,
          iat: now,
          exp: now + 600,
          ...(grant.nonce ? { nonce: grant.nonce } : {}),
          ...grant.claims,
        }),
      });
    }
    json(res, 404, { error: "not_found" });
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const port = server.address().port;
  issuer = advertise ?? `http://127.0.0.1:${port}`;
  t.after(() => new Promise((done) => server.close(done)));
  return {
    get issuer() {
      return issuer;
    },
    port,
    seen,
    /** The provider's authorize step: the person with `claims` consents. */
    authorize(authorizationUrl, claims) {
      const url = new URL(authorizationUrl);
      assert.equal(url.origin, issuer);
      assert.equal(url.pathname, "/authorize");
      assert.equal(url.searchParams.get("client_id"), CLIENT.clientId);
      assert.equal(url.searchParams.get("response_type"), "code");
      assert.equal(url.searchParams.get("code_challenge_method"), "S256");
      assert.equal(url.searchParams.get("scope"), "openid email profile");
      const code = randomBytes(16).toString("base64url");
      codes.set(code, {
        claims,
        redirectUri: url.searchParams.get("redirect_uri"),
        challenge: url.searchParams.get("code_challenge"),
        nonce: url.searchParams.get("nonce"),
      });
      return { code, state: url.searchParams.get("state") };
    },
  };
}
