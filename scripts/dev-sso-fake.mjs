/**
 * DG-399 D6: a stand-in single sign-on identity provider the browser can reach, development
 * only. It never runs in production: it lives under scripts/ (never staged into the runtime
 * image) and scripts/tests/managed-boundary.test.mjs refuses any server/managed/ import of it.
 * `pnpm dev:managed --ephemeral --identity better-auth --sso oidc|saml` starts it and points
 * Atlas's single sign-on at it.
 *
 * One real HTTP server on 127.0.0.1 (random port) that speaks both protocols:
 *
 * - OpenID Connect: discovery (`/.well-known/openid-configuration`), `/authorize` (no login
 *   form: it redirects straight back with a code for the chosen person), `/token` (checks the
 *   client, the redirect address and the PKCE verifier, answers an RS256 ID token carrying the
 *   person's email, name and groups) and `/jwks`.
 * - SAML: `/sso` (the redirect binding: it reads the engine's AuthnRequest and answers an
 *   auto-submitting HTML form that posts a Response, its assertion signed with the identity
 *   provider's certificate, to the assertion consumer service).
 *
 * Who signs in: the `person` query parameter of /authorize or /sso (a person's key), else the
 * `login_hint` (a key or an email), else the current person, which `/person?key=<key>` or
 * `setPerson` changes (the default is the administrator). Everything here is made up: neutral
 * names, example.test addresses, a key pair made per start.
 *
 * The signing code is the same as the unit tests' helpers (scripts/tests/helpers/oidc-provider.mjs
 * and saml-idp.mjs), written without the test framework so this module loads in a dev process.
 */
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { inflateRawSync } from "node:zlib";
import {
  createHash,
  createSign,
  generateKeyPairSync,
  randomBytes,
  randomUUID,
} from "node:crypto";
import { keyWithCertificate } from "./saml-certificate.mjs";

export const DEV_SSO_CLIENT = Object.freeze({
  clientId: "atlas-dev-sso",
  clientSecret: "atlas-dev-sso-client-secret",
});
export const DEV_SSO_IDP_ENTITY_ID = "https://idp.dev-sso.example.test/entity";
export const DEV_SSO_ADMISSION_GROUPS = Object.freeze(["atlas-users"]);
export const DEV_SSO_ADMINISTRATOR_GROUPS = Object.freeze(["atlas-admins"]);
export const DEV_SSO_GROUPS_CLAIM = "groups";

/** The test people: an administrator, a member and somebody in no mapped group. */
export const DEV_SSO_PEOPLE = Object.freeze([
  Object.freeze({
    key: "admin",
    sub: "dev-sso-admin",
    name: "Ada Admin",
    email: "ada.admin@example.test",
    groups: Object.freeze(["atlas-users", "atlas-admins"]),
    role: "administrator",
  }),
  Object.freeze({
    key: "member",
    sub: "dev-sso-member",
    name: "Max Member",
    email: "max.member@example.test",
    groups: Object.freeze(["atlas-users"]),
    role: "member",
  }),
  Object.freeze({
    key: "outsider",
    sub: "dev-sso-outsider",
    name: "Oda Outsider",
    email: "oda.outsider@example.test",
    groups: Object.freeze([]),
    role: "no mapped group (refused)",
  }),
]);

const RSA_SHA256 = "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256";
const ASSERTION_XPATH =
  "/*[local-name(.)='Response']/*[local-name(.)='Assertion']";

const escapeXml = (value) =>
  String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

// The samlify that @better-auth/sso bundles (not a dependency of Atlas); loaded on first use.
let samlifyModule;
function samlify() {
  samlifyModule ??= createRequire(import.meta.resolve("@better-auth/sso"))(
    "samlify",
  );
  return samlifyModule;
}

/** An unsigned SAML Response with one assertion for `person`. */
export function samlResponseXml({
  inResponseTo,
  destination,
  audience,
  issuer,
  person,
  groupsClaim = DEV_SSO_GROUPS_CLAIM,
}) {
  const now = Date.now();
  const at = (ms) => new Date(now + ms).toISOString();
  const reply = inResponseTo
    ? ` InResponseTo="${escapeXml(inResponseTo)}"`
    : "";
  const attribute = (name, values) =>
    `<saml:Attribute Name="${escapeXml(name)}">${[]
      .concat(values)
      .map(
        (value) =>
          `<saml:AttributeValue>${escapeXml(value)}</saml:AttributeValue>`,
      )
      .join("")}</saml:Attribute>`;
  return (
    `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="_r${randomUUID()}" Version="2.0" IssueInstant="${at(0)}" Destination="${escapeXml(destination)}"${reply}>` +
    `<saml:Issuer>${escapeXml(issuer)}</saml:Issuer>` +
    `<samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status>` +
    `<saml:Assertion xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="_a${randomUUID()}" Version="2.0" IssueInstant="${at(0)}">` +
    `<saml:Issuer>${escapeXml(issuer)}</saml:Issuer>` +
    `<saml:Subject><saml:NameID Format="urn:oasis:names:tc:SAML:2.0:nameid-format:persistent">${escapeXml(person.sub)}</saml:NameID>` +
    `<saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer"><saml:SubjectConfirmationData NotOnOrAfter="${at(300000)}" Recipient="${escapeXml(destination)}"${reply}/></saml:SubjectConfirmation></saml:Subject>` +
    `<saml:Conditions NotBefore="${at(-60000)}" NotOnOrAfter="${at(300000)}"><saml:AudienceRestriction><saml:Audience>${escapeXml(audience)}</saml:Audience></saml:AudienceRestriction></saml:Conditions>` +
    `<saml:AuthnStatement AuthnInstant="${at(0)}" SessionIndex="_s${randomUUID()}"><saml:AuthnContext><saml:AuthnContextClassRef>urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport</saml:AuthnContextClassRef></saml:AuthnContext></saml:AuthnStatement>` +
    `<saml:AttributeStatement>${attribute("email", person.email)}${attribute("displayName", person.name)}${attribute(groupsClaim, person.groups)}</saml:AttributeStatement>` +
    `</saml:Assertion></samlp:Response>`
  );
}

/** Signs the response's assertion (enveloped, after its Issuer). */
export function signSamlAssertion(xml, { privateKey, pem }) {
  return samlify().SamlLib.constructSAMLSignature({
    rawSamlMessage: xml,
    referenceTagXPath: ASSERTION_XPATH,
    privateKey,
    // samlify takes the certificate body, without the PEM lines.
    signingCert: pem.replace(/-----[A-Z ]+-----|\s/g, ""),
    signatureAlgorithm: RSA_SHA256,
    signatureConfig: {
      prefix: "ds",
      location: {
        reference: `${ASSERTION_XPATH}/*[local-name(.)='Issuer']`,
        action: "after",
      },
    },
    isBase64Output: false,
  });
}

const page = (body) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>Test identity provider</title></head><body>${body}</body></html>`;

/**
 * Starts the fake. `person` is the key of the person who signs in first (default "admin").
 * Resolves to its description and `close()`. SAML is ready on demand: the certificate is made
 * at start, samlify is loaded on the first SAML request.
 */
export async function startDevSsoFake({
  person = "admin",
  host = "127.0.0.1",
} = {}) {
  const people = DEV_SSO_PEOPLE;
  const find = (needle) =>
    people.find(
      (p) => p.key === needle || p.email === String(needle).toLowerCase(),
    );
  let current = find(person);
  if (!current) throw new Error(`Unknown test person ${person}.`);
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const jwk = { ...publicKey.export({ format: "jwk" }), kid: "dev-sso-1" };
  const signing = keyWithCertificate("Atlas dev SSO IdP");
  const codes = new Map();
  let origin;

  const sign = (claims) => {
    const part = (value) =>
      Buffer.from(JSON.stringify(value)).toString("base64url");
    const input = `${part({ alg: "RS256", typ: "JWT", kid: jwk.kid })}.${part(claims)}`;
    const signature = createSign("RSA-SHA256")
      .update(input)
      .sign(privateKey)
      .toString("base64url");
    return `${input}.${signature}`;
  };
  const json = (res, status, body) => {
    res.writeHead(status, {
      "content-type": "application/json",
      "cache-control": "no-store",
    });
    res.end(JSON.stringify(body));
  };
  const html = (res, status, body) => {
    res.writeHead(status, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
    });
    res.end(page(body));
  };
  const choose = (url) => {
    const asked =
      url.searchParams.get("person") ?? url.searchParams.get("login_hint");
    if (!asked) return current;
    return find(asked) ?? null;
  };

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, origin);
      if (url.pathname === "/.well-known/openid-configuration") {
        return json(res, 200, {
          issuer: origin,
          authorization_endpoint: `${origin}/authorize`,
          token_endpoint: `${origin}/token`,
          jwks_uri: `${origin}/jwks`,
          response_types_supported: ["code"],
          subject_types_supported: ["public"],
          id_token_signing_alg_values_supported: ["RS256"],
          token_endpoint_auth_methods_supported: [
            "client_secret_basic",
            "client_secret_post",
          ],
          code_challenge_methods_supported: ["S256"],
        });
      }
      if (url.pathname === "/jwks") return json(res, 200, { keys: [jwk] });
      if (url.pathname === "/person") {
        const next = find(url.searchParams.get("key") ?? "");
        if (next) current = next;
        return html(
          res,
          next ? 200 : 404,
          `<p>${next ? `Signing in as ${escapeXml(next.name)} (${escapeXml(next.email)}).` : "Unknown person."}</p><ul>${people
            .map(
              (p) =>
                `<li><a href="/person?key=${p.key}">${escapeXml(p.name)}</a> ${escapeXml(p.email)}, ${escapeXml(p.role)}${p === current ? " (current)" : ""}</li>`,
            )
            .join("")}</ul>`,
        );
      }
      if (url.pathname === "/authorize" && req.method === "GET") {
        const who = choose(url);
        const redirectUri = url.searchParams.get("redirect_uri");
        if (
          url.searchParams.get("client_id") !== DEV_SSO_CLIENT.clientId ||
          url.searchParams.get("response_type") !== "code" ||
          !redirectUri ||
          !who
        )
          return html(res, 400, "<p>Bad authorization request.</p>");
        const code = randomBytes(16).toString("base64url");
        codes.set(code, {
          who,
          redirectUri,
          challenge: url.searchParams.get("code_challenge"),
          nonce: url.searchParams.get("nonce"),
        });
        const back = new URL(redirectUri);
        back.searchParams.set("code", code);
        const state = url.searchParams.get("state");
        if (state) back.searchParams.set("state", state);
        res.writeHead(302, {
          location: back.href,
          "cache-control": "no-store",
        });
        return res.end();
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
        const verifier = form.get("code_verifier") ?? "";
        if (
          id !== DEV_SSO_CLIENT.clientId ||
          secret !== DEV_SSO_CLIENT.clientSecret ||
          form.get("grant_type") !== "authorization_code" ||
          !grant ||
          form.get("redirect_uri") !== grant.redirectUri ||
          (grant.challenge &&
            createHash("sha256").update(verifier).digest("base64url") !==
              grant.challenge)
        )
          return json(res, 400, { error: "invalid_grant" });
        const now = Math.floor(Date.now() / 1000);
        return json(res, 200, {
          access_token: "dev-sso-access",
          token_type: "Bearer",
          expires_in: 3600,
          id_token: sign({
            iss: origin,
            aud: DEV_SSO_CLIENT.clientId,
            iat: now,
            exp: now + 600,
            ...(grant.nonce ? { nonce: grant.nonce } : {}),
            sub: grant.who.sub,
            email: grant.who.email,
            name: grant.who.name,
            [DEV_SSO_GROUPS_CLAIM]: [...grant.who.groups],
          }),
        });
      }
      if (url.pathname === "/sso" && req.method === "GET") {
        const who = choose(url);
        let xml = "";
        try {
          // The redirect binding: base64 of the raw-deflated AuthnRequest.
          xml = inflateRawSync(
            Buffer.from(url.searchParams.get("SAMLRequest") ?? "", "base64"),
          ).toString("utf8");
        } catch {
          xml = "";
        }
        const request = {
          id: /\sID="([^"]+)"/.exec(xml)?.[1],
          acs: /AssertionConsumerServiceURL="([^"]+)"/.exec(xml)?.[1],
          issuer: /<saml:Issuer[^>]*>([^<]+)</.exec(xml)?.[1],
        };
        if (!who || !request.id || !request.acs || !request.issuer)
          return html(res, 400, "<p>Bad SAML request.</p>");
        const response = signSamlAssertion(
          samlResponseXml({
            inResponseTo: request.id,
            destination: request.acs,
            audience: request.issuer,
            issuer: DEV_SSO_IDP_ENTITY_ID,
            person: who,
          }),
          signing,
        );
        const fields = {
          SAMLResponse: Buffer.from(response).toString("base64"),
          ...(url.searchParams.get("RelayState")
            ? { RelayState: url.searchParams.get("RelayState") }
            : {}),
        };
        return html(
          res,
          200,
          `<form method="post" action="${escapeXml(request.acs)}">${Object.entries(
            fields,
          )
            .map(
              ([name, value]) =>
                `<input type="hidden" name="${name}" value="${escapeXml(value)}">`,
            )
            .join(
              "",
            )}<noscript><button type="submit">Continue as ${escapeXml(who.name)}</button></noscript></form><script>document.forms[0].submit();</script>`,
        );
      }
      json(res, 404, { error: "not_found" });
    } catch {
      if (!res.headersSent) json(res, 500, { error: "server_error" });
      else res.destroy();
    }
  });
  await new Promise((done, fail) => {
    server.once("error", fail);
    server.listen(0, host, done);
  });
  origin = `http://${host}:${server.address().port}`;

  return {
    origin,
    issuer: origin,
    ...DEV_SSO_CLIENT,
    entryPoint: `${origin}/sso`,
    idpCert: signing.pem,
    idpEntityId: DEV_SSO_IDP_ENTITY_ID,
    groupsClaim: DEV_SSO_GROUPS_CLAIM,
    admissionGroups: DEV_SSO_ADMISSION_GROUPS,
    administratorGroups: DEV_SSO_ADMINISTRATOR_GROUPS,
    people,
    get person() {
      return current;
    },
    setPerson(key) {
      const next = find(key);
      if (!next) throw new Error(`Unknown test person ${key}.`);
      current = next;
    },
    /** The `sso` identity input Atlas takes for `protocol` ("oidc" or "saml"). */
    ssoInput(protocol) {
      const groups = {
        admissionGroups: [...DEV_SSO_ADMISSION_GROUPS],
        administratorGroups: [...DEV_SSO_ADMINISTRATOR_GROUPS],
        groupsClaim: DEV_SSO_GROUPS_CLAIM,
      };
      if (protocol === "oidc")
        return {
          protocol: "oidc",
          issuer: origin,
          ...DEV_SSO_CLIENT,
          ...groups,
        };
      if (protocol === "saml")
        return {
          protocol: "saml",
          entryPoint: `${origin}/sso`,
          idpCert: signing.pem,
          idpEntityId: DEV_SSO_IDP_ENTITY_ID,
          ...groups,
        };
      throw new Error(`Unknown protocol ${protocol}.`);
    },
    close: () =>
      new Promise((done) => {
        server.closeAllConnections?.();
        server.close(() => done());
      }),
  };
}
