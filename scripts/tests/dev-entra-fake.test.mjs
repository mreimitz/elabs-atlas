// DG-401 slice C2: the stand-in Microsoft Entra the setup wizard's walk step signs in with
// (scripts/dev-entra-fake.mjs). Its person is the development user Bea, so after setup she is
// the first administrator and signs in through the development sign-in; and a real test
// sign-in (createSetupProbes, the server's own) passes with the right secret and is refused
// with the wrong one, as Microsoft would.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  FAKE_ENTRA,
  createFakeEntraFetch,
  fakeEntraAuthorize,
} from "../dev-entra-fake.mjs";
import { createSetupProbes } from "../../server/managed/setup-probes.mjs";

process.env.ATLAS_DEV_IDENTITY = "1";
const { DEVELOPMENT_TENANT_ID, DEVELOPMENT_USERS } =
  await import("../../server/managed/dev-identity.mjs");

const REDIRECT = "http://localhost:6199/api/auth/callback";

const connection = (clientSecret = FAKE_ENTRA.clientSecret) => ({
  provider: "entra",
  tenantId: FAKE_ENTRA.tenantId,
  clientId: FAKE_ENTRA.clientId,
  clientSecret,
});

/** One test sign-in as the browser and the server would run it. */
async function signIn(probes, held) {
  const { start } = await probes.beginSignIn(held, REDIRECT);
  assert.ok(start, "the test sign-in starts");
  const back = new URL(fakeEntraAuthorize(start.authorizationUrl));
  assert.equal(`${back.origin}${back.pathname}`, REDIRECT);
  assert.equal(back.searchParams.get("state"), start.state);
  return probes.completeSignIn(
    {
      connection: held,
      redirectUri: REDIRECT,
      nonce: start.nonce,
      pkceVerifier: start.pkceVerifier,
    },
    `${REDIRECT}${back.search}`,
    start.state,
  );
}

test("the stand-in's person is the development user Bea, in the development tenant", () => {
  const bea = DEVELOPMENT_USERS.find((user) => user.key === "bea");
  assert.equal(FAKE_ENTRA.tenantId, DEVELOPMENT_TENANT_ID);
  assert.equal(FAKE_ENTRA.person.objectId, bea.objectId);
  assert.equal(FAKE_ENTRA.person.name, bea.displayName);
  assert.equal(FAKE_ENTRA.person.email, bea.mail);
  assert.equal(
    bea.groupIds.length > 0,
    true,
    "Bea can sign in through the development sign-in after setup",
  );
});

test("a test sign-in with the right secret passes and names Bea", async () => {
  const probes = createSetupProbes({ fetch: createFakeEntraFetch() });
  const result = await signIn(probes, connection());
  assert.equal(result.kind, "success", result.message);
  assert.equal(result.identity.tenantId, FAKE_ENTRA.tenantId);
  assert.equal(result.identity.objectId, FAKE_ENTRA.person.objectId);
  assert.equal(result.identity.name, FAKE_ENTRA.person.name);
  assert.equal(result.identity.email, FAKE_ENTRA.person.email);
});

test("a wrong secret is refused at the code exchange in plain words", async () => {
  const probes = createSetupProbes({ fetch: createFakeEntraFetch() });
  const result = await signIn(probes, connection("not-the-secret"));
  assert.equal(result.kind, "failure");
  assert.match(result.message, /refused the client secret/);
});

test("a code carrying another PKCE challenge is refused", async () => {
  const probes = createSetupProbes({ fetch: createFakeEntraFetch() });
  const held = connection();
  const { start } = await probes.beginSignIn(held, REDIRECT);
  const back = new URL(fakeEntraAuthorize(start.authorizationUrl));
  const result = await probes.completeSignIn(
    {
      connection: held,
      redirectUri: REDIRECT,
      nonce: start.nonce,
      pkceVerifier: `${start.pkceVerifier}x`,
    },
    `${REDIRECT}${back.search}`,
    start.state,
  );
  assert.equal(result.kind, "failure");
});

test("the browser half answers only the development tenant's sign-in address", () => {
  assert.throws(
    () =>
      fakeEntraAuthorize(
        "https://login.microsoftonline.com/other/oauth2/v2.0/authorize?redirect_uri=http://x/",
      ),
    /development tenant/,
  );
  assert.throws(
    () => fakeEntraAuthorize("https://example.org/authorize"),
    /development tenant/,
  );
});
