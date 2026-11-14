import test from "node:test";
import assert from "node:assert/strict";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import {
  ADMINISTRATOR_EMAILS_PER_HOUR,
  INVITATION_EMAIL_SUBJECT,
  INVITEE_EMAIL_WINDOW_MS,
  createInvitationEmailLimit,
  invitationEmail,
} from "../../server/managed/invitation-email.mjs";
import { EMAIL_ATTACHMENTS } from "../../server/managed/atlas-email.mjs";

// The active pack's names in the invitation (the default when the pack words none).
const PACK = loadOrganizationPack({ log: null }).manifest;
const ORGANIZATION = PACK.organization.name;
const DESCRIPTION =
  PACK.product?.wording?.["product.description"] ??
  "a workspace for architecture diagrams";
const literal = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Invitation email (owner decision 2026-10-11): a fixed English message in
// the sign-in design (atlas-email.mjs), and an in-memory limit of one email
// per person per 10 minutes and 30 per administrator per hour.

test("the invitation email is the fixed message naming the inviter and linking the configured origin", () => {
  const message = invitationEmail({
    inviterName: "Gail <Admin>",
    origin: "https://atlas.example.test",
  });
  assert.deepEqual(Object.keys(message).sort(), [
    "attachments",
    "html",
    "subject",
  ]);
  assert.equal(message.subject, "You're invited to Atlas");
  assert.equal(INVITATION_EMAIL_SUBJECT, "You're invited to Atlas");
  assert.deepEqual(message.attachments, EMAIL_ATTACHMENTS);
  assert.match(
    message.html,
    new RegExp(
      `<strong[^>]*>Gail &lt;Admin&gt;</strong> invited you to Atlas, ${literal(DESCRIPTION)}`,
    ),
  );
  assert.ok(!message.html.includes("Gail <Admin>"));
  assert.match(message.html, /href="https:\/\/atlas\.example\.test\/"/);
  assert.match(
    message.html,
    new RegExp(`>Sign in with your ${literal(ORGANIZATION)} account<`),
  );
  for (const input of [
    { inviterName: "", origin: "https://atlas.example.test" },
    { inviterName: "  ", origin: "https://atlas.example.test" },
    { inviterName: "Gail\nBcc: x", origin: "https://atlas.example.test" },
    { inviterName: "x".repeat(257), origin: "https://atlas.example.test" },
    { inviterName: 7, origin: "https://atlas.example.test" },
    // An origin only: never a path, query or credentials.
    { inviterName: "Gail", origin: "https://atlas.example.test/path" },
    { inviterName: "Gail", origin: "https://user@atlas.example.test" },
    { inviterName: "Gail", origin: "not a url" },
    { inviterName: "Gail", origin: undefined },
  ])
    assert.throws(
      () => invitationEmail(input),
      TypeError,
      JSON.stringify(input),
    );
});

test("one email per person per 10 minutes and 30 per administrator per hour; a release frees the slot", () => {
  assert.equal(INVITEE_EMAIL_WINDOW_MS, 600000);
  assert.equal(ADMINISTRATOR_EMAILS_PER_HOUR, 30);
  let now = 1_000_000;
  const limit = createInvitationEmailLimit({ clock: () => now });
  const first = limit.reserve({ administrator: "gail", invitee: "eve" });
  assert.equal(typeof first, "function");
  // The same person again within the window, by anyone.
  assert.equal(limit.reserve({ administrator: "gail", invitee: "eve" }), null);
  assert.equal(limit.reserve({ administrator: "hal", invitee: "eve" }), null);
  now += INVITEE_EMAIL_WINDOW_MS - 1;
  assert.equal(limit.reserve({ administrator: "gail", invitee: "eve" }), null);
  now += 1;
  assert.ok(limit.reserve({ administrator: "gail", invitee: "eve" }));
  // A released reservation (the email certainly did not leave) frees both
  // limits at once.
  const refused = limit.reserve({ administrator: "gail", invitee: "finn" });
  refused();
  refused();
  assert.ok(limit.reserve({ administrator: "gail", invitee: "finn" }));

  // Per administrator: 30 within any hour, then refused without taking the
  // invitee's slot.
  now = 5_000_000;
  const hourly = createInvitationEmailLimit({ clock: () => now });
  for (let i = 0; i < 30; i++)
    assert.ok(hourly.reserve({ administrator: "gail", invitee: `p${i}` }), i);
  assert.equal(hourly.reserve({ administrator: "gail", invitee: "p30" }), null);
  assert.ok(hourly.reserve({ administrator: "hal", invitee: "p30" }));
  now += 60 * 60 * 1000 - 1;
  assert.equal(hourly.reserve({ administrator: "gail", invitee: "p31" }), null);
  now += 1;
  assert.ok(hourly.reserve({ administrator: "gail", invitee: "p31" }));

  // A late release never frees a newer reservation of the same person.
  now = 9_000_000;
  const late = createInvitationEmailLimit({ clock: () => now });
  const old = late.reserve({ administrator: "gail", invitee: "eve" });
  now += INVITEE_EMAIL_WINDOW_MS;
  assert.ok(late.reserve({ administrator: "gail", invitee: "eve" }));
  old();
  assert.equal(late.reserve({ administrator: "gail", invitee: "eve" }), null);

  for (const input of [
    {},
    { administrator: "", invitee: "eve" },
    { administrator: "gail", invitee: 1 },
  ])
    assert.equal(late.reserve(input), null);
  assert.throws(() => createInvitationEmailLimit({ inviteeWindowMs: 0 }));
  assert.throws(() =>
    createInvitationEmailLimit({ perAdministratorPerHour: 1.5 }),
  );
});
