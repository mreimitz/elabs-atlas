// DG-398 deliverable A, contract D criterion 7: every deployment admits by exactly one form, and
// each form has a test that admits the right person and refuses the wrong one.
//
// - `invitation` (Better Auth without single sign-on): managed-better-auth-invitation.test.mjs
//   (an invited person accepts the link and signs in; a wrong, used, cancelled or unknown link
//   and an uninvited person are refused) and managed-better-auth-google.test.mjs (an invited
//   Google address is admitted, an uninvited one refused).
// - `directory-groups` (Entra, the development identity, Better Auth with single sign-on):
//   managed-better-auth-sso.test.mjs ("a person in a mapped group signs in", "a person outside
//   every mapped group is refused") and identity-port-conformance.test.mjs (the Entra eligibility
//   groups).
//
// This file holds the setting (ATLAS_ADMISSION_POLICY: no deployment starts without a form, with
// an unbuilt form or with one its sign-in method cannot enforce) and the invitation's delivery
// (contract E mail criterion 3: a link to copy, never a server error).
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  ADMISSION_POLICIES,
  ManagedConfigError,
  admissionPolicyFor,
  loadManagedConfig,
} from "../../server/managed/config.mjs";
import { validateBetterAuthIdentityConfig } from "../../server/managed/identity-config.mjs";
import { betterAuthInput } from "./helpers/better-auth-fake.mjs";
import {
  deliverEmailInvitation,
  invitationTokenHash,
  newInvitationToken,
} from "../../server/managed/admin-services.mjs";
import { createMail } from "../../server/managed/mail.mjs";

const SSO_KEYS = {
  ATLAS_AUTH_SSO_ISSUER: "https://login.example.test",
  ATLAS_AUTH_SSO_CLIENT_ID: "atlas",
  ATLAS_AUTH_SSO_CLIENT_SECRET: "sso-secret",
  ATLAS_AUTH_SSO_ADMISSION_GROUPS: "atlas-users",
};

test("admission policy: unset is the form the sign-in method has; the matching value starts", () => {
  assert.deepEqual([...ADMISSION_POLICIES], ["directory-groups", "invitation"]);
  for (const [env, expected] of [
    [{}, "directory-groups"],
    [{ ATLAS_IDENTITY_PROVIDER: "entra" }, "directory-groups"],
    [{ ATLAS_IDENTITY_PROVIDER: "development" }, "directory-groups"],
    [{ ATLAS_IDENTITY_PROVIDER: "better-auth" }, "invitation"],
    [
      { ATLAS_IDENTITY_PROVIDER: "better-auth", ...SSO_KEYS },
      "directory-groups",
    ],
  ]) {
    for (const set of [undefined, "", "   ", expected, ` ${expected} `])
      assert.equal(
        admissionPolicyFor({ ...env, ATLAS_ADMISSION_POLICY: set }),
        expected,
        JSON.stringify({ env, set }),
      );
  }
});

test("admission policy: domain, open, an unknown value or a form the sign-in method cannot enforce stops the start, naming the setting", () => {
  for (const [env, value, pattern] of [
    [
      { ATLAS_IDENTITY_PROVIDER: "better-auth" },
      "open",
      /not an admission form/,
    ],
    [
      { ATLAS_IDENTITY_PROVIDER: "better-auth" },
      "domain",
      /not an admission form/,
    ],
    [{ ATLAS_IDENTITY_PROVIDER: "entra" }, "everyone", /not an admission form/],
    [{ ATLAS_IDENTITY_PROVIDER: "entra" }, "invitation", /does not enforce/],
    [
      { ATLAS_IDENTITY_PROVIDER: "better-auth" },
      "directory-groups",
      /does not enforce/,
    ],
    [
      { ATLAS_IDENTITY_PROVIDER: "better-auth", ...SSO_KEYS },
      "invitation",
      /does not enforce/,
    ],
  ]) {
    const env_ = { ...env, ATLAS_ADMISSION_POLICY: value };
    for (const start of [
      () => admissionPolicyFor(env_),
      () => loadManagedConfig(env_),
    ])
      assert.throws(
        start,
        (error) =>
          error instanceof ManagedConfigError &&
          error.message.startsWith("ATLAS_ADMISSION_POLICY is set to") &&
          pattern.test(error.message) &&
          error.setting === "ATLAS_ADMISSION_POLICY",
        `${JSON.stringify(env)} ${value}`,
      );
  }
  // The named value is cut at 64 characters.
  assert.throws(
    () => admissionPolicyFor({ ATLAS_ADMISSION_POLICY: "x".repeat(200) }),
    (error) => !error.message.includes("x".repeat(65)),
  );
});

test("admission policy: the Better Auth configuration carries its one form and refuses any other", () => {
  assert.equal(
    validateBetterAuthIdentityConfig(betterAuthInput()).admissionPolicy,
    "invitation",
  );
  assert.equal(
    validateBetterAuthIdentityConfig(
      betterAuthInput({ admissionPolicy: "invitation" }),
    ).admissionPolicy,
    "invitation",
  );
  for (const admissionPolicy of ["directory-groups", "open", "domain", null])
    assert.throws(
      () =>
        validateBetterAuthIdentityConfig(betterAuthInput({ admissionPolicy })),
      String(admissionPolicy),
    );
});

test("milestone: a deployment refuses to start without an admission form (by construction, supervisor decision 2026-12-01): unset resolves to the one form its sign-in method enforces, and any other value stops the start", () => {
  for (const env of [
    {},
    { ATLAS_IDENTITY_PROVIDER: "entra" },
    { ATLAS_IDENTITY_PROVIDER: "development" },
    { ATLAS_IDENTITY_PROVIDER: "better-auth" },
    { ATLAS_IDENTITY_PROVIDER: "better-auth", ...SSO_KEYS },
  ]) {
    // No deployment is without a form: unset is always one of the built forms.
    const form = admissionPolicyFor(env);
    assert.ok(ADMISSION_POLICIES.includes(form), JSON.stringify(env));
    // Every value but that one form stops the start before anything listens.
    for (const value of [
      ...ADMISSION_POLICIES.filter((other) => other !== form),
      "open",
      "domain",
      "none",
      "everyone",
    ])
      assert.throws(
        () => loadManagedConfig({ ...env, ATLAS_ADMISSION_POLICY: value }),
        (error) =>
          error instanceof ManagedConfigError &&
          error.setting === "ATLAS_ADMISSION_POLICY",
        `${JSON.stringify(env)} ${value}`,
      );
  }
  // The Better Auth adapter itself has no "no form": a configuration without one is refused.
  assert.throws(() =>
    validateBetterAuthIdentityConfig(
      betterAuthInput({ admissionPolicy: null }),
    ),
  );
});

// --- Contract E mail criterion 3: the invitation's delivery -----------------------------------

const ORIGIN = "https://atlas.example.test";
const ADMIN = "6f1c2d3e-4b5a-4c6d-8e7f-9a0b1c2d3e4f";
const INVITATION = Object.freeze({
  id: "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30",
  email: "new.person@example.test",
  invitedBy: ADMIN,
  invitedByName: "Gail Admin",
  invitedAt: "2026-11-30T10:00:00.000Z",
});
const TOKEN = "A".repeat(43);
const LINK = `${ORIGIN}/sign-in#invitation=${INVITATION.id}.${TOKEN}`;

/** A port with a system sender whose send answers `outcome` (or throws it). */
function systemPort(outcome) {
  const sent = [];
  return {
    sent,
    mail: {
      adapter: "smtp",
      triggered: { kind: "system", able: true, single: true, bulk: true },
      async send(request) {
        sent.push(request);
        if (outcome instanceof Error) throw outcome;
        return outcome;
      },
    },
  };
}

function limit({ allow = true } = {}) {
  const calls = { reserved: [], released: 0 };
  return {
    calls,
    reserve(keys) {
      calls.reserved.push(keys);
      return allow ? () => (calls.released += 1) : null;
    },
  };
}

const deliver = (mailer, emailLimit, token = TOKEN) =>
  deliverEmailInvitation({
    mailer,
    emailLimit,
    invitationOrigin: ORIGIN,
    actorId: ADMIN,
    invitation: INVITATION,
    token,
  });

test("delivery: with ATLAS_MAIL=none the invitation is a link to copy; nothing is sent or limited", async () => {
  const emailLimit = limit();
  assert.deepEqual(
    await deliver(
      createMail({ config: { adapter: "none" }, identityKind: "better-auth" }),
      emailLimit,
    ),
    { delivery: "copy-link", link: LINK },
  );
  assert.deepEqual(emailLimit.calls.reserved, []);
});

test("delivery: the system sender sends the Atlas invitation design with the link to the invited address; the answer carries no link", async () => {
  const port = systemPort({ accepted: true, recipient: INVITATION.email });
  const emailLimit = limit();
  assert.deepEqual(await deliver(port.mail, emailLimit), { delivery: "sent" });
  assert.equal(port.sent.length, 1);
  const [sent] = port.sent;
  assert.deepEqual(sent.from, { kind: "system" });
  assert.deepEqual(sent.to, { invitation: INVITATION.email });
  assert.equal(sent.subject, "You're invited to Atlas");
  assert.ok(sent.html.startsWith("<!doctype html>"));
  assert.ok(sent.html.includes(LINK));
  assert.ok(sent.html.includes("Gail Admin"));
  assert.ok(!/Microsoft/.test(sent.html));
  assert.ok(sent.text.includes(LINK));
  assert.deepEqual(emailLimit.calls.reserved, [
    { administrator: ADMIN, invitee: INVITATION.id },
  ]);
  assert.equal(emailLimit.calls.released, 0);
});

test("delivery: no usable sender, the limit, a refusal or a thrown send is not-sent with the link, never a server error", async () => {
  // A person mailbox (Graph) cannot send an invitation to an address.
  const graph = createMail({
    config: { adapter: "graph-delegated" },
    identityKind: "entra",
    directory: { sendMail: async () => ({ status: "sent", address: "x" }) },
  });
  assert.deepEqual(await deliver(graph, limit()), {
    delivery: "not-sent",
    link: LINK,
  });
  // Email configured but no system sender: nothing can go.
  const unable = systemPort({ accepted: true });
  unable.mail.triggered = { kind: "system", able: false, single: false };
  assert.deepEqual(await deliver(unable.mail, limit()), {
    delivery: "not-sent",
    link: LINK,
  });
  assert.equal(unable.sent.length, 0);
  // The sending limit.
  const limited = systemPort({ accepted: true });
  assert.deepEqual(await deliver(limited.mail, limit({ allow: false })), {
    delivery: "not-sent",
    link: LINK,
  });
  assert.equal(limited.sent.length, 0);
  // A refusal releases the reservation; an uncertain outcome keeps it.
  const { MailError } = await import("../../server/managed/mail.mjs");
  for (const [error, released] of [
    [new MailError("mail-refused", { outcome: "refused" }), 1],
    [new MailError("mail-unavailable", { outcome: "uncertain" }), 0],
  ]) {
    const port = systemPort(error);
    const emailLimit = limit();
    assert.deepEqual(await deliver(port.mail, emailLimit), {
      delivery: "not-sent",
      link: LINK,
    });
    assert.equal(emailLimit.calls.released, released, error.outcome);
  }
  // A thrown failure (outside the port's errors): not-sent, reservation kept.
  const thrown = systemPort(new Error("socket closed"));
  const kept = limit();
  assert.deepEqual(await deliver(thrown.mail, kept), {
    delivery: "not-sent",
    link: LINK,
  });
  assert.equal(kept.calls.released, 0);
  // Without a token (no public origin) there is no link at all.
  assert.deepEqual(await deliver(thrown.mail, limit(), null), {
    delivery: "not-sent",
  });
});

test("delivery: an email invitation gets a link only when the deployment admits by invitation and has a public origin", async () => {
  const token = newInvitationToken({
    invitationOrigin: ORIGIN,
    admissionPolicy: "invitation",
  });
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(
    newInvitationToken({
      invitationOrigin: ORIGIN,
      admissionPolicy: "invitation",
    }),
    token,
  );
  // Single sign-on admits by directory groups: no accept route, so no link, and the delivery
  // answer carries none.
  for (const [input, why] of [
    [{ invitationOrigin: ORIGIN, admissionPolicy: "directory-groups" }, "sso"],
    [{ invitationOrigin: ORIGIN }, "no admission form (Entra)"],
    [
      { invitationOrigin: undefined, admissionPolicy: "invitation" },
      "no origin",
    ],
    // DG-509: email and password are the owner's alone, so the link's form
    // would set a password nobody else may sign in with.
    [
      {
        invitationOrigin: ORIGIN,
        admissionPolicy: "invitation",
        passwordSignIn: false,
      },
      "email and password off",
    ],
  ])
    assert.equal(newInvitationToken(input), null, why);
  assert.deepEqual(
    await deliver(
      createMail({ config: { adapter: "none" }, identityKind: "better-auth" }),
      limit(),
      newInvitationToken({
        invitationOrigin: ORIGIN,
        admissionPolicy: "directory-groups",
      }),
    ),
    { delivery: "not-sent" },
  );
});

test("delivery: the stored hash is the token's SHA-256 in lower-case hex", () => {
  assert.equal(
    invitationTokenHash(TOKEN),
    createHash("sha256").update(TOKEN).digest("hex"),
  );
  assert.match(invitationTokenHash(TOKEN), /^[0-9a-f]{64}$/);
});
