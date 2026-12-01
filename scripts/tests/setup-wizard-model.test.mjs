// DG-401: the setup wizard's rules, without React. The screens read every decision from
// `src/managed/setup/setup-model.ts`; the stand-in server the preview uses lives in
// `setup-fixtures.ts` with the shapes of the setup routes (slice C2 wires the real ones).
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  GOOGLE_CALLBACK_PATH,
  SAML_ACS_PATH,
  SSO_CALLBACK_PATH,
  samlEntityId,
} from "../../server/managed/identity-port/better-auth.mjs";
import { SAML_CERT_MAX } from "../../server/managed/identity-config.mjs";
import {
  connectionState,
  signInFrom,
} from "../../server/managed/setup-connections.mjs";
import { groupsSentence } from "../../server/managed/setup-probes.mjs";
import { keyWithCertificate } from "../saml-certificate.mjs";
import {
  PASSWORD_MAX as ENGINE_PASSWORD_MAX,
  PASSWORD_MIN as ENGINE_PASSWORD_MIN,
} from "../../server/managed/identity-port/engine-password.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const model = await load("src/managed/setup/setup-model.ts");
const fixtures = await load("src/managed/setup/setup-fixtures.ts");
const { SETUP_STATE } = fixtures;

const ZERO = "00000000-0000-4000-8000-000000000000";
const GOOGLE = {
  googleClientId: "000000000000-abc123.apps.googleusercontent.com",
  googleClientSecret: "stand-in",
};
const entraDraft = (patch = {}) => {
  const draft = model.signInDraft(SETUP_STATE);
  return {
    ...draft,
    provider: "entra",
    admission: "directory-groups",
    ...patch,
    entra: {
      ...draft.entra,
      tenantId: ZERO,
      clientId: ZERO,
      clientSecret: "value",
      eligibilityGroupIds: ZERO,
      ...(patch.entra ?? {}),
    },
  };
};

test("the four steps run in the brief's order", () => {
  assert.deepEqual(
    model.SETUP_STEPS.map((step) => step.id),
    ["organization", "sign-in", "email", "administrator"],
  );
});

test("a setting fixed by an environment key names its key; a stored one names none", () => {
  const fixed = SETUP_STATE.organization.publicOrigin;
  assert.equal(model.isFixed(fixed), true);
  assert.equal(model.fixedKey(fixed), "ATLAS_PUBLIC_ORIGIN");
  assert.equal(model.isFixed(SETUP_STATE.organization.name), false);
  assert.equal(model.fixedKey(SETUP_STATE.organization.name), null);
});

test("a sign-in method whose item has not landed is not offered", () => {
  assert.deepEqual(
    model.offeredProviders({
      identity: { entra: true, "better-auth": true, "enterprise-sso": false },
    }),
    ["entra", "better-auth"],
  );
  // DG-399: the server offers enterprise single sign-on, and so does the stand-in.
  assert.deepEqual(model.offeredProviders(SETUP_STATE.capabilities), [
    "entra",
    "better-auth",
    "enterprise-sso",
  ]);
  assert.deepEqual(
    model.offeredProviders({
      identity: { entra: true, "better-auth": false, "enterprise-sso": true },
    }),
    ["entra", "enterprise-sso"],
  );
});

test("a draft never starts with a secret, even when the server holds one", () => {
  assert.equal(model.signInDraft(SETUP_STATE).entra.clientSecret, "");
  assert.equal(model.mailDraft(SETUP_STATE).smtp.password, "");
});

// DG-401 slice C2, found by the setup walk: a new database reports the sign-in method, the
// admission and the mail adapter as "" (not chosen yet); the sign-in step then looked up a
// provider name for "" and the page crashed.
test("a new database's unchosen method, admission and mail start from the defaults", () => {
  const unchosen = (state) => ({
    ...state,
    signIn: {
      ...state.signIn,
      provider: fixtures.stored(""),
      admission: fixtures.stored(""),
    },
    mail: { ...state.mail, adapter: fixtures.stored("") },
  });
  const fresh = unchosen(SETUP_STATE);
  const signIn = model.signInDraft(fresh);
  assert.equal(signIn.provider, "entra");
  assert.equal(signIn.admission, "directory-groups");
  assert.equal(model.mailDraft(fresh).adapter, "smtp");

  // Only personal sign-in offered: it is the start, with its own first admission form.
  const personal = model.signInDraft(
    unchosen({
      ...SETUP_STATE,
      capabilities: {
        ...SETUP_STATE.capabilities,
        identity: {
          entra: false,
          "better-auth": true,
          "enterprise-sso": false,
        },
      },
    }),
  );
  assert.equal(personal.provider, "better-auth");
  assert.equal(personal.admission, "invitation");

  // A chosen value is kept as it is.
  assert.equal(model.signInDraft(SETUP_STATE).provider, "entra");
  assert.equal(model.mailDraft(SETUP_STATE).adapter, "smtp");
});

test("organization: name and short name are required, the short name stays short", () => {
  assert.deepEqual(
    Object.keys(model.organizationErrors({ name: " ", shortName: "" })).sort(),
    ["name", "shortName"],
  );
  assert.ok(
    model.organizationErrors({
      name: "Example",
      shortName: "x".repeat(25),
    }).shortName,
  );
  assert.deepEqual(
    model.organizationErrors({ name: "Example", shortName: "Ex" }),
    {},
  );
});

test("Entra: IDs must be UUIDs, the secret is needed unless held, groups only for the group rule", () => {
  assert.deepEqual(model.signInErrors(entraDraft(), false), {});
  const bad = model.signInErrors(
    entraDraft({
      entra: {
        clientId: "not-an-id",
        clientSecret: "",
        eligibilityGroupIds: "",
      },
    }),
    false,
  );
  assert.deepEqual(Object.keys(bad).sort(), [
    "clientId",
    "clientSecret",
    "eligibilityGroupIds",
  ]);
  assert.equal(
    model.signInErrors(entraDraft({ entra: { clientSecret: "" } }), true)
      .clientSecret,
    undefined,
    "a held secret counts as given",
  );
  assert.equal(
    model.signInErrors(
      entraDraft({
        admission: "invitation",
        entra: { eligibilityGroupIds: "" },
      }),
      false,
    ).eligibilityGroupIds,
    undefined,
  );
  assert.ok(
    model.signInErrors(
      entraDraft({ entra: { eligibilityGroupIds: `${ZERO}, nope` } }),
      false,
    ).eligibilityGroupIds,
  );
});

test("the domain rule needs well-formed domains, whatever the provider", () => {
  const base = model.signInDraft(SETUP_STATE);
  const personal = {
    ...base,
    provider: "better-auth",
    admission: "domain",
    personal: { ...base.personal, ...GOOGLE },
  };
  assert.ok(model.signInErrors({ ...personal, domains: "" }, false).domains);
  assert.ok(
    model.signInErrors({ ...personal, domains: "example.org, @bad" }, false)
      .domains,
  );
  assert.deepEqual(
    model.signInErrors(
      { ...personal, domains: "example.org, mail.example.org" },
      false,
    ),
    {},
  );
});

// DG-401 (owner decision 2026-11-29, carried out 2026-12-01): Google is optional while email
// and password is on; one way to sign in stays on, and one Google key alone is refused.
test("personal sign-in: Google is optional beside email and password, never half set up", () => {
  const base = model.signInDraft(SETUP_STATE);
  const draft = (personal) => ({
    ...base,
    provider: "better-auth",
    admission: "invitation",
    personal: { ...base.personal, ...personal },
  });
  assert.deepEqual(
    model.signInErrors(draft({ emailPassword: true }), false),
    {},
    "email and password alone is a complete personal sign-in",
  );
  assert.deepEqual(
    Object.keys(model.signInErrors(draft({ emailPassword: false }), false)),
    ["googleClientId"],
    "neither Google nor email and password leaves nobody a way in",
  );
  assert.deepEqual(
    model.signInErrors(draft({ emailPassword: true }), true),
    {},
    "an older secret the server holds does not turn Google on",
  );
  assert.deepEqual(
    Object.keys(
      model.signInErrors(
        draft({ googleClientId: GOOGLE.googleClientId }),
        false,
      ),
    ),
    ["googleClientSecret"],
    "a client ID without its secret is refused",
  );
  assert.deepEqual(
    Object.keys(
      model.signInErrors(
        draft({ googleClientSecret: GOOGLE.googleClientSecret }),
        false,
      ),
    ),
    ["googleClientId"],
    "a secret without its client ID is refused",
  );
  assert.equal(model.signInNeedsTest(draft({})), false, "nothing to test");
  assert.equal(model.signInNeedsTest(draft(GOOGLE)), true);
  assert.equal(model.signInNeedsTest(entraDraft()), true);
  assert.deepEqual(
    Object.keys(
      model.signInErrors(draft({ ...GOOGLE, emailPassword: false }), false),
    ),
    [],
    "Google alone is enough; email and password is optional",
  );
  assert.ok(
    model.signInErrors(
      draft({ ...GOOGLE, googleClientId: "not-a-client" }),
      false,
    ).googleClientId,
  );
  assert.equal(
    model.signInErrors(draft({ ...GOOGLE, googleClientSecret: "" }), true)
      .googleClientSecret,
    undefined,
    "a held secret counts as given",
  );
  const held = {
    ...SETUP_STATE.signIn,
    personal: {
      ...SETUP_STATE.signIn.personal,
      googleClientSecret: {
        ...SETUP_STATE.signIn.personal.googleClientSecret,
        secretSet: true,
      },
    },
  };
  assert.equal(model.providerSecretHeld(draft({}), held), true);
  assert.equal(
    model.providerSecretHeld({ ...draft({}), provider: "entra" }, held),
    false,
    "Google's held secret never stands in for Entra's",
  );
});

// DG-397: the address setup shows for the Google OAuth client is the server's own callback
// route (GOOGLE_CALLBACK_PATH, the identity contract), never a guessed one.
test("Google's redirect address is the Better Auth adapter's callback route", () => {
  assert.equal(
    model.googleRedirectUri("https://atlas.example.org/"),
    "https://atlas.example.org/api/identity/better-auth/callback/google",
  );
  assert.equal(
    model.googleRedirectUri("https://atlas.example.org"),
    `https://atlas.example.org${GOOGLE_CALLBACK_PATH}`,
  );
});

test("admission: groups only with Entra, open only without it and only where the server offers it", () => {
  const capabilities = SETUP_STATE.capabilities;
  const openOffered = { ...capabilities, admission: { open: true } };
  assert.deepEqual(model.admissionFormsFor("entra", openOffered), [
    "directory-groups",
    "invitation",
    "domain",
  ]);
  assert.deepEqual(model.admissionFormsFor("better-auth", openOffered), [
    "invitation",
    "domain",
    "open",
  ]);
  // Owner decision 2026-11-30: open admission is built but not offered yet.
  assert.equal(capabilities.admission.open, false);
  assert.deepEqual(model.admissionFormsFor("better-auth", capabilities), [
    "invitation",
    "domain",
  ]);
});

test("the person's own mailbox is offered only through Entra with delegated access", () => {
  const draft = entraDraft();
  assert.equal(
    model.ownMailboxOffered({
      ...draft,
      entra: { ...draft.entra, directoryAccess: "delegated" },
    }),
    true,
  );
  assert.equal(
    model.ownMailboxOffered({
      ...draft,
      entra: { ...draft.entra, directoryAccess: "application" },
    }),
    false,
  );
  assert.equal(
    model.ownMailboxOffered({ ...draft, provider: "better-auth" }),
    false,
  );
});

test("mail: SMTP needs a host, a valid port, a sender, and a password with a user name", () => {
  const draft = model.mailDraft(SETUP_STATE);
  const smtp = (patch) => ({
    ...draft,
    adapter: "smtp",
    smtp: { ...draft.smtp, ...patch },
  });
  assert.deepEqual(
    model.mailErrors(smtp({ username: "", password: "" }), false),
    {},
  );
  assert.deepEqual(
    Object.keys(
      model.mailErrors(
        smtp({ host: "", port: "70000", sender: "nobody", username: "atlas" }),
        false,
      ),
    ).sort(),
    ["host", "password", "port", "sender"],
  );
  assert.equal(
    model.mailErrors(smtp({ username: "atlas", password: "" }), true).password,
    undefined,
  );
  assert.deepEqual(
    model.mailErrors({ ...draft, adapter: "none", smtp: { host: "" } }, false),
    {},
  );
});

test("Continue: sign-in and SMTP wait for a passed test; the administrator is the tested person", () => {
  const base = {
    organization: model.organizationDraft(SETUP_STATE),
    signInTested: null,
    mail: { ...model.mailDraft(SETUP_STATE), adapter: "smtp" },
    mailErrors: {},
    mailTested: null,
    administrator: fixtures.FIXTURE_ADMINISTRATOR,
    administratorChoice: "tested",
    typedAdministrator: { email: "", password: "", name: "" },
  };
  const passed = { kind: "success", message: "ok" };
  const failed = { kind: "failure", message: "no" };
  assert.equal(model.canContinue("organization", base), true);
  assert.equal(model.canContinue("sign-in", base), false);
  assert.equal(
    model.canContinue("sign-in", { ...base, signInTested: failed }),
    false,
  );
  assert.equal(
    model.canContinue("sign-in", { ...base, signInTested: passed }),
    true,
  );
  assert.equal(model.canContinue("email", base), false);
  assert.equal(
    model.canContinue("email", { ...base, mailTested: passed }),
    true,
  );
  assert.equal(
    model.canContinue("email", {
      ...base,
      mailTested: passed,
      mailErrors: { host: "x" },
    }),
    false,
  );
  assert.equal(
    model.canContinue("email", {
      ...base,
      mail: { ...base.mail, adapter: "none" },
    }),
    true,
  );
  assert.equal(
    model.canContinue("email", {
      ...base,
      mail: { ...base.mail, adapter: "graph-delegated" },
    }),
    true,
    "the person's own mailbox has nothing to test in setup",
  );
  assert.equal(model.canContinue("administrator", base), true);
  assert.equal(
    model.canContinue("administrator", { ...base, administrator: null }),
    false,
    "nobody becomes administrator without a passed test sign-in",
  );
  const typed = { ...base, administrator: null, administratorChoice: "typed" };
  assert.equal(
    model.canContinue("administrator", typed),
    false,
    "an empty typed administrator is not enough",
  );
  assert.equal(
    model.canContinue("administrator", {
      ...typed,
      typedAdministrator: {
        email: "ada@example.org",
        password: "x".repeat(12),
        name: "",
      },
    }),
    true,
    "a typed administrator needs no test sign-in",
  );
  assert.equal(
    model.canContinue("administrator", {
      ...base,
      administratorChoice: null,
    }),
    false,
    "no way to name an administrator, no Finish",
  );
});

// DG-401 (owner decision 2026-12-01): the typed first administrator is offered whenever
// Atlas's own sign-in has email and password on; the tested account only where a test runs.
test("the first administrator: typed with email and password on, the tested account with a test", () => {
  const base = model.signInDraft(SETUP_STATE);
  const personal = (patch) => ({
    ...base,
    provider: "better-auth",
    admission: "invitation",
    personal: { ...base.personal, ...patch },
  });
  assert.deepEqual(
    model.administratorChoices(personal({ emailPassword: true })),
    ["typed"],
  );
  assert.deepEqual(
    model.administratorChoices(personal({ ...GOOGLE, emailPassword: true })),
    ["tested", "typed"],
  );
  assert.deepEqual(
    model.administratorChoices(personal({ ...GOOGLE, emailPassword: false })),
    ["tested"],
  );
  assert.deepEqual(
    model.administratorChoices(entraDraft()),
    ["tested"],
    "Entra keeps the tested identity, whatever the personal switch says",
  );
  assert.deepEqual(
    Object.keys(
      model.administratorErrors({ email: "nobody", password: "", name: "" }),
    ).sort(),
    ["email", "password"],
  );
  const ok = { email: " ada@example.org ", password: "x".repeat(12), name: "" };
  assert.deepEqual(model.administratorErrors(ok), {});
  assert.ok(
    model.administratorErrors({ ...ok, password: "x".repeat(11) }).password,
  );
  assert.ok(
    model.administratorErrors({ ...ok, password: "x".repeat(129) }).password,
  );
  // The server refuses a name over 120 characters (server/managed/setup.mjs).
  assert.equal(
    model.administratorErrors({ ...ok, name: "n".repeat(120) }).name,
    undefined,
  );
  assert.ok(model.administratorErrors({ ...ok, name: "n".repeat(121) }).name);
});

test("the wizard's password bounds are the identity engine's", () => {
  assert.equal(model.PASSWORD_MIN, ENGINE_PASSWORD_MIN);
  assert.equal(model.PASSWORD_MAX, ENGINE_PASSWORD_MAX);
});

test("the stand-in server answers like the contract: token, tests and completion", async () => {
  const ok = fixtures.fixtureSetupApi("success", 0);
  assert.equal(await ok.state(), null, "no state before the token");
  await assert.rejects(ok.saveOrganization({ name: "A", shortName: "A" }), {
    name: "SetupEndedError",
  });
  assert.equal(await ok.submitToken("atlas-setup-wrong"), "refused");
  assert.equal(await ok.submitToken(fixtures.FIXTURE_TOKEN), "accepted");
  const draft = entraDraft();
  assert.equal((await ok.testSignIn(draft)).kind, "success");
  const state = await ok.state();
  assert.equal(state.signInTest.kind, "success");
  assert.equal(state.administrator.provider, "entra");
  await ok.complete();
  assert.equal(await ok.state(), null, "completion ends the setup session");
  const failing = fixtures.fixtureSetupApi("failure", 0);
  await failing.submitToken(fixtures.FIXTURE_TOKEN);
  const answer = await failing.testSignIn(draft);
  assert.equal(answer.kind, "failure");
  assert.ok(answer.message.length > 0, "the failure is explained in words");
  assert.equal((await failing.state()).administrator, null);
  // A typed administrator under Entra is refused, as the server's 409.
  const entraOnly = fixtures.fixtureSetupApi("success", 0);
  await entraOnly.submitToken(fixtures.FIXTURE_TOKEN);
  await assert.rejects(
    entraOnly.complete({ email: "ada@example.org", password: "x".repeat(12) }),
    { name: "SetupRefusedError" },
  );
});

test("the fixtures hold no real secret, tenant or company", () => {
  const text = JSON.stringify({
    state: SETUP_STATE,
    administrator: fixtures.FIXTURE_ADMINISTRATOR,
    failures: fixtures.FIXTURE_FAILURES,
    token: fixtures.FIXTURE_TOKEN,
  });
  for (const id of text.match(
    /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
  ) ?? [])
    assert.match(id, /^0{8}-0{4}-[0-9]0{3}-[0-9]0{3}-0{11}[0-9]$/, id);
  for (const host of text.match(/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/gi) ??
    [])
    assert.match(host, /(^|\.)example\.(org|com)$/i, host);
});

// DG-399 D4: enterprise single sign-on in the wizard. The server (setup-connections.mjs) is
// authoritative; these tests hold the wizard's checks, its request and its words to it.
const NO_SOURCES = () => ({ environment: {}, secrets: {}, stored: new Map() });
const ssoDraft = (sso = {}, patch = {}) => {
  const draft = model.signInDraft(SETUP_STATE);
  return {
    ...draft,
    provider: "enterprise-sso",
    admission: "directory-groups",
    ...patch,
    sso: {
      ...draft.sso,
      protocol: "oidc",
      issuer: "https://login.example.org",
      clientId: "atlas",
      clientSecret: "s3cret-value",
      admissionGroups: "atlas-people, atlas-admins",
      administratorGroups: "atlas-admins",
      groupsClaim: "groups",
      ...sso,
    },
  };
};
const CERT = keyWithCertificate("idp.example.org").pem;
const samlSso = (sso = {}) =>
  ssoDraft({
    protocol: "saml",
    samlEntryPoint: "https://login.example.org/saml/sso",
    samlIdpCert: CERT,
    samlIdpEntityId: "https://login.example.org/saml",
    ...sso,
  });
/** The server's answer to a draft: its refusal's sentence, or null when it takes it. */
const serverRefusal = (request, sources = NO_SOURCES()) => {
  try {
    signInFrom(request, sources, { full: true });
    return null;
  } catch (error) {
    assert.equal(error.name, "ConnectionError", String(error));
    return error.message;
  }
};
const settingsOf = (sources) => connectionState(sources).signIn;

test("enterprise single sign-on: the draft starts from the server's settings and admits by its groups", () => {
  const draft = model.signInDraft(SETUP_STATE);
  assert.equal(draft.sso.protocol, "oidc");
  assert.equal(draft.sso.clientSecret, "", "a secret never comes back");
  assert.equal(draft.sso.groupsClaim, "groups");
  // The server's state shape, read by the wizard as it comes.
  const settings = settingsOf(NO_SOURCES());
  const fresh = model.signInDraft({ ...SETUP_STATE, signIn: settings });
  assert.equal(fresh.sso.protocol, "oidc");
  assert.equal(
    model.signInDraft({
      ...SETUP_STATE,
      signIn: {
        ...settings,
        sso: { ...settings.sso, protocol: fixtures.stored("saml") },
      },
    }).sso.protocol,
    "saml",
  );
  // Only enterprise single sign-on offered on a new database: it starts with its groups.
  const only = model.signInDraft({
    ...SETUP_STATE,
    capabilities: {
      ...SETUP_STATE.capabilities,
      identity: { entra: false, "better-auth": false, "enterprise-sso": true },
    },
    signIn: {
      ...SETUP_STATE.signIn,
      provider: fixtures.stored(""),
      admission: fixtures.stored(""),
    },
  });
  assert.equal(only.provider, "enterprise-sso");
  assert.equal(only.admission, "directory-groups");
  assert.deepEqual(
    model.admissionFormsFor("enterprise-sso", {
      ...SETUP_STATE.capabilities,
      admission: { open: true },
    }),
    ["directory-groups"],
  );
  // A test is always needed: Google beside it is never what the test proves.
  assert.equal(model.signInNeedsTest(ssoDraft()), true);
});

test("enterprise single sign-on: a complete form passes here and at the server", () => {
  const settings = settingsOf(NO_SOURCES());
  for (const draft of [ssoDraft(), samlSso(), ssoDraft({ groupsClaim: "" })]) {
    assert.deepEqual(model.signInErrors(draft, false, settings), {});
    assert.equal(
      serverRefusal(model.signInRequest(draft, settings)),
      null,
      draft.sso.protocol,
    );
  }
  // A held secret counts as given.
  assert.deepEqual(
    model.signInErrors(ssoDraft({ clientSecret: "" }), true, settings),
    {},
  );
});

test("enterprise single sign-on: each refused value gets the server's own sentence", () => {
  const settings = settingsOf(NO_SOURCES());
  const cases = [
    ["issuer", ssoDraft({ issuer: "http://login.example.org" })],
    ["issuer", ssoDraft({ issuer: "https://login.example.org/?tenant=1" })],
    ["issuer", ssoDraft({ issuer: "https://ada:pw@login.example.org" })],
    ["issuer", ssoDraft({ issuer: "not an address" })],
    [
      "issuer",
      ssoDraft({ issuer: `https://login.example.org/${"a".repeat(4000)}` }),
    ],
    ["clientId", ssoDraft({ clientId: "" })],
    ["clientId", ssoDraft({ clientId: "two words" })],
    ["clientId", ssoDraft({ clientId: "x".repeat(1025) })],
    ["clientSecret", ssoDraft({ clientSecret: "" })],
    ["clientSecret", ssoDraft({ clientSecret: "has space" })],
    [
      "samlEntryPoint",
      samlSso({ samlEntryPoint: "http://login.example.org/sso" }),
    ],
    [
      "samlEntryPoint",
      samlSso({ samlEntryPoint: "https://login.example.org/sso#x" }),
    ],
    ["samlIdpCert", samlSso({ samlIdpCert: "" })],
    ["samlIdpCert", samlSso({ samlIdpCert: "not a certificate!" })],
    ["samlIdpCert", samlSso({ samlIdpCert: "A".repeat(SAML_CERT_MAX + 1) })],
    ["samlIdpEntityId", samlSso({ samlIdpEntityId: "" })],
    ["samlIdpEntityId", samlSso({ samlIdpEntityId: "an entity" })],
    ["admissionGroups", ssoDraft({ admissionGroups: "" })],
    ["admissionGroups", ssoDraft({ admissionGroups: " , " })],
    ["admissionGroups", ssoDraft({ admissionGroups: "atlas people" })],
    [
      "admissionGroups",
      ssoDraft({
        admissionGroups: Array.from({ length: 101 }, (_, i) => `g${i}`).join(
          ",",
        ),
      }),
    ],
    ["administratorGroups", ssoDraft({ administratorGroups: "atlas admins" })],
    ["groupsClaim", ssoDraft({ groupsClaim: "group claim" })],
    ["groupsClaim", ssoDraft({ groupsClaim: "g".repeat(129) })],
  ];
  for (const [field, draft] of cases) {
    const errors = model.signInErrors(draft, false, settings);
    const label = `${field}: ${JSON.stringify(draft.sso[field]).slice(0, 40)}`;
    assert.deepEqual(Object.keys(errors), [field], label);
    assert.equal(
      errors[field],
      serverRefusal(model.signInRequest(draft, settings)),
      label,
    );
  }
  // The administrator groups may stay empty; the other protocol's fields are not read.
  assert.deepEqual(
    model.signInErrors(
      ssoDraft({ administratorGroups: "", samlEntryPoint: "junk" }),
      false,
      settings,
    ),
    {},
  );
});

test("enterprise single sign-on: Google beside it is optional and never half set up", () => {
  const settings = settingsOf(NO_SOURCES());
  const withGoogle = (personal) => {
    const draft = ssoDraft();
    return { ...draft, personal: { ...draft.personal, ...personal } };
  };
  assert.deepEqual(model.signInErrors(withGoogle(GOOGLE), false, settings), {});
  assert.equal(
    serverRefusal(model.signInRequest(withGoogle(GOOGLE), settings)),
    null,
  );
  assert.deepEqual(
    Object.keys(
      model.signInErrors(
        withGoogle({ googleClientSecret: "stand-in" }),
        false,
        settings,
      ),
    ),
    ["googleClientId"],
  );
  assert.deepEqual(
    Object.keys(
      model.signInErrors(
        withGoogle({ googleClientId: GOOGLE.googleClientId }),
        false,
        settings,
      ),
    ),
    ["googleClientSecret"],
  );
  // Email and password is no choice under single sign-on: it is never sent.
  const request = model.signInRequest(
    withGoogle({ emailPassword: false, requireVerifiedEmail: false }),
    settings,
  );
  assert.deepEqual(Object.keys(request.personal).sort(), [
    "googleClientId",
    "googleClientSecret",
  ]);
});

test("enterprise single sign-on: a field an environment key fixes is not checked here and never sent", () => {
  const sources = {
    environment: {
      ATLAS_AUTH_SSO_ISSUER: "https://idp.example.org",
      ATLAS_AUTH_SSO_ADMISSION_GROUPS: "atlas-people",
    },
    secrets: { ATLAS_AUTH_SSO_CLIENT_SECRET: "from-the-environment" },
    stored: new Map(),
  };
  const settings = settingsOf(sources);
  assert.equal(model.fixedKey(settings.sso.issuer), "ATLAS_AUTH_SSO_ISSUER");
  assert.equal(
    settings.sso.clientSecret.value,
    "",
    "the secret never comes back",
  );
  const state = { ...SETUP_STATE, signIn: settings };
  const start = model.signInDraft(state);
  const draft = {
    ...start,
    provider: "enterprise-sso",
    admission: "directory-groups",
    // Whatever the draft holds for a fixed field, the key's value counts.
    sso: {
      ...start.sso,
      issuer: "typed over",
      admissionGroups: "",
      clientId: "atlas",
    },
  };
  assert.deepEqual(
    model.signInErrors(
      draft,
      model.providerSecretHeld(draft, settings),
      settings,
    ),
    {},
  );
  const request = model.signInRequest(draft, settings);
  assert.deepEqual(Object.keys(request.sso).sort(), [
    "administratorGroups",
    "clientId",
    "groupsClaim",
    "protocol",
  ]);
  assert.equal(serverRefusal(request, sources), null);
  // Sent, the typed-over value would be refused: the key wins.
  assert.match(
    serverRefusal(
      { ...request, sso: { ...request.sso, issuer: "typed over" } },
      sources,
    ),
    /ATLAS_AUTH_SSO_ISSUER/,
  );

  // A key of the other protocol: the protocol is refused, in the server's words.
  const samlKey = {
    environment: {
      ATLAS_AUTH_SSO_SAML_ENTRY_POINT: "https://idp.example.org/sso",
    },
    secrets: {},
    stored: new Map(),
  };
  const samlSettings = settingsOf(samlKey);
  const oidc = ssoDraft();
  const errors = model.signInErrors(oidc, false, samlSettings);
  assert.deepEqual(Object.keys(errors), ["protocol"]);
  assert.equal(
    errors.protocol,
    serverRefusal(model.signInRequest(oidc, samlSettings), samlKey),
  );

  // A fixed protocol is left out too. The method fixed to better-auth stays a choice between
  // personal sign-in and single sign-on (lead decision 2026-12-01), so it is sent.
  const fixedProtocol = {
    environment: {
      ATLAS_IDENTITY_PROVIDER: "better-auth",
      ATLAS_AUTH_SSO_PROTOCOL: "oidc",
    },
    secrets: {},
    stored: new Map(),
  };
  const fixedSettings = settingsOf(fixedProtocol);
  const fixedRequest = model.signInRequest(ssoDraft(), fixedSettings);
  assert.equal("protocol" in fixedRequest.sso, false);
  assert.equal(fixedRequest.provider, "enterprise-sso");
  assert.equal(serverRefusal(fixedRequest, fixedProtocol), null);
});

// Lead decision 2026-12-01: ATLAS_IDENTITY_PROVIDER=better-auth starts personal sign-in or
// enterprise single sign-on, so the wizard offers both; Microsoft Entra stays locked.
test("a sign-in method fixed to better-auth still offers personal sign-in and single sign-on, as the server takes them", () => {
  const sources = () => ({
    environment: { ATLAS_IDENTITY_PROVIDER: "better-auth" },
    secrets: {},
    stored: new Map(),
  });
  const settings = settingsOf(sources());
  assert.equal(model.fixedKey(settings.provider), "ATLAS_IDENTITY_PROVIDER");
  const choices = model.providerChoices(settings, SETUP_STATE.capabilities);
  assert.equal(choices.open, true);
  assert.deepEqual(choices.kinds, [
    { kind: "entra", locked: { by: "method", key: "ATLAS_IDENTITY_PROVIDER" } },
    { kind: "better-auth", locked: null },
    { kind: "enterprise-sso", locked: null },
  ]);
  // Each open choice reaches the server as chosen, and the server takes it.
  const sso = model.signInRequest(ssoDraft(), settings);
  assert.equal(sso.provider, "enterprise-sso");
  assert.equal(
    signInFrom(sso, sources(), { full: true }).connection.provider,
    "enterprise-sso",
  );
  const personal = {
    ...model.signInDraft({ ...SETUP_STATE, signIn: settings }),
    provider: "better-auth",
    admission: "invitation",
    personal: { ...GOOGLE, emailPassword: true, requireVerifiedEmail: true },
  };
  const personalRequest = model.signInRequest(personal, settings);
  assert.equal(personalRequest.provider, "better-auth");
  assert.equal(serverRefusal(personalRequest, sources()), null);
  // The locked one is the one the server refuses.
  assert.match(
    serverRefusal(model.signInRequest(entraDraft(), settings), sources()),
    /set by ATLAS_IDENTITY_PROVIDER; change it there/,
  );
  // Stored single sign-on under that key shows as single sign-on, still open.
  const stored = connectionState({
    ...sources(),
    stored: new Map([["sign-in.provider", "enterprise-sso"]]),
  }).signIn;
  assert.equal(stored.provider.value, "enterprise-sso");
  assert.equal(
    model.providerChoices(stored, SETUP_STATE.capabilities).open,
    true,
  );

  // Any other fixed method allows only itself: the list is locked and the method not sent.
  const entraFixed = settingsOf({
    environment: { ATLAS_IDENTITY_PROVIDER: "entra" },
    secrets: {},
    stored: new Map(),
  });
  assert.equal(
    model.providerChoices(entraFixed, SETUP_STATE.capabilities).open,
    false,
  );
  // Nothing fixed: every offered method is open.
  assert.deepEqual(
    model.providerChoices(settingsOf(NO_SOURCES()), SETUP_STATE.capabilities),
    {
      open: true,
      kinds: [
        { kind: "entra", locked: null },
        { kind: "better-auth", locked: null },
        { kind: "enterprise-sso", locked: null },
      ],
    },
  );
});

// Review D4 round 1: a single sign-on key in the environment means Atlas starts with single
// sign-on, so personal sign-in is shown locked, with the server's own refusal as its note.
test("a single sign-on key in the environment locks personal sign-in, in the server's words", async () => {
  const labels = (await load("src/managed/setup/setup-labels.ts")).SETUP_LABELS;
  const cases = [
    {
      environment: { ATLAS_AUTH_SSO_ADMISSION_GROUPS: "atlas-people" },
      secrets: {},
    },
    {
      environment: {},
      secrets: { ATLAS_AUTH_SSO_CLIENT_SECRET: "from-the-environment" },
    },
    // Several keys: the note names the one the server names.
    {
      environment: {
        ATLAS_AUTH_SSO_GROUPS_CLAIM: "roles",
        ATLAS_AUTH_SSO_ISSUER: "https://idp.example.org",
        ATLAS_IDENTITY_PROVIDER: "better-auth",
      },
      secrets: {},
    },
  ];
  for (const { environment, secrets } of cases) {
    const sources = () => ({ environment, secrets, stored: new Map() });
    const settings = settingsOf(sources());
    const personal = model
      .providerChoices(settings, SETUP_STATE.capabilities)
      .kinds.find(({ kind }) => kind === "better-auth");
    assert.equal(
      personal.locked?.by,
      "single-sign-on",
      JSON.stringify(environment),
    );
    const draft = {
      ...model.signInDraft({ ...SETUP_STATE, signIn: settings }),
      provider: "better-auth",
      admission: "invitation",
      personal: { ...GOOGLE, emailPassword: true, requireVerifiedEmail: true },
    };
    assert.equal(
      labels.signIn.personalLocked(personal.locked.key),
      serverRefusal(model.signInRequest(draft, settings), sources()),
    );
  }
  // Without a single sign-on key personal sign-in stays open.
  assert.equal(
    model
      .providerChoices(settingsOf(NO_SOURCES()), SETUP_STATE.capabilities)
      .kinds.find(({ kind }) => kind === "better-auth").locked,
    null,
  );
});

// Lead decision 2026-12-01: the last sheet under single sign-on.
test("the last sheet says people join by their groups under single sign-on and names the break-glass administrator", async () => {
  const { createElement: h } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { SetupComplete, SetupFlow } = await load(
    "src/managed/setup/setup-screens.tsx",
  );
  const text = (props) =>
    renderToStaticMarkup(h(SetupComplete, props)).replace(/<[^>]+>/g, " ");
  const sso = text({ administratorName: "Ada", provider: "enterprise-sso" });
  assert.match(
    sso,
    /admission groups then sign in through your identity provider/,
  );
  assert.match(sso, /nobody needs an invitation/);
  assert.match(sso, /Ada is the break-glass administrator/);
  assert.doesNotMatch(sso, /inviting/);
  // The flow carries the method from the wizard's finish to the last sheet.
  const flow = renderToStaticMarkup(
    h(SetupFlow, {
      api: fixtures.fixtureSetupApi("success", 0),
      initial: {
        kind: "complete",
        administratorName: "Ada",
        provider: "enterprise-sso",
      },
    }),
  );
  assert.match(flow, /Ada is the break-glass administrator/);
  // Every other method keeps its words.
  for (const provider of [undefined, "entra", "better-auth"]) {
    const other = text({ administratorName: "Ada", provider });
    assert.match(other, /sign in as Ada to start inviting people/);
    assert.doesNotMatch(other, /break-glass/);
  }
});

test("the other methods send their draft as before, without the single sign-on group", () => {
  const entra = entraDraft();
  const request = model.signInRequest(entra, SETUP_STATE.signIn);
  assert.equal("sso" in request, false);
  const { sso: _sso, ...rest } = entra;
  assert.deepEqual(request, rest);
});

test("the addresses to register at the provider are the sign-in engine's", () => {
  const origin = "https://atlas.example.org";
  assert.equal(
    model.ssoRedirectUri(`${origin}/`),
    `${origin}${SSO_CALLBACK_PATH}`,
  );
  assert.equal(model.samlAcsUrl(origin), `${origin}${SAML_ACS_PATH}`);
  assert.equal(model.samlEntityId(`${origin}//`), samlEntityId(origin));
});

// Owner decision 2026-12-01, Q2: a pass says what the groups decide. The server's digest
// leaves the group mapping out, so a mapping edit keeps the pass, not the groups' answer.
test("a passed single sign-on test: the groups' answer goes stale with the mapping, the pass stays", () => {
  assert.equal(
    model.GROUP_SENTENCES.administrator,
    groupsSentence({ administrator: true, admitted: true }),
  );
  assert.equal(
    model.GROUP_SENTENCES.member,
    groupsSentence({ administrator: false, admitted: true }),
  );
  assert.equal(
    model.GROUP_SENTENCES.refused,
    groupsSentence({ administrator: false, admitted: false }),
  );
  const prefix =
    "Sign-in works: the identity provider accepted these settings and signed you in.";
  const passed = (decision) => ({
    kind: "success",
    message: `${prefix} ${model.GROUP_SENTENCES[decision]}`,
    groups: decision,
  });
  assert.equal(model.groupDecisionOf(passed("refused")), "refused");
  assert.equal(model.groupDecisionOf(passed("member")), "member");
  assert.equal(model.groupDecisionOf(fixtures.FIXTURE_FAILURES.mail), null);
  assert.equal(
    model.groupDecisionOf({
      kind: "success",
      message: fixtures.FIXTURE_SSO_PASSED,
      groups: "administrator",
    }),
    "administrator",
  );

  const tested = ssoDraft();
  assert.equal(model.testStanding(tested, tested), "current");
  assert.equal(
    model.testStanding(tested, {
      ...tested,
      personal: { ...tested.personal, ...GOOGLE },
    }),
    "current",
    "Google is no part of the test",
  );
  for (const field of ["admissionGroups", "administratorGroups", "groupsClaim"])
    assert.equal(
      model.testStanding(tested, {
        ...tested,
        sso: { ...tested.sso, [field]: "other" },
      }),
      "groups-changed",
      field,
    );
  for (const field of ["issuer", "clientId", "clientSecret"])
    assert.equal(
      model.testStanding(tested, {
        ...tested,
        sso: { ...tested.sso, [field]: "x" },
      }),
      "stale",
      field,
    );
  assert.equal(
    model.testStanding(tested, {
      ...tested,
      sso: { ...tested.sso, protocol: "saml" },
    }),
    "stale",
  );
  const saml = samlSso();
  assert.equal(
    model.testStanding(saml, {
      ...saml,
      sso: { ...saml.sso, samlIdpCert: "x" },
    }),
    "stale",
  );
  // Every other method: any change asks for a new test, as before.
  const entra = entraDraft();
  assert.equal(model.testStanding(entra, { ...entra }), "stale");

  const note = "Test again to see what the groups decide.";
  const answer = passed("administrator");
  assert.equal(model.shownTestResult(answer, "current", note), answer);
  const stale = model.shownTestResult(answer, "groups-changed", note);
  assert.equal(stale.kind, "success", "the pass stays");
  assert.equal(stale.message, `${prefix} ${note}`);
  assert.equal(model.groupDecisionOf(stale), null, "no group answer is shown");
  assert.equal(stale.groups, undefined, "nor carried");
  const failure = fixtures.FIXTURE_FAILURES["enterprise-sso"];
  assert.equal(model.shownTestResult(failure, "groups-changed", note), failure);
});

// The decision is the answer's `groups` field, never read from the message's wording.
test("the groups' decision of a passed single sign-on test is its groups field, whatever the message says", () => {
  for (const decision of ["administrator", "member", "refused"])
    assert.equal(
      model.groupDecisionOf({
        kind: "success",
        message: "Sign-in works, in other words.",
        groups: decision,
      }),
      decision,
    );
  // A message that ends in a group sentence but carries no decision reports none.
  assert.equal(
    model.groupDecisionOf({
      kind: "success",
      message: fixtures.FIXTURE_SSO_PASSED,
    }),
    null,
  );
  // An unknown value is no decision.
  assert.equal(
    model.groupDecisionOf({ kind: "success", message: "x", groups: "owner" }),
    null,
  );
  // Reworded: the groups-changed form keeps the whole message and adds the note.
  const note = "Test again to see what the groups decide.";
  const reworded = {
    kind: "success",
    message: "Sign-in works, in other words.",
    groups: "member",
  };
  assert.deepEqual(model.shownTestResult(reworded, "groups-changed", note), {
    kind: "success",
    message: `Sign-in works, in other words. ${note}`,
  });
});

// Owner decision 2026-12-01, Q1: the break-glass administrator.
test("under enterprise single sign-on the first administrator is always typed, never the tested identity", () => {
  const draft = ssoDraft();
  assert.deepEqual(model.administratorChoices(draft), ["typed"]);
  assert.deepEqual(
    model.administratorChoices({
      ...draft,
      personal: { ...draft.personal, ...GOOGLE, emailPassword: false },
    }),
    ["typed"],
  );
});

test("the stand-in server: single sign-on passes with the groups' answer and needs a typed administrator", async () => {
  const api = fixtures.fixtureSetupApi("success", 0);
  await api.submitToken(fixtures.FIXTURE_TOKEN);
  const draft = ssoDraft();
  const answer = await api.testSignIn(
    model.signInRequest(draft, SETUP_STATE.signIn),
  );
  assert.equal(model.groupDecisionOf(answer), "administrator");
  // As the server: the tester never becomes the administrator under single sign-on.
  assert.equal((await api.state()).administrator, null);
  const state = await api.saveSignIn(
    model.signInRequest(draft, SETUP_STATE.signIn),
  );
  assert.equal(state.signIn.provider.value, "enterprise-sso");
  // The stand-in's admission groups are fixed: the request leaves them out, the key stays.
  assert.equal(state.signIn.sso.admissionGroups.source.kind, "environment");
  await assert.rejects(api.complete(), { name: "SetupRefusedError" });
  await api.complete({ email: "ada@example.org", password: "x".repeat(12) });
  assert.equal(await api.state(), null);
});

// Review D4 round 1: the protocol's refusal describes the protocol's radio group.
test("the single sign-on protocol's error is tied to its radio group", async () => {
  const { createElement: h } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { EnterpriseSignInForm } = await load(
    "src/managed/setup/enterprise-sign-in-form.tsx",
  );
  const sources = {
    environment: {
      ATLAS_AUTH_SSO_SAML_ENTRY_POINT: "https://idp.example.org/sso",
    },
    secrets: {},
    stored: new Map(),
  };
  const settings = settingsOf(sources);
  const draft = ssoDraft();
  const errors = model.signInErrors(draft, false, settings);
  assert.ok(errors.protocol);
  const html = renderToStaticMarkup(
    h(EnterpriseSignInForm, {
      draft,
      settings,
      publicOrigin: "https://atlas.example.org",
      errors,
      onChange: () => {},
    }),
  );
  const group = html.match(/<[^>]*role="radiogroup"[^>]*>/)?.[0];
  assert.ok(group, "a radio group is drawn");
  assert.match(group, /aria-invalid="true"/);
  const ids = /aria-describedby="([^"]+)"/.exec(group)?.[1].split(" ") ?? [];
  const described = ids
    .map((id) => {
      const at = html.indexOf(`id="${id}"`);
      if (at < 0) return "";
      const open = html.indexOf(">", at) + 1;
      return html.slice(open, html.indexOf("<", open));
    })
    .join(" ");
  const escaped = (text) => text.replace(/&/g, "&amp;").replace(/'/g, "&#x27;");
  assert.ok(
    described.includes(escaped(errors.protocol)) ||
      described.includes(errors.protocol),
    `described by: ${described}`,
  );
});

// DG-64 S3d: a test the address guard refused never reached a provider, so no provider's code is shown.
test("a refused address shows no provider's code, a provider's own code is shown", async () => {
  const { providerCodeLine } = await load("src/managed/setup/setup-labels.ts");
  assert.equal(
    providerCodeLine({ kind: "failure", providerCode: "address-refused" }),
    null,
  );
  assert.equal(
    providerCodeLine({ kind: "failure", providerCode: "invalid_client" }),
    "Provider’s code: invalid_client",
  );
  assert.equal(providerCodeLine({ kind: "failure" }), null);
  assert.equal(providerCodeLine({ kind: "success", providerCode: "x" }), null);
});
