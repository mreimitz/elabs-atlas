import test from "node:test";
import assert from "node:assert/strict";
import {
  identityHarness,
  configInput,
  groupId,
  objectId,
} from "./helpers/identity-harness.mjs";
import { validateIdentityConfig } from "../../server/managed/identity-config.mjs";
import {
  EMAIL_ATTACHMENTS,
  inviteEmail,
} from "../../server/managed/atlas-email.mjs";
import {
  BULK_MAIL_BCC_MAX,
  MAIL_SEND_SCOPE,
  PROFILES_SCOPE,
  signInScope,
} from "../../server/managed/directory.mjs";
import {
  actingPerson,
  setActingPerson,
  withActingScope,
} from "../../server/managed/acting-person.mjs";

// Directory access `delegated` (owner decision 2026-10-11): the application
// holds no Graph application permission, so Graph is read with each signed-in
// person's own delegated token: User.Read at sign-in, and User.ReadBasic.All
// for colleagues' basic profiles as a separate token where the person has it.
const colleague = "55555555-5555-4555-8555-555555555555";
const guest = "66666666-6666-4666-8666-666666666666";
const rejects = (promise, code) =>
  assert.rejects(promise, (error) => error.code === code);
const tokens = (result) => ({
  sessionToken: result.cookies[0].value,
  csrfToken: result.cookies[1].value,
});
const ownTokens = {
  access_token: "never-browser-access-token",
  refresh_token: "first-refresh-token",
  expires_in: 300,
};
const graphUser = (id, name, userPrincipalName) => ({
  id,
  displayName: name,
  mail: userPrincipalName,
  userPrincipalName,
});

function delegatedHarness(input = {}) {
  const h = identityHarness({
    input: {
      directoryAccess: "delegated",
      search: { enabled: true, groupReadPermission: null },
      absoluteSessionMs: 3600000,
      idleSessionMs: 3600000,
      ...input,
    },
  });
  h.controls.tokenExtras = { refresh_token: "first-refresh-token" };
  h.controls.me = {
    id: objectId,
    userType: "Member",
    displayName: "Test employee",
    userPrincipalName: "employee@example.test",
  };
  h.controls.profiles = {
    [colleague]: graphUser(colleague, "Colleague", "colleague@example.test"),
    [guest]: graphUser(
      guest,
      "Visitor",
      "visitor_partner.test#EXT#@example.test",
    ),
  };
  h.reads = [];
  h.controls.onGraph = (target, options) =>
    h.reads.push({
      path: target.pathname,
      bearer: options.headers?.Authorization,
    });
  return h;
}
const acting = (person, fn) =>
  withActingScope(async () => {
    setActingPerson(person);
    return fn();
  });

test("directory access is application (default) or delegated; delegated declares no group read", () => {
  assert.equal(
    validateIdentityConfig(configInput).directoryAccess,
    "application",
  );
  assert.equal(
    validateIdentityConfig({ ...configInput, directoryAccess: "delegated" })
      .directoryAccess,
    "delegated",
  );
  for (const invalid of [
    { ...configInput, directoryAccess: "bogus" },
    {
      ...configInput,
      directoryAccess: "delegated",
      search: { enabled: true, groupReadPermission: "Group.ReadBasic.All" },
    },
  ])
    assert.throws(() => validateIdentityConfig(invalid), {
      code: "identity-unavailable",
    });
});

test("sign-in asks for the person's own Graph access only in delegated mode", async () => {
  assert.equal(
    signInScope(validateIdentityConfig(configInput)),
    "openid profile",
  );
  const h = delegatedHarness();
  const scope = signInScope(h.config).split(" ");
  assert.deepEqual(scope, [
    "openid",
    "profile",
    "offline_access",
    "https://graph.microsoft.com/User.Read",
  ]);
  // Colleague profiles need User.ReadBasic.All, which a tenant may reserve
  // for administrator approval: sign-in never asks for it.
  assert.ok(!scope.includes(PROFILES_SCOPE));
  const { authorization } = await h.begin();
  assert.equal(authorization.searchParams.get("scope"), scope.join(" "));
  const noSearch = delegatedHarness({
    search: { enabled: false, groupReadPermission: null },
  });
  // Search off asks for the same.
  assert.equal(signInScope(noSearch.config), scope.join(" "));
});

test("delegated sign-in reads /me and /me/transitiveMemberOf with the person's own token", async () => {
  const h = delegatedHarness();
  const logged = await h.login();
  assert.deepEqual(
    h.reads.map((read) => read.path),
    ["/v1.0/me", "/v1.0/me/transitiveMemberOf"],
  );
  for (const read of h.reads)
    assert.equal(read.bearer, "Bearer never-browser-access-token");
  h.reads.length = 0;
  h.advance(1);
  const actor = await h.identity.authenticate(tokens(logged));
  assert.equal(actor.objectId, objectId);
  assert.deepEqual(
    h.reads.map((read) => read.path),
    ["/v1.0/me", "/v1.0/me/transitiveMemberOf"],
  );
  // The session's request then acts as this person.
  await withActingScope(async () => {
    await h.identity.authenticate(tokens(logged));
    assert.equal(actingPerson(), objectId);
  });
  assert.equal(actingPerson(), null);
});

test("own evidence: the group or an invitation admits; guests by type or name and foreign tokens do not", async () => {
  const h = delegatedHarness();
  h.directory.hold(objectId, ownTokens);
  assert.deepEqual((await h.directory.inspect(objectId)).groupIds, [groupId]);
  h.controls.pages = [{ value: [] }];
  await rejects(h.directory.inspect(objectId), "authentication-required");
  const invited = await h.directory.inspect(objectId, undefined, {
    invited: true,
  });
  assert.equal(invited.eligibilityBasis, "invitation");
  assert.equal(invited.profileOnly, undefined);
  h.controls.pages = [
    { value: [{ id: groupId, "@odata.type": "#microsoft.graph.group" }] },
  ];
  h.controls.me = { ...h.controls.me, userType: "Guest" };
  await rejects(h.directory.inspect(objectId), "authentication-required");
  // Without userType the user principal name decides.
  h.controls.me = {
    id: objectId,
    displayName: "Test employee",
    userPrincipalName: "employee@example.test",
  };
  assert.equal((await h.directory.inspect(objectId)).eligible, true);
  h.controls.me.userPrincipalName = "visitor#EXT#@example.test";
  await rejects(h.directory.inspect(objectId), "authentication-required");
  // A token whose /me is someone else never stands in for the person.
  h.controls.me = { ...h.controls.me, id: colleague, userType: "Member" };
  await rejects(h.directory.inspect(objectId), "identity-unavailable");
  h.controls.me = { ...h.controls.me, id: objectId, userType: "Member" };
  h.controls.meStatus = 503;
  await rejects(h.directory.inspect(objectId), "identity-unavailable");
});

test("someone else's evidence is a basic profile read with the acting person's profiles token", async () => {
  const h = delegatedHarness();
  h.directory.hold(objectId, ownTokens);
  // Nobody acting: an outage. A person without a held token: they sign in
  // again (directory-sign-in-required, owner decision 2026-10-21).
  await rejects(h.directory.inspect(colleague), "identity-unavailable");
  await rejects(
    acting(colleague, () => h.directory.inspect(guest)),
    "directory-sign-in-required",
  );
  const evidence = await acting(objectId, () => h.directory.inspect(colleague));
  assert.equal(evidence.profileOnly, true);
  assert.equal(evidence.displayName, "Colleague");
  assert.deepEqual(evidence.groupIds, []);
  assert.deepEqual(h.reads.at(-1), {
    path: `/v1.0/users/${colleague}`,
    bearer: "Bearer profiles-access-token-1",
  });
  await rejects(
    acting(objectId, () => h.directory.inspect(guest)),
    "authentication-required",
  );
  h.controls.profiles[colleague] = 404;
  await rejects(
    acting(objectId, () => h.directory.inspect(colleague)),
    "authentication-required",
  );
  // Inside someone else's request a person's own held token is never used.
  h.directory.hold(colleague, {
    ...ownTokens,
    access_token: "colleague-token",
  });
  h.controls.profiles[colleague] = graphUser(
    colleague,
    "Colleague",
    "colleague@example.test",
  );
  h.reads.length = 0;
  const other = await acting(objectId, () => h.directory.inspect(colleague));
  assert.equal(other.profileOnly, true);
  assert.ok(h.reads.every((read) => read.bearer !== "Bearer colleague-token"));
});

test("member lookup and directory search act as the acting person; nobody acting fails closed", async () => {
  const h = delegatedHarness();
  h.directory.hold(objectId, ownTokens);
  await rejects(h.directory.member(colleague), "identity-unavailable");
  const found = await acting(objectId, () => h.directory.member(colleague));
  assert.equal(found.status, "member");
  assert.equal(found.inGroup, false);
  assert.equal(
    (await acting(objectId, () => h.directory.member(guest))).status,
    "ineligible",
  );
  h.controls.userList = {
    value: [
      {
        id: colleague,
        displayName: "Colleague",
        userPrincipalName: "colleague@example.test",
      },
      {
        id: guest,
        displayName: "Visitor",
        userPrincipalName: "visitor#EXT#@example.test",
      },
    ],
  };
  await rejects(
    h.directory.search({ query: "Co", type: "user" }),
    "identity-unavailable",
  );
  h.reads.length = 0;
  const page = await acting(objectId, () =>
    h.directory.search({ query: "Co", type: "user" }),
  );
  assert.deepEqual(
    page.items.map((item) => item.objectId),
    [colleague],
  );
  assert.ok(h.reads.length > 0);
  for (const read of h.reads)
    assert.equal(read.bearer, "Bearer profiles-access-token-1");
});

// Colleague profiles (User.ReadBasic.All) come from a separate grant: a
// tenant may reserve that permission for administrator approval, and then
// only the people who hold it can search, share with or invite colleagues.
test("colleague profiles take a separate User.ReadBasic.All token, reused until shortly before it expires", async () => {
  assert.equal(
    PROFILES_SCOPE,
    "https://graph.microsoft.com/User.ReadBasic.All",
  );
  const h = delegatedHarness();
  h.directory.hold(objectId, ownTokens);
  assert.equal(
    (await acting(objectId, () => h.directory.member(colleague))).status,
    "member",
  );
  assert.equal(
    (await acting(objectId, () => h.directory.inspect(colleague))).profileOnly,
    true,
  );
  assert.deepEqual(h.controls.refreshScopes, [PROFILES_SCOPE]);
  assert.deepEqual(h.controls.refreshTokens, ["first-refresh-token"]);
  assert.ok(h.reads.length > 0);
  for (const read of h.reads)
    assert.equal(read.bearer, "Bearer profiles-access-token-1");
  h.advance(271000);
  h.reads.length = 0;
  await acting(objectId, () => h.directory.member(colleague));
  assert.deepEqual(h.controls.refreshScopes, [PROFILES_SCOPE, PROFILES_SCOPE]);
  assert.equal(h.reads.at(-1).bearer, "Bearer profiles-access-token-2");
  // The person's own reads keep the sign-in token.
  h.directory.hold(objectId, ownTokens);
  h.reads.length = 0;
  await h.directory.inspect(objectId);
  for (const read of h.reads)
    assert.equal(read.bearer, "Bearer never-browser-access-token");
});

test("without colleague-profile consent only colleague reads fail; sign-in tokens and own evidence stay", async () => {
  const consentMissing = {
    error: "invalid_grant",
    error_description:
      "AADSTS65001: The user or administrator has not consented to use the application.",
  };
  for (const failure of [
    { profilesRefreshFailure: consentMissing },
    { profilesRefreshFailure: { error: "interaction_required" } },
    { profilesRefreshFailure: { error: "temporarily_unavailable" } },
    // A token whose scope lacks User.ReadBasic.All is the same refusal.
    { profilesScope: "https://graph.microsoft.com/User.Read" },
  ]) {
    const h = delegatedHarness();
    h.directory.hold(objectId, ownTokens);
    Object.assign(h.controls, failure);
    h.controls.userList = {
      value: [graphUser(colleague, "Colleague", "colleague@example.test")],
    };
    const label = JSON.stringify(failure);
    for (const read of [
      () => h.directory.member(colleague),
      () => h.directory.inspect(colleague),
      () => h.directory.search({ query: "Co", type: "user" }),
      () => h.directory.searchMembers({ query: "Co" }),
    ])
      await assert.rejects(
        acting(objectId, read),
        (error) => error.code === "identity-unavailable",
        label,
      );
    // Nothing about anyone else was read with any token.
    assert.ok(
      h.reads.every((read) => !read.path.startsWith("/v1.0/users")),
      label,
    );
    // Each attempt asked Entra again; the held sign-in tokens survive, so the
    // person's own evidence still comes from their own token.
    assert.deepEqual(
      h.controls.refreshScopes,
      Array(4).fill(PROFILES_SCOPE),
      label,
    );
    assert.deepEqual(
      (await h.directory.inspect(objectId)).groupIds,
      [groupId],
      label,
    );
    assert.equal(h.reads.at(-1).bearer, "Bearer never-browser-access-token");
  }
});

test("readiness proves only that the tenant issues the application a token", async () => {
  const h = delegatedHarness();
  assert.equal(await h.directory.ready(), true);
  assert.equal(h.controls.graphReads, 0);
});

test("a held token refreshes once on expiry, rotates, and is released at sign-out", async () => {
  const h = delegatedHarness();
  const logged = await h.login();
  const input = tokens(logged);
  h.advance(271000);
  await h.identity.authenticate(input);
  assert.equal(h.controls.refreshes, 1);
  assert.deepEqual(h.controls.refreshTokens, ["first-refresh-token"]);
  assert.equal(h.reads.at(-1).bearer, "Bearer refreshed-access-token-1");
  h.advance(271000);
  await h.identity.authenticate(input);
  assert.deepEqual(h.controls.refreshTokens, [
    "first-refresh-token",
    "rotated-refresh-token-1",
  ]);
  await h.identity.logout({ ...input, origin: configInput.origin });
  await rejects(h.directory.inspect(objectId), "identity-unavailable");
});

test("without a live check a delegated session keeps its last evidence for the session, never a basic profile", async () => {
  const h = delegatedHarness();
  const logged = await h.login();
  const input = tokens(logged);
  const first = await h.identity.authenticate(input);
  // A failed refresh forgets the token; the next check is never live.
  h.controls.refreshFailure = true;
  h.advance(900001);
  const later = await h.identity.authenticate(input);
  assert.equal(h.controls.refreshes, 1);
  assert.equal(later.verifiedAt, first.verifiedAt);
  // Beyond the 15-minute re-check window it still writes (application access
  // would be read-only here): its window is one absolute session.
  assert.ok(later.writableUntil > first.verifiedAt + 900000);
  assert.equal(later.writableUntil, first.verifiedAt + 3600000);
  // Someone else acting cannot turn their basic-profile read into this
  // session's evidence.
  h.controls.user = {
    ...h.controls.user,
    userPrincipalName: "employee@example.test",
  };
  h.directory.hold(colleague, {
    ...ownTokens,
    access_token: "colleague-token",
  });
  const viaOther = await acting(colleague, () =>
    h.identity.authenticate(input),
  );
  assert.equal(viaOther.verifiedAt, first.verifiedAt);
  assert.deepEqual(h.reads.at(-1), {
    path: `/v1.0/users/${objectId}`,
    bearer: "Bearer profiles-access-token-2",
  });
  h.advance(3600000);
  await rejects(h.identity.authenticate(input), "authentication-required");
});

test("a refresh that fails without Entra's refusal keeps the token and retries after a pause", async () => {
  const h = delegatedHarness();
  const logged = await h.login();
  const input = tokens(logged);
  const first = await h.identity.authenticate(input);
  h.controls.refreshNetworkFailure = true;
  h.advance(271000);
  assert.equal(
    (await h.identity.authenticate(input)).verifiedAt,
    first.verifiedAt,
  );
  assert.equal(h.controls.refreshes, 1);
  // Inside the pause no new refresh is attempted.
  await h.identity.authenticate(input);
  assert.equal(h.controls.refreshes, 1);
  h.controls.refreshNetworkFailure = false;
  h.advance(30001);
  const live = await h.identity.authenticate(input);
  assert.equal(h.controls.refreshes, 2);
  assert.deepEqual(h.controls.refreshTokens, [
    "first-refresh-token",
    "first-refresh-token",
  ]);
  assert.ok(live.verifiedAt > first.verifiedAt);
});

test("the person's own photo is read with their own token, only in their own request", async () => {
  const h = delegatedHarness();
  const jpeg = Buffer.from("ffd8ffe000104a464946", "hex");
  h.controls.photo = { small: 404, original: jpeg };
  h.directory.hold(objectId, ownTokens);
  // Nobody acting, or someone else acting: never read.
  assert.equal(await h.directory.ownPhoto(objectId, 1000), null);
  assert.equal(
    await acting(colleague, () => h.directory.ownPhoto(objectId, 1000)),
    null,
  );
  h.reads.length = 0;
  const own = (max = 1000) =>
    acting(objectId, () => h.directory.ownPhoto(objectId, max));
  assert.deepEqual(await own(), { bytes: jpeg });
  assert.deepEqual(
    h.reads.map((read) => read.path),
    ["/v1.0/me/photos/240x240/$value", "/v1.0/me/photo/$value"],
  );
  for (const read of h.reads)
    assert.equal(read.bearer, "Bearer never-browser-access-token");
  // Oversize or a failing directory is unreadable; no photo at all is none.
  assert.equal(await own(4), null);
  h.controls.photo = { small: 503 };
  assert.equal(await own(), null);
  h.controls.photo = { small: 404, original: 404 };
  assert.deepEqual(await own(), { none: true });
  // Released at sign-out: nothing is read.
  h.directory.release(objectId);
  h.reads.length = 0;
  assert.equal(await own(), null);
  assert.equal(h.reads.length, 0);
  // Application access reads no photo.
  const application = identityHarness();
  application.controls.photo = { small: jpeg };
  assert.equal(
    await acting(objectId, () =>
      application.directory.ownPhoto(objectId, 1000),
    ),
    null,
  );
});

// Invitation email (owner decision 2026-10-11): delegated Mail.Send from the
// administrator's own mailbox, asked for only on a consent sign-in.
const SIGN_IN_SCOPES = [
  "openid",
  "profile",
  "offline_access",
  "https://graph.microsoft.com/User.Read",
];
const message = {
  subject: "You're invited to Atlas",
  text: "Test employee invited you to Atlas, Acme's workspace for architecture diagrams. Sign in with your Acme account at https://atlas.example.test.",
};
const send = (h, person = objectId, target = colleague) =>
  acting(person, () => h.directory.sendMail({ objectId: target, ...message }));

test("only the consent sign-in asks for Mail.Send; ordinary sign-ins and refreshes keep the sign-in scopes", async () => {
  assert.equal(MAIL_SEND_SCOPE, "https://graph.microsoft.com/Mail.Send");
  assert.equal(
    signInScope(validateIdentityConfig(configInput), { mail: true }),
    "openid profile",
  );
  const h = delegatedHarness();
  assert.equal(signInScope(h.config), SIGN_IN_SCOPES.join(" "));
  assert.equal(
    signInScope(h.config, { mail: true }),
    [...SIGN_IN_SCOPES, MAIL_SEND_SCOPE].join(" "),
  );
  const consent = await h.identity.beginLogin({
    returnPath: "/#settings/admin",
    consent: "mail",
  });
  assert.equal(
    new URL(consent.authorizationUrl).searchParams.get("scope"),
    [...SIGN_IN_SCOPES, MAIL_SEND_SCOPE].join(" "),
  );
  const ordinary = await h.identity.beginLogin({ returnPath: "/" });
  assert.equal(
    new URL(ordinary.authorizationUrl).searchParams.get("scope"),
    SIGN_IN_SCOPES.join(" "),
  );
  await rejects(
    h.identity.beginLogin({ returnPath: "/", consent: "calendar" }),
    "authentication-required",
  );
  // Application access never asks a person for Graph permissions.
  const application = identityHarness({ input: {} });
  const plain = await application.identity.beginLogin({
    returnPath: "/",
    consent: "mail",
  });
  assert.equal(
    new URL(plain.authorizationUrl).searchParams.get("scope"),
    "openid profile",
  );
  // The sign-in token refresh keeps the sign-in scopes.
  const logged = await h.login();
  h.advance(271000);
  await h.identity.authenticate(tokens(logged));
  assert.deepEqual(h.controls.refreshScopes, [SIGN_IN_SCOPES.join(" ")]);
});

test("the invitation email takes a separate Mail.Send token and sends the fixed text to the directory address", async () => {
  const h = delegatedHarness();
  h.directory.hold(objectId, ownTokens);
  assert.deepEqual(await send(h), {
    status: "sent",
    address: "colleague@example.test",
  });
  assert.deepEqual(h.controls.refreshScopes, [MAIL_SEND_SCOPE, PROFILES_SCOPE]);
  assert.deepEqual(h.controls.refreshTokens, [
    "first-refresh-token",
    "first-refresh-token",
  ]);
  // The address comes from the profile read with the profiles token.
  assert.ok(
    h.reads.some(
      (read) =>
        read.path === `/v1.0/users/${colleague}` &&
        read.bearer === "Bearer profiles-access-token-2",
    ),
  );
  assert.deepEqual(h.controls.sentMail, [
    {
      method: "POST",
      headers: {
        Authorization: "Bearer mail-access-token-1",
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      redirect: "error",
      body: {
        message: {
          subject: message.subject,
          body: { contentType: "Text", content: message.text },
          toRecipients: [
            { emailAddress: { address: "colleague@example.test" } },
          ],
        },
        saveToSentItems: true,
      },
    },
  ]);
  // Both tokens are reused until shortly before they expire.
  await send(h);
  assert.equal(h.controls.refreshes, 2);
  assert.equal(
    h.controls.sentMail[1].headers.Authorization,
    "Bearer mail-access-token-1",
  );
  h.advance(271000);
  await send(h);
  assert.ok(
    h.controls.refreshScopes.filter((s) => s === MAIL_SEND_SCOPE).length === 2,
  );
  assert.notEqual(
    h.controls.sentMail[2].headers.Authorization,
    "Bearer mail-access-token-1",
  );
});

test("an HTML message carries its PNG images as inline attachments; malformed images are refused before anything is asked", async () => {
  const h = delegatedHarness();
  h.directory.hold(objectId, ownTokens);
  const image = {
    name: "atlas-acme-logo.png",
    contentType: "image/png",
    contentId: "atlas-acme-logo",
    contentBytes: "iVBORw0KGgo=",
  };
  const html = '<p>Hello <img src="cid:atlas-acme-logo"></p>';
  assert.deepEqual(
    await acting(objectId, () =>
      h.directory.sendMail({
        objectId: colleague,
        subject: message.subject,
        html,
        attachments: [image],
      }),
    ),
    { status: "sent", address: "colleague@example.test" },
  );
  assert.deepEqual(h.controls.sentMail[0].body, {
    message: {
      subject: message.subject,
      body: { contentType: "HTML", content: html },
      toRecipients: [{ emailAddress: { address: "colleague@example.test" } }],
      attachments: [
        {
          "@odata.type": "#microsoft.graph.fileAttachment",
          name: "atlas-acme-logo.png",
          contentType: "image/png",
          contentId: "atlas-acme-logo",
          isInline: true,
          contentBytes: "iVBORw0KGgo=",
        },
      ],
    },
    saveToSentItems: true,
  });
  // The real email (atlas-email.mjs) fits within the bounds.
  const invitation = inviteEmail({
    inviterName: "Test employee",
    origin: "https://atlas.example.test",
  });
  assert.equal(
    (
      await acting(objectId, () =>
        h.directory.sendMail({ objectId: colleague, ...invitation }),
      )
    ).status,
    "sent",
  );
  assert.equal(
    // A message without images carries no attachment list.
    (h.controls.sentMail[1].body.message.attachments ?? []).length,
    EMAIL_ATTACHMENTS.length,
  );
  const big = "A".repeat(500000);
  for (const invalid of [
    // Exactly one body.
    { html, text: message.text },
    { text: message.text, attachments: [image] },
    { html: "" },
    { html: "x".repeat(100001) },
    // Images: PNG only, well-formed base64, unique content IDs, no extra keys.
    { html, attachments: [{ ...image, contentType: "image/svg+xml" }] },
    { html, attachments: [{ ...image, name: "logo.svg" }] },
    { html, attachments: [{ ...image, name: "../logo.png" }] },
    { html, attachments: [{ ...image, contentId: "Logo <x>" }] },
    { html, attachments: [{ ...image, contentBytes: "not base64!" }] },
    { html, attachments: [{ ...image, isInline: false }] },
    { html, attachments: [image, image] },
    { html, attachments: image },
    {
      html,
      attachments: Array.from({ length: 9 }, (_, i) => ({
        ...image,
        contentId: `image-${i}`,
      })),
    },
    {
      html,
      attachments: [
        { ...image, contentBytes: big },
        { ...image, contentId: "second", contentBytes: `${big}AAAA` },
      ],
    },
  ])
    await assert.rejects(
      acting(objectId, () =>
        h.directory.sendMail({
          objectId: colleague,
          subject: message.subject,
          ...invalid,
        }),
      ),
      TypeError,
      JSON.stringify(Object.keys(invalid)),
    );
  assert.equal(h.controls.sentMail.length, 2);
});

test("the recipient is the directory mail, else the user principal name; never a guest or an unknown person", async () => {
  const h = delegatedHarness();
  h.directory.hold(objectId, ownTokens);
  h.controls.profiles[colleague] = {
    id: colleague,
    displayName: "Colleague",
    mail: null,
    userPrincipalName: "colleague.upn@example.test",
  };
  assert.deepEqual(await send(h), {
    status: "sent",
    address: "colleague.upn@example.test",
  });
  h.controls.profiles[colleague] = {
    id: colleague,
    displayName: "Colleague",
    mail: "not an address",
    userPrincipalName: "colleague-without-domain",
  };
  assert.deepEqual(await send(h), { status: "no-address" });
  assert.deepEqual(await send(h, objectId, guest), { status: "ineligible" });
  h.controls.profiles[colleague] = 404;
  assert.deepEqual(await send(h), { status: "unknown" });
  assert.equal(h.controls.sentMail.length, 1);
});

test("missing consent answers consent-required and keeps the held sign-in tokens", async () => {
  for (const failure of [
    {
      error: "invalid_grant",
      error_description:
        "AADSTS65001: The user or administrator has not consented to use the application.",
    },
    { error: "interaction_required" },
    { error: "consent_required" },
  ]) {
    const h = delegatedHarness();
    h.directory.hold(objectId, ownTokens);
    h.controls.mailRefreshFailure = failure;
    await rejects(send(h), "consent-required");
    // The held entry survives: the person's own reads still work without a
    // new refresh, and the next attempt asks Entra again.
    assert.deepEqual((await h.directory.inspect(objectId)).groupIds, [groupId]);
    assert.equal(
      (await acting(objectId, () => h.directory.member(colleague))).status,
      "member",
    );
    await rejects(send(h), "consent-required");
    assert.deepEqual(h.controls.refreshScopes, [
      MAIL_SEND_SCOPE,
      PROFILES_SCOPE,
      MAIL_SEND_SCOPE,
    ]);
    assert.equal(h.controls.sentMail, undefined);
  }
  const h = delegatedHarness();
  h.directory.hold(objectId, ownTokens);
  // A token without Mail.Send in its scope is the same refusal.
  h.controls.mailScope = "https://graph.microsoft.com/User.Read";
  await rejects(send(h), "consent-required");
  // No token held for the acting person in this process.
  await rejects(send(h, colleague), "consent-required");
  // Through the identity's principals seam the code is unchanged.
  await rejects(
    acting(objectId, () =>
      h.identity.principals.sendMail({ objectId: colleague, ...message }),
    ),
    "consent-required",
  );
  // An outage is not a consent question, and nobody acting fails closed.
  h.controls.mailScope = undefined;
  h.controls.mailRefreshFailure = { error: "temporarily_unavailable" };
  assert.deepEqual(await send(h), { status: "unavailable" });
  assert.deepEqual(
    await h.directory.sendMail({ objectId: colleague, ...message }),
    { status: "unavailable" },
  );
  assert.equal(h.controls.sentMail, undefined);
});

test("Graph refusals map to fixed outcomes that carry no token or Graph body", async () => {
  for (const [status, expected] of [
    [403, "refused"],
    [404, "refused"],
    [401, "unavailable"],
    [400, "unavailable"],
    [429, "unavailable"],
    [500, "uncertain"],
    [503, "uncertain"],
  ]) {
    const h = delegatedHarness();
    h.directory.hold(objectId, ownTokens);
    h.controls.sendMailStatus = status;
    const result = await send(h);
    assert.deepEqual(result, { status: expected }, String(status));
    if (status === 401) {
      // A rejected mail token is not reused; the profiles token is.
      h.controls.sendMailStatus = undefined;
      assert.equal((await send(h)).status, "sent");
      assert.deepEqual(h.controls.refreshScopes, [
        MAIL_SEND_SCOPE,
        PROFILES_SCOPE,
        MAIL_SEND_SCOPE,
      ]);
    }
  }
  const h = delegatedHarness();
  h.directory.hold(objectId, ownTokens);
  h.controls.sendMailFailure = true;
  assert.deepEqual(await send(h), { status: "uncertain" });
  for (const invalid of [
    { objectId: "not-an-id", ...message },
    { objectId: colleague, subject: message.subject, text: "" },
    { objectId: colleague, subject: "", text: message.text },
    { objectId: colleague, subject: message.subject, text: "x".repeat(4001) },
  ])
    await assert.rejects(
      acting(objectId, () => h.directory.sendMail(invalid)),
      TypeError,
    );
});

test("application access offers no invitation email", () => {
  const h = identityHarness({ input: {} });
  assert.equal(h.directory.sendMail, undefined);
  assert.equal(h.identity.principals.sendMail, undefined);
  assert.equal(
    typeof delegatedHarness().identity.principals.sendMail,
    "function",
  );
});

// DG-312 announcement email: one message from the acting administrator's
// mailbox, To that person, the others in BCC (at most 99), each resolved by
// the directory from an object ID.
const bulkHtml = "<p>Announcement</p>";
const bulk = (h, bcc, person = objectId) =>
  acting(person, () =>
    h.directory.sendBulkMail({ bcc, subject: "Atlas news", html: bulkHtml }),
  );
const member = (n) =>
  `cccccccc-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
function bulkHarness(count = 0) {
  const h = delegatedHarness();
  h.directory.hold(objectId, ownTokens);
  h.controls.profiles[objectId] = graphUser(
    objectId,
    "Test employee",
    "employee@example.test",
  );
  for (let n = 1; n <= count; n += 1)
    h.controls.profiles[member(n)] = graphUser(
      member(n),
      `Member ${n}`,
      `member${n}@example.test`,
    );
  return h;
}

test("an announcement goes To the sender with everyone else in BCC, resolved by the directory", async () => {
  assert.equal(BULK_MAIL_BCC_MAX, 99);
  const h = bulkHarness(99);
  const ids = Array.from({ length: 99 }, (_, n) => member(n + 1));
  assert.deepEqual(await bulk(h, ids), {
    status: "sent",
    addressed: 99,
    skipped: 0,
  });
  assert.equal(h.controls.sentMail.length, 1);
  const sent = h.controls.sentMail[0].body.message;
  assert.equal(sent.subject, "Atlas news");
  assert.deepEqual(sent.body, { contentType: "HTML", content: bulkHtml });
  assert.deepEqual(sent.toRecipients, [
    { emailAddress: { address: "employee@example.test" } },
  ]);
  assert.equal(sent.bccRecipients.length, 99);
  assert.equal(
    sent.bccRecipients.length + sent.toRecipients.length,
    100,
    "never more than 100 recipients",
  );
  assert.deepEqual(sent.bccRecipients[0], {
    emailAddress: { address: "member1@example.test" },
  });
  assert.equal(sent.ccRecipients, undefined);
  assert.equal(h.controls.sentMail[0].body.saveToSentItems, true);
  assert.match(
    h.controls.sentMail[0].headers.Authorization,
    /^Bearer mail-access-token/,
  );
  // 100 others, a duplicate ID or a malformed one is refused before
  // anything is asked.
  for (const invalid of [
    [...ids, member(100)],
    [member(1), member(1).toUpperCase()],
    ["someone@example.test"],
    "not-a-list",
  ])
    await assert.rejects(bulk(h, invalid), TypeError);
  assert.equal(h.controls.sentMail.length, 1);
});

test("an announcement skips guests, unknown people and repeated addresses; the sender never twice", async () => {
  const h = bulkHarness(3);
  // Member 3 shares member 2's address; member 4 shares the sender's.
  h.controls.profiles[member(3)].mail = "MEMBER2@example.test";
  h.controls.profiles[member(4)] = graphUser(
    member(4),
    "Alias",
    "Employee@Example.test",
  );
  h.controls.profiles[member(5)] = 404;
  const result = await bulk(h, [
    member(1),
    member(2),
    member(3),
    member(4),
    guest,
    member(5),
  ]);
  assert.deepEqual(result, { status: "sent", addressed: 2, skipped: 2 });
  assert.deepEqual(
    h.controls.sentMail[0].body.message.bccRecipients.map(
      (r) => r.emailAddress.address,
    ),
    ["member1@example.test", "member2@example.test"],
  );
  // Nobody else with an address: nothing is sent.
  const empty = bulkHarness();
  assert.deepEqual(await bulk(empty, [guest]), { status: "empty", skipped: 1 });
  assert.equal(empty.controls.sentMail, undefined);
  // No BCC at all (a test to oneself): only the sender.
  const alone = bulkHarness();
  assert.deepEqual(await bulk(alone, []), {
    status: "sent",
    addressed: 0,
    skipped: 0,
  });
  const only = alone.controls.sentMail[0].body.message;
  assert.equal(only.bccRecipients, undefined);
  assert.deepEqual(only.toRecipients, [
    { emailAddress: { address: "employee@example.test" } },
  ]);
  // A sender without an address sends nothing.
  const nameless = bulkHarness(1);
  nameless.controls.profiles[objectId].mail = null;
  nameless.controls.profiles[objectId].userPrincipalName = "no-domain";
  assert.deepEqual(await bulk(nameless, [member(1)]), { status: "no-address" });
  assert.equal(nameless.controls.sentMail, undefined);
});

test("an announcement without Mail.Send consent or held sign-in sends nothing", async () => {
  const h = bulkHarness(1);
  h.controls.mailRefreshFailure = { error: "consent_required" };
  await rejects(bulk(h, [member(1)]), "consent-required");
  assert.equal(h.controls.sentMail, undefined);
  // Nobody acting: unavailable; another person's held tokens are not used.
  assert.deepEqual(
    await h.directory.sendBulkMail({
      bcc: [],
      subject: "Atlas news",
      html: bulkHtml,
    }),
    { status: "unavailable" },
  );
  const other = bulkHarness(1);
  await rejects(bulk(other, [member(1)], colleague), "consent-required");
  for (const [status, expected] of [
    [403, "refused"],
    [429, "unavailable"],
    [503, "uncertain"],
  ]) {
    const g = bulkHarness(1);
    g.controls.sendMailStatus = status;
    assert.deepEqual(await bulk(g, [member(1)]), { status: expected });
  }
  // Through the identity's principals seam; application access has none.
  assert.equal(
    typeof bulkHarness().identity.principals.sendBulkMail,
    "function",
  );
  assert.equal(
    identityHarness({ input: {} }).identity.principals.sendBulkMail,
    undefined,
  );
});
