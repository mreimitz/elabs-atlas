// DG-401: the setup wizard's rules, without React. The screens read every decision from
// `src/managed/setup/setup-model.ts`; the stand-in server the preview uses lives in
// `setup-fixtures.ts` with the shapes of the setup routes (slice C2 wires the real ones).
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { GOOGLE_CALLBACK_PATH } from "../../server/managed/identity-port/better-auth.mjs";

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
  assert.deepEqual(model.offeredProviders(SETUP_STATE.capabilities), [
    "entra",
    "better-auth",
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

test("personal sign-in: Google is mandatory, its secret is needed unless held", () => {
  const base = model.signInDraft(SETUP_STATE);
  const draft = (personal) => ({
    ...base,
    provider: "better-auth",
    admission: "invitation",
    personal: { ...base.personal, ...personal },
  });
  assert.deepEqual(
    Object.keys(model.signInErrors(draft({}), false)).sort(),
    ["googleClientId", "googleClientSecret"],
    "a personal sign-in without Google is never complete",
  );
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
