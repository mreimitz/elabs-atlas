// DG-399 B1: a test SAML identity provider on 127.0.0.1 and the responses
// it signs, shared by the SAML unit test (scripts/tests/managed-better-auth-saml.test.mjs)
// and the PostgreSQL run (scripts/integration/managed-better-auth.test.mjs).
// The XML signature is samlify's own (the samlify @better-auth/sso bundles;
// not a dependency of Atlas).
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { inflateRawSync } from "node:zlib";
import { randomUUID } from "node:crypto";
import { keyWithCertificate } from "../../saml-certificate.mjs";

// The samlify that @better-auth/sso bundles (not a dependency of Atlas).
export const samlify = createRequire(import.meta.resolve("@better-auth/sso"))(
  "samlify",
);

// The development origin both tests use, and its service provider entity ID.
export const SAML_TEST_ORIGIN = "http://localhost:4173";
export const SP_ENTITY_ID = `${SAML_TEST_ORIGIN}/api/identity/better-auth/sso/saml2/sp/metadata?providerId=saml`;
export const IDP_ENTITY_ID = "https://idp.test/saml/entity";

const RSA_SHA256 = "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256";
const ASSERTION_XPATH =
  "/*[local-name(.)='Response']/*[local-name(.)='Assertion']";

const escapeXml = (value) =>
  String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/**
 * An unsigned SAML Response with one assertion. `inResponseTo` null leaves
 * it out (an unsolicited response), `groups` null the groups attribute.
 */
export function responseXml({
  inResponseTo,
  destination,
  audience = SP_ENTITY_ID,
  issuer = IDP_ENTITY_ID,
  nameId = "idp-person-1",
  email = "Sam@Corp.Example",
  name = "Sam Saml",
  groups = ["atlas-users"],
  assertionId = `_a${randomUUID()}`,
}) {
  const now = new Date();
  const at = (ms) => new Date(now.getTime() + ms).toISOString();
  const reply =
    inResponseTo === null ? "" : ` InResponseTo="${escapeXml(inResponseTo)}"`;
  const attribute = (attributeName, values) =>
    `<saml:Attribute Name="${attributeName}">${[]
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
    `<saml:Assertion xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="${assertionId}" Version="2.0" IssueInstant="${at(0)}">` +
    `<saml:Issuer>${escapeXml(issuer)}</saml:Issuer>` +
    `<saml:Subject><saml:NameID Format="urn:oasis:names:tc:SAML:2.0:nameid-format:persistent">${escapeXml(nameId)}</saml:NameID>` +
    `<saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer"><saml:SubjectConfirmationData NotOnOrAfter="${at(300000)}" Recipient="${escapeXml(destination)}"${reply}/></saml:SubjectConfirmation></saml:Subject>` +
    `<saml:Conditions NotBefore="${at(-60000)}" NotOnOrAfter="${at(300000)}"><saml:AudienceRestriction><saml:Audience>${escapeXml(audience)}</saml:Audience></saml:AudienceRestriction></saml:Conditions>` +
    `<saml:AuthnStatement AuthnInstant="${at(0)}" SessionIndex="_s${randomUUID()}"><saml:AuthnContext><saml:AuthnContextClassRef>urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport</saml:AuthnContextClassRef></saml:AuthnContext></saml:AuthnStatement>` +
    `<saml:AttributeStatement>${attribute("email", email)}${attribute("displayName", name)}${groups === null ? "" : attribute("groups", groups)}</saml:AttributeStatement>` +
    `</saml:Assertion></samlp:Response>`
  );
}

/** Signs the response's assertion (enveloped, after its Issuer). */
export function signAssertion(xml, { privateKey, pem }) {
  return samlify.SamlLib.constructSAMLSignature({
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

/** The test SAML identity provider on 127.0.0.1 (one per test). */
export async function startIdp(t) {
  const signing = keyWithCertificate("Atlas test IdP");
  const other = keyWithCertificate("Atlas test IdP");
  const requests = [];
  let entryPoint;
  const server = createServer((req, res) => {
    const url = new URL(req.url, entryPoint);
    if (url.pathname !== "/sso" || req.method !== "GET") {
      res.writeHead(404);
      return res.end();
    }
    // The redirect binding: base64 of the raw-deflated AuthnRequest.
    const xml = inflateRawSync(
      Buffer.from(url.searchParams.get("SAMLRequest") ?? "", "base64"),
    ).toString("utf8");
    const request = {
      id: /\sID="([^"]+)"/.exec(xml)?.[1],
      acs: /AssertionConsumerServiceURL="([^"]+)"/.exec(xml)?.[1],
      issuer: /<saml:Issuer[^>]*>([^<]+)</.exec(xml)?.[1],
      relayState: url.searchParams.get("RelayState"),
    };
    requests.push(request);
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(request));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  entryPoint = `http://127.0.0.1:${server.address().port}/sso`;
  t.after(() => new Promise((done) => server.close(done)));
  return {
    get entryPoint() {
      return entryPoint;
    },
    signing,
    other,
    requests,
    /** The browser follows the engine's redirect to the provider. */
    async receive(redirectUrl) {
      const url = new URL(redirectUrl);
      assert.equal(`${url.origin}${url.pathname}`, entryPoint);
      const answer = await fetch(url);
      assert.equal(answer.status, 200);
      return answer.json();
    },
  };
}
