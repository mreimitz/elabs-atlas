import assert from "node:assert/strict";
import {
  EMAIL_ATTACHMENTS,
  announcementEmail,
  assetShareEmail,
  emailPlainText,
  fixNoticeEmail,
  inviteEmail,
  shareEmail,
} from "../../../server/managed/atlas-email.mjs";
import { MAIL_ERROR_CODES, MailError } from "../../../server/managed/mail.mjs";

const ORIGIN = "https://atlas.example.com";
export const RECIPIENT_ID = "0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d";
export const RECIPIENT_ADDRESS = "eve.recipient@example.invalid";

// Four inline PNG images in the shape atlas-email.mjs attaches (an
// organization pack's logo, dark logo, blueprint and dark blueprint). The
// neutral pack in this checkout ships none, so the suite brings its own.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
export const FOUR_IMAGES = Object.freeze(
  ["logo", "logo-dark", "blueprint", "blueprint-dark"].map((name, i) =>
    Object.freeze({
      name: `${name}.png`,
      contentId: `atlas-${name}`,
      contentBytes: Buffer.concat([PNG, Buffer.from([i])]).toString("base64"),
      contentType: "image/png",
    }),
  ),
);
const withImages = (message) => ({
  ...message,
  attachments: EMAIL_ATTACHMENTS.length === 4 ? EMAIL_ATTACHMENTS : FOUR_IMAGES,
  html: `${message.html}${FOUR_IMAGES.map((image) => `<!-- cid:${image.contentId} -->`).join("")}`,
});

/** The five messages Atlas sends, composed by the core (atlas-email.mjs). */
export function fiveMessages() {
  return {
    invitation: withImages(
      inviteEmail({ inviterName: "Gail Admin", origin: ORIGIN }),
    ),
    "folder share": withImages(
      shareEmail({
        sharerName: "Gail Admin",
        folderName: "Payments platform",
        role: "reader",
        place: "shared",
        origin: ORIGIN,
      }),
    ),
    "asset share": withImages(
      assetShareEmail({
        sharerName: "Gail Admin",
        assetName: "Checkout flow",
        noun: "diagram",
        role: "contributor",
        origin: ORIGIN,
      }),
    ),
    "fix notice": withImages(
      fixNoticeEmail({
        senderName: "Gail Admin",
        version: "1.4.0",
        titles: ["Export loses the legend"],
        origin: ORIGIN,
      }),
    ),
    announcement: withImages(
      announcementEmail({
        senderName: "Gail Admin",
        subject: "Planned maintenance on Friday",
        text: "Atlas is read-only from 18:00 for one hour.",
        origin: ORIGIN,
      }),
    ),
  };
}

/** Everything written to the console and the standard streams while `fn` runs. */
// Output is recorded and still passed on, so the test runner's own reports
// (written to stdout while a later test runs) are never swallowed.
export async function capturedOutput(fn) {
  const chunks = [];
  const names = ["log", "info", "warn", "error", "debug", "trace"];
  const saved = names.map((name) => console[name]);
  const writes = [process.stdout.write, process.stderr.write];
  for (const [i, name] of names.entries())
    console[name] = (...args) => {
      chunks.push(args.map(String).join(" "));
      return saved[i].apply(console, args);
    };
  const tee = (stream, write) =>
    function (chunk, ...rest) {
      chunks.push(String(chunk));
      return write.call(stream, chunk, ...rest);
    };
  process.stdout.write = tee(process.stdout, writes[0]);
  process.stderr.write = tee(process.stderr, writes[1]);
  try {
    await fn();
  } finally {
    names.forEach((name, i) => (console[name] = saved[i]));
    [process.stdout.write, process.stderr.write] = writes;
  }
  return chunks.join("\n");
}

/**
 * DG-403 (contract E1): the one conformance suite of the mail port, run
 * against every adapter. `makeHarness(t)` resolves:
 *
 * - `mail`: the port under test (`createMail` / `mailPort`);
 * - `from`: the `from` it sends as, or null when it sends nothing;
 * - `delivered()`: what reached the far side, each
 *   `{ to, subject, html, text, images }` (`images`: content IDs);
 * - `carriesText`: whether the plain-text form travels (Graph carries one
 *   body, the HTML);
 * - `refuse()` / `outage()`: the far side refuses / cannot be reached from
 *   the next send on;
 * - `attempts()`: how many sends reached the far side (no retry);
 * - `logged()`: what the adapter's own logger received;
 * - `secrets`: strings (credentials) no output may contain.
 */
export function mailConformance({ test, name, makeHarness }) {
  const request = (from, message) => ({
    from,
    to: { objectId: RECIPIENT_ID },
    subject: message.subject,
    html: message.html,
    text: emailPlainText(message.html),
    attachments: message.attachments,
  });
  const codeOf = async (promise) => {
    try {
      await promise;
    } catch (error) {
      return error instanceof MailError
        ? error.code
        : `${error?.name}:${error?.message}`;
    }
    return "resolved";
  };
  const forbidden = (h) => {
    const messages = Object.values(fiveMessages());
    return [
      RECIPIENT_ADDRESS,
      RECIPIENT_ID,
      ...messages.map((m) => m.subject),
      // Fragments of each body: its first plain-text lines.
      ...messages.flatMap((m) =>
        emailPlainText(m.html).split("\n\n").slice(3, 5),
      ),
      ...(h.secrets ?? []),
    ].filter((value) => typeof value === "string" && value.length > 6);
  };

  test(`${name}: capabilities are the two contract flags, and from matches them`, async (t) => {
    const h = await makeHarness(t);
    assert.ok(Object.isFrozen(h.mail.capabilities));
    assert.deepEqual(Object.keys(h.mail.capabilities).sort(), [
      "sendAsPerson",
      "sendAsSystem",
    ]);
    for (const value of Object.values(h.mail.capabilities))
      assert.equal(typeof value, "boolean");
    const can =
      h.mail.capabilities.sendAsPerson || h.mail.capabilities.sendAsSystem;
    assert.equal(h.from !== null, can);
    assert.equal(typeof (await h.mail.ready()), "boolean");
  });

  test(`${name}: a malformed request is a TypeError and nothing is attempted`, async (t) => {
    const h = await makeHarness(t);
    const message = fiveMessages().invitation;
    const from = h.from ?? { kind: "system" };
    for (const bad of [
      { ...request(from, message), to: { address: RECIPIENT_ADDRESS } },
      { ...request(from, message), to: { objectId: RECIPIENT_ADDRESS } },
      { ...request(from, message), subject: "Two\r\nBcc: x@example.invalid" },
      { ...request(from, message), html: "x".repeat(100001) },
      { ...request(from, message), from: { kind: "someone" } },
      {
        ...request(from, message),
        attachments: [{ ...FOUR_IMAGES[0], contentType: "text/html" }],
      },
    ])
      await assert.rejects(h.mail.send(bad), TypeError);
    assert.equal(h.attempts(), 0);
  });

  test(`${name}: each of the five messages is accepted with its four inline images and both text forms, or refused as unavailable`, async (t) => {
    const h = await makeHarness(t);
    const messages = fiveMessages();
    for (const [what, message] of Object.entries(messages)) {
      if (h.from === null) {
        for (const from of [
          { kind: "person", subjectId: "s" },
          { kind: "system" },
        ])
          assert.equal(
            await codeOf(h.mail.send(request(from, message))),
            "mail-unavailable",
            what,
          );
        continue;
      }
      const result = await h.mail.send(request(h.from, message));
      assert.equal(result.accepted, true, what);
    }
    if (h.from === null) {
      assert.equal(h.attempts(), 0);
      assert.deepEqual(h.delivered(), []);
      return;
    }
    const delivered = h.delivered();
    assert.equal(delivered.length, 5);
    for (const [index, message] of Object.values(messages).entries()) {
      const got = delivered[index];
      assert.deepEqual(got.to, [RECIPIENT_ADDRESS]);
      assert.equal(got.subject, message.subject);
      assert.ok(got.html.includes(message.html.slice(0, 2000)));
      assert.deepEqual(
        [...got.images].sort(),
        message.attachments.map((a) => a.contentId).sort(),
      );
      assert.equal(got.images.length, 4);
      if (h.carriesText) assert.equal(got.text, emailPlainText(message.html));
      else assert.equal(got.text, null);
    }
  });

  test(`${name}: a refusal or an outage is one attempt and a contract error, never retried`, async (t) => {
    const h = await makeHarness(t);
    if (h.from === null) return;
    const message = fiveMessages()["folder share"];
    h.refuse();
    assert.equal(
      await codeOf(h.mail.send(request(h.from, message))),
      "mail-refused",
    );
    assert.equal(h.attempts(), 1);
    h.outage();
    const code = await codeOf(h.mail.send(request(h.from, message)));
    assert.ok(MAIL_ERROR_CODES.includes(code), code);
    assert.equal(code, "mail-unavailable");
    assert.ok(h.attempts() <= 2);
    assert.deepEqual(h.delivered(), []);
  });

  test(`${name}: no address, subject, body or credential reaches a log`, async (t) => {
    const h = await makeHarness(t);
    const from = h.from ?? { kind: "system" };
    const output = await capturedOutput(async () => {
      for (const message of Object.values(fiveMessages()))
        await h.mail.send(request(from, message)).catch(() => {});
      h.refuse();
      await h.mail
        .send(request(from, fiveMessages().invitation))
        .catch(() => {});
      h.outage();
      await h.mail
        .send(request(from, fiveMessages().invitation))
        .catch(() => {});
      await h.mail.ready();
    });
    const logged = `${output}\n${JSON.stringify(h.logged())}`;
    for (const value of forbidden(h))
      assert.ok(!logged.includes(value), `logged: ${value.slice(0, 40)}`);
    // Errors carry no address or body either.
    const error = await h.mail
      .send(request(from, fiveMessages().invitation))
      .catch((caught) => caught);
    if (error instanceof Error)
      for (const value of forbidden(h))
        assert.ok(
          !`${error.message}${JSON.stringify(error)}`.includes(value),
          `error names: ${value.slice(0, 40)}`,
        );
  });
}
